'use client';

import { useCallback, useRef } from 'react';
import { useAccount } from 'wagmi';
import { createWalletClient, custom, isAddress, type Chain } from 'viem';
import type { DeploymentJob } from '@/lib/quick-l1/types';
import useConsoleNotifications from '@/hooks/useConsoleNotifications';
import { useManagedTestnetNodes } from '@/hooks/useManagedTestnetNodes';
import { chainPublicClient } from '@/components/toolbox/hooks/useChainPublicClient';
import { useSubmitPChainTx } from '@/components/toolbox/hooks/useSubmitPChainTx';
import { useWalletSwitch } from '@/components/toolbox/hooks/useWalletSwitch';
import { formatPreflightError, preflightRpc } from '@/components/toolbox/lib/rpcPreflight';
import { readWalletProviderChainId, resolveActiveWalletProvider } from '@/components/toolbox/lib/walletProvider';
import { getCreateChainStore } from '@/components/toolbox/stores/createChainStore';
import { getCreateL1RunStore, newValidator, type RunState } from '@/components/toolbox/stores/createL1RunStore';
import { getL1ListStore, type L1ListItem } from '@/components/toolbox/stores/l1ListStore';
import { getToolboxStore } from '@/components/toolbox/stores/toolboxStore';
import { useAvalancheSDKChainkit } from '@/components/toolbox/stores/useAvalancheSDKChainkit';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';
import { parseGenesisEvmChainId } from '@/lib/console/create-l1-chain';
import { getBlockchainInfo, getSubnetInfo } from '@/components/toolbox/coreViem/utils/glacier';
import { C_CHAIN_IDS, isCB58Id } from '@/components/toolbox/console/layer-1/create/conversionChecks';
import { GENESIS_PROXY, managerBlockchainId, outputOf, type StepContext } from './actions';
import { stagesOf, stepsOf, type StageId, type Step, type StepId } from './model';
import { runStage } from './runner';

const NODE_DAYS = 7;

/** The new L1 as an entry of the console's chain list and of the wallet. */
export function l1Entry(run: RunState, isTestnet: boolean): L1ListItem {
  const symbol = run.symbol || 'COIN';
  return {
    id: outputOf(run, 'chain'),
    name: run.name.trim(),
    rpcUrl: run.rpcUrl,
    evmChainId: parseGenesisEvmChainId(run.sentGenesis) ?? run.genesis.evmChainId,
    coinName: symbol,
    isTestnet,
    subnetId: outputOf(run, 'subnet'),
    wrappedTokenAddress: '',
    validatorManagerAddress: run.choices.vmLocation === 'l1' ? GENESIS_PROXY : (run.steps.proxy?.output ?? ''),
    validatorManagerBlockchainId: managerBlockchainId(run, isTestnet),
    logoUrl: '',
    genesisData: run.sentGenesis,
  };
}

/** The same entry for an L1 that the one-click service made. Its manager is on the C-Chain. */
export function jobEntry({ request, result }: DeploymentJob): L1ListItem | null {
  if (!result) return null;
  return {
    id: result.blockchainId,
    name: request.chainName,
    rpcUrl: result.rpcUrl,
    evmChainId: result.evmChainId,
    coinName: request.tokenSymbol,
    isTestnet: true,
    subnetId: result.subnetId,
    wrappedTokenAddress: '',
    validatorManagerAddress: result.validatorManagerAddress,
    validatorManagerBlockchainId: C_CHAIN_IDS.testnet,
    logoUrl: '',
  };
}

/** Adds the L1 to the console's list, or updates the RPC URL of the entry that is there. */
export function listL1(entry: L1ListItem) {
  const list = getL1ListStore(entry.isTestnet).getState();
  if (list.l1List.some((l1: L1ListItem) => l1.id === entry.id))
    list.updateL1(entry.evmChainId, { rpcUrl: entry.rpcUrl });
  else list.addL1(entry);
}

