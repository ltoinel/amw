/**
 * Mock Amazon Creators API
 * ----------------------------------------------
 * Minimal stand-in for the OAuth2 token endpoint and the catalog API, so the
 * real AMW server can be exercised end to end without Amazon credentials.
 * Response shapes follow what the amazon-creators-api SDK deserializes and
 * what Paapi.buildProduct() reads.
 */

import express from 'express';
import { AddressInfo } from 'net';
import { Server } from 'http';

export const MOCK_CREDENTIAL_ID = 'e2e-credential-id';
export const MOCK_CREDENTIAL_SECRET = 'e2e-credential-secret';
const MOCK_ACCESS_TOKEN = 'e2e-access-token';

// Magic item ids / keywords that make the mock simulate specific upstream behaviours
export const ASIN_NOT_FOUND = 'B0NOTFOUND';
export const ASIN_SERVER_ERROR = 'B0ERROR500';
export const ASIN_MALICIOUS = 'B0XSSPAYLO';
export const KEYWORD_NO_RESULT = 'nothingmatches';

export const MALICIOUS_TITLE = '<img src=x onerror="window.__amwXss=true">Evil product';

export interface MockAmazonApi {
  url: string;
  /** Catalog calls received so far, used to tell cache hits from upstream calls. */
  calls: { getItems: string[]; searchItems: string[] };
  close: () => Promise<void>;
}

function buildItem(asin: string, title: string, savings = 17) {
  return {
    asin,
    detailPageURL: `https://www.amazon.fr/dp/${asin}?tag=e2e-21&linkCode=ogi&th=1&psc=1`,
    images: {
      primary: {
        large: { url: `https://m.media-amazon.com/images/I/${asin}._SL500_.jpg`, height: 500, width: 500 }
      }
    },
    itemInfo: {
      title: { displayValue: title, label: 'Title', locale: 'fr_FR' },
      byLineInfo: { brand: { displayValue: 'E2E Brand', label: 'Brand', locale: 'fr_FR' } }
    },
    offersV2: {
      listings: [{
        price: {
          money: { amount: 49.99, currency: 'EUR', displayAmount: '49,99 €' },
          savings: { money: { amount: 10, currency: 'EUR', displayAmount: '10,00 €' }, percentage: savings },
          savingBasis: { money: { amount: 59.99, currency: 'EUR', displayAmount: '59,99 €' }, savingBasisType: 'WAS_PRICE' }
        }
      }]
    }
  };
}

/**
 * Realistic product data for a given ASIN, so that callers such as the
 * documentation screenshot script can show believable cards instead of the
 * generic "E2E product" items.
 */
export interface CatalogEntry {
  title: string;
  brand?: string;
  /** Formatted price; omitted means "no offer", which the widget shows as not available. */
  price?: string;
  /** Discount percentage; omitted or 0 means no savings badge. */
  savings?: number;
}

export interface MockAmazonApiOptions {
  catalog?: Record<string, CatalogEntry>;
  /** Fixed port (npm run dev:mock); random free port by default. */
  port?: number;
}

function buildCatalogItem(asin: string, entry: CatalogEntry) {
  const item = buildItem(asin, entry.title);
  item.itemInfo.byLineInfo.brand.displayValue = entry.brand ?? '';
  const listing = item.offersV2.listings[0];
  listing.price.money.displayAmount = entry.price ?? '';
  listing.price.savings.percentage = entry.savings ?? 0;
  const amount = Number.parseFloat((entry.price ?? '').replace(',', '.'));
  listing.price.savingBasis.money.displayAmount = `${(amount / (1 - (entry.savings ?? 0) / 100)).toFixed(2).replace('.', ',')} €`;
  return {
    ...item,
    offersV2: {
      listings: entry.price === undefined ? [] : [{
        price: entry.savings ? listing.price : { money: listing.price.money }
      }]
    }
  };
}

function buildMaliciousItem(asin: string) {
  return {
    ...buildItem(asin, MALICIOUS_TITLE),
    detailPageURL: 'javascript:window.__amwXss=true',
    images: { primary: { large: { url: 'javascript:window.__amwXss=true', height: 500, width: 500 } } }
  };
}

