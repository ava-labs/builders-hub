'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DeploymentJob } from '@/lib/quick-l1/types';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';
import { useWalletSwitch } from '@/components/toolbox/hooks/useWalletSwitch';
import { chainPublicClient } from '@/components/toolbox/hooks/useChainPublicClient';
import { stageDone, type RunState } from '@/components/toolbox/stores/createL1RunStore';
import { effectiveForm } from './genesis';
import { STAGE_NAME, validatorDays } from './model';
import { validatorStages, type BayId } from './bays';
import { Act, Button, CopyRow, Rest, Row, TextAction, count, millions, shortId } from '@/components/console/room/parts';
import type { L1View } from './view';
import { jobEntry, l1Entry, listL1 } from './useStageRunner';
import s from '@/components/console/room/room.module.css';

/* What an instrument reads: at rest while the L1 is made, and live after it. */

const FIRST_SUPPLY = 1_000_000;

function supplyOf(run: RunState | null): number | null {
  if (!run) return FIRST_SUPPLY;
  if (run.genesis.custom) return null;
  return run.genesis.allocations.reduce((sum, a) => sum + (a.amount || 0), 0) || FIRST_SUPPLY;
}
const feeOf = (run: RunState) => `${run.genesis.fee.minBaseFee / 1e9} gwei`;
const day = (iso: string | number) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** `run` is null for a one-click L1. */
export function Resting({ bay, view, run }: { bay: BayId; view: L1View; run: RunState | null }) {
  const { choices: c, done, symbol } = view;
  if (bay === 'chain') {
    const id = view.evmChainId === null ? 'Chain ID from your genesis' : `Chain ID ${view.evmChainId}`;
    return (
      <Rest value={done.has('chain') ? 'Registered' : done.has('id') ? 'ID created' : 'Not created'}>
        {view.oneClick && !done.has('chain') ? null : id}
      </Rest>
    );
  }
  if (bay === 'nodes') {
    const nodes = view.facts.node ?? [];
    if (done.has('node')) {
      return (
        <Rest value={nodes.length > 1 ? `${nodes.length} nodes` : '1 node'}>
          {nodes[0] && shortId(nodes[0][1]).replace('NodeID-', '')}
        </Rest>
      );
    }
    return c.hosting === 'managed' ? (
      <Rest value="Hosted by us">1 node for 7 days</Rest>
    ) : (
      <Rest value="Your servers">AvalancheGo in Docker</Rest>
    );
  }
  if (bay === 'validators') {
    const who = { poa: 'You choose', 'pos-native': `${symbol} stakers`, 'pos-erc20': 'ERC20 stakers' }[c.validatorType];
    return (
      <Rest
        value={who}
        more={
          run && (
            <ul className={s.sub}>
              {validatorStages(c).map((stage) => (
                <li key={stage} data-done={stageDone(run, stage) || undefined}>
                  {STAGE_NAME[stage]}
                </li>
              ))}
            </ul>
          )
        }
      >
        Manager on {c.vmLocation === 'l1' ? 'your L1' : 'the C-Chain'}
      </Rest>
    );
  }
  if (bay === 'token') {
    const supply = supplyOf(run);
    return (
      <Rest value={supply === null ? symbol : count(supply)} unit={supply === null ? undefined : symbol}>
        {supply === null ? 'Supply and fees from your genesis' : run ? `Base fee ${feeOf(run)}` : 'Yours at launch'}
      </Rest>
    );
  }
  return (
    <Rest value={c.icm ? 'ICM on' : 'ICM off'}>
      {!c.icm ? 'Optional. You can add it later.' : view.relayer ? 'With a relayer' : 'Apps can message other chains'}
    </Rest>
  );
}

/** The newest block, read every few seconds. Null until the first answer, 'silent' when the RPC does not answer. */
export function useBlockHeight(view: L1View | null): bigint | 'silent' | null {
  const [height, setHeight] = useState<bigint | 'silent' | null>(null);
  const url = view?.live ? view.rpcUrl : '';
  const chainId = view?.evmChainId ?? 0;
  useEffect(() => {
    setHeight(null);
    if (!url || !chainId) return;
    const client = chainPublicClient({
      id: chainId,
      name: 'L1',
      nativeCurrency: { name: 'Token', symbol: 'TOKEN', decimals: 18 },
      rpcUrls: { default: { http: [url] } },
    });
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      const next = document.hidden
        ? null
        : await client.getBlockNumber({ cacheTime: 0 }).catch(() => 'silent' as const);
      if (stopped) return;
      if (next !== null) setHeight(next);
      timer = setTimeout(read, 5000);
    };
    void read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [url, chainId]);
  return height;
}

