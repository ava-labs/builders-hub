import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The docs and the Console read the release pins in scripts/versions.json, so an install must leave them alone:
// only the bump workflow moves them, through a PR that a person reviews.
const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8');
const pkg: { scripts: Record<string, string> } = JSON.parse(read('package.json'));
const workflowYaml = read('.github/workflows/bump-container-versions.yml');

describe('the committed version pins', () => {
  it('postinstall does not rewrite the version pins', () => {
    expect(pkg.scripts.postinstall).not.toContain('update_docker_tags');
  });

  it('the bump workflow runs daily', () => {
    expect(workflowYaml).toContain("cron: '0 13 * * *'");
  });
});
