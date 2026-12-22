const routes: Record<string, string[]> = {
  // Console root
  "/console": ["Console"],

  // Create L1: the screens name their own stage
  "/console/create-l1/*": ["Console", "Create L1"],

  // Studio
  "/console/studio": ["Console", "Studio"],

  // Primary Network
  "/console/primary-network/node-setup": ["Console", "Primary Network", "Node Setup"],
  "/console/primary-network/faucet": ["Console", "Primary Network", "Testnet Faucet"],
  "/console/primary-network/c-p-bridge": ["Console", "Primary Network", "C/P-Chain Bridge"],
  "/console/primary-network/unit-converter": ["Console", "Primary Network", "AVAX Unit Converter"],
  "/console/primary-network/validator-alerts": ["Console", "Primary Network", "Validator Alerts"],

  // Layer 1
  "/console/layer-1/create": ["Console", "Layer 1", "Create New L1"],
  "/console/layer-1/upgrade": ["Console", "Layer 1", "Upgrade JSON"],
  "/console/layer-1/l1-node-setup": ["Console", "Layer 1", "L1 Node Setup"],
  "/console/layer-1/explorer-setup": ["Console", "Layer 1", "Explorer Setup"],
  "/console/layer-1/advance-pchain-view": ["Console", "Layer 1", "Advance P-Chain View"],

  // L1 Tokenomics
  "/console/l1-tokenomics/fee-manager": ["Console", "L1 Tokenomics", "Transaction Fee Parameters"],
  "/console/l1-tokenomics/reward-manager": ["Console", "L1 Tokenomics", "Fee Distributions"],
  "/console/l1-tokenomics/native-minter": ["Console", "L1 Tokenomics", "Mint Native Coins"],

  // Permissioned L1s
  "/console/l1-access-restrictions/deployer-allowlist": ["Console", "Permissioned L1s", "Deployer Allowlist"],
  "/console/add-validator": ["Console", "Validators", "Add Validator"],
  "/console/remove-validator": ["Console", "Validators", "Remove Validator"],
  "/console/permissioned-l1s/change-validator-weight": ["Console", "Permissioned L1s", "Change Validator Weight"],
  "/console/l1-access-restrictions/transactor-allowlist": ["Console", "Permissioned L1s", "Transactor Allowlist"],
  "/console/permissioned-l1s/validator-manager-setup": ["Console", "Permissioned L1s", "Validator Manager Setup"],

  // ICM (Interchain Messaging)
  "/console/icm": ["Console", "Interchain Messaging", "ICM Setup"],
  "/console/icm/messenger": ["Console", "Interchain Messaging", "ICM Setup"],
  "/console/icm/registry": ["Console", "Interchain Messaging", "ICM Setup"],
  "/console/icm/relayer": ["Console", "Interchain Messaging", "ICM Setup"],
  "/console/icm/demo": ["Console", "Interchain Messaging", "ICM Setup"],
  "/console/icm/live": ["Console", "Interchain Messaging", "ICM Setup"],

  // ICTT (Interchain Token Transfer)
  "/console/ictt/setup": ["Console", "Interchain Messaging", "ICTT (Token Transfer) Setup"],
  "/console/ictt/token-transfer": ["Console", "Interchain Messaging", "Token Transfer Test"],

  // Utilities
  "/console/utilities/format-converter": ["Console", "Utilities", "Format Converter"],
  "/console/utilities/vmcMigrateFromV1": ["Console", "Utilities", "Migrate VMC From V1 to V2"],
  "/console/utilities/data-api-keys": ["Console", "Utilities", "Data API Keys"],
};

// A Studio project page has the project id as its last segment; without this entry the trail title-cases the id.
const STUDIO_PROJECT = /^\/console\/studio\/[^/]+$/;
const STUDIO_PROJECT_CRUMBS = ["Console", "Studio", "Project"];

/** The page trails, by pathname. Each Studio project page (/console/studio/<id>) reads "Project". */
export const pathToBreadcrumb: Record<string, string[]> = new Proxy(routes, {
  get: (target, key) =>
    typeof key === "string" && !Object.hasOwn(target, key) && STUDIO_PROJECT.test(key)
      ? STUDIO_PROJECT_CRUMBS
      : Reflect.get(target, key),
});