function detailsOf(view: L1View) {
  const details = Object.fromEntries(
    Object.entries(view.facts)
      .filter(([, list]) => list.length)
      .map(([part, list]) => [part, Object.fromEntries(list)]),
  );
  const { name, symbol, evmChainId, isTestnet } = view;
  return JSON.stringify({ name, symbol, evmChainId, network: isTestnet ? 'fuji' : 'mainnet', ...details }, null, 2);
}

/** Puts the wallet on this L1, and then opens a tool that works on the chain of the wallet. */
function useOnL1(view: L1View, run: RunState | null, job: DeploymentJob | null) {
  const router = useRouter();
  const { safelySwitchOrAdd } = useWalletSwitch();
  const real = !job?.jobId.startsWith('mock_');
  return {
    real,
    go: async (href?: string) => {
      const entry = run ? l1Entry(run, view.isTestnet) : job && jobEntry(job);
      if (!entry) return;
      listL1(entry);
      const there = useWalletStore.getState().walletChainId === entry.evmChainId;
      if ((there || (await safelySwitchOrAdd(entry))) && href) router.push(href);
    },
  };
}
type OnL1 = ReturnType<typeof useOnL1>;

function LiveChain({ view, onL1 }: { view: L1View; onL1: OnL1 }) {
  const { rpcUrl, isTestnet } = view;
  const blockchainId = view.facts.chain?.[0]?.[1];
  return (
    <>
      <div className={s.rows}>
        {rpcUrl && <CopyRow label="RPC URL" value={rpcUrl} />}
        {view.evmChainId !== null && <CopyRow label="Chain ID" value={String(view.evmChainId)} />}
      </div>
      <div className={s.foot}>
        <Act>
          {rpcUrl ? (
            <Button icon={null} onClick={() => void onL1.go()} disabled={!onL1.real}>
              Add to wallet
            </Button>
          ) : (
            <Button href="/console/layer-1/l1-node-setup">Add an RPC node</Button>
          )}
        </Act>
        <div className={s.alt}>
          {blockchainId && onL1.real && (
            <TextAction href={`/explorer/${isTestnet ? 'fuji' : 'mainnet'}/p-chain/chain/${blockchainId}`}>
              See it on the P-Chain
            </TextAction>
          )}
          <a
            className={s.link}
            download={`${view.name}.json`}
            href={`data:application/json;charset=utf-8,${encodeURIComponent(detailsOf(view))}`}
          >
            Download details
          </a>
        </div>
      </div>
    </>
  );
}

const Foot = ({ children, more }: { children: React.ReactNode; more?: React.ReactNode }) => (
  <div className={s.foot}>
    {children}
    {more && <div className={s.alt}>{more}</div>}
  </div>
);

