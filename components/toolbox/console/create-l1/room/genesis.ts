import type { Address } from 'viem';
import { buildGenesis } from '@/components/toolbox/components/genesis/buildGenesis';
import {
  generateEmptyAllowlistPrecompileConfig,
  isValidAllowlistPrecompileConfig,
  type AllocationEntry,
  type AllowlistPrecompileConfig,
  type FeeConfigType,
  type PreinstallConfig,
} from '@/components/toolbox/components/genesis/types';
import { SUBNET_EVM_VM_ID } from '@/constants/console';
import type { L1Choices } from './model';

/* The genesis settings of the flow, the JSON they make, and the JSON as lines that know which setting wrote them. */

export type FeePreset = 'testnet' | 'mainnet' | 'custom';
export type PermissionKey =
  | 'nativeMinter'
  | 'txAllowList'
  | 'contractDeployerAllowList'
  | 'feeManager'
  | 'rewardManager';
export type ContractKey = Exclude<keyof PreinstallConfig, 'proxyAdmin'>;

export interface GenesisForm {
  evmChainId: number;
  gasLimit: number;
  targetBlockRate: number;
  fee: FeeConfigType;
  preset: FeePreset;
  /** The first entry also owns the ProxyAdmin. Empty until a wallet connects. */
  allocations: AllocationEntry[];
  permissions: Record<PermissionKey, AllowlistPrecompileConfig>;
  /** The ICM contract is a choice of the flow (L1Choices.icm), so it is not here. */
  contracts: Omit<PreinstallConfig, 'icmMessenger' | 'proxyAdmin'>;
  timestamp: number;
  /** A genesis that the user pasted. It replaces every other setting. */
  custom: string | null;
  vmId: string;
}

const GWEI = 1_000_000_000;

const PRESETS: Record<Exclude<FeePreset, 'custom'>, Pick<GenesisForm, 'gasLimit' | 'targetBlockRate' | 'fee'>> = {
  // Cheap and fast, with a price that does not move
  testnet: {
    gasLimit: 100_000_000,
    targetBlockRate: 1,
    fee: {
      baseFeeChangeDenominator: 48,
      blockGasCostStep: 0,
      maxBlockGasCost: 0,
      minBaseFee: GWEI,
      minBlockGasCost: 0,
      targetGas: 100_000_000,
    },
  },
  // Fees rise when blocks are busy
  mainnet: {
    gasLimit: 15_000_000,
    targetBlockRate: 2,
    fee: {
      baseFeeChangeDenominator: 48,
      blockGasCostStep: 200_000,
      maxBlockGasCost: 1_000_000,
      minBaseFee: 25 * GWEI,
      minBlockGasCost: 0,
      targetGas: 15_000_000,
    },
  },
};

export function withPreset(form: GenesisForm, preset: FeePreset): GenesisForm {
  return preset === 'custom' ? { ...form, preset } : { ...form, preset, ...PRESETS[preset] };
}

/** Changes one fee value. The settings are then no longer a preset. */
export function withFee(
  form: GenesisForm,
  patch: Partial<FeeConfigType> & Partial<Pick<GenesisForm, 'gasLimit' | 'targetBlockRate'>>,
): GenesisForm {
  const { gasLimit = form.gasLimit, targetBlockRate = form.targetBlockRate, ...fee } = patch;
  return { ...form, preset: 'custom', gasLimit, targetBlockRate, fee: { ...form.fee, ...fee } };
}

export function newGenesisForm(isTestnet: boolean): GenesisForm {
  const preset = isTestnet ? 'testnet' : 'mainnet';
  return {
    evmChainId: 10_000 + Math.floor(Math.random() * 90_000),
    ...PRESETS[preset],
    preset,
    allocations: [],
    permissions: {
      nativeMinter: generateEmptyAllowlistPrecompileConfig(),
      txAllowList: generateEmptyAllowlistPrecompileConfig(),
      contractDeployerAllowList: generateEmptyAllowlistPrecompileConfig(),
      feeManager: generateEmptyAllowlistPrecompileConfig(),
      rewardManager: generateEmptyAllowlistPrecompileConfig(),
    },
    contracts: {
      proxy: true,
      safeSingletonFactory: true,
      multicall3: false,
      wrappedNativeToken: true,
      create2Deployer: false,
    },
    timestamp: Math.floor(Date.now() / 1000),
    custom: null,
    vmId: SUBNET_EVM_VM_ID,
  };
}

