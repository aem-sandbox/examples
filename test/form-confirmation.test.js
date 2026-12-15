// @vitest-environment happy-dom
import {
  describe, it, beforeEach, afterEach, expect, vi,
} from 'vitest';
// The block lives in the root package; this test package reaches it by relative path.
// eslint-disable-next-line import/no-relative-packages
import decorate from '../blocks/form/form.js';

// The thank-you page loads through the fragment block's loader, which imports scripts.js;
// that module runs the whole page load on import, so stub what the loader needs.
vi.mock('../scripts/scripts.js', () => ({
  decorateMain: (main) => {
    main.querySelectorAll(':scope > div').forEach((div) => div.classList.add('section'));
  },
}));
vi.mock('../scripts/aem.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadSections: async () => {},
}));

const SOURCE = 'https://forms.example/forms/contact-us.json';
const SUBMIT = 'https://forms.example/contact-us/';
const FIELDS = [
  {
    field: 'Name', type: 'text', label: 'Name', required: 'TRUE',
  },
  { field: 'submit', type: 'submit', label: 'Send' },
  { field: '', type: 'confirmation', label: '/forms/thanks' },
];

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('form block confirmation', () => {
  let block;

  beforeEach(() => {
    // build the form as soon as the block is observed
    function MockObserver(cb) {
      this.observe = (target) => cb([{ isIntersecting: true, target }], this);
      this.disconnect = () => {};
      this.unobserve = () => {};
    }
    vi.stubGlobal('IntersectionObserver', MockObserver);
    vi.stubGlobal('fetch', async (url, opts) => {
      const href = String(url).replace(window.location.origin, '');
      if (href === SOURCE) return { ok: true, json: async () => ({ data: FIELDS }) };
      if (href === SUBMIT && opts?.method === 'POST') return { ok: true, text: async () => '' };
      if (href === '/forms/thanks.plain.html') return { ok: true, text: async () => '<div><p>Thank you.</p></div>' };
      return { ok: false, status: 404, text: async () => '' };
    });
    document.body.innerHTML = `<main><div class="section"><div class="form-wrapper"><div class="form block">
      <div><div><a href="${SOURCE}">${SOURCE}</a></div></div>
      <div><div><a href="${SUBMIT}">${SUBMIT}</a></div></div>
    </div></div></div></main>`;
    block = document.querySelector('.form');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('replaces the form with the confirmation fragment after a successful submit', async () => {
    decorate(block);
    await flush();
    const form = block.querySelector('form');
    form.querySelector('input[name="name"]').value = 'Test';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(block.querySelector('form')).toBeNull());

    expect(block.querySelector('.section').textContent).toBe('Thank you.');
    expect(document.querySelectorAll('main > .section')).toHaveLength(1);
    expect(document.querySelector('[hidden]')).toBeNull();
  });
});
