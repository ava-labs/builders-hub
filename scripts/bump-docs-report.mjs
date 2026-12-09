// @ts-check

/**
 * The docs report of the bump PR (.github/workflows/bump-container-versions.yml): for each product and network whose
 * pin moved, how each pinned doc file (scripts/pinned-docs.mjs) differs between the old tag and the new one.
 *
 * Usage: node scripts/bump-docs-report.mjs <old-versions.json> <new-versions.json> <out.md> <status.json>
 *
 * The workflow runs this file with bare Node and installs nothing: import only Node built-ins and
 * ./pinned-docs.mjs (which imports ./pick-release-version.mjs).
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  PINNED_DOCS,
  PRODUCTS,
  blobDirUrl,
  blobUrl,
  pageLinksTo,
  pinRef,
  pinVersion,
  rawUrl,
  resolvePath,
} from './pinned-docs.mjs';

/** @typedef {import('./pinned-docs.mjs').PinnedDoc} PinnedDoc */
/** @typedef {import('./pinned-docs.mjs').PinNetwork} PinNetwork */
/** @typedef {import('./pinned-docs.mjs').Product} Product */
/** @typedef {import('./pinned-docs.mjs').VersionPins} VersionPins */

/** @typedef {'unchanged' | 'changed' | 'moved' | 'missing'} RowStatus */

/**
 * One pinned file at the old tag and the new one.
 * @typedef {object} Row
 * @property {string} title
 * @property {RowStatus} status
 * @property {string | null} oldPath the file's path at the old release, from its path history
 * @property {string | null} newPath its path at the new release; for a missing file, the path that was not found
 * @property {number} added
 * @property {number} removed
 * @property {string} diff the hunks of the diff, empty when the text is the same or the file is missing
 * @property {string | null} oldUrl the file at the old tag on GitHub, null when it is not there
 * @property {string | null} newUrl the file at the new tag on GitHub, null when it is not there
 */

/**
 * A pin that moved, and the rows of the docs that follow it.
 * @typedef {object} Section
 * @property {Product} product
 * @property {PinNetwork} network
 * @property {string} from the old pin
 * @property {string} to the new pin
 * @property {Row[]} rows
 */

/** @typedef {{ sections: Section[] }} DocsReport */

/** @typedef {{ added: number, removed: number, diff: string }} Diff */

/** @typedef {(url: string) => Promise<string | null>} FetchText the file's text, or null when it is not there */

/** @typedef {(oldText: string, newText: string) => Diff | Promise<Diff>} DiffText */

/** @typedef {{ state: 'success' | 'failure', description: string }} DocsStatus */

/** @typedef {(url: string) => Promise<{ status: number, text: string }>} HttpGet */

/** @param {unknown} error */
const errorMessage = (error) => (error instanceof Error ? error.message : String(error));

/**
 * @template T
 * @param {T[]} items
 * @returns {T[]}
 */
const unique = (items) => [...new Set(items)];

// A stalled request fails after this, and gets the retries any other failure gets.
const REQUEST_TIMEOUT_MS = 30_000;

/** @type {HttpGet} */
async function httpGet(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  return { status: response.status, text: await response.text() };
}

// GitHub answers a burst of requests with a 429 or a 5xx now and then, and a short wait usually clears it.
const RETRY_WAITS_MS = [500, 1500];

/**
 * One request: the text (null for a 404), or why it failed.
 *
 * @param {string} url
 * @param {HttpGet} get
 * @returns {Promise<{ text: string | null } | { failure: string }>}
 */
async function getOnce(url, get) {
  try {
    const { status, text } = await get(url);
    if (status >= 200 && status < 300) return { text };
    // Only a 404 says the file is not at that tag; any other answer says nothing about the file.
    if (status === 404) return { text: null };
    return { failure: `HTTP ${status}` };
  } catch (error) {
    return { failure: errorMessage(error) };
  }
}