const adminOnly = (address: string): AllowlistPrecompileConfig => ({
  activated: true,
  addresses: { Admin: [{ id: 'owner', address }], Manager: [], Enabled: [] },
});

export const withPermission = (form: GenesisForm, key: PermissionKey, on: boolean, owner: string): GenesisForm => ({
  ...form,
  permissions: { ...form.permissions, [key]: on ? adminOnly(owner) : generateEmptyAllowlistPrecompileConfig() },
});

/** Why a genesis setting is fixed by a choice of the flow, or null when the user may change it. */
export function settingLock(key: PermissionKey | ContractKey, c: L1Choices): string | null {
  if (key === 'nativeMinter' && c.validatorType === 'pos-native') return 'On, because staking rewards need it.';
  if (key === 'proxy' && c.vmLocation === 'l1') return 'On, because the Validator Manager uses it.';
  return null;
}

/** The form with the settings that the choices require. */
export function effectiveForm(form: GenesisForm, c: L1Choices, owner: string): GenesisForm {
  const allocations = form.allocations.length ? form.allocations : [{ address: owner as Address, amount: 1_000_000 }];
  const minterNeeded = settingLock('nativeMinter', c) && !form.permissions.nativeMinter.activated;
  const next = minterNeeded ? withPermission(form, 'nativeMinter', true, owner) : form;
  return {
    ...next,
    allocations,
    contracts: { ...next.contracts, proxy: next.contracts.proxy || Boolean(settingLock('proxy', c)) },
  };
}

export function genesisObject(form: GenesisForm, c: L1Choices, symbol: string, owner: string) {
  const f = effectiveForm(form, c, owner);
  return buildGenesis({
    evmChainId: f.evmChainId,
    gasLimit: f.gasLimit,
    targetBlockRate: f.targetBlockRate,
    feeConfig: f.fee,
    tokenAllocations: f.allocations,
    txAllowList: f.permissions.txAllowList,
    contractDeployerAllowList: f.permissions.contractDeployerAllowList,
    nativeMinter: f.permissions.nativeMinter,
    feeManager: f.permissions.feeManager,
    rewardManager: f.permissions.rewardManager,
    preinstall: { ...f.contracts, proxyAdmin: f.contracts.proxy, icmMessenger: c.icm },
    // Names the wrapped token. Its storage slot holds 31 bytes, and "Wrapped " takes 8 of them.
    tokenName: symbol,
    tokenSymbol: symbol,
    warpEnabled: c.warp,
    blockTimestamp: f.timestamp,
  });
}

/** The genesis that CreateChainTx stores. */
export const genesisJson = (form: GenesisForm, c: L1Choices, symbol: string, owner: string): string =>
  form.custom ?? JSON.stringify(genesisObject(form, c, symbol, owner), null, 2);

/** The P-Chain takes a transaction of at most 64 KiB, and the genesis is inside it. */
export const GENESIS_LIMIT_KIB = 64;
export const sizeKiB = (json: string): number => new Blob([json]).size / 1024;

export function genesisProblems(form: GenesisForm): Partial<Record<string, string>> {
  const p: Record<string, string> = {};
  if (form.custom !== null) {
    try {
      JSON.parse(form.custom);
    } catch (err) {
      p.custom = `This is not valid JSON. ${(err as Error).message}`;
    }
    if (sizeKiB(form.custom) > GENESIS_LIMIT_KIB) p.custom = `The genesis is over ${GENESIS_LIMIT_KIB} KiB.`;
    return p;
  }
  const whole = (n: number) => Number.isInteger(n) && n >= 0;
  if (!Number.isInteger(form.evmChainId) || form.evmChainId < 1 || form.evmChainId > 4_294_967_295) {
    p.evmChainId = 'Use a whole number from 1 to 4,294,967,295.';
  }
  if (!whole(form.gasLimit) || form.gasLimit < 1_000_000 || form.gasLimit > 500_000_000) {
    p.gasLimit = 'Use a value from 1,000,000 to 500,000,000.';
  }
  if (!Number.isInteger(form.targetBlockRate) || form.targetBlockRate < 1) p.targetBlockRate = 'Use at least 1 second.';
  for (const key of Object.keys(form.fee) as (keyof FeeConfigType)[]) {
    if (!whole(form.fee[key])) p[key] = 'Use a whole number.';
  }
  if (form.fee.baseFeeChangeDenominator === 0) p.baseFeeChangeDenominator = 'Use at least 1.';
  if (form.fee.targetGas === 0) p.targetGas = 'Use at least 1.';
  if (form.fee.maxBlockGasCost < form.fee.minBlockGasCost)
    p.maxBlockGasCost = 'Use at least the minimum block gas cost.';
  if (form.allocations.some((a) => !/^0x[a-fA-F0-9]{40}$/.test(a.address) || !(a.amount > 0))) {
    p.allocations = 'Each row needs an address and an amount above 0.';
  }
  for (const [key, config] of Object.entries(form.permissions)) {
    if (!isValidAllowlistPrecompileConfig(config)) p[key] = 'Add at least one valid address.';
  }
  return p;
}

