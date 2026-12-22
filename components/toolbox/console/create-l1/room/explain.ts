import versions from '@/scripts/versions.json';
import { SUBNET_EVM_VM_ID } from '@/constants/console';
import type { RunState } from '@/components/toolbox/stores/createL1RunStore';
import { sizeKiB } from './genesis';
import { GENESIS_PROXY, managerBlockchainId } from './actions';
import type { L1Choices, PartId, Step, StepId } from './model';
import { shortId } from '@/components/console/room/parts';

/* "Under the hood": what each step sends, what it changes, and the same step without the console. */

const ICM_COMMIT = versions['ava-labs/icm-services'];
export const sourceUrl = (file: string) =>
  `https://github.com/ava-labs/icm-services/blob/${ICM_COMMIT}/contracts/validator-manager/${file}`;

export interface Explanation {
  /** The arguments, with the values of this run. */
  fields: Record<string, unknown>;
  changes: string;
  cli?: string;
  docs?: string;
  /** A contract file of icm-services. */
  source?: string;
}

const TX_DOCS = '/docs/rpcs/p-chain/txn-format#unsigned-';
const LATER = 'known after an earlier step';

export function explain(
  step: Step,
  run: RunState,
  isTestnet: boolean,
  wallet: { owner: string; pChain: string },
): Explanation {
  const out = (id: StepId) => run.steps[id]?.output ?? LATER;
  const network = isTestnet ? 'fuji' : 'mainnet';
  const onL1 = run.choices.vmLocation === 'l1';
  const native = run.choices.validatorType === 'pos-native';
  const manager = onL1 ? GENESIS_PROXY : out('proxy');
  const home = () => (run.steps.chain?.output || !onL1 ? managerBlockchainId(run, isTestnet) : LATER);
  const { staking: rules } = run;

  switch (step.id) {
    case 'subnet':
      return {
        fields: { owners: [wallet.pChain], threshold: 1 },
        changes: 'The transaction ID becomes the Subnet ID. Nodes use it to find your L1 (track-subnets).',
        cli: `platform-cli subnet create --network ${network}`,
        docs: `${TX_DOCS}create-subnet-tx`,
      };
    case 'chain':
      return {
        fields: {
          subnetID: out('subnet'),
          chainName: run.name.trim(),
          vmID: run.genesis.vmId === SUBNET_EVM_VM_ID ? `${shortId(SUBNET_EVM_VM_ID)} (Subnet-EVM)` : run.genesis.vmId,
          genesisData: run.sentGenesis ? `genesis.json, ${sizeKiB(run.sentGenesis).toFixed(1)} KiB` : 'genesis.json',
          subnetAuth: [0],
        },
        changes: 'The transaction ID becomes the blockchain ID. The genesis cannot change after this.',
        cli: `platform-cli chain create \\\n  --subnet-id ${out('subnet')} \\\n  --genesis ./genesis.json --name "${run.name.trim()}"${
          run.genesis.vmId === SUBNET_EVM_VM_ID ? '' : ` --vm-id ${run.genesis.vmId}`
        } --network ${network}`,
        docs: `${TX_DOCS}create-chain-tx`,
      };
    case 'node':
      return {
        fields: { subnetId: out('subnet'), blockchainId: out('chain') },
        changes: 'Builder Hub starts a node that tracks your L1 and returns its NodeID, BLS key and RPC URL.',
        docs: '/docs/nodes',
      };
    case 'convert':
      return {
        fields: {
          subnetID: out('subnet'),
          chainID: home(),
          address: manager,
          validators: run.validators.map((v) => ({
            nodeID: v.nodeID,
            weight: v.weight,
            balance: `${v.balance} AVAX`,
            signer: 'BLS key and proof of possession',
          })),
        },
        changes:
          'The Subnet owner loses its rights. From here, only messages from the Validator Manager change the validator set.',
        cli: [
          'platform-cli subnet convert-to-l1',
          `  --subnet-id ${out('subnet')}`,
          `  --chain-id ${home()}`,
          `  --manager ${manager}`,
          `  --validator-node-ids ${run.validators.map((v) => v.nodeID).join(',')}`,
          `  --validator-bls-public-keys ${run.validators.map((v) => v.publicKey).join(',')}`,
          `  --validator-bls-pops ${run.validators.map((v) => v.proofOfPossession).join(',')}`,
          `  --validator-balance ${run.validators[0]?.balance ?? 1}`,
          `  --network ${network}`,
        ].join(' \\\n'),
        docs: `${TX_DOCS}convert-subnet-to-l1-tx`,
      };
    case 'library':
      return {
        fields: { contract: 'ValidatorMessages', arguments: [] },
        changes: 'A library. The manager links to it.',
        source: 'ValidatorMessages.sol',
      };
    case 'manager':
      return {
        fields: { icmInitializable: 'Allowed', validatorMessages: out('library') },
        changes: 'This is the implementation. The proxy in front of it holds the state.',
        source: 'ValidatorManager.sol',
        docs: '/docs/avalanche-l1s/validator-manager/contract',
      };
    case 'upgrade':
      return {
        fields: { proxy: GENESIS_PROXY, implementation: out('manager') },
        changes: 'The address stays the same when you upgrade the manager later.',
      };
    case 'proxyAdmin':
      return {
        fields: { contract: 'ProxyAdmin', arguments: [] },
        changes: 'Your wallet owns it. The C-Chain has no genesis proxy for you, so you deploy one.',
      };
    case 'proxy':
      return {
        fields: { logic: out('manager'), admin: out('proxyAdmin'), data: '0x' },
        changes: 'The conversion records this address.',
      };
    case 'initialize':
      return {
        fields: {
          admin: run.manager.owner || wallet.owner,
          subnetID: out('subnet'),
          churnPeriodSeconds: run.manager.churnPeriodSeconds,
          maximumChurnPercentage: run.manager.maximumChurnPercentage,
        },
        changes: 'Links the manager to this L1. It can run one time only.',
        source: 'ValidatorManager.sol',
      };
    case 'signatures':
      return {
        fields: {
          message: 'SubnetToL1ConversionMessage',
          signingSubnet: onL1 ? out('subnet') : 'Primary Network',
          quorum: '67%',
        },
        changes: 'The result is one Warp message that proves the conversion to the manager.',
        docs: '/docs/cross-chain',
      };
    case 'validatorSet':
      return {
        fields: {
          conversionData: {
            subnetID: out('subnet'),
            validatorManagerBlockchainID: home(),
            validatorManagerAddress: manager,
            initialValidators: run.validators.length,
          },
          messageIndex: 0,
          accessList: 'the signed Warp message (EIP-2930)',
        },
        changes: 'The contract and the P-Chain now agree on the validator set.',
        source: 'ValidatorManager.sol',
      };
    case 'token':
      return {
        fields: { contract: 'ExampleERC20Mintable', arguments: [] },
        changes: 'You receive MINTER_ROLE and DEFAULT_ADMIN_ROLE.',
      };
    case 'stakingManager':
      return {
        fields: { icmInitializable: 'Allowed', validatorMessages: out('library') },
        changes: 'It links to the same message library as the manager.',
        source: native ? 'NativeTokenStakingManager.sol' : 'ERC20TokenStakingManager.sol',
      };
    case 'calculator':
      return {
        fields: { rewardBasisPoints: Math.round(rules.rewardPercent * 100) },
        changes: 'You can write your own: implement IRewardCalculator.',
        source: 'ExampleRewardCalculator.sol',
      };
    case 'stakingInit':
      return {
        fields: {
          manager,
          minimumStakeAmount: rules.minimumStake,
          maximumStakeAmount: rules.maximumStake,
          minimumStakeDuration: rules.minimumDays * 86_400,
          minimumDelegationFeeBips: Math.round(rules.delegationFeePercent * 100),
          maximumStakeMultiplier: rules.stakeMultiplier,
          weightToValueFactor: rules.tokensPerWeight,
          rewardCalculator: out('calculator'),
          uptimeBlockchainID: out('chain'),
          ...(!native && { token: out('token') }),
        },
        changes: 'It can run one time only. Uptime is measured on your L1.',
        source: 'StakingManager.sol',
      };
    case 'minting':
      return {
        fields: native
          ? { precompile: '0x0200000000000000000000000000000000000001', address: out('stakingManager') }
          : { role: 'keccak256("MINTER_ROLE")', account: out('stakingManager') },
        changes: 'Rewards are new tokens, so the contract needs the right to mint them.',
      };
    case 'poaManager':
      return {
        fields: { owner: run.safe || 'your Safe', validatorManager: manager },
        changes: 'The Safe owns this contract. This contract owns the Validator Manager.',
        source: 'PoAManager.sol',
      };
    case 'ownership':
      return {
        fields: { newOwner: out(run.choices.validatorType === 'poa' ? 'poaManager' : 'stakingManager') },
        changes: 'Only the new owner can start validator changes.',
        source: 'ValidatorManager.sol',
      };
  }
}

