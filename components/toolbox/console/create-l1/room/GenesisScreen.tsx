'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Check, Plus, X } from 'lucide-react';
import type { AddressEntry, Role } from '@/components/toolbox/components/genesis/types';
import { SUBNET_EVM_VM_ID } from '@/constants/console';
import {
  GENESIS_LIMIT_KIB,
  effectiveForm,
  genesisJson,
  genesisLines,
  genesisObject,
  genesisProblems,
  settingLock,
  sizeKiB,
  withFee,
  withPermission,
  withPreset,
  type ContractKey,
  type FeePreset,
  type GenesisForm,
  type GenesisSection,
  type PermissionKey,
} from './genesis';
import { choose, warpLock } from './model';
import { designLocked } from './Design';
import { SymbolField } from './Landing';
import {
  Act,
  Back,
  Button,
  CopyButton,
  Field,
  Note,
  Segments,
  TextAction,
  Toggle,
  Wide,
} from '@/components/console/room/parts';
import { FLOW, type RoomState } from './useRoom';
import s from '@/components/console/room/room.module.css';

type Tab = GenesisSection | 'json';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chain', label: 'Chain' },
  { id: 'fees', label: 'Fees' },
  { id: 'precompiles', label: 'Precompiles' },
  { id: 'contracts', label: 'Contracts' },
  { id: 'json', label: 'Your own' },
];

const PERMISSIONS: { key: PermissionKey; label: string; hint: string; roles: boolean }[] = [
  { key: 'nativeMinter', label: 'Native Minter', hint: 'Chosen addresses can mint your token.', roles: true },
  {
    key: 'txAllowList',
    label: 'Transaction allow list',
    hint: 'Only listed addresses can send transactions.',
    roles: true,
  },
  {
    key: 'contractDeployerAllowList',
    label: 'Deployer allow list',
    hint: 'Only listed addresses can deploy contracts.',
    roles: true,
  },
  { key: 'feeManager', label: 'Fee Manager', hint: 'Change fees without a network upgrade.', roles: false },
  {
    key: 'rewardManager',
    label: 'Reward Manager',
    hint: 'Send fees to an address instead of burning them.',
    roles: false,
  },
];
const CONTRACTS: { key: ContractKey; label: string; hint: string }[] = [
  { key: 'proxy', label: 'Proxy and proxy admin', hint: 'Gives the Validator Manager a permanent address.' },
  { key: 'icmMessenger', label: 'ICM contract', hint: 'Optional. Apps use it to message other chains.' },
  { key: 'wrappedNativeToken', label: 'Wrapped token', hint: 'An ERC20 version of your native token.' },
  {
    key: 'safeSingletonFactory',
    label: 'Safe singleton factory',
    hint: 'Deploys Safe multisigs at the usual addresses.',
  },
  { key: 'multicall3', label: 'Multicall3', hint: 'Reads many contracts in one call.' },
  { key: 'create2Deployer', label: 'Create2 deployer', hint: 'Deploys to the same address on every chain.' },
];
const FEES: { key: string; label: string; hint?: string; more?: boolean }[] = [
  { key: 'gasLimit', label: 'Gas limit per block' },
  { key: 'minBaseFee', label: 'Minimum base fee (gwei)' },
  { key: 'targetBlockRate', label: 'Seconds between blocks' },
  { key: 'targetGas', label: 'Target gas in 10 seconds' },
  { key: 'baseFeeChangeDenominator', label: 'Base fee change denominator', more: true },
  { key: 'blockGasCostStep', label: 'Block gas cost step', more: true },
  { key: 'minBlockGasCost', label: 'Min block gas cost', more: true },
  { key: 'maxBlockGasCost', label: 'Max block gas cost', more: true },
];

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const toEntries = (text: string): AddressEntry[] =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((address) => ({ id: address, address, ...(!ADDRESS.test(address) && { error: 'Not an address' }) }));

/** One role of a precompile: its addresses, one on each line. */
function RoleField({
  label,
  entries,
  onChange,
}: {
  label: string;
  entries: AddressEntry[];
  onChange: (e: AddressEntry[]) => void;
}) {
  const [text, setText] = useState(() => entries.map((e) => e.address).join('\n'));
  return (
    <label className={s.field}>
      <span className={s.label}>{label}</span>
      <textarea
        className={s.input}
        value={text}
        spellCheck={false}
        placeholder="0x…, one on each line"
        aria-invalid={entries.some((e) => e.error)}
        onChange={(e) => {
          setText(e.target.value);
          onChange(toEntries(e.target.value));
        }}
      />
    </label>
  );
}

