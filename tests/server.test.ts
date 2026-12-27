/**
 * HTTP-level tests of the real Express application built by AmwServer,
 * with the Amazon SDK, Redis and the logger replaced by mocks.
 */

import request from 'supertest';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import {
  loadModules,
  createLoggerMock,
  createRedisMock,
  createAmazonItem,
  createProjectDir,
  createTempDir,
} from './helpers/mocks';

const mockLogger = createLoggerMock();
const mockRedis = createRedisMock();
const mockRedisConstructor = jest.fn();
const mockGetItems = jest.fn();
const mockSearchItems = jest.fn();

jest.mock('../src/utils/logger', () => ({
  getLogger: () => mockLogger,
  createRequestLogger: () => [(_req: unknown, _res: unknown, next: () => void) => next()],
}));

jest.mock('ioredis', () => {
  const Redis = jest.fn().mockImplementation((options) => {
    mockRedisConstructor(options);
    return mockRedis;
  });
  return { __esModule: true, default: Redis, Redis };
});

jest.mock('amazon-creators-api', () => ({
  ApiClient: jest.fn().mockImplementation(() => ({})),
  TypedDefaultApi: jest.fn().mockImplementation(() => ({
    getItems: mockGetItems,
    searchItems: mockSearchItems,
  })),
  GetItemsRequestContent: jest.fn().mockImplementation((partnerTag, itemIds) => ({ partnerTag, itemIds })),
  SearchItemsRequestContent: jest.fn().mockImplementation(() => ({})),
  GetItemsResource: { constructFromObject: (value: string) => value },
  SearchItemsResource: { constructFromObject: (value: string) => value },
  Condition: { constructFromObject: (value: string) => value },
}));

function createApp(overrides: Record<string, unknown> = {}) {
  const { AmwServer } = loadModules(overrides);
  return new AmwServer().getApp();
}

// The first load compiles and instruments the whole server: under coverage and a full parallel
// run it can outlast the timeout of whichever test comes first
beforeAll(() => {
  createApp();
}, 60000);

beforeEach(() => {
  // clearMocks only resets calls, so restore the default behaviours explicitly
  mockRedis.status = 'ready';
  mockRedis.get.mockResolvedValue(null);
  mockRedis.set.mockResolvedValue('OK');
  mockRedis.exists.mockResolvedValue(0);
  mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });
  mockSearchItems.mockResolvedValue({ searchResult: { items: [createAmazonItem()] } });
});

describe('GET /product parameter validation', () => {
  const app = () => createApp();

  it.each([
    ['no parameter', ''],
    ['an empty id', '?id='],
    ['a blank id', '?id=%20%20'],
    ['a keyword emptied by sanitization', '?keyword=%22%27%0A'],
  ])('rejects %s with 400', async (_label, query) => {
    const res = await request(app()).get(`/amw/product${query}`);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: 'Validation Error',
      message: 'Missing required parameter: id, keyword or page',
    });
    expect(mockGetItems).not.toHaveBeenCalled();
  });

  it.each([
    ['id', '?id=a&id=b', 'Parameter id must be a string'],
    ['keyword', '?keyword=a&keyword=b', 'Parameter keyword must be a string'],
  ])('rejects a repeated %s parameter (array) with 400', async (_name, query, message) => {
    const res = await request(app()).get(`/amw/product${query}`);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
  });

  it.each([
    ['longer than 10 characters', 'B084DN3XVNX'],
    ['in lowercase', 'b084dn3xvn'],
    ['with HTML characters', 'B0%3Cs%3E4DN3X'],
    ['with a control character', 'B084DN3XV%0A'],
  ])('rejects an id %s', async (_label, id) => {
    const res = await request(app()).get(`/amw/product?id=${id}`);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Parameter id must be an ASIN (10 uppercase letters or digits)');
    expect(mockGetItems).not.toHaveBeenCalled();
  });

  it('rejects a keyword longer than 100 characters', async () => {
    const res = await request(app()).get(`/amw/product?keyword=${'a'.repeat(101)}`);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Keyword too long (max 100 characters)');
  });

  it('accepts a keyword at the maximum length', async () => {
    const res = await request(app()).get(`/amw/product?keyword=${'a'.repeat(100)}`);

    expect(res.status).toBe(200);
  });

  it('trims the id before querying Amazon', async () => {
    const res = await request(app()).get('/amw/product?id=%20B084DN3XVN%20');

    expect(res.status).toBe(200);
    expect(mockGetItems.mock.calls[0][1].itemIds).toEqual(['B084DN3XVN']);
  });

  it('strips control characters, quotes and angle brackets from the keyword before querying Amazon', async () => {
    const res = await request(app()).get('/amw/product?keyword=%20ar%3Cscript%3Eduino%22%0A');

    expect(res.status).toBe(200);
    expect(mockSearchItems.mock.calls[0][1].keywords).toBe('arscriptduino');
  });
});

