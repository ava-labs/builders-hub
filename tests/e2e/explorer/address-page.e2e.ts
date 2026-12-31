import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { DATA } from './explorer-page';

// A C-Chain address page opens on its transactions, as the Etherscan account page does, and ?tab= still opens another
// view (components/explorer-v2/evm/EvmAddress.tsx). The address is the one from the request that changed the default.
// Its data is live, so the tests check the structure, not the values.
const ADDRESS = '/explorer/mainnet/c-chain/address/0x5b702b24b00a37b61ff9d71d91fed1a629edd1df';

test('an address page opens on the Transactions tab', async ({ app, screen }) => {
  await app.open(ADDRESS);
  await expect(screen.getByRole('tab', 'Transactions')).toHaveAttribute('aria-selected', 'true', DATA);
  await expect(screen.getByRole('tab', 'Holdings')).toHaveAttribute('aria-selected', 'false');
  // the line above the table counts the rows it shows and the address's transactions, all time
  await expect(screen.getByText(/^Latest [\d,]+ of [\d,]+ transactions$/)).toBeVisible(DATA);
  await expect(screen.getByText('More Info')).toBeVisible();
});

test('?tab=holdings opens the Holdings tab', async ({ app, screen }) => {
  await app.open(`${ADDRESS}?tab=holdings`);
  await expect(screen.getByRole('tab', 'Holdings')).toHaveAttribute('aria-selected', 'true', DATA);
  await expect(screen.getByRole('tab', 'Transactions')).toHaveAttribute('aria-selected', 'false');
  await expect(screen.getByText(/^balances read from the chain/)).toBeVisible(DATA);
});

// The address holds airdropped tokens that CoinGecko does not list. Nobody moves them, so they stay.
test('the Holdings tab shows the tokens that are not on the Token List, and can hide them', async ({ app, screen }) => {
  await app.open(`${ADDRESS}?tab=holdings`);
  const unlisted = screen.getByText(/^Not on the Token List · \d+$/);
  await expect(unlisted).toBeVisible(DATA);
  const listedOnly = screen.getByRole('button', 'Listed tokens only');
  await listedOnly.tap();
  await expect(listedOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(unlisted).toBeHidden();
  await listedOnly.tap();
  await expect(unlisted).toBeVisible();
});

test('a balance request that fails is asked again', async ({ app, screen, browser }) => {
  let first = 0;
  await browser.route(/\/api\/rpc\/43114$/, async (route) => {
    // 70a08231 is balanceOf. Every balance read of the first 3 s fails, so no later part of the page's load can stand in for a retry
    if (!/70a08231/.test(route.request.postData ?? '') || (first && Date.now() - first > 3_000)) return route.continue();
    first ||= Date.now();
    await route.fulfill({ status: 502, json: { error: 'upstream unreachable' } });
  });
  await app.open(ADDRESS);
  await expect.poll(() => first, DATA).toBeGreaterThan(0);
  // the total shows only once every listed token has answered
  await expect(screen.getByRole('button', /\(\d+ listed tokens?\)$/)).toBeVisible(DATA);
});

test('a token list that fails to load is asked again', async ({ app, screen, browser }) => {
  let failed = 0;
  await browser.route(/\/api\/token-list\/43114$/, async (route) => {
    if (failed++) return route.continue();
    await route.fulfill({ status: 502, json: { error: 'token list unavailable' } });
  });
  await app.open(`${ADDRESS}?tab=holdings`);
  // the group and the total both wait for the list
  await expect(screen.getByText(/^Not on the Token List · \d+$/)).toBeVisible(DATA);
  await expect(screen.getByRole('button', /\(\d+ listed tokens?\)$/)).toBeVisible(DATA);
});

test('?tab=atomic opens the Atomic tab on C-Chain', async ({ app, screen }) => {
  await app.open(`${ADDRESS}?tab=atomic`);
  await expect(screen.getByRole('tab', 'Atomic')).toHaveAttribute('aria-selected', 'true', DATA);
  await expect(screen.getByRole('tab', 'Transactions')).toHaveAttribute('aria-selected', 'false');
  await expect(screen.getByRole('link', /Full atomic view/)).toBeVisible(DATA);
  await expect(screen.getByText(/^Imports and exports between the C-Chain/)).toBeVisible(DATA);
});
