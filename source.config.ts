import {
  defineConfig,
  defineDocs,
  defineCollections,
  frontmatterSchema,
  getDefaultMDXOptions,
  metaSchema,
  type DefaultMDXOptions,
} from 'fumadocs-mdx/config';
import { remarkPlugins } from './lib/mdx-remark-plugins';
import { releaseSchema } from './lib/docs/release';
import rehypeKatex from 'rehype-katex';
import { z } from 'zod';
import { rehypeCodeDefaultOptions } from 'fumadocs-core/mdx-plugins';
import { transformerTwoslash } from 'fumadocs-twoslash';
import { indexedMdxAttribute, remarkCalloutLabels } from './lib/academy/remark-callout-labels';
import { transformerShellPrompt } from './lib/docs-book/shell-prompt';

const isDevelopment = process.env.NODE_ENV === 'development';

// MDX options for every collection. A collection's own mdxOptions replace these instead of
// extending them (fumadocs-mdx 13.0.8, dist/chunk-2E2JCOSO.js:97), so the Academy collection
// builds its options from this object and adds its callout marks.
const mdxOptions = {
  // When the build host can't reach a remote image (DNS / VPN / offline),
  // skip dimension probing instead of failing the whole MDX compile. Next.js
  // <Image> may warn about missing dimensions in dev but won't break the page.
  remarkImageOptions: {
    onError: 'ignore',
  },
  rehypeCodeOptions: {
    lazy: true,
    langs: ['ts', 'js', 'html', 'tsx', 'mdx'],
    inline: 'tailing-curly-colon',
    themes: {
      light: 'catppuccin-latte',
      dark: 'catppuccin-mocha',
    },
    transformers: [
      ...(rehypeCodeDefaultOptions.transformers ?? []),
      ...(!isDevelopment ? [transformerTwoslash()] : []),
      {
        name: 'transformers:remove-notation-escape',
        code(hast) {
          for (const line of hast.children) {
            if (line.type !== 'element') continue;

            const lastSpan = line.children.findLast(
              (v) => v.type === 'element',
            );

            const head = lastSpan?.children[0];
            if (head?.type !== 'text') return;

            head.value = head.value.replace(/\[\\!code/g, '[!code');
          }
        },
      },
      // Marks shell command lines for the "$ " prompt that app/docs/book/code.css draws. It adds
      // only a class, so collections without that CSS render as before. It runs after the notation
      // transformers above, so it reads the lines that the reader sees (lib/docs-book/shell-prompt.ts).
      transformerShellPrompt(),
    ],
  },
  remarkPlugins,
  rehypePlugins: (v) => [rehypeKatex, ...v],
} satisfies DefaultMDXOptions;

// The docs pages and their Fuji copies share these, so a copy renders with the same page body as its Mainnet page.
const docsPages = {
  // A literal: as a plain boolean, the generated .source types lose the async page data (load, getText).
  async: true as const,
  schema: frontmatterSchema.extend({
    index: z.boolean().default(false),
    edit_url: z.string().optional(),
    release: releaseSchema.optional(),
  }),
  postprocess: {
    includeProcessedMarkdown: !isDevelopment,
  },
};

const docsMeta = {
  schema: metaSchema.extend({
    description: z.string().optional(),
  }),
};

export const { docs, meta } = defineDocs({ docs: docsPages, meta: docsMeta });

// The Fuji copies of pinned pages, written by utils/remote-content/pinned.mts while the Fuji pin differs from Mainnet.
// Only lib/source.ts reads this collection, so search, llms.txt and the MCP server never see the copies.
export const { docs: fujiDocs, meta: fujiMeta } = defineDocs({
  dir: 'content/docs-fuji',
  docs: docsPages,
  meta: docsMeta,
});

export const course = defineCollections({
  type: 'doc',
  dir: 'content/academy',
  postprocess: {
    includeProcessedMarkdown: !isDevelopment,
  },
  // Callouts get their kind and label marks, in this collection only; the marks stay
  // out of the search index built from structuredData.
  mdxOptions: getDefaultMDXOptions({
    ...mdxOptions,
    remarkPlugins: [...remarkPlugins, remarkCalloutLabels],
    remarkStructureOptions: { allowedMdxAttributes: indexedMdxAttribute },
  }),
  schema: frontmatterSchema.extend({
    preview: z.string().optional(),
    index: z.boolean().default(false),
    updated: z.string().or(z.date()).transform((value, context) => {
      try {
        return new Date(value);
      } catch {
        context.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid date" });
        return z.NEVER;
      }
    }).optional(),
    authors: z.array(z.string()).optional(),
    comments: z.boolean().default(false),
  }),
});

export const courseMeta = defineCollections({
  type: 'meta',
  dir: 'content/academy',
  schema: metaSchema.extend({
    description: z.string().optional(),
  }),
});

export const integrations = defineCollections({
  type: 'doc',
  async: true,
  dir: 'content/integrations',
  schema: frontmatterSchema.extend({
    category: z.union([z.string(), z.array(z.string())]),
    available: z.array(z.string()).optional(),
    logo: z.string().optional(),
    developer: z.string().optional(),
    website: z.string().optional(),
    documentation: z.string().optional(),
    baas_platform: z.string().optional(),
    featured: z.boolean().default(false).optional()
  }),
});

export const blog = defineCollections({
  type: 'doc',
  dir: 'content/blog',
  postprocess: {
    includeProcessedMarkdown: !isDevelopment,
  },
  schema: frontmatterSchema.extend({
    authors: z.array(z.string()).optional(),
    topics: z.array(z.string()).optional(),
    date: z.union([z.iso.date(), z.date()]).optional(),
    comments: z.boolean().default(false),
  }),
});

export default defineConfig({
  lastModifiedTime: isDevelopment ? undefined : 'git',
  mdxOptions,
});