/** genesis.json beside the settings. It marks the open section, and the line that the last touched setting writes. */
function JsonDock({ room, section, setting }: { room: RoomState; section: Tab; setting: string | null }) {
  const { run, owner } = room;
  const { genesis, choices, symbol, sentGenesis } = run;
  const box = useRef<HTMLDivElement>(null);
  const json = useMemo(
    () => (designLocked(run) && sentGenesis) || genesisJson(genesis, choices, symbol || 'COIN', owner || '0x'),
    [run, sentGenesis, genesis, choices, symbol, owner],
  );
  const lines = useMemo(() => {
    try {
      return genesisLines(
        sentGenesis || genesis.custom !== null
          ? JSON.parse(json)
          : genesisObject(genesis, choices, symbol || 'COIN', owner || '0x'),
      );
    } catch {
      return json.split('\n').map((text) => ({ text, section: undefined, setting: undefined }));
    }
  }, [json, sentGenesis, genesis, choices, symbol, owner]);
  const hit = setting !== null && lines.some((l) => l.setting === setting) ? setting : null;

  // Bring the marked lines into view. The rest of the desk does not move.
  useEffect(() => {
    const list = box.current;
    const first = list?.querySelector<HTMLElement>(hit ? '[data-hit]' : '[data-section]');
    if (!list || !first) return;
    const top = first.offsetTop;
    const inView = top >= list.scrollTop + 8 && top + first.offsetHeight <= list.scrollTop + list.clientHeight - 8;
    if (inView && hit) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.scrollTo({
      top: Math.max(0, hit ? top - list.clientHeight / 2 : top - 40),
      behavior: calm ? 'instant' : 'smooth',
    });
  }, [hit, section]);

  const url = useMemo(() => `data:application/json;charset=utf-8,${encodeURIComponent(json)}`, [json]);
  const size = sizeKiB(json);
  return (
    <aside className={s.json} aria-label="genesis.json">
      <header>
        <b>genesis.json</b>
        <span className={size > GENESIS_LIMIT_KIB ? s.bad : undefined}>
          {size.toFixed(1)} of {GENESIS_LIMIT_KIB} KiB
        </span>
        <span className={s.grow} />
        <CopyButton value={json} label="Copy genesis.json">
          Copy
        </CopyButton>
        <a className={s.link} href={url} download="genesis.json">
          Download
        </a>
      </header>
      <div className={s.lines} ref={box} data-genesis-lines tabIndex={0} role="region" aria-label="The file">
        {lines.map((line, i) => (
          <div
            key={i}
            data-section={line.section === section ? '' : undefined}
            data-hit={hit && line.setting === hit ? '' : undefined}
          >
            {line.text}
          </div>
        ))}
      </div>
    </aside>
  );
}

