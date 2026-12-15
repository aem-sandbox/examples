// @vitest-environment happy-dom
import {
  describe, it, afterEach, expect, vi,
} from 'vitest';
// The module lives in the root package; this test package reaches it by relative path.
/* eslint-disable import/no-relative-packages */
import {
  getLocale, getFragmentPaths, fetchLocalizedFragment, resolveFragmentMedia,
} from '../scripts/locale.js';
/* eslint-enable import/no-relative-packages */

const LOCALES = {
  '': { lang: 'en' },
  '/de': { lang: 'de' },
  '/fr': { lang: 'fr' },
  '/ch/fr': { lang: 'fr-CH', fallback: '/fr' },
  '/de-ch': { lang: 'de-CH', fallback: '/de' },
};

function onPage(pathname) {
  window.happyDOM.setURL(`http://localhost:3000${pathname}`);
}

describe('getLocale', () => {
  it('matches a prefix followed by a slash', () => {
    expect(getLocale('/de/products/x', LOCALES)).toEqual({ prefix: '/de', lang: 'de' });
  });

  it('matches the bare locale home without a trailing slash', () => {
    expect(getLocale('/de', LOCALES).prefix).toBe('/de');
  });

  it('does not match a prefix that is only the start of a segment', () => {
    expect(getLocale('/designs/x', LOCALES).prefix).toBe('');
  });

  it('prefers the longest prefix', () => {
    expect(getLocale('/ch/fr/x', LOCALES)).toEqual({ prefix: '/ch/fr', lang: 'fr-CH', fallback: '/fr' });
    expect(getLocale('/de-ch/x', LOCALES).prefix).toBe('/de-ch');
  });

  it('uses the root locale elsewhere', () => {
    expect(getLocale('/products/x', LOCALES)).toEqual({ prefix: '', lang: 'en' });
  });
});

describe('getFragmentPaths', () => {
  it('tries the page locale, then the root', () => {
    onPage('/de/products/x');
    expect(getFragmentPaths('/fragments/promo', LOCALES)).toEqual(['/de/fragments/promo', '/fragments/promo']);
  });

  it('only tries the root on a root page', () => {
    onPage('/products/x');
    expect(getFragmentPaths('/fragments/promo', LOCALES)).toEqual(['/fragments/promo']);
  });

  it('follows a regional fallback chain', () => {
    onPage('/ch/fr/x');
    expect(getFragmentPaths('/fragments/promo', LOCALES))
      .toEqual(['/ch/fr/fragments/promo', '/fr/fragments/promo', '/fragments/promo']);
  });

  it('does not double the prefix when the link already has the page locale', () => {
    onPage('/de/x');
    expect(getFragmentPaths('/de/fragments/promo', LOCALES)).toEqual(['/de/fragments/promo', '/fragments/promo']);
  });

  it('loads a link to another locale as authored', () => {
    onPage('/de/x');
    expect(getFragmentPaths('/fr/fragments/promo', LOCALES)).toEqual(['/fr/fragments/promo']);
  });

  it('loads #_dnt links exactly as authored', () => {
    onPage('/de/x');
    expect(getFragmentPaths('/fragments/legal#_dnt', LOCALES)).toEqual(['/fragments/legal']);
  });

  it('ignores other hashes', () => {
    onPage('/de/x');
    expect(getFragmentPaths('/fragments/promo#top', LOCALES)).toEqual(['/de/fragments/promo', '/fragments/promo']);
  });

  it('never falls back to the root when the site has no root locale', () => {
    const noRoot = { '/en': { lang: 'en' }, '/de': { lang: 'de', fallback: '/en' } };
    onPage('/de/x');
    expect(getFragmentPaths('/fragments/promo', noRoot)).toEqual(['/de/fragments/promo', '/en/fragments/promo']);
  });

  it('stops on a fallback cycle', () => {
    const cycle = { '': { lang: 'en' }, '/a': { lang: 'a', fallback: '/b' }, '/b': { lang: 'b', fallback: '/a' } };
    onPage('/a/x');
    expect(getFragmentPaths('/fragments/promo', cycle)).toEqual(['/a/fragments/promo', '/b/fragments/promo']);
  });
});

describe('fetchLocalizedFragment', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function serve(statusByPath) {
    const requested = [];
    vi.stubGlobal('fetch', async (href) => {
      const url = new URL(href, window.location.href);
      requested.push(url.origin === window.location.origin ? url.pathname : url.href);
      const status = statusByPath[url.pathname] || 404;
      return { ok: status === 200, status };
    });
    return requested;
  }

  it('returns the localized fragment when it exists', async () => {
    onPage('/de/x');
    const requested = serve({ '/de/fragments/nav.plain.html': 200 });
    const { path } = await fetchLocalizedFragment('/fragments/nav');
    expect(path).toBe('/de/fragments/nav');
    expect(requested).toEqual(['/de/fragments/nav.plain.html']);
  });

  it('falls back to the root on 404', async () => {
    onPage('/de/x');
    serve({ '/fragments/nav.plain.html': 200 });
    const { path } = await fetchLocalizedFragment('/fragments/nav');
    expect(path).toBe('/fragments/nav');
  });

  it('does not fall back on a server error', async () => {
    onPage('/de/x');
    const requested = serve({ '/de/fragments/nav.plain.html': 503, '/fragments/nav.plain.html': 200 });
    expect(await fetchLocalizedFragment('/fragments/nav')).toBeNull();
    expect(requested).toEqual(['/de/fragments/nav.plain.html']);
  });

  it('never fetches from another origin, even after path normalisation', async () => {
    onPage('/de/x');
    const requested = serve({});
    expect(await fetchLocalizedFragment('/a/..//attacker.example/payload#_dnt')).toBeNull();
    expect(await fetchLocalizedFragment('/a/..//attacker.example/payload')).toBeNull();
    expect(requested.filter((u) => !u.startsWith('/'))).toEqual([]);
  });

  it('returns null when no path exists', async () => {
    onPage('/de/x');
    serve({});
    expect(await fetchLocalizedFragment('/fragments/nav')).toBeNull();
  });
});

describe('resolveFragmentMedia', () => {
  it('resolves media against the fragment path, keeping srcset descriptors', () => {
    onPage('/de/products/detail');
    const root = document.createElement('div');
    root.innerHTML = '<picture><source srcset="./media_a.webp?width=750 750w, ./media_b.webp?width=2000 2000w"><img src="./media_a.png"></picture><img src="https://cdn.example/x.png">';
    resolveFragmentMedia(root, '/de/nav');

    expect(root.querySelector('picture img').getAttribute('src')).toBe('http://localhost:3000/de/media_a.png');
    expect(root.querySelector('source').getAttribute('srcset'))
      .toBe('http://localhost:3000/de/media_a.webp?width=750 750w, http://localhost:3000/de/media_b.webp?width=2000 2000w');
    expect(root.querySelectorAll('img')[1].getAttribute('src')).toBe('https://cdn.example/x.png');
  });

  it('keeps commas inside srcset URLs', () => {
    onPage('/de/x');
    const root = document.createElement('div');
    root.innerHTML = '<picture><source srcset="./media_a.webp?crop=0,0,100,100 1x"></picture>';
    resolveFragmentMedia(root, '/de/nav');
    expect(root.querySelector('source').getAttribute('srcset')).toBe('http://localhost:3000/de/media_a.webp?crop=0,0,100,100 1x');
  });
});
