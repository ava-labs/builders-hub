/** A failed API call. `message` is the server's text for the user, or a text that names the HTTP status. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ApiError';
  }
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function nonJsonMessage(status: number): string {
  if (status === 502 || status === 504) {
    return `Builder Hub did not get an answer from its server (HTTP ${status}). Try again in a few minutes.`;
  }
  return `The server answered HTTP ${status} with a page that is not JSON. Try again in a few minutes.`;
}

/**
 * Reads the JSON reply of a fetch to a Builder Hub API route.
 *
 * A proxy in front of the site can answer with an HTML page (Cloudflare replaces a 502 or 504 with its own page).
 * That reply becomes an ApiError that names the HTTP status, never a JSON parse error. A reply that is not 2xx
 * becomes an ApiError with the server's `message` (or `error`) and `code`. Only a body that arrives whole and empty
 * reads as `{}`. A body that stops part-way becomes an ApiError with code `response_cut_off`, never a success. An
 * abort while the body arrives throws the AbortError unchanged, so callers can ignore it.
 */
export async function readJsonResponse<T = Record<string, unknown>>(response: Response): Promise<T> {
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiError(
      response.status,
      `The reply from Builder Hub stopped part-way (HTTP ${response.status}). Check the current state, then try again.`,
      'response_cut_off',
      { cause: error },
    );
  }
  let data: unknown = {};
  if (body) {
    try {
      data = JSON.parse(body);
    } catch {
      throw new ApiError(response.status, nonJsonMessage(response.status));
    }
  }
  if (!response.ok) {
    const fields = (data && typeof data === 'object' ? data : {}) as {
      message?: unknown;
      error?: unknown;
      code?: unknown;
    };
    throw new ApiError(
      response.status,
      text(fields.message) ?? text(fields.error) ?? `The request failed (HTTP ${response.status}).`,
      text(fields.code),
    );
  }
  return data as T;
}
