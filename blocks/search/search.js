import { readBlockConfig, toClassName } from '../../scripts/aem.js';
import {
  createTag,
  fetchQueryIndexBatch,
  formatDate,
  getPublishedTimestamp,
  isQueryableRow,
  normalizePath,
  parseKeywords,
  QUERY_INDEX_PAGE_SIZE,
} from '../../scripts/shared.js';

const DEFAULT_LIMIT = 15;
/** Config keys consumed as block settings; all other config rows become filter facets. */
const SETTING_KEYS = new Set(['view', 'keywords', 'excluded-keywords', 'searchbar', 'limit']);

function parseFilterOptions(value) {
  return (Array.isArray(value) ? value : [value])
    .flatMap((v) => String(v || '').split(','))
    .map((v) => v.trim())
    .filter((v) => v && !/^https?:\/\//i.test(v));
}

function parseFilterGroupsFromConfig(config) {
  return Object.entries(config)
    .filter(([key]) => !SETTING_KEYS.has(key))
    .map(([key, value]) => {
      const options = parseFilterOptions(value)
        .map((v) => ({ key: toClassName(v), label: v, match: v.toLowerCase() }));
      if (!options.length) return null;
      const label = key.charAt(0).toUpperCase() + key.slice(1).replace(/-/g, ' ');
      return { key, label, options };
    })
    .filter(Boolean);
}

function getGroupMatches(row, group) {
  if (group.key === 'type') {
    const template = String(row.template || '').toLowerCase();
    return group.options
      .filter((opt) => template === opt.match)
      .map((opt) => opt.key);
  }
  const rowKeywords = parseKeywords(row.keywords ?? '').map((k) => k.toLowerCase());
  const pathParts = normalizePath(row.path).split('/').filter(Boolean).map((p) => p.toLowerCase());
  return group.options
    .filter((opt) => {
      if (rowKeywords.some((rk) => rk === opt.match || rk.includes(opt.match))) return true;
      return pathParts.some((part) => part === opt.match || part.includes(opt.match));
    })
    .map((opt) => opt.key);
}

function rowMatchesFilterGroups(row, selectedByGroup, filterGroups) {
  return filterGroups.every((group) => {
    const selected = selectedByGroup.get(group.key) || [];
    if (!selected.length) return true;
    const values = getGroupMatches(row, group);
    return selected.some((v) => values.includes(v));
  });
}

function getSelectedByGroupFromBlock(block, filterGroups) {
  const map = new Map();
  filterGroups.forEach((group) => {
    const inputs = block.querySelectorAll(`input[data-group="${group.key}"]:checked`);
    map.set(group.key, [...inputs].map((i) => i.value));
  });
  return map;
}

function matchesKeywords(row, keywords) {
  if (!keywords.length) return true;
  const rowKeywords = parseKeywords(row.keywords ?? '');
  return keywords.some((k) => rowKeywords.some((rk) => rk === k || rk.includes(k)));
}

function matchesExcluded(row, excluded) {
  if (!excluded.length) return false;
  const rowKeywords = parseKeywords(row.keywords ?? '');
  return excluded.some((k) => rowKeywords.some((rk) => rk === k || rk.includes(k)));
}

function matchesQuery(row, query) {
  if (!query) return true;
  const text = [row.title, row.description, row.path, row.keywords ?? '']
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => text.includes(term));
}

function isMatch(row, keywords, excluded) {
  return (
    isQueryableRow(row)
    && matchesKeywords(row, keywords)
    && !matchesExcluded(row, excluded)
  );
}