/* ---- the JSON as lines ---- */

export type GenesisSection = 'chain' | 'fees' | 'precompiles' | 'contracts';
export interface GenesisLine {
  text: string;
  section?: GenesisSection;
  /** The setting that writes this line: a key of the form, the fee config, a precompile or a contract. */
  setting?: string;
}

const PRECOMPILE_SETTING: Record<string, string> = {
  warpConfig: 'warp',
  contractNativeMinterConfig: 'nativeMinter',
  txAllowListConfig: 'txAllowList',
  contractDeployerAllowListConfig: 'contractDeployerAllowList',
  feeManagerConfig: 'feeManager',
  rewardManagerConfig: 'rewardManager',
};

export const CONTRACT_ADDRESS: Record<string, ContractKey> = {
  facade0000000000000000000000000000000000: 'proxy',
  dad0000000000000000000000000000000000000: 'proxy',
  '914d7fec6aac8cd542e72bca78b30650d45643d7': 'safeSingletonFactory',
  ca11bde05977b3631167028862be2a173976ca11: 'multicall3',
  '253b2784c75e510dd0ff1da844684a1ac0aa5fcf': 'icmMessenger',
  '1111111111111111111111111111111111111111': 'wrappedNativeToken',
  '13b0d85ccb8bf860b6b79af3029fca081ae9bef2': 'create2Deployer',
};

function tagOf([top, second, third]: string[]): Pick<GenesisLine, 'section' | 'setting'> {
  if (top === 'gasLimit') return { section: 'fees', setting: 'gasLimit' };
  if (top === 'config') {
    if (second === 'chainId') return { section: 'chain', setting: 'evmChainId' };
    if (second === 'feeConfig') return { section: 'fees', setting: third };
    if (second && PRECOMPILE_SETTING[second]) return { section: 'precompiles', setting: PRECOMPILE_SETTING[second] };
  }
  if (top === 'alloc' && second) {
    const contract = CONTRACT_ADDRESS[second.toLowerCase().replace(/^0x/, '')];
    return contract ? { section: 'contracts', setting: contract } : { section: 'chain', setting: 'allocations' };
  }
  return {};
}

/** The genesis as indented lines. Contract code is folded: one contract is up to 40 KB of hex. */
export function genesisLines(genesis: unknown): GenesisLine[] {
  const lines: GenesisLine[] = [];
  const walk = (value: unknown, path: string[], label: string, comma: string) => {
    const pad = '  '.repeat(path.length);
    const tag = tagOf(path);
    if (value !== null && typeof value === 'object') {
      const list = Array.isArray(value);
      const entries = Object.entries(value);
      const [open, close] = list ? ['[', ']'] : ['{', '}'];
      if (!entries.length) return void lines.push({ text: `${pad}${label}${open}${close}${comma}`, ...tag });
      lines.push({ text: `${pad}${label}${open}`, ...tag });
      entries.forEach(([key, child], i) =>
        walk(child, [...path, key], list ? '' : `"${key}": `, i < entries.length - 1 ? ',' : ''),
      );
      return void lines.push({ text: `${pad}${close}${comma}`, ...tag });
    }
    const folded =
      path.at(-1) === 'code' && typeof value === 'string' && value.length > 24
        ? `"${value.slice(0, 10)}…" /* ${((value.length - 2) / 2 / 1024).toFixed(1)} KiB of code */`
        : JSON.stringify(value);
    lines.push({ text: `${pad}${label}${folded}${comma}`, ...tag });
  };
  walk(genesis, [], '', '');
  return lines;
}