describe('GET /product without cache', () => {
  it('returns the product mapped from GetItems when searching by id', async () => {
    const res = await request(createApp()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      asin: 'B084DN3XVN',
      title: 'Arduino Uno R3',
      brand: 'Arduino',
      image: 'https://m.media-amazon.com/images/I/arduino.jpg',
      url: 'https://www.amazon.fr/dp/B084DN3XVN?tag=test-21',
      price: '24,99 €',
      currency: 'EUR',
      savings: 15,
      timestamp: expect.any(Number),
    });
    expect(mockGetItems).toHaveBeenCalledWith(
      'www.amazon.fr',
      expect.objectContaining({ partnerTag: 'test-21', itemIds: ['B084DN3XVN'], condition: 'New' })
    );
    expect(mockSearchItems).not.toHaveBeenCalled();
  });

  it('returns the first SearchItems result when searching by keyword', async () => {
    const res = await request(createApp()).get('/amw/product?keyword=arduino%20uno');

    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Arduino Uno R3');
    expect(mockSearchItems).toHaveBeenCalledWith(
      'www.amazon.fr',
      expect.objectContaining({ partnerTag: 'test-21', keywords: 'arduino uno', itemCount: 3 })
    );
    expect(mockGetItems).not.toHaveBeenCalled();
  });

  it('prefers the id when both id and keyword are given', async () => {
    await request(createApp()).get('/amw/product?id=B084DN3XVN&keyword=arduino');

    expect(mockGetItems).toHaveBeenCalledTimes(1);
    expect(mockSearchItems).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty item list', { itemsResult: { items: [] } }],
    ['no itemsResult', {}],
  ])('returns 404 when Amazon returns %s', async (_label, response) => {
    mockGetItems.mockResolvedValue(response);

    const res = await request(createApp()).get('/amw/product?id=B000000000');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      error: 'Product Not Found',
      message: 'No product found for identifier: B000000000',
    });
  });

  it('returns 404 when a keyword search has no result', async () => {
    mockSearchItems.mockResolvedValue({ searchResult: { items: [] } });

    const res = await request(createApp()).get('/amw/product?keyword=nothing');

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('No product found for identifier: nothing');
  });

  it('returns 503 with Retry-After and logs the HTTP status when Amazon throttles', async () => {
    mockGetItems.mockRejectedValue({ status: 429, response: { body: { message: 'TooManyRequests' } } });

    const res = await request(createApp()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('60');
    expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('HTTP 429'));
  });

  it('returns 502 when a keyword search throws', async () => {
    mockSearchItems.mockRejectedValue(new Error('socket hang up'));

    const res = await request(createApp()).get('/amw/product?keyword=arduino');

    expect(res.status).toBe(502);
    expect(mockLogger.error).toHaveBeenCalledWith('Error message: socket hang up');
  });
});

describe('GET /product unexpected failures', () => {
  it.each([
    ['id', '?id=B084DN3XVN', 'getItemApi'],
    ['keyword', '?keyword=arduino', 'searchItemApi'],
  ] as const)('returns a generic 500 when the %s lookup rejects', async (_label, query, method) => {
    const { AmwServer, Paapi } = loadModules();
    jest.spyOn(Paapi.prototype, method).mockRejectedValue(new Error('secret internal detail'));

    const res = await request(new AmwServer().getApp()).get(`/amw/product${query}`);

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      error: 'Internal Server Error',
      message: 'An unexpected error occurred',
    });
    expect(JSON.stringify(res.body)).not.toContain('secret internal detail');
  });

  it('returns 504 when the lookup times out', async () => {
    const { AmwServer, Paapi } = loadModules();
    // Required after loadModules() so that the class matches the one AmwApi checks with instanceof
    const { AmazonError } = require('../src/server/AmazonError');
    jest.spyOn(Paapi.prototype, 'getItemApi').mockRejectedValue(new AmazonError('timeout', 'Request timeout after 30000ms'));

    const res = await request(new AmwServer().getApp()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(504);
    expect(res.body.error).toBe('Gateway Timeout');
  });
});

describe('GET /product with the Redis cache', () => {
  const cachedProduct = { title: 'Cached product', timestamp: Date.now() };
  const app = () => createApp({ 'Redis.enabled': true, 'Redis.expire': 600 });

  it('serves a cache hit without calling Amazon', async () => {
    mockRedis.get.mockResolvedValue(JSON.stringify(cachedProduct));

    const res = await request(app()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(cachedProduct);
    expect(mockRedis.get).toHaveBeenCalledWith('amw:product:id:B084DN3XVN');
    expect(mockGetItems).not.toHaveBeenCalled();
  });

  it('serves a keyword cache hit without calling Amazon', async () => {
    mockRedis.get.mockResolvedValue(JSON.stringify(cachedProduct));

    const res = await request(app()).get('/amw/product?keyword=arduino');

    expect(res.status).toBe(200);
    expect(mockRedis.get).toHaveBeenCalledWith('amw:product:keyword:arduino');
    expect(mockSearchItems).not.toHaveBeenCalled();
  });

  it('fetches from Amazon on a cache miss and stores the product with the configured TTL', async () => {
    const res = await request(app()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(mockGetItems).toHaveBeenCalledTimes(1);
    // Redis.expire plus the default 7-day stale window (Redis.staleExpire)
    expect(mockRedis.set).toHaveBeenCalledWith(
      'amw:product:id:B084DN3XVN',
      JSON.stringify(res.body),
      'EX',
      86400
    );
  });

  it('does not cache a product that was not found, only a short-lived not-found marker', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [] } });

    const res = await request(app()).get('/amw/product?id=B000000000');

    expect(res.status).toBe(404);
    expect(mockRedis.set).toHaveBeenCalledTimes(1);
    expect(mockRedis.set).toHaveBeenCalledWith('amw:notfound:id:B000000000', '1', 'EX', 3600);
  });

  it('falls back to Amazon when reading the cache fails', async () => {
    mockRedis.get.mockRejectedValue(new Error('ECONNREFUSED'));

    const res = await request(app()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(mockGetItems).toHaveBeenCalledTimes(1);
  });

  it('still answers when writing the cache fails', async () => {
    mockRedis.set.mockRejectedValue(new Error('READONLY'));

    const res = await request(app()).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(res.body.title).toBe('Arduino Uno R3');
  });
});

