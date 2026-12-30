import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { isPhoneLayout } from '../lib/skip';
import { openAsReturningVisitor } from './helpers';

// Create L1 without a wallet: what a visitor can see and set before the first signature. The transactions are in
// chain/ (Console chain tests).

const INSTRUMENTS = ['Chain', 'Nodes', 'Validators', 'Token and fees', 'Messaging'];

test('create L1 suggests a name and offers one click and the full design', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/create-l1');
  await expect(screen.getByRole('heading', 'Create an L1', { level: 2 })).toBeVisible();
  for (const name of INSTRUMENTS) await expect(screen.getByRole('region', name)).toBeAttached();

  const name = screen.getByLabel('Name');
  await expect(name).toHaveValue(/^[A-Za-z]+ [A-Za-z]+$/);
  await name.fill('Test Harbor');
  await expect(screen.getByRole('heading', 'Test Harbor', { level: 1 })).toBeVisible();
  await expect(screen.getByLabel('Token')).toHaveValue('TESTH');
  await name.fill('Test-Harbor');
  await expect(screen.getByText('Use letters, digits and spaces only.')).toBeVisible();
  await name.fill('Test Harbor');

  // The keyboard, because the badge of a local dev server covers this corner
  await screen.getByRole('button', 'Options').press('Enter');
  await expect(screen.getByRole('switch', /^Native Minter/)).toHaveAttribute('aria-checked', 'true');
  await screen.getByRole('link', 'Configure it yourself').tap();
  await expect(browser).toHaveURL(/\/console\/create-l1\/design$/);
  await expect(screen.getByRole('heading', 'Test Harbor', { level: 1 })).toBeVisible();
});

test('create L1 keeps Warp on for a manager on the L1, and ICM optional', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/create-l1/design');
  const messaging = screen.getByRole('region', 'Messaging');
  await messaging.getByRole('radio', 'Off').tap();
  await expect(messaging.getByText(/The manager on your L1 needs it/)).toBeVisible();

  await browser.goto('/console/create-l1/genesis?section=precompiles');
  const warp = screen.getByRole('switch', /^Warp/);
  await expect(warp).toHaveAttribute('aria-checked', 'true');
  await expect(warp).toHaveAttribute('aria-disabled', 'true');
});

test('create L1 marks the genesis line of the setting in hand', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/create-l1/genesis?section=fees');
  const json = screen.getByRole('complementary', 'genesis.json');
  await screen.getByLabel('Gas limit per block').fill('12000000');
  await expect(json.getByText('"gasLimit": 12000000,')).toHaveAttribute('data-hit', /.*/);
  await expect(screen.getByRole('radio', 'Custom')).toHaveAttribute('aria-checked', 'true');
});

test('a step of the old create L1 flow opens the start page', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/create-l1/create-subnet');
  await expect(browser).toHaveURL(/\/console\/create-l1$/);
  await expect(screen.getByRole('heading', 'Create an L1', { level: 2 })).toBeVisible();
});

test('create L1 leaves the sidebar open', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/create-l1');
  await expect(screen.getByRole('heading', 'Create an L1', { level: 2 })).toBeVisible();
  // A phone has no sidebar beside the page
  if (await isPhoneLayout(browser)) return;
  await expect(screen.getByRole('link', 'My L1 Dashboard')).toBeVisible();
  await expect(screen.getByRole('link', 'Change Weight (PoA)')).toBeAttached();
});
