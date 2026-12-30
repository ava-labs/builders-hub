// The create flow of the Console chain tests: a fresh L1 whose Validator Manager runs on the Fuji C-Chain, made with
// the Console's create-L1 flow (/console/create-l1), one test member per stage. The members are Design, Register (the
// subnet and the chain), Nodes (mock validator V0, no node runs), Validator Manager (5 txs) and Convert (the conversion,
// the signatures and the first validators). V0 is a mock validator (lib/mock-validator.ts), and the Primary Network
// signs every Warp message for a C-Chain manager.
//
// A test file registers the members in its serial group and then goes on with its own members:
//
//   const flow = createL1Flow({ validatorType: 'pos-erc20', ledgerPath, runId });
//   describe('...', { serial: true, retries: 0, tags: [...] }, () => {
//     for (const step of flow.steps) {
//       test(step.title, { timeout: step.timeoutMs }, ({ app, browser, screen, wallet }) =>
//         step.run({ app, browser, screen, wallet }),
//       );
//     }
//     // the file's own members read flow.state
//   });
//
// chain/poa-cchain.e2e.ts (tier 1) and chain/pos-erc20-cchain.e2e.ts use it, with the validator type and the ledger
// path as options. Tier 1 also turns on `uxChecks`: the checks of the page that cost no tx (a wrong Subnet ID, a reload
// after Register, and a rejection in the wallet), so the PoS run does not repeat them.
//
// One click starts a stage, and the page then sends its txs one after the other. sendStage follows them: it writes each
// step to the ledger before the click, takes each tx from the wallet's record in order, and waits for it on the chain.
// The page never sends a step twice (create-l1/room/runner.ts), and the sends audit counts every tx. The test compares
// the IDs and addresses that the page shows with the wallet's txs. lib/console-map.md lists the controls, the success
// signals and the traps of each stage.

import type { Browser } from '@e2e-dev/web';
import { expect, type App, type Screen } from 'e2e';
import { getAddress, type Address, type Hex } from 'viem';
import {
  EIP1967,
  FUJI,
  ValidatorStatus,
  assertFuji,
  cSlotAddress,
  chainShows,
  initialValidationId,
  managerIsValidatorSetInitialized,
  managerNodeValidationId,
  managerOwner,
  managerSubnetId,
  managerTotalWeight,
  managerValidator,
  pL1Validator,
  pSubnet,
  pTxJson,
  validationIdToHex,
  waitForCTx,
  waitForPTx,
} from './chain.ts';
import { WALLET_REJECTED, note, openAsReturningVisitor, pageAlert, waitForPage, waitForSend } from './console.ts';
import { connectCore, type CoreWallet } from './fixtures.ts';
import {
  archiveLedger,
  beginSend,
  finishSend,
  recordTx,
  setL1,
  updateLedger,
  upsertValidator,
  type LedgerSend,
} from './ledger.ts';
import { createMockValidator, nodeCredentialsJson, type MockValidator } from './mock-validator.ts';
import { deliverWithRetry } from './warp.ts';
import type { Signer } from '../wallet/signer.ts';

/** The answer to 'Who can validate'. */
export type CreateL1ValidatorType = 'poa' | 'pos-erc20';

/** The fixtures that a member of a chain test takes. Destructure them in the test, so the runner sets them up. */
export interface ChainFixtures {
  app: App;
  browser: Browser;
  screen: Screen;
  wallet: CoreWallet;
}

/** What the create members found. The test file's later members read it. */
export interface CreateL1State {
  v0?: MockValidator;
  v0ValidationId?: string;
  subnetId?: string;
  blockchainId?: string;
  validatorMessages?: Address;
  validatorManager?: Address;
  proxyAdmin?: Address;
  /** The address that the Console and the P-Chain use for the manager: the TransparentUpgradeableProxy. */
  proxy?: Address;
  conversionTxId?: string;
}

export interface CreateL1Step {
  title: string;
  timeoutMs: number;
  run: (fixtures: ChainFixtures) => Promise<void>;
}

