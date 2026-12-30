'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { isAddress } from 'viem';
import { Shuffle } from 'lucide-react';
import { useStartDeployment } from '@/hooks/useQuickL1Deploy';
import { useLoginModalTrigger } from '@/hooks/useLoginModal';
import {
  AccountRequirementsConfigKey,
  useAccountRequirements,
} from '@/components/toolbox/hooks/useAccountRequirements';
import { useWalletSwitch } from '@/components/toolbox/hooks/useWalletSwitch';
import { currentStage, stageDone, type RunState } from '@/components/toolbox/stores/createL1RunStore';
import { STAGE_NAME, chainNameProblem, stagesOf, suggestName, symbolFrom, symbolProblem } from './model';
import { Act, Button, Field, Note, Rest, Segments, TextAction, Toggle } from '@/components/console/room/parts';
import { clearProblem } from './runner';
import { FLOW, type RoomState } from './useRoom';
import type { BayId } from './bays';
import type { QuickOptions } from './view';
import s from '@/components/console/room/room.module.css';

const FUJI_C_CHAIN = 43113;

/** Name and token symbol. The symbol follows the name until the user types one. */
export function NameFields({ run, withSymbol }: { run: RunState; withSymbol?: boolean }) {
  const { name, symbol, patch } = run;
  const rename = (next: string) =>
    patch({ name: next, ...((!symbol || symbol === symbolFrom(name)) && { symbol: symbolFrom(next) }) });
  const nameField = (
    <Field label="Name" value={name} onChange={rename} problem={name ? chainNameProblem(name) : null}>
      <button type="button" className={s.icon} aria-label="Suggest a name" onClick={() => rename(suggestName())}>
        <Shuffle className="h-4 w-4" />
      </button>
    </Field>
  );
  if (!withSymbol) return nameField;
  return (
    <div className={s.pair}>
      {nameField}
      <SymbolField run={run} />
    </div>
  );
}

export const SymbolField = ({ run, onFocus }: { run: RunState; onFocus?: () => void }) => (
  <Field
    label="Token"
    value={run.symbol}
    onFocus={onFocus}
    onChange={(symbol) => run.patch({ symbol: symbol.toUpperCase() })}
    problem={run.symbol ? symbolProblem(run.symbol) : null}
  />
);

export interface LandingProps {
  room: RoomState;
  options: QuickOptions;
  setOptions: (patch: Partial<QuickOptions>) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}

function Resume({ run }: { run: RunState }) {
  const [asking, setAsking] = useState(false);
  const stage = currentStage(run);
  const name = run.name.trim();
  const started = Object.keys(run.steps).length > 0;
  const forget = () => {
    clearProblem();
    run.reset();
  };
  const last = stagesOf(run.choices).filter((x) => stageDone(run, x)).length;
  return (
    <>
      <h2 className={s.title}>{name}</h2>
      <p className={s.lead}>
        {stage
          ? `${last} of ${stagesOf(run.choices).length} stages done. Next: ${STAGE_NAME[stage]}.`
          : 'Your L1 is live.'}
      </p>
      {asking && (
        <Note>
          <p>This browser will forget the IDs of {name}. Its transactions stay on chain.</p>
          <p>
            <TextAction onClick={forget}>Forget {name}</TextAction> &nbsp;{' '}
            <TextAction onClick={() => setAsking(false)}>Keep it</TextAction>
          </p>
        </Note>
      )}
      <div className={s.foot}>
        <Act
          note={<TextAction onClick={() => (started ? setAsking(true) : forget())}>Start a different L1</TextAction>}
        >
          <Button href={`${FLOW}/${stage ?? 'done'}`}>{stage ? 'Resume' : 'Open'}</Button>
        </Act>
      </div>
    </>
  );
}

