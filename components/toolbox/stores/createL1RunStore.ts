import { createFlowStore } from './createFlowStore';
import { newGenesisForm } from '@/components/toolbox/console/create-l1/room/genesis';
import {
  DEFAULT_CHOICES,
  stagesOf,
  stepsOf,
  defaultValidatorBalance,
  type L1Choices,
  type StageId,
  type StepId,
} from '@/components/toolbox/console/create-l1/room/model';

/**
 * One Create L1 run for each network. It is saved in the browser, so the user can close the page and come back.
 * A transaction is recorded when the wallet sends it, not when the chain accepts it: a reload in between must not
 * offer the same transaction again.
 */

export interface StepRecord {
  /** 'sent': a transaction is out, and its result is not known yet. */
  status: 'sent' | 'done';
  txId?: string;
  /** What the step made: an ID or a contract address. */
  output?: string;
}

/** A first validator. Amounts are decimal AVAX, because JSON has no bigint. */
export interface RunValidator {
  nodeID: string;
  publicKey: string;
  proofOfPossession: string;
  weight: number;
  balance: number;
  /** P-Chain addresses. Empty means the wallet's own address. */
  balanceOwner: string;
  deactivationOwner: string;
}

export interface NodeSettings {
  role: 'validator' | 'rpc' | 'archival';
  logLevel: string;
  minDelayTarget: number;
  pruning: boolean;
  stateSync: boolean;
  debugTrace: boolean;
  txIndex: boolean;
  adminApi: boolean;
}

export const nodeSettingsFor = (role: NodeSettings['role'], isTestnet: boolean): NodeSettings => ({
  role,
  logLevel: 'info',
  minDelayTarget: 2000,
  pruning: role !== 'archival',
  stateSync: role !== 'archival',
  debugTrace: isTestnet && role !== 'validator',
  txIndex: role !== 'validator',
  adminApi: false,
});

const initialRun = (isTestnet: boolean) => ({
  /** True from the first Continue on the design page until the user finishes or discards the run. */
  active: false,
  name: '',
  symbol: '',
  choices: { ...DEFAULT_CHOICES } as L1Choices,
  genesis: newGenesisForm(isTestnet),
  steps: {} as Partial<Record<StepId, StepRecord>>,
  /** The genesis that CreateChainTx carried. */
  sentGenesis: '',
  validators: [] as RunValidator[],
  node: nodeSettingsFor(isTestnet ? 'archival' : 'validator', isTestnet),
  /** True once the user leaves the Nodes stage with a node and an RPC URL, or without them for a validator-only node. */
  nodesReady: false,
  nodeExpiresAt: '',
  rpcUrl: '',
  manager: { churnPeriodSeconds: 0, maximumChurnPercentage: 20, owner: '' },
  staking: {
    minimumStake: '1',
    maximumStake: '1000000',
    minimumDays: 1,
    rewardPercent: 5,
    delegationFeePercent: 1,
    stakeMultiplier: 10,
    tokensPerWeight: '1',
  },
  safe: '',
});

export type RunData = ReturnType<typeof initialRun>;
export type RunState = RunData & {
  patch: (data: Partial<RunData>) => void;
  record: (step: StepId, record: StepRecord | null) => void;
  reset: () => void;
};

const { getStore: getCreateL1RunStore, useStore: useCreateL1Run } = createFlowStore<RunState>({
  name: 'create-l1-run',
  storeCreator: (set, isTestnet) => ({
    ...initialRun(isTestnet),
    patch: (data) => set(data),
    record: (step, record) =>
      set(({ steps }) => {
        const next = { ...steps };
        if (record) next[step] = record;
        else delete next[step];
        return { steps: next };
      }),
    reset: () => set(initialRun(isTestnet)),
  }),
});

export { getCreateL1RunStore, useCreateL1Run };

export const newValidator = (
  node: Pick<RunValidator, 'nodeID' | 'publicKey' | 'proofOfPossession'>,
  isTestnet: boolean,
): RunValidator => ({
  ...node,
  weight: 100,
  balance: defaultValidatorBalance(isTestnet),
  balanceOwner: '',
  deactivationOwner: '',
});

/* ---- where a run is ---- */

type Progress = Pick<RunData, 'active' | 'choices' | 'steps' | 'nodesReady'>;

export function stageDone(run: Progress, stage: StageId): boolean {
  if (stage === 'design') return run.active;
  if (stage === 'nodes') return run.nodesReady;
  return stepsOf(stage, run.choices).every((step) => run.steps[step.id]?.status === 'done');
}

/** The first stage with work left, or null when the L1 is live. */
export const currentStage = (run: Progress): StageId | null =>
  stagesOf(run.choices).find((stage) => !stageDone(run, stage)) ?? null;