export interface CreateL1Options {
  validatorType: CreateL1ValidatorType;
  /** The ledger of the test file. Each file has its own, so a run never mixes two L1s in one ledger. */
  ledgerPath: string;
  runId: string;
  /**
   * Goes into the seed of the mock validators, so two files of one run (one CI run ID) make different NodeIDs. No
   * prefix gives the seeds of chain/poa-cchain.e2e.ts: '<runId> V0'.
   */
  seedPrefix?: string;
  /** Runs first in member 1, before the ledger moves to the archive. Throw to stop the group before any send. */
  beforeStart?: (fixtures: ChainFixtures) => void | Promise<void>;
  /**
   * The page checks that send no tx: a wrong ID in 'Use a Subnet ID I already have', a reload after Register, and a
   * rejection in the wallet at the first contract. Tier 1 runs them; another file that makes an L1 leaves them out.
   */
  uxChecks?: boolean;
}

export interface CreateL1Flow {
  readonly state: CreateL1State;
  readonly steps: readonly CreateL1Step[];
}

const CREATE = '/console/create-l1';
const V0_WEIGHT = 100n;
const V0_BALANCE_AVAX = '0.02';
const V0_BALANCE_NAVAX = 20_000_000n;
// The VM of the chain that Create Chain makes: subnet-evm (SUBNET_EVM_VM_ID in constants/console.ts).
const SUBNET_EVM_VM_ID = 'srEXiWaHuhNyGwPUi444Tu47ZEDwxTWrbQiuD7FmgSAQ6X7Dy';

/** A Node check after a tx: the public RPC is load-balanced, and a node can lag the tx for a few seconds. */
export const CHAIN_POLL = { timeout: 90_000, interval: 2_000 };

/** The value that an earlier member put in the shared state, or an error that names it. */
export function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`An earlier member did not record ${what}.`);
  return value;
}

/** One output of a ledger step, as a string. */
export function output(send: LedgerSend, key: string): string {
  const value = send.outputs?.[key];
  if (typeof value !== 'string') throw new Error(`The ledger step '${send.step}' has no output '${key}'.`);
  return value;
}

/** One tx of a stage: its ledger step, its chain, and what the test reads from it once it is on the chain. */
export interface StageTx {
  step: string;
  chain: 'P' | 'C';
  /** An avalanchejs type such as 'pvm.CreateSubnetTx'. Default for the C-Chain: 'eth_sendTransaction'. */
  txType?: string;
  inputs?: Record<string, unknown>;
}

/** C-Chain txs with these ledger steps. */
export const cTxs = (...steps: string[]): StageTx[] => steps.map((step) => ({ step, chain: 'C' }));

/** The page stopped: it shows its error and 'Try again' in place of the button of the stage. */
const stopped = (screen: Screen) => () => screen.getByRole('button', 'Try again').isVisible();

/**
 * Follows the txs of one stage. `start` clicks its button, and the page then asks the wallet for each tx in order.
 * Returns the ledger entry of each step. A contract deploy has `outputs.address`.
 */
export async function sendStage(
  { browser, screen, signer, ledgerPath }: { browser: Browser; screen: Screen; signer: Signer; ledgerPath: string },
  txs: readonly StageTx[],
  start: () => Promise<void>,
): Promise<LedgerSend[]> {
  for (const { step, chain, inputs } of txs) beginSend(step, chain, inputs, ledgerPath);
  let from = signer.sends.length;
  await start();
  const sent: LedgerSend[] = [];
  for (const { step, chain, txType = 'eth_sendTransaction' } of txs) {
    try {
      const tx = await waitForSend(browser, signer, from, txType, { failed: stopped(screen) });
      from = signer.sends.indexOf(tx) + 1;
      recordTx(step, tx.hash, ledgerPath);
      let outputs: Record<string, unknown> | undefined;
      if (chain === 'P') await waitForPTx(tx.hash);
      else {
        const { contractAddress } = await waitForCTx(tx.hash as Hex);
        if (contractAddress) outputs = { address: getAddress(contractAddress) };
      }
      sent.push(finishSend(step, { status: 'landed', outputs }, ledgerPath));
      note(`${step}: ${outputs?.address ?? tx.hash}`);
    } catch (error) {
      finishSend(step, { status: 'failed', error: error instanceof Error ? error.message : String(error) }, ledgerPath);
      throw error;
    }
  }
  return sent;
}

