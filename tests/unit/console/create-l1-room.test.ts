import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHOICES,
  chainNameProblem,
  choose,
  signatureCount,
  stagesOf,
  stepsOf,
  symbolFrom,
  validatorDays,
  warpLock,
  type L1Choices,
} from '@/components/toolbox/console/create-l1/room/model';
import {
  effectiveForm,
  genesisJson,
  genesisLines,
  genesisObject,
  genesisProblems,
  newGenesisForm,
  withFee,
  withPreset,
} from '@/components/toolbox/console/create-l1/room/genesis';
import { currentStage, getCreateL1RunStore, stageDone } from '@/components/toolbox/stores/createL1RunStore';

const OWNER = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const with_ = (patch: Partial<L1Choices>) => choose(DEFAULT_CHOICES, patch);

const PATHS: Record<string, L1Choices> = {
  'PoA on the L1': with_({}),
  'PoA on the L1, hosted': with_({ hosting: 'managed' }),
  'PoA on the C-Chain': with_({ vmLocation: 'c-chain' }),
  'PoA on the C-Chain with a Safe': choose(with_({ vmLocation: 'c-chain' }), { multisig: true }),
  'native staking': with_({ validatorType: 'pos-native' }),
  'ERC20 staking on the C-Chain': with_({ validatorType: 'pos-erc20' }),
  'ERC20 staking on the L1': choose(with_({ validatorType: 'pos-erc20' }), { vmLocation: 'l1' }),
};

describe('the choices', () => {
  it('keeps Warp on for a manager on the L1, with or without ICM', () => {
    const c = with_({ icm: false });
    expect(c).toMatchObject({ vmLocation: 'l1', icm: false, warp: true });
    expect(warpLock(c)).toMatch(/Validator Manager/);
    expect(choose(c, { warp: false }).warp).toBe(true);
  });

  it('lets a manager on the C-Chain run without ICM and without Warp', () => {
    const c = choose(with_({ vmLocation: 'c-chain' }), { icm: false });
    expect(warpLock(c)).toBeNull();
    expect(choose(c, { warp: false })).toMatchObject({ icm: false, warp: false });
  });

  it('turns ICM off with Warp, and Warp on with ICM', () => {
    const off = choose(with_({ vmLocation: 'c-chain' }), { warp: false });
    expect(off).toMatchObject({ icm: false, warp: false });
    expect(choose(off, { icm: true })).toMatchObject({ icm: true, warp: true });
  });

  it('keeps native staking on the L1, and a Safe on the C-Chain with PoA only', () => {
    expect(choose(PATHS['native staking'], { vmLocation: 'c-chain' }).vmLocation).toBe('l1');
    const safe = PATHS['PoA on the C-Chain with a Safe'];
    expect(safe.multisig).toBe(true);
    expect(choose(safe, { vmLocation: 'l1' }).multisig).toBe(false);
    expect(choose(safe, { validatorType: 'pos-erc20' }).multisig).toBe(false);
  });

  it('has no hosted nodes on mainnet', () => {
    expect(choose(DEFAULT_CHOICES, { hosting: 'managed' }, false).hosting).toBe('docker');
  });
});

describe('the stages', () => {
  it('sets up a C-Chain manager before the conversion and an L1 manager after it', () => {
    expect(stagesOf(PATHS['PoA on the L1'])).toEqual(['design', 'register', 'nodes', 'convert', 'manager']);
    expect(stagesOf(PATHS['PoA on the C-Chain'])).toEqual(['design', 'register', 'nodes', 'manager', 'convert']);
  });

  it.each(Object.entries(PATHS))(
    '%s: every step appears once, and the validator set loads after the conversion',
    (_, c) => {
      const ids = stagesOf(c).flatMap((s) => stepsOf(s, c).map((step) => step.id));
      expect(new Set(ids).size).toBe(ids.length);
      const at = (id: (typeof ids)[number]) => ids.indexOf(id);
      expect(at('subnet')).toBeLessThan(at('chain'));
      expect(at('initialize')).toBeLessThan(at('validatorSet'));
      expect(at('convert')).toBeLessThan(at('signatures'));
      expect(at('signatures')).toBeLessThan(at('validatorSet'));
      if (at('ownership') >= 0) expect(at('ownership')).toBe(ids.length - 1);
    },
  );

  it('counts the signatures on each chain', () => {
    expect(signatureCount(PATHS['PoA on the L1'])).toEqual({ total: 8, P: 3, C: 0, L1: 5 });
    expect(signatureCount(PATHS['PoA on the C-Chain with a Safe'])).toEqual({ total: 11, P: 3, C: 8, L1: 0 });
    expect(signatureCount(PATHS['ERC20 staking on the C-Chain'])).toEqual({ total: 15, P: 3, C: 12, L1: 0 });
  });
});

