import type { Fixed } from "../../fixed";
import { APPS } from "../../apps-list";
import { aaveAssets, aaveFlows, aaveLiquidations } from "./aave";
import { ethenaPayCashback, ethenaPayEarn } from "./ethena-pay";
import { pharaohPools, pharaohVolume } from "./pharaoh";
import { standardFixed } from "./standard";

/** an app's own cards, by name: add one here when an app earns more than its standard card */
const DETAILS: Record<string, () => Fixed[]> = {
  Aave: () => [aaveFlows(), aaveLiquidations(), aaveAssets()],
  Pharaoh: () => [pharaohVolume(), pharaohPools()],
  "Ethena Pay": () => [ethenaPayEarn(), ethenaPayCashback()],
};

/** the Apps group's fixed answers: each app's standard card, then its details */
export const APPS_FIXED: Fixed[] = APPS.flatMap((a) => [standardFixed(a), ...(DETAILS[a.name]?.() ?? [])]);