async function fetchMatchingRows(state, keywords, excluded, onBatch) {
  while (state.hasMore) {
    // Keep loading: later batches may contain matches or newer results.
    // Queries and filters reuse these rows instead of fetching them again.
    // eslint-disable-next-line no-await-in-loop
    const { data: batch, total } = await fetchQueryIndexBatch(state.offset, QUERY_INDEX_PAGE_SIZE);
    if (!Array.isArray(batch)) throw new Error('Invalid query index data');
    if (!batch.length && total > state.offset) throw new Error('Query index ended before its reported total');
    state.offset += batch.length;
    state.hasMore = batch.length > 0 && (total > 0
      ? state.offset < total
      : batch.length === QUERY_INDEX_PAGE_SIZE);
    batch
      .filter((row) => isMatch(row, keywords, excluded))
      .forEach((row) => {
        const path = normalizePath(row.path);
        if (!state.pathSet.has(path)) {
          state.pathSet.add(path);
          state.rows.push(row);
        }
      });
    onBatch();
  }
}

function buildResultItem(row, view, filterGroups) {
  const href = normalizePath(row.path);
  const link = createTag('a', { href, class: 'search-result-link' });
  if (view === 'cards') {
    link.append(createTag('div', { class: 'search-result-strip' }));
  }
  const content = createTag('div', { class: 'search-result-content' });
  content.append(createTag('h3', {}, row.title || href));
  if (row.description) {
    content.append(createTag('p', { class: 'search-result-description' }, row.description));
  }
  const author = row.author || row.authors || row.byline || '';
  const date = [row.date, row.publisheddate, row.lastModified].map(formatDate).find(Boolean);
  if (author || date) {
    const meta = createTag('p', { class: 'search-result-meta' });
    if (author) meta.append(createTag('span', { class: 'search-result-author' }, String(author)));
    if (author && date) meta.append(createTag('span', { class: 'search-result-meta-sep' }, ' • '));
    if (date) meta.append(createTag('span', { class: 'search-result-date' }, date));
    content.append(meta);
  }
  link.append(content);
  const li = createTag('li', { class: `search-result ${view === 'cards' ? 'is-card' : 'is-list'}` }, link);
  li.dataset.time = String(getPublishedTimestamp(row));
  if (filterGroups?.length) {
    filterGroups.forEach((group) => {
      const values = getGroupMatches(row, group);
      li.setAttribute(`data-filter-${group.key}`, values.join(','));
    });
  }
  return li;
}

function sortByDate(rows, order) {
  const out = [...rows];
  out.sort((a, b) => {
    const ta = getPublishedTimestamp(a);
    const tb = getPublishedTimestamp(b);
    return order === 'oldest' ? ta - tb : tb - ta;
  });
  return out;
}

function buildFilterSidebar(filterGroups, listId, idPrefix, sortSelectId) {
  const panelId = `${idPrefix}-filters-panel`;
  const aside = createTag('aside', {
    class: 'search-filters',
    role: 'region',
    'aria-label': 'Filter results',
  });

  const toggle = createTag('button', {
    type: 'button',
    class: 'search-filters-toggle',
    'aria-expanded': 'false',
    'aria-controls': panelId,
  }, 'Filters');
  aside.append(toggle);

  const panel = createTag('div', {
    id: panelId,
    class: 'search-filters-panel',
  });

  const sortWrap = createTag('div', { class: 'search-filters-sort' });
  sortWrap.append(createTag('label', { for: sortSelectId }, 'Sort by'));
  const select = createTag('select', { id: sortSelectId, name: 'search-sort', 'aria-controls': listId });
  select.append(
    createTag('option', { value: 'newest' }, 'Newest'),
    createTag('option', { value: 'oldest' }, 'Oldest'),
  );
  sortWrap.append(select);
  panel.append(sortWrap);

  const list = createTag('div', { class: 'search-filter-list' });
  filterGroups.forEach((group) => {
    const groupEl = createTag('div', { class: 'search-filter-group' });
    groupEl.append(createTag('p', { class: 'search-filter-group-title' }, group.label));
    group.options.forEach((option) => {
      const id = `${idPrefix}-${group.key}-${option.key}`;
      const input = createTag('input', {
        id,
        type: 'checkbox',
        name: `search-filter-${group.key}`,
        'data-group': group.key,
        value: option.key,
        'aria-controls': listId,
      });
      const labelEl = createTag('label', { for: id }, `${option.label} (0)`);
      groupEl.append(createTag('div', { class: 'search-filter-item' }, [input, labelEl]));
    });
    list.append(groupEl);
  });
  panel.append(list);
  aside.append(panel);

  toggle.addEventListener('click', () => {
    const expanded = aside.classList.toggle('is-expanded');
    toggle.setAttribute('aria-expanded', String(expanded));
  });

  return { aside, sortSelect: select };
}

