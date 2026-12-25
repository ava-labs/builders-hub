import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useWalletStore } from '../stores/walletStore';
import { useViemChainStore } from '../stores/toolboxStore';
import { useL1List, type L1ListItem } from '../stores/l1ListStore';
import { getActiveRulesAt } from '../coreViem';
import { makePublicClientForChain } from '../hooks/usePublicClientForChain';
import { useWalletSwitch } from '../hooks/useWalletSwitch';
import { Button } from './Button';

type PrecompileConfigKey =
  | 'warpConfig'
  | 'contractDeployerAllowListConfig'
  | 'txAllowListConfig'
  | 'feeManagerConfig'
  | 'rewardManagerConfig'
  | 'contractNativeMinterConfig';

const PRECOMPILE_DOCS: Record<PrecompileConfigKey, string> = {
  warpConfig: '/docs/avalanche-l1s/icm/icm-overview',
  contractDeployerAllowListConfig: '/docs/avalanche-l1s/security/deployer-allowlist',
  txAllowListConfig: '/docs/avalanche-l1s/security/transaction-allowlist',
  feeManagerConfig: '/docs/avalanche-l1s/customize/fee-config',
  rewardManagerConfig: '/docs/avalanche-l1s/customize/reward-manager',
  contractNativeMinterConfig: '/docs/avalanche-l1s/customize/native-minter',
};

type Reading = 'on' | 'off' | 'silent';
const PATIENCE_MS = 8000;

/** Asks the RPC of a chain if a precompile is on. The wallet's own provider does not answer eth_getActiveRulesAt. */
async function readPrecompile(rpcUrl: string, configKey: PrecompileConfigKey): Promise<Reading> {
  const client = makePublicClientForChain(rpcUrl);
  if (!client) return 'silent';
  const late = new Promise<'silent'>((resolve) => setTimeout(() => resolve('silent'), PATIENCE_MS));
  const read = getActiveRulesAt(client)
    // A timestamp of 0 is a precompile that is on from the genesis
    .then((rules): Reading => (rules.precompiles?.[configKey]?.timestamp !== undefined ? 'on' : 'off'))
    .catch((): Reading => 'silent');
  return Promise.race([read, late]);
}

const LINK =
  'underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900 hover:decoration-zinc-900 dark:decoration-zinc-700 dark:hover:text-zinc-50 dark:hover:decoration-zinc-100';

/** The chains of the console's list, those with the precompile first, each with a button that switches the wallet. */
function OtherChains({ configKey, current }: { configKey: PrecompileConfigKey; current: number }) {
  const list = useL1List() as L1ListItem[];
  const { safelySwitchOrAdd } = useWalletSwitch();
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [switching, setSwitching] = useState<string | null>(null);
  const chains = list.filter((l1) => l1.evmChainId !== current && l1.rpcUrl);
  const key = chains.map((l1) => l1.id + l1.rpcUrl).join();
  useEffect(() => {
    let stale = false;
    setReadings({});
    for (const l1 of chains) {
      void readPrecompile(l1.rpcUrl, configKey).then((r) => !stale && setReadings((all) => ({ ...all, [l1.id]: r })));
    }
    return () => {
      stale = true;
    };
    // The key holds what the reads depend on. The list itself is a new array in each render.
  }, [key, configKey]);

  if (!chains.length) return null;
  const rank = (l1: L1ListItem) => ({ on: 0, silent: 2, off: 3 })[readings[l1.id]] ?? 1;
  const change = async (l1: L1ListItem) => {
    setSwitching(l1.id);
    await safelySwitchOrAdd(l1);
    setSwitching(null);
  };
  return (
    <ul className="divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
      {[...chains]
        .sort((a, b) => rank(a) - rank(b))
        .map((l1) => {
          const reading = readings[l1.id];
          return (
            <li key={l1.id} className="flex min-h-14 items-center gap-4 py-2">
              <span
                aria-hidden
                className={`h-2 w-2 shrink-0 rounded-full ${reading === 'on' ? 'bg-[#35c56d]' : 'border border-zinc-400'}`}
              />
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium text-zinc-900 dark:text-zinc-50">
                {l1.name}
              </span>
              {reading === 'on' ? (
                <Button size="sm" variant="outline" onClick={() => change(l1)} loading={switching === l1.id}>
                  Switch
                </Button>
              ) : (
                <span className="text-[13px] text-zinc-500 dark:text-zinc-400">
                  {reading === 'off' ? 'Off' : reading === 'silent' ? 'No answer' : 'Checking'}
                </span>
              )}
            </li>
          );
        })}
    </ul>
  );
}

interface CheckPrecompileProps {
  children: React.ReactNode;
  configKey: PrecompileConfigKey;
  precompileName: string;
  errorMessage?: string;
  docsLink?: string;
}

/** Shows a tool only on a chain that has its precompile. On other chains, it lists the chains that do. */
export const CheckPrecompile = ({
  children,
  configKey,
  precompileName,
  errorMessage,
  docsLink = PRECOMPILE_DOCS[configKey],
}: CheckPrecompileProps) => {
  const walletChainId = useWalletStore((s) => s.walletChainId);
  const viemChain = useViemChainStore();
  const rpcUrl = viemChain?.rpcUrls?.default?.http?.[0];
  const [reading, setReading] = useState<Reading | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setReading(null);
    if (!rpcUrl) return;
    let stale = false;
    void readPrecompile(rpcUrl, configKey).then((r) => !stale && setReading(r));
    return () => {
      stale = true;
    };
  }, [rpcUrl, configKey, walletChainId, attempt]);

  if (reading === 'on') return <>{children}</>;

  const chainName = viemChain?.name || 'this chain';
  if (!reading) {
    return (
      <p role="status" className="flex items-center gap-2.5 py-8 text-[14px] text-zinc-500 dark:text-zinc-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        Looking for the {precompileName} on {chainName}
      </p>
    );
  }
  return (
    <section className="flex max-w-2xl flex-col gap-5">
      <div>
        <h2 className="text-[21px] leading-tight text-zinc-900 dark:text-zinc-50">
          {reading === 'off' ? `The ${precompileName} is off on ${chainName}` : `${chainName} did not answer`}
        </h2>
        <p className="mt-1.5 text-[14px] text-zinc-500 dark:text-zinc-400">
          {reading === 'silent'
            ? 'Check that its RPC URL works, or switch to a different chain.'
            : (errorMessage ?? 'Switch your wallet to an L1 that has it.')}
        </p>
      </div>
      {reading === 'silent' && (
        <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      )}
      <OtherChains configKey={configKey} current={walletChainId} />
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13.5px] text-zinc-500 dark:text-zinc-400">
        <Link href="/console/create-l1" className={LINK}>
          Create an L1 with it
        </Link>
        <Link href="/console/layer-1/upgrade" className={LINK}>
          Turn it on with a network upgrade
        </Link>
        <Link href={docsLink} target="_blank" className={LINK}>
          Docs
        </Link>
      </p>
    </section>
  );
};
