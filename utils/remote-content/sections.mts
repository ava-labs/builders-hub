import { processFile, type FileConfig } from './shared.mts';
import { parsers } from './parsers/index.mts';
import { getCrossChainConfigs } from './cross-chain.mts';
import { getAvalancheL1sConfigs } from './avalanche-l1s.mts';
import { getAcpsConfigs } from './acps.mts';
import { getReleasesConfigs } from './releases.mts';
import { getIcmReleasesConfigs } from './icm-releases.mts';
// import { getSDKSConfigs } from './sdks.mts';

export type Section = { name: string; configs: FileConfig[] };

/**
 * Sections whose file lists are written in this repo. The pages built from avalanchego and relayer releases are listed
 * in scripts/pinned-docs.mjs (see ./pinned.mts).
 */
export function getFixedSections(): Section[] {
  return [
    { name: 'Cross-Chain', configs: getCrossChainConfigs() },
    { name: 'Avalanche L1s', configs: getAvalancheL1sConfigs() },
    // { name: 'SDKS', configs: getSDKSConfigs() },
  ];
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

type SectionSource = { name: string; listConfigs: () => Promise<FileConfig[]> };

type SectionListing = { sections: Section[]; failures: { name: string; error: string }[] };

/**
 * Lists each section on its own: a listing that fails leaves out only its own section and comes back in failures, so
 * the other sections and the pinned pages still run.
 */
export async function listSections(sources: SectionSource[]): Promise<SectionListing> {
  const sections: Section[] = [];
  const failures: SectionListing['failures'] = [];
  for (const { name, listConfigs } of sources) {
    try {
      sections.push({ name, configs: await listConfigs() });
    } catch (error) {
      failures.push({ name, error: errorMessage(error) });
    }
  }
  return { sections, failures };
}

/**
 * Sections whose file lists come from the GitHub API
 */
export function getGitHubSections(): Promise<SectionListing> {
  return listSections([
    { name: 'ACPs', listConfigs: getAcpsConfigs },
    { name: 'Releases', listConfigs: getReleasesConfigs },
    { name: 'ICM Releases', listConfigs: getIcmReleasesConfigs },
  ]);
}

/**
 * Writes the pages of one section. Returns the configs that wrote no page: their source gave no content, or the page
 * threw (an upstream link the parser cannot resolve), which leaves out that page and no other.
 */
export async function processSection(
  section: Section,
  fetchText?: (url: string) => Promise<string | null>,
): Promise<FileConfig[]> {
  console.log(`\n🔄 Processing ${section.name} section (${section.configs.length} files)...`);

  const missing: FileConfig[] = [];
  for (const fileConfig of section.configs) {
    try {
      if (!(await processFile(fileConfig, parsers[section.name], fetchText))) missing.push(fileConfig);
    } catch (error) {
      console.warn(`⚠️ Left out ${fileConfig.outputPath}: ${errorMessage(error)} (${fileConfig.sourceUrl})`);
      missing.push(fileConfig);
    }
  }

  console.log(`✅ Completed ${section.name} section`);
  return missing;
}