describe('GET /product rate limiting', () => {
  it('answers 429 once a client exceeds Server.rateLimit requests per minute', async () => {
    const app = createApp({ 'Server.rateLimit': 2 });

    const first = await request(app).get('/amw/product?id=B084DN3XVN');
    await request(app).get('/amw/product?id=B084DN3XVN');
    const third = await request(app).get('/amw/product?id=B084DN3XVN');

    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-policy']).toMatch(/q=2; w=60;/);
    expect(third.status).toBe(429);
    expect(mockGetItems).toHaveBeenCalledTimes(2);
  });

  it('defaults to 120 requests per minute when Server.rateLimit is not configured', async () => {
    const res = await request(createApp({ 'Server.rateLimit': undefined })).get('/amw/product?id=B084DN3XVN');

    expect(res.headers['ratelimit-policy']).toMatch(/q=120;/);
  });

  it('does not rate limit the other endpoints', async () => {
    const app = createApp({ 'Server.rateLimit': 1 });

    await request(app).get('/amw/health');
    const res = await request(app).get('/amw/health');

    expect(res.status).toBe(200);
  });
});

describe('GET /health', () => {
  it('reports the version and a disabled Redis cache', async () => {
    const res = await request(createApp()).get('/amw/health');

    expect(res.status).toBe(200);
    // The version comes from package.json, so that a release bump does not break this test
    const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    expect(res.body).toMatchObject({ status: 'ok', version, redis: 'disabled' });
    expect(typeof res.body.uptime).toBe('number');
  });

  it.each([
    ['ready', 'connected'],
    ['reconnecting', 'disconnected'],
  ])('maps a Redis status of %s to %s', async (status, expected) => {
    mockRedis.status = status;

    const res = await request(createApp({ 'Redis.enabled': true })).get('/amw/health');

    expect(res.body.redis).toBe(expected);
  });
});

describe('widget caching', () => {
  const IMMUTABLE = 'public, max-age=31536000, immutable';

  function createBuiltProject() {
    const projectDir = createProjectDir('/* stable js */');
    const widgets = path.join(projectDir, 'dist', 'widgets');
    fs.writeFileSync(path.join(widgets, 'widget.css'), '/* stable css */');
    fs.writeFileSync(path.join(widgets, 'widget.0123456789.js'), '/* hashed js */');
    fs.writeFileSync(path.join(widgets, 'widget.abcdef0123.css'), '/* hashed css */');
    fs.writeFileSync(path.join(widgets, 'manifest.json'), '{"widget.js":"widget.0123456789.js"}');
    return projectDir;
  }

  it.each([
    ['/amw/widget.js', /^application\/javascript/],
    ['/amw/widget.css', /^text\/css/],
    ['/amw/widget-manifest.json', /^application\/json/],
  ])('serves %s with a short max-age, overriding the global default', async (url, type) => {
    const res = await request(createApp({ 'Server.projectDir': createBuiltProject(), 'Server.httpCache': 300 })).get(url);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(type);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
  });

  it.each([
    ['/amw/widget.0123456789.js', /^application\/javascript/, '/* hashed js */'],
    ['/amw/widget.abcdef0123.css', /^text\/css/, '/* hashed css */'],
  ])('serves the hashed copy %s as immutable', async (url, type, body) => {
    const res = await request(createApp({ 'Server.projectDir': createBuiltProject() })).get(url);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(type);
    expect(res.headers['cache-control']).toBe(IMMUTABLE);
    expect(res.text).toBe(body);
  });

  it('answers an uncached JSON 404 for an outdated hash', async () => {
    const res = await request(createApp({ 'Server.projectDir': createBuiltProject() })).get('/amw/widget.9999999999.js');

    expect(res.status).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ error: 'Not Found', message: 'widget.9999999999.js is not available' });
  });

  it.each(['/amw/widget.0123.js', '/amw/widget.0123456789.html', '/amw/widget.ABCDEF0123.js', '/amw/x/widget.0123456789.js'])(
    'does not route %s to the widget files', async (url) => {
      const res = await request(createApp({ 'Server.projectDir': createBuiltProject() })).get(url);

      expect(res.status).toBe(404);
      expect(res.body.message).toBe(`Route ${url} not found`);
    });

  it('matches the base path literally', async () => {
    const res = await request(createApp({ 'Server.projectDir': createBuiltProject(), 'Server.path': '/a.b' }))
      .get('/aXb/widget.0123456789.js');

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Route /aXb/widget.0123456789.js not found');
  });
});