const asViemChain = (l1: L1ListItem): Chain => ({
  id: l1.evmChainId,
  name: l1.name,
  rpcUrls: { default: { http: [l1.rpcUrl] } },
  nativeCurrency: { name: l1.coinName, symbol: l1.coinName, decimals: 18 },
});

/** The other Console tools read these stores, so they find what this run made. */
function shareResult(step: Step, output: string, run: RunState, isTestnet: boolean) {
  const shared = getCreateChainStore(isTestnet).getState();
  if (step.id === 'subnet') return shared.setSubnetID(output);
  if (step.id === 'chain') {
    shared.setChainID(output);
    shared.setChainName(run.name.trim());
    shared.setGenesisData(run.sentGenesis);
    return shared.setEvmChainId(parseGenesisEvmChainId(run.sentGenesis) ?? run.genesis.evmChainId);
  }
  if (step.id === 'convert') return shared.setConvertToL1TxId(output);
  if (step.home !== 'C' && step.home !== 'L1') return;

  const tools = getToolboxStore(managerBlockchainId(run, isTestnet)).getState();
  const manager = (address: string) => {
    tools.setValidatorManagerAddress(address);
    shared.setManagerAddress(address);
  };
  const native = run.choices.validatorType === 'pos-native';
  const share: Partial<Record<Step['id'], () => void>> = {
    library: () => tools.setValidatorMessagesLibAddress(output),
    manager: () => tools.setValidatorManagerAddress(output),
    upgrade: () => manager(GENESIS_PROXY),
    proxy: () => manager(output),
    token: () => tools.setExampleErc20Address(output),
    stakingManager: () =>
      native ? tools.setNativeStakingManagerAddress(output) : tools.setErc20StakingManagerAddress(output),
    calculator: () => tools.setRewardCalculatorAddress(output),
    poaManager: () => tools.setPoaManagerAddress(output),
  };
  share[step.id]?.();
}

