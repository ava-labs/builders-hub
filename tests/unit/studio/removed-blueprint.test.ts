import { beforeEach, describe, expect, it, vi } from 'vitest';

/* A project keeps the ids of the blueprints it added. When one of them leaves the catalog (Encrypted ERC), the project
   still works: the blueprints that remain bound its networks. */

const { prisma } = vi.hoisted(() => ({
  prisma: { studioProject: { findFirst: vi.fn(), update: vi.fn() } },
}));
vi.mock('@/prisma/prisma', () => ({ prisma }));

import { updateProject } from '@/server/services/studio/projects';

beforeEach(() => {
  vi.clearAllMocks();
  prisma.studioProject.findFirst.mockResolvedValue({
    id: 'proj-1',
    user_id: 'me',
    blueprint_ids: ['usdc-checkout', 'eerc-private-token'],
    networks: {},
    params: {},
  });
  prisma.studioProject.update.mockImplementation((args: unknown) => args);
});

describe('a project that added a blueprint the catalog no longer has', () => {
  it('still changes its networks, bounded by the blueprints that remain', async () => {
    await expect(updateProject('me', 'proj-1', { networks: { main: 'fuji-c-chain' } })).resolves.toBeDefined();
    await expect(updateProject('me', 'proj-1', { networks: { main: 'ethereum-sepolia' } })).rejects.toMatchObject({
      status: 400,
    });
  });
});
