"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Board, DetailSkeleton, SectionHeader, SubjectHeadline } from "./ui";

/* A tx page before there is a tx to show: a hash the node holds but has
   not finished with, one it has finished with that the indexer has not
   reached, or one neither has yet (a link opened the second the wallet
   sent it). Says where the tx stands while the page keeps watching, so it
   turns into the tx on its own instead of saying it does not exist. The
   first moments of an ordinary load keep the plain skeleton. */

export type AwaitStage = "looking" | "pending" | "indexing";

const QUIET_MS = 3_000;

type Step = "done" | "active" | "waiting";

const BREATHE = "animate-[root-breathe_2.4s_ease-in-out_infinite]";

function useElapsed(): number {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(start);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);
  return now - start;
}

function elapsedLabel(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

function StepDot({ state }: { state: Step }) {
  return (
    <span
      aria-hidden
      className={cn(
        "block h-2 w-2 shrink-0 rounded-full",
        state === "done" && "bg-zinc-600 dark:bg-zinc-300",
        state === "active" && cn(BREATHE, "bg-[var(--chain-accent,#E6212F)]"),
        state === "waiting" && "border border-zinc-300 dark:border-zinc-600",
      )}
    />
  );
}

function Track({ steps }: { steps: { label: string; state: Step }[] }) {
  return (
    <ol className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-0">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2.5 sm:flex-1">
          <StepDot state={s.state} />
          <span
            className={cn(
              "shrink-0 font-mono text-[10px] uppercase tracking-[0.16em]",
              s.state === "waiting" ? "text-zinc-400 dark:text-zinc-600" : "text-zinc-700 dark:text-zinc-300",
            )}
          >
            {s.label}
          </span>
          {i < steps.length - 1 && <span className="mx-3 hidden h-px flex-1 bg-zinc-200 sm:block dark:bg-zinc-800" />}
        </li>
      ))}
    </ol>
  );
}

const STEPS: Record<AwaitStage, Step[]> = {
  looking: ["active", "waiting", "waiting"],
  pending: ["done", "active", "waiting"],
  indexing: ["done", "done", "active"],
};

const STAGE_WORD: Record<AwaitStage, string> = { looking: "Looking", pending: "Pending", indexing: "Indexing" };

export function TxAwaiting({
  hash,
  stage,
  landed,
  copy,
  children,
}: {
  hash: string;
  stage: AwaitStage;
  /** the middle step's name: where the chain puts a tx ("In a block", "Accepted") */
  landed: string;
  /** what the panel says at this stage */
  copy: { title: string; body: string };
  /** what the node already knows about the tx */
  children?: React.ReactNode;
}) {
  const elapsed = useElapsed();
  if (stage === "looking" && elapsed < QUIET_MS) return <DetailSkeleton label="Transaction" />;
  const states = STEPS[stage];
  const steps = ["Broadcast", landed, "Indexed"].map((label, i) => ({ label, state: states[i] }));

  return (
    <section role="status" aria-live="polite" className="flex flex-col gap-5">
      <SectionHeader
        label="Transaction"
        action={
          <span className="flex shrink-0 items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
            <span aria-hidden className={cn(BREATHE, "block h-1.5 w-1.5 rounded-full bg-[var(--chain-accent,#E6212F)]")} />
            {STAGE_WORD[stage]}
          </span>
        }
      />
      <SubjectHeadline value={hash} copyLabel="Copy transaction hash" />

      <Board divide={false} className="flex flex-col gap-6 px-5 py-8 md:px-6 md:py-10">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p className="text-[15px] font-medium text-zinc-900 dark:text-zinc-50">{copy.title}</p>
          <span className="font-mono text-[12px] tabular-nums text-zinc-400 dark:text-zinc-500">{elapsedLabel(elapsed)}</span>
        </div>
        <p className="max-w-prose text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400">{copy.body}</p>
        <Track steps={steps} />
      </Board>

      {children}
    </section>
  );
}

/** beside the status while the page shows the node's copy: the indexed copy,
 *  with the internal calls, is still on its way. Steps aside after `ms`, the
 *  indexer's own retry window, so it never claims a wait that has ended. */
export function IndexingMark({ ms }: { ms: number }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setShown(false), ms);
    return () => clearTimeout(id);
  }, [ms]);
  if (!shown) return null;
  return (
    <span
      title="Read live from the node. The indexed copy, with internal calls, replaces it when it lands."
      className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-400 dark:text-zinc-500"
    >
      <span aria-hidden className={cn(BREATHE, "block h-1.5 w-1.5 rounded-full bg-zinc-400 dark:bg-zinc-500")} />
      Indexing
    </span>
  );
}
