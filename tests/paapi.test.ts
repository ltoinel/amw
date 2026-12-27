/**
 * Unit tests of the Paapi wrapper around the (mocked) Amazon Creators API SDK.
 */

import { loadModules, createLoggerMock, createAmazonItem } from './helpers/mocks';

const mockLogger = createLoggerMock();
const mockGetItems = jest.fn();
const mockSearchItems = jest.fn();
const mockApiClient: Record<string, unknown> = {};

jest.mock('../src/utils/logger', () => ({
  getLogger: () => mockLogger,
  createRequestLogger: () => [(_req: unknown, _res: unknown, next: () => void) => next()],
}));

jest.mock('amazon-creators-api', () => ({
  ApiClient: jest.fn().mockImplementation(() => mockApiClient),
  TypedDefaultApi: jest.fn().mockImplementation(() => ({
    getItems: mockGetItems,
    searchItems: mockSearchItems,
  })),
  GetItemsRequestContent: jest.fn().mockImplementation((partnerTag, itemIds) => ({ partnerTag, itemIds })),
  SearchItemsRequestContent: jest.fn().mockImplementation(() => ({})),
  GetItemsResource: { constructFromObject: (value: string) => `get:${value}` },
  SearchItemsResource: { constructFromObject: (value: string) => `search:${value}` },
  Condition: { constructFromObject: (value: string) => `condition:${value}` },
}));

function createPaapi(overrides: Record<string, unknown> = {}) {
  const { Paapi } = loadModules(overrides);
  return new Paapi();
}

const RESOURCES = ['images.primary.large', 'itemInfo.title', 'itemInfo.byLineInfo', 'offersV2.listings.price', 'offersV2.listings.dealDetails', 'browseNodeInfo.websiteSalesRank'];

describe('Paapi client setup', () => {
  it('configures the SDK client with the credentials from the configuration', () => {
    createPaapi({ 'Amazon.credentialId': 'id-1', 'Amazon.credentialSecret': 'secret-1', 'Amazon.version': '2.1' });

    expect(mockApiClient).toMatchObject({ credentialId: 'id-1', credentialSecret: 'secret-1', version: '2.1' });
  });

  it('aborts SDK requests just after AmwApi has answered 504, instead of the SDK 60 s default', () => {
    createPaapi();

    expect(mockApiClient.timeout).toBe(9000);
  });

  it('follows Amazon.timeout', () => {
    createPaapi({ 'Amazon.timeout': 3 });

    expect(mockApiClient.timeout).toBe(4000);
  });
});

describe('Paapi.getItemApi', () => {
  it('requests the item with the partner tag, condition and display resources', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });

    await createPaapi({ 'Amazon.marketplace': 'www.amazon.de' }).getItemApi('B084DN3XVN');

    expect(mockGetItems).toHaveBeenCalledWith('www.amazon.de', {
      partnerTag: 'test-21',
      itemIds: ['B084DN3XVN'],
      condition: 'condition:New',
      resources: RESOURCES.map((r) => `get:${r}`),
    });
  });

  it('returns the product built from the first item', async () => {
    mockGetItems.mockResolvedValue({
      itemsResult: { items: [createAmazonItem(), createAmazonItem({ asin: 'SECOND' })] },
    });

    const product = await createPaapi().getItemApi('B084DN3XVN');

    expect(product).toMatchObject({ asin: 'B084DN3XVN', title: 'Arduino Uno R3' });
  });

  it.each([
    ['no itemsResult', {}],
    ['no items', { itemsResult: {} }],
    ['an empty item list', { itemsResult: { items: [] } }],
  ])('returns null when the response has %s', async (_label, response) => {
    mockGetItems.mockResolvedValue(response);

    await expect(createPaapi().getItemApi('B084DN3XVN')).resolves.toBeNull();
    expect(mockLogger.warn).toHaveBeenCalledWith('No product found for: B084DN3XVN');
  });

  it('throws an upstream AmazonError when the SDK rejects', async () => {
    mockGetItems.mockRejectedValue(new Error('Unauthorized'));

    await expect(createPaapi().getItemApi('B084DN3XVN')).rejects.toMatchObject({ name: 'AmazonError', kind: 'upstream' });
    expect(mockLogger.error).toHaveBeenCalledWith('Error message: Unauthorized');
  });

  it('returns null when the item is malformed', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [{ asin: 'B084DN3XVN' }] } });

    await expect(createPaapi().getItemApi('B084DN3XVN')).resolves.toBeNull();
  });
});

