'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Copy, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import s from './room.module.css';

/* The controls of the desk. Every instrument is made of these. */

export const shortId = (id: string): string => {
  if (id.startsWith('NodeID-')) return `${id.slice(0, 11)}…${id.slice(-4)}`;
  return id.length > 16 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
};
export const count = (n: number): string => n.toLocaleString('en-US');
export const millions = (n: number): string => `${(n / 1e6).toLocaleString('en-US')}M`;

export function Button({
  children,
  onClick,
  href,
  disabled,
  quiet,
  icon = <ArrowRight className="h-4 w-4 shrink-0" />,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  quiet?: boolean;
  icon?: ReactNode;
}) {
  const look = { className: s.button, 'data-quiet': quiet || undefined };
  const inside = (
    <>
      {children}
      {!quiet && !disabled && icon}
    </>
  );
  if (href) {
    return (
      <Link href={href} {...look}>
        {inside}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} {...look}>
      {inside}
    </button>
  );
}

/** A quiet text action: a link when it goes somewhere, a button when it does something. */
export function TextAction({ children, onClick, href }: { children: ReactNode; onClick?: () => void; href?: string }) {
  if (!href) {
    return (
      <button type="button" className={s.link} onClick={onClick}>
        {children}
      </button>
    );
  }
  const away = !href.startsWith('/console');
  return (
    <Link href={href} className={s.link} target={away ? '_blank' : undefined} rel={away ? 'noreferrer' : undefined}>
      {children}
    </Link>
  );
}

export const Back = ({ href, children = 'Back' }: { href: string; children?: ReactNode }) => (
  <Link href={href} className={s.back}>
    <ArrowLeft className="h-4 w-4" />
    {children}
  </Link>
);

export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
  stack,
  hideLabel,
}: {
  label: string;
  options: { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
  stack?: boolean;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <>
      <span id={id} className={hideLabel ? 'sr-only' : s.label}>
        {label}
      </span>
      <div className={s.seg} role="radiogroup" aria-labelledby={id} data-stack={stack || undefined}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </>
  );
}

export function Toggle({
  label,
  on,
  onChange,
  hint,
  lock,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  hint?: string;
  /** Why the switch cannot move. */
  lock?: string | null;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={Boolean(lock)}
      className={s.row}
      onClick={() => !lock && onChange(!on)}
    >
      <span className={s.grow}>
        {label}
        {(lock || hint) && <small>{lock || hint}</small>}
      </span>
      <span className={s.switch} aria-hidden />
    </button>
  );
}

export function Field({
  label,
  value,
  onChange,
  onFocus,
  hint,
  problem,
  mono,
  numeric,
  placeholder,
  children,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  onFocus?: () => void;
  hint?: ReactNode;
  problem?: string | null;
  mono?: boolean;
  numeric?: boolean;
  placeholder?: string;
  /** A control inside the field, on the right. */
  children?: ReactNode;
}) {
  const id = useId();
  // The text of the field while the user edits it: a half-typed number is not a number yet
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft !== null && String(value) !== 'NaN' && Number(draft) !== Number(value) ? null : draft;
  const input = (
    <input
      id={id}
      className={children ? undefined : cn(s.input, mono && s.mono)}
      value={shown ?? (Number.isNaN(value) ? '' : value)}
      onChange={(e) => {
        if (numeric) setDraft(e.target.value);
        onChange(e.target.value);
      }}
      onFocus={onFocus}
      onBlur={() => setDraft(null)}
      inputMode={numeric ? 'decimal' : undefined}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      aria-invalid={Boolean(problem)}
      aria-describedby={problem || hint ? `${id}-hint` : undefined}
    />
  );
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.label}>
        {label}
      </label>
      {children ? (
        <div className={s.input} data-bad={problem ? '' : undefined}>
          {input}
          {children}
        </div>
      ) : (
        input
      )}
      {(problem || hint) && (
        <p id={`${id}-hint`} className={cn(s.hint, problem && s.bad)}>
          {problem || hint}
        </p>
      )}
    </div>
  );
}

export const Row = ({ label, children, end }: { label: ReactNode; children: ReactNode; end?: ReactNode }) => (
  <div className={s.row}>
    <span className={s.key}>{label}</span>
    <span className={s.value}>{children}</span>
    {end && <span className={s.end}>{end}</span>}
  </div>
);

export function CopyButton({ value, label, children }: { value: string; label: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => navigator.clipboard.writeText(value).then(() => setCopied(true));
  return (
    <button
      type="button"
      className={children ? s.link : s.icon}
      onClick={copy}
      aria-label={children ? undefined : label}
    >
      {children ? copied ? 'Copied' : children : copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

export const CopyRow = ({ label, value, display }: { label: string; value: string; display?: string }) => (
  <Row label={label} end={<CopyButton value={value} label={`Copy ${label}`} />}>
    <span className={s.mono} title={value}>
      {display ?? value}
    </span>
  </Row>
);

/** An instrument opened wide: the task and its one main button on the left, the detail on the right. */
export const Wide = ({
  title,
  lead,
  foot,
  back,
  children,
}: {
  title: string;
  lead: ReactNode;
  foot: ReactNode;
  back?: ReactNode;
  children: ReactNode;
}) => (
  <div className={s.wide}>
    <div className={s.task}>
      <h2 className={s.title}>{title}</h2>
      <p className={s.lead}>{lead}</p>
      <div className={s.foot}>{foot}</div>
      {back}
    </div>
    <div className={s.detail}>{children}</div>
  </div>
);

/** An instrument at rest: one reading and a line under it. */
export const Rest = ({
  value,
  unit,
  children,
  more,
}: {
  value: ReactNode;
  unit?: string;
  children?: ReactNode;
  more?: ReactNode;
}) => (
  <div className={s.rest}>
    <strong>
      {value} {unit && <small>{unit}</small>}
    </strong>
    {children && <p>{children}</p>}
    {more}
  </div>
);

export const Act = ({ children, note }: { children: ReactNode; note?: ReactNode }) => (
  <div className={s.act}>
    {children}
    {note && <span>{note}</span>}
  </div>
);

export const Note = ({ tone, children }: { tone?: 'error' | 'plain'; children: ReactNode }) => (
  <div className={s.note} data-tone={tone} role={tone === 'error' ? 'alert' : undefined}>
    {children}
  </div>
);

export type MarkState = 'done' | 'now' | 'busy' | 'error' | 'later';
/** The state itself is the data-s of the parent. */
export const Mark = ({ state }: { state: MarkState }) => (
  <span className={s.mark} aria-hidden>
    {state === 'done' && <Check className="h-3 w-3" strokeWidth={3} />}
    {state === 'error' && <X className="h-3 w-3" strokeWidth={3} />}
  </span>
);
