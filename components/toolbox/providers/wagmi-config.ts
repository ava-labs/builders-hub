import { createConfig, http } from 'wagmi';
import { avalanche, avalancheFuji } from 'wagmi/chains';
import { injected } from 'wagmi/connectors';
import { CONSOLE_WALLET_CONNECTOR_ID, getConsoleCoreProvider } from '@/lib/console-wallets/core-provider';
import { isPhone } from '@/lib/console/phone';

// The in-app browser of a wallet app injects its wallet as an extension does. The Console supports computers only.
const phone = isPhone();

export const wagmiConfig = createConfig({
  chains: [avalanche, avalancheFuji],
  multiInjectedProviderDiscovery: !phone,
  connectors: phone
    ? []
    : [
        injected(),
        // A Console wallet chosen in the top bar: a key kept in this browser that signs without prompts.
        injected({
          target: () => ({
            id: CONSOLE_WALLET_CONNECTOR_ID,
            name: 'Console wallet',
            provider: getConsoleCoreProvider() as never,
          }),
        }),
      ],
  transports: {
    [avalanche.id]: http(),
    [avalancheFuji.id]: http(),
  },
  ssr: false,
});
