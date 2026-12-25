'use client';

import { useState } from 'react';
import type { RunState } from '@/components/toolbox/stores/createL1RunStore';
import { explain, partInfo, P_CHAIN_INFO, sourceUrl } from './explain';
import type { PartId, Step } from './model';
import { CopyButton, CopyRow, TextAction, shortId } from '@/components/console/room/parts';
import type { Phase } from './runner';
import { partsOf, type L1View } from './view';
import s from '@/components/console/room/room.module.css';

/* "Under the hood": the L1 drawn on the glass, and beside it what the step in hand sends. */

type Selection = PartId | 'pchain';
type Point = [x: number, y: number];
const WIDTH = 19; // of a card, in percent of the diagram

/** Where each card sits, in percent. A column holds one, two or three cards. */
function layout(view: L1View): Partial<Record<PartId, Point>> {
  const onC = view.choices.vmLocation === 'c-chain';
  const at: Partial<Record<PartId, Point>> = {};
  const column = (ids: PartId[], x: number) => {
    const rows = [[], [50], [34, 70], [27, 53, 79]][ids.length];
    ids.forEach((id, i) => (at[id] = [x, rows[i]]));
  };
  const owners = partsOf(view.choices).slice(5);
  column(['id', 'conversion'], 1.5);
  column(['chain', 'node'], onC ? 27 : 26);
  if (onC) {
    column(['manager'], 54);
    if (owners.length) column(owners, 79);
  } else {
    column(['manager', ...owners], 52);
    column(['cchain'], 79.5);
  }
  return at;
}

function Diagram({
  view,
  phase,
  selected,
  onSelect,
}: {
  view: L1View;
  phase: Phase;
  selected: Selection | null;
  onSelect: (part: Selection) => void;
}) {
  const { choices: c, done, now } = view;
  const onC = c.vmLocation === 'c-chain';
  const at = layout(view);
  const owners = partsOf(c).slice(5);
  const mid = WIDTH / 2;
  const isOn = (part: PartId) => (part === 'cchain' ? c.icm && done.has('node') : done.has(part));

  // Three elbows: across to the next column, down inside one column, and around the bottom for the Warp message
  const elbow = ([ax, ay]: Point, [bx, by]: Point) => {
    if (ax === bx) return `M${ax + mid} ${ay}V${by}`;
    const [from, to] = bx > ax ? [ax + WIDTH, bx] : [ax, bx + WIDTH];
    return `M${from} ${ay}H${(from + to) / 2}V${by}H${to}`;
  };
  const wires: { d: string; on: boolean; to: PartId }[] = [];
  const wire = (from: PartId, to: PartId, d?: string) => {
    const [a, b] = [at[from], at[to]];
    if (a && b) wires.push({ d: d ?? elbow(a, b), on: isOn(from) && isOn(to), to });
  };
  wire('id', 'chain');
  wire('chain', 'node');
  wire('node', 'conversion');
  wire('conversion', 'manager', `M${1.5 + mid} ${at.conversion![1]}V95H${at.manager![0] + mid}V${at.manager![1]}`);
  owners.forEach((part, i) => wire(i ? owners[i - 1] : 'manager', part));
  if (c.icm) {
    const [x, y] = at.chain!;
    const end = onC ? 'H52.5' : `H${at.cchain![0] + mid}V${at.cchain![1]}`;
    wires.push({ d: `M${x + mid} ${y}V16${end}`, on: done.has('node'), to: 'cchain' });
  }

  const state = (part: PartId) => (now === part ? 'now' : isOn(part) ? 'on' : undefined);
  const reading = (part: PartId): string => {
    if (part === 'cchain') return c.icm ? 'Through ICM' : 'No ICM';
    if (now === part) {
      return { idle: 'Next', sign: 'Confirm in your wallet', busy: 'In progress', error: 'Stopped' }[phase];
    }
    if (!done.has(part)) return 'Planned';
    if (part === 'chain') return String(view.evmChainId ?? 'Ready');
    const value = view.facts[part]?.[0]?.[1];
    return value ? shortId(value) : 'Ready';
  };
  const frames: [string, number, number, Selection][] = [
    ['P-Chain', 0, 22, 'pchain'],
    [view.name, 25, onC ? 23 : 48, 'chain'],
    ['C-Chain', onC ? 52.5 : 78, onC ? 47.5 : 22, 'cchain'],
  ];

  return (
    <div className={s.diagram} role="group" aria-label={`The parts of ${view.name}`}>
      {frames.map(([label, left, width, part]) => (
        <button
          key={label}
          type="button"
          className={s.frame}
          style={{ left: `${left}%`, width: `${width}%` }}
          onClick={() => onSelect(part)}
        >
          {label}
        </button>
      ))}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        {wires.map((w) => (
          <path key={w.d} d={w.d} data-s={w.on ? 'on' : now === w.to ? 'now' : undefined} />
        ))}
      </svg>
      <span className={s.wireName} style={{ left: onC ? '40%' : '38%', top: '95%' }}>
        Warp
      </span>
      {c.icm && (
        <span className={s.wireName} style={{ left: onC ? '45%' : '62%', top: '16%' }}>
          ICM
        </span>
      )}
      {(Object.entries(at) as [PartId, Point][]).map(([part, [x, y]]) => (
        <button
          key={part}
          type="button"
          className={s.card}
          data-s={state(part)}
          aria-pressed={selected === part}
          style={{ left: `${x}%`, top: `${y}%`, width: `${WIDTH}%` }}
          onClick={() => onSelect(part)}
        >
          <b>{part === 'chain' ? 'Chain' : partInfo(part, c, view.name).title}</b>
          <small>{reading(part)}</small>
        </button>
      ))}
    </div>
  );
}

