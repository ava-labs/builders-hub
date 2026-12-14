/**
 * Remark plugin for every MDX collection and the search index (lib/mdx-remark-plugins.ts): fills the avalanchego
 * version placeholders of the install guides from the release pins in scripts/versions.json, which change only through
 * a reviewed bump PR, so the commands name the release the docs are pinned to. The Fuji placeholder reads the testnet
 * pin, so during a Fuji release window the Fuji command names the Fuji release.
 */
// Relative, like every other local import in the graph that source.config.ts loads.
import versions from '../scripts/versions.json';

const PLACEHOLDERS: ReadonlyArray<readonly [placeholder: string, version: string]> = [
  ['{{avalanchego-version}}', versions.mainnet['avaplatform/avalanchego']],
  ['{{avalanchego-fuji-version}}', versions.testnet['avaplatform/avalanchego']],
];

export function replaceVersionPlaceholders(text: string): string {
  return PLACEHOLDERS.reduce((filled, [placeholder, version]) => filled.replaceAll(placeholder, version), text);
}

interface MdNode {
  type: string;
  value?: unknown;
  children?: MdNode[];
}

// Outside code, MDX reads `{...}` as a JavaScript expression, so a placeholder can only sit in code or inline code.
const CODE_NODES: ReadonlySet<string> = new Set(['code', 'inlineCode']);

function fillCode(node: MdNode): void {
  if (CODE_NODES.has(node.type) && typeof node.value === 'string') node.value = replaceVersionPlaceholders(node.value);
  node.children?.forEach(fillCode);
}

export function remarkPinnedVersions() {
  return (tree: unknown): void => fillCode(tree as MdNode);
}
