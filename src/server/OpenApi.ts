/**
 * OpenAPI description
 * ----------------------------------------------
 * Amazon Modern Widgets (AMW).
 *
 * @author : Ludovic Toinel <ludovic@toinel.com>
 * @src : https://github.com/ltoinel/amw
 */

import { EFFECT_VARIANTS, WIDGET_THEMES } from "./Settings";
import { ASIN_PATTERN, MAX_BATCH_IDS, MAX_KEYWORD_LENGTH, PAGE_HASH_PATTERN } from "./Schemas";

// The parameter constraints come from the zod schemas that validate the requests (Schemas.ts)
const ASIN = ASIN_PATTERN.source.replace(/^\^|\$$/g, '');

// Kept as a TypeScript module rather than a YAML file so that tsc ships it in
// dist/ (and therefore in the npm package and Docker image) with no extra copy step,
// and so that the base path and limits come from the same values the server uses.

interface OpenApiOptions {
  basePath: string;
  version: string;
  rateLimit: number;
  httpCache: number;
  clickRateLimit?: number;
  viewRateLimit?: number;
}

type OpenApiDocument = Record<string, unknown>;

const cacheHeaders = {
  'Cache-Control': { $ref: '#/components/headers/CacheControl' }
};

const widgetFileHeaders = (cacheControl: string) => ({
  'Cache-Control': { description: 'Set by the widget routes themselves.', schema: { type: 'string', example: cacheControl } }
});

// The limiter runs before the handler, so every /product response carries these headers
const rateLimitedHeaders = {
  ...cacheHeaders,
  RateLimit: { $ref: '#/components/headers/RateLimit' },
  'RateLimit-Policy': { $ref: '#/components/headers/RateLimitPolicy' }
};

const errorResponse = (
  description: string,
  example: { error: string; message: string },
  headers: Record<string, unknown> = cacheHeaders
) => ({
  description,
  headers,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
      example: { ...example, timestamp: '2026-01-01T12:00:00.000Z' }
    }
  }
});

const widgetNotFound = (fileName: string) => errorResponse('The file has not been built or no longer exists.', {
  error: 'Not Found',
  message: `${fileName} is not available`
}, widgetFileHeaders('no-store'));

/**
 * Build the OpenAPI 3.1 document of the AMW HTTP API.
 *
 * Paths are relative to a server URL equal to the configured base path, so
 * "Try it out" in Swagger UI can only target the origin serving the docs.
 */
