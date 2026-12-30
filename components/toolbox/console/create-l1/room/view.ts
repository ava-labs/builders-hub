import {
  DEPLOYMENT_STEPS,
  ERC20_POS_ONLY_STEPS,
  MANAGED_RELAYER_ONLY_STEPS,
  type DeploymentJob,
  type DeploymentStep,
} from '@/lib/quick-l1/types';
import type { RunState } from '@/components/toolbox/stores/createL1RunStore';
import { currentStage } from '@/components/toolbox/stores/createL1RunStore';
import { parseGenesisEvmChainId } from '@/lib/console/create-l1-chain';
import { DEFAULT_CHOICES, stagesOf, stepsOf, type L1Choices, type PartId, type StageId, type StepId } from './model';
import { GENESIS_PROXY } from './actions';

/* The L1 as the room shows it, from a run of this browser or from a one-click job. */

export type Fact = [label: string, value: string];
export interface L1View {
  name: string;
  symbol: string;
  isTestnet: boolean;
  choices: L1Choices;
  evmChainId: number | null;
  rpcUrl: string;
  /** The parts that are on chain, or running. */
  done: ReadonlySet<PartId>;
  /** The part in hand. */
  now: PartId | null;
  live: boolean;
  /** Made by the one-click service: it hosts the node and puts the manager on the C-Chain. */
  oneClick: boolean;
  relayer: boolean;
  facts: Partial<Record<PartId, Fact[]>>;
}

const facts = (list: [string, string | undefined][]): Fact[] => list.filter((f): f is Fact => Boolean(f[1]));

export function viewOfRun(run: RunState, isTestnet: boolean, stage: StageId | null): L1View {
  const { choices, steps } = run;
  const out = (id: StepId) => (steps[id]?.status === 'done' ? steps[id]?.output : undefined);
  const done = new Set<PartId>();
  const has = (part: PartId, ok: unknown) => ok && done.add(part);
  has('id', out('subnet'));
  has('chain', out('chain'));
  has('node', run.validators.length);
  has('conversion', out('convert'));
  has('manager', out('initialize'));
  has('token', out('token'));
  has('staking', choices.validatorType !== 'poa' && out('ownership'));
  has('safe', choices.multisig && out('ownership'));
  const next = stage && stepsOf(stage, choices).find((step) => steps[step.id]?.status !== 'done');
  return {
    name: run.name.trim() || 'Your L1',
    symbol: run.symbol || 'COIN',
    isTestnet,
    choices,
    evmChainId: parseGenesisEvmChainId(run.sentGenesis || run.genesis.custom) ?? run.genesis.evmChainId,
    rpcUrl: run.rpcUrl,
    done,
    now: stage === 'nodes' && !run.validators.length ? 'node' : (next?.part ?? null),
    live: run.active && currentStage(run) === null,
    oneClick: false,
    relayer: false,
    facts: {
      id: facts([['Subnet ID', out('subnet')]]),
      chain: facts([
        ['Blockchain ID', out('chain')],
        ['RPC URL', run.rpcUrl],
      ]),
      node: facts(run.validators.map((v) => ['NodeID', v.nodeID])),
      conversion: facts([['Transaction', out('convert')]]),
      manager: facts([
        ['Address', choices.vmLocation === 'l1' ? out('initialize') && GENESIS_PROXY : out('proxy')],
        ['Implementation', out('manager')],
      ]),
      staking: facts([
        ['Address', out('stakingManager')],
        ['Reward calculator', out('calculator')],
      ]),
      token: facts([['Address', out('token')]]),
      safe: facts([
        ['Safe', run.safe],
        ['PoA Manager', out('poaManager')],
      ]),
    },
  };
}

export interface QuickOptions {
  /** Empty means the connected wallet. */
  owner: string;
  staking: boolean;
  relayer: boolean;
  icm: boolean;
  nativeMinter: boolean;
  feeManager: boolean;
  rewardManager: boolean;
  txAllowList: boolean;
  contractDeployerAllowList: boolean;
}

/** One click always puts the manager on the C-Chain and hosts the node. Its messaging switch sets Warp and ICM. */
export const quickChoices = (o: Pick<QuickOptions, 'staking' | 'icm'>): L1Choices => ({
  ...DEFAULT_CHOICES,
  validatorType: o.staking ? 'pos-erc20' : 'poa',
  vmLocation: 'c-chain',
  hosting: 'managed',
  icm: o.icm,
  warp: o.icm,
});

export const QUICK_DEFAULTS: QuickOptions = {
  owner: '',
  staking: false,
  relayer: false,
  icm: true,
  nativeMinter: true,
  feeManager: false,
  rewardManager: false,
  txAllowList: false,
  contractDeployerAllowList: false,
};