function notFoundErrors(id: string) {
  return [{
    code: 'ItemNotAccessible',
    message: `The ItemId ${id} is not accessible through the Creators API.`
  }];
}

/**
 * Start the mock on options.port, or on a random free port.
 */
export async function startMockAmazonApi(options: MockAmazonApiOptions = {}): Promise<MockAmazonApi> {
  const catalog = options.catalog ?? {};
  const app = express();
  app.use(express.json());
  const calls: MockAmazonApi['calls'] = { getItems: [], searchItems: [] };

  // LWA (v3.x) token endpoint: JSON body, client credentials grant
  app.post('/auth/o2/token', (req, res) => {
    const { grant_type, client_id, client_secret } = req.body ?? {};
    if (grant_type !== 'client_credentials' || client_id !== MOCK_CREDENTIAL_ID || client_secret !== MOCK_CREDENTIAL_SECRET) {
      res.status(401).json({ error: 'invalid_client', error_description: 'Client authentication failed' });
      return;
    }
    res.json({ access_token: MOCK_ACCESS_TOKEN, token_type: 'bearer', expires_in: 3600 });
  });

  // Reject catalog calls that skipped the OAuth2 flow, as the real API would
  app.use('/catalog', (req, res, next) => {
    if (req.get('authorization') !== `Bearer ${MOCK_ACCESS_TOKEN}` || !req.get('x-marketplace')) {
      res.status(401).json({ errors: [{ code: 'Unauthorized', message: 'Missing or invalid credentials' }] });
      return;
    }
    next();
  });

  // Several ASINs per call (/products batches): found items and per-ASIN errors are
  // returned together, as the real API does; one failing ASIN fails the whole call.
  app.post('/catalog/v1/getItems', (req, res) => {
    const ids: string[] = Array.isArray(req.body?.itemIds) ? req.body.itemIds : [];
    calls.getItems.push(...ids);

    if (ids.includes(ASIN_SERVER_ERROR)) {
      res.status(500).json({ errors: [{ code: 'InternalFailure', message: 'Internal error' }] });
      return;
    }
    const items = ids.filter(id => id !== ASIN_NOT_FOUND).map(id => {
      if (id === ASIN_MALICIOUS) {
        return buildMaliciousItem(id);
      }
      return catalog[id] ? buildCatalogItem(id, catalog[id]) : buildItem(id, `E2E product ${id}`);
    });
    const errors = ids.filter(id => id === ASIN_NOT_FOUND).flatMap(notFoundErrors);
    res.json({
      ...(items.length ? { itemsResult: { items } } : {}),
      ...(errors.length ? { errors } : {})
    });
  });

  app.post('/catalog/v1/searchItems', (req, res) => {
    const keywords: string = req.body?.keywords ?? '';
    calls.searchItems.push(keywords);

    if (keywords === KEYWORD_NO_RESULT) {
      res.json({ errors: [{ code: 'NoResults', message: 'No results found for your request.' }] });
      return;
    }
    // A deals search: several products, each with at least the discount asked
    const minSaving = Number(req.body?.minSavingPercent);
    if (minSaving > 0) {
      const items = [0, 1, 2, 3, 4, 5].map(i => buildItem(`B0DEAL000${i}`, `E2E deal ${i + 1} for ${keywords}`, Math.min(90, minSaving + i * 10)));
      res.json({ searchResult: { totalResultCount: items.length, items } });
      return;
    }
    res.json({
      searchResult: {
        totalResultCount: 1,
        searchURL: `https://www.amazon.fr/s?k=${encodeURIComponent(keywords)}`,
        items: [buildItem('B0SEARCH01', `E2E result for ${keywords}`)]
      }
    });
  });

  const server: Server = await new Promise((resolve, reject) => {
    // Express 5 passes listen errors (e.g. a fixed port already taken) to the callback
    const s = app.listen(options.port ?? 0, '127.0.0.1', (error?: Error) => error ? reject(error) : resolve(s));
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    })
  };
}
