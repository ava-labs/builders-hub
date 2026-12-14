import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A proxy in front of the managed node service can answer with an HTML page
// (for example a 403 block page). The user must see the HTTP status, not a
// JSON parse error and not the page itself. The routes answer 503, never 502:
// Cloudflare in front of the site replaces a 502 with its own page.

vi.mock('@/prisma/prisma', () => ({ prisma: { nodeRegistration: { findMany: vi.fn(async () => []) } } }));
vi.mock('@/lib/auth/authSession', () => ({
  getAuthSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'user-1@example.invalid' } })),
}));
vi.mock('@/components/toolbox/coreViem/utils/glacier', async () => {
  const { SUBNET_EVM_VM_ID } = await import('@/constants/console');
  return {
    getBlockchainInfo: vi.fn(async () => ({
      vmId: SUBNET_EVM_VM_ID,
      blockchainName: 'test',
      subnetId: '2Ld1ozNLbZYHYAyLuNuDALXYZ7m4Ui9dP3jxQ8yRWWnAPV9V3V',
    })),
  };
});
vi.mock('@/server/services/provision-quota', () => ({
  reserveDailyProvision: vi.fn(async () => ({ allowed: true })),
  retryAfterSeconds: () => '1',
}));

const { builderHubAddNode, builderHubDeleteNode } = await import('@/app/api/managed-testnet-nodes/service');
const { ManagedServiceError } = await import('@/lib/managed-nodes/admin');
const { NextRequest } = await import('next/server');
const nodes = await import('@/app/api/managed-testnet-nodes/route');

const SUBNET = '2Ld1ozNLbZYHYAyLuNuDALXYZ7m4Ui9dP3jxQ8yRWWnAPV9V3V';
const CHAIN = '2tmrrBo1Lgt1mzzvPSFt73kkQKFas5d1AP88tv9cicwoFp8BSn';
const BLOCK_PAGE = '<!DOCTYPE html>\n<html><head><title>Attention Required! | Cloudflare</title></head></html>';

function htmlResponse(status: number): Response {
  return new Response(BLOCK_PAGE, { status, headers: { 'content-type': 'text/html; charset=UTF-8' } });
}

beforeEach(() => {
  vi.stubEnv('MANAGED_TESTNET_NODE_SERVICE_PASSWORD', 'test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('builderHubAddNode', () => {
  it('names the HTTP status when the service answers with an HTML page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => htmlResponse(403)));
    const error = await builderHubAddNode(SUBNET, CHAIN, null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManagedServiceError);
    expect(error).toMatchObject({ status: 503, code: 'service_blocked', upstreamStatus: 403 });
    expect((error as Error).message).toContain('HTTP 403');
    expect((error as Error).message).toContain('firewall');
    expect((error as Error).message).not.toMatch(/Invalid JSON|<html|DOCTYPE/i);
  });

  it('reports an unreachable service as 503', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const error = await builderHubAddNode(SUBNET, CHAIN, null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManagedServiceError);
    expect(error).toMatchObject({ status: 503, code: 'service_unreachable' });
  });

  it('answers 503 service_not_configured when the server has no admin password', async () => {
    vi.stubEnv('MANAGED_TESTNET_NODE_SERVICE_PASSWORD', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(builderHubAddNode(SUBNET, CHAIN, null)).rejects.toMatchObject({
      status: 503,
      code: 'service_not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the service error text from a JSON error reply, and names its status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'No free node slots' }, { status: 409 })));
    const error = await builderHubAddNode(SUBNET, CHAIN, null).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503, code: 'service_rejected', upstreamStatus: 409 });
    expect((error as Error).message).toContain('No free node slots');
    expect((error as Error).message).toContain('HTTP 409');
  });

  // The service answers an L1 that has its maximum of nodes with HTTP 500 and a text that says so.
  it('keeps the service error text of a 5xx, since node add has the node limit there', async () => {
    const full = 'Subnet already has the maximum of 3 nodes assigned';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: full }, { status: 500 })));
    const error = await builderHubAddNode(SUBNET, CHAIN, null).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503, code: 'service_error', upstreamStatus: 500 });
    expect((error as Error).message).toContain(full);
  });
});

describe('builderHubDeleteNode', () => {
  it('does not show an HTML page as the error message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => htmlResponse(403)));
    const error = await builderHubDeleteNode(SUBNET, 0).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503, code: 'service_blocked' });
    expect((error as Error).message).toContain('HTTP 403');
    expect((error as Error).message).not.toMatch(/<html|DOCTYPE/i);
  });

  it('treats a 404 as a slot that is already free', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'not found' }, { status: 404 })));
    expect(await builderHubDeleteNode(SUBNET, 0)).toEqual({ deletedExternally: false });
  });
});

describe('POST /api/managed-testnet-nodes', () => {
  it('answers 503 JSON with the status message when the service answers with an HTML page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => htmlResponse(403)));
    const response = await nodes.POST(
      new NextRequest('https://build.avax.network/api/managed-testnet-nodes', {
        method: 'POST',
        body: JSON.stringify({ subnetId: SUBNET, blockchainId: CHAIN }),
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(response.status).toBe(503);
    const body = (await response.json()) as { message: string; error: string; code: string };
    expect(body.code).toBe('service_blocked');
    expect(body.message).toContain('HTTP 403');
    expect(body.error).toBe(body.message);
    expect(body.message).not.toMatch(/Invalid JSON|<html|DOCTYPE/i);
  });

  it('answers 503 service_unreachable when the service does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const response = await nodes.POST(
      new NextRequest('https://build.avax.network/api/managed-testnet-nodes', {
        method: 'POST',
        body: JSON.stringify({ subnetId: SUBNET, blockchainId: CHAIN }),
        headers: { 'content-type': 'application/json' },
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'service_unreachable' });
  });
});
