import { NextRequest, NextResponse } from 'next/server';
import { getUserId, jsonOk, jsonError, listServiceRelayers } from '../../utils';
import { RelayerServiceURLs } from '../../constants';
import {
  ManagedServiceError,
  managedNodesFetch,
  managedServiceError,
  managedServiceErrorResponse,
} from '@/lib/managed-nodes/admin';

/**
 * POST /api/managed-testnet-relayers/[relayerId]/restart
 * Restarts a relayer. Note: The external service also has rate limiting.
 */
async function handleRestartRelayer(relayerId: string, request: NextRequest): Promise<NextResponse> {
  const auth = await getUserId();
  if (auth.error) return auth.error;
  if (!auth.userId) return jsonError(401, 'Authentication required');

  try {
    // First verify the relayer belongs to the user by fetching the list
    const allRelayers = await listServiceRelayers();

    // Find the relayer and verify it belongs to the user
    const relayer = allRelayers.find((r: any) => {
      const rId = r.relayerId || r.address || r.id || r.relayer_id || '';
      return rId === relayerId || rId.toLowerCase() === relayerId.toLowerCase();
    });

    if (!relayer) {
      return jsonError(404, 'Relayer not found');
    }

    // Verify ownership by checking the label matches userId
    const relayerLabel = relayer.label || '';
    if (relayerLabel.toLowerCase() !== auth.userId.toLowerCase()) {
      return jsonError(403, 'Forbidden: You do not have permission to restart this relayer');
    }

    // URL encode the relayerId to handle special characters
    const encodedRelayerId = encodeURIComponent(relayerId);
    const restartUrl = RelayerServiceURLs.restart(encodedRelayerId);
    
    console.log(`[Relayers] Restarting relayer ${encodedRelayerId}`);
    
    const reply = await managedNodesFetch(restartUrl, { method: 'POST', body: {} });

    console.log(`[Relayers] Restart response status: ${reply.status}`);

    if (reply.ok) {
      // A 2xx body that is not JSON still means the relayer restarted
      return jsonOk({
        success: true,
        message: 'Relayer restarted successfully.',
        data: reply.json ? reply.data : {}
      });
    }

    // The service's rate limit (429) and its Bad Request (400) pass through
    throw managedServiceError(reply, { passThrough: [400, 429] });

  } catch (hubError) {
    if (hubError instanceof ManagedServiceError) return managedServiceErrorResponse(hubError);
    console.error('[Relayers] Restart request failed');
    return jsonError(500, 'Failed to restart relayer.');
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ relayerId: string }> }
): Promise<NextResponse> {
  const { relayerId } = await context.params;
  return handleRestartRelayer(relayerId, request);
}

