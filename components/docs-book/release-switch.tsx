import Link from 'next/link';
import type { ReactElement } from 'react';
import { cn } from '@/lib/cn';
import type { ReleaseInfo } from '@/lib/docs/release';

const NETWORKS = [
  ['mainnet', 'Mainnet'],
  ['fuji', 'Fuji'],
] as const;

// 24px under the description and 32px above the body. The docs article puts 16px between its children and the
// description keeps a 32px bottom margin, so the block moves up 24px and adds 16px under itself.
const SPACING = '-mt-6 mb-4';

// The description gray is under 4.5:1 on the docs page in both themes; these reach it.
const QUIET_TEXT = 'text-zinc-600 dark:text-zinc-400';

/**
 * The release a pinned page documents, shown under its description. While the Fuji pin differs from Mainnet, the
 * page and its copy on the other network link to each other (`release.other`); while the pins are equal, one quiet
 * line names the release.
 */
export function ReleaseSwitch({ release, pageUrl }: { release: ReleaseInfo; pageUrl: string }): ReactElement {
  const { other } = release;
  if (!other) {
    return (
      <p role="note" aria-label="Release" className={cn(SPACING, 'text-sm', QUIET_TEXT)}>
        {`${release.product} ${release.version} · Mainnet and Fuji`}
      </p>
    );
  }
  const shown = { version: release.version, url: pageUrl };
  return (
    // A div, not a nav: app/global.css restyles an active link inside any nav.
    <div className={SPACING}>
      <div role="group" aria-label="Release" className="inline-flex items-center rounded-full border p-1">
        {NETWORKS.map(([network, name]) => {
          const isShown = network === release.network;
          const { version, url } = isShown ? shown : other;
          return (
            <Link
              key={network}
              href={url}
              aria-current={isShown ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-0.5 text-sm font-medium',
                isShown ? 'bg-fd-accent text-fd-accent-foreground' : QUIET_TEXT,
              )}
            >
              {`${name} ${version}`}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
