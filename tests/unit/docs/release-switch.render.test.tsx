import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ReleaseSwitch } from '@/components/docs-book/release-switch';
import type { ReleaseInfo } from '@/lib/docs/release';

const render = (release: ReleaseInfo, pageUrl: string) =>
  renderToStaticMarkup(createElement(ReleaseSwitch, { release, pageUrl }));

/** The opening tag of the element that carries `marker`. */
const tagWith = (html: string, marker: string) =>
  html.slice(html.lastIndexOf('<', html.indexOf(marker)), html.indexOf('>', html.indexOf(marker)) + 1);

/** Each link in reading order: its text, where it goes, and whether it is the page shown. */
const links = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map(([, attributes, text]) => ({
    text,
    href: /href="([^"]*)"/.exec(attributes)?.[1],
    current: attributes.includes('aria-current="page"'),
  }));

describe('ReleaseSwitch', () => {
  it('shows a note with no link when Mainnet and Fuji run the same release', () => {
    const html = render({ product: 'AvalancheGo', version: 'v1.15.4', network: 'mainnet' }, '/docs/rpcs/p-chain');
    const note = tagWith(html, 'role="note"');
    expect(note).toMatch(/^<p /);
    expect(note).toContain('aria-label="Release"');
    expect(html.match(/role="note"/g)).toHaveLength(1);
    expect(html).toContain('>AvalancheGo v1.15.4 · Mainnet and Fuji</p>');
    expect(links(html)).toEqual([]);
  });

  it('names the ICM Relayer on the relayer page', () => {
    const html = render(
      { product: 'ICM Relayer', version: 'v1.8.4', network: 'mainnet' },
      '/docs/cross-chain/avalanche-warp-messaging/run-relayer',
    );
    expect(html).toContain('>ICM Relayer v1.8.4 · Mainnet and Fuji</p>');
  });

  it('links both releases on a Fuji copy, with Fuji as the page shown', () => {
    const html = render(
      {
        product: 'AvalancheGo',
        version: 'v1.16.0-fuji',
        network: 'fuji',
        other: { url: '/docs/rpcs/p-chain', version: 'v1.15.4' },
      },
      '/docs/fuji/rpcs/p-chain',
    );
    const group = tagWith(html, 'role="group"');
    expect(group).toMatch(/^<div /);
    expect(group).toContain('aria-label="Release"');
    expect(html).not.toContain('role="note"');
    expect(links(html)).toEqual([
      { text: 'Mainnet v1.15.4', href: '/docs/rpcs/p-chain', current: false },
      { text: 'Fuji v1.16.0-fuji', href: '/docs/fuji/rpcs/p-chain', current: true },
    ]);
  });

  it('keeps Mainnet first on the Mainnet page, as the page shown', () => {
    const html = render(
      {
        product: 'AvalancheGo',
        version: 'v1.15.4',
        network: 'mainnet',
        other: { url: '/docs/fuji/rpcs/p-chain', version: 'v1.16.0-fuji' },
      },
      '/docs/rpcs/p-chain',
    );
    expect(links(html)).toEqual([
      { text: 'Mainnet v1.15.4', href: '/docs/rpcs/p-chain', current: true },
      { text: 'Fuji v1.16.0-fuji', href: '/docs/fuji/rpcs/p-chain', current: false },
    ]);
  });
});
