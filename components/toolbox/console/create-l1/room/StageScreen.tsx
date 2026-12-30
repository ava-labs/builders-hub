'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { isAddress } from 'viem';
import {
  useSafeAPI,
  type AllSafesInfoResponse,
  type SafesByOwnerResponse,
} from '@/components/toolbox/hooks/useSafeAPI';
import { stageDone, type RunData, type RunValidator } from '@/components/toolbox/stores/createL1RunStore';
import { genesisJson } from './genesis';
import { explain } from './explain';
import { GENESIS_PROXY } from './actions';
import { STAGE_NAME, stagesOf, stepsOf, validatorDays, type StageId, type Step, type StepId } from './model';
import {
  Act,
  Back,
  Button,
  CopyButton,
  Field,
  Mark,
  Note,
  Row,
  TextAction,
  Wide,
  shortId,
  type MarkState,
} from '@/components/console/room/parts';
import { clearProblem, isRunning, useRunner } from './runner';
import { FLOW, type RoomState } from './useRoom';
import { useStageRunner } from './useStageRunner';
import s from '@/components/console/room/room.module.css';

/* A stage of transactions: what it does and its one button on the left, its settings and its steps on the right. */

type RunStageId = Exclude<StageId, 'design' | 'nodes'>;
interface Copy {
  title: string;
  lead: string;
  action: string;
  doneTitle: string;
  doneLead: string;
}

function copyOf(stage: RunStageId, { choices: c, name, symbol }: RunData): Copy {
  const l1 = name.trim();
  const onL1 = c.vmLocation === 'l1';
  return {
    register: {
      title: 'Register the chain',
      lead: `Two transactions put ${l1} on the P-Chain.`,
      action: 'Register the chain',
      doneTitle: `${l1} is registered`,
      doneLead: 'Validators can now run it.',
    },
    convert: {
      title: 'Convert to an L1',
      lead: 'Your validators and the Validator Manager take over from your wallet.',
      action: 'Convert to an L1',
      doneTitle: `${l1} is an L1`,
      doneLead: onL1
        ? 'It has its own validators. Next, set up the contract that manages them.'
        : 'It has its own validators.',
    },
    manager: {
      title: 'Set up the Validator Manager',
      lead: 'This contract decides who validates your L1.',
      action: 'Set up the manager',
      doneTitle: 'The Validator Manager is ready',
      doneLead: onL1 ? 'Your L1 now manages its own validators.' : 'Next, convert so that it takes control.',
    },
    staking: {
      title: 'Turn on staking',
      lead: `Anyone who stakes ${c.validatorType === 'pos-native' ? symbol : 'the token'} can validate.`,
      action: 'Turn on staking',
      doneTitle: 'Staking is on',
      doneLead: 'Anyone with enough stake can now validate.',
    },
    safe: {
      title: 'Hand control to a Safe',
      lead: 'Validator changes will then need signatures from the Safe owners.',
      action: 'Hand over control',
      doneTitle: 'The Safe is in control',
      doneLead: 'Your wallet can no longer change the validators.',
    },
  }[stage];
}

/** Steps whose result the user may already have. */
const REUSE: Partial<Record<StepId, string>> = {
  subnet: 'Use a Subnet ID I already have',
  chain: 'Use a chain I already have',
  library: 'Use one I already deployed',
  manager: 'Use one I already deployed',
  proxy: 'Use one I already deployed',
  token: 'Use a token I already have',
  stakingManager: 'Use one I already deployed',
  calculator: 'Use one I already deployed',
  poaManager: 'Use one I already deployed',
};