describe('Paapi.searchDealsApi', () => {
  const DEALS = { keywords: 'casque', searchIndex: 'Electronics', minSavingPercent: 30 };

  it('searches the discounted products of a category, keeping those with a price', async () => {
    mockSearchItems.mockResolvedValue({ searchResult: { items: [
      createAmazonItem({ asin: 'B0DEAL0001' }),
      createAmazonItem({ asin: 'B0NOPRICE1', offersV2: undefined }),
      createAmazonItem({ asin: 'B0NOTITLE1', itemInfo: {} }),
    ] } });

    const products = await createPaapi().searchDealsApi(DEALS);

    expect(products.map(product => product.asin)).toEqual(['B0DEAL0001']);
    expect(mockSearchItems).toHaveBeenCalledWith('www.amazon.fr', expect.objectContaining({
      keywords: 'casque', searchIndex: 'Electronics', minSavingPercent: 30, itemCount: 10,
    }));
  });

  it('finds nothing in an empty answer, or in a not found', async () => {
    mockSearchItems.mockResolvedValueOnce({});
    await expect(createPaapi().searchDealsApi(DEALS)).resolves.toEqual([]);
    mockSearchItems.mockRejectedValueOnce({ status: 404, body: { message: 'No results' } });
    await expect(createPaapi().searchDealsApi(DEALS)).resolves.toEqual([]);
  });

  it('reports an upstream failure', async () => {
    mockSearchItems.mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
    await expect(createPaapi({ 'Server.debug': true }).searchDealsApi(DEALS)).rejects.toMatchObject({ name: 'AmazonError' });
  });

  const page = (from: number, count: number) => ({ searchResult: { items: Array.from({ length: count }, (_, i) =>
    createAmazonItem({ asin: `B0DEAL${String(from + i).padStart(4, '0')}` })) } });

  it('reads the next pages while they are full, up to three', async () => {
    mockSearchItems.mockResolvedValueOnce(page(0, 10)).mockResolvedValueOnce(page(10, 10)).mockResolvedValueOnce(page(20, 10));
    expect(await createPaapi().searchDealsApi(DEALS)).toHaveLength(30);
    expect(mockSearchItems.mock.calls.map(([, req]) => req.itemPage)).toEqual([1, 2, 3]);
  });

  it('stops at a short page, and keeps the pages found when a later one fails', async () => {
    mockSearchItems.mockResolvedValueOnce(page(0, 10)).mockResolvedValueOnce(page(10, 4));
    expect(await createPaapi().searchDealsApi(DEALS)).toHaveLength(14);
    expect(mockSearchItems).toHaveBeenCalledTimes(2);

    mockSearchItems.mockReset().mockResolvedValueOnce(page(0, 10)).mockRejectedValueOnce(Object.assign(new Error('throttled'), { status: 429 }));
    expect(await createPaapi().searchDealsApi(DEALS)).toHaveLength(10);
  });

  it('reads the end of a flash sale, and asks for it', async () => {
    const listing = (dealDetails: unknown) => ({ offersV2: { listings: [{ price: { money: { displayAmount: '9,99 €' }, savings: { percentage: 40 } }, dealDetails }] } });
    mockSearchItems.mockResolvedValue({ searchResult: { items: [
      createAmazonItem({ asin: 'B0FLASH001', ...listing({ badge: 'Lightning Deal', endTime: '2026-11-11T20:00:00Z' }) }),
      createAmazonItem({ asin: 'B0FLASH002', ...listing({ badge: 'Deal' }) }),
      createAmazonItem({ asin: 'B0FLASH003', ...listing({ endTime: 'soon' }) }),
    ] } });
    const products = await createPaapi().searchDealsApi(DEALS);
    expect(products.map(product => product.dealEnd)).toEqual(['2026-11-11T20:00:00.000Z', undefined, undefined]);
    expect(mockSearchItems.mock.calls[0][1].resources).toContain('search:offersV2.listings.dealDetails');
  });

  it('reads the demand: the share of a flash sale claimed and the sales rank', async () => {
    const offers = (dealDetails: unknown) => ({ listings: [{ price: { money: { displayAmount: '9,99 €' }, savings: { percentage: 40 } }, dealDetails }] });
    mockSearchItems.mockResolvedValue({ searchResult: { items: [
      createAmazonItem({ asin: 'B0FLASH001', offersV2: offers({ endTime: '2026-11-11T20:00:00Z', percentClaimed: 62 }), browseNodeInfo: { websiteSalesRank: { salesRank: 120 } } }),
      // A claimed share without a flash sale, or a rank of 0, means nothing
      createAmazonItem({ asin: 'B0FLASH002', offersV2: offers({ percentClaimed: 30 }), browseNodeInfo: { websiteSalesRank: { salesRank: 0 } } }),
    ] } });
    const products = await createPaapi().searchDealsApi(DEALS);
    expect(products.map(({ dealClaimed, salesRank }) => ({ dealClaimed, salesRank }))).toEqual([
      { dealClaimed: 62, salesRank: 120 },
      { dealClaimed: undefined, salesRank: undefined },
    ]);
  });
});