/** Runs a stage with the connected wallet. */
export function useStageRunner() {
  const { connector } = useAccount();
  const { notify } = useConsoleNotifications();
  const { submitPChainTx } = useSubmitPChainTx();
  const { safelySwitchOrAdd } = useWalletSwitch();
  const { aggregateSignature } = useAvalancheSDKChainkit();
  const { createNode } = useManagedTestnetNodes();
  // A stage outlives the render that started it, so its context reads the newest hooks
  const hooks = useRef({ connector, notify, submitPChainTx, safelySwitchOrAdd, aggregateSignature, createNode });
  hooks.current = { connector, notify, submitPChainTx, safelySwitchOrAdd, aggregateSignature, createNode };

  const connect = useCallback(() => {
    const { isTestnet: testnet, walletEVMAddress, pChainAddress, avalancheNetworkID } = useWalletStore.getState();
    const isTestnet = Boolean(testnet);
    const store = getCreateL1RunStore(isTestnet);
    const home = (): L1ListItem => {
      const run = store.getState();
      if (run.choices.vmLocation === 'l1') return l1Entry(run, isTestnet);
      const id = C_CHAIN_IDS[isTestnet ? 'testnet' : 'mainnet'];
      return getL1ListStore(isTestnet)
        .getState()
        .l1List.find((l1: L1ListItem) => l1.id === id);
    };

    const ctx: StepContext = {
      run: store.getState,
      isTestnet,
      networkId: avalancheNetworkID,
      owner: walletEVMAddress as `0x${string}`,
      pChainAddress,
      canSignP: () => Boolean(useWalletStore.getState().coreWalletClient),
      submitP: (fn) => hooks.current.submitPChainTx(fn),
      read: () => chainPublicClient(asViemChain(home())),
      async evm() {
        const l1 = home();
        const reach = await preflightRpc(l1.rpcUrl, l1.evmChainId, { pageProtocol: window.location.protocol });
        if (!reach.ok) throw new Error(formatPreflightError(reach, l1.rpcUrl, l1.evmChainId));
        const provider = await resolveActiveWalletProvider({
          connector: hooks.current.connector,
          walletType: useWalletStore.getState().walletType,
        });
        if (!provider) throw new Error('Connect your wallet, then try again.');
        if ((await readWalletProviderChainId(provider)) !== l1.evmChainId) {
          const switched = await hooks.current.safelySwitchOrAdd(l1, { toastOnFailure: false });
          if (!switched) throw new Error(`Switch your wallet to ${l1.name}, then try again.`);
        }
        const chain = asViemChain(l1);
        const wallet = createWalletClient({
          chain,
          transport: custom(provider),
          account: useWalletStore.getState().walletEVMAddress as `0x${string}`,
        });
        return { wallet, read: chainPublicClient(chain), chain };
      },
      aggregate: (args) => hooks.current.aggregateSignature(args),
      async startHostedNode(subnetId, blockchainId) {
        const work = hooks.current.createNode(subnetId, blockchainId);
        hooks.current.notify({ type: 'local', name: 'Managed Testnet Node Creation' }, work);
        const { nodeID, nodePOP, node } = await work;
        const { patch, validators } = store.getState();
        const own = newValidator({ nodeID, ...nodePOP }, isTestnet);
        patch({
          validators: [...validators.filter((v) => v.nodeID !== nodeID), own],
          rpcUrl: node?.rpc_url ?? '',
          nodeExpiresAt: node?.expires_at ?? new Date(Date.now() + NODE_DAYS * 86_400_000).toISOString(),
        });
        if (node?.rpc_url) listL1(l1Entry(store.getState(), isTestnet));
        return nodeID;
      },
      notify: (action, promise, chain) => hooks.current.notify(action, promise, chain),
    };
    const share = (step: Step, output: string) => shareResult(step, output, store.getState(), isTestnet);
    return { ctx, share };
  }, []);

  /** Takes an ID or a contract that the user already has. Returns why it does not fit, or null. */
  const reuse = useCallback(
    async (id: StepId, value: string): Promise<string | null> => {
      const { ctx, share } = connect();
      try {
        const find = { subnet: subnetProblem, chain: takeChain }[id as string] ?? contractProblem;
        const problem = await find(ctx, value);
        if (problem) return problem;
      } catch (err) {
        return `Could not check it. ${(err as Error).message}`;
      }
      ctx.run().record(id, { status: 'done', output: value });
      const { choices } = ctx.run();
      const step = stagesOf(choices)
        .flatMap((stage) => stepsOf(stage, choices))
        .find((x) => x.id === id);
      if (step) share(step, value);
      return null;
    },
    [connect],
  );
  const run = useCallback(
    (stage: StageId) => {
      const { ctx, share } = connect();
      return runStage(stage, ctx, share);
    },
    [connect],
  );
  return { runStage: run, reuse };
}

async function subnetProblem(ctx: StepContext, id: string): Promise<string | null> {
  if (!isCB58Id(id)) return 'This is not a Subnet ID. Check every character.';
  const subnet = await getSubnetInfo(id);
  if (subnet.isTestnet !== ctx.isTestnet) return `This Subnet is on ${subnet.isTestnet ? 'Fuji' : 'mainnet'}.`;
  if (subnet.isL1) return 'This Subnet is already an L1.';
  return null;
}

/** A chain that exists sets the name, the chain ID and the virtual machine of the run. */
async function takeChain(ctx: StepContext, id: string): Promise<string | null> {
  if (!isCB58Id(id)) return 'This is not a blockchain ID. Check every character.';
  const chain = await getBlockchainInfo(id);
  const { patch, genesis } = ctx.run();
  if (chain.subnetId !== outputOf(ctx.run(), 'subnet')) return 'This chain belongs to a different Subnet ID.';
  patch({
    name: chain.blockchainName,
    genesis: { ...genesis, evmChainId: chain.evmChainId, vmId: chain.vmId },
  });
  return null;
}

async function contractProblem(ctx: StepContext, address: string): Promise<string | null> {
  if (!isAddress(address)) return 'Enter a valid address.';
  const code = await ctx.read().getCode({ address });
  return !code || code === '0x' ? 'No contract exists at this address on this chain.' : null;
}
