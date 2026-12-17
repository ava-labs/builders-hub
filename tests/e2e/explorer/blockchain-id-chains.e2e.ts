import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { DATA } from './explorer-page';

// A chain that the catalog keys by its blockchain ID must still load its gas data and show its EVM chain ID. Kite AI's
// catalog entry (constants/l1-chains.json) holds its blockchain ID, which toStatsChainId (lib/dedicated-stats.ts) maps
// to EVM chain ID 2366. Read as a number, that ID is NaN: a gas page then sends no request and shows "Loading
// history…" for good, and the chain record prints "NaN" and "0xNaN". Printed as is, it puts the blockchain ID where
// the EVM chain ID goes. Kite has no RPC URL in the catalog, so its live readings stay empty either way, and the tests
// leave them out.

// A history chart's placeholder until its rows arrive (HistoryEmpty in components/explorer/GasMarketPage.tsx).
const LOADING = 'Loading history…';

test('kite gas page loads its gas history', async ({ app, screen }) => {
  await app.open('/explorer/mainnet/kite/gas');
  // The live readings above also link to these sheets, and their names also start with "Base Fee" and "Gas Reserved".
  // So the test finds the history blocks by their captions: the base fee band, then the gas reserved each day.
  await expect(screen.getByRole('link', /the band holds the middle half of blocks/)).toBeVisible(DATA);
  await expect(screen.getByRole('link', /per day · \d+ days/)).toBeVisible();
  await expect(screen.getByText(LOADING)).toHaveCount(0);
});

// The detail sheets behind the Gas page (components/explorer/GasMetricPage.tsx): the title of each, and a caption it
// shows only once its gas data arrives.
const SHEETS = [
  { metric: 'base-fee', title: 'Base Fee', caption: 'typical · the band holds the middle half of blocks' },
  { metric: 'fee-seasonality', title: 'Fee Seasonality', caption: 'Hour of Day · all days collapsed' },
  { metric: 'demand', title: 'Blockspace Demand', caption: 'Every buyer' },
];

for (const { metric, title, caption } of SHEETS) {
  test(`kite ${title.toLowerCase()} sheet loads its gas data`, async ({ app, screen }) => {
    await app.open(`/explorer/mainnet/kite/gas/${metric}`);
    await expect(screen.getByRole('heading', title)).toBeVisible();
    await expect(screen.getByText(caption)).toBeVisible(DATA);
    // No slot keeps its placeholder. A slot can read a second feed, which can land later.
    await expect(screen.getByText(LOADING)).toHaveCount(0, DATA);
  });
}

// Kite has no RPC URL, so the slot of the live blocks keeps its placeholder. The test reads only the daily
// utilization, which both layouts of the sheet (with a gas target or without) draw from the gas history.
test('kite utilization sheet loads its gas history', async ({ app, screen }) => {
  await app.open('/explorer/mainnet/kite/gas/utilization');
  await expect(screen.getByRole('heading', 'Utilization')).toBeVisible();
  await expect(screen.getByText(/^Daily Utilization · /)).toBeVisible(DATA);
});

// The chain record at the foot of the Overview (components/explorer-v2/evm/ChainRecord.tsx). Its identity board
// prints the EVM chain ID in decimal and hex, and the strip of its P-Chain record prints it once the chain's creation
// tx loads. The Genesis viewer further down prints the ID from the chain's genesis in the same row markup, so the test
// reads the identity board's row, the first EVM Chain ID row of the page. The role queries have no definition role:
// a CSS selector finds the row's value.
test('kite chain record shows its EVM chain ID', async ({ app, screen, browser }) => {
  await app.open('/explorer/mainnet/kite');
  const boardId = browser.locator('dt:text-is("EVM Chain ID") + dd').first();
  await expect(boardId.getByText('2366')).toBeVisible();
  await expect(boardId.getByText('0x93e')).toBeVisible();
  await expect(screen.getByText('EVM Chain ID 2366')).toBeVisible(DATA);
  await expect(screen.getByText('0xNaN')).toHaveCount(0);
  await expect(screen.getByText(/^EVM Chain ID 3USa/)).toHaveCount(0);
});
