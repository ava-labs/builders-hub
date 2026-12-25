import type { ReactNode } from 'react';
import Link from 'next/link';
import s from './room.module.css';

export type Lamp = 'ok' | 'now' | 'busy' | 'error' | 'off' | undefined;

/** One instrument of a desk: a lamp, a name and a reading. */
export function Bay({
  id,
  name,
  lamp,
  wired,
  lit,
  href,
  show,
  children,
}: {
  id: string;
  name: string;
  lamp?: Lamp;
  /** Draws the wire to the next instrument: true with traffic, false dashed. Leave it out for no wire. */
  wired?: boolean;
  lit?: boolean;
  href?: string;
  /** Changes when the content is a different screen, so that it fades in. */
  show?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={s.bay}
      aria-label={name}
      data-bay={id}
      data-lamp={lamp}
      data-lit={lit || undefined}
      data-wired={wired || undefined}
    >
      <div className={s.head}>
        <i />
        {href ? <Link href={href}>{name}</Link> : name}
        {wired !== undefined && <u />}
      </div>
      <div key={show} className={s.body}>
        {children}
      </div>
    </section>
  );
}
