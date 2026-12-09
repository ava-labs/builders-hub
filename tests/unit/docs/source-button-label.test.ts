import { describe, expect, it } from 'vitest';
import { sourceButtonLabel } from '@/components/ui/sidebar-actions';

describe('sourceButtonLabel', () => {
  it('offers to view the source of a file at a release tag', () => {
    expect(sourceButtonLabel('https://github.com/ava-labs/avalanchego/blob/v1.15.4/vms/platformvm/service.md')).toBe(
      'View source on GitHub',
    );
  });

  it('offers to edit a file on a branch', () => {
    expect(sourceButtonLabel('https://github.com/ava-labs/builders-hub/edit/master/content/docs/index.mdx')).toBe(
      'Edit on GitHub',
    );
  });
});
