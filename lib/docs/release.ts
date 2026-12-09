import { z } from 'zod';

// The release a docs page built from a pinned upstream file documents (utils/remote-content/pinned.mts writes it in
// the page's frontmatter). `other` is the page's copy on the other network, set only when both copies were written.
export const releaseSchema = z.object({
  product: z.string(),
  version: z.string(),
  network: z.enum(['mainnet', 'fuji']),
  other: z.object({ url: z.string(), version: z.string() }).optional(),
});

export type ReleaseInfo = z.infer<typeof releaseSchema>;
