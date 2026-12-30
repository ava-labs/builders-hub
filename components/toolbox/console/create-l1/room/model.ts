/*
 * What a Create L1 run is made of: the choices, the stages they lead to, and the transactions of each stage.
 * The desk, the diagram and the signature count all read from here. Plain data and functions, no React.
 */

export interface L1Choices {
  validatorType: 'poa' | 'pos-native' | 'pos-erc20';
  /** The chain that the Validator Manager is on. */
  vmLocation: 'l1' | 'c-chain';
  /** A Safe on the C-Chain controls the Validator Manager. Proof of Authority with the manager on the C-Chain only. */
  multisig: boolean;
  hosting: 'managed' | 'docker';
  /** Puts the ICM contract (TeleporterMessenger) in genesis. Optional: it can also be deployed after launch. */
  icm: boolean;
  /** The Warp precompile. A Validator Manager on the L1 and the ICM contract both need it. */
  warp: boolean;
}

export const DEFAULT_CHOICES: L1Choices = {
  validatorType: 'poa',
  vmLocation: 'l1',
  multisig: false,
  hosting: 'docker',
  icm: true,
  warp: true,
};

/** Applies one change and then the rules that tie the choices together. */
export function choose(current: L1Choices, patch: Partial<L1Choices>, isTestnet = true): L1Choices {
  const next = { ...current, ...patch };
  if (patch.validatorType && patch.vmLocation === undefined) {
    next.vmLocation = patch.validatorType === 'pos-erc20' ? 'c-chain' : 'l1';
  }
  // Native staking mints the L1's own token, which only a contract on the L1 can do
  if (next.validatorType === 'pos-native') next.vmLocation = 'l1';
  if (next.validatorType !== 'poa' || next.vmLocation === 'l1') next.multisig = false;
  if (patch.warp === false) next.icm = false;
  if (next.vmLocation === 'l1' || next.icm) next.warp = true;
  if (!isTestnet) next.hosting = 'docker';
  return next;
}

/** Why the Warp precompile cannot be turned off, or null when it can. */
export function warpLock(c: L1Choices): string | null {
  if (c.vmLocation === 'l1') return 'On, because the Validator Manager on your L1 needs it.';
  if (c.icm) return 'On, because the ICM contract needs it.';
  return null;
}

export type StageId = 'design' | 'register' | 'nodes' | 'convert' | 'manager' | 'staking' | 'safe';
export type Home = 'P' | 'C' | 'L1' | 'node';
export type StepId =
  | 'subnet'
  | 'chain'
  | 'node'
  | 'convert'
  | 'library'
  | 'manager'
  | 'upgrade'
  | 'proxyAdmin'
  | 'proxy'
  | 'initialize'
  | 'signatures'
  | 'validatorSet'
  | 'token'
  | 'stakingManager'
  | 'calculator'
  | 'stakingInit'
  | 'minting'
  | 'poaManager'
  | 'ownership';

/** A part of the L1 in the diagram. */
export type PartId = 'id' | 'chain' | 'node' | 'conversion' | 'manager' | 'staking' | 'token' | 'safe' | 'cchain';

export interface Step {
  id: StepId;
  title: string;
  /** The transaction or contract, by its technical name. */
  tx: string;
  home: Home;
  /** False when the console does it without a wallet prompt. */
  signs: boolean;
  part: PartId;
  say: string;
}

export const STAGE_NAME: Record<StageId, string> = {
  design: 'Design',
  register: 'Register',
  nodes: 'Nodes',
  convert: 'Convert',
  manager: 'Validator Manager',
  staking: 'Staking',
  safe: 'Safe',
};

export function stagesOf(c: L1Choices): StageId[] {
  // A manager on the L1 needs a running L1, so it comes after the conversion. On the C-Chain it comes before, because
  // the conversion records its address.
  const stages: StageId[] = ['design', 'register', 'nodes'];
  stages.push(...(c.vmLocation === 'l1' ? (['convert', 'manager'] as const) : (['manager', 'convert'] as const)));
  if (c.validatorType !== 'poa') stages.push('staking');
  else if (c.multisig) stages.push('safe');
  return stages;
}