describe('Paapi.searchItemApi', () => {
  it('searches a single item by keyword', async () => {
    mockSearchItems.mockResolvedValue({ searchResult: { items: [createAmazonItem()] } });

    const product = await createPaapi().searchItemApi('arduino');

    expect(product).toMatchObject({ title: 'Arduino Uno R3' });
    expect(mockSearchItems).toHaveBeenCalledWith('www.amazon.fr', {
      partnerTag: 'test-21',
      keywords: 'arduino',
      itemCount: 3,
      condition: 'condition:New',
      resources: RESOURCES.map((r) => `search:${r}`),
    });
  });

  it.each([
    ['no searchResult', {}],
    ['no items', { searchResult: {} }],
    ['an empty item list', { searchResult: { items: [] } }],
  ])('returns null when the response has %s', async (_label, response) => {
    mockSearchItems.mockResolvedValue(response);

    await expect(createPaapi().searchItemApi('nothing')).resolves.toBeNull();
  });

  it('throws an upstream AmazonError when the SDK rejects', async () => {
    mockSearchItems.mockRejectedValue('plain string failure');

    await expect(createPaapi().searchItemApi('arduino')).rejects.toMatchObject({ name: 'AmazonError', kind: 'upstream' });
    expect(mockLogger.error).toHaveBeenCalledWith('HTTP unknown - plain string failure');
  });
});

