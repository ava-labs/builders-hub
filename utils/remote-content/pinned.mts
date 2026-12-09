// The docs pages built from a release of avalanchego or the ICM relayer (scripts/pinned-docs.mjs), fetched at the
// release that scripts/versions.json pins.
import {
  PINNED_DOCS,
  PRODUCTS,
  blobDirUrl,
  blobUrl,
  fujiOutputPath,
  pinRef,
  pinVersion,
  rawUrl,
  resolvePath,
  type DocsNetwork,
  type PinnedDoc,
  type VersionPins,
} from '../../scripts/pinned-docs.mjs';
import { parsers } from './parsers/index.mts';
import { applyEmbeds, fetchFileContent, writePage, type FileConfig } from './shared.mts';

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

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

function leaveOut(page: PageSource, reason: string): Outcome {
  console.warn(`⚠️ Left out ${page.outputPath}: ${reason}`);
  return { page, written: false, missingEmbeds: [] };
}

// The Mainnet page's config and git ref, or why it has none.
function mainnetPage(doc: PinnedDoc, versions: VersionPins): { config: FileConfig; ref: string } | { problem: string } {
  try {
    const ref = pinRef(doc.product, pinVersion(doc.product, 'mainnet', versions));
    const config = pinnedFileConfig(doc, 'mainnet', versions);
    return config ? { config, ref } : { problem: `its path history has no path at ${ref}` };
  } catch (error) {
    return { problem: errorMessage(error) };
  }
}

// Any error for one page (its pin, the fetch, the parser, the write) leaves that page out and nothing else.
async function processPinnedDoc(doc: PinnedDoc, versions: VersionPins, fetchText: FetchText): Promise<Outcome> {
  const resolved = mainnetPage(doc, versions);
  if ('problem' in resolved) {
    // With no file URL to name, the repo stands in for it.
    const repoUrl = `https://github.com/${PRODUCTS[doc.product].repo}`;
    return leaveOut({ outputPath: doc.outputPath, sourceUrl: repoUrl }, resolved.problem);
  }
  const { config, ref } = resolved;
  const page = { outputPath: config.outputPath, sourceUrl: config.sourceUrl };
  try {
    const fetched = await fetchText(config.sourceUrl);
    if (!fetched) return leaveOut(page, `no content at ${ref} (${config.sourceUrl})`);
    const { content, missingEmbeds } = await applyEmbeds(fetched, config, fetchText);
    writePage(config, content, parsers[doc.section]);
    return { page, written: true, missingEmbeds };
  } catch (error) {
    return leaveOut(page, `${errorMessage(error)} at ${ref} (${config.sourceUrl})`);
  }
}

/**
 * Writes the Mainnet page of each pinned doc from its file at the Mainnet pin. Never throws: a page that does not
 * build is left out with one warning, and every other page still runs.
 */
export async function processPinnedDocs(
  versions: VersionPins,
  { docs = PINNED_DOCS, fetchText = fetchFileContent }: { docs?: PinnedDoc[]; fetchText?: FetchText } = {},
): Promise<PinnedRun> {
  console.log(`\n🔄 Processing the pages pinned to releases (${docs.length} files)...`);
  const outcomes: Outcome[] = [];
  for (const doc of docs) outcomes.push(await processPinnedDoc(doc, versions, fetchText));
  console.log('✅ Completed the pinned pages');
  return {
    leftOut: outcomes.filter((outcome) => !outcome.written).map((outcome) => outcome.page),
    withoutEmbed: outcomes.flatMap(({ page, missingEmbeds }) =>
      missingEmbeds.map((sourceUrl) => ({ outputPath: page.outputPath, sourceUrl })),
    ),
  };
}
