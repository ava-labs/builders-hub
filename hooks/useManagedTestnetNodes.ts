"use client";

import { useState, useCallback } from "react";
import { NodeRegistration, RegisterSubnetResponse } from "@/components/toolbox/console/testnet-infra/managed-testnet-nodes/types";
import posthog from 'posthog-js';
import { readJsonResponse } from "@/lib/api/read-json-response";

export function useManagedTestnetNodes() {
    const [nodes, setNodes] = useState<NodeRegistration[]>([]);
    const [isLoadingNodes, setIsLoadingNodes] = useState(true);
    const [nodesError, setNodesError] = useState<string | null>(null);
    const [deletingNodes, setDeletingNodes] = useState<Set<string>>(new Set());

    const fetchNodes = useCallback(async () => {
        setIsLoadingNodes(true);
        setNodesError(null);

        try {
            const response = await fetch('/api/managed-testnet-nodes', {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
            });

            // An HTML page or a non-2xx reply throws, with a message that names the status
            const data = await readJsonResponse<{ nodes?: NodeRegistration[]; error?: string; message?: string }>(response);

            if (data.error) {
                throw new Error(data.message || data.error || 'Failed to fetch nodes');
            }

            if (data.nodes) {
                setNodes(data.nodes);
            }
        } catch (error) {
            console.error("Failed to fetch nodes:", error);
            setNodesError(error instanceof Error ? error.message : 'Failed to fetch nodes');
        } finally {
            setIsLoadingNodes(false);
        }
    }, []);

    const createNode = useCallback(async (subnetId: string, blockchainId: string) => {
        try {
            const response = await fetch('/api/managed-testnet-nodes', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    subnetId,
                    blockchainId
                })
            });

            const data = await readJsonResponse<{
                node?: NodeRegistration;
                builder_hub_response?: RegisterSubnetResponse;
                error?: string;
                message?: string;
            }>(response);

            if (data.error) {
                throw new Error(data.message || data.error || 'Registration failed');
            }

            if (data.builder_hub_response) {
                // Optimistically merge the newly-created node into local state so
                // consumers can render its details immediately. Without this,
                // callers have to re-fetch and find-match, which races with DB
                // read-consistency and leaves the UI stuck on "no node yet."
                const createdNode = data.node;
                if (createdNode) {
                    setNodes((prev) => {
                        const exists = prev.some((n) => n.id === createdNode.id);
                        return exists ? prev : [...prev, createdNode];
                    });
                }

                return {
                    ...data.builder_hub_response,
                    node: createdNode,
                };
            } else {
                throw new Error('Unexpected response format');
            }
        } catch (error) {
            throw error;
        }
    }, []);

    const deleteNode = useCallback(async (node: NodeRegistration) => {
        setDeletingNodes(prev => new Set(prev).add(node.id));

        try {
            let response;
            if (node.node_index === null || node.node_index === undefined) {
                response = await fetch(`/api/managed-testnet-nodes?id=${encodeURIComponent(node.id)}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' }
                });
            } else {
                response = await fetch(`/api/managed-testnet-nodes/${node.subnet_id}/${node.node_index}`, {
                    method: 'DELETE',
                    headers: {
                        'Content-Type': 'application/json',
                    }
                });
            }

            let data: { message?: string; error?: string };
            try {
                data = await readJsonResponse<{ message?: string; error?: string }>(response);
                if (data.error) throw new Error(data.message || data.error || 'Failed to delete node');
            } catch (error) {
                // Track error
                posthog.capture('managed_testnet_node_delete_error', {
                    subnet_id: node.subnet_id,
                    blockchain_id: node.blockchain_id,
                    error_message: error instanceof Error ? error.message : 'Failed to delete node',
                    context: 'console'
                });
                throw error;
            }

            // Track successful deletion
            posthog.capture('managed_testnet_node_deleted', {
                subnet_id: node.subnet_id,
                blockchain_id: node.blockchain_id,
                context: 'console'
            });

            // Refresh nodes
            await fetchNodes();
            return data.message || "The node has been successfully removed.";
        } catch (error) {
            throw error;
        } finally {
            setDeletingNodes(prev => {
                const newSet = new Set(prev);
                newSet.delete(node.id);
                return newSet;
            });
        }
    }, [fetchNodes]);

    return {
        nodes,
        isLoadingNodes,
        nodesError,
        deletingNodes,
        fetchNodes,
        createNode,
        deleteNode
    };
}