describe('Paapi.buildProduct', () => {
  const now = 1_700_000_000_000;
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(now));
  afterEach(() => jest.restoreAllMocks());

  it('maps an item with an offer and savings', () => {
    expect(createPaapi().buildProduct(createAmazonItem())).toEqual({
      image: 'https://m.media-amazon.com/images/I/arduino.jpg',
      title: 'Arduino Uno R3',
      url: 'https://www.amazon.fr/dp/B084DN3XVN?tag=test-21',
      brand: 'Arduino',
      asin: 'B084DN3XVN',
      price: '24,99 €',
      currency: 'EUR',
      timestamp: now,
      savings: 15,
    });
  });

  it('gives the old price of a discounted offer only', () => {
    const listing = (percentage: number, savingBasis?: object) => createAmazonItem({
      offersV2: { listings: [{ price: { money: { displayAmount: '10,00 €' }, savings: { percentage }, savingBasis } }] },
    });
    const basis = { money: { displayAmount: '12,50 €' } };

    expect(createPaapi().buildProduct(listing(20, basis)).oldPrice).toBe('12,50 €');
    expect(createPaapi().buildProduct(listing(0, basis)).oldPrice).toBeUndefined();
    expect(createPaapi().buildProduct(listing(20)).oldPrice).toBeUndefined();
    expect(createPaapi().buildProduct(listing(20, { money: {} })).oldPrice).toBeUndefined();
  });

  it.each([undefined, '', 'eur', 'EURO'])('leaves out a currency %p that is not an ISO 4217 code', (currency) => {
    const item = createAmazonItem({
      offersV2: { listings: [{ price: { money: { displayAmount: '10,00 €', currency } } }] },
    });

    expect(createPaapi().buildProduct(item).currency).toBeUndefined();
  });

  it('has no currency without a price', () => {
    const item = createAmazonItem({ offersV2: { listings: [{}] } });

    expect(createPaapi().buildProduct(item)).toMatchObject({ price: -1, currency: undefined });
  });

  it('keeps savings at 0 when the offer has no discount', () => {
    const item = createAmazonItem({
      offersV2: { listings: [{ price: { money: { displayAmount: '10,00 €' } } }] },
    });

    expect(createPaapi().buildProduct(item)).toMatchObject({ price: '10,00 €', savings: 0 });
  });

  it.each([
    ['no offersV2', undefined],
    ['no listings', {}],
    ['an empty listing', { listings: [] }],
  ])('marks the price as unavailable (-1) when there is %s', (_label, offersV2) => {
    const product = createPaapi().buildProduct(createAmazonItem({ offersV2 }));

    expect(product).toMatchObject({ price: -1, savings: 0 });
    expect(mockLogger.warn).toHaveBeenCalledWith('No offer found for : B084DN3XVN');
  });

  it.each([
    ['no price', { listings: [{}] }],
    ['a price without money', { listings: [{ price: {} }] }],
    ['a price without money but with savings', { listings: [{ price: { savings: { percentage: 20 } } }] }],
  ])('keeps the product, without its price (-1), when the listing has %s', (_label, offersV2) => {
    const product = createPaapi().buildProduct(createAmazonItem({ offersV2 }));

    expect(product).toMatchObject({ title: 'Arduino Uno R3', price: -1, savings: 0 });
    expect(mockLogger.warn).toHaveBeenCalledWith('No price found for : B084DN3XVN');
  });

  it('defaults the brand and ASIN to empty strings when absent', () => {
    const item = createAmazonItem({ asin: undefined, itemInfo: { title: { displayValue: 'No brand' } } });

    expect(createPaapi().buildProduct(item)).toMatchObject({ brand: '', asin: '', title: 'No brand' });
  });
});

describe('Paapi debug logging', () => {
  it('dumps the response and its first error when Server.debug is enabled', async () => {
    mockGetItems.mockResolvedValue({
      itemsResult: { items: [createAmazonItem()] },
      errors: [{ code: 'ItemNotAccessible', message: 'Not accessible' }],
    });

    await createPaapi({ 'Server.debug': true }).getItemApi('B084DN3XVN');

    expect(mockLogger.debug).toHaveBeenCalledWith('Error Code: ItemNotAccessible');
    expect(mockLogger.debug).toHaveBeenCalledWith('Error Message: Not accessible');
  });

  it('dumps search responses when Server.debug is enabled', async () => {
    mockSearchItems.mockResolvedValue({ searchResult: { items: [createAmazonItem()] } });

    await createPaapi({ 'Server.debug': true }).searchItemApi('arduino');

    expect(mockLogger.debug).toHaveBeenCalledWith('API called successfully.');
    expect(mockLogger.debug).not.toHaveBeenCalledWith('Printing 1st Error:');
  });

  it('does not dump responses when Server.debug is disabled', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });

    await createPaapi().getItemApi('B084DN3XVN');

    expect(mockLogger.debug).not.toHaveBeenCalled();
  });

  it('logs the stack of SDK errors only in debug mode', async () => {
    mockGetItems.mockRejectedValue(new Error('boom'));

    await expect(createPaapi({ 'Server.debug': true }).getItemApi('B084DN3XVN')).rejects.toThrow('boom');
    await expect(createPaapi().getItemApi('B084DN3XVN')).rejects.toThrow('boom');

    const stackLogs = mockLogger.error.mock.calls.filter(([message]) => String(message).startsWith('Stack: '));
    expect(stackLogs).toHaveLength(1);
  });

  it.each([
    ['statusCode and body', { statusCode: 403, body: { reason: 'denied' } }, 'HTTP 403 - {\n "reason": "denied"\n}'],
    ['response status and text', { response: { status: 503 }, text: 'Service Unavailable' }, 'HTTP 503 - Service Unavailable'],
  ])('extracts %s from HTTP error objects', async (_label, error, expected) => {
    mockGetItems.mockRejectedValue(error);

    await expect(createPaapi().getItemApi('B084DN3XVN')).rejects.toMatchObject({ name: 'AmazonError' });

    expect(mockLogger.error).toHaveBeenCalledWith(expected);
  });
});