describe('GET /widget.css', () => {
  it('serves the built stylesheet as CSS', async () => {
    const projectDir = createProjectDir();
    fs.writeFileSync(path.join(projectDir, 'dist', 'widgets', 'widget.css'), '.amw-widget{display:flex}');

    const res = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/widget.css');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/css/);
    expect(res.text).toBe('.amw-widget{display:flex}');
  });

  it('answers a JSON 404 when the stylesheet has not been built', async () => {
    const res = await request(createApp({ 'Server.projectDir': createProjectDir() })).get('/amw/widget.css');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'Not Found', message: 'widget.css is not available' });
  });
});

describe('GET /themes/<theme>.css', () => {
  it('serves the stylesheet of a known theme, and nothing for another name', async () => {
    const projectDir = createProjectDir('window.AmwWidget = {};');
    fs.mkdirSync(path.join(projectDir, 'dist', 'widgets', 'themes'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'dist', 'widgets', 'themes', 'shelf.css'), '.shelf {}');
    const app = createApp({ 'Server.projectDir': projectDir });

    const res = await request(app).get('/amw/themes/shelf.css');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/css/);
    expect(res.text).toBe('.shelf {}');

    expect((await request(app).get('/amw/themes/unknown.css')).status).toBe(404);
  });

  it('serves the hashed copy of a theme as immutable', async () => {
    const projectDir = createProjectDir('window.AmwWidget = {};');
    fs.mkdirSync(path.join(projectDir, 'dist', 'widgets', 'themes'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'dist', 'widgets', 'themes', 'shelf.0123456789.css'), '.shelf {}');

    const res = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/themes/shelf.0123456789.css');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
  });
});

