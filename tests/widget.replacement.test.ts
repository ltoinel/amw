/**
 * @jest-environment jsdom
 *
 * Cards whose product Amazon does not know (src/widgets/widget.js): a replacement takes the spot.
 */

type Api = { destroy(): void; setApiConfig(config: Record<string, unknown>): void };
const win = window as unknown as { AmwWidget: Api };
const fetchMock = jest.fn();
const sendBeacon = jest.fn();
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); };

const productOf = (asin: string) => ({
  asin, title: `Produit ${asin}`, url: `https://www.amazon.fr/dp/${asin}`, image: 'https://m.media-amazon.com/x.jpg', price: '9,99 €', timestamp: Date.now(),
});
const urls = () => fetchMock.mock.calls.map(([url]) => url as string);
const captions = () => Array.from(document.querySelectorAll('.amw-widget-caption')).map(node => node.textContent);
const cards = () => Array.from(document.querySelectorAll('.amw-widget')) as HTMLElement[];

/** Products by id, and the replacements by slot; anything else is a 404. */
function serve(known: string[], bySlot: (string | number)[]) {
  fetchMock.mockImplementation((url: string) => {
    const query = new URL(url).searchParams;
    const id = query.get('id');
    const found = id ? (known.includes(id) ? id : 404) : bySlot[Number(query.get('slot') ?? 0)] ?? 404;
    return Promise.resolve(typeof found === 'number'
      ? { ok: false, status: found, json: () => Promise.resolve({}) }
      : { ok: true, status: 200, json: () => Promise.resolve(productOf(found)) });
  });
}

async function load(html: string) {
  document.body.innerHTML = html;
  jest.isolateModules(() => { require('../src/widgets/widget.js'); });
  win.AmwWidget.setApiConfig({ retryAttempts: 1 });
  await settle();
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
  sendBeacon.mockReset().mockReturnValue(true);
  Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true, writable: true });
  delete (window as unknown as { IntersectionObserver?: unknown }).IntersectionObserver;
  window.sessionStorage.clear();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  win.AmwWidget.destroy();
  jest.restoreAllMocks();
});

describe('replacement of a product Amazon does not know', () => {
  it('shows the product of the page, and asks for it as a replacement', async () => {
    serve([], ['B0REPLACE1']);
    await load('<div class="amw" id="B00GONE001"></div>');

    expect(captions()).toEqual(['Produit B0REPLACE1']);
    expect(cards()[0].hidden).toBe(false);
    expect(cards()[0].getAttribute('data-amw-replacement')).toBe('B00GONE001');
    expect(urls()[1]).toMatch(/\?page=[a-f0-9]{32}&replacement=1$/);
  });

  it('counts clicks and views for the product displayed', async () => {
    serve([], ['B0REPLACE1']);
    await load('<div class="amw" id="B00GONE001"></div>');
    document.querySelector('.amw-widget-main-link')!.dispatchEvent(new MouseEvent('click', { cancelable: true }));
    win.AmwWidget.destroy();

    const beacons = sendBeacon.mock.calls.map(([url]) => url as string);
    expect(beacons.some(url => url.includes('/click?id=B0REPLACE1'))).toBe(true);
    expect(beacons.some(url => url.includes('/view?ids=B0REPLACE1'))).toBe(true);
    expect(beacons.join()).not.toContain('B00GONE001');
  });

  it('gives different products to several missing cards, even with the same id', async () => {
    serve([], ['B0REPLACE1', 'B0REPLACE2']);
    await load('<div class="amw" id="B00GONE001"></div><div class="amw" id="B00GONE001"></div>');
    expect(captions().sort()).toEqual(['Produit B0REPLACE1', 'Produit B0REPLACE2']);
  });

  it('skips a product another card of the page shows', async () => {
    serve(['B0PRESENT1'], ['B0PRESENT1', 'B0REPLACE2']);
    await load('<div class="amw" id="B0PRESENT1"></div><div class="amw" id="B00GONE001"></div>');
    expect(captions()).toEqual(['Produit B0PRESENT1', 'Produit B0REPLACE2']);
  });

  it('leaves the ranks of the automatic cards to them', async () => {
    serve([], ['B0AUTO0001', 'B0AUTO0002', 'B0REPLACE3']);
    await load('<div class="amw"></div><div class="amw" data-amw-slot="1"></div><div class="amw" id="B00GONE001"></div>');
    expect(captions()).toEqual(['Produit B0AUTO0001', 'Produit B0AUTO0002', 'Produit B0REPLACE3']);
  });

  it('hides the card when the replacement fails, rather than showing an error', async () => {
    serve([], [503]);
    await load('<div class="amw" id="B00GONE001"></div>');
    expect(cards()[0].hidden).toBe(true);
    expect(document.querySelector('.amw-widget-error')).toBeNull();
  });

  it('keeps the replacement of a page shown again without reloading the script', async () => {
    serve([], ['B0REPLACE1', 'B0REPLACE2']);
    await load('<div class="amw" id="B00GONE001"></div>');
    // A single-page application: the article leaves the page, then comes back with new elements
    for (let visit = 0; visit < 12; visit++) {
      document.body.innerHTML = '';
      await settle();
      document.body.innerHTML = '<div class="amw" id="B00GONE001"></div>';
      await settle();
    }

    expect(captions()).toEqual(['Produit B0REPLACE1']);
    expect(cards()[0].hidden).toBe(false);
    // Asked once: the next visits read the rank of the card from the session cache
    expect(urls().filter(url => url.includes('replacement=1'))).toHaveLength(1);
  });

  it('skips a banner another replaced card of the page shows', async () => {
    const banner = { custom: true, id: 'promo', title: 'Notre guide', image: 'https://www.geeek.org/guide.jpg', url: 'https://www.geeek.org/guide/' };
    fetchMock.mockImplementation((url: string) => {
      const query = new URL(url).searchParams;
      if (query.get('id')) return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
      const body = Number(query.get('slot') ?? 0) < 2 ? banner : productOf('B0REPLACE3');
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    });
    await load('<div class="amw" id="B00GONE001"></div><div class="amw" id="B00GONE002"></div>');
    expect(captions().sort()).toEqual(['Notre guide', 'Produit B0REPLACE3']);
  });

  it('stops after the last slot when every candidate is already on the page', async () => {
    serve(['B0PRESENT1'], Array(10).fill('B0PRESENT1'));
    await load('<div class="amw" id="B0PRESENT1"></div><div class="amw" id="B00GONE001"></div>');
    expect(urls().filter(url => url.includes('replacement=1'))).toHaveLength(10);
    expect(cards()[1].hidden).toBe(true);
  });
});
