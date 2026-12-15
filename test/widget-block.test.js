// @vitest-environment happy-dom
import {
  describe, it, afterEach, expect, vi,
} from 'vitest';
// The block lives in the root package; this test package reaches it by relative path.
// eslint-disable-next-line import/no-relative-packages
import decorate from '../blocks/widget/widget.js';

function page(href) {
  document.body.innerHTML = `<main><div class="section widget-container"><div class="widget-wrapper">
    <div class="widget block"><div><div><a href="${href}">${href}</a></div></div></div>
  </div></div></main>`;
  return document.querySelector('.widget');
}

describe('widget block', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads the widget HTML and applies its name, query params and section classes', async () => {
    const requested = [];
    vi.stubGlobal('fetch', async (url) => {
      requested.push(String(url));
      return { ok: true, text: async () => '<p class="greeting">Hello</p>' };
    });
    // the widget's own JS module cannot be imported in this harness; decorate logs and goes on
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const widget = page('http://localhost:3000/widgets/promo/lead-gen.html?campaign=spring');
    await decorate(widget);

    expect(requested[0]).toMatch(/\/widgets\/promo\/lead-gen\.html$/);
    expect(widget.classList.contains('lead-gen')).toBe(true);
    expect(widget.classList.contains('block')).toBe(false);
    expect(widget.dataset.campaign).toBe('spring');
    expect(widget.querySelector('.greeting').textContent).toBe('Hello');
    expect(document.querySelector('.lead-gen-wrapper')).not.toBeNull();
    expect(document.querySelector('.lead-gen-container')).not.toBeNull();
  });
});
