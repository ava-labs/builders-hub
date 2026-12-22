import type { Address } from 'viem';
import { generateGenesis } from './genGenesis';
import type { AllocationEntry, AllowlistPrecompileConfig, FeeConfigType, PreinstallConfig } from './types';

export interface GenesisInput {
  evmChainId: number;
  gasLimit: number;
  targetBlockRate: number;
  feeConfig: FeeConfigType;
  /** The first allocation also owns the pre-deployed ProxyAdmin. */
  tokenAllocations: AllocationEntry[];
  txAllowList: AllowlistPrecompileConfig;
  contractDeployerAllowList: AllowlistPrecompileConfig;
  nativeMinter: AllowlistPrecompileConfig;
  feeManager: AllowlistPrecompileConfig;
  rewardManager: AllowlistPrecompileConfig;
  preinstall: PreinstallConfig;
  tokenName: string;
  tokenSymbol: string;
  warpEnabled: boolean;
  blockTimestamp: number;
}

/** A manager precompile: every listed address becomes an admin. */
const adminsOf = (config: AllowlistPrecompileConfig, blockTimestamp: number) => ({
  blockTimestamp,
  adminAddresses: [
    ...(config.addresses?.Admin || []),
    ...(config.addresses?.Manager || []),
    ...(config.addresses?.Enabled || []),
  ]
    .map((entry) => entry.address)
    .filter(Boolean),
});

/** The genesis of a Subnet-EVM chain. The Genesis Builder tool and the Create L1 flow both make theirs here. */
export function buildGenesis(input: GenesisInput) {
  const { blockTimestamp, gasLimit } = input;
  const base = generateGenesis({
    evmChainId: input.evmChainId,
    tokenAllocations: input.tokenAllocations,
    txAllowlistConfig: input.txAllowList,
    contractDeployerAllowlistConfig: input.contractDeployerAllowList,
    nativeMinterAllowlistConfig: input.nativeMinter,
    poaOwnerAddress: input.tokenAllocations[0].address as Address,
    preinstallConfig: input.preinstall,
    tokenName: input.tokenName,
    tokenSymbol: input.tokenSymbol,
    warpEnabled: input.warpEnabled,
  });
  // A precompile is on in block 0 only when its timestamp is not after the genesis timestamp
  const { txAllowListConfig, contractDeployerAllowListConfig, contractNativeMinterConfig } = base.config;
  return {
    ...base,
    gasLimit: `0x${gasLimit.toString(16)}`,
    config: {
      ...base.config,
      ...(txAllowListConfig && { txAllowListConfig: { ...txAllowListConfig, blockTimestamp } }),
      ...(contractDeployerAllowListConfig && {
        contractDeployerAllowListConfig: { ...contractDeployerAllowListConfig, blockTimestamp },
      }),
      ...(contractNativeMinterConfig && {
        contractNativeMinterConfig: { ...contractNativeMinterConfig, blockTimestamp },
      }),
      feeConfig: { ...input.feeConfig, gasLimit, targetBlockRate: input.targetBlockRate },
      ...(input.warpEnabled && {
        warpConfig: { blockTimestamp, quorumNumerator: 67, requirePrimaryNetworkSigners: true },
      }),
      ...(input.feeManager.activated && { feeManagerConfig: adminsOf(input.feeManager, blockTimestamp) }),
      ...(input.rewardManager.activated && { rewardManagerConfig: adminsOf(input.rewardManager, blockTimestamp) }),
    },
    timestamp: `0x${blockTimestamp.toString(16)}`,
  };
}
