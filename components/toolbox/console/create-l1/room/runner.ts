import { create } from 'zustand';
import {
  parseAggregationError,
  type RemediationLink,
} from '@/components/toolbox/hooks/contracts/parseAggregationError';
import { parseContractError } from '@/components/toolbox/hooks/contracts/parseContractError';
import { parseInitValidatorSetError } from '@/components/toolbox/hooks/contracts/parseInitValidatorSetError';
import { parsePChainError } from '@/components/toolbox/hooks/contracts/parsePChainError';
import { classifyEvmTxError } from '@/components/toolbox/lib/evmErrors';
import type { RunState } from '@/components/toolbox/stores/createL1RunStore';
import { isPChainTxDropped } from '@/components/toolbox/utils/pchainConfirmation';
import { ACTIONS, StepFailedOnChain, collectSignatures, managerAddress, outputOf, type StepContext } from './actions';
import { stepsOf, type StageId, type Step, type StepId } from './model';

/*
 * Runs the steps of a stage, one after the other. Its state lives outside React, so it goes on when the user looks at
 * another stage.
 */

export type Phase = 'idle' | 'sign' | 'busy' | 'error';
export interface StepProblem {
  message: string;
  links: RemediationLink[];
}

interface RunnerState {
  stage: StageId | null;
  step: StepId | null;
  phase: Phase;
  problem: StepProblem | null;
}

const IDLE: RunnerState = { stage: null, step: null, phase: 'idle', problem: null };
export const useRunner = create<RunnerState>()(() => IDLE);
export const isRunning = (phase: Phase): boolean => phase === 'sign' || phase === 'busy';
/** Clears an error, for example when the user changes the setting that caused it. */
export const clearProblem = () => {
  if (!isRunning(useRunner.getState().phase)) useRunner.setState(IDLE);
};

export function problemOf(step: Step, err: unknown, run: RunState, isTestnet = true): StepProblem {
  const plain = (message: string): StepProblem => ({ message, links: [] });
  if (step.id === 'signatures') {
    const mapped = parseAggregationError(err);
    if (mapped) return { message: mapped.message, links: mapped.remediation };
  }
  const evm = classifyEvmTxError(err);
  if (evm.kind === 'user-rejected' || evm.kind === 'receipt-timeout') return plain(evm.message);
  if (step.home === 'P' && /insufficient funds/i.test(String((err as Error)?.message))) {
    return {
      message: 'Your P-Chain balance is too low for this transaction.',
      links: [
        ...(isTestnet ? [{ label: 'Get test AVAX', href: '/console/primary-network/faucet' }] : []),
        { label: 'Move AVAX from the C-Chain', href: '/console/primary-network/c-p-bridge' },
      ],
    };
  }
  if (step.home === 'P') return plain(parsePChainError(err));
  if (step.id === 'validatorSet') {
    const mapped = parseInitValidatorSetError(err, managerAddress(run), run.choices.vmLocation === 'c-chain');
    if (mapped) return { message: mapped.message, links: mapped.remediation };
  }
  if (evm.kind === 'reverted') return plain(parseContractError(err));
  return plain(evm.message);
}

/** Runs one step to its output. Exported for the tests; the page uses runStage. */
export async function runStep(step: Step, ctx: StepContext, onPhase: (phase: Phase) => void): Promise<string> {
  const { record } = ctx.run();
  const done = (output: string, txId?: string) => {
    record(step.id, { status: 'done', output, ...(txId && { txId }) });
    return output;
  };

  if (step.id === 'node') {
    onPhase('busy');
    return done(await ctx.startHostedNode(outputOf(ctx.run(), 'subnet'), outputOf(ctx.run(), 'chain')));
  }
  if (step.id === 'signatures') {
    onPhase('busy');
    return done(await collectSignatures(ctx));
  }

  const action = ACTIONS[step.id];
  const saved = ctx.run().steps[step.id];
  let txId = saved?.status === 'sent' ? saved.txId : undefined;
  if (!txId) {
    const already = await action.check?.(ctx);
    if (already) return done(already);
    onPhase('sign');
    txId = await action.send(ctx, (id) => {
      record(step.id, { status: 'sent', txId: id });
      onPhase('busy');
    });
  }
  onPhase('busy');
  try {
    return done(await action.finish(ctx, txId), txId);
  } catch (err) {
    // Only a clear answer from the chain makes the step free again. After a timeout the transaction can still land.
    if (err instanceof StepFailedOnChain || isPChainTxDropped(err)) record(step.id, null);
    throw err;
  }
}

export async function runStage(
  stage: StageId,
  ctx: StepContext,
  onDone: (step: Step, output: string) => void,
): Promise<boolean> {
  if (isRunning(useRunner.getState().phase)) return false;
  for (const step of stepsOf(stage, ctx.run().choices)) {
    if (ctx.run().steps[step.id]?.status === 'done') continue;
    if (step.home === 'P' && step.signs && !ctx.run().steps[step.id] && !ctx.canSignP()) {
      // The page shows the command for this step, and takes its transaction ID
      useRunner.setState(IDLE);
      return false;
    }
    useRunner.setState({ stage, step: step.id, phase: 'busy', problem: null });
    try {
      const output = await runStep(step, ctx, (phase) => useRunner.setState({ phase }));
      onDone(step, output);
    } catch (err) {
      console.error(`Create L1: ${step.id} stopped`, err);
      // The chain refused the signed message: collect the signatures again on the next try
      if (step.id === 'validatorSet' && /InvalidWarpMessage/.test(String((err as Error)?.message))) {
        ctx.run().record('signatures', null);
      }
      useRunner.setState({ phase: 'error', problem: problemOf(step, err, ctx.run(), ctx.isTestnet) });
      return false;
    }
  }
  useRunner.setState(IDLE);
  return true;
}
