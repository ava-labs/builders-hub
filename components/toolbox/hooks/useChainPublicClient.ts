import { useMemo } from 'react';
import { createPublicClient, http, type Chain, type PublicClient, type Hex, type TransactionReceipt } from 'viem';
import { useViemChainStore } from '../stores/toolboxStore';

/**
 * Returns a public client bound to the currently-selected L1 chain.
 *
 * The global `publicClient` in walletStore is initialised once and may be
 * hard-coded to Fuji for non-Core wallets.  This hook creates a client
 * from the viemChain (derived from l1ListStore + walletChainId), so reads
 * and receipt-polling always target the correct RPC.
 *
 * `waitForTransactionReceipt` is overridden to handle Avalanche's public
 * C-Chain RPC rejecting `eth_getBlockByNumber(blockN, true)` for blocks
 * that haven't finalized yet ("cannot query unfinalized data") — viem
 * internally fetches the receipt's block to detect reorgs, which the RPC
 * doesn't allow. When that error surfaces, fall back to direct
 * `eth_getTransactionReceipt` polling, which the RPC accepts.
 */
export function useChainPublicClient(): PublicClient | null {
  const viemChain = useViemChainStore();

  return useMemo(() => (viemChain ? chainPublicClient(viemChain) : null), [viemChain]);
}

/** The same client without the hook, for code that runs outside a render. */
export function chainPublicClient(viemChain: Chain): PublicClient {
  // We deliberately do NOT enable `batch.multicall` here. viem aggregates
  // batched reads via Multicall3; when Multicall3 isn't deployed on-chain
  // (the norm for freshly-created L1s) it falls back to a *deployless*
  // contract-creation `eth_call`. L1s that enable the Subnet-EVM Contract
  // Deployer Allowlist precompile reject that call for ANY sender
  // ("tx.origin … is not authorized to deploy a contract"), which silently
  // broke every read on permissioned L1s — e.g. ProxySetup's
  // `getProxyImplementation`. Plain individual `eth_call`s have no such
  // restriction, so single reads go through unbatched. Call sites that
  // genuinely need batching opt into `multicall({ deployless: true })`
  // explicitly, with a sequential fallback (see useBatchRead).
  const base = createPublicClient({
    chain: viemChain,
    transport: http(viemChain.rpcUrls.default.http[0]),
  });

  const originalWait = base.waitForTransactionReceipt.bind(base);
  base.waitForTransactionReceipt = (async (args: Parameters<typeof originalWait>[0]) => {
    try {
      return await originalWait(args);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cannot query unfinalized data|Missing or invalid parameters/i.test(msg)) {
        throw err;
      }
      return await pollReceiptDirect(base, args.hash, {
        timeoutMs: args.timeout ?? 180_000,
        intervalMs: args.pollingInterval ?? 2_000,
      });
    }
  }) as typeof base.waitForTransactionReceipt;

  return base;
}

/**
 * Poll eth_getTransactionReceipt alone. getTransactionReceipt formats the
 * RPC's JSON, so `status` is 'success' or 'reverted' and the quantities are
 * bigints; the raw JSON carries "0x1" and hex strings, which every
 * `status === 'success'` check reads as a failure. It throws until the
 * transaction is mined.
 */
export async function pollReceiptDirect(
  client: PublicClient,
  hash: Hex,
  { timeoutMs, intervalMs }: { timeoutMs: number; intervalMs: number },
): Promise<TransactionReceipt> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      return await client.getTransactionReceipt({ hash });
    } catch {
      // not mined yet, or a transient RPC error: poll again
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for receipt of ${hash} after ${timeoutMs}ms`);
}