function buildOpenApiSpec(options: OpenApiOptions): OpenApiDocument {
  const { basePath, version, rateLimit, httpCache, clickRateLimit = 60, viewRateLimit = 120 } = options;

  return {
    openapi: '3.1.0',
    info: {
      title: 'Amazon Modern Widgets (AMW) API',
      version,
      description:
        'Fetches Amazon products (through the Amazon Creators API, optionally cached in Redis) ' +
        'and serves the embeddable widget script.',
      license: { name: 'MIT', identifier: 'MIT' }
    },
    externalDocs: {
      description: 'Source code',
      url: 'https://github.com/ltoinel/amw'
    },
    servers: [
      { url: basePath, description: 'This server (configured Server.path)' }
    ],
    tags: [
      { name: 'Products', description: 'Amazon product lookup' },
      { name: 'Widget', description: 'Embeddable widget script and stylesheet' },
      { name: 'Statistics', description: 'Usage statistics collected for the administration portal' },
      { name: 'Monitoring', description: 'Health and server information' }
    ],
    paths: {
      '/product': {
        get: {
          tags: ['Products'],
          operationId: 'getProduct',
          summary: 'Get an Amazon product by ASIN, keyword or page',
          description:
            'One of `id`, `keyword` or `page` is required, in that precedence. ' +
            'Both are trimmed and an empty value counts as absent. `id` must be an ASIN. ' +
            'Control characters, `<`, `>`, `"` and `\'` are stripped from `keyword`; ' +
            'a keyword that is empty after sanitization is rejected with 400. ' +
            `Requests are rate limited to ${rateLimit} per minute and per client IP.`,
          parameters: [
            {
              name: 'id',
              in: 'query',
              required: false,
              description: 'Product ASIN (10 uppercase letters or digits).',
              schema: { type: 'string', pattern: ASIN_PATTERN.source },
              example: 'B084DN3XVN'
            },
            {
              name: 'keyword',
              in: 'query',
              required: false,
              description: 'Search keywords; the first search result is returned.',
              schema: { type: 'string', minLength: 1, maxLength: MAX_KEYWORD_LENGTH },
              example: 'arduino'
            },
            {
              name: 'page',
              in: 'query',
              required: false,
              description:
                'MD5 of the URL of the page (origin and path, without query string or fragment), for widgets ' +
                'without an id. AMW reads the title of that page and Claude chooses the search terms, once per page. ' +
                'Needs `Recommendation.enabled`. A new page needs a `Referer` with that exact URL on a host of ' +
                '`Server.allowedSites` (403 otherwise), within `Recommendation.dailyLimit` (503 otherwise). ' +
                'A page without a product gets the most clicked product of its site (`Recommendation.fallback`). ' +
                'Answers 404 when disabled, or when there is no such product either.',
              schema: { type: 'string', pattern: PAGE_HASH_PATTERN.source },
              example: '5d41402abc4b2a76b9719d911017c592'
            },
            {
              name: 'slot',
              in: 'query',
              required: false,
              description: 'With `page`: which of the products recommended for the page, from 0. Answers 404 from `Stuffing.count` on (from 1 when it is 0), except with `replacement`.',
              schema: { type: 'integer', minimum: 0, maximum: 9, default: 0 },
              example: 1
            },
            {
              name: 'draw',
              in: 'query',
              required: false,
              description: 'With `page`: another random order of the custom products, the ones with the best click-through rate coming first more often. The cards of a page view send the same value, so that they show different products. Without it, a page keeps its own order.',
              schema: { type: 'integer', minimum: 0, maximum: 99 },
              example: 42
            },
            {
              name: 'replacement',
              in: 'query',
              required: false,
              description: 'With `page`: `1` when the card replaces a product Amazon does not know. When the sources of the page have nothing, or `slot` is past their number of cards, the custom products then the most clicked ones of the site are used.',
              schema: { type: 'integer', enum: [1] }
            }
          ],
          responses: {
            '200': {
              description:
                'The product. When Amazon fails, a cached copy older than `Redis.expire` may be served ' +
                '(see `timestamp`).',
              headers: rateLimitedHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Product' }
                }
              }
            },
            '400': errorResponse('Missing or repeated parameter, `id` that is not an ASIN, or `keyword` too long.', {
              error: 'Validation Error',
              message: 'Missing required parameter: id, keyword or page'
            }, rateLimitedHeaders),
            '404': errorResponse('Amazon reports that no product matches the ASIN or keyword.', {
              error: 'Product Not Found',
              message: 'No product found for identifier: B000000000'
            }, rateLimitedHeaders),
            '429': {
              description: 'Too many requests from this client IP in the current one-minute window.',
              headers: {
                ...rateLimitedHeaders,
                'Retry-After': {
                  description: 'Seconds until the rate limit window resets.',
                  schema: { type: 'integer', minimum: 0 }
                }
              },
              content: {
                // express-rate-limit sends its default plain message, not the JSON error shape
                'text/html': {
                  schema: { type: 'string' },
                  example: 'Too many requests, please try again later.'
                }
              }
            },
            '500': errorResponse('Unexpected error while fetching the product.', {
              error: 'Internal Server Error',
              message: 'An unexpected error occurred'
            }, rateLimitedHeaders),
            '502': errorResponse('The Amazon API call failed (authentication, Amazon server or network error).', {
              error: 'Bad Gateway',
              message: 'Amazon API returned an error'
            }, rateLimitedHeaders),
            '503': errorResponse(
              'The Amazon API quota is exhausted (Amazon answered 429), or Amazon calls are suspended ' +
              'after repeated failures (circuit breaker) and no cached copy of the product is available.', {
              error: 'Service Unavailable',
              message: 'Amazon API rate limit reached, retry later'
            }, {
              ...rateLimitedHeaders,
              'Retry-After': {
                description: 'Seconds to wait before retrying: advised by Amazon (60 by default) or remaining circuit breaker cooldown.',
                schema: { type: 'integer', minimum: 0 }
              }
            }),
            '504': errorResponse('The Amazon API did not answer in time.', {
              error: 'Gateway Timeout',
              message: 'Request timed out while fetching product data'
            }, rateLimitedHeaders)
          }
        }
      },
      '/products': {
        get: {
          tags: ['Products'],
          operationId: 'getProducts',
          summary: 'Get up to 10 Amazon products by ASIN in one request',
          description:
            'Returns one result per distinct ASIN, in request order. Each result carries the status ' +
            '`/product` would have answered for that ASIN (200, 404, 500, 502, 503 or 504), so one ' +
            'failing product does not fail the others. Products missing from the cache are fetched ' +
            'with a single Amazon call. The response is cacheable only when every result is 200. ' +
            `Shares the /product rate limit (${rateLimit} requests per minute and per client IP), a batch counting as one request.`,
          parameters: [
            {
              name: 'ids',
              in: 'query',
              required: true,
              description: `Comma-separated ASINs (10 uppercase letters or digits), ${MAX_BATCH_IDS} at most; spaces and duplicates are ignored.`,
              schema: { type: 'string', pattern: `^\\s*${ASIN}\\s*(,\\s*${ASIN}\\s*)*$` },
              example: 'B084DN3XVN,B08N5WRWNW'
            }
          ],
          responses: {
            '200': {
              description: 'One result per requested ASIN.',
              headers: rateLimitedHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ProductsResult' }
                }
              }
            },
            '400': errorResponse('Missing `ids`, more than 10 ASINs or a value that is not an ASIN.', {
              error: 'Validation Error',
              message: `Too many ids (max ${MAX_BATCH_IDS})`
            }, rateLimitedHeaders),
            '429': {
              description: 'Too many requests from this client IP in the current one-minute window.',
              headers: rateLimitedHeaders,
              content: {
                'text/html': {
                  schema: { type: 'string' },
                  example: 'Too many requests, please try again later.'
                }
              }
            }
          }
        }
      },
      '/click': {
        post: {
          tags: ['Statistics'],
          operationId: 'recordClick',
          summary: 'Record a click on a widget affiliate link',
          description:
            'Beacon sent by the widget with `navigator.sendBeacon` when its product link is followed. ' +
            'It has no body and no custom header, so browsers send it without a CORS preflight. ' +
            'Only aggregated daily counters are stored (and only when Redis is enabled), per product and ' +
            'per page (the `Referer` without query string or fragment): no IP address, user agent or cookie. ' +
            `Requests are rate limited to ${clickRateLimit} per minute and per client IP.`,
          parameters: [
            {
              name: 'effect',
              in: 'query',
              required: false,
              description: 'Appearance effect of the card, or effects played together joined by + (slide+pulse), for the comparison of the portal. An unknown value is ignored.',
              schema: { type: 'string', enum: [...EFFECT_VARIANTS] }
            },
            {
              name: 'id',
              in: 'query',
              required: true,
              description: 'Product ASIN.',
              schema: { type: 'string', pattern: '^[A-Z0-9]{10}$' },
              example: 'B084DN3XVN'
            }
          ],
          responses: {
            '204': {
              description: 'Click recorded (or ignored when statistics are disabled).',
              headers: {
                'Cache-Control': {
                  description: 'Always `no-store`.',
                  schema: { type: 'string', const: 'no-store' }
                }
              }
            },
            '400': errorResponse('Missing or invalid ASIN.', {
              error: 'Validation Error',
              message: 'Parameter id must be an ASIN'
            }),
            '429': {
              description: 'Too many clicks from this client IP in the current one-minute window.',
              content: {
                'text/html': {
                  schema: { type: 'string' },
                  example: 'Too many requests, please try again later.'
                }
              }
            }
          }
        }
      },
      '/view': {
        post: {
          tags: ['Statistics'],
          operationId: 'recordViews',
          summary: 'Record the product cards displayed by a page',
          description:
            'Beacon sent by the widget with `navigator.sendBeacon` once its cards are displayed, whatever ' +
            'cache the product came from: this is what the impression statistics count, not `/product` requests. ' +
            'It has no body and no custom header, so browsers send it without a CORS preflight. ' +
            'Only aggregated daily counters are stored (and only when Redis is enabled), per product and ' +
            'per page (the `Referer` without query string or fragment): no IP address, user agent or cookie. ' +
            `Requests are rate limited to ${viewRateLimit} per minute and per client IP.`,
          parameters: [
            {
              name: 'effect',
              in: 'query',
              required: false,
              description: 'Appearance effect of the card, or effects played together joined by + (slide+pulse), for the comparison of the portal. An unknown value is ignored.',
              schema: { type: 'string', enum: [...EFFECT_VARIANTS] }
            },
            {
              name: 'ids',
              in: 'query',
              required: true,
              description: 'Comma-separated ASINs, one per card shown (a repeated ASIN counts twice), up to 10.',
              schema: { type: 'string' },
              example: 'B084DN3XVN,B08N5WRWNW'
            },
            {
              name: 'visit',
              in: 'query',
              required: false,
              description: '`1` on the first impressions of the page in a browser tab session: they count a visit too.',
              schema: { type: 'string', enum: ['1'] }
            }
          ],
          responses: {
            '204': {
              description: 'Impressions recorded (or ignored when statistics are disabled).',
              headers: {
                'Cache-Control': {
                  description: 'Always `no-store`.',
                  schema: { type: 'string', const: 'no-store' }
                }
              }
            },
            '400': errorResponse('Missing or invalid ASINs, or more than 10.', {
              error: 'Validation Error',
              message: 'Missing required parameter: ids'
            }),
            '429': {
              description: 'Too many view beacons from this client IP in the current one-minute window.',
              content: {
                'text/html': {
                  schema: { type: 'string' },
                  example: 'Too many requests, please try again later.'
                }
              }
            }
          }
        }
      },
      '/widget.js': {
        get: {
          tags: ['Widget'],
          operationId: 'getWidget',
          summary: 'Get the embeddable widget script',
          description: 'Starts with the default theme when `Server.theme` is not `default`. Hashed copies are not modified.',
          responses: {
            '200': {
              description: 'Minified widget JavaScript. Short-lived so that integrations pick up new releases.',
              headers: widgetFileHeaders('public, max-age=3600'),
              content: {
                'application/javascript': { schema: { type: 'string' } }
              }
            },
            '404': widgetNotFound('widget.js'),
            '500': errorResponse('The widget file could not be served.', {
              error: 'Internal Server Error',
              message: 'An unexpected error occurred'
            }, widgetFileHeaders('no-store'))
          }
        }
      },
      '/widget.css': {
        get: {
          tags: ['Widget'],
          operationId: 'getWidgetCss',
          summary: 'Get the widget stylesheet (loaded by widget.js)',
          responses: {
            '200': {
              description: 'Minified widget CSS. Short-lived so that integrations pick up new releases.',
              headers: widgetFileHeaders('public, max-age=3600'),
              content: {
                'text/css': { schema: { type: 'string' } }
              }
            },
            '404': widgetNotFound('widget.css'),
            '500': errorResponse('The widget file could not be served.', {
              error: 'Internal Server Error',
              message: 'An unexpected error occurred'
            }, widgetFileHeaders('no-store'))
          }
        }
      },
      '/themes/{theme}.css': {
        get: {
          tags: ['Widget'],
          operationId: 'getWidgetThemeCss',
          summary: 'Get the stylesheet of an alternative theme (loaded by widget.js when it is active)',
          parameters: [
            { name: 'theme', in: 'path', required: true, schema: { type: 'string', enum: WIDGET_THEMES.filter(theme => theme !== 'default') } }
          ],
          responses: {
            '200': {
              description: 'Minified theme CSS. Short-lived so that integrations pick up new releases.',
              headers: widgetFileHeaders('public, max-age=3600'),
              content: {
                'text/css': { schema: { type: 'string' } }
              }
            },
            '404': widgetNotFound('themes/shelf.css')
          }
        }
      },
      '/widget.{hash}.{ext}': {
        get: {
          tags: ['Widget'],
          operationId: 'getVersionedWidgetFile',
          summary: 'Get a content-hashed copy of widget.js or widget.css, cacheable forever; theme stylesheets also have one (themes/{theme}.{hash}.css)',
          parameters: [
            { name: 'hash', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-f]{10}$' } },
            { name: 'ext', in: 'path', required: true, schema: { type: 'string', enum: ['js', 'css'] } }
          ],
          responses: {
            '200': {
              description: 'Minified widget file; its name changes whenever its content does.',
              headers: widgetFileHeaders('public, max-age=31536000, immutable'),
              content: {
                'application/javascript': { schema: { type: 'string' } },
                'text/css': { schema: { type: 'string' } }
              }
            },
            '404': widgetNotFound('widget.0123456789.js')
          }
        }
      },
      '/widget-manifest.json': {
        get: {
          tags: ['Widget'],
          operationId: 'getWidgetManifest',
          summary: 'Get the current hashed names of the widget files',
          responses: {
            '200': {
              description: 'Maps the stable file names to their content-hashed copies.',
              headers: widgetFileHeaders('public, max-age=3600'),
              content: {
                'application/json': {
                  schema: { type: 'object', additionalProperties: { type: 'string' } },
                  example: { 'widget.css': 'widget.495589d8a2.css', 'widget.js': 'widget.804de894f8.js' }
                }
              }
            },
            '404': widgetNotFound('manifest.json')
          }
        }
      },
      '/health': {
        get: {
          tags: ['Monitoring'],
          operationId: 'getHealth',
          summary: 'Health check',
          responses: {
            '200': {
              description: 'The server is up.',
              headers: cacheHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Health' }
                }
              }
            }
          }
        }
      },
      '/info': {
        get: {
          tags: ['Monitoring'],
          operationId: 'getInfo',
          summary: 'Server information',
          responses: {
            '200': {
              description: 'Name, version and exposed endpoints.',
              headers: cacheHeaders,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Info' }
                }
              }
            }
          }
        }
      }
    },
    components: {
      schemas: {
        Product: {
          type: 'object',
          required: ['image', 'title', 'url', 'brand', 'asin', 'price', 'timestamp', 'savings'],
          properties: {
            image: { type: 'string', format: 'uri', description: 'Large primary image URL.' },
            title: { type: 'string' },
            url: { type: 'string', format: 'uri', description: 'Product detail page URL (with the partner tag).' },
            brand: { type: 'string', description: 'Empty string when unknown.' },
            asin: { type: 'string', description: 'Empty string when unknown.' },
            price: {
              oneOf: [
                { type: 'string', description: 'Formatted price of the first offer, e.g. "24,99 €".' },
                { type: 'integer', const: -1, description: 'No offer available.' }
              ]
            },
            savings: {
              type: 'number',
              minimum: 0,
              description: 'Discount percentage of the first offer, 0 when none.'
            },
            oldPrice: {
              type: 'string',
              description: 'Formatted price Amazon counts the discount from, e.g. "29,99 €"; absent without a discount or when Amazon does not give it.'
            },
            currency: {
              type: 'string',
              pattern: '^[A-Z]{3}$',
              description: 'ISO 4217 currency code of the price, e.g. "EUR"; absent when there is no price or when Amazon does not give it.'
            },
            dealEnd: {
              type: 'string',
              format: 'date-time',
              description: 'End of the flash sale of the first offer; absent when it has none. It may have passed when served from the cache.'
            },
            dealClaimed: {
              type: 'number',
              minimum: 0,
              maximum: 100,
              description: 'Share of the flash sale already claimed, in percent; absent without a flash sale or when Amazon does not give it.'
            },
            salesRank: {
              type: 'integer',
              minimum: 1,
              description: 'Amazon sales rank on the marketplace, 1 selling the most; absent when Amazon does not give it.'
            },
            timestamp: {
              type: 'integer',
              description: 'Time the product was fetched from Amazon (Unix epoch, milliseconds); older than the request when served from the Redis cache.'
            }
          },
          example: {
            image: 'https://m.media-amazon.com/images/I/71example.jpg',
            title: 'Arduino Uno R3',
            url: 'https://www.amazon.fr/dp/B084DN3XVN?tag=partner-21',
            brand: 'Arduino',
            asin: 'B084DN3XVN',
            price: '24,99 €',
            currency: 'EUR',
            savings: 15,
            oldPrice: '29,40 €',
            timestamp: 1767268800000
          }
        },
        ProductsResult: {
          type: 'object',
          required: ['results'],
          properties: {
            results: {
              type: 'array',
              items: {
                type: 'object',
                required: ['id', 'status'],
                properties: {
                  id: { type: 'string', description: 'Requested ASIN.' },
                  status: { type: 'integer', enum: [200, 404, 500, 502, 503, 504] },
                  product: { $ref: '#/components/schemas/Product', description: 'Present when status is 200.' }
                }
              }
            }
          },
          example: {
            results: [
              { id: 'B084DN3XVN', status: 200, product: { image: 'https://m.media-amazon.com/images/I/71example.jpg', title: 'Arduino Uno R3', url: 'https://www.amazon.fr/dp/B084DN3XVN?tag=partner-21', brand: 'Arduino', asin: 'B084DN3XVN', price: '24,99 €', currency: 'EUR', savings: 15, timestamp: 1767268800000 } },
              { id: 'B000000000', status: 404 }
            ]
          }
        },
        Error: {
          type: 'object',
          required: ['error', 'message', 'timestamp'],
          properties: {
            error: { type: 'string', description: 'Short error category.' },
            message: { type: 'string', description: 'Human readable details.' },
            timestamp: { type: 'string', format: 'date-time' }
          }
        },
        Health: {
          type: 'object',
          required: ['status', 'version', 'timestamp', 'uptime', 'redis'],
          properties: {
            status: { type: 'string', const: 'ok' },
            version: { type: 'string', example: version },
            timestamp: { type: 'string', format: 'date-time' },
            uptime: { type: 'number', description: 'Process uptime in seconds.' },
            redis: { type: 'string', enum: ['connected', 'disconnected', 'disabled'] }
          }
        },
        Info: {
          type: 'object',
          required: ['name', 'version', 'author', 'source', 'endpoints'],
          properties: {
            name: { type: 'string', example: 'Amazon Modern Widgets (AMW)' },
            version: { type: 'string', example: version },
            author: { type: 'string' },
            source: { type: 'string', format: 'uri' },
            endpoints: {
              type: 'array',
              items: { type: 'string' },
              example: [`${basePath}/product`, `${basePath}/products`, `${basePath}/click`, `${basePath}/widget.js`, `${basePath}/health`, `${basePath}/info`]
            }
          }
        }
      },
      headers: {
        CacheControl: {
          description:
            '`public, max-age=<Server.httpCache>` on successful product and widget responses, ' +
            '`no-store` on every other response (errors, rate limiting, health and info).',
          schema: { type: 'string' },
          example: `public, max-age=${httpCache}`
        },
        RateLimit: {
          description: 'Remaining quota and seconds until reset (IETF draft-ietf-httpapi-ratelimit-headers-08).',
          schema: { type: 'string' },
          example: `"${rateLimit}-in-1min"; r=${rateLimit - 1}; t=60`
        },
        RateLimitPolicy: {
          description: 'Quota policy (IETF draft-ietf-httpapi-ratelimit-headers-08).',
          schema: { type: 'string' },
          example: `"${rateLimit}-in-1min"; q=${rateLimit}; w=60; pk=:cmVhbGx5IGxvbmcgc2hhMjU2:`
        }
      }
    }
  };
}

export { buildOpenApiSpec, OpenApiDocument, OpenApiOptions };
