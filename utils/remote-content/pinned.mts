// The docs pages built from a release of avalanchego or the ICM relayer (scripts/pinned-docs.mjs), fetched at the
// release that scripts/versions.json pins.
import * as fs from 'fs';
import {
  FUJI_DOCS_DIR,
  PINNED_DOCS,
  PRODUCTS,
  blobDirUrl,
  blobUrl,
  docsUrl,
  fujiOutputPath,
  pinRef,
  pinVersion,
  rawUrl,
  resolvePath,
  type DocsNetwork,
  type PinnedDoc,
  type VersionPins,
} from '../../scripts/pinned-docs.mjs';
import type { ReleaseInfo } from '../../lib/docs/release';
import { parsers } from './parsers/index.mts';
import { applyEmbeds, fetchFileContent, renderPage, savePage, type FileConfig } from './shared.mts';

/** A page and where it comes from: the raw URL of its file, or of the embed it was published without. */
type PageSource = { outputPath: string; sourceUrl: string };

/** The pinned pages left out of the site, and the ones published without an embed. */
export type PinnedRun = { leftOut: PageSource[]; withoutEmbed: PageSource[] };

type FetchText = (url: string) => Promise<string | null>;

// The Fuji copy of a page shows the release that scripts/versions.json pins for testnet.
const PIN_NETWORK = { mainnet: 'mainnet', fuji: 'testnet' } as const;

/**
 * A pinned doc's page on a network: its file at that network's pin, written at the doc's output path on Mainnet and
 * at its Fuji copy on Fuji. Null when the doc's path history has no path at that release. Throws for a missing or
 * malformed pin.
 */
export function pinnedFileConfig(doc: PinnedDoc, network: DocsNetwork, versions: VersionPins): FileConfig | null {
  const version = pinVersion(doc.product, PIN_NETWORK[network], versions);
  const filePath = resolvePath(doc.paths, version);
  if (!filePath) return null;
  const ref = pinRef(doc.product, version);
  return {
    sourceUrl: rawUrl(doc.product, ref, filePath),
    outputPath: network === 'fuji' ? fujiOutputPath(doc.outputPath) : doc.outputPath,
    title: doc.title,
    description: doc.description,
    // Relative links resolve at the same ref, so they point at the files of that release.
    contentUrl: blobDirUrl(doc.product, ref, filePath),
    editUrl: blobUrl(doc.product, ref, filePath),
    release: { product: PRODUCTS[doc.product].name, version, network },
    embeds: (doc.embeds ?? []).flatMap((embed) => {
      const embedPath = resolvePath(embed.paths, version);
      return embedPath
        ? [{ sourceUrl: rawUrl(doc.product, ref, embedPath), contentUrl: blobDirUrl(doc.product, ref, embedPath) }]
        : [];
    }),
  };
}

type Outcome = { page: PageSource; written: boolean; missingEmbeds: string[] };

