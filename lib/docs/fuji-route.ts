/**
 * The path of the Mainnet page that a Fuji copy (/docs/fuji/...) mirrors, so the copy gets its page's docs section and
 * sidebar. Any other path is returned as it is.
 */
export function toMainDocsPath(pathname: string): string {
  return pathname.replace(/^\/docs\/fuji(?=\/|$)/, '/docs');
}
