'use client';

import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { PromptComposer } from '@/components/studio/PromptComposer';
import { Bay, type Lamp } from '@/components/console/room/Bay';
import { Act, Button, CopyButton, Rest, Row, TextAction, shortId } from '@/components/console/room/parts';
import { RoomWindow } from '@/components/console/room/RoomWindow';
import { FLOW, useRoom } from '@/components/toolbox/console/create-l1/room/useRoom';
import { STAGE_NAME, stagesOf } from '@/components/toolbox/console/create-l1/room/model';
import { useWalletSwitch } from '@/components/toolbox/hooks/useWalletSwitch';
import { currentStage, stageDone } from '@/components/toolbox/stores/createL1RunStore';
import { getL1ListStore, type L1ListItem } from '@/components/toolbox/stores/l1ListStore';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';
import s from '@/components/console/room/room.module.css';

/*
 * The Console's home: the same room as Create L1. The first instrument holds the visitor's own L1s, the others hold
 * the tools that a visit most often starts with.
 */

const INSTALL_CLI = 'curl -sSfL https://build.avax.network/install/platform-cli | sh';
const COLUMNS = [1.7, 1, 1, 1, 1].map((n) => `minmax(0, ${n}fr)`).join(' ');
const SHOWN_L1S = 3;

const subscribeNever = () => () => {};
const useHydrated = () =>
  useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );

const avax = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** A list of tools, one line each. */
function Doors({ list }: { list: [label: string, href: string][] }) {
  return (
    <div className={s.rows}>
      {list.map(([label, href]) => (
        <Link key={href} href={href} className={`${s.row} ${s.door}`}>
          <span className={s.grow}>{label}</span>
          <ArrowRight className="h-4 w-4 shrink-0" />
        </Link>
      ))}
    </div>
  );
}

/** The L1s that the visitor made or added. The list also starts with public ones, which are not theirs. */
function useOwnL1s(isTestnet: boolean): L1ListItem[] {
  const store = getL1ListStore(isTestnet);
  const list: L1ListItem[] = store((state: { l1List: L1ListItem[] }) => state.l1List);
  const known = new Set(store.getInitialState().l1List.map((l1: L1ListItem) => l1.id));
  return list.filter((l1) => !known.has(l1.id)).reverse();
}

function YourL1s({ room, own }: { room: ReturnType<typeof useRoom>; own: L1ListItem[] }) {
  const { run } = room;
  const router = useRouter();
  const { safelySwitchOrAdd } = useWalletSwitch();
  const stage = run.active ? currentStage(run) : null;
  const open = async (l1: L1ListItem) => {
    const there = useWalletStore.getState().walletChainId === l1.evmChainId;
    if (there || (await safelySwitchOrAdd(l1))) router.push('/console/my-l1');
  };
  if (!own.length && !stage) {
    return (
      <>
        <h2 className={s.title}>Create an L1</h2>
        <p className={s.lead}>Your own chain, with its own validators, token and rules.</p>
        <div className={s.foot}>
          <Act note="Free on Fuji">
            <Button href={FLOW}>Create an L1</Button>
          </Act>
        </div>
      </>
    );
  }
  const stages = stagesOf(run.choices);
  return (
    <>
      <div className={s.rows}>
        {stage && (
          <Row label={<b className="font-medium text-[var(--ink)]">{run.name.trim()}</b>}>
            <span className={s.mut}>
              {stages.filter((x) => stageDone(run, x)).length} of {stages.length} stages. Next: {STAGE_NAME[stage]}
            </span>
          </Row>
        )}
        {own.slice(0, SHOWN_L1S).map((l1) => (
          <Row
            key={l1.id}
            label={<b className="font-medium text-[var(--ink)]">{l1.name}</b>}
            end={<TextAction onClick={() => void open(l1)}>Open</TextAction>}
          >
            <span className={s.mut}>Chain ID {l1.evmChainId}</span>
          </Row>
        ))}
      </div>
      <div className={s.foot}>
        <Act>
          <Button href={stage ? `${FLOW}/${stage}` : FLOW}>{stage ? 'Resume' : 'Create an L1'}</Button>
        </Act>
        <div className={s.alt}>
          <TextAction href="/console/my-l1">
            {own.length > SHOWN_L1S ? `All ${own.length} L1s` : 'L1 dashboard'}
          </TextAction>
        </div>
      </div>
    </>
  );
}

