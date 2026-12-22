'use client';

import { useState } from 'react';
import { useCreateChainStore } from '@/components/toolbox/stores/createChainStore';
import InputSubnetId from '@/components/toolbox/components/InputSubnetId';
import { useWalletStore } from '@/components/toolbox/stores/walletStore';
import useConsoleNotifications from '@/hooks/useConsoleNotifications';
import {
  BaseConsoleToolProps,
  ConsoleToolMetadata,
  withConsoleToolMetadata,
} from '@/components/toolbox/components/WithConsoleToolMetadata';
import { WalletRequirementsConfigKey } from '@/components/toolbox/hooks/useWalletRequirements';
import { generateConsoleToolGitHubUrl } from '@/components/toolbox/utils/githubUrl';
import Link from 'next/link';
import { CoreWalletTransactionButton } from '@/components/toolbox/components/CoreWalletTransactionButton';
import { useSubmitPChainTx } from '@/components/toolbox/hooks/useSubmitPChainTx';
import { Success } from '@/components/toolbox/components/Success';
import { IssuedTxNote } from '@/components/toolbox/components/IssuedTxNote';
import { Alert } from '@/components/toolbox/components/Alert';
import { isPChainTxDropped, waitForPChainConfirmation } from '@/components/toolbox/utils/pchainConfirmation';
import { parsePChainError } from '@/components/toolbox/hooks/contracts/parsePChainError';
import { DATA_API_ERROR } from '@/components/toolbox/utils/vmcLookupText';

const metadata: ConsoleToolMetadata = {
  title: 'Create Subnet',
  description: (
    <>
      Every{' '}
      <Link href="/docs/avalanche-l1s" className="text-primary underline underline-offset-4">
        Layer 1
      </Link>{' '}
      blockchain is validated by exactly one{' '}
      <Link href="/docs/avalanche-l1s" className="text-primary underline underline-offset-4">
        Subnet
      </Link>
      . Issues a{' '}
      <Link
        href="/docs/rpcs/p-chain/txn-format#unsigned-create-subnet-tx"
        className="text-primary underline underline-offset-4"
      >
        CreateSubnetTx
      </Link>{' '}
      on the P-Chain.
    </>
  ),
  toolRequirements: [WalletRequirementsConfigKey.WalletConnected],
  githubUrl: generateConsoleToolGitHubUrl(import.meta.url),
};

function CreateSubnet(_props: BaseConsoleToolProps) {
  const store = useCreateChainStore();
  const subnetId = store((state) => state.subnetId);
  const setSubnetID = store((state) => state.setSubnetID);

  const { pChainAddress, isTestnet } = useWalletStore();
  const coreWalletClient = useWalletStore((s) => s.coreWalletClient);
  const { notify } = useConsoleNotifications();
  const { submitPChainTx } = useSubmitPChainTx();
  const [isCreatingSubnet, setIsCreatingSubnet] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const [issuedTxId, setIssuedTxId] = useState('');
  // The subnet that this page created, the last typed ID that the Subnet ID field found on this network, and the last
  // typed ID that the field could not check because the Data API read failed
  const [createdId, setCreatedId] = useState('');
  const [foundId, setFoundId] = useState('');
  const [lookupFailedId, setLookupFailedId] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  async function handleCreateSubnet() {
    if (!coreWalletClient) return;

    setIssuedTxId('');
    setCreateError(null);
    setIsCreatingSubnet(true);

    let txID: string | null = null;
    try {
      txID = await submitPChainTx(async (client) => {
        const createSubnetTx = client.createSubnet({
          subnetOwners: [pChainAddress],
        });

        notify('createSubnet', createSubnetTx);

        return createSubnetTx;
      });

      // Don't hand the Subnet ID downstream until the P-Chain accepts the tx:
      // CreateChainTx and every Glacier lookup need a Committed subnet.
      setIsConfirming(true);
      await waitForPChainConfirmation(txID, isTestnet);

      setSubnetID(txID);
      setCreatedId(txID);
    } catch (err) {
      // Keep an issued-but-unconfirmed txID visible so the user can track it and
      // paste it below once it commits. It stays out of the store on purpose:
      // downstream steps must not run against a subnet the P-Chain hasn't accepted.
      // A dropped tx cannot commit, so its ID is not kept.
      if (txID && !isPChainTxDropped(err)) setIssuedTxId(txID);
      setCreateError(parsePChainError(err));
    } finally {
      setIsConfirming(false);
      setIsCreatingSubnet(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Create Subnet: primary action */}
      <CoreWalletTransactionButton
        onClick={handleCreateSubnet}
        loading={isCreatingSubnet || isConfirming}
        loadingText={isConfirming ? 'Confirming...' : 'Creating...'}
        // A CreateSubnetTx is already out there: a second click would issue another one
        disabled={!!issuedTxId || !!createdId}
        variant="primary"
        className="w-full"
        cliCommand={`platform-cli subnet create --network ${isTestnet ? 'fuji' : 'mainnet'}`}
      >
        Create Subnet
      </CoreWalletTransactionButton>

      {/* Confirmed: this page created the subnet, or the typed ID passed the field's check. Not any typed value. */}
      {subnetId && (subnetId === createdId || subnetId === foundId) && (
        <Success label="Subnet ID (CreateSubnetTx)" value={subnetId} isTestnet={Boolean(isTestnet)} confirmed={true} />
      )}

      {issuedTxId && (
        <Success
          label="Subnet ID (CreateSubnetTx, not confirmed)"
          value={issuedTxId}
          isTestnet={isTestnet}
          confirmed={false}
        />
      )}

      {createError && (
        <Alert variant="error">
          {createError}
          {issuedTxId && <IssuedTxNote txId={issuedTxId} isTestnet={Boolean(isTestnet)} className="mt-2" />}
        </Alert>
      )}

      {/* "or" divider */}
      <div className="flex items-center gap-4">
        <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
        <span className="text-[13px] font-medium text-zinc-400 dark:text-zinc-500">or</span>
        <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
      </div>

      {/* Paste Subnet ID: fallback for CLI users */}
      <div className="space-y-2">
        <label htmlFor="create-subnet-id" className="block text-[14px] font-medium text-zinc-900 dark:text-zinc-50">
          Already have a Subnet ID?
        </label>
        <p className="text-[13px] text-zinc-500 dark:text-zinc-400">
          If you created a subnet via the platform-cli or already own one, paste the Subnet ID below.
        </p>
        <InputSubnetId
          id="create-subnet-id"
          label=""
          value={subnetId}
          onChange={setSubnetID}
          validationDelayMs={3000}
          hideSuggestions={true}
          placeholder="Paste Subnet ID"
          // The field shows no text for a Data API failure, so this page shows it
          error={subnetId && subnetId === lookupFailedId ? DATA_API_ERROR : null}
          onLookup={(id, status) => {
            setFoundId(status === 'found' ? id : '');
            setLookupFailedId(status === 'failed' ? id : '');
          }}
        />
      </div>
    </div>
  );
}

export { CreateSubnet };
export default withConsoleToolMetadata(CreateSubnet, metadata);
