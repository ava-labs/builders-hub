import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import type { ReleaseInfo } from '../../lib/docs/release';
import { pageLinksTo } from '../../scripts/pinned-docs.mjs';
import { rewriteMovedLinks } from './moved-links.mts';
// Intentionally no global MDX fixer; section parsers handle transformations

export interface FileConfig {
  sourceUrl: string;
  outputPath: string;
  title: string;
  description: string;
  contentUrl: string;
  content?: string; // Optional: directly provide content instead of fetching from sourceUrl
  embeds?: EmbedConfig[];
  editUrl?: string; // The page's link to its source; without it, one is derived from sourceUrl
  release?: ReleaseInfo; // The release a pinned page documents
}

// Another upstream file whose sections replace the body of the page's `##` section that links to it, so the page
// keeps every option when upstream splits its options across files. A page that doesn't link to it is left as it is.
export interface EmbedConfig {
  sourceUrl: string;
  contentUrl: string;
}

export type SectionParser = (content: string, meta: {
  title: string;
  description: string;
  sourceBaseUrl: string;
  editUrl?: string;
  release?: ReleaseInfo;
}) => string;

type HttpGet = (url: string) => Promise<{ status: number; data: string }>;

// Resolves for every HTTP status, so fetchFileContent decides which answers deserve another try.
const httpGet: HttpGet = (url) => axios.get<string>(url, { validateStatus: () => true });

// GitHub answers a burst of requests with a 429 or a 5xx now and then, and a short wait usually clears it.
const RETRY_WAITS_MS = [500, 1500];

// One request: the text, or why it failed and whether another try can help.
async function getOnce(url: string, get: HttpGet): Promise<{ text: string } | { failure: string; retry: boolean }> {
  try {
    const { status, data } = await get(url);
    if (status >= 200 && status < 300) return { text: data };
    // A 404 is final: the file is not at that ref.
    return { failure: `HTTP ${status}`, retry: status === 429 || status >= 500 };
  } catch (error) {
    // No answer at all (a reset, a timeout, DNS).
    return { failure: error instanceof Error ? error.message : String(error), retry: true };
  }
}

