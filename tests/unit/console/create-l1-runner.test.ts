import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS, StepFailedOnChain, type StepContext } from '@/components/toolbox/console/create-l1/room/actions';
import { DEFAULT_CHOICES, stepsOf } from '@/components/toolbox/console/create-l1/room/model';
import { clearProblem, runStage, useRunner } from '@/components/toolbox/console/create-l1/room/runner';
import { getCreateL1RunStore } from '@/components/toolbox/stores/createL1RunStore';

// The SDK's chain list needs a viem that Vitest does not resolve here, and no test reads it
vi.mock('@avalanche-sdk/client/chains', () => ({ avalanche: {}, avalancheFuji: {} }));

const store = getCreateL1RunStore(true);
const run = () => store.getState();
const ctx = { run, canSignP: () => true } as unknown as StepContext;
const step = (id: 'subnet' | 'chain') => stepsOf('register', DEFAULT_CHOICES).find((s) => s.id === id)!;

/** Replaces the chain: `send` gives an ID, `finish` gives the ID back unless told otherwise. */
function fakeChain() {
  const calls: string[] = [];
  for (const id of ['subnet', 'chain'] as const) {
    vi.spyOn(ACTIONS[id], 'send').mockImplementation(async (_, sent) => {
      calls.push(`send ${id}`);
      sent(`${id}-tx`);
      return `${id}-tx`;
    });
    vi.spyOn(ACTIONS[id], 'finish').mockImplementation(async (_, txId) => {
      calls.push(`finish ${id}`);
      return txId;
    });
  }
  return calls;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  run().reset();
  useRunner.setState({ stage: null, step: null, phase: 'idle', problem: null });
});

describe('the runner', () => {
  it('sends the transactions of a stage in order and saves their results', async () => {
    const calls = fakeChain();
    const seen: string[] = [];
    expect(await runStage('register', ctx, (s, output) => seen.push(`${s.id}=${output}`))).toBe(true);
    expect(calls).toEqual(['send subnet', 'finish subnet', 'send chain', 'finish chain']);
    expect(seen).toEqual(['subnet=subnet-tx', 'chain=chain-tx']);
    expect(run().steps.chain).toEqual({ status: 'done', txId: 'chain-tx', output: 'chain-tx' });
    expect(useRunner.getState().phase).toBe('idle');
  });

  it('does not send again after a reload while a transaction is out', async () => {
    const calls = fakeChain();
    run().record('subnet', { status: 'sent', txId: 'from-before' });
    await runStage('register', ctx, () => {});
    expect(calls).toEqual(['finish subnet', 'send chain', 'finish chain']);
    expect(run().steps.subnet?.output).toBe('from-before');
  });

  it('keeps the transaction after a timeout, and forgets it when the chain refused it', async () => {
    const calls = fakeChain();
    vi.mocked(ACTIONS.subnet.finish).mockRejectedValueOnce(new Error('P-Chain transaction confirmation timeout'));
    expect(await runStage('register', ctx, () => {})).toBe(false);
    expect(run().steps.subnet).toEqual({ status: 'sent', txId: 'subnet-tx' });
    expect(useRunner.getState()).toMatchObject({ phase: 'error', step: 'subnet' });

    vi.mocked(ACTIONS.subnet.finish).mockRejectedValueOnce(new Error('P-Chain transaction was dropped (x)'));
    await runStage('register', ctx, () => {});
    expect(run().steps.subnet).toBeUndefined();

    await runStage('register', ctx, () => {});
    expect(calls.filter((c) => c === 'send subnet')).toHaveLength(2);
  });

  it('frees the step after a revert', async () => {
    fakeChain();
    vi.mocked(ACTIONS.chain.finish).mockRejectedValueOnce(new StepFailedOnChain('reverted'));
    await runStage('register', ctx, () => {});
    expect(run().steps.subnet?.status).toBe('done');
    expect(run().steps.chain).toBeUndefined();
  });

  it('sends nothing when the wallet says no, and says so', async () => {
    fakeChain();
    vi.mocked(ACTIONS.subnet.send).mockRejectedValueOnce(
      Object.assign(new Error('User rejected the request.'), { code: 4001 }),
    );
    await runStage('register', ctx, () => {});
    expect(run().steps.subnet).toBeUndefined();
    expect(useRunner.getState().problem?.message).toBeTruthy();
    clearProblem();
    expect(useRunner.getState().phase).toBe('idle');
  });

  it('collects new signatures after the contract refused the old ones, not after a rejection in the wallet', async () => {
    run().patch({ choices: { ...DEFAULT_CHOICES, vmLocation: 'c-chain' } });
    const saved = { convert: 'convert-tx', signatures: 'old', proxy: '0x01' } as const;
    for (const [id, output] of Object.entries(saved)) run().record(id as 'convert', { status: 'done', output });
    vi.spyOn(ACTIONS.validatorSet, 'check').mockResolvedValue(null);
    const send = vi.spyOn(ACTIONS.validatorSet, 'send');

    send.mockRejectedValueOnce(Object.assign(new Error('User rejected the request.'), { code: 4001 }));
    await runStage('convert', ctx, () => {});
    expect(run().steps.signatures?.output).toBe('old');

    // The SDK sends, waits, and then throws the revert reason
    send.mockImplementationOnce(async (_, sent) => {
      sent('0xdead');
      throw new Error('initializeValidatorSet reverted: InvalidWarpMessage()');
    });
    vi.spyOn(ACTIONS.validatorSet, 'finish').mockRejectedValueOnce(new StepFailedOnChain('reverted'));
    await runStage('convert', ctx, () => {});
    expect(run().steps.validatorSet).toBeUndefined();
    expect(run().steps.signatures).toBeUndefined();
    expect(useRunner.getState().problem?.message).toMatch(/^The C-Chain refused the signatures/);
  });

  it('runs one stage at a time', async () => {
    const calls = fakeChain();
    const both = await Promise.all([runStage('register', ctx, () => {}), runStage('register', ctx, () => {})]);
    expect(both.sort()).toEqual([false, true]);
    expect(calls.filter((c) => c === 'send subnet')).toHaveLength(1);
  });

  it('knows an action for every step that signs', () => {
    expect(step('subnet').signs).toBe(true);
    expect(Object.keys(ACTIONS)).toHaveLength(17);
  });
});
