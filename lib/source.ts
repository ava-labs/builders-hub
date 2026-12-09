import { createMDXSource } from 'fumadocs-mdx/runtime/next';
import { withoutTeam1 } from '@/lib/auth/normalize-path';
import {
  type InferMetaType,
  type InferPageType,
  loader,
} from 'fumadocs-core/source';
import { createElement } from 'react';
import { icons } from 'lucide-react';
import { meta, docs, blog as blogs, course, courseMeta, integrations, fujiDocs, fujiMeta } from '@/.source';
import { openapiPlugin } from 'fumadocs-openapi/server';
import { filterTreeWithOwnId } from './page-tree-filter';

export const documentation = loader({
  baseUrl: '/docs',
  icon(icon) {
    if (icon && icon in icons)
      return createElement(icons[icon as keyof typeof icons]);
  },
  plugins: [openapiPlugin() as any],
  source: createMDXSource(docs, meta as any),
});

// The Fuji copies of pinned pages, served at /docs/fuji/<same path> while the Fuji pin differs from Mainnet. Only the
// Fuji route and the raw markdown route read it: search, llms.txt, llms-full.txt and the MCP server read
// `documentation`, so they never list a copy, and the sidebar shows the Mainnet tree.
export const fujiDocumentation = loader({
  baseUrl: '/docs/fuji',
  source: createMDXSource(fujiDocs, fujiMeta as any),
});

// Helper function to filter top-level sections only
function filterTopLevelSections(tree: any, shouldIncludeSection: (url: string) => boolean): any {
  if (!Array.isArray(tree)) {
    // If tree is not an array, it might be an object with children
    if (tree && typeof tree === 'object' && 'children' in tree) {
      const filteredChildren = filterTopLevelSections(tree.children, shouldIncludeSection);
      return { ...tree, children: filteredChildren };
    }
    return tree;
  }

  // Filter only at the top level - keep entire branches that match
  return tree
    .filter(node => {
      // Keep separators
      if (!node.url) return true;
      
      // Check if this top-level section should be included
      return shouldIncludeSection(node.url);
    });
}

// Filtered page trees for different doc sections
export function getDocumentationTree() {
  const fullTree = documentation.pageTree;
  return filterTopLevelSections(fullTree, (url) => {
    // Exclude these top-level sections
    return (
      !url.startsWith('/docs/api-reference') &&
      !url.startsWith('/docs/rpcs') &&
      !url.startsWith('/docs/tooling') &&
      !url.startsWith('/docs/acps')
    );
  });
}

export function getApiReferenceTree() {
  const fullTree = documentation.pageTree;
  return filterTopLevelSections(fullTree, (url) => {
    // Only include api-reference section
    return url.startsWith('/docs/api-reference');
  });
}

export function getRpcsTree() {
  const fullTree = documentation.pageTree;
  return filterTopLevelSections(fullTree, (url) => {
    // Only include rpcs section
    return url.startsWith('/docs/rpcs');
  });
}

export function getToolingTree() {
  const fullTree = documentation.pageTree;
  return filterTopLevelSections(fullTree, (url) => {
    // Only include tooling section
    return url.startsWith('/docs/tooling');
  });
}

export function getAcpsTree() {
  const fullTree = documentation.pageTree;
  return filterTopLevelSections(fullTree, (url) => {
    // Only include acps section
    return url.startsWith('/docs/acps');
  });
}

export const academy = loader({
  baseUrl: '/academy',
  icon(icon) {
    if (icon && icon in icons)
      return createElement(icons[icon as keyof typeof icons]);
  },
  source: createMDXSource(course, courseMeta as any),
});

/** The Academy pages any reader may have: every page but the Team1 course's, which needs a role (lib/auth/roles.ts).
 *  The text exports, the search index and the MCP tools answer with no session, so they read this list. */
export const publicAcademyPages = () => withoutTeam1(academy.getPages());

export function getAcademyTree(prefix: string) {
  const fullTree = academy.pageTree;
  if (!prefix) return fullTree;
  return filterTreeWithOwnId(fullTree, prefix);
}

export const blog = loader({
  baseUrl: '/blog',
  source: createMDXSource(blogs, []),
});

export const integration = loader({
  baseUrl: '/integrations',
  source: createMDXSource(integrations, []),
});

export type Page = InferPageType<typeof documentation>;
export type Meta = InferMetaType<typeof documentation>;