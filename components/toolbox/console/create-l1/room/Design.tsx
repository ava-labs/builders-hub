'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { getCreateChainStore } from '@/components/toolbox/stores/createChainStore';
import { genesisProblems } from './genesis';
import { chainNameProblem, choose, signatureCount, symbolProblem, type L1Choices } from './model';
import { NameFields, SymbolField } from './Landing';
import { Act, Button, Note, Row, Segments, TextAction, count, millions } from '@/components/console/room/parts';
import { FLOW, type RoomState } from './useRoom';
import type { BayId } from './bays';
import s from '@/components/console/room/room.module.css';

const genesisHref = (section: string) => `${FLOW}/genesis?section=${section}`;

/** Which choices are fixed, because a transaction that carries them is out. */
export const designLocked = (run: RoomState['run']): boolean => Boolean(run.steps.chain);

function DesignChain({ room }: { room: RoomState }) {
  const { run, connected, connect, isTestnet } = room;
  const router = useRouter();
  const locked = designLocked(run);
  const n = signatureCount(run.choices);
  const wrong = Object.keys(genesisProblems(run.genesis)).length > 0;
  const ready = !chainNameProblem(run.name) && !symbolProblem(run.symbol) && !wrong;
  const next = () => {
    if (!run.active) {
      // The other tools must not mix this L1 with the last one
      getCreateChainStore(isTestnet).getState().reset();
      run.patch({ active: true });
    }
    router.push(`${FLOW}/register`);
  };
  const split = (
    [
      [n.P, 'the P-Chain'],
      [n.C, 'the C-Chain'],
      [n.L1, run.name.trim() || 'your L1'],
    ] as const
  )
    .filter(([k]) => k > 0)
    .map(([k, where]) => `${k} on ${where}`);
  return (
    <>
      <h2 className={s.title}>Design your L1</h2>
      <p className={s.lead}>
        {locked ? 'The chain is registered with these settings.' : 'Set each instrument. Nothing goes on chain yet.'}
      </p>
      <fieldset disabled={locked}>
        <NameFields run={run} />
      </fieldset>
      <div className={s.rows}>
        <Link href={genesisHref('chain')} className={s.row}>
          <span className={s.key}>Genesis</span>
          <span className={s.value}>{wrong ? 'Needs a fix' : `Chain ID ${run.genesis.evmChainId}`}</span>
          <ArrowRight className="h-4 w-4 shrink-0" />
        </Link>
      </div>
      <div className={s.foot}>
        <Act>
          {connected ? (
            <Button onClick={next} disabled={!ready}>
              Continue
            </Button>
          ) : (
            <Button onClick={connect}>Connect wallet</Button>
          )}
        </Act>
        <p className={s.hint}>
          {n.total} signatures: {split.join(', ')}
        </p>
        {locked && (
          <Note tone="plain">
            <p>
              To change them, <TextAction href={FLOW}>start a different L1</TextAction>.
            </p>
          </Note>
        )}
      </div>
    </>
  );
}