describe('GET /widget.js', () => {
  describe('with Effect.mode', () => {
    it('prepends the mode, and nothing without an effect', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Effect.mode': 'compare' })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_EFFECT="compare";\nwindow.AMW_EFFECTS=["none","fade","slide","zoom","pulse","shine","reveal","dwell"];\nwindow.AmwWidget = {};');

      const fixed = await request(createApp({ 'Server.projectDir': projectDir, 'Effect.mode': 'fade' })).get('/amw/widget.js');
      expect(fixed.text).toBe('window.AMW_EFFECT="fade";\nwindow.AmwWidget = {};');

      const plain = await request(createApp({ 'Server.projectDir': projectDir, 'Effect.mode': 'none' })).get('/amw/widget.js');
      expect(plain.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with a button label', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends the label chosen, and the labels compared', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:button-label' ? JSON.stringify({ label: 'buy', mode: 'compare', labels: ['offer', 'view'] }) : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_LABEL="buy";\nwindow.AMW_LABELS=["offer","view"];\nwindow.AmwWidget = {};');

      // The default label adds nothing
      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:button-label' ? JSON.stringify({ label: 'offer', mode: 'off', labels: [] }) : null);
      const plain = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(plain.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with effects played together', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends the combination and its durations, and no duration without an effect', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:effect' ? JSON.stringify({ mode: 'slide+pulse', effects: [], durations: { slide: 900 } }) : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_EFFECT="slide+pulse";\nwindow.AMW_EFFECT_DURATIONS={"slide":900};\nwindow.AmwWidget = {};');

      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:effect' ? JSON.stringify({ mode: 'none', effects: [], durations: { slide: 900 } }) : null);
      const plain = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(plain.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with settings of their own for some sites', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends, per host, the settings each site saved over those of every site', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) => ({
        'amw:settings:sites': JSON.stringify({ sites: [{ host: 'blog.example' }, { host: 'shop.example' }] }),
        'amw:settings:stuffing:site:shop.example': JSON.stringify({ enabled: true, count: 2, containerId: 'post', mode: 'popular', products: [] }),
        'amw:settings:theme-test:site:shop.example': JSON.stringify({ mode: 'off', themes: [], theme: 'outdoor' }),
        'amw:settings:effect': JSON.stringify({ mode: 'fade', effects: [] }),
      } as Record<string, string>)[key] ?? null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');

      expect(res.text).toContain('window.AMW_EFFECT="fade";');
      const line = res.text.split('\n').find(row => row.startsWith('window.AMW_SITE_SETTINGS='))!;
      expect(JSON.parse(line.slice('window.AMW_SITE_SETTINGS='.length, -1))).toEqual({
        'shop.example': { AMW_STUFFING: { count: 2, containerId: 'post' }, AMW_ROTATE: null, AMW_DEFAULT_THEME: 'outdoor', AMW_THEMES: null },
      });
    });
  });

  describe('with a theme test', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends the themes compared, and nothing once the test is off', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:theme-test' ? JSON.stringify({ mode: 'compare', themes: ['shelf', 'neon'] }) : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_THEMES=["shelf","neon"];\nwindow.AmwWidget = {};');

      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:theme-test' ? JSON.stringify({ mode: 'off', themes: ['shelf', 'neon'] }) : null);
      const off = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(off.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with Stuffing.count', () => {
    const injecting = (overrides: Record<string, unknown> = {}) => createApp({
      'Stuffing.count': 2, 'Stuffing.containerId': 'article', 'Recommendation.enabled': true,
      'Recommendation.allowedHosts': ['www.example.com'], 'Redis.enabled': true, ...overrides,
    });

    it('prepends the settings, and nothing with the default of 0', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(injecting({ 'Server.projectDir': projectDir })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_STUFFING={"count":2,"containerId":"article"};\nwindow.AmwWidget = {};');

      const plain = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/widget.js');
      expect(plain.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with Stuffing numbers per site', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends the ratio and the sites, even when the default adds no card', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) => key === 'amw:settings:stuffing'
        ? JSON.stringify({ count: 0, mode: 'manual', containerId: 'article', products: [], wordsPerCard: 300, sites: { 'www.example.com': 2 } })
        : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_STUFFING={"count":0,"containerId":"article","wordsPerCard":300,"sites":{"www.example.com":2}};\nwindow.AmwWidget = {};');
    });

    it('adds no card when the portal switched Stuffing off', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) => key === 'amw:settings:stuffing'
        ? JSON.stringify({ enabled: false, count: 3, mode: 'manual', containerId: 'article', products: [], wordsPerCard: 0, sites: { 'www.example.com': 2 } })
        : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AmwWidget = {};');
    });
  });

  describe('with custom products', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    const LIST = ['B0CHOSEN01', 'B0CHOSEN02'];
    const weights = (manual: number) => ({ recommendation: 0, popular: 100 - manual, manual, deals: 0 });
    it.each([
      ['the custom list', { mode: 'manual', products: LIST }, true],
      ['a share of the custom list', { mode: 'mix', products: LIST, weights: weights(40) }, true],
      ['a mix without the custom list', { mode: 'mix', products: LIST, weights: weights(0) }, false],
      ['another source', { mode: 'popular', products: LIST }, false],
      ['a single product', { mode: 'manual', products: ['B0CHOSEN01'] }, false],
    ])('asks for a draw per page view only when there is one to make: %s', async (_name, stuffing, rotates) => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) => key === 'amw:settings:stuffing'
        ? JSON.stringify({ enabled: true, count: 1, containerId: 'article', wordsPerCard: 0, sites: {}, ...stuffing }) : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text.includes('window.AMW_ROTATE=true;')).toBe(rotates);
    });
  });

  describe('with tracking IDs per site', () => {
    afterEach(() => mockRedis.get.mockResolvedValue(null));

    it('prepends the tracking IDs of the sites', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      mockRedis.get.mockImplementation(async (key: string) =>
        key === 'amw:settings:partner-tags' ? JSON.stringify({ sites: { 'www.example.com': 'example-21' } }) : null);
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Redis.enabled': true })).get('/amw/widget.js');
      expect(res.text).toBe('window.AMW_PARTNER_TAGS={"www.example.com":"example-21"};\nwindow.AmwWidget = {};');
    });
  });

  describe('with Server.allowedSites', () => {
    it('prepends the list to the stable script, next to the theme', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Server.theme': 'shelf', 'Server.allowedSites': ['www.example.com'] })).get('/amw/widget.js');

      expect(res.status).toBe(200);
      expect(res.text).toBe('window.AMW_DEFAULT_THEME="shelf";\nwindow.AMW_ALLOWED_SITES=["www.example.com"];\nwindow.AmwWidget = {};');
    });

    it('prepends only the list with the default theme', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(createApp({ 'Server.projectDir': projectDir, 'Server.allowedSites': ['www.example.com'] })).get('/amw/widget.js');

      expect(res.text).toBe('window.AMW_ALLOWED_SITES=["www.example.com"];\nwindow.AmwWidget = {};');
    });
  });

  describe('with Server.theme', () => {
    const themedApp = (overrides: Record<string, unknown> = {}) => createApp({ 'Server.theme': 'shelf', ...overrides });

    it('prepends the theme to the stable script, with its usual headers', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(themedApp({ 'Server.projectDir': projectDir })).get('/amw/widget.js');

      expect(res.status).toBe(200);
      expect(res.text).toBe('window.AMW_DEFAULT_THEME="shelf";\nwindow.AmwWidget = {};');
      expect(res.headers['content-type']).toMatch(/^application\/javascript/);
      expect(res.headers['cache-control']).toBe('public, max-age=3600');
    });

    it('leaves the script untouched with the default theme', async () => {
      const projectDir = createProjectDir('window.AmwWidget = {};');
      const res = await request(themedApp({ 'Server.projectDir': projectDir, 'Server.theme': 'default' })).get('/amw/widget.js');

      expect(res.text).toBe('window.AmwWidget = {};');
    });

    it('leaves the hashed copies untouched: their name promises their content', async () => {
      const projectDir = createProjectDir();
      fs.writeFileSync(path.join(projectDir, 'dist', 'widgets', 'widget.0123456789.js'), 'window.AmwWidget = {};');
      const res = await request(themedApp({ 'Server.projectDir': projectDir })).get('/amw/widget.0123456789.js');

      expect(res.text).toBe('window.AmwWidget = {};');
      expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    });

    it('answers an uncached JSON 404 when the widget is not built', async () => {
      const res = await request(themedApp({ 'Server.projectDir': '/nonexistent' })).get('/amw/widget.js');

      expect(res.status).toBe(404);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({ error: 'Not Found', message: 'widget.js is not available' });
    });
  });

  it('serves the built widget as JavaScript', async () => {
    const projectDir = createProjectDir('window.AmwWidget = {};');

    const res = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/widget.js');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/javascript/);
    expect(res.text).toBe('window.AmwWidget = {};');
  });

  it('serves the widget when the project lives under a dot directory', async () => {
    const parent = createTempDir();
    const projectDir = path.join(parent, '.local', 'amw');
    fs.mkdirSync(path.join(projectDir, 'dist', 'widgets'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'dist', 'widgets', 'widget.js'), 'window.AmwWidget = {};');

    const res = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/widget.js');

    expect(res.status).toBe(200);
    expect(res.text).toBe('window.AmwWidget = {};');
  });

  it('answers a JSON 404 when the widget has not been built', async () => {
    const res = await request(createApp({ 'Server.projectDir': '/nonexistent' })).get('/amw/widget.js');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toMatchObject({ error: 'Not Found', message: 'widget.js is not available' });
  });

  it('answers a JSON 500 without details on other file errors', async () => {
    const projectDir = createProjectDir();
    // A directory where the file is expected makes send fail with a non-404 error
    fs.rmSync(path.join(projectDir, 'dist', 'widgets', 'widget.js'));
    fs.mkdirSync(path.join(projectDir, 'dist', 'widgets', 'widget.js'));

    const res = await request(createApp({ 'Server.projectDir': projectDir })).get('/amw/widget.js');

    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toMatchObject({ error: 'Internal Server Error', message: 'An unexpected error occurred' });
  });
});