describe('the genesis', () => {
  const form = { ...newGenesisForm(true), timestamp: 1_797_000_000 };
  const ICM = '253b2784c75e510dd0ff1da844684a1ac0aa5fcf';

  it('puts Warp and the ICM contract in genesis one by one', () => {
    const noIcm = genesisObject(form, with_({ icm: false }), 'ALPIN', OWNER);
    expect(noIcm.config).toHaveProperty('warpConfig');
    expect(noIcm.alloc).not.toHaveProperty(ICM);
    const neither = choose(with_({ vmLocation: 'c-chain' }), { warp: false });
    expect(genesisObject(form, neither, 'ALPIN', OWNER).config).not.toHaveProperty('warpConfig');
    expect(genesisObject(form, DEFAULT_CHOICES, 'ALPIN', OWNER).alloc).toHaveProperty(ICM);
  });

  it('turns the Native Minter on for native staking, so rewards can be minted', () => {
    const g = genesisObject(form, PATHS['native staking'], 'ALPIN', OWNER);
    expect(g.config).toMatchObject({ contractNativeMinterConfig: { adminAddresses: [OWNER] } });
    expect(genesisObject(form, DEFAULT_CHOICES, 'ALPIN', OWNER).config).not.toHaveProperty(
      'contractNativeMinterConfig',
    );
  });

  it('starts every precompile in block 0', () => {
    const permissions = effectiveForm(form, PATHS['native staking'], OWNER).permissions;
    const g = genesisObject({ ...form, permissions }, DEFAULT_CHOICES, 'ALPIN', OWNER);
    for (const [key, value] of Object.entries(g.config)) {
      if (value && typeof value === 'object' && 'blockTimestamp' in value) {
        expect(value.blockTimestamp, key).toBeLessThanOrEqual(Number(g.timestamp));
      }
    }
  });

  it('keeps the proxy when the manager on the L1 needs it', () => {
    const contracts = { ...form.contracts, proxy: false };
    expect(effectiveForm({ ...form, contracts }, DEFAULT_CHOICES, OWNER).contracts.proxy).toBe(true);
    expect(effectiveForm({ ...form, contracts }, PATHS['PoA on the C-Chain'], OWNER).contracts.proxy).toBe(false);
  });

  it('uses mainnet fees on mainnet, and leaves the preset when a value changes', () => {
    expect(newGenesisForm(false)).toMatchObject({ preset: 'mainnet', gasLimit: 15_000_000 });
    const edited = withFee(form, { minBaseFee: 2 });
    expect(edited).toMatchObject({ preset: 'custom', fee: { minBaseFee: 2, targetGas: form.fee.targetGas } });
    expect(withPreset(edited, 'testnet').fee.minBaseFee).toBe(1_000_000_000);
  });

  it('marks each JSON line with the setting that writes it', () => {
    const lines = genesisLines(genesisObject(form, PATHS['native staking'], 'ALPIN', OWNER));
    const at = (setting: string) => lines.filter((l) => l.setting === setting);
    expect(at('evmChainId')).toEqual([
      expect.objectContaining({ section: 'chain', text: `    "chainId": ${form.evmChainId},` }),
    ]);
    expect(at('minBaseFee')).toHaveLength(1);
    for (const key of ['warp', 'nativeMinter']) expect(at(key)[0].section).toBe('precompiles');
    for (const key of ['proxy', 'icmMessenger', 'wrappedNativeToken']) expect(at(key)[0].section).toBe('contracts');
    expect(at('allocations')[0].section).toBe('chain');
    expect(Math.max(...lines.map((l) => l.text.length))).toBeLessThan(200);
  });

  it('shows the whole genesis: the unfolded lines are the JSON', () => {
    const g = genesisObject(form, DEFAULT_CHOICES, 'ALPIN', OWNER);
    const noCode = JSON.parse(JSON.stringify(g, (k, v) => (k === 'code' ? '0x60' : v)));
    expect(
      genesisLines(noCode)
        .map((l) => l.text)
        .join('\n'),
    ).toBe(JSON.stringify(noCode, null, 2));
  });

  it('uses a pasted genesis as it is, and reports a broken one', () => {
    expect(genesisJson({ ...form, custom: '{"a":1}' }, DEFAULT_CHOICES, 'X', OWNER)).toBe('{"a":1}');
    expect(genesisProblems({ ...form, custom: '{' }).custom).toMatch(/not valid JSON/);
    expect(genesisProblems(form)).toEqual({});
    expect(genesisProblems({ ...form, evmChainId: NaN, gasLimit: 5 })).toHaveProperty('evmChainId');
  });
});

describe('the run', () => {
  const store = getCreateL1RunStore(true);
  const run = () => store.getState();

  it('moves on when every transaction of a stage is done, not when it is sent', () => {
    run().reset();
    expect(currentStage(run())).toBe('design');
    run().patch({ active: true, choices: PATHS['PoA on the L1'] });
    run().record('subnet', { status: 'done', txId: 'a', output: 'a' });
    run().record('chain', { status: 'sent', txId: 'b' });
    expect(stageDone(run(), 'register')).toBe(false);
    run().record('chain', { status: 'done', txId: 'b', output: 'b' });
    expect(currentStage(run())).toBe('nodes');
    run().patch({ nodesReady: true });
    expect(currentStage(run())).toBe('convert');
    run().reset();
    expect(run().steps).toEqual({});
  });
});

describe('names and balances', () => {
  it('follows the P-Chain rule for chain names', () => {
    expect(chainNameProblem('Alpine Ridge 2')).toBeNull();
    for (const bad of ['Alpine_Ridge', 'é', 'A', 'x'.repeat(33)]) expect(chainNameProblem(bad), bad).toBeTruthy();
    expect(symbolFrom('Alpine Ridge')).toBe('ALPIN');
  });

  it('gives a mainnet validator about 30 days', () => {
    expect(validatorDays(1.33)).toBeCloseTo(30, 0);
    expect(validatorDays(0.1)).toBeCloseTo(2.3, 1);
  });
});