export function GenesisScreen({ room }: { room: RoomState }) {
  const { run, owner, isTestnet } = room;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = params.get('section') as Tab | null;
  const tab: Tab = TABS.some((t) => t.id === asked) ? asked! : 'chain';
  const [setting, setSetting] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<PermissionKey | null>(null);

  const { choices: c, genesis: g } = run;
  const locked = designLocked(run);
  const form = effectiveForm(g, c, owner);
  const problems = genesisProblems(g);
  const set = (next: GenesisForm) => run.patch({ genesis: next });
  const touch = (key: string) => () => setSetting(key);
  const open = (id: Tab) => {
    setSetting(null);
    router.replace(`${pathname}?section=${id}`, { scroll: false });
  };
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

  const chain = (
    <>
      <div className={s.half}>
        <Field
          label="EVM chain ID"
          value={g.evmChainId}
          numeric
          onFocus={touch('evmChainId')}
          onChange={(v) => set({ ...g, evmChainId: num(v) })}
          problem={problems.evmChainId}
          hint={
            <>
              Must be unique. <TextAction href="https://chainlist.org">Check chainlist.org</TextAction>
            </>
          }
        />
        <SymbolField run={run} onFocus={touch('wrappedNativeToken')} />
      </div>
      <span className={s.label}>First balances</span>
      {form.allocations.map((a, i) => {
        const change = (patch: Partial<typeof a>) =>
          set({ ...g, allocations: form.allocations.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
        return (
          <div key={i} className="mb-2 flex items-center gap-2">
            <input
              className={`${s.input} ${s.mono}`}
              aria-label={`Address ${i + 1}`}
              value={a.address}
              spellCheck={false}
              onFocus={touch('allocations')}
              onChange={(e) => change({ address: e.target.value.trim() as `0x${string}` })}
            />
            <input
              className={s.input}
              style={{ width: 130, flex: 'none' }}
              aria-label={`Amount ${i + 1}`}
              inputMode="decimal"
              value={Number.isNaN(a.amount) ? '' : a.amount}
              onFocus={touch('allocations')}
              onChange={(e) => change({ amount: num(e.target.value) })}
            />
            <button
              type="button"
              className={s.icon}
              aria-label={`Remove address ${i + 1}`}
              disabled={form.allocations.length === 1}
              onClick={() => set({ ...g, allocations: form.allocations.filter((_, j) => j !== i) })}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className={s.back}
        style={{ marginTop: 4 }}
        onClick={() =>
          set({ ...g, allocations: [...form.allocations, { address: '' as `0x${string}`, amount: 1000 }] })
        }
      >
        <Plus className="h-4 w-4" />
        Add an address
      </button>
      <p className={problems.allocations ? `${s.hint} ${s.bad}` : s.hint}>
        {problems.allocations ?? 'The first address also owns the proxy admin.'}
      </p>
    </>
  );

  const feeValue = (key: string) =>
    key === 'gasLimit' || key === 'targetBlockRate'
      ? g[key]
      : key === 'minBaseFee'
        ? g.fee.minBaseFee / 1e9
        : g.fee[key as keyof GenesisForm['fee']];
  const fees = (
    <>
      <div className={s.field}>
        <Segments<FeePreset>
          label="Start from"
          value={g.preset}
          onChange={(preset) => {
            setSetting(null);
            set(withPreset(g, preset));
          }}
          options={[
            { value: 'testnet', label: 'Testnet' },
            { value: 'mainnet', label: 'Mainnet' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        <p className={s.hint}>
          {
            { testnet: 'Cheap and fast.', mainnet: 'Fees rise when blocks are busy.', custom: 'Set each value.' }[
              g.preset
            ]
          }
        </p>
      </div>
      <div className={s.half}>
        {FEES.filter((f) => more || !f.more).map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={feeValue(f.key)}
            numeric
            onFocus={touch(f.key)}
            problem={problems[f.key]}
            onChange={(v) => set(withFee(g, { [f.key]: f.key === 'minBaseFee' ? Math.round(num(v) * 1e9) : num(v) }))}
          />
        ))}
      </div>
      <TextAction onClick={() => setMore(!more)}>{more ? 'Hide' : 'Show'} 4 more fee settings</TextAction>
    </>
  );

  const precompiles = (
    <div className={s.rows}>
      <Toggle
        label="Warp"
        hint="Validators sign messages for other chains."
        on={c.warp}
        lock={warpLock(c)}
        onChange={(warp) => {
          setSetting('warp');
          run.patch({ choices: choose(c, { warp }, isTestnet) });
        }}
      />
      {PERMISSIONS.map(({ key, label, hint, roles }) => {
        const config = form.permissions[key];
        const lock = settingLock(key, c);
        const setRole = (role: Role, entries: AddressEntry[]) =>
          set({
            ...g,
            permissions: {
              ...g.permissions,
              [key]: { activated: true, addresses: { ...config.addresses, [role]: entries } },
            },
          });
        const own = config.addresses.Admin.length === 1 && config.addresses.Admin[0].address === owner;
        return (
          <div key={key}>
            <Toggle
              label={label}
              hint={config.activated ? (own ? 'On. You are the admin.' : 'On.') : hint}
              on={config.activated}
              lock={lock}
              onChange={(on) => {
                setSetting(key);
                setEditing(null);
                set(withPermission(g, key, on, owner));
              }}
            />
            {config.activated && (
              <div className="py-2">
                <TextAction
                  onClick={() => {
                    setSetting(key);
                    setEditing(editing === key ? null : key);
                  }}
                >
                  {editing === key ? 'Close' : `Edit who is on the ${label} list`}
                </TextAction>
                {problems[key] && <p className={`${s.hint} ${s.bad}`}>{problems[key]}</p>}
                {editing === key && (
                  <div className="mt-3">
                    <RoleField label="Admins" entries={config.addresses.Admin} onChange={(e) => setRole('Admin', e)} />
                    {roles && (
                      <>
                        <RoleField
                          label="Managers"
                          entries={config.addresses.Manager}
                          onChange={(e) => setRole('Manager', e)}
                        />
                        <RoleField
                          label="Enabled"
                          entries={config.addresses.Enabled}
                          onChange={(e) => setRole('Enabled', e)}
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const contracts = (
    <div className={s.rows}>
      {CONTRACTS.map(({ key, label, hint }) => (
        <Toggle
          key={key}
          label={label}
          hint={hint}
          on={key === 'icmMessenger' ? c.icm : form.contracts[key as Exclude<ContractKey, 'icmMessenger'>]}
          lock={settingLock(key, c)}
          onChange={(on) => {
            setSetting(key);
            if (key === 'icmMessenger') run.patch({ choices: choose(c, { icm: on }, isTestnet) });
            else set({ ...g, contracts: { ...g.contracts, [key]: on } });
          }}
        />
      ))}
    </div>
  );

  const evm = g.vmId === SUBNET_EVM_VM_ID;
  const own = (
    <>
      <div className={s.field}>
        <Segments
          label="Virtual machine"
          value={evm ? 'evm' : 'custom'}
          onChange={(v) =>
            set({ ...g, vmId: v === 'evm' ? SUBNET_EVM_VM_ID : '', ...(v === 'custom' && { custom: g.custom ?? '' }) })
          }
          options={[
            { value: 'evm', label: 'Subnet-EVM' },
            { value: 'custom', label: 'Custom VM ID' },
          ]}
        />
      </div>
      {!evm && (
        <Field
          label="VM ID"
          mono
          value={g.vmId}
          onChange={(v) => set({ ...g, vmId: v.trim() })}
          problem={g.vmId ? null : 'Enter the ID of your virtual machine.'}
        />
      )}
      <label className={s.field}>
        <span className={s.label}>Your own genesis</span>
        <textarea
          className={s.input}
          placeholder="Paste genesis.json"
          spellCheck={false}
          value={g.custom ?? ''}
          aria-invalid={Boolean(problems.custom)}
          onChange={(e) => set({ ...g, custom: e.target.value || (evm ? null : '') })}
        />
      </label>
      <p className={problems.custom ? `${s.hint} ${s.bad}` : s.hint}>
        {problems.custom ?? 'It replaces the settings in the other tabs.'}{' '}
        <label className={`${s.link} cursor-pointer`}>
          Choose a file
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) set({ ...g, custom: await file.text() });
            }}
          />
        </label>
        {g.custom !== null && evm && (
          <>
            {' '}
            or <TextAction onClick={() => set({ ...g, custom: null })}>go back to the settings</TextAction>
          </>
        )}
      </p>
    </>
  );

  const bodies: Record<Tab, React.ReactNode> = { chain, fees, precompiles, contracts, json: own };
  const replaced = g.custom !== null && tab !== 'json';
  return (
    <>
      <Wide
        title="Genesis"
        lead={`Block 0 of ${run.name.trim() || 'your L1'}. The defaults work.`}
        foot={
          <Act>
            <Button onClick={() => router.push(`${FLOW}/design`)} icon={<Check className="h-4 w-4" />}>
              Done
            </Button>
          </Act>
        }
        back={<Back href={`${FLOW}/design`}>Back to the design</Back>}
      >
        <div className={s.tabs} role="tablist" aria-label="Genesis sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} onClick={() => open(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {locked && (
          <Note tone="plain">
            <p>The chain is registered, so its genesis cannot change.</p>
          </Note>
        )}
        {replaced && (
          <Note tone="plain">
            <p>
              Your own genesis replaces these settings.{' '}
              <TextAction onClick={() => set({ ...g, custom: null, vmId: SUBNET_EVM_VM_ID })}>
                Use the settings
              </TextAction>
            </p>
          </Note>
        )}
        <fieldset
          disabled={locked || replaced}
          role="tabpanel"
          className={locked || replaced ? 'mt-3 opacity-60' : undefined}
        >
          {bodies[tab]}
        </fieldset>
      </Wide>
      <JsonDock room={room} section={tab} setting={setting} />
    </>
  );
}