describe('Other routes and middleware', () => {
  it('describes the endpoints on /info', async () => {
    const res = await request(createApp({ 'Server.path': '/item' })).get('/item/info');

    expect(res.status).toBe(200);
    expect(res.body.endpoints).toEqual(['/item/product', '/item/products', '/item/click', '/item/view', '/item/widget.js', '/item/health', '/item/info']);
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const res = await request(createApp()).get('/amw/unknown');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: 'Not Found', message: 'Route /amw/unknown not found' });
  });

  it('sets Cache-Control from Server.httpCache on products and hides X-Powered-By', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });
    const app = createApp({ 'Server.httpCache': 42 });

    const product = await request(app).get('/amw/product?id=B084DN3XVN');
    const health = await request(app).get('/amw/health');

    expect(product.headers['cache-control']).toBe('public, max-age=42');
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.headers['x-powered-by']).toBeUndefined();
  });

  it('sends CORS headers only when Server.cors is enabled', async () => {
    const withCors = await request(createApp({ 'Server.cors': 'true' })).get('/amw/health');
    const withoutCors = await request(createApp()).get('/amw/health');

    expect(withCors.headers['access-control-allow-origin']).toBe('*');
    expect(withoutCors.headers['access-control-allow-origin']).toBeUndefined();
  });

  it.each(['/amw/admin/api/stats', '/amw/admin/mcp', '/AMW/Admin/api/login', '/amw/admin', '/amw/metrics'])(
    'never sends CORS headers on the private route %s', async (url) => {
      const app = createApp({ 'Server.cors': 'true', 'Server.metrics': true });

      const res = await request(app).get(url).set('Origin', 'https://evil.net');
      const preflight = await request(app).options(url).set('Origin', 'https://evil.net').set('Access-Control-Request-Method', 'POST');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
    });

  it('keeps CORS on the public routes whose path starts like a private one', async () => {
    const res = await request(createApp({ 'Server.cors': 'true' })).get('/amw/administrator').set('Origin', 'https://evil.net');

    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('honours Server.trustProxy when resolving the client IP', async () => {
    const app = createApp({ 'Server.trustProxy': 1 });

    await request(app).get('/amw/product?id=B084DN3XVN').set('X-Forwarded-For', '203.0.113.7');

    expect(mockLogger.info).toHaveBeenCalledWith(expect.stringContaining('IP=203.0.113.7'));
  });
});

describe('AmwServer configuration', () => {
  it.each([
    ['an out of range port', { 'Server.port': 70000 }, /Invalid port configuration: 70000/],
    ['a relative path without a leading slash', { 'Server.path': 'amw' }, /Invalid relative path: amw/],
    ['a negative HTTP cache', { 'Server.httpCache': -1 }, /Invalid HTTP cache configuration: -1/],
    ['an empty project directory', { 'Server.projectDir': '' }, /Server.projectDir configuration is required/],
    ['a negative Redis TTL', { 'Redis.expire': -5 }, /Redis.expire must be a positive number/],
  ])('refuses to start with %s', (_label, overrides, message) => {
    const { AmwServer } = loadModules(overrides);

    expect(() => new AmwServer()).toThrow(message);
    expect(mockLogger.error).toHaveBeenCalledWith('Failed to initialize AMW Server:', expect.any(Error));
  });

  it('falls back to defaults for empty port, path and HTTP cache settings', async () => {
    const app = createApp({
      'Server.port': null,
      'Server.path': '',
      'Server.httpCache': 0,
      'Server.trustProxy': undefined,
    });

    mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });
    const res = await request(app).get('/amw/product?id=B084DN3XVN');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('creates the Redis client lazily with the configured credentials', () => {
    const { AmwServer } = loadModules({
      'Redis.enabled': true,
      'Redis.host': 'redis.local',
      'Redis.port': 6380,
      'Redis.username': 'amw',
      'Redis.password': 'secret',
    });

    new AmwServer();

    expect(mockRedisConstructor).toHaveBeenCalledWith({
      host: 'redis.local',
      port: 6380,
      username: 'amw',
      password: 'secret',
      maxRetriesPerRequest: 3,
      lazyConnect: true,
    });
    expect(mockRedis.on.mock.calls.map(([event]) => event)).toEqual(['connect', 'error', 'close']);
  });

  it('logs Redis connection events', () => {
    const { AmwServer } = loadModules({ 'Redis.enabled': true });
    new AmwServer();
    const handlers = Object.fromEntries(mockRedis.on.mock.calls);

    handlers.connect();
    handlers.error(new Error('ECONNRESET'));
    handlers.close();

    expect(mockLogger.info).toHaveBeenCalledWith('Redis connection established');
    expect(mockLogger.error).toHaveBeenCalledWith('Redis connection error:', expect.any(Error));
    expect(mockLogger.warn).toHaveBeenCalledWith('Redis connection closed');
  });

  it('wraps a Redis client creation failure', () => {
    const { AmwServer } = loadModules({ 'Redis.enabled': true });
    const Redis = jest.requireMock('ioredis').default as jest.Mock;
    Redis.mockImplementationOnce(() => {
      throw new Error('bad options');
    });

    expect(() => new AmwServer()).toThrow('Redis initialization failed: bad options');
  });
});

