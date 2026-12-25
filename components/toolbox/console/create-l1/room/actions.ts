import {
  keccak256,
  parseEther,
  toHex,
  type Abi,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { CB58ToHex } from '@avalanche-sdk/client/utils';
import {
  extractSubnetToL1ConversionDataFromPChainTx,
  initializeValidatorSet,
} from '@avalanche-sdk/interchain/validator-manager';
import ProxyAdmin from '@/contracts/openzeppelin-4.9/compiled/ProxyAdmin.json';
import TransparentUpgradeableProxy from '@/contracts/openzeppelin-4.9/compiled/TransparentUpgradeableProxy.json';
import ERC20TokenStakingManager from '@/contracts/icm-contracts/compiled/ERC20TokenStakingManager.json';
import ExampleERC20Mintable from '@/contracts/icm-contracts/compiled/ExampleERC20Mintable.json';
import ExampleRewardCalculator from '@/contracts/icm-contracts/compiled/ExampleRewardCalculator.json';
import NativeTokenStakingManager from '@/contracts/icm-contracts/compiled/NativeTokenStakingManager.json';
import PoAManager from '@/contracts/icm-contracts/compiled/PoAManager.json';
import ValidatorManager from '@/contracts/icm-contracts/compiled/ValidatorManager.json';
import ValidatorMessages from '@/contracts/icm-contracts/compiled/ValidatorMessages.json';
import NativeMinter from '@/contracts/precompiles/NativeMinter.json';
import { PRIMARY_NETWORK_SUBNET_ID } from '@/components/toolbox/components/InputSubnetId';
import {
  C_CHAIN_IDS,
  conversionProblems,
  readCChainManager,
} from '@/components/toolbox/console/layer-1/create/conversionChecks';
import { readInitializedState } from '@/components/toolbox/console/permissioned-l1s/validator-manager-setup/initializedState';
import {
  ADMIN_SLOT,
  implementationProblem,
} from '@/components/toolbox/console/permissioned-l1s/validator-manager-setup/proxyTarget';
import type { ConvertToL1Validator } from '@/components/toolbox/coreViem/methods/convertToL1';
import type { CoreWalletClientType } from '@/components/toolbox/coreViem';
import { waitForReceiptWithWalletFallback } from '@/components/toolbox/lib/walletReceipt';
import type { RunState, RunValidator } from '@/components/toolbox/stores/createL1RunStore';
import { getPChainRpcUrl } from '@/components/toolbox/utils/avalancheEndpoints';
import { getLinkedBytecode } from '@/components/toolbox/utils/contractDeployment';
import { waitForPChainConfirmation } from '@/components/toolbox/utils/pchainConfirmation';
import { genesisJson } from './genesis';
import type { StepId } from './model';

type Address = Hex;

/*
 * What each step does on chain. A step can look first (`check`), then sends one transaction (`send`), then reads its
 * result (`finish`). Only `send` opens the wallet. The runner saves the transaction ID between `send` and `finish`, so
 * after a reload it calls `finish` again and never sends twice. The contract calls are the ones of the standalone tools.
 */

export const GENESIS_PROXY = '0xfacade0000000000000000000000000000000000';
const NATIVE_MINTER = '0x0200000000000000000000000000000000000001';
const MINTER_ROLE = keccak256(toHex('MINTER_ROLE'));

export interface EvmConnection {
  wallet: WalletClient;
  read: PublicClient;
  chain: Chain;
}

type NotifyAction =
  | 'createSubnet'
  | 'createChain'
  | 'convertToL1'
  | { type: 'deploy' | 'call' | 'local'; name: string };

export interface StepContext {
  run: () => RunState;
  isTestnet: boolean;
  networkId: number;
  owner: Address;
  pChainAddress: string;
  /** False for a wallet that cannot sign P-Chain transactions. */
  canSignP: () => boolean;
  submitP: <T>(fn: (client: CoreWalletClientType) => Promise<T>) => Promise<T>;
  /** The chain that hosts the Validator Manager, with the wallet switched to it. Call it only to send. */
  evm: () => Promise<EvmConnection>;
  /** Reads from that chain. The wallet stays where it is. */
  read: () => PublicClient;
  aggregate: (args: {
    message: string;
    justification?: string;
    signingSubnetId: string;
  }) => Promise<{ signedMessage: string }>;
  startHostedNode: (subnetId: string, blockchainId: string) => Promise<string>;
  notify: <T>(action: NotifyAction, promise: Promise<T>, chain?: Chain) => void;
}

/** Tells the runner that the transaction is out. */
type Sent = (txId: string) => void;

export interface StepAction {
  /** The output when the chain already holds the result of this step, or null. */
  check?: (ctx: StepContext) => Promise<string | null>;
  send: (ctx: StepContext, sent: Sent) => Promise<string>;
  finish: (ctx: StepContext, txId: string) => Promise<string>;
}

/** The chain refused the transaction, or dropped it. A retry must send a new one. */
export class StepFailedOnChain extends Error {}

export function outputOf(run: Pick<RunState, 'steps'>, id: StepId): string {
  const output = run.steps[id]?.output;
  if (!output) throw new Error(`The step before this one has no result yet (${id}).`);
  return output;
}

/** The address that the conversion records: the genesis proxy on the L1, or the proxy that this run deployed. */
export const managerAddress = (run: Pick<RunState, 'steps' | 'choices'>): Address =>
  (run.choices.vmLocation === 'l1' ? GENESIS_PROXY : outputOf(run, 'proxy')) as Address;

/** The blockchain that hosts the Validator Manager. */
export const managerBlockchainId = (run: Pick<RunState, 'steps' | 'choices'>, isTestnet: boolean): string =>
  run.choices.vmLocation === 'l1' ? outputOf(run, 'chain') : C_CHAIN_IDS[isTestnet ? 'testnet' : 'mainnet'];

export const toConversionValidator = (v: RunValidator, ownAddress: string): ConvertToL1Validator => ({
  nodeID: v.nodeID,
  nodePOP: { publicKey: v.publicKey, proofOfPossession: v.proofOfPossession },
  validatorWeight: BigInt(v.weight),
  validatorBalance: BigInt(Math.round(v.balance * 1e9)),
  remainingBalanceOwner: { addresses: [v.balanceOwner || ownAddress], threshold: 1 },
  deactivationOwner: { addresses: [v.deactivationOwner || ownAddress], threshold: 1 },
});

/* ---- builders for the common shapes ---- */

const pChain = (
  action: 'createSubnet' | 'createChain' | 'convertToL1',
  issue: (client: CoreWalletClientType, ctx: StepContext) => Promise<string>,
  before?: (ctx: StepContext) => Promise<void>,
): StepAction => ({
  async send(ctx, sent) {
    await before?.(ctx);
    return ctx.submitP(async (client) => {
      const tx = issue(client, ctx);
      ctx.notify(action, tx);
      const id = await tx;
      sent(id);
      return id;
    });
  },
  async finish(ctx, txId) {
    await waitForPChainConfirmation(txId, ctx.isTestnet);
    return txId;
  },
});

async function receiptOf(ctx: StepContext, hash: string) {
  const receipt = await waitForReceiptWithWalletFallback(ctx.read(), hash as Hex);
  if (receipt.status !== 'success') throw new StepFailedOnChain(`The transaction reverted (${hash}).`);
  return receipt;
}

interface Deployment {
  name: string;
  abi: unknown;
  bytecode: string;
  args?: readonly unknown[];
}

const deploy = (what: (ctx: StepContext, evm: EvmConnection) => Deployment | Promise<Deployment>): StepAction => ({
  async send(ctx, sent) {
    const evm = await ctx.evm();
    const { name, abi, bytecode, args = [] } = await what(ctx, evm);
    const tx = evm.wallet.deployContract({
      abi: abi as Abi,
      bytecode: bytecode as Hex,
      args,
      chain: evm.chain,
      account: ctx.owner,
    });
    ctx.notify({ type: 'deploy', name }, tx, evm.chain);
    const hash = await tx;
    sent(hash);
    return hash;
  },
  async finish(ctx, txId) {
    const { contractAddress } = await receiptOf(ctx, txId);
    if (!contractAddress) throw new StepFailedOnChain(`The receipt of ${txId} has no contract address.`);
    return contractAddress;
  },
});

interface Call {
  name: string;
  address: Address;
  abi: unknown;
  functionName: string;
  args: readonly unknown[];
}

/** One contract call. It is simulated first, so a revert shows its reason and costs nothing. */
const call = (
  what: (ctx: StepContext, evm: EvmConnection) => Call | Promise<Call>,
  check?: StepAction['check'],
): StepAction => ({
  check,
  async send(ctx, sent) {
    const evm = await ctx.evm();
    const { name, address, abi, functionName, args } = await what(ctx, evm);
    const request = { address, abi: abi as Abi, functionName, args, account: ctx.owner };
    await evm.read.simulateContract(request);
    const tx = evm.wallet.writeContract({ ...request, chain: evm.chain });
    ctx.notify({ type: 'call', name }, tx, evm.chain);
    const hash = await tx;
    sent(hash);
    return hash;
  },
  async finish(ctx, txId) {
    await receiptOf(ctx, txId);
    return txId;
  },
});

const ALREADY = 'on chain';
const same = (a: unknown, b: unknown) => String(a).toLowerCase() === String(b).toLowerCase();

/* ---- the steps ---- */

async function assertCanConvert(ctx: StepContext) {
  const run = ctx.run();
  const cChainId = C_CHAIN_IDS[ctx.isTestnet ? 'testnet' : 'mainnet'];
  const onC = run.choices.vmLocation === 'c-chain';
  const problems = conversionProblems({
    managerChainId: managerBlockchainId(run, ctx.isTestnet),
    managerAddress: managerAddress(run),
    validators: run.validators.map((v) => toConversionValidator(v, ctx.pChainAddress)),
    cChainId,
    subnetChainIds: [outputOf(run, 'chain')],
    // A manager on the L1 is in its genesis, which conversionProblems reads. Only the C-Chain needs a look.
    cChainManager: onC
      ? await readCChainManager(ctx.read(), managerAddress(run), outputOf(run, 'subnet'))
      : { kind: 'none' },
    managerChainGenesis: onC ? null : run.sentGenesis,
  });
  if (!run.validators.length) problems.push('Add at least one validator.');
  if (problems.length) throw new Error(problems.join(' '));
}

const stakingArtifact = (run: RunState) =>
  run.choices.validatorType === 'pos-native' ? NativeTokenStakingManager : ERC20TokenStakingManager;

const DAY = 86_400;
export function stakingSettings(run: RunState) {
  const s = run.staking;
  return {
    manager: managerAddress(run),
    minimumStakeAmount: parseEther(s.minimumStake),
    maximumStakeAmount: parseEther(s.maximumStake),
    minimumStakeDuration: BigInt(Math.round(s.minimumDays * DAY)),
    minimumDelegationFeeBips: Math.round(s.delegationFeePercent * 100),
    maximumStakeMultiplier: s.stakeMultiplier,
    weightToValueFactor: parseEther(s.tokensPerWeight),
    rewardCalculator: outputOf(run, 'calculator') as Address,
    // Uptime is measured on the L1 itself, wherever the manager lives
    uptimeBlockchainID: CB58ToHex(outputOf(run, 'chain')) as Hex,
  };
}

/** Who owns the Validator Manager after the last stage. */
const nextOwner = (run: RunState) =>
  outputOf(run, run.choices.validatorType === 'poa' ? 'poaManager' : 'stakingManager') as Address;

export const ACTIONS: Record<Exclude<StepId, 'node' | 'signatures'>, StepAction> = {
  subnet: pChain('createSubnet', (client, ctx) => client.createSubnet({ subnetOwners: [ctx.pChainAddress] })),

  chain: pChain(
    'createChain',
    (client, ctx) => {
      const run = ctx.run();
      return client.createChain({
        chainName: run.name.trim(),
        subnetId: outputOf(run, 'subnet'),
        vmId: run.genesis.vmId,
        fxIds: [],
        genesisData: run.sentGenesis,
        subnetAuth: [0],
      });
    },
    async (ctx) => {
      const { genesis, choices, symbol, patch } = ctx.run();
      patch({ sentGenesis: genesisJson(genesis, choices, symbol, ctx.owner) });
    },
  ),

  convert: pChain(
    'convertToL1',
    (client, ctx) => {
      const run = ctx.run();
      return client.convertToL1({
        subnetId: outputOf(run, 'subnet'),
        chainId: managerBlockchainId(run, ctx.isTestnet),
        managerAddress: managerAddress(run),
        subnetAuth: [0],
        validators: run.validators.map((v) => toConversionValidator(v, ctx.pChainAddress)),
      });
    },
    assertCanConvert,
  ),

  library: deploy(() => ({
    name: 'ValidatorMessages Library',
    abi: ValidatorMessages.abi,
    bytecode: ValidatorMessages.bytecode.object,
  })),

  manager: deploy((ctx) => ({
    name: 'ValidatorManager',
    abi: ValidatorManager.abi,
    bytecode: getLinkedBytecode(ValidatorManager.bytecode, outputOf(ctx.run(), 'library')),
    args: [0], // ICMInitializable.Allowed
  })),

  upgrade: call(async (ctx, { read }) => {
    const implementation = outputOf(ctx.run(), 'manager');
    const problem = await implementationProblem(read, GENESIS_PROXY, implementation);
    if (problem) throw new Error(problem);
    const admin = await read.getStorageAt({ address: GENESIS_PROXY, slot: ADMIN_SLOT as Hex });
    if (!admin || /^0x0*$/.test(admin)) throw new Error(`No proxy exists at ${GENESIS_PROXY} on this L1.`);
    return {
      name: 'Upgrade Proxy',
      address: `0x${admin.slice(-40)}`,
      abi: ProxyAdmin.abi,
      functionName: 'upgrade',
      args: [GENESIS_PROXY, implementation],
    };
  }),

  proxyAdmin: deploy(() => ({ name: 'ProxyAdmin', abi: ProxyAdmin.abi, bytecode: ProxyAdmin.bytecode.object })),

  proxy: deploy(async (ctx, { read }) => {
    const run = ctx.run();
    const problem = await implementationProblem(read, '', outputOf(run, 'manager'));
    if (problem) throw new Error(problem);
    return {
      name: 'TransparentUpgradeableProxy',
      abi: TransparentUpgradeableProxy.abi,
      bytecode: TransparentUpgradeableProxy.bytecode.object,
      args: [outputOf(run, 'manager'), outputOf(run, 'proxyAdmin'), '0x'],
    };
  }),

  initialize: call(
    (ctx) => {
      const run = ctx.run();
      return {
        name: 'Initialize Validator Manager',
        address: managerAddress(run),
        abi: ValidatorManager.abi,
        functionName: 'initialize',
        args: [
          {
            admin: run.manager.owner || ctx.owner,
            subnetID: CB58ToHex(outputOf(run, 'subnet')) as Hex,
            churnPeriodSeconds: BigInt(run.manager.churnPeriodSeconds),
            maximumChurnPercentage: run.manager.maximumChurnPercentage,
          },
        ],
      };
    },
    async (ctx) => {
      const run = ctx.run();
      const address = managerAddress(run);
      const read = ctx.read();
      if (!(await readInitializedState(read, address, ValidatorManager.abi))) return null;
      const bound = await read.readContract({ address, abi: ValidatorManager.abi, functionName: 'subnetID' });
      if (same(bound, CB58ToHex(outputOf(run, 'subnet')))) return ALREADY;
      throw new Error(`The Validator Manager at ${address} already belongs to another L1.`);
    },
  ),

  validatorSet: {
    async check(ctx) {
      const read = ctx.read();
      const set = await read.readContract({
        address: managerAddress(ctx.run()),
        abi: ValidatorManager.abi,
        functionName: 'isValidatorSetInitialized',
      });
      return set ? ALREADY : null;
    },
    async send(ctx, sent) {
      const run = ctx.run();
      const { wallet, read, chain } = await ctx.evm();
      const signed = outputOf(run, 'signatures');
      const data = await conversionData(ctx);
      // The SDK sends and then waits. This keeps the hash as soon as the wallet returns it.
      const reporting = {
        ...wallet,
        writeContract: async (args: Parameters<WalletClient['writeContract']>[0]) => {
          const hash = await wallet.writeContract(args);
          sent(hash);
          return hash;
        },
      } as WalletClient;
      const result = initializeValidatorSet(reporting, read, {
        contractAddress: data.managerAddress as Address,
        networkId: ctx.networkId,
        subnetId: data.subnetId,
        blockchainId: data.blockchainId,
        validators: data.validators.map(({ nodeID, weight, signer }) => ({
          nodeId: nodeID,
          weight: BigInt(weight),
          blsPublicKey: hex(signer.publicKey),
        })),
        aggregateSignatures: async () => hex(signed),
      });
      ctx.notify(
        { type: 'call', name: 'Initialize Validator Set' },
        result.then((r) => r.txHash),
        chain,
      );
      return (await result).txHash;
    },
    async finish(ctx, txId) {
      await receiptOf(ctx, txId);
      return txId;
    },
  },

  token: deploy(() => ({
    name: 'ExampleERC20 (Mintable)',
    abi: ExampleERC20Mintable.abi,
    bytecode: ExampleERC20Mintable.bytecode.object,
  })),

  stakingManager: deploy((ctx) => {
    const run = ctx.run();
    const { abi, bytecode } = stakingArtifact(run);
    return {
      name: run.choices.validatorType === 'pos-native' ? 'NativeTokenStakingManager' : 'ERC20TokenStakingManager',
      abi,
      bytecode: getLinkedBytecode(bytecode, outputOf(run, 'library')),
      args: [0], // ICMInitializable.Allowed
    };
  }),

  calculator: deploy((ctx) => ({
    name: 'ExampleRewardCalculator',
    abi: ExampleRewardCalculator.abi,
    bytecode: ExampleRewardCalculator.bytecode.object,
    args: [BigInt(Math.round(ctx.run().staking.rewardPercent * 100))], // basis points
  })),

  stakingInit: call(
    (ctx) => {
      const run = ctx.run();
      const settings = stakingSettings(run);
      return {
        name: 'Initialize Staking Manager',
        address: outputOf(run, 'stakingManager') as Address,
        abi: stakingArtifact(run).abi,
        functionName: 'initialize',
        args: run.choices.validatorType === 'pos-native' ? [settings] : [settings, outputOf(run, 'token')],
      };
    },
    async (ctx) => {
      const run = ctx.run();
      const read = ctx.read();
      const settings = (await read.readContract({
        address: outputOf(run, 'stakingManager') as Address,
        abi: stakingArtifact(run).abi,
        functionName: 'getStakingManagerSettings',
      })) as { minimumStakeAmount: bigint };
      return settings.minimumStakeAmount > 0n ? ALREADY : null;
    },
  ),

  minting: call(
    (ctx) => {
      const run = ctx.run();
      const staking = outputOf(run, 'stakingManager');
      return run.choices.validatorType === 'pos-native'
        ? {
            name: 'Set Native Minter Enabled',
            address: NATIVE_MINTER,
            abi: NativeMinter.abi,
            functionName: 'setEnabled',
            args: [staking],
          }
        : {
            name: 'Grant MINTER_ROLE',
            address: outputOf(run, 'token') as Address,
            abi: ExampleERC20Mintable.abi,
            functionName: 'grantRole',
            args: [MINTER_ROLE, staking],
          };
    },
    async (ctx) => {
      const run = ctx.run();
      const read = ctx.read();
      const staking = outputOf(run, 'stakingManager');
      const allowed =
        run.choices.validatorType === 'pos-native'
          ? await read.readContract({
              address: NATIVE_MINTER,
              abi: NativeMinter.abi,
              functionName: 'readAllowList',
              args: [staking],
            })
          : await read.readContract({
              address: outputOf(run, 'token') as Address,
              abi: ExampleERC20Mintable.abi,
              functionName: 'hasRole',
              args: [MINTER_ROLE, staking],
            });
      return allowed ? ALREADY : null;
    },
  ),

  poaManager: deploy((ctx) => {
    const run = ctx.run();
    if (!run.safe) throw new Error('Choose a Safe first.');
    return {
      name: 'PoAManager',
      abi: PoAManager.abi,
      bytecode: PoAManager.bytecode.object,
      args: [run.safe, managerAddress(run)],
    };
  }),

  ownership: call(
    (ctx) => {
      const run = ctx.run();
      return {
        name: 'Transfer Ownership',
        address: managerAddress(run),
        abi: ValidatorManager.abi,
        functionName: 'transferOwnership',
        args: [nextOwner(run)],
      };
    },
    async (ctx) => {
      const run = ctx.run();
      const read = ctx.read();
      const owner = await read.readContract({
        address: managerAddress(run),
        abi: ValidatorManager.abi,
        functionName: 'owner',
      });
      return same(owner, nextOwner(run)) ? ALREADY : null;
    },
  ),
};

/* ---- the two steps without a transaction ---- */

const hex = (value: string): Hex => (value.startsWith('0x') ? value : `0x${value}`) as Hex;

async function conversionData(ctx: StepContext) {
  const run = ctx.run();
  const data = await extractSubnetToL1ConversionDataFromPChainTx({
    txId: outputOf(run, 'convert'),
    pChainRpcUrl: getPChainRpcUrl(ctx.isTestnet),
    networkId: ctx.networkId,
  });
  if (data.subnetId !== outputOf(run, 'subnet')) {
    throw new Error(`Transaction ${outputOf(run, 'convert')} converted another L1 (${data.subnetId}).`);
  }
  return data;
}

/** One Warp message that proves the conversion to the manager, signed by the validators of the manager's chain. */
export async function collectSignatures(ctx: StepContext): Promise<string> {
  const run = ctx.run();
  const work = (async () => {
    const data = await conversionData(ctx);
    const { signedMessage } = await ctx.aggregate({
      message: data.unsignedMessageHex,
      justification: data.justificationHex,
      signingSubnetId: run.choices.vmLocation === 'l1' ? data.subnetId : PRIMARY_NETWORK_SUBNET_ID,
    });
    return signedMessage;
  })();
  ctx.notify({ type: 'local', name: 'Aggregate Signatures' }, work);
  return work;
}
