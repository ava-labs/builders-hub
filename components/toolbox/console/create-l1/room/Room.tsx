'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Check, X } from 'lucide-react';
import { useSidebar } from '@/components/ui/sidebar';
import { useDeploymentStatus } from '@/hooks/useQuickL1Deploy';
import { currentStage, stageDone } from '@/components/toolbox/stores/createL1RunStore';
import { AvaxGame } from '@/components/toolbox/console/create-l1/basic/AvaxGame';
import {
  BAYS,
  BAY_OF_STAGE,
  activeLamp,
  bayOfJobStep,
  jobLamp,
  restingLamp,
  validatorStages,
  type BayId,
} from './bays';
import { DesignBay } from './Design';
import { GenesisScreen } from './GenesisScreen';
import { Hood } from './Hood';
import { Elapsed, JobBay, progressOf } from './Job';
import { LandingChain, LandingOptions } from './Landing';
import { Live, Resting, useBlockHeight } from './Live';
import { STAGE_NAME, stagesOf, stepsOf, suggestName, symbolFrom, type StageId, type Step } from './model';
import { DockerNodes, HostedNodes } from './Nodes';
import { jobEntry, listL1 } from './useStageRunner';
import { Rest, TextAction, count } from '@/components/console/room/parts';
import { Bay, type Lamp } from '@/components/console/room/Bay';
import { RoomWindow } from '@/components/console/room/RoomWindow';
import { useRunner } from './runner';
import { StageScreen } from './StageScreen';
import { FLOW, useRoom, type RoomState } from './useRoom';
import { QUICK_DEFAULTS, viewOfJob, viewOfPlan, viewOfRun, type L1View, type QuickOptions } from './view';
import s from '@/components/console/room/room.module.css';

/*
 * The control room. It is the layout of /console/create-l1, so the window and the desk stay in place while the user
 * goes from stage to stage. The path says what the desk shows; the run and the wallet say how far it is.
 */

type Screen = { id: 'landing' | 'genesis' | 'done' } | { id: 'stage'; stage: StageId } | { id: 'job'; jobId: string };

function screenOf(pathname: string): Screen {
  const [first, second] = pathname.slice(FLOW.length + 1).split('/');
  if (first === 'basic' && second) return { id: 'job', jobId: second };
  if (first === 'genesis' || first === 'done') return { id: first };
  if (first in STAGE_NAME) return { id: 'stage', stage: first as StageId };
  return { id: 'landing' };
}

const subscribeNever = () => () => {};
/** False on the server and in the render that hydrates: there the saved run is not known yet. */
const useHydrated = () =>
  useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );

/** The room needs the width: the sidebar closes on the way in, and opens again on the way out if it was open. */
function useClosedSidebar() {
  const { open, setOpen } = useSidebar();
  const latest = useRef({ open, setOpen });
  latest.current = { open, setOpen };
  useEffect(() => {
    if (!latest.current.open) return;
    latest.current.setOpen(false);
    return () => latest.current.setOpen(true);
  }, []);
}

/** Do not wait for a wallet that never answers. */
const WALLET_PATIENCE_MS = 2500;
function useWaited(ms: number) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return waited;
}

/* ---- the desk ---- */

const FLOW_HEIGHT = 476;
function deskLayout(screen: Screen, active: BayId | null, live: boolean, open: boolean, tall: boolean) {
  const even = 'repeat(5, minmax(0, 1fr))';
  const fr = (list: number[]) => list.map((n) => `minmax(0, ${n}fr)`).join(' ');
  if (screen.id === 'landing') return { height: open ? 452 : tall ? 400 : 372, cols: fr([1.85, 1, 1, 1, 1]) };
  if (live) return { height: 330, cols: fr([1.45, 1, 1, 1, 1]) };
  if (screen.id === 'job' || screen.id === 'done') return { height: tall ? 400 : 372, cols: even };
  if (screen.id === 'stage' && screen.stage === 'design')
    return { height: FLOW_HEIGHT, cols: fr([1.3, 0.95, 1.15, 1, 0.95]) };
  return { height: FLOW_HEIGHT, cols: fr(BAYS.map((bay) => (bay.id === active ? 4.1 : 1))) };
}

