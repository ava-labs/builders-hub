import { describe, expect, it } from 'vitest';
import { ApiError, readJsonResponse } from '@/lib/api/read-json-response';

/* Cloudflare in front of the site replaces a 502 or 504 with its own page, which is not JSON. The reader turns that
   page into an error that names the HTTP status, never a JSON parse error, and keeps the message and code of a JSON
   error reply. */

const CLOUDFLARE_502 = 'error code: 502';
const BLOCK_PAGE = '<!DOCTYPE html>\n<html><head><title>Attention Required! | Cloudflare</title></head></html>';

describe('readJsonResponse', () => {
  it('returns the JSON body of a 2xx reply', async () => {
    expect(await readJsonResponse(Response.json({ relayers: [], total: 0 }))).toEqual({ relayers: [], total: 0 });
  });

  it('reads an empty 2xx body as an empty object', async () => {
    expect(await readJsonResponse(new Response(null, { status: 204 }))).toEqual({});
  });

  it('throws, and never returns {}, when a 2xx body stops part-way', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"jobId":"ab'));
        controller.error(new TypeError('network error'));
      },
    });
    const error = await readJsonResponse(new Response(stream, { status: 200 })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 200, code: 'response_cut_off' });
    expect((error as ApiError).message).toContain('HTTP 200');
  });

  it('throws the AbortError unchanged when the read is aborted', async () => {
    // A fetch aborted after its headers errors the body stream with an AbortError
    const aborted = new DOMException('This operation was aborted', 'AbortError');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"managed":'));
        controller.error(aborted);
      },
    });
    const error = await readJsonResponse(new Response(stream, { status: 200 })).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as Error).name).toBe('AbortError');
  });

  it('turns an HTML or text 502 into an ApiError that names HTTP 502', async () => {
    for (const body of [CLOUDFLARE_502, BLOCK_PAGE]) {
      const error = await readJsonResponse(
        new Response(body, { status: 502, headers: { 'content-type': 'text/plain' } }),
      ).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(SyntaxError);
      expect((error as ApiError).status).toBe(502);
      expect((error as ApiError).message).toContain('HTTP 502');
      expect((error as ApiError).message).not.toMatch(/Unexpected token|JSON\.parse|<html|DOCTYPE/i);
    }
  });

  it('names the status of a 2xx page that is not JSON', async () => {
    const error = await readJsonResponse(new Response(BLOCK_PAGE, { status: 200 })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toContain('HTTP 200');
  });

  it('keeps the message and code of a JSON 503', async () => {
    const message = 'A firewall in front of the managed node service refused the request (HTTP 403).';
    const error = await readJsonResponse(
      Response.json({ error: message, message, code: 'service_blocked' }, { status: 503 }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503, code: 'service_blocked', message });
  });

  it('reads message first, then error, then names the status', async () => {
    await expect(
      readJsonResponse(Response.json({ error: 'Error', message: 'Node not found' }, { status: 404 })),
    ).rejects.toMatchObject({
      message: 'Node not found',
    });
    await expect(readJsonResponse(Response.json({ error: 'Job not found' }, { status: 404 }))).rejects.toMatchObject({
      message: 'Job not found',
      code: undefined,
    });
    await expect(readJsonResponse(Response.json({}, { status: 500 }))).rejects.toMatchObject({
      message: expect.stringContaining('HTTP 500'),
    });
  });
});