function ReuseField({
  step,
  onUse,
  onClose,
}: {
  step: Step;
  onUse: (id: StepId, value: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const use = async () => {
    setChecking(true);
    const found = await onUse(step.id, value.trim());
    setChecking(false);
    setProblem(found);
    if (!found) onClose();
  };
  return (
    <div className="py-3">
      <Field
        label={step.id === 'subnet' ? 'Subnet ID' : step.id === 'chain' ? 'Blockchain ID' : `${step.tx} address`}
        mono
        value={value}
        onChange={setValue}
        problem={problem}
        placeholder={step.home === 'P' ? '2XDn…' : '0x…'}
      />
      <Act note={<TextAction onClick={onClose}>Cancel</TextAction>}>
        <Button quiet onClick={use} disabled={!value.trim() || checking}>
          {checking ? 'Checking' : 'Use it'}
        </Button>
      </Act>
    </div>
  );
}

export function StepList({
  steps,
  room,
  onExplain,
  onUse,
}: {
  steps: Step[];
  room: RoomState;
  onExplain: (step: Step) => void;
  onUse?: (id: StepId, value: string) => Promise<string | null>;
}) {
  const { run, walletName } = room;
  const runner = useRunner();
  const [reusing, setReusing] = useState<StepId | null>(null);
  const next = steps.find((step) => run.steps[step.id]?.status !== 'done');
  const place = (step: Step) =>
    step.home === 'L1' ? run.name.trim() : step.home === 'P' ? 'P-Chain' : step.home === 'C' ? 'C-Chain' : 'the node';
  return (
    <div className={`${s.rows} ${s.run}`}>
      {steps.map((step) => {
        const record = run.steps[step.id];
        const inHand = runner.step === step.id;
        const state: MarkState =
          record?.status === 'done'
            ? 'done'
            : step !== next
              ? 'later'
              : !inHand || runner.phase === 'idle'
                ? 'now'
                : runner.phase === 'error'
                  ? 'error'
                  : runner.phase === 'sign'
                    ? 'now'
                    : 'busy';
        const phase = inHand ? runner.phase : 'idle';
        const say =
          phase === 'sign'
            ? `Confirm in ${walletName}`
            : phase === 'busy'
              ? step.id === 'signatures'
                ? 'Asking validators for signatures'
                : record?.status === 'sent'
                  ? `Sent to ${step.home === 'P' || step.home === 'C' ? 'the ' : ''}${place(step)}`
                  : 'In progress'
              : record?.status === 'sent'
                ? 'Sent. Continue to check the result.'
                : step.say;
        const reuse = onUse && step === next && !isRunning(runner.phase) && !record && REUSE[step.id];
        return (
          <div key={step.id}>
            <button type="button" className={s.row} data-s={state} data-step={step.id} onClick={() => onExplain(step)}>
              <Mark state={state} />
              <span className={s.grow}>
                <b>{step.title}</b>
                {step === next && <small>{say}</small>}
              </span>
              <span className={`${s.end} ${s.mono}`} title={record?.output}>
                {record?.status === 'done' && step.id !== 'signatures'
                  ? shortId(record.output ?? '')
                  : step.signs
                    ? place(step)
                    : 'no signature'}
              </span>
            </button>
            {reuse && reusing !== step.id && (
              <div className="pb-2 pl-8 text-[13px]">
                <TextAction onClick={() => setReusing(step.id)}>{reuse}</TextAction>
              </div>
            )}
            {reuse && reusing === step.id && <ReuseField step={step} onUse={onUse} onClose={() => setReusing(null)} />}
          </div>
        );
      })}
    </div>
  );
}

/** Wallets that cannot sign P-Chain transactions run the step with platform-cli, then give its transaction ID. */
function CliStep({ step, room }: { step: Step; room: RoomState }) {
  const { run, isTestnet, owner, pChain } = room;
  const [txId, setTxId] = useState('');
  const { cli = '' } = explain(step, run, isTestnet, { owner, pChain: pChain || 'your P-Chain address' });
  const genesis = run.sentGenesis || genesisJson(run.genesis, run.choices, run.symbol, owner);
  // The file that the user downloads is the genesis that the chain will have
  const keepGenesis = () => run.patch({ sentGenesis: genesis });
  return (
    <div className="mt-4">
      <pre className={s.code}>{cli}</pre>
      <div className={s.alt}>
        <CopyButton value={cli} label="Copy the command">
          Copy the command
        </CopyButton>
        {step.id === 'chain' && (
          <a
            className={s.link}
            href={`data:application/json;charset=utf-8,${encodeURIComponent(genesis)}`}
            download="genesis.json"
            onClick={keepGenesis}
          >
            Download genesis.json
          </a>
        )}
      </div>
      <div className={s.gap}>
        <Field
          label="Transaction ID"
          mono
          value={txId}
          onChange={(value) => {
            setTxId(value);
            // 32 bytes and a checksum in base58: 48 to 51 characters
            if (!/^[1-9A-HJ-NP-Za-km-z]{45,52}$/.test(value.trim())) return;
            if (step.id === 'chain') keepGenesis();
            run.record(step.id, { status: 'sent', txId: value.trim() });
          }}
          hint="Paste the ID that the command prints."
        />
      </div>
    </div>
  );
}

/* ---- the settings of each stage ---- */

function ValidatorFields({ room }: { room: RoomState }) {
  const { run, pChain } = room;
  const [open, setOpen] = useState<string | null>(null);
  const [first, ...others] = run.validators;
  const change = (nodeID: string, patch: Partial<RunValidator>) => {
    clearProblem();
    run.patch({ validators: run.validators.map((v) => (v.nodeID === nodeID ? { ...v, ...patch } : v)) });
  };
  const days = (v: RunValidator) => {
    const n = Math.floor(validatorDays(v.balance));
    return `${v.balance} AVAX, for about ${n} day${n === 1 ? '' : 's'}`;
  };
  return (
    <div className={s.rows}>
      <Row label="Manager">
        <span className={s.mono}>
          {shortId(run.choices.vmLocation === 'l1' ? GENESIS_PROXY : (run.steps.proxy?.output ?? ''))}
        </span>{' '}
        on {run.choices.vmLocation === 'l1' ? run.name.trim() : 'the C-Chain'}
      </Row>
      {(first ? [first, ...others] : []).map((v, i) => (
        <div key={v.nodeID}>
          <Row
            label={i ? `Validator ${i + 1}` : 'First validator'}
            end={
              <TextAction onClick={() => setOpen(open === v.nodeID ? null : v.nodeID)}>
                {open === v.nodeID ? 'Close' : 'Edit'}
              </TextAction>
            }
          >
            <span className={s.mono}>{shortId(v.nodeID)}</span>
            <br />
            <span className={s.mut}>{days(v)}</span>
          </Row>
          {open === v.nodeID && (
            <div className="pt-4">
              <div className={s.half}>
                <Field
                  label="Weight"
                  numeric
                  value={v.weight}
                  onChange={(x) => change(v.nodeID, { weight: Math.round(Number(x)) })}
                />
                <Field
                  label="Balance (AVAX)"
                  numeric
                  value={v.balance}
                  onChange={(x) => change(v.nodeID, { balance: Number(x) })}
                />
              </div>
              <Field
                label="Unused balance goes back to"
                mono
                value={v.balanceOwner}
                placeholder={pChain}
                onChange={(balanceOwner) => change(v.nodeID, { balanceOwner: balanceOwner.trim() })}
              />
              <Field
                label="Who can stop it on the P-Chain"
                mono
                value={v.deactivationOwner}
                placeholder={pChain}
                onChange={(deactivationOwner) => change(v.nodeID, { deactivationOwner: deactivationOwner.trim() })}
              />
              {run.validators.length > 1 && (
                <p className="pb-4">
                  <TextAction onClick={() => run.patch({ validators: run.validators.filter((x) => x !== v) })}>
                    Remove this validator
                  </TextAction>
                </p>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ManagerFields({ room }: { room: RoomState }) {
  const { run, owner } = room;
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<RunData['manager']>) => run.patch({ manager: { ...run.manager, ...patch } });
  const wrong = run.manager.owner && !isAddress(run.manager.owner);
  return (
    <div className="mb-4">
      {open && (
        <>
          <div className={s.half}>
            <Field
              label="Most weight that can change (%)"
              numeric
              value={run.manager.maximumChurnPercentage}
              problem={
                run.manager.maximumChurnPercentage >= 1 && run.manager.maximumChurnPercentage <= 20
                  ? null
                  : 'Use 1 to 20.'
              }
              onChange={(v) => set({ maximumChurnPercentage: Math.round(Number(v)) })}
            />
            <Field
              label="Churn period (seconds)"
              numeric
              value={run.manager.churnPeriodSeconds}
              onChange={(v) => set({ churnPeriodSeconds: Math.max(0, Math.round(Number(v))) })}
            />
          </div>
          <Field
            label="Owner"
            mono
            value={run.manager.owner}
            placeholder={owner}
            problem={wrong ? 'Enter a valid address.' : null}
            onChange={(v) => set({ owner: v.trim() })}
          />
        </>
      )}
      <TextAction onClick={() => setOpen(!open)}>
        {open ? 'Hide limits and owner' : 'Change limits or owner'}
      </TextAction>
    </div>
  );
}

function StakingFields({ room }: { room: RoomState }) {
  const { run } = room;
  const [more, setMore] = useState(false);
  const { staking } = run;
  const set = (patch: Partial<RunData['staking']>) => {
    clearProblem();
    run.patch({ staking: { ...staking, ...patch } });
  };
  const amount = (v: string) => (/^\d+(\.\d{1,18})?$/.test(v) ? null : 'Use a number.');
  return (
    <div className="mb-4">
      <div className={s.half}>
        <Field
          label="Minimum stake"
          value={staking.minimumStake}
          problem={amount(staking.minimumStake)}
          onChange={(minimumStake) => set({ minimumStake })}
        />
        <Field
          label="Maximum stake"
          value={staking.maximumStake}
          problem={amount(staking.maximumStake)}
          onChange={(maximumStake) => set({ maximumStake })}
        />
        <Field
          label="Minimum duration (days)"
          numeric
          value={staking.minimumDays}
          onChange={(v) => set({ minimumDays: Number(v) })}
        />
        <Field
          label="Rewards (% a year)"
          numeric
          value={staking.rewardPercent}
          onChange={(v) => set({ rewardPercent: Number(v) })}
        />
        {more && (
          <>
            <Field
              label="Minimum delegation fee (%)"
              numeric
              value={staking.delegationFeePercent}
              onChange={(v) => set({ delegationFeePercent: Number(v) })}
            />
            <Field
              label="Delegation limit (times own stake)"
              numeric
              value={staking.stakeMultiplier}
              onChange={(v) => set({ stakeMultiplier: Math.round(Number(v)) })}
            />
            <Field
              label="Tokens for 1 weight"
              value={staking.tokensPerWeight}
              problem={amount(staking.tokensPerWeight)}
              onChange={(tokensPerWeight) => set({ tokensPerWeight })}
            />
          </>
        )}
      </div>
      <TextAction onClick={() => setMore(!more)}>{more ? 'Hide' : 'Show'} delegation settings</TextAction>
    </div>
  );
}

function SafeFields({ room }: { room: RoomState }) {
  const { run, owner, isTestnet } = room;
  const { callSafeAPI } = useSafeAPI();
  const [found, setFound] = useState<{ address: string; about: string }[] | null>(null);
  const { patch, safe } = run;
  useEffect(() => {
    if (!owner) return;
    let stale = false;
    const chainId = isTestnet ? '43113' : '43114';
    (async () => {
      const { safes = [] } = await callSafeAPI<SafesByOwnerResponse>('getSafesByOwner', {
        chainId,
        ownerAddress: owner,
      });
      const info = safes.length
        ? await callSafeAPI<AllSafesInfoResponse>('getAllSafesInfo', { chainId, safeAddresses: safes })
        : { safeInfos: {} as AllSafesInfoResponse['safeInfos'] };
      if (stale) return;
      setFound(
        safes.map((address) => {
          const details = info.safeInfos[address];
          return { address, about: details ? `${details.threshold} of ${details.owners.length} owners must sign` : '' };
        }),
      );
    })().catch(() => !stale && setFound([]));
    return () => {
      stale = true;
    };
  }, [owner, isTestnet, callSafeAPI]);
  return (
    <div className="mb-4">
      {found && found.length > 0 && (
        <div className={s.field}>
          <span className={s.label} id="safe-list">
            Your Safes on the C-Chain
          </span>
          <div className={s.seg} data-stack role="radiogroup" aria-labelledby="safe-list">
            {found.map((x) => (
              <button
                key={x.address}
                type="button"
                role="radio"
                aria-checked={safe === x.address}
                onClick={() => patch({ safe: x.address })}
              >
                <span className={s.mono}>{shortId(x.address)}</span> {x.about}
              </button>
            ))}
          </div>
        </div>
      )}
      <Field
        label={found?.length ? 'Or enter an address' : 'Safe address'}
        mono
        value={safe}
        onChange={(v) => patch({ safe: v.trim() })}
        problem={safe && !isAddress(safe) ? 'Enter a valid address.' : null}
        hint={
          found === null ? (
            'Looking for your Safes on the C-Chain.'
          ) : found.length ? undefined : (
            <>
              No Safe found for this wallet.{' '}
              <TextAction href="https://wallet.ash.center">Create one in Ash Wallet</TextAction>.
            </>
          )
        }
      />
    </div>
  );
}

/** Why the stage cannot start yet, or null. */
function blockedBy(stage: RunStageId, room: RoomState): React.ReactNode {
  const { run, pBalance, isTestnet, canSignP } = room;
  if (stage === 'safe' && !isAddress(run.safe)) return 'Choose a Safe first.';
  if (stage === 'convert' && !run.validators.length) {
    return (
      <>
        Add a node first. <TextAction href={`${FLOW}/nodes`}>Go to Nodes</TextAction>
      </>
    );
  }
  if (stage === 'convert' && canSignP && !run.steps.convert) {
    const need = run.validators.reduce((sum, v) => sum + v.balance, 0);
    if (!(need > 0)) return 'Each validator needs a balance.';
    if (pBalance < need) {
      return (
        <>
          Your P-Chain balance is {pBalance.toFixed(2)} AVAX. The conversion needs {need} AVAX for the validators, plus
          the fee.{' '}
          {isTestnet && (
            <>
              <TextAction href="/console/primary-network/faucet">Get test AVAX</TextAction> or{' '}
            </>
          )}
          <TextAction href="/console/primary-network/c-p-bridge">
            {isTestnet ? 'move' : 'Move'} AVAX from the C-Chain
          </TextAction>
          .
        </>
      );
    }
  }
  return null;
}

export function StageScreen({
  stage,
  room,
  onExplain,
}: {
  stage: RunStageId;
  room: RoomState;
  onExplain: (step: Step) => void;
}) {
  const { run, connected, connect, canSignP, walletName, isTestnet } = room;
  const router = useRouter();
  const runner = useRunner();
  const { runStage, reuse } = useStageRunner();
  const steps = stepsOf(stage, run.choices);
  const left = steps.filter((step) => run.steps[step.id]?.status !== 'done');
  const next = left[0];
  const done = !next;
  const untouched = steps.every((step) => !run.steps[step.id]) && !isRunning(runner.phase);
  const copy = copyOf(stage, run);

  const stages = stagesOf(run.choices);
  const before = stages[stages.indexOf(stage) - 1];
  const after = stages[stages.indexOf(stage) + 1];
  const waitsFor = stages.slice(0, stages.indexOf(stage)).find((x) => !stageDone(run, x));
  const here = runner.stage === stage;
  const phase = here ? runner.phase : 'idle';
  const cli =
    !done && next.home === 'P' && next.signs && !canSignP && !run.steps[next.id] && phase === 'idle' && !waitsFor;
  const blocked = blockedBy(stage, room);
  const signatures = left.filter((step) => step.signs).length;

  const foot = (() => {
    if (done) {
      return (
        <Act note={after ? `Next: ${STAGE_NAME[after]}` : null}>
          <Button onClick={() => router.push(`${FLOW}/${after ?? 'done'}`)}>{after ? 'Continue' : 'Finish'}</Button>
        </Act>
      );
    }
    if (waitsFor) {
      return (
        <Act note={<TextAction href={`${FLOW}/${waitsFor}`}>Finish {STAGE_NAME[waitsFor]} first</TextAction>}>
          <Button disabled>{copy.action}</Button>
        </Act>
      );
    }
    if (!connected) {
      return (
        <Act>
          <Button onClick={connect}>Connect wallet</Button>
        </Act>
      );
    }
    if (cli) {
      return (
        <Note tone="plain">
          <p>
            {walletName} cannot sign P-Chain transactions here. Run the command, or{' '}
            <TextAction onClick={connect}>connect Core</TextAction>.
          </p>
        </Note>
      );
    }
    if (isRunning(phase)) {
      return (
        <Act note={phase === 'sign' ? null : 'You can close this page and come back.'}>
          <Button disabled>{phase === 'sign' ? `Confirm in ${walletName}` : 'Working'}</Button>
        </Act>
      );
    }
    return (
      <>
        {phase === 'error' && runner.problem && (
          <Note tone="error">
            <p>{runner.problem.message}</p>
            {runner.problem.links.length > 0 && (
              <p className="flex flex-wrap gap-x-4">
                {runner.problem.links.map((l) => (
                  <TextAction key={l.href} href={l.href}>
                    {l.label}
                  </TextAction>
                ))}
              </p>
            )}
          </Note>
        )}
        {blocked && (
          <Note>
            <p>{blocked}</p>
          </Note>
        )}
        {stage === 'convert' && !run.steps.convert && !blocked && (
          <Note>
            <p>You cannot undo this or change the manager address later.</p>
          </Note>
        )}
        {stage === 'staking' && !isTestnet && !run.steps.ownership && (
          <Note>
            <p>On mainnet, you cannot go back to Proof of Authority after this stage.</p>
          </Note>
        )}
        <Act
          note={
            signatures ? `${signatures} signature${signatures > 1 ? 's, one after the other' : ''}` : 'No signature'
          }
        >
          <Button onClick={() => void runStage(stage)} disabled={Boolean(blocked) || isRunning(runner.phase)}>
            {phase === 'error' ? 'Try again' : untouched ? copy.action : 'Continue'}
          </Button>
        </Act>
      </>
    );
  })();

  return (
    <Wide
      title={done ? copy.doneTitle : copy.title}
      lead={done ? copy.doneLead : copy.lead}
      foot={foot}
      back={before && <Back href={`${FLOW}/${before}`} />}
    >
      {stage === 'convert' && <ValidatorFields room={room} />}
      {stage === 'staking' && !run.steps.stakingInit && !isRunning(phase) && <StakingFields room={room} />}
      {stage === 'safe' && !run.steps.poaManager && !isRunning(phase) && <SafeFields room={room} />}
      {stage === 'manager' && !run.steps.initialize && !isRunning(phase) && <ManagerFields room={room} />}
      <StepList steps={steps} room={room} onExplain={onExplain} onUse={waitsFor || !connected ? undefined : reuse} />
      {cli && <CliStep step={next} room={room} />}
    </Wide>
  );
}