function updateFilterCounts(block, filterGroups, rows) {
  const groupCounts = new Map(
    filterGroups.map((g) => [g.key, new Map(g.options.map((o) => [o.key, 0]))]),
  );
  rows.forEach((row) => {
    filterGroups.forEach((group) => {
      getGroupMatches(row, group).forEach((value) => {
        const m = groupCounts.get(group.key);
        if (m) m.set(value, (m.get(value) || 0) + 1);
      });
    });
  });
  const labelMap = new Map(
    filterGroups.map((g) => [g.key, new Map(g.options.map((o) => [o.key, o.label]))]),
  );
  block.querySelectorAll('input[data-group]').forEach((input) => {
    const groupKey = input.dataset.group;
    const count = groupCounts.get(groupKey)?.get(input.value) || 0;
    input.disabled = count === 0 && !input.checked;
    const label = block.querySelector(`label[for="${input.id}"]`);
    if (label) label.textContent = `${labelMap.get(groupKey)?.get(input.value) || input.value} (${count})`;
  });
}

export default async function decorate(block) {
  const config = readBlockConfig(block);
  const viewRaw = Array.isArray(config.view) ? config.view[0] : config.view;
  const view = String(viewRaw || 'cards').trim().toLowerCase() === 'list' ? 'list' : 'cards';
  const keywords = parseKeywords(config.keywords);
  const excluded = parseKeywords(config['excluded-keywords']);
  const searchBarRaw = Array.isArray(config.searchbar) ? config.searchbar[0] : config.searchbar;
  const searchBarEnabled = String(searchBarRaw || '').trim().toLowerCase() === 'enabled';
  const rawLimit = Array.isArray(config.limit) ? config.limit[0] : config.limit;
  const limit = Number(String(rawLimit ?? '').trim());
  const pageSize = Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_LIMIT;
  const filterGroups = parseFilterGroupsFromConfig(config);
  const initialQuery = (new URLSearchParams(window.location.search).get('q') || '').trim();

  const state = {
    offset: 0,
    hasMore: true,
    rows: [],
    pathSet: new Set(),
    displayCount: pageSize,
    query: initialQuery,
    sort: 'newest',
    loading: false,
    error: null,
  };

  block.textContent = '';
  const listId = `search-list-${Date.now()}`;
  const idPrefix = `search-${Date.now()}`;
  const sortSelectId = `search-sort-${Date.now()}`;

  const controls = createTag('div', { class: 'search-controls' });
  const resultsWrap = createTag('div', { class: 'search-results-wrap' });
  const status = createTag('p', { class: 'search-status', role: 'status', 'aria-live': 'polite' });
  const list = createTag('ul', { class: `search-results search-results-${view}`, id: listId });
  const empty = createTag('p', { class: 'search-empty', hidden: true }, 'No matching results.');
  const error = createTag('p', { class: 'search-error', role: 'alert', hidden: true });
  const retry = createTag('button', {
    type: 'button', class: 'search-retry button primary', hidden: true,
  }, 'Try again');
  const loadMore = createTag('button', {
    type: 'button',
    class: 'search-load-more search-load-more-hidden button primary',
  }, 'Load More');
  resultsWrap.append(status, error, retry, list, loadMore, empty);

  function render() {
    const queryRows = state.rows.filter((row) => matchesQuery(row, state.query));
    const selectedByGroup = getSelectedByGroupFromBlock(block, filterGroups);
    const filtered = queryRows
      .filter((row) => rowMatchesFilterGroups(row, selectedByGroup, filterGroups));
    updateFilterCounts(block, filterGroups, queryRows);
    const visible = sortByDate(filtered, state.sort).slice(0, state.displayCount);

    // Keep existing result links (and keyboard focus) when a batch changes only the counts.
    const paths = visible.map((row) => normalizePath(row.path));
    const currentPaths = [...list.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    if (paths.length !== currentPaths.length || paths.some((path, i) => path !== currentPaths[i])) {
      list.replaceChildren(...visible.map((row) => buildResultItem(row, view, filterGroups)));
    }

    empty.hidden = visible.length > 0 || state.hasMore;
    error.hidden = !state.error;
    error.textContent = state.error
      ? 'Search could not finish loading. Results and counts are incomplete. Try again.'
      : '';
    retry.hidden = !state.error;

    const selectedCount = [...selectedByGroup.values()]
      .reduce((sum, values) => sum + values.length, 0);
    const queryLabel = state.query ? ` for "${state.query}"` : '';
    const filterLabel = selectedCount
      ? ` with ${selectedCount} selected ${selectedCount === 1 ? 'filter' : 'filters'}` : '';
    const progress = state.loading
      ? ' Searching index; counts and order are provisional and may change.'
      : '';
    const incomplete = state.error ? ' Index incomplete.' : '';
    status.textContent = `Showing ${visible.length} of ${filtered.length} results${queryLabel}${filterLabel}.${progress}${incomplete}`;
    loadMore.classList.toggle('search-load-more-hidden', visible.length >= filtered.length);
  }

  async function loadIndex() {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    render();
    try {
      await fetchMatchingRows(state, keywords, excluded, render);
    } catch (e) {
      state.error = e;
      // eslint-disable-next-line no-console
      console.error('Search: failed to load query index', e);
    } finally {
      state.loading = false;
      render();
    }
  }

  if (searchBarEnabled) {
    const form = createTag('form', { class: 'search-query-form', role: 'search', 'aria-label': 'Search content' });
    const input = createTag('input', {
      type: 'search',
      name: 'q',
      value: state.query,
      placeholder: 'Search',
      'aria-label': 'Search',
    });
    form.append(input, createTag('button', { type: 'submit', class: 'button primary' }, 'Search'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      state.query = input.value.trim();
      state.displayCount = pageSize;
      const url = new URL(window.location.href);
      if (state.query) url.searchParams.set('q', state.query);
      else url.searchParams.delete('q');
      window.history.replaceState({}, '', url);
      render();
    });
    controls.append(form);
  }

  if (filterGroups.length > 0) {
    const { aside } = buildFilterSidebar(filterGroups, listId, idPrefix, sortSelectId);
    aside.addEventListener('change', (event) => {
      if (event.target.name === 'search-sort') state.sort = event.target.value;
      else if (event.target.matches('input[data-group]')) state.displayCount = pageSize;
      else return;
      render();
    });
    const layout = createTag('div', { class: 'search-layout' });
    layout.append(aside, resultsWrap);
    block.append(controls, layout);
  } else {
    const sortLabel = createTag('label', { class: 'search-sort-label', for: sortSelectId }, 'Sort');
    const sortSelect = createTag('select', { id: sortSelectId, name: 'search-sort' }, [
      createTag('option', { value: 'newest' }, 'Newest'),
      createTag('option', { value: 'oldest' }, 'Oldest'),
    ]);
    sortLabel.append(sortSelect);
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      render();
    });
    controls.append(sortLabel);
    block.append(controls, resultsWrap);
  }

  loadMore.addEventListener('click', () => {
    state.displayCount += pageSize;
    render();
  });

  retry.addEventListener('click', loadIndex);
  // Wait for the full index so counts and sorting are complete when search appears.
  // EDS keeps this section hidden until decoration finishes, including on slow connections.
  await loadIndex();
}
