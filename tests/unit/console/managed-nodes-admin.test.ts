import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManagedTestnetNodesServiceURLs } from '@/app/api/managed-testnet-nodes/constants';
import { RelayerServiceURLs } from '@/app/api/managed-testnet-relayers/constants';
import { managedServiceError, withoutQuery } from '@/lib/managed-nodes/admin';

/* A Cloudflare rule in front of the managed node service refuses every path except /ext/bc/ and /explorer/ when the
   query has no token. Every admin URL carries the token when the server has it. The RPC URL of a node is stored and
   shown to the user, so it never carries the token. */

const SUBNET = '2Ld1ozNLbZYHYAyLuNuDALXYZ7m4Ui9dP3jxQ8yRWWnAPV9V3V';
const CHAIN = '2tmrrBo1Lgt1mzzvPSFt73kkQKFas5d1AP88tv9cicwoFp8BSn';
const TOKEN = 'test-waf-token';

const adminUrls = (): Array<[string, string]> => [
  ['addNode', ManagedTestnetNodesServiceURLs.addNode(SUBNET, CHAIN, 'My Chain')],
  ['addNode without a name', ManagedTestnetNodesServiceURLs.addNode(SUBNET, CHAIN, null)],
  ['deleteNode', ManagedTestnetNodesServiceURLs.deleteNode(SUBNET, 2)],
  ['upgradeJson', ManagedTestnetNodesServiceURLs.upgradeJson(SUBNET, 2, CHAIN)],
  ['restartNode', ManagedTestnetNodesServiceURLs.restartNode(SUBNET, 2)],
  ['relayer list', RelayerServiceURLs.list()],
  ['relayer create', RelayerServiceURLs.create()],
  ['relayer delete', RelayerServiceURLs.delete('0xabc')],
  ['relayer restart', RelayerServiceURLs.restart('0xabc')],
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('admin URLs of the managed node service', () => {
  it('carry the WAF token on every /node_admin path when the server has it', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', TOKEN);
    for (const [name, url] of adminUrls()) {
      const parsed = new URL(url);
      expect(parsed.pathname, name).toMatch(/^\/node_admin\//);
      expect(parsed.searchParams.get('token'), name).toBe(TOKEN);
    }
  });

  it('carry no token when the server has none', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', '');
    for (const [name, url] of adminUrls()) {
      expect(new URL(url).searchParams.has('token'), name).toBe(false);
      expect(url, name).not.toContain('token=');
    }
  });

  it('keep the other query values next to the token', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', TOKEN);
    const add = new URL(ManagedTestnetNodesServiceURLs.addNode(SUBNET, CHAIN, 'My Chain')).searchParams;
    expect(Object.fromEntries(add)).toEqual({ blockchainId: CHAIN, chainName: 'My Chain', token: TOKEN });
    const upgrade = new URL(ManagedTestnetNodesServiceURLs.upgradeJson(SUBNET, 2, CHAIN)).searchParams;
    expect(Object.fromEntries(upgrade)).toEqual({ blockchainId: CHAIN, token: TOKEN });
  });

  it('never put the token on the RPC URL of a node', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', TOKEN);
    const rpc = ManagedTestnetNodesServiceURLs.rpcEndpoint(CHAIN);
    expect(new URL(rpc).pathname).toBe(`/ext/bc/${CHAIN}/rpc`);
    expect(new URL(rpc).search).toBe('');
    expect(rpc).not.toContain(TOKEN);
  });

  it('lose the query, and so the token, in a log line', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', TOKEN);
    const url = RelayerServiceURLs.list();
    expect(withoutQuery(url)).toBe(url.slice(0, url.indexOf('?')));
    expect(withoutQuery(url)).not.toContain(TOKEN);
  });
});

describe('managedServiceError', () => {
  const reply = (status: number, data?: unknown) => ({ status, ok: status < 300, json: data !== undefined, data });

  it('reads an HTML 403 as the firewall, never as the user input', () => {
    const error = managedServiceError(reply(403));
    expect(error).toMatchObject({ status: 503, code: 'service_blocked', upstreamStatus: 403 });
    expect(error.message).toContain('firewall');
    expect(error.message).toContain('Your input did not cause this');
  });

  it('answers 503 for an upstream 502 or 504, and names the upstream status', () => {
    for (const status of [502, 504]) {
      const error = managedServiceError(reply(status));
      expect(error.status).toBe(503);
      expect(error.code).toBe('service_error');
      expect(error.message).toContain(`HTTP ${status}`);
    }
  });

  it('passes a listed upstream status through, and answers 503 for the others', () => {
    expect(managedServiceError(reply(404, { error: 'not found' }), { passThrough: [404] }).status).toBe(404);
    expect(managedServiceError(reply(429, { error: 'slow down' }), { passThrough: [429] }).status).toBe(429);
    expect(managedServiceError(reply(409, { error: 'busy' })).status).toBe(503);
    expect(managedServiceError(reply(401, { error: 'bad password' })).status).toBe(503);
  });

  // The service answers a failed relayer restart with HTTP 500 and the Docker command and its stderr.
  it('shows only the status of a 5xx, and logs the service text on the server', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = 'Command failed: docker compose restart relayer_0xabc\nCannot connect to the Docker daemon';
    const error = managedServiceError(reply(500, { error: text }), { passThrough: [400, 429] });
    expect(error).toMatchObject({ status: 503, code: 'service_error', upstreamStatus: 500 });
    expect(error.message).toContain('HTTP 500');
    expect(error.message).not.toMatch(/docker|command/i);
    expect(JSON.stringify(logged.mock.calls)).toContain('Command failed: docker compose restart');
  });

  it('shows the text of a 4xx on one line, shortened', () => {
    const cooldown = managedServiceError(reply(429, { error: 'Try again in 42 seconds.' }), { passThrough: [429] });
    expect(cooldown.message).toBe('Try again in 42 seconds. (managed node service, HTTP 429)');
    const long = managedServiceError(reply(400, { error: `bad\n${'x'.repeat(500)}` }));
    expect(long.code).toBe('service_rejected');
    expect(long.message).not.toContain('\n');
    expect(long.message.length).toBeLessThan(250);
    expect(long.message).toContain('HTTP 400');
  });

  it('never shows or logs the WAF token that a service text repeats', () => {
    vi.stubEnv('MANAGED_NODES_WAF_BYPASS_TOKEN', TOKEN);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const echo = `Route POST:/node_admin/relayers?token=${TOKEN} failed`;
    expect(managedServiceError(reply(404, { error: echo })).message).not.toContain(TOKEN);
    managedServiceError(reply(500, { error: echo }));
    expect(JSON.stringify(logged.mock.calls)).not.toContain(TOKEN);
  });

  it('shows the text of a 5xx when the route asks for it (node add)', () => {
    const full = 'L1 already has the maximum of 3 nodes assigned';
    const error = managedServiceError(reply(500, { error: full }), { showServerErrorText: true });
    expect(error).toMatchObject({ status: 503, code: 'service_error' });
    expect(error.message).toBe(`${full} (managed node service, HTTP 500)`);
  });
});