// One network's page of a pinned doc: its file fetched, its embeds in place, not written yet.
type FetchedPage = {
  network: DocsNetwork;
  version: string;
  ref: string;
  config: FileConfig;
  content: string;
  missingEmbeds: string[];
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const pageOf = (config: FileConfig): PageSource => ({ outputPath: config.outputPath, sourceUrl: config.sourceUrl });

const isFetched = (result: FetchedPage | Outcome): result is FetchedPage => 'content' in result;

function leaveOut(page: PageSource, reason: string): Outcome {
  console.warn(`⚠️ Left out ${page.outputPath}: ${reason}`);
  return { page, written: false, missingEmbeds: [] };
}

// Fuji gets its own copy while its pin differs from Mainnet's. A pin that does not read gives no copy: the Mainnet
// page reports a bad Mainnet pin, and tests/unit/scripts/pinned-docs.test.ts checks every committed pin.
function fujiPinDiffers(doc: PinnedDoc, versions: VersionPins): boolean {
  try {
    return pinVersion(doc.product, 'testnet', versions) !== pinVersion(doc.product, 'mainnet', versions);
  } catch {
    return false;
  }
}

// The page's config, version and git ref on a network, or why it has none.
function networkPage(
  doc: PinnedDoc,
  network: DocsNetwork,
  versions: VersionPins,
): { config: FileConfig; version: string; ref: string } | { problem: string } {
  try {
    const version = pinVersion(doc.product, PIN_NETWORK[network], versions);
    const ref = pinRef(doc.product, version);
    const config = pinnedFileConfig(doc, network, versions);
    return config ? { config, version, ref } : { problem: `its path history has no path at ${ref}` };
  } catch (error) {
    return { problem: errorMessage(error) };
  }
}

// Any error for one page (its pin, the fetch, the embeds) leaves that page out and nothing else.
async function fetchPage(
  doc: PinnedDoc,
  network: DocsNetwork,
  versions: VersionPins,
  fetchText: FetchText,
): Promise<FetchedPage | Outcome> {
  const resolved = networkPage(doc, network, versions);
  if ('problem' in resolved) {
    // With no file URL to name, the repo stands in for it.
    const repoUrl = `https://github.com/${PRODUCTS[doc.product].repo}`;
    const outputPath = network === 'fuji' ? fujiOutputPath(doc.outputPath) : doc.outputPath;
    return leaveOut({ outputPath, sourceUrl: repoUrl }, resolved.problem);
  }
  const { config, version, ref } = resolved;
  try {
    const fetched = await fetchText(config.sourceUrl);
    if (!fetched) return leaveOut(pageOf(config), `no content at ${ref} (${config.sourceUrl})`);
    const { content, missingEmbeds } = await applyEmbeds(fetched, config, fetchText);
    return { network, version, ref, config, content, missingEmbeds };
  } catch (error) {
    return leaveOut(pageOf(config), `${errorMessage(error)} at ${ref} (${config.sourceUrl})`);
  }
}

// A fetched page rendered with the release block it shows, ready to write.
type RenderedPage = { fetched: FetchedPage; text: string };

const isRendered = (result: RenderedPage | Outcome): result is RenderedPage => 'text' in result;

// A parser error (a link that does not resolve) leaves that page out and nothing else.
function renderFetched(doc: PinnedDoc, page: FetchedPage, release: ReleaseInfo | undefined): RenderedPage | Outcome {
  try {
    return { fetched: page, text: renderPage({ ...page.config, release }, page.content, parsers[doc.section]) };
  } catch (error) {
    return leaveOut(pageOf(page.config), `${errorMessage(error)} at ${page.ref} (${page.config.sourceUrl})`);
  }
}

// A write error leaves that page out and nothing else.
function writeRendered({ fetched, text }: RenderedPage): Outcome {
  const { config, ref } = fetched;
  try {
    savePage(config.outputPath, text);
    return { page: pageOf(config), written: true, missingEmbeds: fetched.missingEmbeds };
  } catch (error) {
    return leaveOut(pageOf(config), `${errorMessage(error)} at ${ref} (${config.sourceUrl})`);
  }
}

async function processPinnedDoc(doc: PinnedDoc, versions: VersionPins, fetchText: FetchText): Promise<Outcome[]> {
  const networks: DocsNetwork[] = fujiPinDiffers(doc, versions) ? ['mainnet', 'fuji'] : ['mainnet'];
  const results: (FetchedPage | Outcome)[] = [];
  for (const network of networks) results.push(await fetchPage(doc, network, versions, fetchText));
  const pages = results.filter(isFetched);

  // With equal pins a page names its release in the note. While they differ, a page links to its copy on the other
  // network when that copy is written too (`written`), and shows nothing without it: "Mainnet and Fuji" would be false.
  const releaseOf = (page: FetchedPage, written: FetchedPage[]): ReleaseInfo | undefined => {
    const { release } = page.config;
    if (networks.length === 1) return release;
    const twin = written.find((other) => other !== page);
    return twin && release && {
      ...release,
      other: { url: docsUrl(doc.outputPath, twin.network), version: twin.version },
    };
  };

  // Every page renders before any is written, so no page links to a copy that is not written. A page whose copy does
  // not render renders again, as a page without that copy.
  let rendered: (RenderedPage | Outcome)[] = results.map((result) =>
    isFetched(result) ? renderFetched(doc, result, releaseOf(result, pages)) : result,
  );
  const written = rendered.filter(isRendered).map(({ fetched }) => fetched);
  if (written.length < pages.length) {
    rendered = rendered.map((result) =>
      isRendered(result) ? renderFetched(doc, result.fetched, releaseOf(result.fetched, written)) : result,
    );
  }
  return rendered.map((result) => (isRendered(result) ? writeRendered(result) : result));
}

// Every run writes the Fuji copies afresh, so none outlives its Fuji window or a fetch that now fails.
function clearFujiCopies(): void {
  try {
    fs.rmSync(FUJI_DOCS_DIR, { recursive: true, force: true });
  } catch (error) {
    console.warn(`⚠️ Could not clear ${FUJI_DOCS_DIR}: ${errorMessage(error)}`);
  }
}

/**
 * Writes the Mainnet page of each pinned doc from its file at the Mainnet pin, and while the Fuji pin differs, its Fuji
 * copy under content/docs-fuji from its file at the Fuji pin. Never throws: a page that does not build is left out
 * with one warning, and every other page still runs.
 */
export async function processPinnedDocs(
  versions: VersionPins,
  { docs = PINNED_DOCS, fetchText = fetchFileContent }: { docs?: PinnedDoc[]; fetchText?: FetchText } = {},
): Promise<PinnedRun> {
  console.log(`\n🔄 Processing the pages pinned to releases (${docs.length} files)...`);
  clearFujiCopies();
  const outcomes: Outcome[] = [];
  for (const doc of docs) outcomes.push(...(await processPinnedDoc(doc, versions, fetchText)));
  console.log('✅ Completed the pinned pages');
  return {
    leftOut: outcomes.filter((outcome) => !outcome.written).map((outcome) => outcome.page),
    withoutEmbed: outcomes.flatMap(({ page, missingEmbeds }) =>
      missingEmbeds.map((sourceUrl) => ({ outputPath: page.outputPath, sourceUrl })),
    ),
  };
}