describe('Paapi products that are only partly described', () => {
  const item = (overrides: Record<string, unknown> = {}) => ({
    asin: 'B084DN3XVN',
    detailPageURL: 'https://www.amazon.fr/dp/B084DN3XVN?tag=test-21',
    images: { primary: { large: { url: 'https://m.media-amazon.com/images/I/a.jpg' } } },
    itemInfo: { title: { displayValue: 'A product' } },
    ...overrides,
  });

  beforeEach(() => {
    mockLogger.warn.mockClear();
    mockGetItems.mockReset();
    mockSearchItems.mockReset();
  });

  it('keeps a product without an offer, and without a price', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [item()] } });
    expect(await createPaapi().getItemApi('B084DN3XVN')).toMatchObject({ title: 'A product', price: -1 });
  });

  it('keeps a product without an image', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [item({ images: undefined })] } });
    expect(await createPaapi().getItemApi('B084DN3XVN')).toMatchObject({ title: 'A product', image: '' });
  });

  it('still reports a product without a title, which cannot be displayed', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [item({ itemInfo: {} })] } });
    expect(await createPaapi().getItemApi('B084DN3XVN')).toBeNull();
  });

  it('moves past an unusable search result', async () => {
    mockSearchItems.mockResolvedValue({ searchResult: { items: [item({ itemInfo: {} }), item({ asin: 'B000000002' })] } });
    expect(await createPaapi().searchItemApi('casque')).toMatchObject({ asin: 'B000000002' });
  });

  it('logs the reason Amazon gives in a 404', async () => {
    mockGetItems.mockRejectedValue({ status: 404, body: { message: 'No items found for the requested item IDs.' } });

    expect(await createPaapi().getItemApi('B084DN3XVN')).toBeNull();
    expect(mockLogger.warn).toHaveBeenCalledWith('No product found for: B084DN3XVN (No items found for the requested item IDs.)');
  });

  it('logs the code of a partial error', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [] }, errors: [{ code: 'ItemNotAccessible', message: 'Not accessible' }] });

    expect(await createPaapi().getItemApi('B084DN3XVN')).toBeNull();
    expect(mockLogger.warn).toHaveBeenCalledWith('No product found for: B084DN3XVN (ItemNotAccessible: Not accessible)');
  });

  it('logs the items refused in a batch', async () => {
    mockGetItems.mockResolvedValue({ itemsResult: { items: [item()] }, errors: [{ code: 'ItemNotAccessible', message: 'B000000002' }] });

    await createPaapi().getItemsApi(['B084DN3XVN', 'B000000002']);

    expect(mockLogger.warn).toHaveBeenCalledWith('Amazon refused some items (ItemNotAccessible: B000000002)');
  });
});

describe('Paapi call counting', () => {
  it('tells of every request sent to Amazon, failed ones included, as each one uses the quota', async () => {
    const onCall = jest.fn();
    const { Paapi } = loadModules();
    const paapi = new Paapi(undefined, onCall);
    mockGetItems.mockResolvedValue({ itemsResult: { items: [createAmazonItem()] } });
    mockSearchItems.mockRejectedValue({ status: 429, body: { message: 'Too many requests' } });

    await paapi.getItemApi('B084DN3XVN');
    await paapi.getItemsApi(['B084DN3XVN', 'B000000002']);
    await expect(paapi.searchItemApi('casque')).rejects.toThrow();

    expect(onCall).toHaveBeenCalledTimes(3);
  });
});