/** Each question of the design sits on the instrument that it is about. */
export function DesignBay({ bay, room }: { bay: BayId; room: RoomState }) {
  const { run, isTestnet } = room;
  const { choices: c, genesis, symbol } = run;
  const set = (patch: Partial<L1Choices>) => run.patch({ choices: choose(c, patch, isTestnet) });
  const locked = designLocked(run);
  if (bay === 'chain') return <DesignChain room={room} />;
  if (bay === 'nodes') {
    return (
      // Where the nodes run is not on chain: it stays open until there is a node
      <fieldset disabled={run.validators.length > 0}>
        <Segments<L1Choices['hosting']>
          label="Where they run"
          stack
          value={c.hosting}
          onChange={(hosting) => set({ hosting })}
          options={[
            { value: 'docker', label: 'Your servers' },
            { value: 'managed', label: 'Hosted by us', disabled: !isTestnet },
          ]}
        />
        <p className={s.hint}>
          {!isTestnet
            ? 'Hosted nodes are for Fuji only.'
            : c.hosting === 'managed'
              ? 'Free on Fuji, 7 days for each node.'
              : 'You run AvalancheGo in Docker.'}
        </p>
      </fieldset>
    );
  }
  if (bay === 'validators') {
    const native = c.validatorType === 'pos-native';
    return (
      <fieldset disabled={locked}>
        <Segments<L1Choices['validatorType']>
          label="Who can validate"
          stack
          value={c.validatorType}
          onChange={(validatorType) => set({ validatorType })}
          options={[
            { value: 'poa', label: 'You choose' },
            { value: 'pos-native', label: `${symbol || 'Native token'} stakers` },
            { value: 'pos-erc20', label: 'ERC20 stakers' },
          ]}
        />
        <p className={s.hint}>
          {
            {
              poa: 'Proof of Authority. An owner adds and removes them.',
              'pos-native': `Proof of Stake. Rewards are new ${symbol || 'tokens'}.`,
              'pos-erc20': 'Proof of Stake with a token you choose.',
            }[c.validatorType]
          }
        </p>
        <div className={s.gap}>
          <Segments<L1Choices['vmLocation']>
            label="Where the manager lives"
            value={c.vmLocation}
            onChange={(vmLocation) => set({ vmLocation })}
            options={[
              { value: 'l1', label: 'Your L1' },
              { value: 'c-chain', label: 'C-Chain', disabled: native },
            ]}
          />
        </div>
        {c.validatorType === 'poa' && c.vmLocation === 'c-chain' ? (
          <div className={s.gap}>
            <Segments
              label="Who controls it"
              value={c.multisig ? 'safe' : 'wallet'}
              onChange={(v) => set({ multisig: v === 'safe' })}
              options={[
                { value: 'wallet', label: 'Wallet' },
                { value: 'safe', label: 'Safe' },
              ]}
            />
          </div>
        ) : (
          <p className={s.hint}>
            {native
              ? `On the L1, because it mints ${symbol || 'your token'}.`
              : c.vmLocation === 'l1'
                ? 'Lower gas. It uses Warp, not ICM.'
                : 'You pay C-Chain gas.'}
          </p>
        )}
      </fieldset>
    );
  }
  if (bay === 'token') {
    const supply = genesis.allocations.reduce((sum, a) => sum + a.amount, 0) || 1_000_000;
    return (
      <>
        <fieldset disabled={locked}>
          <SymbolField run={run} />
        </fieldset>
        <div className={s.rows}>
          <Row label="Supply">{genesis.custom ? 'In your genesis' : count(supply)}</Row>
          <Row label="Gas limit">{genesis.custom ? 'In your genesis' : millions(genesis.gasLimit)}</Row>
          <Row label="Base fee">{genesis.custom ? 'In your genesis' : `${genesis.fee.minBaseFee / 1e9} gwei`}</Row>
        </div>
        <div className={s.alt}>
          <TextAction href={genesisHref('fees')}>Fees</TextAction>
          <TextAction href={genesisHref('precompiles')}>Precompiles</TextAction>
        </div>
      </>
    );
  }
  return (
    <fieldset disabled={locked}>
      <Segments
        label="ICM contract"
        value={c.icm ? 'on' : 'off'}
        onChange={(v) => set({ icm: v === 'on' })}
        options={[
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]}
      />
      <p className={s.hint}>
        Optional. {c.icm ? 'Apps use it to message the C-Chain and other L1s.' : 'You can deploy it after launch.'}
      </p>
      <div className={s.rows}>
        <Row label="Warp">{c.warp ? 'On' : 'Off'}</Row>
      </div>
      <p className={s.hint}>
        Part of the chain.{' '}
        {c.vmLocation === 'l1'
          ? 'The manager on your L1 needs it to talk to the P-Chain.'
          : c.icm
            ? 'ICM needs it.'
            : 'Set it in the genesis.'}
      </p>
    </fieldset>
  );
}
