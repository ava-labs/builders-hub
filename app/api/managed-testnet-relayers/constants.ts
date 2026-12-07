import { managedNodesAdminUrl } from '@/lib/managed-nodes/admin';

// Same service as the managed testnet nodes. Admin URLs carry the WAF token
// (lib/managed-nodes/admin.ts). The admin password goes in the
// x-admin-password header, not the URL.
export const RelayerServiceURLs = {
  list: () => managedNodesAdminUrl('/node_admin/relayers'),
  create: () => managedNodesAdminUrl('/node_admin/relayers'),
  // the caller encodes the relayer ID
  delete: (relayerId: string) => managedNodesAdminUrl(`/node_admin/relayers/${relayerId}`),
  restart: (relayerId: string) => managedNodesAdminUrl(`/node_admin/relayers/${relayerId}/restart`),
};

export const RELAYER_TTL_MS = 3 * 24 * 60 * 60 * 1000; // 3 days
