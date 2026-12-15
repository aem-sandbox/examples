/**
 * Locales the site serves, keyed by URL prefix. `lang` is set on <html>.
 *
 * - '' is the root locale (pages without a prefix). Leave it out when the site has no
 *   content at the root, e.g. when every language lives under a prefix such as /en.
 * - `fallback` names the locale to try next when a fragment is missing, e.g.
 *   '/ch/fr': { lang: 'fr-CH', fallback: '/fr' }. Without it the next try is the root.
 */
export const LOCALES = {
  '': { lang: 'en' },
  '/de': { lang: 'de' },
  '/es': { lang: 'es' },
  '/fr': { lang: 'fr' },
  '/ja': { lang: 'ja' },
  '/zh': { lang: 'zh' },
  '/hi': { lang: 'hi' },
};

/** Hash on a fragment link that loads exactly the authored path, without localizing it. */
export const DNT_HASH = '#_dnt';

/**
 * The longest locale prefix that `path` starts with ('' if none).
 * @param {string} path URL pathname
 * @param {Object} [locales]
 * @returns {string}
 */
export function matchLocalePrefix(path, locales = LOCALES) {
  return Object.keys(locales)
    .filter((prefix) => prefix && (path === prefix || path.startsWith(`${prefix}/`)))
    .sort((a, b) => b.length - a.length)[0] || '';
}

/**
 * The locale of a page, from its URL pathname.
 * @param {string} [pathname] Defaults to the current page
 * @param {Object} [locales]
 * @returns {{ prefix: string, lang: string }}
 */
export function getLocale(pathname = window.location.pathname, locales = LOCALES) {
  const prefix = matchLocalePrefix(pathname, locales);
  return { prefix, ...(locales[prefix] || locales[''] || { lang: 'en' }) };
}

/**
 * The paths to try, in order, for a fragment referenced on the current page.
 *
 * `/fragments/nav` on a /de page gives ['/de/fragments/nav', '/fragments/nav'].
 * A link that already carries the page's locale (`/de/fragments/nav` on /de) gives the
 * same list. A link to another locale, or one ending in #_dnt, is loaded as authored.
 * @param {string} path Fragment path, may include a hash
 * @param {Object} [locales]
 * @returns {string[]}
 */
export function getFragmentPaths(path, locales = LOCALES) {
  const { pathname, hash } = new URL(path, window.location.href);
  if (hash === DNT_HASH) return [pathname];

  const { prefix } = getLocale(window.location.pathname, locales);
  const authored = matchLocalePrefix(pathname, locales);
  if (authored && authored !== prefix) return [pathname];
  const rest = pathname.slice(authored.length) || '/';

  const paths = [];
  let current = prefix;
  while (current !== undefined && !paths.includes(`${current}${rest}`)) {
    if (current === '' && !('' in locales)) break;
    paths.push(`${current}${rest}`);
    current = current === '' ? undefined : (locales[current]?.fallback ?? '');
  }
  return paths.length ? paths : [pathname];
}

/**
 * Resolves `./media_` image references in a fragment against the path it loaded from,
 * so they don't resolve against the page URL. Keeps `srcset` width/density descriptors.
 * @param {Element} root Container holding the fragment markup
 * @param {string} fragmentPath Path the fragment was loaded from, e.g. '/de/nav'
 */
export function resolveFragmentMedia(root, fragmentPath) {
  const base = new URL(fragmentPath, window.location.href);
  const resolve = (url) => new URL(url, base).href;
  root.querySelectorAll('img[src^="./media_"]').forEach((img) => {
    img.setAttribute('src', resolve(img.getAttribute('src')));
  });
  root.querySelectorAll('source[srcset*="./media_"]').forEach((source) => {
    // candidates are separated by a comma plus whitespace; URLs may contain commas
    const srcset = source.getAttribute('srcset').split(/,\s+/).map((candidate) => {
      const [url, ...descriptors] = candidate.trim().split(/\s+/);
      return [resolve(url), ...descriptors].join(' ');
    });
    source.setAttribute('srcset', srcset.join(', '));
  });
}

/**
 * Fetches the first `.plain.html` of a fragment that exists for the current locale.
 * Moves on to the next path only on 404, so a server error is not hidden by fallback.
 * Only fetches from the page's own origin.
 * @param {string} path Fragment path, may include #_dnt
 * @returns {Promise<{ resp: Response, path: string } | null>}
 */
export async function fetchLocalizedFragment(path) {
  // eslint-disable-next-line no-restricted-syntax
  for (const candidate of getFragmentPaths(path)) {
    // a normalised path such as '/a/..//host/x' must not turn into another origin
    const url = new URL(`${candidate}.plain.html`, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    // eslint-disable-next-line no-await-in-loop
    const resp = await fetch(url.href);
    if (resp.ok) return { resp, path: candidate };
    if (resp.status !== 404) return null;
  }
  return null;
}