/** The first instrument of the landing page: name the L1, then create it. */
export function LandingChain({ room, options, setOptions, open, setOpen }: LandingProps) {
  const { run, connected, isTestnet, owner, connect } = room;
  const router = useRouter();
  const { safelySwitch } = useWalletSwitch();
  const { deploy, submitting, error } = useStartDeployment();
  const { openLoginModal } = useLoginModalTrigger();
  const signedIn = useAccountRequirements(AccountRequirementsConfigKey.UserLoggedIn).allRequirementsMet;

  if (run.active) return <Resume run={run} />;
  if (!isTestnet) {
    return (
      <>
        <h2 className={s.title}>Create an L1</h2>
        <p className={s.lead}>You are on mainnet. You choose each part and sign each step with your wallet.</p>
        <div className={s.foot}>
          <Act
            note={<TextAction onClick={() => safelySwitch(FUJI_C_CHAIN, true)}>Try it on Fuji first, free</TextAction>}
          >
            <Button href={`${FLOW}/design`}>Configure</Button>
          </Act>
        </div>
      </>
    );
  }

  const jobOwner = options.owner || owner;
  const ready = !chainNameProblem(run.name) && !symbolProblem(run.symbol) && isAddress(jobOwner);
  const create = async () => {
    const jobId = await deploy({
      chainName: run.name.trim(),
      tokenSymbol: run.symbol.trim().toUpperCase(),
      ownerEvmAddress: jobOwner as `0x${string}`,
      network: 'fuji',
      validatorMode: options.staking ? { type: 'erc20-pos' } : { type: 'poa' },
      precompiles: {
        nativeMinter: options.nativeMinter,
        feeManager: options.feeManager,
        rewardManager: options.rewardManager,
        interoperability: options.icm,
        txAllowList: options.txAllowList,
        contractDeployerAllowList: options.contractDeployerAllowList,
      },
      enableManagedRelayer: options.icm && options.relayer,
    });
    if (!jobId) return;
    run.patch({ name: '', symbol: '' }); // the next L1 gets its own name
    router.push(`${FLOW}/basic/${jobId}`);
  };
  const [action, note] = !connected
    ? [
        <Button key="a" onClick={connect}>
          Connect wallet
        </Button>,
        'Your address becomes the owner.',
      ]
    : !signedIn
      ? [
          <Button key="a" onClick={openLoginModal}>
            Sign in to create
          </Button>,
          'Your Builder Hub account keeps the node.',
        ]
      : [
          <Button key="a" onClick={create} disabled={!ready || submitting}>
            {submitting ? 'Starting' : 'Create on Fuji'}
          </Button>,
          `Free. ${options.relayer ? '2 to 4' : '1 to 2'} minutes. No signatures.`,
        ];
  return (
    <>
      <h2 className={s.title}>Create an L1</h2>
      <p className={s.lead}>Name it. We build it on Fuji and host it for 7 days.</p>
      <NameFields run={run} withSymbol />
      {open && (
        <div className={s.rows}>
          <Toggle
            label="Transaction allow list"
            on={options.txAllowList}
            onChange={(txAllowList) => setOptions({ txAllowList })}
          />
          <Toggle
            label="Deployer allow list"
            on={options.contractDeployerAllowList}
            onChange={(contractDeployerAllowList) => setOptions({ contractDeployerAllowList })}
          />
        </div>
      )}
      <div className={s.foot}>
        {error && (
          <Note tone="error">
            <p>{error}</p>
          </Note>
        )}
        <Act note={note}>{action}</Act>
        <div className={s.alt}>
          <TextAction onClick={() => setOpen(!open)}>{open ? 'Hide options' : 'Options'}</TextAction>
          <TextAction href={`${FLOW}/design`}>Configure it yourself</TextAction>
        </div>
      </div>
    </>
  );
}

/** The other four instruments, while the one-click options are open. */
export function LandingOptions({ bay, room, options: o, setOptions: set }: LandingProps & { bay: BayId }) {
  if (bay === 'nodes') return <Rest value="Hosted by us">1 node for 7 days</Rest>;
  if (bay === 'validators') {
    return (
      <>
        <Segments
          label="Who can validate"
          stack
          value={o.staking ? 'staking' : 'poa'}
          onChange={(v) => set({ staking: v === 'staking' })}
          options={[
            { value: 'poa', label: 'You choose' },
            { value: 'staking', label: 'ERC20 stakers' },
          ]}
        />
        <p className={s.hint}>
          {o.staking
            ? 'Adds an example token, a reward calculator and a staking manager.'
            : 'Proof of Authority. The owner adds and removes validators.'}
        </p>
        <div className={s.gap}>
          <Field
            label="Owner"
            mono
            value={o.owner}
            placeholder={room.owner || 'Your wallet'}
            onChange={(owner) => set({ owner: owner.trim() })}
            problem={o.owner && !isAddress(o.owner) ? 'Enter a valid address.' : null}
            hint={`Gets the first 1,000,000 ${room.run.symbol || 'tokens'}.`}
          />
        </div>
      </>
    );
  }
  if (bay === 'token') {
    return (
      <div className={s.rows}>
        <Toggle
          label="Native Minter"
          hint="Mint after launch."
          on={o.nativeMinter}
          onChange={(nativeMinter) => set({ nativeMinter })}
        />
        <Toggle
          label="Fee Manager"
          hint="Change fees later."
          on={o.feeManager}
          onChange={(feeManager) => set({ feeManager })}
        />
        <Toggle
          label="Reward Manager"
          hint="Collect fees."
          on={o.rewardManager}
          onChange={(rewardManager) => set({ rewardManager })}
        />
      </div>
    );
  }
  return (
    <div className={s.rows}>
      <Toggle
        label="ICM contract"
        hint="Apps message other chains."
        on={o.icm}
        onChange={(icm) => set({ icm, ...(!icm && { relayer: false }) })}
      />
      <Toggle
        label="Relayer and bridge"
        hint="Adds 1 to 2 minutes and 10 MockUSDC."
        on={o.relayer}
        onChange={(relayer) => set({ relayer, ...(relayer && { icm: true }) })}
      />
    </div>
  );
}
