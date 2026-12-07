import { afterEach, describe, expect, it, vi } from "vitest";

// next.config.mjs wraps its config in fumadocs-mdx's createMDX; the config is plain data under it.
vi.mock("fumadocs-mdx/next", () => ({ createMDX: () => (config: unknown) => config }));

/* A Vercel build runs next build's page-data workers and tsc (scripts/build-with-typecheck.mjs) side by side in
   16.3 GB. With next's default of one worker per core but one (7), builds peaked at 15.8 GB and an out-of-memory
   kill failed some of them. */
async function loadConfig(vercel: boolean) {
  vi.resetModules();
  if (vercel) vi.stubEnv("VERCEL", "1");
  else vi.stubEnv("VERCEL", "");
  return (await import("@/next.config.mjs")).default as { experimental: { cpus?: number } };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("next build workers", () => {
  it("caps next build at 4 workers on Vercel", async () => {
    expect((await loadConfig(true)).experimental.cpus).toBe(4);
  });

  it("leaves a local build on next's default", async () => {
    expect((await loadConfig(false)).experimental.cpus).toBeUndefined();
  });
});