function PartSheet({ part, view, onBack }: { part: Selection; view: L1View; onBack?: () => void }) {
  const info = part === 'pchain' ? P_CHAIN_INFO : partInfo(part, view.choices, view.name);
  const known = part === 'pchain' ? [] : (view.facts[part] ?? []);
  return (
    <>
      <h2>{info.title}</h2>
      <p>{info.text}</p>
      {known.length > 0 && (
        <section>
          {known.map(([label, value]) => (
            <CopyRow key={label + value} label={label} value={value} />
          ))}
        </section>
      )}
      <div className={s.alt}>
        <TextAction href={info.docs}>Docs</TextAction>
        {onBack && <TextAction onClick={onBack}>Back to this step</TextAction>}
      </div>
    </>
  );
}

const HOME_TEXT = { P: 'the P-Chain', C: 'the C-Chain' } as const;

function StepSheet({
  step,
  run,
  view,
  wallet,
}: {
  step: Step;
  run: RunState;
  view: L1View;
  wallet: { owner: string; pChain: string };
}) {
  const e = explain(step, run, view.isTestnet, wallet);
  const where = step.home === 'L1' ? view.name : step.home === 'node' ? '' : HOME_TEXT[step.home];
  return (
    <>
      <h2 className={s.mono}>{step.tx}</h2>
      <p>
        {step.home === 'node'
          ? 'A Builder Hub service'
          : step.signs
            ? `A transaction on ${where}`
            : 'No signature from you'}
      </p>
      <section>
        <h3>What it sends</h3>
        <pre className={s.code}>{JSON.stringify(e.fields, null, 2)}</pre>
      </section>
      <section>
        <h3>What changes</h3>
        <p>{e.changes}</p>
      </section>
      {e.cli && (
        <section>
          <h3>
            Same step with platform-cli
            <CopyButton value={e.cli} label="Copy the command">
              Copy
            </CopyButton>
          </h3>
          <pre className={s.code}>{e.cli}</pre>
        </section>
      )}
      <div className={s.alt}>
        {e.docs && <TextAction href={e.docs}>Docs</TextAction>}
        {e.source && <TextAction href={sourceUrl(e.source)}>{e.source}</TextAction>}
      </div>
    </>
  );
}

export function Hood({
  view,
  phase,
  step,
  run,
  wallet,
}: {
  view: L1View;
  phase: Phase;
  /** The step in hand, or the one that the user clicked in the list. */
  step: Step | null;
  run: RunState | null;
  wallet: { owner: string; pChain: string };
}) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const showStep = step && run && !selected;
  return (
    <div className={s.glass}>
      <Diagram
        view={view}
        phase={phase}
        selected={selected}
        onSelect={(part) => setSelected((now) => (now === part ? null : part))}
      />
      <div className={s.sheet} aria-live="polite">
        {showStep ? (
          <StepSheet step={step} run={run} view={view} wallet={wallet} />
        ) : (
          <PartSheet
            part={selected ?? 'chain'}
            view={view}
            onBack={step && selected ? () => setSelected(null) : undefined}
          />
        )}
      </div>
    </div>
  );
}
