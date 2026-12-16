// @vitest-environment happy-dom
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
// eslint-disable-next-line import/no-relative-packages
import decorate from '../blocks/search/search.js';

const row = (n, extra = {}) => ({
  path: `/articles/page-${n}`,
  title: `Page ${n}`,
  keywords: 'article',
  date: '2025-01-01',
  ...extra,
});
const configRow = (key, value) => `<div><div>${key}</div><div>${value}</div></div>`;

function blockWith(config = {}) {
  document.body.innerHTML = `<div class="search">${Object.entries({
    searchbar: 'enabled', limit: '2', ...config,
  }).map(([key, value]) => configRow(key, value)).join('')}</div>`;
  return document.querySelector('.search');
}

function mockIndex(rows) {
  const offsets = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const params = new URL(url, 'http://localhost').searchParams;
    const offset = Number(params.get('offset'));
    offsets.push(offset);
    return {
      ok: true,
      json: async () => ({ data: rows.slice(offset, offset + 500), total: rows.length }),
    };
  }));
  return offsets;
}

function submit(block, query) {
  block.querySelector('input[name="q"]').value = query;
  block.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
}

function select(block, selector, value) {
  const input = block.querySelector(selector);
  if (input.type === 'checkbox') input.checked = value;
  else input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const titles = (block) => [...block.querySelectorAll('h3')].map((el) => el.textContent);

beforeEach(() => {
  window.history.replaceState({}, '', '/search');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('search index coverage and pagination', () => {
  it('finds query and filter matches across 10,000 rows, without a trailing request', async () => {
    const rows = Array.from({ length: 10000 }, (_, n) => row(n));
    rows[9997] = row(9997, { title: 'Needle one', keywords: 'article, premium' });
    rows[9998] = row(9998, { title: 'Needle two', keywords: 'article, premium' });
    rows[9999] = row(9999, { title: 'Needle three', keywords: 'article, premium' });
    const offsets = mockIndex(rows);
    window.history.replaceState({}, '', '/search?q=needle');
    const block = blockWith({ Category: 'premium' });
    await decorate(block);
    expect(offsets).toEqual(Array.from({ length: 20 }, (_, n) => n * 500));
    expect(titles(block)).toEqual(['Needle one', 'Needle two']);
    expect(block.querySelector('.search-status').textContent).toContain('2 of 3');
    expect(block.querySelector('.search-filter-item label').textContent).toBe('premium (3)');
    select(block, 'input[data-group="category"]', true);
    block.querySelector('.search-load-more').click();
    await vi.waitFor(() => expect(titles(block)).toHaveLength(3));
    expect(block.querySelector('.search-load-more').classList).toContain('search-load-more-hidden');
    expect(offsets).toHaveLength(20);
  });

  it.each([0, 1, 2, 3, 500, 501])('handles %i rows and exact page boundaries', async (count) => {
    const offsets = mockIndex(Array.from({ length: count }, (_, n) => row(n)));
    const block = blockWith();
    await decorate(block);
    expect(titles(block)).toHaveLength(Math.min(2, count));
    expect(block.querySelector('.search-load-more').classList.contains('search-load-more-hidden')).toBe(count <= 2);
    expect(block.querySelector('.search-empty').hidden).toBe(count > 0);
    expect(offsets).toHaveLength(Math.max(1, Math.ceil(count / 500)));
    expect(block.querySelector('.search-status').textContent).toContain(`of ${count}`);
  });

  it('deduplicates normalized paths across batches and preserves base restrictions', async () => {
    const rows = Array.from({ length: 500 }, (_, n) => row(n));
    rows.push(
      row(0, { path: 'articles/page-0' }),
      row(501, { keywords: 'other' }),
      row(502, { keywords: 'article, private' }),
      row(503, { robots: 'noindex' }),
      row(504, { title: '' }),
      row(505),
    );
    mockIndex(rows);
    const block = blockWith({ keywords: 'article', 'excluded-keywords': 'private', limit: '1000' });
    await decorate(block);
    expect(titles(block)).toHaveLength(501);
    expect(titles(block).at(-1)).toBe('Page 505');
  });

  it.each(['-2', '0', 'NaN', '2junk', '1.5'])('uses the default for invalid limit %s', async (limit) => {
    mockIndex(Array.from({ length: 20 }, (_, n) => row(n)));
    const block = blockWith({ limit });
    await decorate(block);
    expect(titles(block)).toHaveLength(15);
  });
});

describe('search interactions', () => {
  it('combines OR within / AND between groups and keeps counts query/base-only', async () => {
    mockIndex([
      row(1, { keywords: 'article, premium', template: 'guide' }),
      row(2, { keywords: 'article, free', template: 'guide' }),
      row(3, { keywords: 'article, premium', template: 'event' }),
    ]);
    const block = blockWith({ Category: 'premium, free', Type: 'guide, event' });
    await decorate(block);
    select(block, 'input[value="premium"]', true);
    select(block, 'input[value="guide"]', true);
    expect(titles(block)).toEqual(['Page 1']);
    select(block, 'input[value="free"]', true);
    expect(titles(block)).toEqual(['Page 1', 'Page 2']);
    expect(block.querySelector('label[for$="-event"]').textContent).toBe('event (1)');
    submit(block, 'page 3');
    expect(titles(block)).toEqual([]);
    expect(block.querySelector('input[value="guide"]').disabled).toBe(false);
    select(block, 'input[value="guide"]', false);
    expect(titles(block)).toEqual(['Page 3']);
  });

  it.each(['premium, https://example.com, free', '<p>premium</p><p>https://example.com</p><p>free</p>'])(
    'removes URL options from scalar and array configuration: %s',
    async (Category) => {
      mockIndex([]);
      const block = blockWith({ Category });
      await decorate(block);
      expect([...block.querySelectorAll('input[data-group]')].map((el) => el.value)).toEqual(['premium', 'free']);
    },
  );

  it('sorts by the valid displayed date, not lastModified, in both layouts', async () => {
    mockIndex([
      row(1, { date: 'invalid', publisheddate: '2024-01-01T12:00:00Z', lastModified: '2026-01-01' }),
      row(2, { date: '1735689600', lastModified: '2020-01-01' }),
    ]);
    const block = blockWith({ view: 'list', Category: 'article' });
    await decorate(block);
    expect(titles(block)).toEqual(['Page 2', 'Page 1']);
    expect(block.querySelectorAll('.search-result-date')[1].textContent).toContain('2024');
    select(block, 'select', 'oldest');
    expect(titles(block)).toEqual(['Page 1', 'Page 2']);
    expect(block.querySelector('.search-result.is-list')).toBeTruthy();
  });

  it('updates q without removing other URL parameters and reuses the loaded index', async () => {
    const offsets = mockIndex([row(1), row(2)]);
    window.history.replaceState({}, '', '/search?keep=yes#results');
    const block = blockWith();
    await decorate(block);
    submit(block, '  page 2  ');
    expect(titles(block)).toEqual(['Page 2']);
    expect(window.location.search).toBe('?keep=yes&q=page+2');
    submit(block, '');
    expect(window.location.search).toBe('?keep=yes');
    expect(window.location.hash).toBe('#results');
    expect(offsets).toEqual([0]);
  });

  it('keeps one sequential scan and renders the latest query/filter/sort while loading', async () => {
    const rows = Array.from({ length: 501 }, (_, n) => row(n));
    rows[500] = row(500, { title: 'Latest needle', keywords: 'article, premium' });
    let release;
    const offsets = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset'));
      offsets.push(offset);
      if (offset === 500) await new Promise((resolve) => { release = resolve; });
      return {
        ok: true, json: async () => ({ data: rows.slice(offset, offset + 500), total: 501 }),
      };
    }));
    const block = blockWith({ Category: 'article, premium' });
    const done = decorate(block);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(titles(block)).toHaveLength(2);
    expect(block.querySelector('.search-status').textContent).toMatch(/provisional/i);
    expect(block.querySelector('.search-status').textContent).not.toContain('Showing all');
    block.querySelector('.search-load-more').click();
    expect(titles(block)).toHaveLength(4);
    submit(block, 'old query');
    submit(block, 'needle');
    select(block, 'input[value="premium"]', true);
    select(block, 'select', 'oldest');
    expect(titles(block)).toEqual([]);
    release();
    await done;
    expect(titles(block)).toEqual(['Latest needle']);
    expect(offsets).toEqual([0, 500]);
    expect(block.querySelector('.search-status').textContent).not.toMatch(/provisional/i);
  });

  it('reports an index failure, preserves partial results, and retries the failed offset', async () => {
    const rows = Array.from({ length: 501 }, (_, n) => row(n));
    let fail = true;
    const offsets = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset'));
      offsets.push(offset);
      if (offset === 500 && fail) return { ok: false, status: 503 };
      return {
        ok: true, json: async () => ({ data: rows.slice(offset, offset + 500), total: 501 }),
      };
    }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const block = blockWith();
    await decorate(block);
    expect(block.querySelector('[role="alert"]').textContent).toMatch(/could not/i);
    expect(block.querySelector('.search-status').textContent).toMatch(/incomplete/i);
    expect(titles(block)).toHaveLength(2);
    fail = false;
    block.querySelector('.search-retry').click();
    await vi.waitFor(() => expect(block.querySelector('.search-status').textContent).toContain('of 501'));
    expect(block.querySelector('[role="alert"]').hidden).toBe(true);
    expect(offsets).toEqual([0, 500, 500]);
    expect(block.querySelector('.search-status').textContent).toContain('of 501');
  });

  it('does not present a failed initial request as an empty successful search', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const block = blockWith();
    await expect(decorate(block)).resolves.toBeUndefined();
    expect(block.querySelector('[role="alert"]').hidden).toBe(false);
    expect(block.querySelector('.search-empty').hidden).toBe(true);
    expect(block.querySelector('.search-retry').hidden).toBe(false);
  });

  it.each([
    async () => { throw new Error('Network unavailable'); },
    async () => ({ ok: true, json: async () => { throw new SyntaxError('Invalid JSON'); } }),
    async () => ({ ok: true, json: async () => ({}) }),
    async () => ({ ok: true, json: async () => ({ data: [], total: 500 }) }),
  ])('surfaces network, malformed, and incomplete index responses', async (fetch) => {
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const block = blockWith();
    await decorate(block);
    expect(block.querySelector('[role="alert"]').hidden).toBe(false);
    expect(block.querySelector('.search-empty').hidden).toBe(true);
  });
});