/** The title of the open stage. */
export const stageTitle = (screen: Screen, title: string | RegExp) => screen.getByRole('heading', title, { level: 2 });

/** The row of a step shows a done step's ID or address, cut to its first 6 and last 4 characters. */
export async function rowShows(screen: Screen, title: string, id: string): Promise<void> {
  const row = screen.getByRole('button', new RegExp(`^${title}`));
  await expect(row).toHaveText(new RegExp(`${id.slice(0, 6)}\u2026${id.slice(-4)}`, 'i'));
}

/** Leaves a finished stage. */
export async function goOn(screen: Screen, browser: Browser, next: string, button = 'Continue'): Promise<void> {
  await screen.getByRole('button', button).click();
  await browser.waitForURL(new RegExp(`${CREATE}/${next}$`), { timeout: 60_000 });
}

/**
 * Adds a mock validator on the 'API Response' tab of the validator list (Add Validator): its
 * info.getNodeID response in 'Paste the JSON response below:', then 'Add Validator'. The card of the validator opens;
 * its header is a button named by the NodeID.
 */
export async function addValidatorFromJson(screen: Screen, mock: MockValidator): Promise<void> {
  await screen.getByRole('tab', 'API Response').click();
  await screen.getByRole('textbox', /^Paste the JSON response/).fill(nodeCredentialsJson(mock));
  await screen.getByRole('button', 'Add Validator').click();
  await expect(screen.getByRole('button', mock.nodeID)).toHaveAttribute('aria-expanded', 'true');
}

// The fields of a CreateChainTx that the test checks (platform.getTx, JSON encoding). A node that has not seen the tx
// answers 'not found', which chainShows reads as not yet.
const pCreateChainTx = (txId: string) => pTxJson<{ subnetID: string; vmID: string; chainName: string }>(txId);