/** The file's text, or null when it did not fetch. Never throws. */
export async function fetchFileContent(
  url: string,
  { get = httpGet, wait = sleep }: { get?: HttpGet; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<string | null> {
  let result = await getOnce(url, get);
  for (const ms of RETRY_WAITS_MS) {
    if ('text' in result || !result.retry) break;
    await wait(ms);
    result = await getOnce(url, get);
  }
  if ('text' in result) return result.text;
  console.error(`Failed to fetch ${url}: ${result.failure}`);
  return null;
}

export function deriveEditUrlFromSourceUrl(sourceUrl: string): string {
  let editUrl = sourceUrl.replace('https://raw.githubusercontent.com/', 'https://github.com/');

  // Handle refs/heads patterns first
  if (editUrl.includes('/refs/heads/main/')) {
    editUrl = editUrl.replace('/refs/heads/main/', '/edit/main/');
  } else if (editUrl.includes('/refs/heads/master/')) {
    editUrl = editUrl.replace('/refs/heads/master/', '/edit/master/');
  } else {
    // Handle direct main/master patterns only if no refs/heads pattern was found
    editUrl = editUrl.replace(/\/main\//, '/edit/main/');
    editUrl = editUrl.replace(/\/master\//, '/edit/master/');
  }

  return editUrl;
}

export function replaceRelativeLinks(content: string, sourceBaseUrl: string): string {
  const linkRegex = /\[([^\]]+)\]\(([^)]+)\)|<img([^>]*?)src=([^"'\s>]+|['"][^'"]*['"])([^>]*?)\/?>/g;
  
  function convertGitHubBlobToRaw(url: string): string {
    // Convert GitHub blob URLs to raw URLs for direct access
    if (url.includes('github.com') && url.includes('/blob/')) {
      return url.replace('github.com', 'raw.githubusercontent.com').replace('/blob/', '/');
    }
    return url;
  }
  
  // Replace both markdown-style links and img src attributes with absolute links
  const updatedContent = content.replace(
    linkRegex,
    (match, text, markdownLink, imgAttrs, imgSrc, imgRest) => {
      if (markdownLink) {
        // CommonMark allows the destination in angle brackets, so that it can hold spaces: ![a](<my chart.png>).
        // Unwrap it, or new URL() encodes the brackets into the path (%3Cmy%20chart.png%3E).
        const destination: string = markdownLink.match(/^<([^<>\n]*)>$/)?.[1] ?? markdownLink;
        const isImage = /\.(png|jpe?g|gif|svg)$/i.test(destination);
        if (
          destination.startsWith("http") ||
          destination.startsWith("#") ||
          destination.startsWith("mailto:")
        ) {
          // Convert GitHub blob URLs to raw URLs for images
          if (destination.includes('github.com') && destination.includes('/blob/') && isImage) {
            return `[${text}](${convertGitHubBlobToRaw(destination)})`;
          }
          return match;
        }
        // Convert markdown-style relative link to absolute link. A blob URL serves an HTML page, so an image
        // gets the raw URL.
        const absoluteUrl = new URL(destination, sourceBaseUrl).href;
        return `[${text}](${isImage ? convertGitHubBlobToRaw(absoluteUrl) : absoluteUrl})`;
      } else if (imgSrc) {
        // Remove quotes if they exist
        let cleanSrc = imgSrc.replace(/^['"]|['"]$/g, '');
        
        // Fix malformed URLs with spaces and query parameters
        cleanSrc = cleanSrc
          .replace(/\s+/g, '') // Remove all spaces
          .replace(/\?.*$/, ''); // Remove query parameters that might be malformed
        
        if (cleanSrc.startsWith("http") || cleanSrc.startsWith("data:")) {
          // Convert GitHub blob URLs to raw URLs for direct image access
          const finalSrc = convertGitHubBlobToRaw(cleanSrc);
          const cleanAttrs = `${imgAttrs ?? ''} ${imgRest ?? ''}`.replace(/\s+/g, ' ').trim();
          return `<img${cleanAttrs ? ' ' + cleanAttrs : ''} src="${finalSrc}" />`;
        }
        // Convert img src attribute relative link to absolute link, and properly close the tag as self-closing
        try {
          const absoluteUrl = new URL(cleanSrc, sourceBaseUrl).href;
          const finalSrc = convertGitHubBlobToRaw(absoluteUrl);
          const cleanAttrs = `${imgAttrs ?? ''} ${imgRest ?? ''}`.replace(/\s+/g, ' ').trim();
          return `<img${cleanAttrs ? ' ' + cleanAttrs : ''} src="${finalSrc}" />`;
        } catch (error) {
          // If URL construction fails, return original match
          console.warn(`Failed to process img src: ${cleanSrc}`);
          return match;
        }
      }
      return match;
    }
  );
  return updatedContent;
}

export async function updateGitignore(fileConfigs: Pick<FileConfig, 'outputPath'>[]): Promise<void> {
  const gitignorePath = '.gitignore';
  const remoteContentComment = '# Remote content output paths';

  let gitignoreContent = '';
  try {
    gitignoreContent = fs.readFileSync(gitignorePath, 'utf-8');
  } catch (error) {
    console.log('No .gitignore file found, creating new one');
  }

  const outputPaths = fileConfigs.map(config => config.outputPath);
  const existingLines = gitignoreContent.split('\n');

  // Find where the remote content section starts and ends
  const commentIndex = existingLines.findIndex(line => line.trim() === remoteContentComment);
  let insertIndex = existingLines.length;
  let remoteContentEndIndex = existingLines.length;

  if (commentIndex !== -1) {
    // Find the end of the remote content section (next comment or empty line)
    remoteContentEndIndex = existingLines.findIndex((line, index) =>
      index > commentIndex && (line.trim().startsWith('#') || line.trim() === '')
    );
    if (remoteContentEndIndex === -1) {
      remoteContentEndIndex = existingLines.length;
    }
    insertIndex = commentIndex;
  }

  // Extract existing remote content paths
  const existingRemotePaths = commentIndex !== -1
    ? existingLines.slice(commentIndex + 1, remoteContentEndIndex).filter(line => line.trim() && !line.startsWith('#'))
    : [];

  // Find missing paths
  const missingPaths = outputPaths.filter(path => !existingRemotePaths.includes(path));

  if (missingPaths.length === 0) {
    console.log('All output paths already exist in .gitignore');
    return;
  }

  // Prepare the new remote content section
  const newRemoteSection = [
    '',
    remoteContentComment,
    ...outputPaths.sort()
  ];

  // Rebuild the .gitignore content
  const beforeSection = commentIndex !== -1 ? existingLines.slice(0, insertIndex) : existingLines;
  const afterSection = commentIndex !== -1 ? existingLines.slice(remoteContentEndIndex) : [];

  const newGitignoreContent = [
    ...beforeSection,
    ...newRemoteSection,
    ...afterSection
  ].join('\n');

  fs.writeFileSync(gitignorePath, newGitignoreContent);
  console.log(`Updated .gitignore with ${missingPaths.length} new remote content paths`);
  missingPaths.forEach(path => console.log(`  Added: ${path}`));
}

const FENCE = /^\s*(```|~~~)/;

function headingSlug(heading: string): string {
  return heading.trim().toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
}

// Each line with whether it is inside a fenced code block, so "#" comments in code are not taken for headings.
function linesWithFences(content: string): { line: string; code: boolean }[] {
  let inFence = false;
  return content.split('\n').map((line) => {
    const fence = FENCE.test(line);
    if (fence) inFence = !inFence;
    return { line, code: inFence || fence };
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The blob URL a page links to for an embedded file: the file's name in the embed's folder.
function embeddedFileUrl(embedContentUrl: string, embedSourceUrl: string): string {
  return new URL(path.basename(new URL(embedSourceUrl).pathname), new URL('.', embedContentUrl)).href;
}

/**
 * Replaces the body of the page's first `##` section that links to the embedded file with the sections of the
 * embedded file (from its first `##` heading on, one level deeper), and points the page's links to the embedded
 * file at the embedded headings.
 */
export function embedSections(
  content: string,
  embedded: string,
  meta: { contentUrl: string; embedContentUrl: string; embedSourceUrl: string },
): string {
  const embedDir = new URL('.', meta.embedContentUrl).href;
  const embeddedPage = escapeRegExp(embeddedFileUrl(meta.embedContentUrl, meta.embedSourceUrl));
  const linksToEmbedded = new RegExp(`\\]\\(${embeddedPage}(#[^)]*)?\\)`);

  const lines = linesWithFences(replaceRelativeLinks(content, new URL('.', meta.contentUrl).href));
  const isSection = ({ line, code }: { line: string; code: boolean }) => !code && /^##\s/.test(line);
  const sectionEnd = (start: number) => {
    const next = lines.findIndex((l, i) => i > start && isSection(l));
    return next === -1 ? lines.length : next;
  };
  const start = lines.findIndex(
    (l, i) => isSection(l) && lines.slice(i + 1, sectionEnd(i)).some(({ line }) => linksToEmbedded.test(line)),
  );
  if (start === -1) return content;

  const embeddedLines = linesWithFences(replaceRelativeLinks(embedded, embedDir));
  const first = embeddedLines.findIndex(isSection);
  if (first === -1) return content;
  const body = embeddedLines
    .slice(first)
    .map(({ line, code }) => (!code && /^#{2,5}\s/.test(line) ? `#${line}` : line))
    .join('\n')
    .trim();

  const page = [
    ...lines.slice(0, start + 1).map(({ line }) => line),
    '',
    body,
    '',
    ...lines.slice(sectionEnd(start)).map(({ line }) => line),
  ].join('\n');

  return page
    .replace(new RegExp(`\\]\\(${embeddedPage}(#[^)]+)\\)`, 'g'), ']($1)')
    .replace(new RegExp(`\\]\\(${embeddedPage}\\)`, 'g'), `](#${headingSlug(lines[start].line.replace(/^##\s+/, ''))})`);
}

/**
 * Embeds each file the page links to (see embedSections), and fetches no file the page does not link to. An embed
 * that does not fetch leaves the page as it is, with a warning, and its URL goes in missingEmbeds: the page is
 * published without it and the run goes on.
 */
export async function applyEmbeds(
  content: string,
  fileConfig: FileConfig,
  fetchText: (url: string) => Promise<string | null> = fetchFileContent,
): Promise<{ content: string; missingEmbeds: string[] }> {
  const pageDir = new URL('.', fileConfig.contentUrl).href;
  let page = content;
  const missingEmbeds: string[] = [];
  for (const embed of fileConfig.embeds ?? []) {
    if (!pageLinksTo(page, pageDir, embeddedFileUrl(embed.contentUrl, embed.sourceUrl))) continue;
    const embedded = await fetchText(embed.sourceUrl);
    if (!embedded) {
      console.warn(`⚠️ ${fileConfig.outputPath} is published without ${embed.sourceUrl}, which did not fetch`);
      missingEmbeds.push(embed.sourceUrl);
      continue;
    }
    page = embedSections(page, embedded, {
      contentUrl: fileConfig.contentUrl,
      embedContentUrl: embed.contentUrl,
      embedSourceUrl: embed.sourceUrl,
    });
  }
  return { content: page, missingEmbeds };
}

/**
 * The page of one remote file, formatted with its section's parser when it has one. Writes nothing, so a caller can
 * render several pages before it writes any. Throws when the parser does (a link that does not resolve).
 */
export function renderPage(fileConfig: FileConfig, content: string, parser?: SectionParser): string {
  const transformedContent =
    parser && fileConfig.contentUrl
      ? parser(content, {
          title: fileConfig.title,
          description: fileConfig.description,
          sourceBaseUrl: new URL('.', fileConfig.contentUrl).href,
          editUrl:
            fileConfig.editUrl ??
            (fileConfig.sourceUrl ? deriveEditUrlFromSourceUrl(fileConfig.sourceUrl) : undefined),
          release: fileConfig.release,
        })
      : content;

  // Every remote file gets the dead-link rewrites, also the generated release notes that skip the parser.
  return rewriteMovedLinks(transformedContent);
}

/** Writes a rendered page at its output path. */
export function savePage(outputPath: string, page: string): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, page);
  console.log(`Processed and saved: ${outputPath}`);
}

/** Formats one remote file with its section's parser, when it has one, and writes its page. */
function writePage(fileConfig: FileConfig, content: string, parser?: SectionParser): void {
  savePage(fileConfig.outputPath, renderPage(fileConfig, content, parser));
}

/**
 * Writes the page of one remote file. Returns false when no page was written: the source gave no content. A parser
 * error throws (processSection in ./sections.mts leaves that page out).
 */
export async function processFile(
  fileConfig: FileConfig,
  parser?: SectionParser,
  fetchText: (url: string) => Promise<string | null> = fetchFileContent,
): Promise<boolean> {
  // A generated page (the release notes) brings its content and skips the parser.
  if (fileConfig.content) {
    writePage(fileConfig, fileConfig.content);
    return true;
  }
  const fetched = await fetchText(fileConfig.sourceUrl);
  if (!fetched) return false;
  // A missing embed only warns here: the pages with embeds are pinned, and processPinnedDocs
  // (utils/remote-content/pinned.mts) counts them.
  const { content } = await applyEmbeds(fetched, fileConfig, fetchText);
  writePage(fileConfig, content, parser);
  return true;
}

// A page left out, or published without an embed, never fails a Vercel build: a move in another repo must not block
// a deploy. Under GitHub Actions (the nightly link check, .github/workflows/link-check.yml) the sync fails instead, so
// the move is reported within a day. REMOTE_CONTENT_STRICT=1 does the same locally.
export function leftOutExitCode(count: number, env: Record<string, string | undefined>): 0 | 1 {
  return count > 0 && (env.GITHUB_ACTIONS === 'true' || env.REMOTE_CONTENT_STRICT === '1') ? 1 : 0;
} 