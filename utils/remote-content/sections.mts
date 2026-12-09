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

/**
 * Sections whose file lists come from the GitHub API
 */
export async function getGitHubSections(): Promise<Section[]> {
  return [
    { name: 'ACPs', configs: await getAcpsConfigs() },
    { name: 'Releases', configs: await getReleasesConfigs() },
    { name: 'ICM Releases', configs: await getIcmReleasesConfigs() },
  ];
}
