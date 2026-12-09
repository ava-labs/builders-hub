import type { FileConfig } from './shared.mts';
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
      failures.push({ name, error: error instanceof Error ? error.message : String(error) });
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