/** The one-click L1 that the landing page describes, before it exists. */
export const viewOfPlan = (name: string, symbol: string, options: QuickOptions): L1View => ({
  name: name.trim() || 'Your L1',
  symbol: symbol || 'COIN',
  isTestnet: true,
  choices: quickChoices(options),
  evmChainId: null,
  rpcUrl: '',
  done: new Set(),
  now: null,
  live: false,
  oneClick: true,
  relayer: options.relayer,
  facts: {},
});

/** What each step of the one-click service makes. */
export const QUICK_PART: Record<DeploymentStep, PartId | 'relayer'> = {
  'creating-subnet': 'id',
  'deploying-validator-manager': 'manager',
  'provisioning-node': 'node',
  'reserving-relayer': 'relayer',
  'creating-chain': 'chain',
  'configuring-erc20-pos': 'staking',
  'initializing-manager': 'manager',
  'attaching-relayer': 'relayer',
  'converting-to-l1': 'conversion',
  'initializing-validator-set': 'manager',
  'deploying-icm-registry': 'relayer',
  'deploying-token-remote': 'relayer',
  'registering-remote': 'relayer',
  'starting-relayer': 'relayer',
  'bridging-initial-tokens': 'relayer',
  'verifying-l1-bootstrap': 'chain',
};

/** The steps that this request runs, in the order of the service. */
export const stepsOfJob = ({ enableManagedRelayer, validatorMode }: DeploymentJob['request']): DeploymentStep[] =>
  DEPLOYMENT_STEPS.filter(
    (step) =>
      (enableManagedRelayer || !MANAGED_RELAYER_ONLY_STEPS.includes(step)) &&
      (validatorMode?.type === 'erc20-pos' || !ERC20_POS_ONLY_STEPS.includes(step)),
  );

export function viewOfJob(
  job: DeploymentJob,
  steps: readonly DeploymentStep[],
  current: DeploymentStep | null,
): L1View {
  const { request, result } = job;
  const finished = new Set(job.completedSteps);
  const staking = request.validatorMode?.type === 'erc20-pos';
  const done = new Set<PartId>();
  const parts = new Set(steps.map((step) => QUICK_PART[step]));
  for (const part of parts) {
    // The last step only checks that the chain answers, so the chain itself exists before it
    const making = steps.filter((step) => QUICK_PART[step] === part && step !== 'verifying-l1-bootstrap');
    if (part !== 'relayer' && making.every((step) => finished.has(step))) done.add(part);
  }
  if (staking && done.has('staking')) done.add('token');
  const now = current && QUICK_PART[current];
  return {
    name: request.chainName,
    symbol: request.tokenSymbol,
    isTestnet: true,
    choices: quickChoices({ staking, icm: request.precompiles?.interoperability ?? true }),
    evmChainId: result?.evmChainId ?? null,
    rpcUrl: result?.rpcUrl ?? '',
    done,
    now: job.status === 'complete' || now === 'relayer' ? null : now,
    live: job.status === 'complete',
    oneClick: true,
    relayer: Boolean(request.enableManagedRelayer),
    facts: result
      ? {
          id: [['Subnet ID', result.subnetId]],
          chain: [
            ['Blockchain ID', result.blockchainId],
            ['RPC URL', result.rpcUrl],
          ],
          node: [['NodeID', result.nodeId]],
          manager: [['Address', result.validatorManagerAddress]],
          staking: facts([
            ['Address', result.staking?.stakingManagerAddress],
            ['Reward calculator', result.staking?.rewardCalculatorAddress],
          ]),
          token: facts([['Address', result.staking?.stakingTokenAddress]]),
          cchain: facts([
            ['MockUSDC', result.interop?.mockUsdcAddress],
            ['Token home', result.interop?.tokenHomeAddress],
            ['Token on your L1', result.interop?.tokenRemoteAddress],
            ['Relayer', result.interop?.relayerAddress],
          ]),
        }
      : {},
  };
}

/** The parts that this L1 will have, in the order of the diagram. */
export function partsOf(c: L1Choices): PartId[] {
  const owner: PartId[] =
    c.validatorType === 'pos-erc20'
      ? ['staking', 'token']
      : c.validatorType === 'pos-native'
        ? ['staking']
        : c.multisig
          ? ['safe']
          : [];
  return ['id', 'conversion', 'chain', 'node', 'manager', ...owner];
}

export const stageIndex = (c: L1Choices, stage: StageId) => ({
  at: stagesOf(c).indexOf(stage) + 1,
  of: stagesOf(c).length,
});
