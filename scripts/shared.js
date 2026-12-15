import { getMetadata } from './aem.js';

/**
 * A page opts into gated content with `<meta name="gated" content="true">`.
 * Same signal the CDN gating worker looks for; author preview uses it too.
 * @returns {boolean}
 */
export function isGatedPage() {
  return String(getMetadata('gated') || '').trim().toLowerCase() === 'true';
}

/** Shared utilities for query-index driven blocks. */

export function createTag(tag, attributes = {}, content = null) {
  const el = document.createElement(tag);
  Object.entries(attributes).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    el.setAttribute(key, String(value));
  });
  if (content !== null && content !== undefined) {
    if (Array.isArray(content)) {
      content.forEach((item) => {
        if (item != null) el.append(item);
      });
    } else {
      el.append(content);
    }
  }
  return el;
}

/**
 * Resolve document vs shadow-root context for blocks that attach global UI.
 * @param {Element} block
 * @returns {{
 *   root: Document|ShadowRoot,
 *   body: HTMLElement,
 *   eventRoot: Document|ShadowRoot,
 *   isEmbed: boolean
 * }}
 */
export function getBlockContext(block) {
  const root = block.getRootNode();
  const isEmbed = root !== document;
  return {
    root,
    body: isEmbed ? root.querySelector('body') : document.body,
    eventRoot: isEmbed ? root : document,
    isEmbed,
  };
}

export const QUERY_INDEX_PAGE_SIZE = 500;

function toTimestamp(value) {
  const normalized = String(value ?? '').trim();
  if (!normalized) return NaN;
  const numeric = /^[0-9]+(?:\.[0-9]+)?$/.test(normalized);
  const number = Number(normalized);
  const timestamp = numeric
    ? number * (number < 1e12 ? 1000 : 1)
    : Date.parse(normalized);
  const date = new Date(timestamp);
  return date.getFullYear() >= 1970 ? date.getTime() : NaN;
}

export function formatDate(dateValue) {
  const timestamp = toTimestamp(dateValue);
  if (!Number.isFinite(timestamp)) return '';

  return new Date(timestamp).toLocaleString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function normalizePath(path = '') {
  if (!path) return '#';
  return path.startsWith('/') ? path : `/${path}`;
}

export function parseKeywords(raw) {
  if (raw == null || raw === '') return [];
  const values = Array.isArray(raw) ? raw : [raw];
  return values
    .flatMap((value) => String(value).split(','))
    .map((keyword) => keyword.trim().toLowerCase())
    .filter(Boolean);
}

/** Skip utility / noindex rows from query-index driven blocks. */
export function isQueryableRow(row) {
  if (!row?.path || !row?.title) return false;
  const robots = String(row.robots || '').toLowerCase();
  return !robots.includes('noindex');
}

function firstValidTimestamp(values) {
  return values.map(toTimestamp).find(Number.isFinite) ?? 0;
}

/** Last change in milliseconds, falling back to the first valid authored date. */
export function getContentTimestamp(entry = {}) {
  return firstValidTimestamp([entry.lastModified, entry.date, entry.publisheddate]);
}

/**
 * The authored publication date, in the order a card renders it. Sort with this
 * wherever the same row shows its date, so the order matches what the reader sees.
 */
export function getPublishedTimestamp(entry = {}) {
  return firstValidTimestamp([entry.date, entry.publisheddate, entry.lastModified]);
}

/**
 * One page of query-index rows plus the row count the index reports, so a caller
 * walking the whole index can stop on the last full page instead of asking for a
 * page past the end.
 * @returns {Promise<{data: Object[], total: number}>}
 */
export async function fetchQueryIndexBatch(offset, limit, baseUrl = '') {
  const path = `/query-index.json?offset=${offset}&limit=${limit}`;
  const url = baseUrl ? `${String(baseUrl).replace(/\/+$/, '')}${path}` : path;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Query index request failed: ${resp.status}`);
  const json = await resp.json();
  if (!Array.isArray(json?.data)) throw new Error('Invalid query index data');
  return { data: json.data, total: Number(json.total) || 0 };
}

export async function fetchQueryIndexPage(offset, limit, baseUrl = '') {
  const { data } = await fetchQueryIndexBatch(offset, limit, baseUrl);
  return data;
}

/**
 * Fetches `{ metadata: { schemaName, title }, data }` from a Structured Content delivery
 * endpoint, e.g. https://da-sc.adobeaem.workers.dev/live/{org}/{repo}/{path}. Returns null on
 * any failure so the caller can decide what an empty/missing record looks like.
 *
 * We call this origin directly for now. Production usage should proxy
 * `da-sc.adobeaem.workers.dev` through your own CDN in front of it.
 * @param {string} url
 * @returns {Promise<Object|null>}
 */
export async function fetchStructuredContent(url) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Structured content request failed: ${resp.status}`);
    return await resp.json();
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('Structured content: failed to load', url, e);
    return null;
  }
}

/** A block whose only authored content is a URL: a link, or bare text if unlinked. */
export function getBlockSourceUrl(block) {
  const link = block.querySelector('a');
  return link ? link.getAttribute('href') : block.textContent.trim();
}
