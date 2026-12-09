import { FileConfig } from './shared.mts';

/**
 * Avalanche L1s (formerly Subnets) content on the main branch of icm-services: the Validator Manager contracts.
 * The L1 and Subnet-EVM config pages follow the avalanchego release (scripts/pinned-docs.mjs).
 */
export function getAvalancheL1sConfigs(): FileConfig[] {
  return [
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/refs/heads/main/icm-contracts/avalanche/validator-manager/README.md",
      outputPath: "content/docs/avalanche-l1s/validator-manager/contract.mdx",
      title: "Validator Manager Contracts",
      description: "This page lists all available contracts for the Validator Manager.",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/avalanche/validator-manager/",
    },
  ];
}