/**
 * The file's text, or null when GitHub answers 404. Any other failure gets two more tries and then throws, so a
 * network blip never reads as a missing file.
 *
 * @param {string} url
 * @param {{ get?: HttpGet, wait?: (ms: number) => Promise<unknown> }} [options]
 * @returns {Promise<string | null>}
 */
export async function fetchFile(url, { get = httpGet, wait = sleep } = {}) {
  let result = await getOnce(url, get);
  for (const ms of RETRY_WAITS_MS) {
    if (!('failure' in result)) break;
    await wait(ms);
    result = await getOnce(url, get);
  }
  if ('failure' in result) {
    throw new Error(`Could not fetch ${url} after ${RETRY_WAITS_MS.length + 1} tries: ${result.failure}`);
  }
  return result.text;
}

// Past maxBuffer (1 MiB by default), spawnSync kills git and cuts its output; a docs diff stays far below this.
const MAX_DIFF_BYTES = 64 * 1024 * 1024;

/**
 * @param {string} output what git diff printed
 * @returns {Diff}
 */
function parseDiff(output) {
  const lines = output.replace(/\n$/, '').split('\n');
  // Before its first hunk, git names the two temporary files, which mean nothing in the PR.
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'));
  const hunks = firstHunk === -1 ? [] : lines.slice(firstHunk);
  return {
    added: hunks.filter((line) => line.startsWith('+')).length,
    removed: hunks.filter((line) => line.startsWith('-')).length,
    diff: hunks.join('\n'),
  };
}

/**
 * The diff of two texts by `git diff --no-index`: git is on every runner, so the report needs no package.
 *
 * @param {string} oldText
 * @param {string} newText
 * @returns {Diff}
 */
