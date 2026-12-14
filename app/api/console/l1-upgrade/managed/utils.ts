import { NextResponse } from 'next/server';
import { prisma } from '@/prisma/prisma';
import { ManagedServiceError, managedServiceErrorResponse, type ManagedServiceCode } from '@/lib/managed-nodes/admin';

export async function getActiveManagedUpgradeNodes(params: {
  userId: string;
  subnetId: string;
  blockchainId: string;
}) {
  return prisma.nodeRegistration.findMany({
    where: {
      user_id: params.userId,
      subnet_id: params.subnetId,
      blockchain_id: params.blockchainId,
      status: 'active',
      expires_at: { gt: new Date() },
      node_index: { not: null },
    },
    orderBy: { created_at: 'desc' },
  });
}

/**
 * The answer when the managed node service failed for one node or more: 503 with JSON, never 502, which Cloudflare
 * replaces with its own page. The server logs every error. The message names the error of the first failed node only
 * when that error has a `code`: the message of a ManagedServiceError is safe to show, and the text of another error
 * is not.
 */
export function managedNodesFailure(
  summary: string,
  failed: { nodeIndex: number | null; error?: string; code?: ManagedServiceCode }[],
): NextResponse {
  console.error(summary, failed);
  const first = failed[0];
  const message =
    first?.error && first.code ? `${summary}. Node ${first.nodeIndex ?? '?'}: ${first.error}` : `${summary}.`;
  return managedServiceErrorResponse(new ManagedServiceError(503, message, first?.code ?? 'service_error'));
}
