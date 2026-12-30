import { describe, expect, it } from 'vitest';
import { isPhone } from '@/lib/console/phone';

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0';

describe('isPhone', () => {
  it.each([
    ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, true],
    [
      'the in-app browser of a wallet on Android',
      'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) MetaMaskMobile',
      5,
      true,
    ],
    ['an iPad, which says that it is a Mac', mac, 5, true],
    ['a Mac', mac, 0, false],
    ['a Windows laptop with a touch screen', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, false],
  ])('%s', (_, userAgent, maxTouchPoints, phone) => {
    expect(isPhone({ userAgent, maxTouchPoints })).toBe(phone);
  });

  it('is false on the server', () => {
    expect(isPhone({ userAgent: 'Node.js/24', maxTouchPoints: 0 })).toBe(false);
  });
});
