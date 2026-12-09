import { FileConfig } from './shared.mts';

/**
 * Cross-chain content on the main branch of icm-services: ICM Contracts, Teleporter, and ICTT.
 * The Avalanche Warp Messaging and relayer pages follow the avalanchego and relayer releases (scripts/pinned-docs.mjs).
 */
export function getCrossChainConfigs(): FileConfig[] {
  return [
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/refs/heads/main/icm-contracts/avalanche/teleporter/README.md",
      outputPath: "content/docs/cross-chain/icm-contracts/overview.mdx",
      title: "What is ICM Contracts?",
      description: "ICM Contracts is a messaging protocol built on top of Avalanche Interchain Messaging that provides a developer-friendly interface for sending and receiving cross-chain messages from the EVM.",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/avalanche/teleporter/",
    },
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/main/icm-contracts/README.md",
      outputPath: "content/docs/cross-chain/icm-contracts/deep-dive.mdx",
      title: "Deep Dive into ICM Contracts",
      description: "ICM Contracts is an EVM compatible cross-Avalanche L1 communication protocol built on top of Avalanche Interchain Messaging (ICM), and implemented as a Solidity smart contract.",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/",
    },
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/refs/heads/main/icm-contracts/cmd/teleporter-cli/README.md",
      outputPath: "content/docs/cross-chain/icm-contracts/cli.mdx",
      title: "Teleporter CLI",
      description: "The CLI is a command line interface for interacting with the Teleporter contracts.",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/cmd/teleporter-cli/README.md",
    },
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/refs/heads/main/icm-contracts/avalanche/teleporter/registry/README.md",
      outputPath: "content/docs/cross-chain/icm-contracts/upgradeability.mdx",
      title: "Upgradeability",
      description: "The TeleporterMessenger contract is non-upgradable. However, there could still be new versions of TeleporterMessenger contracts needed to be deployed in the future.",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/avalanche/teleporter/registry/",
    },
    {
      sourceUrl: "https://raw.githubusercontent.com/ava-labs/icm-services/refs/heads/main/icm-contracts/avalanche/ictt/README.md",
      outputPath: "content/docs/cross-chain/interchain-token-transfer/overview.mdx",
      title: "Avalanche Interchain Token Transfer (ICTT)",
      description: "This page describes the Avalanche Interchain Token Transfer (ICTT)",
      contentUrl: "https://github.com/ava-labs/icm-services/blob/main/icm-contracts/avalanche/ictt/",
    },
  ];
}