const STEP_IDS: Record<StageId, (c: L1Choices) => StepId[]> = {
  design: () => [],
  register: () => ['subnet', 'chain'],
  nodes: (c) => (c.hosting === 'managed' ? ['node'] : []),
  convert: (c) => (c.vmLocation === 'l1' ? ['convert'] : ['convert', 'signatures', 'validatorSet']),
  manager: (c) =>
    c.vmLocation === 'l1'
      ? ['library', 'manager', 'upgrade', 'initialize', 'signatures', 'validatorSet']
      : ['library', 'manager', 'proxyAdmin', 'proxy', 'initialize'],
  staking: (c) => [
    ...(c.validatorType === 'pos-erc20' ? (['token'] as const) : []),
    'stakingManager',
    'calculator',
    'stakingInit',
    'minting',
    'ownership',
  ],
  safe: () => ['poaManager', 'ownership'],
};

function stepOf(id: StepId, stage: StageId, c: L1Choices): Step {
  const home: Home = c.vmLocation === 'l1' ? 'L1' : 'C';
  const onL1 = home === 'L1';
  const native = c.validatorType === 'pos-native';
  const evm = (title: string, tx: string, part: PartId, say: string): Step => ({
    id,
    title,
    tx,
    home,
    signs: true,
    part,
    say,
  });
  switch (id) {
    case 'subnet':
      return {
        ...evm('Create the ID', 'CreateSubnetTx', 'id', 'Your P-Chain address owns it until you convert.'),
        home: 'P',
      };
    case 'chain':
      return {
        ...evm('Create the chain', 'CreateChainTx', 'chain', 'Stores the name, the virtual machine and the genesis.'),
        home: 'P',
      };
    case 'node':
      return {
        ...evm('Start a node', 'Hosted AvalancheGo', 'node', 'Runs for 7 days, free. You can have 3 at a time.'),
        home: 'node',
        signs: false,
      };
    case 'convert':
      return {
        ...evm('Convert', 'ConvertSubnetToL1Tx', 'conversion', 'Records the manager and the first validators.'),
        home: 'P',
      };
    case 'library':
      return evm(
        'Deploy the message library',
        'ValidatorMessages',
        'manager',
        'Encodes the messages to and from the P-Chain.',
      );
    case 'manager':
      return evm(
        'Deploy the manager',
        'ValidatorManager',
        'manager',
        'The code that adds and removes validators (ACP-99).',
      );
    case 'upgrade':
      return evm(
        'Point the proxy at it',
        'ProxyAdmin.upgrade()',
        'manager',
        'The proxy at 0xfacade… has been there since genesis.',
      );
    case 'proxyAdmin':
      return evm('Deploy the proxy admin', 'ProxyAdmin', 'manager', 'Your wallet can upgrade the manager through it.');
    case 'proxy':
      return evm(
        'Deploy the proxy',
        'TransparentUpgradeableProxy',
        'manager',
        'The permanent address of your manager.',
      );
    case 'initialize':
      return evm('Set its owner and limits', 'initialize()', 'manager', 'Links the manager to this L1.');
    case 'signatures':
      return {
        ...evm(
          'Collect validator signatures',
          'BLS signatures, 67% of the weight',
          onL1 ? 'node' : 'manager',
          onL1
            ? 'Your validators sign the conversion. Port 9651 must be open.'
            : 'Primary Network validators sign the conversion.',
        ),
        home: onL1 ? 'L1' : 'P',
        signs: false,
      };
    case 'validatorSet':
      return evm(
        'Load the first validators',
        'initializeValidatorSet()',
        'manager',
        'The manager checks the proof and stores the validators.',
      );
    case 'token':
      return evm(
        'Deploy the staking token',
        'ExampleERC20Mintable',
        'token',
        'Mints 10 billion tokens to your wallet.',
      );
    case 'stakingManager':
      return evm(
        'Deploy the staking manager',
        native ? 'NativeTokenStakingManager' : 'ERC20TokenStakingManager',
        'staking',
        'Takes stake and pays rewards.',
      );
    case 'calculator':
      return evm(
        'Deploy the reward calculator',
        'ExampleRewardCalculator',
        'staking',
        'Linear rewards, not compounded.',
      );
    case 'stakingInit':
      return evm('Apply the staking rules', 'initialize()', 'staking', 'Writes the rules above to the contract.');
    case 'minting':
      return evm(
        'Let it mint rewards',
        native ? 'NativeMinter.setEnabled()' : 'grantRole(MINTER_ROLE)',
        'staking',
        native
          ? 'Uses the Native Minter precompile from your genesis.'
          : 'The token gives MINTER_ROLE to the staking manager.',
      );
    case 'poaManager':
      return evm(
        'Deploy the PoA Manager',
        'PoAManager',
        'safe',
        'Passes validator changes from the Safe to the manager.',
      );
    case 'ownership':
      return evm(
        'Give it the Validator Manager',
        'transferOwnership()',
        stage === 'safe' ? 'safe' : 'staking',
        'Your wallet loses direct control. You cannot undo this.',
      );
  }
}