/** Where the name of an instrument leads while a run is open. */
function bayHref(bay: BayId, { run }: RoomState): string {
  if (bay === 'chain') return `${FLOW}/${run.active ? 'register' : 'design'}`;
  if (bay === 'nodes') return `${FLOW}/nodes`;
  if (bay === 'token') return `${FLOW}/genesis?section=fees`;
  if (bay === 'messaging') return `${FLOW}/design`;
  const own = validatorStages(run.choices);
  return `${FLOW}/${own.find((stage) => !stageDone(run, stage)) ?? own[own.length - 1]}`;
}

/* ---- the sill ---- */

function Stages({ room, at }: { room: RoomState; at: StageId }) {
  const { run } = room;
  const strip = useRef<HTMLDivElement>(null);
  // On a phone the strip is wider than the screen: keep the current stage in view
  useEffect(() => {
    const current = strip.current?.querySelector<HTMLElement>('[aria-current]');
    if (current) strip.current!.scrollLeft = current.offsetLeft - strip.current!.offsetLeft - 16;
  }, [at]);
  return (
    <div ref={strip} role="navigation" aria-label="Stages" className={s.stages}>
      {stagesOf(run.choices).map((stage) => {
        const done = stageDone(run, stage);
        return (
          <Link
            key={stage}
            href={`${FLOW}/${stage}`}
            data-done={done || undefined}
            aria-current={stage === at ? 'step' : undefined}
          >
            {done && stage !== at && <Check className="h-3.5 w-3.5" aria-label="Done:" />}
            {STAGE_NAME[stage]}
          </Link>
        );
      })}
    </div>
  );
}

/* ---- the room ---- */

