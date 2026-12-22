/** What the Console says on a phone or a tablet, wherever it would ask for a wallet. */
export const USE_A_COMPUTER =
  'Open this page on a computer. The Console does not connect to wallets on phones or tablets.';

/** True on a phone or a tablet. An iPad says that it is a Mac, but a Mac has no touch screen. */
export function isPhone(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = globalThis.navigator,
): boolean {
  if (!nav?.userAgent) return false;
  if (/iPhone|iPad|iPod|Android/i.test(nav.userAgent)) return true;
  return nav.userAgent.includes('Macintosh') && nav.maxTouchPoints > 1;
}