export function stepsOf(stage: StageId, c: L1Choices): Step[] {
  return STEP_IDS[stage](c).map((id) => stepOf(id, stage, c));
}

/** How many wallet signatures the whole run needs, in total and on each chain. */
export function signatureCount(c: L1Choices): { total: number; P: number; C: number; L1: number } {
  const count = { total: 0, P: 0, C: 0, L1: 0 };
  for (const step of stagesOf(c).flatMap((s) => stepsOf(s, c))) {
    if (!step.signs || step.home === 'node') continue;
    count.total += 1;
    count[step.home] += 1;
  }
  return count;
}

/* ---- the P-Chain fee that keeps a validator active ---- */

/** The minimum fee of an active L1 validator, in nAVAX for each second (ACP-77). */
const VALIDATOR_FEE_NAVAX = 512;
const DAY = 86_400;
export const validatorDays = (avax: number): number => (avax * 1e9) / VALIDATOR_FEE_NAVAX / DAY;

/** A mainnet validator starts with about 30 days. On Fuji AVAX is free, so a small balance is enough to try it. */
export const defaultValidatorBalance = (isTestnet: boolean): number => (isTestnet ? 0.1 : 1.33);

/* ---- names ---- */

/** The rule of CreateChainTx (vms/platformvm/txs/create_chain_tx.go): ASCII letters, digits and spaces. */
export function chainNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2) return 'Use at least 2 characters.';
  if (trimmed.length > 32) return 'Use at most 32 characters.';
  return /^[a-zA-Z0-9 ]+$/.test(trimmed) ? null : 'Use letters, digits and spaces only.';
}

/** The one-click service takes 2 to 5 letters. */
export function symbolProblem(symbol: string): string | null {
  return /^[A-Za-z]{2,5}$/.test(symbol.trim()) ? null : 'Use 2 to 5 letters.';
}

export const symbolFrom = (name: string): string =>
  name
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 5);

const ADJECTIVES =
  'Alpine Arctic Bold Bright Crystal Frozen Glacial Lumen Misty Nimble North Prism Quiet Radiant Silver Solar Swift Wild'.split(
    ' ',
  );
const NOUNS =
  'Basin Boulder Canyon Cedar Crest Drift Fjord Glacier Harbor Meadow Peak Pine Ridge Shore Summit Trail Valley'.split(
    ' ',
  );
const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];
export const suggestName = (): string => `${pick(ADJECTIVES)} ${pick(NOUNS)}`;