export function Room({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const screen = screenOf(pathname);
  const room = useRoom();
  const { run, settled, isTestnet, owner, pChain } = room;
  const runner = useRunner();
  const hydrated = useHydrated();
  const waited = useWaited(WALLET_PATIENCE_MS);
  const ready = hydrated && (settled || waited);
  useClosedSidebar();

  const [options, setOptions] = useState<QuickOptions>(QUICK_DEFAULTS);
  const [open, setOpen] = useState(false);
  const [hood, setHood] = useState(false);
  const [game, setGame] = useState(false);
  const [picked, setPicked] = useState<{ path: string; step: Step } | null>(null);

  const { job, error: jobError } = useDeploymentStatus(screen.id === 'job' ? screen.jobId : null);
  const shownJob = screen.id === 'job' && job?.jobId === screen.jobId ? job : null;
  const progress = shownJob && progressOf(shownJob);

  // A first visit gets a name, so that one click is enough
  const { patch } = run;
  const nameless = ready && !run.active && !run.name && !run.symbol;
  const wantsName = nameless && (screen.id === 'landing' || pathname === `${FLOW}/design`);
  const named = useRef(false);
  useEffect(() => {
    if (!wantsName) {
      named.current = false; // after "Start a different L1" the next one gets a name too
      return;
    }
    if (named.current) return;
    named.current = true;
    const name = suggestName();
    patch({ name, symbol: symbolFrom(name) });
  }, [wantsName, patch]);

  // A path that this run does not have: a stage of other choices, or "done" before the end
  const now = currentStage(run);
  const lost =
    (screen.id === 'stage' && !stagesOf(run.choices).includes(screen.stage)) ||
    (screen.id === 'done' && (!run.active || now !== null));
  const goTo = run.active ? `${FLOW}/${now ?? 'done'}` : FLOW;
  useEffect(() => {
    if (hydrated && settled && lost) router.replace(goTo);
  }, [hydrated, settled, lost, goTo, router]);

  const stage = screen.id === 'genesis' ? 'design' : screen.id === 'stage' ? screen.stage : null;
  const finished = shownJob?.status === 'complete' && Boolean(shownJob.result);
  const simulated = screen.id === 'job' && screen.jobId.startsWith('mock_');
  const live = screen.id === 'done' || finished;
  // The other tools read the console's list of L1s: a finished one-click L1 belongs there
  const listed = useRef<string | null>(null);
  useEffect(() => {
    if (!shownJob || !finished || simulated || listed.current === shownJob.jobId) return;
    listed.current = shownJob.jobId;
    const entry = jobEntry(shownJob);
    if (entry) listL1(entry);
  }, [shownJob, finished, simulated]);
  const planning = screen.id === 'landing' && isTestnet && !run.active;
  const view: L1View = shownJob
    ? viewOfJob(shownJob, progress!.steps, progress!.current)
    : planning
      ? viewOfPlan(run.name, run.symbol, options)
      : viewOfRun(run, isTestnet, stage);
  const viewRun = shownJob || planning ? null : run;

  const active: BayId | null =
    stage && stage !== 'design' ? BAY_OF_STAGE[stage] : screen.id === 'genesis' ? 'chain' : null;
  const lit: BayId | null = active ?? (screen.id === 'landing' ? 'chain' : null);
  const here = stage !== null && runner.stage === stage;
  const phase = here ? runner.phase : progress?.failed ? 'error' : progress?.current ? 'busy' : 'idle';
  const steps = stage ? stepsOf(stage, run.choices) : [];
  const inHand =
    (picked?.path === pathname && picked.step) ||
    (here && steps.find((step) => step.id === runner.step)) ||
    steps.find((step) => run.steps[step.id]?.status !== 'done') ||
    null;
  const canHood = screen.id !== 'landing' && !(screen.id === 'job' && !shownJob);
  const hoodOn = canHood && hood;
  // On a phone the room is longer than the screen. A new screen, and the diagram, start at its top.
  const self = useRef<HTMLDivElement>(null);
  const toTop = () => {
    const pane = self.current?.closest('[data-console-pane]');
    if (pane) pane.scrollTop = 0;
  };
  useEffect(toTop, [pathname]);
  const explainStep = (step: Step) => {
    setPicked({ path: pathname, step });
    setHood(true);
    toTop();
  };

  const height = useBlockHeight(live ? view : null);
  const lamps = BAYS.map(({ id }): Lamp => {
    if (!ready) return undefined;
    if (progress && !finished) return jobLamp(id, view, progress);
    if (id === active) return activeLamp(phase);
    return restingLamp(id, view, viewRun);
  });
  const tall = screen.id === 'landing' ? run.active : Boolean(progress?.failed);
  const { height: desk, cols } = deskLayout(screen, active, live, open && planning, tall);

  /* what stands on the glass, under the name */
  const network = isTestnet ? 'Fuji testnet' : 'Mainnet';
  const stages = stagesOf(run.choices);
  const place = ((): [string, ReactNode] => {
    if (!ready) return ['Create L1', ' '];
    if (screen.id === 'job') {
      if (!shownJob) return jobError ? ['This L1 did not load', jobError] : ['Loading', ' '];
      if (simulated && finished) return [`${view.name} is a simulation`, NOT_REAL];
      if (finished) return [`${view.name} is live`, <Dashboard key="d" where="Fuji" />];
      if (progress?.failed) return [`${view.name} did not finish`, 'Your settings are saved.'];
      return [
        `Creating ${view.name}`,
        <>
          <Elapsed since={shownJob.createdAt} /> of about {view.relayer ? 4 : 2} minutes. You can close this page and
          come back.{' '}
          <TextAction onClick={() => setGame(!game)}>
            {game ? 'Close the game' : 'Play a game while you wait'}
          </TextAction>
        </>,
      ];
    }
    if (screen.id === 'done')
      return [`${view.name} is live`, <Dashboard key="d" where={isTestnet ? 'Fuji' : 'mainnet'} />];
    if (stage)
      return [view.name, `Stage ${stages.indexOf(stage) + 1} of ${stages.length} on ${isTestnet ? 'Fuji' : 'mainnet'}`];
    return [view.name, run.active && now ? `Not finished, on ${isTestnet ? 'Fuji' : 'mainnet'}` : network];
  })();

  const sill = !ready ? null : stage ? (
    <Stages room={room} at={stage} />
  ) : progress && !finished ? (
    <>
      <div className={s.ticks} aria-hidden>
        {progress.steps.map((step) => (
          <i
            key={step}
            data-s={
              progress.finished.has(step)
                ? 'ok'
                : step !== progress.current
                  ? undefined
                  : progress.failed
                    ? 'error'
                    : 'now'
            }
          />
        ))}
      </div>
      <span role="status">
        {progress.steps.filter((step) => progress.finished.has(step)).length} of {progress.steps.length}
      </span>
    </>
  ) : live ? (
    <span>
      {simulated
        ? 'Simulated: there are no blocks'
        : !view.rpcUrl
          ? 'No RPC URL yet'
          : height === null
            ? 'Reading the chain'
            : height === 'silent'
              ? 'The RPC does not answer'
              : height === 0n
                ? 'Block 0, your genesis'
                : `Block ${count(Number(height))}`}
    </span>
  ) : (
    <span>No blocks yet</span>
  );

  const content = (bay: BayId): ReactNode => {
    if (!ready) return null;
    if (screen.id === 'landing') {
      const props = {
        room,
        options,
        setOptions: (p: Partial<QuickOptions>) => setOptions((o) => ({ ...o, ...p })),
        open,
        setOpen,
      };
      if (bay === 'chain') return <LandingChain {...props} />;
      if (planning && open) return <LandingOptions {...props} bay={bay} />;
    }
    if (screen.id === 'job' && !shownJob) return <Rest value={jobError ? 'No data' : ' '} />;
    if (live) return <Live bay={bay} view={view} run={viewRun} job={shownJob} />;
    if (shownJob && progress!.steps.some((step) => bayOfJobStep(step) === bay)) {
      return <JobBay bay={bay} job={shownJob} run={run} />;
    }
    if (screen.id === 'stage' && screen.stage === 'design') return <DesignBay bay={bay} room={room} />;
    if (bay === active) {
      if (screen.id === 'genesis') return <GenesisScreen room={room} />;
      if (stage === 'nodes') {
        return run.choices.hosting === 'managed' ? (
          <HostedNodes room={room} onExplain={explainStep} />
        ) : (
          <DockerNodes room={room} />
        );
      }
      if (stage && stage !== 'design') return <StageScreen stage={stage} room={room} onExplain={explainStep} />;
    }
    return <Resting bay={bay} view={view} run={viewRun} />;
  };

  const even = screen.id === 'job' || screen.id === 'done';
  const inFlow = stage !== null;
  return (
    <div ref={self} className={s.room} data-create-l1={screen.id === 'stage' ? screen.stage : screen.id}>
      <div className={`${s.window} ${hoodOn ? s.hoodOn : ''}`}>
        <RoomWindow />
        <div className={s.place}>
          <h1>{place[0]}</h1>
          <p>{place[1]}</p>
        </div>
        {ready && hoodOn && (
          <Hood
            key={pathname}
            view={view}
            phase={phase}
            step={inFlow ? inHand : null}
            run={viewRun}
            wallet={{ owner, pChain }}
          />
        )}
        {ready && canHood && (
          <button type="button" className={s.hoodButton} aria-pressed={hoodOn} onClick={() => setHood(!hood)}>
            {hoodOn ? (
              <>
                <X className="h-3.5 w-3.5" /> Close
              </>
            ) : (
              'Under the hood'
            )}
          </button>
        )}
        {game && progress?.current && !progress.failed && !hoodOn && (
          <div className={s.game}>
            <AvaxGame />
          </div>
        )}
      </div>
      <div className={s.sill}>{sill}</div>
      <div
        className={`${s.desk} ${even ? s.even : ''}`}
        style={{ '--desk': `${desk}px`, '--cols': cols } as CSSProperties}
      >
        {BAYS.map(({ id, name }, i) => (
          <Bay
            key={id}
            id={id}
            name={name}
            lamp={lamps[i]}
            wired={lamps[i] === 'ok' && lamps[i + 1] === 'ok'}
            lit={id === lit}
            href={ready && inFlow && id !== lit ? bayHref(id, room) : undefined}
            show={`${ready}${id === lit ? pathname : `${screen.id}${stage === 'design'}${live}`}`}
          >
            {content(id)}
          </Bay>
        ))}
      </div>
      {children}
    </div>
  );
}

/** A server without the one-click service only plays the steps (lib/quick-l1/mock-orchestrator.ts). */
const NOT_REAL = 'This server has no one-click service. It played the steps, and nothing is on Fuji.';

const Dashboard = ({ where }: { where: string }) => (
  <>
    On {where}. <TextAction href="/console/my-l1">Open the L1 dashboard</TextAction>
  </>
);
