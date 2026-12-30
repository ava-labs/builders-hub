import type { Lamp } from '@/components/console/room/Bay';
import type { DeploymentStep } from '@/lib/quick-l1/types';
import { stageDone, type RunState } from '@/components/toolbox/stores/createL1RunStore';
import { stagesOf, type L1Choices, type PartId, type StageId } from './model';
import type { Phase } from './runner';
import { QUICK_PART, type L1View } from './view';

/* The five instruments of the desk: which one a stage or a part belongs to, and what its lamp shows. */

export const BAYS = [
  { id: 'chain', name: 'Chain' },
  { id: 'nodes', name: 'Nodes' },
  { id: 'validators', name: 'Validators' },
  { id: 'token', name: 'Token and fees' },
  { id: 'messaging', name: 'Messaging' },
] as const;
export type BayId = (typeof BAYS)[number]['id'];

export const BAY_OF_STAGE: Record<StageId, BayId> = {
  design: 'chain',
  register: 'chain',
  nodes: 'nodes',
  convert: 'validators',
  manager: 'validators',
  staking: 'validators',
  safe: 'validators',
};
const BAY_OF_PART: Record<PartId | 'relayer', BayId> = {
  id: 'chain',
  chain: 'chain',
  node: 'nodes',
  conversion: 'validators',
  manager: 'validators',
  staking: 'validators',
  token: 'validators',
  safe: 'validators',
  cchain: 'messaging',
  relayer: 'messaging',
};
export const bayOfJobStep = (step: DeploymentStep): BayId => BAY_OF_PART[QUICK_PART[step]];

export const validatorStages = (c: L1Choices): StageId[] =>
  stagesOf(c).filter((stage) => BAY_OF_STAGE[stage] === 'validators');

/** The lamp of an instrument at rest: green when its part exists. */
export function restingLamp(bay: BayId, view: L1View, run: RunState | null): Lamp {
  const { choices: c, done } = view;
  if (bay === 'messaging' && !c.icm) return 'off';
  if (view.live) return 'ok';
  const on =
    bay === 'nodes'
      ? done.has('node')
      : bay === 'validators'
        ? Boolean(run?.active) && validatorStages(c).every((stage) => stageDone(run!, stage))
        : // The token, the fees and the ICM contract are in the genesis, so they exist when the chain does
          done.has('chain');
  return on ? 'ok' : undefined;
}

export const activeLamp = (phase: Phase): Lamp => (phase === 'busy' || phase === 'error' ? phase : 'now');

/** The lamp of an instrument while the one-click service works. */
export function jobLamp(
  bay: BayId,
  view: L1View,
  job: {
    steps: DeploymentStep[];
    finished: ReadonlySet<DeploymentStep>;
    current: DeploymentStep | null;
    failed: boolean;
  },
): Lamp {
  const own = job.steps.filter((step) => bayOfJobStep(step) === bay);
  if (!own.length) return restingLamp(bay, view, null);
  if (job.current && bayOfJobStep(job.current) === bay) return job.failed ? 'error' : 'busy';
  return own.every((step) => job.finished.has(step)) ? 'ok' : undefined;
}