export function gitDiff(oldText, newText) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bump-docs-report-'));
  try {
    const oldFile = path.join(dir, 'old');
    const newFile = path.join(dir, 'new');
    writeFileSync(oldFile, oldText);
    writeFileSync(newFile, newText);
    // --no-ext-diff: a diff.external setting would replace git's own output.
    const result = spawnSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', oldFile, newFile], {
      encoding: 'utf8',
      maxBuffer: MAX_DIFF_BYTES,
    });
    if (result.error) throw result.error;
    // Exit 1 means the texts differ; any code but 0 or 1 is git failing.
    if (result.status !== 0 && result.status !== 1) throw new Error(`git diff failed: ${result.stderr.trim()}`);
    return parseDiff(result.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @type {Diff} */
const NO_DIFF = { added: 0, removed: 0, diff: '' };

/**
 * @param {{ oldPath: string | null, newPath: string | null, oldText: string | null, newText: string | null }} file
 * @returns {RowStatus}
 */
function classify({ oldPath, newPath, oldText, newText }) {
  if (newText === null) return 'missing';
  // A file that was not at the old tag has no old text to move from: all of it is a change.
  if (oldText === null) return 'changed';
  if (oldPath !== newPath) return 'moved';
  return oldText === newText ? 'unchanged' : 'changed';
}

/**
 * @typedef {object} FileAtTags
 * @property {Product} product
 * @property {string} fromRef
 * @property {string} toRef
 * @property {string | null} oldPath
 * @property {string | null} newPath
 */

/**
 * One file at the old tag and the new one: its row without a title, and its text at the new tag.
 *
 * @param {FileAtTags} file
 * @param {FetchText} fetchText
 * @param {DiffText} diffText
 * @returns {Promise<{ row: Omit<Row, 'title'>, newText: string | null }>}
 */
async function compareFile({ product, fromRef, toRef, oldPath, newPath }, fetchText, diffText) {
  const oldText = oldPath === null ? null : await fetchText(rawUrl(product, fromRef, oldPath));
  const newText = newPath === null ? null : await fetchText(rawUrl(product, toRef, newPath));
  const { added, removed, diff } =
    newText === null || oldText === newText ? NO_DIFF : await diffText(oldText ?? '', newText);
  return {
    newText,
    row: {
      status: classify({ oldPath, newPath, oldText, newText }),
      oldPath,
      newPath,
      added,
      removed,
      diff,
      oldUrl: oldPath !== null && oldText !== null ? blobUrl(product, fromRef, oldPath) : null,
      newUrl: newPath !== null && newText !== null ? blobUrl(product, toRef, newPath) : null,
    },
  };
}

/**
 * Runs `fn` on each item in turn, so the report never sends GitHub a burst of requests.
 *
 * @template T, U
 * @param {T[]} items
 * @param {(item: T) => Promise<U>} fn
 * @returns {Promise<U[]>}
 */
async function mapInTurn(items, fn) {
  /** @type {U[]} */
  const results = [];
  for (const item of items) results.push(await fn(item));
  return results;
}

/**
 * @typedef {object} PinMove
 * @property {Product} product
 * @property {PinNetwork} network
 * @property {string} from
 * @property {string} to
 */

/**
 * The rows of a pinned doc for a pin that moved: its page, then each embedded file that the page at the new tag
 * links to (build:remote embeds a file only where the page links to it).
 *
 * @param {PinnedDoc} doc
 * @param {PinMove} move
 * @param {FetchText} fetchText
 * @param {DiffText} diffText
 * @returns {Promise<Row[]>}
 */
async function docRows(doc, { product, from, to }, fetchText, diffText) {
  const refs = { product, fromRef: pinRef(product, from), toRef: pinRef(product, to) };
  const newPath = resolvePath(doc.paths, to);
  const page = await compareFile({ ...refs, oldPath: resolvePath(doc.paths, from), newPath }, fetchText, diffText);
  const pageRow = { title: doc.title, ...page.row };
  const pageText = page.newText;
  if (pageText === null || newPath === null) return [pageRow];

  const pageDir = blobDirUrl(product, refs.toRef, newPath);
  const linkedEmbeds = (doc.embeds ?? []).flatMap((embed) => {
    const embedPath = resolvePath(embed.paths, to);
    return embedPath !== null && pageLinksTo(pageText, pageDir, blobUrl(product, refs.toRef, embedPath))
      ? [{ oldPath: resolvePath(embed.paths, from), newPath: embedPath }]
      : [];
  });
  const embedRows = await mapInTurn(linkedEmbeds, async (paths) => ({
    title: `${doc.title} (embedded)`,
    ...(await compareFile({ ...refs, ...paths }, fetchText, diffText)).row,
  }));
  return [pageRow, ...embedRows];
}

/** @type {PinNetwork[]} */
const NETWORKS = ['mainnet', 'testnet'];

/**
 * The pins that moved, product by product. Throws for a moved pin that is missing or not a release version.
 *
 * @param {VersionPins} oldVersions
 * @param {VersionPins} newVersions
 * @returns {PinMove[]}
 */
function movedPins(oldVersions, newVersions) {
  const products = /** @type {Product[]} */ (Object.keys(PRODUCTS));
  return products.flatMap((product) =>
    NETWORKS.flatMap((network) => {
      const { pinKey } = PRODUCTS[product];
      if (oldVersions[network]?.[pinKey] === newVersions[network]?.[pinKey]) return [];
      return [
        {
          product,
          network,
          from: pinVersion(product, network, oldVersions),
          to: pinVersion(product, network, newVersions),
        },
      ];
    }),
  );
}

/**
 * Compares each pinned file at the old and the new pin, for each product and network whose pin moved. A failed
 * fetch (not a 404) rejects: the report never calls a file missing that it could not check.
 *
 * @param {object} options
 * @param {VersionPins} options.oldVersions
 * @param {VersionPins} options.newVersions
 * @param {PinnedDoc[]} [options.docs]
 * @param {FetchText} [options.fetchText]
 * @param {DiffText} [options.diffText]
 * @returns {Promise<DocsReport>}
 */
export async function buildDocsReport({
  oldVersions,
  newVersions,
  docs = PINNED_DOCS,
  fetchText = fetchFile,
  diffText = gitDiff,
}) {
  const sections = await mapInTurn(movedPins(oldVersions, newVersions), async (move) => {
    const rows = await mapInTurn(
      docs.filter((doc) => doc.product === move.product),
      (doc) => docRows(doc, move, fetchText, diffText),
    );
    return { ...move, rows: rows.flat() };
  });
  return { sections };
}

const NO_PIN_MOVED = "No pinned doc's pin moved, so this bump changes no docs page.";

// GitHub caps a PR body at 65,536 characters, and the pin diff and the updater's output need the rest.
const REPORT_BUDGET = 60_000;

/** @type {Record<PinNetwork, string>} */
const NETWORK_NAMES = { mainnet: 'Mainnet', testnet: 'Fuji' };

// Every run rebuilds the bump branch from master, so a fix pushed to the bump branch would be wiped. A re-run checks
// out the commit of the first run, so only a new run from master sees the fixed path.
const MISSING_FIX =
  'fix the path in `scripts/pinned-docs.mjs` on master in its own PR, then run this workflow again from master (Actions, Run workflow)';

/**
 * @param {Section} section
 * @returns {{ fromRef: string, toRef: string }}
 */
const sectionRefs = ({ product, from, to }) => ({ fromRef: pinRef(product, from), toRef: pinRef(product, to) });

/**
 * @param {Row} row
 * @param {string} toRef
 * @returns {string}
 */
function statusCell(row, toRef) {
  if (row.status === 'moved') return `moved from \`${row.oldPath}\``;
  if (row.status === 'missing') return `missing at ${toRef}: ${MISSING_FIX}`;
  if (row.status === 'changed' && row.oldUrl === null) return 'changed (new file)';
  return row.status;
}

/** @param {Row} row */
const pageCell = (row) => (row.newPath === null ? row.title : `${row.title} \`${row.newPath}\``);

/** @param {Row} row */
const linesCell = (row) => (row.status === 'changed' || row.status === 'moved' ? `+${row.added} -${row.removed}` : '');

/**
 * @param {Section} section
 * @returns {string}
 */
function table(section) {
  const { toRef } = sectionRefs(section);
  return [
    '| Page | Status | Lines |',
    '| --- | --- | --- |',
    ...section.rows.map((row) => `| ${pageCell(row)} | ${statusCell(row, toRef)} | ${linesCell(row)} |`),
  ].join('\n');
}

/**
 * A fence longer than any run of backticks in the text: the diff is upstream text, and a run as long as the fence
 * would close the block and let the rest render as markdown or HTML in the PR body.
 *
 * @param {string} text
 * @returns {string}
 */
function fenceFor(text) {
  const longestRun = (text.match(/`+/g) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0);
  return '`'.repeat(Math.max(3, longestRun + 1));
}

/**
 * @param {Row} row
 * @returns {string}
 */
function diffBlock(row) {
  const fence = fenceFor(row.diff);
  return [`<details><summary>${row.title}</summary>`, '', `${fence}diff`, row.diff, fence, '', '</details>'].join('\n');
}

/**
 * What stands in for a diff too long for the report: links to the file at both tags.
 *
 * @param {Row} row
 * @param {{ fromRef: string, toRef: string }} refs
 * @returns {string}
 */
function diffLinks(row, { fromRef, toRef }) {
  const links = [
    row.oldUrl === null ? null : `[${fromRef}](${row.oldUrl})`,
    row.newUrl === null ? null : `[${toRef}](${row.newUrl})`,
  ].filter((link) => link !== null);
  return `${row.title}: the diff is too long to show here. See the file at ${links.join(' and at ')}.`;
}

/**
 * @param {Section} section
 * @param {Set<Row>} cut the rows whose diffs give way to links
 * @returns {string}
 */
function renderSection(section, cut) {
  const refs = sectionRefs(section);
  const heading = `### ${PRODUCTS[section.product].name}, ${NETWORK_NAMES[section.network]}: ${refs.fromRef} to ${refs.toRef}`;
  const diffs = section.rows
    .filter((row) => row.diff !== '')
    .map((row) => (cut.has(row) ? diffLinks(row, refs) : diffBlock(row)));
  return [heading, table(section), ...diffs].join('\n\n');
}

/**
 * @param {DocsReport} report
 * @param {Set<Row>} cut
 * @returns {string}
 */
function renderWith(report, cut) {
  return [
    '## Pinned docs',
    'Each file a pinned docs page is built from (`scripts/pinned-docs.mjs`), at the old release and the new one.',
    ...report.sections.map((section) => renderSection(section, cut)),
  ].join('\n\n');
}

/**
 * The docs section of the bump PR body: per moved pin, a table of the pinned files, then each diff in a collapsed
 * block. When the text would pass `budget`, the largest diffs give way to links first, until it fits.
 *
 * @param {DocsReport} report
 * @param {number} [budget]
 * @returns {string}
 */
export function renderDocsReport(report, budget = REPORT_BUDGET) {
  if (report.sections.length === 0) return NO_PIN_MOVED;
  const largestFirst = report.sections
    .flatMap((section) => section.rows)
    .filter((row) => row.diff !== '')
    .toSorted((a, b) => b.diff.length - a.diff.length);
  for (let count = 0; count < largestFirst.length; count += 1) {
    const text = renderWith(report, new Set(largestFirst.slice(0, count)));
    if (text.length <= budget) return text;
  }
  return renderWith(report, new Set(largestFirst));
}

// GitHub's limit for a commit status description.
const STATUS_MAX = 140;

/** @param {string} text */
const clampStatus = (text) => (text.length <= STATUS_MAX ? text : `${text.slice(0, STATUS_MAX - 3)}...`);

/**
 * The "docs paths" commit status: failure when a pinned file is missing at a new tag, naming the tag.
 *
 * @param {DocsReport} report
 * @returns {DocsStatus}
 */
export function docsStatus(report) {
  if (report.sections.length === 0) return { state: 'success', description: "No pinned doc's pin moved" };
  const missing = report.sections.flatMap((section) => {
    const { toRef } = sectionRefs(section);
    return section.rows
      .filter((row) => row.status === 'missing')
      .map((row) => ({ tag: toRef, file: row.newPath ?? row.title }));
  });
  if (missing.length === 0) {
    const tags = unique(report.sections.map((section) => sectionRefs(section).toRef));
    return { state: 'success', description: clampStatus(`All pinned docs found at ${tags.join(', ')}`) };
  }
  // Both networks can move to the same tag: a file missing there counts once.
  const parts = unique(missing.map(({ tag }) => tag)).map((tag) => {
    const count = unique(missing.filter((file) => file.tag === tag).map(({ file }) => file)).length;
    return `${count} ${count === 1 ? 'file' : 'files'} missing at ${tag}`;
  });
  return { state: 'failure', description: clampStatus(parts.join('; ')) };
}

/**
 * @param {string} file
 * @returns {VersionPins}
 */
function readPins(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read the pins in ${file}: ${errorMessage(error)}`);
  }
}

const USAGE = 'Usage: node scripts/bump-docs-report.mjs <old-versions.json> <new-versions.json> <out.md> <status.json>';

/**
 * @param {string[]} args
 * @returns {Promise<number>} the exit code
 */
async function main(args) {
  if (args.length !== 4) {
    console.error(USAGE);
    return 1;
  }
  const [oldFile, newFile, outFile, statusFile] = args;
  try {
    const report = await buildDocsReport({ oldVersions: readPins(oldFile), newVersions: readPins(newFile) });
    const text = `${renderDocsReport(report)}\n`;
    writeFileSync(outFile, text);
    writeFileSync(statusFile, `${JSON.stringify(docsStatus(report))}\n`);
    process.stdout.write(text);
    return 0;
  } catch (error) {
    console.error(`The docs report did not run: ${errorMessage(error)}`);
    return 1;
  }
}

// Node runs this file as the script, as opposed to a test importing it.
function runAsScript() {
  try {
    return realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (runAsScript()) process.exitCode = await main(process.argv.slice(2));
