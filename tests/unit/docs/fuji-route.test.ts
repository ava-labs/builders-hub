import { describe, expect, it } from 'vitest';
import { toMainDocsPath } from '@/lib/docs/fuji-route';

describe('toMainDocsPath', () => {
  it('maps a Fuji copy to its Mainnet page', () => {
    expect(toMainDocsPath('/docs/fuji/rpcs/p-chain')).toBe('/docs/rpcs/p-chain');
    expect(toMainDocsPath('/docs/fuji')).toBe('/docs');
  });

  it('leaves every other path as it is', () => {
    expect(toMainDocsPath('/docs/fujinotes')).toBe('/docs/fujinotes');
    expect(toMainDocsPath('/docs/rpcs/p-chain')).toBe('/docs/rpcs/p-chain');
    expect(toMainDocsPath('/academy/fuji/x')).toBe('/academy/fuji/x');
  });
});