export function Live({
  bay,
  view,
  run,
  job,
}: {
  bay: BayId;
  view: L1View;
  run: RunState | null;
  job: DeploymentJob | null;
}) {
  const { choices: c, symbol, isTestnet } = view;
  const onL1 = useOnL1(view, run, job);
  if (bay === 'chain') return <LiveChain view={view} onL1={onL1} />;
  if (bay === 'nodes') {
    const nodes = view.facts.node ?? [];
    const until = run ? run.nodeExpiresAt : job && Date.parse(job.createdAt) + 7 * 86_400_000;
    return (
      <>
        <Rest value={nodes.length} unit={nodes.length === 1 ? 'node' : 'nodes'}>
          <span className={s.mono}>{nodes[0] && shortId(nodes[0][1])}</span>
        </Rest>
        {c.hosting === 'managed' && Boolean(until) && (
          <div className={s.rows}>
            <Row label="Hosted until">{day(until!)}</Row>
          </div>
        )}
        <Foot
          more={c.hosting === 'managed' && <TextAction href="/console/testnet-infra/nodes">Hosted nodes</TextAction>}
        >
          <Button quiet icon={null} href="/console/layer-1/l1-node-setup">
            {c.hosting === 'managed' ? 'Run your own node' : 'Add a node'}
          </Button>
        </Foot>
      </>
    );
  }
  if (bay === 'validators') {
    const staking = c.validatorType !== 'poa';
    const first = run?.validators[0];
    const add = staking
      ? `/console/permissionless-l1s/stake/${c.validatorType === 'pos-native' ? 'native' : 'erc20'}`
      : '/console/permissioned-l1s/add-validator';
    return (
      <>
        <Rest
          value={run ? run.validators.length : 1}
          unit={run && run.validators.length > 1 ? 'validators' : 'validator'}
        >
          {staking
            ? `${c.validatorType === 'pos-native' ? symbol : 'Token'} stakers can join`
            : c.multisig
              ? 'The Safe controls them'
              : 'You control them'}
        </Rest>
        {first && (
          <div className={s.rows}>
            <Row label="Started with">
              {first.balance} AVAX, about {Math.floor(validatorDays(first.balance))} days
            </Row>
          </div>
        )}
        <Foot more={<TextAction href="/console/layer-1/l1-validator-balance">Top up a balance</TextAction>}>
          <Button quiet icon={null} href={add}>
            {staking ? 'Stake' : 'Add a validator'}
          </Button>
        </Foot>
      </>
    );
  }
  if (bay === 'token') {
    const supply = supplyOf(run);
    const form = run && effectiveForm(run.genesis, c, '');
    const asked = job?.request.precompiles;
    const has = {
      nativeMinter: form ? form.permissions.nativeMinter.activated : asked?.nativeMinter,
      feeManager: form ? form.permissions.feeManager.activated : asked?.feeManager,
      rewardManager: form ? form.permissions.rewardManager.activated : asked?.rewardManager,
    };
    const tools = [
      has.nativeMinter && { label: `Mint ${symbol}`, href: '/console/l1-tokenomics/native-minter' },
      has.feeManager && { label: 'Change fees', href: '/console/l1-tokenomics/fee-manager' },
      has.rewardManager && { label: 'Set who gets the fees', href: '/console/l1-tokenomics/reward-manager' },
    ].filter((t) => t !== false && t !== undefined);
    const own = Boolean(run?.genesis.custom);
    return (
      <>
        <Rest value={supply === null ? symbol : count(supply)} unit={supply === null ? undefined : symbol}>
          {own
            ? 'Supply and fees from your genesis'
            : view.relayer
              ? 'And 10 MockUSDC from the bridge'
              : 'First supply'}
        </Rest>
        {run && !own && (
          <div className={s.rows}>
            <Row label="Gas limit">{millions(run.genesis.gasLimit)}</Row>
            <Row label="Base fee">{feeOf(run)}</Row>
          </div>
        )}
        {own ? null : tools.length ? (
          <Foot
            more={tools.slice(1).map((t) => (
              <TextAction key={t.href} onClick={() => void onL1.go(t.href)}>
                {t.label}
              </TextAction>
            ))}
          >
            <Button quiet icon={null} onClick={() => void onL1.go(tools[0].href)} disabled={!onL1.real}>
              {tools[0].label}
            </Button>
          </Foot>
        ) : (
          <p className={s.hint}>
            Fixed in the genesis. A <TextAction href="/console/layer-1/upgrade">network upgrade</TextAction> can change
            them.
          </p>
        )}
      </>
    );
  }
  if (!c.icm) {
    return (
      <>
        <Rest value="ICM off">Your L1 works without it. Bridges and app messages need it.</Rest>
        {c.warp && (
          <Foot>
            <Button quiet icon={null} onClick={() => void onL1.go('/console/icm/setup')} disabled={!onL1.real}>
              Deploy ICM
            </Button>
          </Foot>
        )}
      </>
    );
  }
  const bridge = <TextAction href="/console/ictt/setup">Bridge a token</TextAction>;
  if (view.relayer) {
    return (
      <>
        <Rest value="Relayer on">It carries messages to and from the C-Chain.</Rest>
        <Foot more={<TextAction href="/console/testnet-infra/icm-relayer">Relayer</TextAction>}>
          <Button quiet icon={null} href="/console/ictt/setup">
            Bridge a token
          </Button>
        </Foot>
      </>
    );
  }
  return (
    <>
      <Rest value="ICM on">A relayer delivers the messages.</Rest>
      <Foot more={bridge}>
        <Button quiet icon={null} href={isTestnet ? '/console/testnet-infra/icm-relayer' : '/console/icm/setup'}>
          {isTestnet ? 'Start a relayer' : 'Set up a relayer'}
        </Button>
      </Foot>
    </>
  );
}
