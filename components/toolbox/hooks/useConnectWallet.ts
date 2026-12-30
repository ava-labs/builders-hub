'use client';

import { useCallback } from 'react';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { toast } from 'sonner';
import { USE_A_COMPUTER, isPhone } from '@/lib/console/phone';

/** What every "Connect wallet" button of the Console does: the wallet list, or on a phone the reason there is none. */
export function useConnectWallet(): () => void {
  const { openConnectModal } = useConnectModal();
  return useCallback(() => {
    if (isPhone()) toast.info(USE_A_COMPUTER);
    else openConnectModal?.();
  }, [openConnectModal]);
}
