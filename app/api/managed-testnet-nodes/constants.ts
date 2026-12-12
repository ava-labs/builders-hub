import { MANAGED_NODES_SERVICE_URL, managedNodesAdminUrl } from '@/lib/managed-nodes/admin';

// Legacy EC2 box. Still serving chains created before the cutover, so the
// studio keeps probing it as a fallback candidate: see
// server/services/studio/quick-l1.ts. Remove once those chains have expired.
export const MANAGED_NODES_PRODUCTION_URL = 'https://nodes-prod.43.207.73.245.sslip.io';

// Managed Testnet Nodes service endpoints
export const ManagedTestnetNodesServiceURLs = {
  // blockchainId/chainName are persisted on the slot's assignment so the
  // firn-explorer tenant directory (`/explorer/tenants`) can resolve
  // `<slug>.firn.gg` immediately, instead of waiting for a lazy back-fill on
  // the first /firn/* proxy hit. Without these, the wildcard host falls
  // through to the apex network switcher and the user sees the default
  // chains rather than their L1's explorer.
  // Admin URLs carry the WAF token (lib/managed-nodes/admin.ts). The admin
  // password goes in the x-admin-password header, not the URL.
  // Each subnet ID is encoded, so a stored value cannot leave its path segment.
  addNode: (subnetId: string, blockchainId: string, chainName: string | null) =>
    managedNodesAdminUrl(`/node_admin/subnets/add/${encodeURIComponent(subnetId)}`, {
      blockchainId,
      ...(chainName ? { chainName } : {}),
    }),

  deleteNode: (subnetId: string, nodeIndex: number) =>
    managedNodesAdminUrl(`/node_admin/subnets/delete/${encodeURIComponent(subnetId)}/${nodeIndex}`),

  upgradeJson: (subnetId: string, nodeIndex: number, blockchainId: string) =>
    managedNodesAdminUrl(`/node_admin/subnets/${encodeURIComponent(subnetId)}/${nodeIndex}/upgrade-json`, {
      blockchainId,
    }),

  restartNode: (subnetId: string, nodeIndex: number) =>
    managedNodesAdminUrl(`/node_admin/subnets/${encodeURIComponent(subnetId)}/${nodeIndex}/restart`),

  // Stored on the node row and shown to the user, so it never carries the WAF
  // token. The rule lets /ext/bc/ through without one.
  rpcEndpoint: (blockchainId: string) => `${MANAGED_NODES_SERVICE_URL}/ext/bc/${blockchainId}/rpc`,
};