function Wallet({ room }: { room: ReturnType<typeof useRoom> }) {
  const { connected, connect, isTestnet, pBalance } = room;
  const cBalance = useWalletStore((w) => w.balances.cChain);
  if (!connected) {
    return (
      <>
        <Rest value="Not connected">Core signs on every Avalanche chain.</Rest>
        <div className={s.foot}>
          <Button quiet icon={null} onClick={connect}>
            Connect
          </Button>
          <div className={s.alt}>
            <TextAction href="/console/primary-network/faucet">Get test AVAX</TextAction>
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <Rest value={avax(cBalance)} unit="AVAX">
        C-Chain
      </Rest>
      <div className="mt-4">
        <Rest value={avax(pBalance)} unit="AVAX">
          P-Chain
        </Rest>
      </div>
      <div className={s.foot}>
        {isTestnet ? (
          <Button quiet icon={null} href="/console/primary-network/faucet">
            Get test AVAX
          </Button>
        ) : null}
        <div className={s.alt}>
          <TextAction href="/console/primary-network/c-p-bridge">Move AVAX</TextAction>
        </div>
      </div>
    </>
  );
}

export function ConsoleHome() {
  const room = useRoom();
  const ready = useHydrated() && room.settled;
  const own = useOwnL1s(room.isTestnet);
  const { connected, isTestnet, owner, run } = room;
  const building = run.active && currentStage(run) !== null;

  const bays: { id: string; name: string; lamp: Lamp; body: ReactNode }[] = [
    {
      id: 'l1s',
      name: 'Your L1s',
      lamp: !ready ? undefined : building ? 'now' : own.length ? 'ok' : undefined,
      body: ready && <YourL1s room={room} own={own} />,
    },
    {
      id: 'wallet',
      name: 'Wallet',
      lamp: ready && connected ? 'ok' : undefined,
      body: ready && <Wallet room={room} />,
    },
    {
      id: 'validators',
      name: 'L1 validators',
      lamp: undefined,
      body: (
        <Doors
          list={[
            ['Add one', '/console/add-validator'],
            ['Change weight (PoA)', '/console/permissioned-l1s/change-validator-weight'],
            ['Remove one', '/console/remove-validator'],
            ['Top up', '/console/layer-1/l1-validator-balance'],
            ['Set up a node', '/console/layer-1/l1-node-setup'],
            ['Test nodes', '/console/testnet-infra/nodes'],
          ]}
        />
      ),
    },
    {
      id: 'primary',
      name: 'Primary Network',
      lamp: undefined,
      body: (
        <Doors
          list={[
            ['Stake AVAX', '/console/primary-network/stake'],
            ['Set up a node', '/console/primary-network/node-setup'],
            ['Validator alerts', '/console/primary-network/validator-alerts'],
            ['Find a validator', '/console/primary-network/validator-lookup'],
          ]}
        />
      ),
    },
    {
      id: 'messaging',
      name: 'Messaging',
      lamp: undefined,
      body: (
        <Doors
          list={[
            ['Set up ICM', '/console/icm/setup'],
            ['Bridge a token', '/console/ictt/setup'],
            ['Run a relayer', '/console/testnet-infra/icm-relayer'],
          ]}
        />
      ),
    },
  ];

  return (
    <div className={s.room} data-console-home>
      <div className={s.window}>
        <RoomWindow />
        <div className={s.place}>
          <h1 aria-label="Avalanche Builder Console">Builder Console</h1>
          <p>
            {!ready || !connected
              ? 'Create, run and connect Avalanche L1s.'
              : `${isTestnet ? 'Fuji testnet' : 'Mainnet'}, ${shortId(owner)}`}
          </p>
        </div>
        <div className={s.ask}>
          <PromptComposer compact />
        </div>
      </div>
      <div className={s.sill}>
        <div role="navigation" aria-label="More" className={s.stages}>
          <Link href="/console/toolbox">All tools</Link>
          <Link href="/console/studio">Studio</Link>
          <Link href="/console/history">History</Link>
          <Link href="/audits">Security audits</Link>
        </div>
        <span className={s.cli}>
          <a href="https://github.com/ava-labs/platform-cli" target="_blank" rel="noreferrer">
            platform-cli
          </a>
          <CopyButton value={INSTALL_CLI} label="Copy the install command">
            Copy the install command
          </CopyButton>
        </span>
      </div>
      <div className={s.desk} style={{ '--desk': '340px', '--cols': COLUMNS } as CSSProperties}>
        {bays.map((bay, i) => (
          <Bay
            key={bay.id}
            id={bay.id}
            name={bay.name}
            lamp={bay.lamp}
            lit={i === 0}
            show={String(ready)}
          >
            {bay.body}
          </Bay>
        ))}
      </div>
    </div>
  );
}
