'use client';

import { type ReactNode, useId } from 'react';
import { cn } from '../lib/utils';
import { Button } from './Button';
import { useWalletStore } from '../stores/walletStore';
import { Terminal } from 'lucide-react';
import { CliAlternative } from '@/components/console/cli-alternative';
import { ConnectedWalletIcon, useConnectedWalletName } from './ConnectedWalletIcon';

interface DownloadFileConfig {
  data: string;
  filename: string;
  label?: string;
}

interface CoreWalletTransactionButtonProps {
  children: ReactNode;
  onClick?: () => void;
  loading?: boolean;
  loadingText?: string;
  disabled?: boolean;
  cliCommand?: string;
  downloadFile?: DownloadFileConfig;
  /** Kept for callers; the console's signing action has one look. */
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'outline-danger' | 'light-danger';
  className?: string;
}

/**
 * A P-Chain transaction button that adapts based on wallet type:
 * - Core or a Console wallet: a button that signs in the browser, with the signing wallet named beside it
 * - Any other EVM wallet: the platform-cli command becomes the way to run it
 */
export function CoreWalletTransactionButton({
  children,
  onClick,
  loading,
  loadingText,
  disabled,
  cliCommand,
  downloadFile,
  className,
}: CoreWalletTransactionButtonProps) {
  const coreWalletClient = useWalletStore((s) => s.coreWalletClient);
  const walletName = useConnectedWalletName();
  const descriptionId = useId();

  if (coreWalletClient) {
    return (
      <div className={cn('flex flex-col gap-4', className)}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            onClick={onClick}
            disabled={disabled}
            loading={loading}
            loadingText={loadingText}
            aria-describedby={descriptionId}
          >
            {children}
          </Button>
          {/* A description, not part of the name: the button's name is the plain action ('Convert to L1'). */}
          <span
            id={descriptionId}
            className="inline-flex items-center gap-1.5 text-[13px] text-zinc-500 dark:text-zinc-400"
          >
            <ConnectedWalletIcon className="h-3.5 w-3.5" />
            {loading ? 'Waiting on the P-Chain' : `Signs with ${walletName}`}
          </span>
        </div>
        {cliCommand && <CliAlternative command={cliCommand} download={downloadFile} />}
      </div>
    );
  }

  // Wallets that can't sign P-Chain transactions: the command is how this step runs.
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {cliCommand ? (
        <>
          <p className="flex items-start gap-2 text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-300">
            <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
            Your wallet can&apos;t sign P-Chain transactions here. Run this with platform-cli, or connect Core or a
            Console wallet from the top bar.
          </p>
          <CliAlternative command={cliCommand} download={downloadFile} />
        </>
      ) : (
        <Button disabled>{children}</Button>
      )}
    </div>
  );
}