/** The create members for one test file. The returned state fills as the members run. */
export function createL1Flow(options: CreateL1Options): CreateL1Flow {
  const { validatorType, ledgerPath: path, runId, seedPrefix, beforeStart, uxChecks = false } = options;
  const state: CreateL1State = {};
  const seed = (label: string) => (seedPrefix ? `${runId} ${seedPrefix} ${label}` : `${runId} ${label}`);

  // Letters, digits and spaces only (CreateChainTx).
  const name = `E2E ${validatorType === 'poa' ? 'PoA' : 'PoS'} ${runId.replace(/[^0-9]/g, '').slice(-14)}`;

  const design = async (fixtures: ChainFixtures) => {
    const { app, browser, screen, wallet } = fixtures;
    await beforeStart?.(fixtures);
    // A run makes a new L1. The last run's ledger moves to archive/, where teardown.ts still finds it.
    archiveLedger(path);
    updateLedger((ledger) => {
      ledger.runId = runId;
      ledger.baseUrl = app.baseUrl;
      ledger.l1.managerChain = 'C';
    }, path);
    await assertFuji();
    note(`run ${runId} (${validatorType}), wallet C ${wallet.signer.address}, P ${wallet.signer.pChainAddress}`);

    await openAsReturningVisitor(app, browser, CREATE);
    await expect(stageTitle(screen, 'Create an L1')).toBeVisible();
    // The header has a 'Connect wallet' button too.
    await connectCore(screen, screen.getByRole('region', 'Chain'));
    await screen.getByRole('link', 'Configure it yourself').click();
    await browser.waitForURL(/\/console\/create-l1\/design$/, { timeout: 60_000 });
    await expect(stageTitle(screen, 'Design your L1')).toBeVisible();
    await screen.getByLabel('Name').fill(name);

    // Each question is a radiogroup on the instrument that it is about.
    const answer = async (question: string, option: string) => {
      const radio = screen.getByRole('radiogroup', question).getByRole('radio', option);
      await radio.click();
      await expect(radio).toHaveAttribute('aria-checked', 'true');
    };
    // The validator type first: it resets the place of the manager.
    await answer('Who can validate', validatorType === 'poa' ? 'You choose' : 'ERC20 stakers');
    await answer('Where the manager lives', 'C-Chain');
    if (validatorType === 'poa') await answer('Who controls it', 'Wallet');
    await answer('Where they run', 'Your servers');
    await answer('ICM contract', 'On');

    const [stages, cChainTxs] = validatorType === 'poa' ? [5, 6] : [6, 12];
    await expect(screen.getByText(`Stage 1 of ${stages} on Fuji`)).toBeVisible();
    await expect(
      screen.getByText(`${cChainTxs + 3} signatures: 3 on the P-Chain, ${cChainTxs} on the C-Chain`),
    ).toBeVisible();
    await goOn(screen, browser, 'register');
  };

  const register = async ({ browser, screen, wallet }: ChainFixtures) => {
    const { signer } = wallet;
    await expect(stageTitle(screen, 'Register the chain')).toBeVisible();
    if (uxChecks) {
      // A wrong ID in 'Use a Subnet ID I already have': the page says so and asks the wallet for nothing.
      await screen.getByRole('button', 'Use a Subnet ID I already have').click();
      await screen.getByLabel('Subnet ID').fill('not-an-id');
      await screen.getByRole('button', 'Use it').click();
      await expect(screen.getByText('This is not a Subnet ID. Check every character.')).toBeVisible();
      await screen.getByRole('button', 'Cancel').click();
    }

    const [subnetTx, chainTx] = await sendStage(
      { browser, screen, signer, ledgerPath: path },
      [
        { step: 'create-subnet', chain: 'P', txType: 'pvm.CreateSubnetTx' },
        { step: 'create-chain', chain: 'P', txType: 'pvm.CreateChainTx' },
      ],
      () => screen.getByRole('button', 'Register the chain').click(),
    );
    // Each ID is the ID of its tx.
    const [subnetId] = subnetTx.txIds;
    const [blockchainId] = chainTx.txIds;
    Object.assign(state, { subnetId, blockchainId });
    setL1({ subnetId, blockchainId }, path);
    const shown = async () => {
      await waitForPage(browser, 'Register success', stageTitle(screen, `${name} is registered`));
      await rowShows(screen, 'Create the ID', subnetId);
      await rowShows(screen, 'Create the chain', blockchainId);
    };
    await shown();

    // The wallet's P-Chain address is the only owner of the subnet. The chain is on it, with subnet-evm.
    const subnet = await chainShows('the P-Chain lists the subnet', () => pSubnet(subnetId));
    expect(subnet.controlKeys).toEqual([signer.pChainAddress]);
    expect(subnet.threshold).toBe('1');
    const created = await chainShows('the P-Chain holds the CreateChainTx', () => pCreateChainTx(blockchainId));
    expect(created.subnetID).toBe(subnetId);
    expect(created.vmID).toBe(SUBNET_EVM_VM_ID);
    expect(created.chainName).toBe(name);

    if (uxChecks) {
      // The page keeps the run, so a reload does not offer the same txs again.
      const sends = signer.sends.length;
      await browser.reload();
      await shown();
      await expect(screen.getByRole('button', 'Register the chain')).toHaveCount(0);
      expect(signer.sends.length, 'a reload sent nothing').toBe(sends);
    }
    await goOn(screen, browser, 'nodes');
  };

  const addNode = async ({ browser, screen }: ChainFixtures) => {
    const v0 = createMockValidator({ label: 'V0', seed: seed('V0') });
    state.v0 = v0;
    await expect(stageTitle(screen, 'Run a node')).toBeVisible();
    // No node runs, so there is no RPC address to give. A node with the Validator role does not need one.
    await screen.getByRole('button', 'Node settings').click();
    await screen.getByRole('radiogroup', 'Role').getByRole('radio', 'Validator').click();
    await screen.getByRole('button', 'My node already runs').click();
    await screen.getByRole('textbox', 'Reply from the node').fill(nodeCredentialsJson(v0));
    await screen.getByRole('button', 'Add node').click();
    await expect(stageTitle(screen, 'Your node is ready')).toBeVisible();
    await expect(screen.getByText(v0.nodeID, { exact: true })).toBeVisible();
    await goOn(screen, browser, 'manager');
  };

  const setUpManager = async ({ browser, screen, wallet }: ChainFixtures) => {
    const { signer } = wallet;
    const subnetId = need(state.subnetId, 'the subnet ID');
    await expect(stageTitle(screen, 'Set up the Validator Manager')).toBeVisible();
    let button = 'Set up the manager';
    if (uxChecks) {
      // The wallet answers the first request as a user who clicks Reject in Core. The page says so and keeps its place.
      const sends = signer.sends.length;
      const rejection = signer.rejectNext('eth_sendTransaction');
      await screen.getByRole('button', button).click();
      await expect(pageAlert(screen, WALLET_REJECTED)).toBeVisible();
      expect(rejection.used, 'the page asked the wallet once').toBe(1);
      expect(signer.sends.length, 'the wallet sent nothing').toBe(sends);
      button = 'Try again';
    }

    const sent = await sendStage(
      { browser, screen, signer, ledgerPath: path },
      cTxs(
        'deploy-validator-messages',
        'deploy-validator-manager',
        'deploy-proxy-admin',
        'deploy-proxy',
        'initialize-validator-manager',
      ),
      () => screen.getByRole('button', button).click(),
    );
    const [library, manager, proxyAdmin, proxy] = sent.slice(0, 4).map((send) => output(send, 'address') as Address);
    Object.assign(state, { validatorMessages: library, validatorManager: manager, proxyAdmin, proxy });
    setL1(
      {
        validatorMessagesLibrary: library,
        validatorManagerImplementation: manager,
        proxyAdmin,
        validatorManager: proxy,
      },
      path,
    );
    await waitForPage(browser, 'Validator Manager success', stageTitle(screen, 'The Validator Manager is ready'));
    await rowShows(screen, 'Deploy the message library', library);
    await rowShows(screen, 'Deploy the manager', manager);
    await rowShows(screen, 'Deploy the proxy admin', proxyAdmin);
    await rowShows(screen, 'Deploy the proxy(?! admin)', proxy);

    // EIP-1967: the proxy points at the ValidatorManager, and the ProxyAdmin administers it. initialize() bound the
    // proxy to the subnet for good.
    await expect.poll(() => cSlotAddress(proxy, EIP1967.implementation), CHAIN_POLL).toBe(manager);
    await expect.poll(() => cSlotAddress(proxy, EIP1967.admin), CHAIN_POLL).toBe(proxyAdmin);
    await expect.poll(() => managerSubnetId(proxy), CHAIN_POLL).toBe(subnetId);
    await expect.poll(() => managerOwner(proxy), CHAIN_POLL).toBe(signer.address);
    await goOn(screen, browser, 'convert');
  };

  const convert = async ({ browser, screen, wallet }: ChainFixtures) => {
    const { signer } = wallet;
    const subnetId = need(state.subnetId, 'the subnet ID');
    const proxy = need(state.proxy, 'the proxy address');
    const v0 = need(state.v0, 'mock validator V0');
    const v0ValidationId = initialValidationId(subnetId, 0);
    state.v0ValidationId = v0ValidationId;
    upsertValidator(
      'V0',
      {
        nodeId: v0.nodeID,
        validationId: v0ValidationId,
        subnetId,
        weight: V0_WEIGHT.toString(),
        balance: V0_BALANCE_NAVAX.toString(),
        blsPublicKey: v0.publicKey,
        state: 'initial',
      },
      path,
    );

    await expect(stageTitle(screen, 'Convert to an L1')).toBeVisible();
    await screen.getByRole('button', 'Edit').click();
    await expect(screen.getByLabel('Weight')).toHaveValue(V0_WEIGHT.toString());
    await screen.getByLabel('Balance (AVAX)').fill(V0_BALANCE_AVAX);
    await expect(screen.getByText(new RegExp(`^${V0_BALANCE_AVAX} AVAX, for about `))).toBeVisible();

    // One click converts, collects the signatures and loads the validators.
    const SET = 'init-validator-set';
    beginSend(SET, 'C', {}, path);
    const [conversion] = await sendStage(
      { browser, screen, signer, ledgerPath: path },
      [
        {
          step: 'convert-to-l1',
          chain: 'P',
          txType: 'pvm.ConvertSubnetToL1Tx',
          inputs: { nodeId: v0.nodeID, weight: V0_WEIGHT.toString(), balance: V0_BALANCE_NAVAX.toString() },
        },
      ],
      () => screen.getByRole('button', 'Convert to an L1').click(),
    );
    const [conversionTxId] = conversion.txIds;
    state.conversionTxId = conversionTxId;
    setL1({ conversionTxId }, path);

    const tryAgain = screen.getByRole('button', 'Try again');
    // The page can send the next tx before the test has seen the conversion on the chain.
    let from = signer.sends.findIndex((send) => send.hash === conversionTxId) + 1;
    let attempts = 0;
    try {
      ({ attempts } = await deliverWithRetry({
        label: 'Load the first validators',
        log: note,
        landed: () => managerIsValidatorSetInitialized(proxy),
        // The page goes on by itself after the conversion. After an error, 'Try again' collects new signatures when the
        // contract refused the old ones.
        deliver: async () => {
          if (await tryAgain.isVisible()) await tryAgain.click();
          const tx = await waitForSend(browser, signer, from, 'eth_sendTransaction', {
            timeoutMs: 300_000,
            failed: stopped(screen),
          });
          from = signer.sends.indexOf(tx) + 1;
          recordTx(SET, tx.hash, path);
          await waitForCTx(tx.hash as Hex);
        },
      }));
      finishSend(SET, { status: 'landed', attempts }, path);
    } catch (error) {
      finishSend(SET, { status: 'failed', error: error instanceof Error ? error.message : String(error) }, path);
      throw error;
    }
    note(`the first validators are loaded after ${attempts} attempt(s)`);
    await waitForPage(browser, 'Convert success', stageTitle(screen, `${name} is an L1`));
    await rowShows(screen, 'Convert', conversionTxId);

    // The P-Chain: the manager is the proxy on the C-Chain, and V0 is the first validator.
    const subnet = await chainShows('the P-Chain names the manager', async () => {
      const read = await pSubnet(subnetId);
      return read?.managerAddress ? read : null;
    });
    expect(subnet.managerChainID).toBe(FUJI.cBlockchainId);
    expect(getAddress(String(subnet.managerAddress))).toBe(proxy);
    const validator = await chainShows('the P-Chain lists V0', () => pL1Validator(v0ValidationId));
    expect(validator.nodeId).toBe(v0.nodeID);
    expect(validator.weight).toBe(V0_WEIGHT);
    expect(validator.balance > 0n && validator.balance <= V0_BALANCE_NAVAX).toBe(true);
    expect(validator.remainingBalanceOwner.addresses).toEqual([signer.pChainAddress]);
    expect(validator.deactivationOwner.addresses).toEqual([signer.pChainAddress]);

    // The manager holds V0 as its only active validator.
    await expect.poll(() => managerTotalWeight(proxy), CHAIN_POLL).toBe(V0_WEIGHT);
    await expect
      .poll(() => managerNodeValidationId(proxy, v0.nodeID), CHAIN_POLL)
      .toBe(validationIdToHex(v0ValidationId));
    const record = await chainShows('the manager holds V0 as active', async () => {
      const read = await managerValidator(proxy, v0ValidationId);
      return read.status === ValidatorStatus.Active ? read : null;
    });
    expect(record.weight).toBe(V0_WEIGHT);
    upsertValidator('V0', { state: 'registered' }, path);

    if (validatorType === 'poa') {
      await goOn(screen, browser, 'done', 'Finish');
      await expect(screen.getByRole('heading', `${name} is live`, { level: 1 })).toBeVisible();
    } else {
      await goOn(screen, browser, 'staking');
    }
  };

  const minutes = (n: number) => n * 60_000;
  const steps: CreateL1Step[] = [
    { title: 'designs the L1', timeoutMs: minutes(5), run: design },
    { title: 'registers the chain', timeoutMs: minutes(10), run: register },
    { title: 'adds mock validator V0 as the first node', timeoutMs: minutes(3), run: addNode },
    { title: 'sets up the validator manager', timeoutMs: minutes(20), run: setUpManager },
    { title: 'converts to an L1 and loads the validator set', timeoutMs: minutes(35), run: convert },
  ];
  return { state, steps };
}
