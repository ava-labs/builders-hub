'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { STEP_LABEL, type DeploymentJob, type DeploymentStep, type TxRecord } from '@/lib/quick-l1/types';
import { useStartDeployment } from '@/hooks/useQuickL1Deploy';
import type { RunState } from '@/components/toolbox/stores/createL1RunStore';
import { bayOfJobStep, type BayId } from './bays';
import { Act, Button, Mark, Note, TextAction, shortId, type MarkState } from '@/components/console/room/parts';
import { FLOW } from './useRoom';
import { stepsOfJob } from './view';
import s from '@/components/console/room/room.module.css';

/* The one-click service at work: each instrument lists its own steps. */

export function progressOf(job: DeploymentJob) {
  const steps = stepsOfJob(job.request);
  const finished = new Set(job.completedSteps);
  // Some steps run at the same time, so the step in hand is the first one that is not finished
  const current = job.status === 'complete' ? null : (steps.find((step) => !finished.has(step)) ?? null);
  return { steps, finished, current, failed: job.status === 'failed' };
}

const LABEL: Partial<Record<DeploymentStep, string>> = {
  'creating-subnet': 'Create the ID',
  'deploying-validator-manager': 'Deploy the manager',
  'provisioning-node': 'Start a node',
  'reserving-relayer': 'Reserve a relayer',
  'creating-chain': 'Create the chain',
  'configuring-erc20-pos': 'Set up staking',
  'initializing-manager': 'Set its owner',
  'attaching-relayer': 'Start the relayer',
  'converting-to-l1': 'Convert to an L1',
  'initializing-validator-set': 'Load the validator',
  'deploying-icm-registry': 'Deploy the registry',
  'deploying-token-remote': 'Deploy the bridge',
  'registering-remote': 'Connect the bridge',
  'starting-relayer': 'Check the relayer',
  'bridging-initial-tokens': 'Send 10 MockUSDC',
  'verifying-l1-bootstrap': 'Check the chain',
};

/** The Explorer does not know the new L1 yet, so its own transactions have no page. */
const txUrl = (tx: TxRecord) => (tx.chain === 'l1' ? null : `/explorer/${tx.network}/${tx.chain}/tx/${tx.hash}`);

export function JobBay({ bay, job, run }: { bay: BayId; job: DeploymentJob; run: RunState }) {
  const router = useRouter();
  const { deploy, submitting, error } = useStartDeployment();
  const { steps, finished, current, failed } = progressOf(job);
  const again = async () => {
    const { userId: _, ...request } = job.request;
    const jobId = await deploy(request);
    if (jobId) router.replace(`${FLOW}/basic/${jobId}`);
  };
  const change = () => {
    if (!run.active) run.patch({ name: job.request.chainName, symbol: job.request.tokenSymbol });
    router.push(FLOW);
  };
  const stoppedHere = failed && current && bayOfJobStep(current) === bay;
  return (
    <>
      <div className={`${s.rows} ${s.run}`}>
        {steps
          .filter((step) => bayOfJobStep(step) === bay)
          .map((step) => {
            const state: MarkState = finished.has(step)
              ? 'done'
              : step !== current
                ? 'later'
                : failed
                  ? 'error'
                  : 'busy';
            const txs = job.evidence.find((e) => e.step === step)?.txs ?? [];
            return (
              <div key={step} className={s.row} data-s={state} title={STEP_LABEL[step]}>
                <Mark state={state} />
                <span className={s.grow}>
                  <b>{LABEL[step]}</b>
                  {txs.map((tx) => {
                    const href = txUrl(tx);
                    return (
                      <small key={tx.hash} className={s.mono} title={tx.label}>
                        {href ? (
                          <a href={href} target="_blank" rel="noreferrer">
                            {shortId(tx.hash)}
                          </a>
                        ) : (
                          shortId(tx.hash)
                        )}
                      </small>
                    );
                  })}
                </span>
              </div>
            );
          })}
      </div>
      {stoppedHere && (
        <div className={s.foot}>
          <Note tone="error">
            <p>{job.error || 'This step stopped.'}</p>
            {error && <p>{error}</p>}
          </Note>
          <Act>
            <Button onClick={again} disabled={submitting}>
              {submitting ? 'Starting' : 'Start again'}
            </Button>
            <TextAction onClick={change}>Change settings</TextAction>
          </Act>
        </div>
      )}
    </>
  );
}

export function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  return (
    <span className={s.mono}>
      {Math.floor(total / 60)}:{String(total % 60).padStart(2, '0')}
    </span>
  );
}
