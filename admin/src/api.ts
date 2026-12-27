/**
 * Client of the AMW administration API (<Server.path>/admin/api).
 */

import { activeSite } from './site';

export interface Status {
  stats: boolean;
  message?: string;
  retentionDays: number;
  version?: { release: string; revision: string | null; buildDate: string | null };
  // The AI features whose last call to Claude failed; older servers do not send it
  aiFailures?: AiFailure[];
}

// The message is the answer of the Claude API: text only
export interface AiFailure {
  feature: 'recommendation' | 'insights';
  since: string;
  lastFailure: string;
  count: number;
  message: string;
}

export interface DailyStats {
  date: string;
  cache: number;
  amazon: number;
  notfound: number;
  views: number;
  // Visits of pages with a card in view; null before they were counted, and on older servers
  visits?: number | null;
  clicks: number;
  // Requests sent to Amazon; null before they were counted, for a single site, and on older servers
  amazonCalls?: number | null;
}

export interface ProductStats {
  product: string;
  type: 'id' | 'keyword';
  value: string;
  title?: string;
  image?: string;
  url?: string;
  // When the cached copy was fetched from Amazon, absent when the product is not cached
  fetchedAt?: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

// Impressions are the products displayed by the page, each counted once per tab session
// (a page showing three products counts three), as identified by the cleaned Referer
export interface PageStats {
  url: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface DomainStats {
  domain: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface DomainTrend extends DomainStats {
  // ctr is null on days without impressions
  daily: { date: string; impressions: number; clicks: number; ctr: number | null }[];
}

export interface NotFoundStats {
  product: string;
  type: 'id' | 'keyword';
  value: string;
  // As Amazon last gave it, absent when never known; from Amazon, so text only
  title?: string;
  count: number;
  // Start of the absence; null for entries recorded by older versions
  firstSeen: string | null;
  lastSeen: string | null;
  // Amazon page of the product, when the server knows the marketplace
  url?: string;
  referers: { url: string; count: number }[];
}

export interface InsightRecommendation {
  title: string;
  detail: string;
}

// Summary and recommendations are model output derived from client-controlled
// data (page URLs): render them as text only, never as HTML or Markdown
export type Insights =
  | { available: false; reason: string }
  // The period was never analysed
  | { available: true; days: number; missing: true }
  | {
      missing?: undefined;
      available: true;
      days: number;
      generatedAt: string;
      model: string;
      cached: boolean;
      summary: string;
      recommendations: InsightRecommendation[];
    };

// Page title and URL come from third-party pages, keywords from an AI model: text only
export interface RecommendationEntry {
  hash: string;
  url: string;
  title: string;
  product: string | null;
  createdAt: string;
  editedAt?: string;
  suggested?: string | null;
  searchUrl?: string;
}

export type Recommendations =
  | { available: false; reason: string }
  | { available: true; total: number; items: RecommendationEntry[] };

export interface LlmUsage {
  feature: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  // In US dollars; null when the server does not know the price of the model
  estimatedCost: number | null;
}

// Secrets only say whether they are set: the server never sends their value
// env: the environment variable, null when there is none; envOnly: a secret with no configuration key
export type SettingEntry = { key: string; env: string | null; description: string } & (
  | { secret: true; configured: boolean; envOnly?: true }
  | { secret?: false; value: string | number | boolean | string[] | null }
);

export interface SettingsSection {
  title: string;
  entries: SettingEntry[];
}

export interface AmazonCheckResult {
  ok: boolean;
  marketplace: string;
  partnerTag: string;
  checkedAt: string;
  durationMs: number;
  // The previous result: repeated clicks do not call Amazon again
  cached: boolean;
  message: string;
  product?: { title: string; url: string };
}

export type StuffingMode = 'recommendation' | 'popular' | 'manual' | 'deals' | 'mix';
export type StuffingSource = Exclude<StuffingMode, 'mix'>;
export interface Banner { id: string; title: string; image: string; url: string; label?: string }
// A search of the Best deals view
export interface DealSearch extends DealsSearch {
  maxProducts: number;
}
// dealEnd: the end of its flash sale, as an ISO date
export interface DealPreview { asin: string; savings: number; dealEnd?: string; product?: { title?: string; image?: string; url?: string } }
// The Amazon search of deals mode: keywords are required by the API, the index narrows them
export interface DealsSearch {
  keywords: string;
  searchIndex: string;
  minSavingPercent: number;
}

export interface Stuffing {
  // Off adds no card, whatever the numbers; older servers have no switch
  enabled?: boolean;
  count: number;
  // recommendation: products chosen for the page content; manual: the products list, drawn at random
  mode: StuffingMode;
  containerId: string;
  // The cards of manual mode, the first fallback of recommendation mode
  products: string[];
  // Words of the article per card, 0 when only count applies
  wordsPerCard: number;
  // The number of cards of a site, by host, in place of count
  sites: Record<string, number>;
  // Older servers have no deals mode
  deals?: DealsSearch;
  // The searches of the Best deals view; older servers have none
  dealSearches?: DealSearch[];
  // Cards of the site's own, outside Amazon, named banner:<id> in the products; older servers have none
  banners?: Banner[];
  // The share of each source in mix mode; older servers have none
  weights?: Record<StuffingSource, number>;
  // The sites the server serves, which may get their own number
  allowedSites: string[];
  // Saving needs Redis, and cards need recommendations to show anything
  editable: boolean;
  recommendationEnabled: boolean;
  /** Whether the active site saved its own settings; absent for every site. */
  own?: boolean;
}

export interface EffectSetting {
  mode: string;
  // When the running test started (ISO date)
  startedAt?: string;
  // When it stops by itself, for a test given a duration
  endsAt?: string;
  own?: boolean;
  // The effects compare mode draws from
  effects: string[];
  // The animation length of some effects, in ms; the others keep the widget's
  durations?: Record<string, number>;
  // Saving needs Redis
  editable: boolean;
}

export interface Site {
  host: string;
  description: string;
  // Only shown in the portal, empty when not set
  url: string;
  // Empty: the links carry Amazon.partnerTag
  partnerTag: string;
  // Whether its pages may spend Claude credits; older servers have no switch
  recommendations?: boolean;
}

export interface SitesSetting {
  sites: Site[];
  // False while the list is still the one of Server.allowedSites
  saved: boolean;
  // Amazon.partnerTag: the tracking ID of the sites without their own
  defaultTag: string;
  recommendationEnabled: boolean;
  // Saving needs Redis or Admin.settingsFile
  editable: boolean;
}

export interface ThemeTest {
  mode: 'off' | 'compare';
  themes: string[];
  // The theme of the active site, when it chose one; defaultTheme otherwise
  theme?: string;
  startedAt?: string;
  endsAt?: string;
  own?: boolean;
  // Server.theme: the control group when it is compared
  defaultTheme: string;
  // Saving needs Redis
  editable: boolean;
}

/** The figures of one day of an A/B test group; ctr is null without impressions. */
export interface VariantDay { date: string; views: number; clicks: number; ctr: number | null }

export interface ThemeStats {
  theme: string;
  views: number;
  clicks: number;
  ctr: number;
  /** Older servers do not send it. */
  daily?: VariantDay[];
}

export interface EffectStats {
  effect: string;
  views: number;
  clicks: number;
  ctr: number;
  daily?: VariantDay[];
}

export class UnauthorizedError extends Error {}

// localStorage: the session survives closing the tab or the browser until the token expires
// (Admin.tokenTtl, 10 days by default) or an admin signs out, which ends every session
const TOKEN_KEY = 'amw-admin-token';

// Resolved against the page URL so that the portal works under any Server.path
function apiUrl(path: string): string {
  return new URL(`api/${path}`, window.location.href).toString();
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/** Forgets the token of this browser only, e.g. once the server refused it. */
export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/**
 * Signs out: the server revokes every session, so that a copy of the token is of no use either.
 * The browser forgets its token first and whatever the answer: an unreachable server must not
 * keep the admin signed in.
 */
export async function signOut(): Promise<void> {
  const token = getToken();
  logout();
  if (!token) return;
  try {
    await fetch(apiUrl('logout'), { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // Offline: the token expires on its own
  }
}

export async function login(password: string): Promise<void> {
  const response = await fetch(apiUrl('login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  if (response.status === 401) {
    throw new UnauthorizedError('Invalid password');
  }
  if (response.status === 429) {
    throw new Error('Too many attempts, try again later');
  }
  if (!response.ok) {
    throw new Error(`Login failed (HTTP ${response.status})`);
  }
  const { token } = await response.json();
  localStorage.setItem(TOKEN_KEY, token);
}

async function request<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method,
    headers: {
      Authorization: `Bearer ${getToken() ?? ''}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (response.status === 401) {
    logout();
    throw new UnauthorizedError('Session expired');
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(answer.message || `Request failed (HTTP ${response.status})`);
  }
  return answer as T;
}

export const getStatus = () => request<Status>('status');
// Uses one call of the Amazon quota: only on demand
export const testAmazon = () => request<AmazonCheckResult>('amazon/test', 'POST');
// The settings below belong to the active site of the portal: each site may set its own
const ofSite = (path: string) => (activeSite.value ? `${path}?site=${encodeURIComponent(activeSite.value)}` : path);

export const getStuffing = () => request<Stuffing>(ofSite('stuffing'));
// Without the custom products, their banners and the deals searches: the server keeps the lists left out
export type StuffingValues = Pick<Stuffing, 'enabled' | 'count' | 'mode' | 'containerId' | 'wordsPerCard' | 'sites'> & Partial<Pick<Stuffing, 'deals' | 'weights'>>;
export interface ProductPreview {
  id: string;
  // 200, or 404 when Amazon does not return it
  status: number;
  // price: as Amazon displays it, with the time it was fetched (epoch ms); absent without an offer
  product?: { title?: string; image?: string; url?: string; price?: string; savings?: number; timestamp?: number };
}
// Uses the Amazon quota for the products not in the cache
export const previewProducts = (ids: string[]) => request<{ results: ProductPreview[] }>(`products?ids=${ids.map(encodeURIComponent).join(',')}`);
export const saveStuffing = (values: StuffingValues) => request<Stuffing>(ofSite('stuffing'), 'PUT', values);
// The list alone, whatever the other Stuffing settings
export const saveDealSearches = (searches: DealSearch[]) => request<Stuffing>(ofSite('stuffing/deals'), 'PUT', { searches });
export const previewDeals = (search: DealSearch) => request<{ results: DealPreview[] }>(`deals/preview?${new URLSearchParams({
  keywords: search.keywords, searchIndex: search.searchIndex, minSavingPercent: String(search.minSavingPercent), maxProducts: String(search.maxProducts)
})}`);
export const saveStuffingProducts = (products: string[], banners?: Banner[]) =>
  request<Stuffing>(ofSite('stuffing/products'), 'PUT', banners ? { products, banners } : { products });
export const getEffect = () => request<EffectSetting>(ofSite('effect'));
export const saveEffect = (mode: string, effects: string[], days?: number) => request<EffectSetting>(ofSite('effect'), 'PUT', { mode, effects, ...(days ? { days } : {}) });
// The effect stays as it is; an empty object gives every effect the widget's duration back
export const saveEffectDurations = (mode: string, effects: string[], durations: Record<string, number>) =>
  request<EffectSetting>(ofSite('effect'), 'PUT', { mode, effects, durations });
export const getSites = () => request<SitesSetting>('sites');
export const saveSites = (sites: Site[]) => request<SitesSetting>('sites', 'PUT', { sites });
export type ButtonLabel = 'offer' | 'price' | 'view' | 'buy';
export interface ButtonLabelSetting {
  label: ButtonLabel;
  mode: 'off' | 'compare';
  labels: ButtonLabel[];
  startedAt?: string;
  endsAt?: string;
  own?: boolean;
  editable: boolean;
}
export interface LabelStats { label: string; views: number; clicks: number; ctr: number; daily?: VariantDay[] }
export const getButtonLabel = () => request<ButtonLabelSetting>(ofSite('button-label'));
// days: the planned duration of a test being started; without it, the test runs until stopped
const duration = (days?: number) => (days ? { days } : {});
export const saveButtonLabel = (label: ButtonLabel, mode: 'off' | 'compare', labels: ButtonLabel[], days?: number) =>
  request<ButtonLabelSetting>(ofSite('button-label'), 'PUT', { label, mode, labels, ...duration(days) });
export const getLabelStats = (days: Period) => request<LabelStats[]>(`stats/labels?${periodQuery(days)}${siteQuery(activeSite.value)}`);
export const getThemeTest = () => request<ThemeTest>(ofSite('theme-test'));
export const saveThemeTest = (mode: ThemeTest['mode'], themes: string[], theme?: string, days?: number) =>
  request<ThemeTest>(ofSite('theme-test'), 'PUT', { mode, themes, ...(theme ? { theme } : {}), ...duration(days) });

/** An A/B test that ended, as the server recorded it. */
export interface AbHistoryEntry {
  kind: 'theme' | 'effect' | 'label';
  variants: string[];
  control: string;
  startedAt?: string;
  endedAt: string;
  endsAt?: string;
  reason: 'kept' | 'stopped' | 'expired';
  kept: string;
  results?: { name: string; views: number; clicks: number }[];
}
export const getAbHistory = () => request<{ tests: AbHistoryEntry[]; editable: boolean }>(ofSite('ab-history'));
/** The last `days` days up to today, or the days from `from` to `to` (YYYY-MM-DD, UTC), both included. */
export type Period = number | { from: string; to: string };

export function periodQuery(period: Period): string {
  return typeof period === 'number'
    ? `days=${period}`
    : `from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`;
}

/** How many days a period covers. */
export function periodLength(period: Period): number {
  return typeof period === 'number' ? period : Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86400000) + 1;
}

/** A short name for files and labels: 30d, or 2026-11-01_2026-11-09. */
export function periodSlug(period: Period): string {
  return typeof period === 'number' ? `${period}d` : `${period.from}_${period.to}`;
}

export const getThemeStats = (days: Period) => request<ThemeStats[]>(`stats/themes?${periodQuery(days)}${siteQuery(activeSite.value)}`);
export const getEffects = (days: Period) => request<EffectStats[]>(`stats/effects?${periodQuery(days)}${siteQuery(activeSite.value)}`);
export const getSettings = () => request<SettingsSection[]>('settings');
export interface TunableValues {
  theme: string;
  httpCache: number;
  rateLimit: number;
  clickRateLimit: number;
  viewRateLimit: number;
  recommendations: boolean;
  dailyLimit: number;
  fallback: boolean;
  insights: boolean;
}
export interface Tunables {
  configured: TunableValues;
  overrides: Partial<TunableValues>;
  effective: TunableValues;
  themes: string[];
  editable: boolean;
}
export const getTunables = () => request<Tunables>('tunables');
// Replaces every change: a setting left out follows the configuration file again
export const saveTunables = (overrides: Partial<TunableValues>) => request<Tunables>('tunables', 'PUT', overrides);
// The settings changed in the portal, as a file to keep and import back
export const exportSettings = () => request<Record<string, unknown>>('settings/export');
export const importSettings = (backup: unknown) => request<{ imported: string[] }>('settings/import', 'POST', backup);
// The figures of one site of the Sites page, or of every site when empty
const siteQuery = (site: string) => (site ? `&site=${encodeURIComponent(site)}` : '');
export const getDaily = (days: Period, site = '') => request<DailyStats[]>(`stats/daily?${periodQuery(days)}${siteQuery(site)}`);
// The most the API returns: the tables page through these rows in the browser
export const MAX_ROWS = 500;

export const getProducts = (days: Period, site = '', sort: PageSort = 'impressions', limit = MAX_ROWS) =>
  request<ProductStats[]>(`stats/products?${periodQuery(days)}&sort=${sort}&limit=${limit}${siteQuery(site)}`);
export const getProductCount = (days: Period, site = '') => request<{ count: number }>(`stats/products/count?${periodQuery(days)}${siteQuery(site)}`);
export type PageSort = 'clicks' | 'impressions' | 'ctr';
export const getPages = (days: Period, sort: PageSort = 'clicks', site = '', limit = MAX_ROWS) =>
  request<PageStats[]>(`stats/pages?${periodQuery(days)}&sort=${sort}${siteQuery(site)}&limit=${limit}`);
export const getDomains = (days: Period) => request<DomainStats[]>(`stats/domains?${periodQuery(days)}`);
export const getDomainTrends = (days: Period, limit = 5) => request<DomainTrend[]>(`stats/domains/daily?${periodQuery(days)}&limit=${limit}`);
export const getNotFound = (days: Period, site = '', limit = MAX_ROWS) => request<NotFoundStats[]>(`stats/notfound?${periodQuery(days)}&limit=${limit}${siteQuery(site)}`);
export const getLlmUsage = (days: Period) => request<LlmUsage[]>(`stats/llm?${periodQuery(days)}`);
// The last analysis of the period: fast, never calls the AI model
export const getInsights = (days: number, site = '') => request<Insights>(`insights?days=${days}${siteQuery(site)}`);
// Slow (10 to 60 s, an AI model analyses the statistics) and billed: only on demand
export const generateInsights = (days: number, site = '') => request<Insights>(`insights?days=${days}${siteQuery(site)}`, 'POST');

export const getRecommendations = () => request<Recommendations>('recommendations');
export const updateRecommendation = (hash: string, product: string | null) =>
  request<RecommendationEntry>(`recommendations/${hash}`, 'PUT', { product });

// The URL a CDN caches for a page: the portal is served from <Server.path>/admin/
export function productUrlOfPage(hash: string): string {
  return new URL(`../product?page=${hash}`, window.location.href).toString();
}

/**
 * Product data comes from Amazon and referers from third-party pages: only
 * http(s) URLs are rendered as links or images.
 */
export function safeUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}