describe('AmwServer lifecycle', () => {
  const signals = ['SIGTERM', 'SIGINT', 'SIGUSR2'] as const;
  let listenersBefore: Map<string, ReturnType<typeof process.listeners>>;
  let exitSpy: jest.SpyInstance;

  beforeEach(() => {
    listenersBefore = new Map(signals.map((signal) => [signal, process.listeners(signal)]));
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });

  afterEach(() => {
    for (const signal of signals) {
      for (const listener of process.listeners(signal)) {
        if (!listenersBefore.get(signal)!.includes(listener)) {
          process.removeListener(signal, listener as NodeJS.SignalsListener);
        }
      }
    }
    exitSpy.mockRestore();
  });

  function newSignalListener(signal: string): () => void {
    return process.listeners(signal as NodeJS.Signals).find(
      (listener) => !listenersBefore.get(signal)!.includes(listener)
    ) as () => void;
  }

  function startWithFakeHttpServer(overrides: Record<string, unknown> = {}) {
    const { AmwServer } = loadModules(overrides);
    const amwServer = new AmwServer();
    const httpServer = Object.assign(new EventEmitter(), {
      close: jest.fn((callback: () => void) => callback()),
    });
    const listen = jest.spyOn(amwServer.getApp(), 'listen').mockImplementation(((
      _port: number,
      callback: () => void
    ) => {
      callback();
      return httpServer;
    }) as never);
    return { amwServer, httpServer, listen };
  }

  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('does not register process signal handlers until started', () => {
    const { AmwServer } = loadModules();

    new AmwServer();

    for (const signal of signals) {
      expect(process.listeners(signal)).toHaveLength(listenersBefore.get(signal)!.length);
    }
  });

  it('listens on the configured port and registers the shutdown handlers', async () => {
    const { amwServer, listen } = startWithFakeHttpServer({ 'Server.port': 9090 });

    await amwServer.start();

    expect(listen).toHaveBeenCalledWith(9090, expect.any(Function));
    for (const signal of signals) {
      expect(newSignalListener(signal)).toBeDefined();
    }
  });

  it('connects to Redis before listening when the cache is enabled', async () => {
    const { amwServer } = startWithFakeHttpServer({ 'Redis.enabled': true });

    await amwServer.start();

    expect(mockRedis.connect).toHaveBeenCalledTimes(1);
  });

  it('fails to start when Redis is unreachable', async () => {
    mockRedis.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const { amwServer, listen } = startWithFakeHttpServer({ 'Redis.enabled': true });

    await expect(amwServer.start()).rejects.toThrow('ECONNREFUSED');
    expect(listen).not.toHaveBeenCalled();
  });

  it('exits with code 1 on an HTTP server error', async () => {
    const { amwServer, httpServer } = startWithFakeHttpServer();
    await amwServer.start();

    httpServer.emit('error', new Error('EADDRINUSE'));

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('closes the HTTP server and Redis, then exits with code 0 on SIGTERM', async () => {
    const { amwServer, httpServer } = startWithFakeHttpServer({ 'Redis.enabled': true });
    await amwServer.start();

    newSignalListener('SIGTERM')();
    await flush();

    expect(httpServer.close).toHaveBeenCalled();
    expect(mockRedis.quit).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('still exits with code 0 when closing Redis fails', async () => {
    mockRedis.quit.mockRejectedValueOnce(new Error('already closed'));
    const { amwServer } = startWithFakeHttpServer({ 'Redis.enabled': true });
    await amwServer.start();

    newSignalListener('SIGINT')();
    await flush();

    expect(mockLogger.warn).toHaveBeenCalledWith('Error closing Redis connection:', expect.any(Error));
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('runs the shutdown once when a second signal arrives', async () => {
    const { amwServer, httpServer } = startWithFakeHttpServer({ 'Redis.enabled': true });
    await amwServer.start();

    newSignalListener('SIGTERM')();
    newSignalListener('SIGINT')();
    await flush();

    expect(httpServer.close).toHaveBeenCalledTimes(1);
    expect(mockRedis.quit).toHaveBeenCalledTimes(1);
  });

  it('forces the exit before Docker kills the process when the shutdown hangs', async () => {
    jest.useFakeTimers();
    try {
      const { amwServer, httpServer } = startWithFakeHttpServer();
      // An open keep-alive connection: close() never calls back
      httpServer.close.mockImplementation(() => undefined);
      await amwServer.start();

      newSignalListener('SIGTERM')();
      jest.advanceTimersByTime(7999);
      expect(exitSpy).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('forcing exit'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('exits with code 1 when the shutdown itself fails', async () => {
    const { amwServer, httpServer } = startWithFakeHttpServer();
    httpServer.close.mockImplementation(() => {
      throw new Error('close failed');
    });
    await amwServer.start();

    newSignalListener('SIGUSR2')();
    await flush();

    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

describe('GET /product with a slot', () => {
  const HASH = '5d41402abc4b2a76b9719d911017c592';

  it.each(['5', 'a', '-1', '1.5'])('rejects the slot %s', async slot => {
    expect((await request(createApp()).get(`/amw/product?page=${HASH}&slot=${slot}`)).status).toBe(400);
  });

  it.each(['100', 'a', '-1', '1.5'])('rejects the draw %s', async draw => {
    expect((await request(createApp()).get(`/amw/product?page=${HASH}&draw=${draw}`)).status).toBe(400);
  });

  it('never generates more products than the settings allow', async () => {
    const res = await request(createApp()).get(`/amw/product?page=${HASH}&slot=1`);
    expect(res.status).toBe(404);
  });
});

describe('Server.allowedSites', () => {
  const FORBIDDEN = 'https://evil.net/page';
  const ALLOWED = 'https://www.example.com/page';
  const app = (overrides: Record<string, unknown> = {}) => createApp({ 'Server.allowedSites': ['www.example.com'], ...overrides });

  it.each([
    ['get', '/amw/product?id=B084DN3XVN'],
    ['get', '/amw/products?ids=B084DN3XVN'],
    ['post', '/amw/click?id=B084DN3XVN'],
    ['post', '/amw/view?ids=B084DN3XVN'],
  ] as const)('refuses another site on %s %s', async (method, url) => {
    const res = await request(app())[method](url).set('Referer', FORBIDDEN);
    expect(res.status).toBe(403);
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it('accepts a listed site on the beacons', async () => {
    expect((await request(app()).post('/amw/view?ids=B084DN3XVN').set('Referer', ALLOWED)).status).toBe(204);
  });

  it('does not restrict the health check', async () => {
    expect((await request(app()).get('/amw/health').set('Referer', FORBIDDEN)).status).not.toBe(403);
  });

  it('only opens CORS to the listed sites', async () => {
    const withCors = app({ 'Server.cors': 'true' });

    const allowed = await request(withCors).get('/amw/health').set('Origin', 'https://www.example.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://www.example.com');
    expect(allowed.headers.vary).toContain('Origin');

    const other = await request(withCors).get('/amw/health').set('Origin', 'https://evil.net');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps the open CORS answer without a list', async () => {
    const res = await request(createApp({ 'Server.cors': 'true' })).get('/amw/health').set('Origin', 'https://evil.net');
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});

describe('Sites of the portal', () => {
  afterEach(() => mockRedis.get.mockResolvedValue(null));

  // The settings are read in the background: the first request loads them
  async function app(sites: unknown[]): Promise<ReturnType<typeof createApp>> {
    mockRedis.get.mockImplementation(async (key: string) => key === 'amw:settings:sites' ? JSON.stringify({ sites }) : null);
    const application = createApp({ 'Redis.enabled': true, 'Server.cors': 'true', 'Server.allowedSites': ['www.example.com'], 'Server.projectDir': createProjectDir('window.AmwWidget = {};') });
    await request(application).get('/amw/health');
    return application;
  }

  it('replace Server.allowedSites on the API, CORS and widget.js', async () => {
    const application = await app([{ host: 'portal.example', partnerTag: 'portal-21' }]);

    expect((await request(application).post('/amw/view?ids=B084DN3XVN').set('Referer', 'https://www.example.com/page')).status).toBe(403);
    expect((await request(application).post('/amw/view?ids=B084DN3XVN').set('Referer', 'https://portal.example/page')).status).toBe(204);
    const cors = await request(application).get('/amw/health').set('Origin', 'https://portal.example');
    expect(cors.headers['access-control-allow-origin']).toBe('https://portal.example');
    expect((await request(application).get('/amw/widget.js')).text)
      .toBe('window.AMW_ALLOWED_SITES=["portal.example"];\nwindow.AMW_PARTNER_TAGS={"portal.example":"portal-21"};\nwindow.AmwWidget = {};');
  });

  it('open every site when the portal empties the list', async () => {
    const application = await app([]);

    expect((await request(application).post('/amw/view?ids=B084DN3XVN').set('Referer', 'https://evil.net/page')).status).toBe(204);
    const cors = await request(application).get('/amw/health').set('Origin', 'https://evil.net');
    expect(cors.headers['access-control-allow-origin']).toBe('*');
  });
});
