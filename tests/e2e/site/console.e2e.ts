import { test } from '@e2e-dev/web';
import { expect } from 'e2e';
import { fakeAuth } from '../lib/fake-auth';
import { isPhoneLayout } from '../lib/skip';
import { openAsReturningVisitor } from './helpers';

test('console opens on its dashboard', { tags: ['smoke'] }, async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console');
  await expect(browser).toHaveTitle('Console | Avalanche Builder Hub');
  await expect(screen.getByRole('heading', 'Avalanche Builder Console', { level: 1 })).toBeAttached();
  await expect(screen.getByRole('link', /^Create an L1/)).toHaveAttribute('href', '/console/create-l1');
  await expect(screen.getByRole('link', 'Get test AVAX')).toBeVisible();
});

test('unit converter shows its tool and converts without a wallet', async ({ app, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/primary-network/unit-converter');
  const tool = browser.locator('[data-console-tool="AVAX Unit Converter"]');
  await expect(tool.getByRole('heading', 'AVAX Unit Converter', { level: 1 })).toBeVisible();
  const avax = tool.getByLabel('AVAX amount');
  const nAvax = tool.getByLabel('nAVAX amount');
  const wei = tool.getByLabel('Wei amount');
  // The tool starts at 1 AVAX. An effect writes the nAVAX value, so this value also shows that React is ready.
  await expect(nAvax).toHaveValue('1000000000');
  await avax.fill('2');
  await expect(nAvax).toHaveValue('2000000000');
  await expect(wei).toHaveValue('2000000000000000000');
});

test('faucet asks for a Builder Hub account without requiring a wallet', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console/primary-network/faucet');
  // useAccountRequirements bypasses the login gate on localhost/dev; production and previews enforce it.
  const host = app.baseUrl ? new URL(app.baseUrl).hostname : '';
  if (host !== 'localhost' && host !== '127.0.0.1') {
    const gate = browser.locator('[data-console-tool-gate]');
    await expect(gate.getByRole('heading', 'To use this tool you need:')).toBeVisible();
    await expect(gate.getByText('Builder Hub Account')).toBeVisible();
    await expect(gate.getByText('Wallet connected')).toHaveCount(0);
    await expect(browser.locator('[data-console-tool]')).toHaveCount(0);
  }
  // The Testnet/Mainnet switch renders only with a connected wallet. The header offers the connection.
  await expect(screen.getByRole('button', 'Connect wallet')).toBeVisible();
});

test('signed-in visitor can paste an address on the faucet without a wallet', async ({ app, browser }) => {
  const auth = await fakeAuth(app, browser, {
    signedIn: true,
    answers: {
      'POST /api/console-log': { success: true },
      'GET /api/faucet-balance': {
        success: true,
        pChain: { balance: '100', balanceFormatted: '100', faucetAddress: 'P-fuji1faucet' },
        evmChains: [
          {
            chainId: 43113,
            chainName: 'C-Chain',
            balance: '100',
            balanceFormatted: '100',
            symbol: 'AVAX',
            faucetAddress: '0x0000000000000000000000000000000000000001',
          },
        ],
      },
      'GET /api/faucet-rate-limit': {
        success: true,
        allowed: true,
        userClaimsInWindow: 0,
        destinationClaimsInWindow: 0,
        maxClaimsPerUser: 1,
        maxClaimsPerDestination: 2,
      },
      'POST /api/evm-chain-faucet': {
        success: true,
        txHash: '0x1234567890abcdef',
        destinationAddress: '0x1111111111111111111111111111111111111111',
        amount: '0.5',
        chainId: 43113,
      },
    },
  });

  await openAsReturningVisitor(app, browser, '/console/primary-network/faucet');
  const tool = browser.locator('[data-console-tool="Testnet Faucet"]');
  await expect(tool.getByRole('heading', 'Testnet Faucet', { level: 1 })).toBeVisible();

  const cChainInput = tool.getByLabel('Recipient address').first();
  await expect(cChainInput).toBeVisible();
  const cChainButton = tool.getByRole('button', 'Request tokens').first();
  await expect(cChainButton).toBeDisabled();

  await cChainInput.fill('not-an-address');
  await cChainButton.tap();
  await expect(tool.getByText('Enter a valid EVM address (0x...).')).toBeVisible();

  await cChainInput.fill('0x1111111111111111111111111111111111111111');
  await expect(tool.getByText('Enter a valid EVM address (0x...).')).toHaveCount(0);
  await expect(cChainButton).toBeEnabled();
  await cChainButton.tap();
  await expect(tool.getByText('Tokens sent.')).toBeVisible();

  expect(auth.unanswered).toEqual([]);
});

test('console tool page keeps the site name in its title', async ({ app, browser }) => {
  await app.open('/console/primary-network/unit-converter');
  await expect(browser).toHaveTitle('AVAX Unit Converter | Avalanche Builder Hub');
});

test('console greets a new visitor with the welcome dialog', async ({ app, screen, browser }) => {
  // The visitor has answered the privacy banner. The next test covers a visitor who has not.
  await openAsReturningVisitor(app, browser, '/console', { answeredConsoleWelcome: false });
  const welcome = screen.getByRole('dialog', 'Welcome to Builder Console');
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', 'Skip').tap();
  await expect(welcome).toBeHidden();
  await expect(screen.getByRole('link', /^Create an L1/)).toBeVisible();
});

test('console welcome dialog can be skipped while the privacy banner shows', async ({ app, screen }) => {
  await app.open('/console');
  const welcome = screen.getByRole('dialog', 'Welcome to Builder Console');
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', 'Skip').tap();
  await expect(welcome).toBeHidden();
  // The open dialog hides the rest of the page from the accessibility tree. When it closes, the banner is there.
  await expect(screen.getByRole('button', 'Decline')).toBeVisible();
});

test('console does not greet a visitor again after they skip the welcome dialog', async ({ app, screen, browser }) => {
  await openAsReturningVisitor(app, browser, '/console', { answeredConsoleWelcome: false });
  const welcome = screen.getByRole('dialog', 'Welcome to Builder Console');
  await welcome.getByRole('button', 'Skip').tap();
  await expect(welcome).toBeHidden();
  await browser.reload();
  // The header wallet button renders on the client only. When it shows, the welcome dialog component has mounted.
  await expect(screen.getByRole('button', 'Connect wallet')).toBeVisible();
  // The dialog opens 800 ms after it mounts (welcome-modal.tsx). Wait longer than that, then make sure it is not there.
  await browser.evaluate(() => new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)));
  await expect(welcome).toHaveCount(0);
});

test('console connects to wallets on a computer, not on a phone', async ({ app, screen, browser }) => {
  // A tool that needs a wallet
  await openAsReturningVisitor(app, browser, '/console/layer-1/l1-validator-balance');
  await expect(screen.getByRole('heading', 'To use this tool you need:')).toBeVisible();
  const reason = screen.getByText(/The Console does not connect to wallets on phones or tablets\.$/);
  const connect = screen.getByRole('button', 'Connect wallet');
  if (await isPhoneLayout(browser)) {
    await expect(reason).toBeVisible();
    await expect(screen.getByRole('button', 'Console wallets')).toHaveCount(0);
    await connect.tap();
    await expect(reason).toHaveCount(2); // the page and the message
  } else {
    await expect(reason).toHaveCount(0);
    await connect.tap();
    await expect(screen.getByRole('dialog', 'Connect a Wallet')).toBeVisible();
  }
});