export function partInfo(part: PartId, c: L1Choices, name: string): { title: string; text: string; docs: string } {
  const onL1 = c.vmLocation === 'l1';
  const info: Record<PartId, [string, string, string]> = {
    id: [
      'L1 ID',
      'The P-Chain record that everything else points to. The protocol calls it the Subnet ID.',
      '/docs/avalanche-l1s',
    ],
    chain: [
      name,
      'Your chain. Its genesis sets the token, the fees and the first contracts.',
      '/docs/avalanche-l1s/evm-configuration/customize-avalanche-l1',
    ],
    conversion: [
      'Conversion',
      'Records which contract manages the validators, and who validates first.',
      '/docs/acps/77-reinventing-subnets',
    ],
    node: [
      'Your node',
      c.hosting === 'managed'
        ? 'AvalancheGo, hosted by Builder Hub on Fuji for 7 days.'
        : 'AvalancheGo with Subnet-EVM. It produces blocks and signs messages for your L1.',
      '/docs/nodes',
    ],
    manager: [
      'Validator Manager',
      onL1
        ? 'The contract that adds and removes validators. It lives on your L1, behind a proxy from genesis. It uses Warp to talk to the P-Chain.'
        : 'The contract that adds and removes validators. It lives on the C-Chain.',
      '/docs/avalanche-l1s/validator-manager/contract',
    ],
    staking: [
      'Staking Manager',
      'Owns the Validator Manager. It takes stake, checks uptime and pays rewards.',
      '/academy/avalanche-l1/permissionless-l1s',
    ],
    token: ['Staking token', 'The ERC20 that validators stake.', '/academy/avalanche-l1/permissionless-l1s'],
    safe: [
      'Safe',
      'A multisig. It owns the PoA Manager, which owns the Validator Manager.',
      '/academy/avalanche-l1/permissioned-l1s',
    ],
    cchain: [
      'C-Chain',
      c.icm
        ? 'Where most Avalanche apps run. With the ICM contract, apps on your L1 can exchange tokens and data with it.'
        : 'Where most Avalanche apps run. Your L1 has no ICM contract, so apps cannot message it. You can add ICM later.',
      '/docs/primary-network',
    ],
  };
  const [title, text, docs] = info[part];
  return { title, text, docs };
}

export const P_CHAIN_INFO = {
  title: 'P-Chain',
  text: 'It keeps the list of all L1s and their validators. Yours gets three records: its ID, its chain and its conversion.',
  docs: '/docs/primary-network',
};
