import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { desktopOnly } from '../lib/skip';
import { NAVIGATION, openDocsPage } from './docs-page';

// scripts/versions.json decides what a pinned page shows: one note while Mainnet and Fuji run the same release, or a
// switch to the page's Fuji copy while they differ. The test reads which one the page has, so it holds for both.
test('a pinned page names its release and reaches its Fuji copy', async ({ app, screen, browser }) => {
  await openDocsPage(app, browser, '/docs/rpcs/p-chain');
  // The framework has no "note" role, so the test finds the note or the switch by its name, then reads its role.
  const release = screen.getByLabel('Release');
  await expect(release).toBeVisible();
  const role = await release.getAttribute('role');
  expect(role).toMatch(/^(note|group)$/);

  if (role === 'note') {
    // With no copy, the Fuji URL opens the Mainnet page.
    await app.open('/docs/fuji/rpcs/p-chain');
    await expect(browser).toHaveURL('/docs/rpcs/p-chain', NAVIGATION);
    return;
  }
  await expect(release.getByRole('link', /^Mainnet /)).toHaveAttribute('aria-current', 'page');
  await release.getByRole('link', /^Fuji /).tap();
  await expect(browser).toHaveURL('/docs/fuji/rpcs/p-chain', NAVIGATION);
  await expect(screen.getByRole('group', 'Release').getByRole('link', /^Fuji /)).toHaveAttribute('aria-current', 'page');
});

test('a Fuji URL of a page with no Fuji copy opens the Mainnet page', async ({ app, browser }) => {
  await app.open('/docs/fuji/primary-network');
  await expect(browser).toHaveURL('/docs/primary-network', NAVIGATION);
});

test('the Fuji root opens the docs home', async ({ app, browser }) => {
  await app.open('/docs');
  const home = await browser.evaluate(() => location.pathname);
  await app.open('/docs/fuji');
  await expect(browser).toHaveURL(home, NAVIGATION);
});

test('a pinned page links to its source at the release', async ({ app, screen, browser }) => {
  await openDocsPage(app, browser, '/docs/rpcs/p-chain');
  await desktopOnly(browser, 'the page actions rail shows on desktop only');
  await expect(screen.getByRole('link', 'View source on GitHub')).toBeVisible();
});
