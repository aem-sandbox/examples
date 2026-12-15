// @vitest-environment happy-dom
import {
  describe, it, beforeEach, afterEach, expect, vi,
} from 'vitest';
// The block lives in the root package; this test package reaches it by relative path.
// eslint-disable-next-line import/no-relative-packages
import decorate from '../blocks/fragment/fragment.js';

// scripts.js runs the whole page load on import; the fragment block only needs decorateMain,
// which here just marks the top-level divs as sections, as the real one does.
vi.mock('../scripts/scripts.js', () => ({
  decorateMain: (main) => {
    main.querySelectorAll(':scope > div').forEach((div) => div.classList.add('section'));
  },
}));
vi.mock('../scripts/aem.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadSections: async () => {},
}));

const FRAGMENT_HTML = '<div><p>Fragment one</p></div><div><p>Fragment two</p></div>';

function page(sectionInner) {
  document.body.innerHTML = `<main><div class="section">${sectionInner}</div></main>`;
  return document.querySelector('.fragment');
}

const fragmentBlock = '<div class="fragment-wrapper"><div class="fragment"><div><div><a href="/fragments/promo">/fragments/promo</a></div></div></div></div>';

describe('fragment block', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => FRAGMENT_HTML }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('replaces its section with the fragment sections when it is the only child', async () => {
    await decorate(page(fragmentBlock));

    const sections = [...document.querySelectorAll('main > .section')];
    expect(sections.map((s) => s.textContent)).toEqual(['Fragment one', 'Fragment two']);
    expect(document.querySelector('.fragment, .fragment-wrapper')).toBeNull();
  });

  it('flattens fragment content in place when the section has other content', async () => {
    await decorate(page(`<div class="default-content-wrapper"><p>Before</p></div>${fragmentBlock}<div class="default-content-wrapper"><p>After</p></div>`));

    const sections = document.querySelectorAll('main > .section');
    expect(sections).toHaveLength(1);
    expect(sections[0].textContent).toBe('BeforeFragment oneFragment twoAfter');
    expect(document.querySelector('.fragment, .fragment-wrapper, .section .section')).toBeNull();
  });

  it('leaves the block in place when the fragment cannot be loaded', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    const block = page(fragmentBlock);
    await decorate(block);

    expect(block.isConnected).toBe(true);
  });
});
