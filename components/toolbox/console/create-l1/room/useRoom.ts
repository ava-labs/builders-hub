'use client';

import { useAccount } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { useCreateL1Run } from '@/components/toolbox/stores/createL1RunStore';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';
import { useConnectedWalletName } from '@/components/toolbox/components/ConnectedWalletIcon';

export const FLOW = '/console/create-l1';

/** The run of the current network, and the wallet as the screens need it. */
export function useRoom() {
  const run = useCreateL1Run();
  const owner = useWalletStore((w) => w.walletEVMAddress);
  const pChain = useWalletStore((w) => w.pChainAddress);
  const testnet = useWalletStore((w) => w.isTestnet);
  const pBalance = useWalletStore((w) => w.balances.pChain);
  const canSignP = useWalletStore((w) => Boolean(w.coreWalletClient));
  const walletName = useConnectedWalletName();
  const { openConnectModal } = useConnectModal();
  const { status } = useAccount();
  const connected = Boolean(owner);
  return {
    run,
    owner,
    pChain,
    pBalance,
    canSignP,
    connected,
    /** False while the last wallet reconnects. Until then the network, and so the run, can still change. */
    settled: connected || status === 'disconnected',
    // The wallet store says mainnet until a wallet connects. A visitor without one starts on Fuji.
    isTestnet: connected ? Boolean(testnet) : true,
    walletName: walletName || 'your wallet',
    connect: () => openConnectModal?.(),
  };
}
export type RoomState = ReturnType<typeof useRoom>;
