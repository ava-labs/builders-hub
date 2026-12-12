import { NextRequest, NextResponse } from 'next/server';
import { getUserId, jsonOk, jsonError, listServiceRelayers } from '../utils';
import { RelayerServiceURLs } from '../constants';
import {
  ManagedServiceError,
  managedNodesFetch,
  managedServiceError,
  managedServiceErrorResponse,
} from '@/lib/managed-nodes/admin';

/**
 * DELETE /api/managed-testnet-relayers/[relayerId]
 * Deletes a relayer from the Builder Hub API.
 */
async function handleDeleteRelayer(relayerId: string, request: NextRequest): Promise<NextResponse> {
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
      return jsonError(403, 'Forbidden: You do not have permission to delete this relayer');
    }

    // URL encode the relayerId to handle special characters
    const encodedRelayerId = encodeURIComponent(relayerId);
    const deleteUrl = RelayerServiceURLs.delete(encodedRelayerId);
    
    console.log(`[Relayers] Deleting relayer ${encodedRelayerId}`);
    
    const reply = await managedNodesFetch(deleteUrl, { method: 'DELETE' });

    console.log(`[Relayers] Delete response status: ${reply.status}`);

    if (reply.ok || reply.status === 404) {
      return jsonOk({
        success: true,
        message: reply.status === 404
          ? 'Relayer was already deleted or expired in Builder Hub.'
          : 'Relayer deleted successfully.'
      });
    }

    throw managedServiceError(reply);

  } catch (hubError) {
    if (hubError instanceof ManagedServiceError) return managedServiceErrorResponse(hubError);
    console.error('[Relayers] Builder Hub request failed');
    return jsonError(500, 'Failed to delete relayer.');
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ relayerId: string }> }
): Promise<NextResponse> {
  const { relayerId } = await params;
  return handleDeleteRelayer(relayerId, request);
}

