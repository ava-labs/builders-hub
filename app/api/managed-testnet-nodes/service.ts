import { prisma } from '@/prisma/prisma';
import { managedNodesAdmin, managedNodesFetch, managedServiceError } from '@/lib/managed-nodes/admin';
import { ManagedTestnetNodesServiceURLs } from './constants';
import { SubnetStatusResponse, NodeInfo, SubnetStatusResponseSchema } from './types';
import { toDateFromEpoch, NODE_TTL_MS } from './utils';

// The service checks that a new subnet exists before it assigns a node, and that check can take about 30 s. Wait
// as long as quick-l1 does for the same call.
const ADD_NODE_TIMEOUT_MS = 45_000;

export async function builderHubAddNode(
  subnetId: string,
  blockchainId: string,
  chainName: string | null,
): Promise<SubnetStatusResponse> {
  const json = await managedNodesAdmin(
    ManagedTestnetNodesServiceURLs.addNode(subnetId, blockchainId, chainName),
    {
      method: 'POST',
      body: {}, // the service needs a body on a POST
      timeoutMs: ADD_NODE_TIMEOUT_MS,
    },
    // The service answers an L1 that has its maximum of nodes with HTTP 500 and a text that says so.
    { showServerErrorText: true },
  );

  const parsed = SubnetStatusResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error('Invalid response shape from Managed Testnet Node Service');
  }
  const data = parsed.data;
  if (data.error) {
    throw new Error(data.error || 'Managed Testnet Node Service registration failed');
  }
  return data;
}

export function selectNewestNode(nodes: NodeInfo[]): NodeInfo {
  return nodes.reduce((latest, current) => current.dateCreated > latest.dateCreated ? current : latest);
}

export async function builderHubDeleteNode(
  subnetId: string,
  nodeIndex: number,
): Promise<{ deletedExternally: boolean }> {
  const reply = await managedNodesFetch(ManagedTestnetNodesServiceURLs.deleteNode(subnetId, nodeIndex), {
    method: 'DELETE',
  });
  // 404: the service already freed the slot (deleted or expired)
  if (reply.ok || reply.status === 404) {
    return { deletedExternally: reply.status !== 404 };
  }
  throw managedServiceError(reply);
}

export async function builderHubGetUpgradeJson(params: {
  subnetId: string;
  nodeIndex: number;
  blockchainId: string;
}): Promise<{ exists: boolean; upgradeJson: unknown | null }> {
  return managedNodesAdmin<{ exists: boolean; upgradeJson: unknown | null }>(
    ManagedTestnetNodesServiceURLs.upgradeJson(params.subnetId, params.nodeIndex, params.blockchainId),
    { method: 'GET' },
    { passThrough: [404] },
  );
}

export async function builderHubWriteUpgradeJson(params: {
  subnetId: string;
  nodeIndex: number;
  blockchainId: string;
  upgradeJson: unknown;
}): Promise<{ success: boolean; path?: string }> {
  return managedNodesAdmin<{ success: boolean; path?: string }>(
    ManagedTestnetNodesServiceURLs.upgradeJson(params.subnetId, params.nodeIndex, params.blockchainId),
    { method: 'PUT', body: { upgradeJson: params.upgradeJson } },
    { passThrough: [404] },
  );
}

export async function builderHubRestartManagedNode(params: {
  subnetId: string;
  nodeIndex: number;
}): Promise<{ success: boolean; message?: string }> {
  return managedNodesAdmin<{ success: boolean; message?: string }>(
    ManagedTestnetNodesServiceURLs.restartNode(params.subnetId, params.nodeIndex),
    { method: 'POST', body: {} },
    { passThrough: [404] },
  );
}

export async function createDbNode(params: {
  userId: string;
  subnetId: string;
  blockchainId: string;
  newestNode: NodeInfo;
  chainName: string | null;
}) {
  const { userId, subnetId, blockchainId, newestNode, chainName } = params;

  const existingNode = await prisma.nodeRegistration.findFirst({
    // Only treat nodes as "existing" if they're still within the 3-day TTL window.
    // We intentionally do NOT mutate rows to mark them expired; expiry is time-based via `expires_at`.
    where: { user_id: userId, subnet_id: subnetId, node_index: newestNode.nodeIndex, expires_at: { gt: new Date() } }
  });
  // If an inactive record exists for this index, revive/update it instead of conflicting
  if (existingNode && existingNode.status !== 'active') {
    const enforcedExpiry = new Date(Date.now() + NODE_TTL_MS);
    await prisma.nodeRegistration.updateMany({
      where: { user_id: userId, subnet_id: subnetId, node_index: newestNode.nodeIndex },
      data: {
        blockchain_id: blockchainId,
        node_id: newestNode.nodeInfo.result.nodeID,
        public_key: newestNode.nodeInfo.result.nodePOP.publicKey,
        proof_of_possession: newestNode.nodeInfo.result.nodePOP.proofOfPossession,
        rpc_url: ManagedTestnetNodesServiceURLs.rpcEndpoint(blockchainId),
        chain_name: chainName,
        expires_at: enforcedExpiry,
        created_at: toDateFromEpoch(newestNode.dateCreated),
        status: 'active'
      }
    });
    const revived = await prisma.nodeRegistration.findFirst({
      where: { user_id: userId, subnet_id: subnetId, node_index: newestNode.nodeIndex, status: 'active' }
    });
    return revived;
  }
  if (existingNode) return null;

  const enforcedExpiry = new Date(Date.now() + NODE_TTL_MS);

  const createdNode = await prisma.nodeRegistration.create({
    data: {
      user_id: userId,
      subnet_id: subnetId,
      blockchain_id: blockchainId,
      node_id: newestNode.nodeInfo.result.nodeID,
      node_index: newestNode.nodeIndex,
      public_key: newestNode.nodeInfo.result.nodePOP.publicKey,
      proof_of_possession: newestNode.nodeInfo.result.nodePOP.proofOfPossession,
      rpc_url: ManagedTestnetNodesServiceURLs.rpcEndpoint(blockchainId),
      chain_name: chainName,
      expires_at: enforcedExpiry,
      created_at: toDateFromEpoch(newestNode.dateCreated),
      status: 'active'
    }
  });

  return createdNode;
}

export async function getUserNodes(userId: string) {
  // Fetch only active nodes that are still within the TTL window.
  // We intentionally do NOT mutate rows to mark them expired; expiry is time-based via `expires_at`.
  const nodes = await prisma.nodeRegistration.findMany({
    where: { user_id: userId, status: 'active', expires_at: { gt: new Date() } },
    orderBy: { created_at: 'desc' }
  });
  return nodes;
}
