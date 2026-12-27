# Administration portal

AMW ships a small web portal, served at `<Server.path>/admin/` (`/amw/admin/` by
default), that shows how the widgets are used: hits, clicks, the most displayed
products, the best performing pages, the products to replace, AI-generated
insights and the settings in use.

New to the portal? The [portal user manual](admin-manual.md) walks through it task by task.

## Enabling it

| Setting | Environment variable | Default | Description |
|---|---|---|---|
| `Admin.enabled` | `AMW_ADMIN_ENABLED` | `false` | Serves the portal and its API. |
| — | `AMW_ADMIN_PASSWORD` | — | Required, at least 12 characters: the server refuses to start without it. |
| — | `AMW_ADMIN_SECRET` | random | Token signing key, 32 characters at least. When unset, admins are logged out on every restart. |
| `Admin.tokenTtl` | `AMW_ADMIN_TOKEN_TTL` | `864000` | Session lifetime, in seconds (10 days by default). |
| `Admin.loginRateLimit` | `AMW_ADMIN_LOGIN_RATE_LIMIT` | `10` | Failed logins allowed per IP every 15 minutes. |
| `Admin.allowedIps` | `AMW_ADMIN_ALLOWED_IPS` | `[]` | Addresses or CIDR ranges allowed to reach the portal; empty allows every address. See [below](#allowed-ips). |
| `Admin.settingsFile` | `AMW_ADMIN_SETTINGS_FILE` | `""` | JSON file holding the settings changed in the portal; empty keeps them in Redis. See [below](#settings-file). |
| `Admin.insights` | `AMW_ADMIN_INSIGHTS` | `false` | AI insights written by Claude (see [Privacy](#privacy)). Also needs `ANTHROPIC_API_KEY`. |
| — | `ANTHROPIC_API_KEY` | — | Claude API key, environment only, used by the insights. |

### Sessions

After logging in, the portal keeps its token in the browser's `localStorage`: the session
survives closing the tab or the browser until `Admin.tokenTtl` (10 days by default)
has elapsed or an admin clicks **Sign out** (bottom of the activity bar). Shorten it on a shared computer.

- **Sign out ends every session**, in every browser, not only the current one: the portal has a
  single password, so there is no session of one admin to target. A token copied from the browser
  (shared computer, leaked `localStorage`) stops working at once. The revocation is kept in the
  settings store (Redis, or `Admin.settingsFile` when set), so it holds across restarts and
  for every AMW process sharing it; without either, it lasts until the next restart. The
  [MCP token](mcp.md) is not affected.

- Set `AMW_ADMIN_SECRET` (a random string of 32 characters at least, e.g. `openssl rand -base64 32`),
  otherwise every restart or update of the server logs admins out. The server refuses to start
  with a shorter one: whoever guesses it can sign a session without the password.
- Tokens are not stored on the server, so one cannot be revoked before it expires: to end
  every session at once, change `AMW_ADMIN_SECRET` or `AMW_ADMIN_PASSWORD` and restart.

Statistics are stored in Redis (`Redis.enabled: true`): without Redis the portal only
shows the settings and says that statistics are unavailable. Daily counters are kept 90 days.

### Restricting the portal to your addresses { #allowed-ips }

`Admin.allowedIps` lists the IP addresses, or CIDR ranges, that may reach the portal and its API,
login included. Other addresses get a 403 before the login form is even checked.

```yaml
Admin:
  allowedIps: ["203.0.113.7", "10.0.0.0/8", "2001:db8::/32"]
```

or `AMW_ADMIN_ALLOWED_IPS='["203.0.113.7","10.0.0.0/8"]'`. An invalid entry stops the server at
startup. The list is read from the configuration only, never from the portal: a mistake there
would lock you out, and a stolen session could lift it.

- The address checked is the one AMW derives from
  [`Server.trustProxy`](../installation/configuration.md#server). Behind a reverse proxy (or
  Cloudflare) that is not trusted, every request carries the proxy's address: either nobody gets
  in, or everybody does if that address is listed. Count every hop, Cloudflare included.
- With `Server.trustProxy: true`, any client can forge its address in `X-Forwarded-For`, and the
  filter is useless; the server logs a warning at startup.
- A dynamic home address changes: prefer a VPN or a fixed range, and keep a way to edit the
  configuration on the server if you get locked out.

### Where the portal keeps its settings { #settings-file }

The sites, stuffing, effects, theme test and live settings changed in the portal override the
configuration files. By default they live in Redis, next to the cache: a Redis without
persistence, or a `FLUSHALL` meant to empty the cache, brings them back to the configuration
values. `Admin.settingsFile` keeps them in a JSON file instead:

```yaml
Admin:
  settingsFile: /app/data/settings.json
```

- The server checks at startup that the directory exists and is writable. The file is created by
  the first save, written in full each time through a temporary file, and re-read every minute,
  so several processes sharing it end up with the same values.
- A setting the file does not hold yet is still read from Redis: switching loses nothing, and
  the next save of that setting moves it to the file.
- The Docker image is read-only except `/app/data`: mount a volume there
  (`-v amw-data:/app/data`). A bind mount must be writable by the user `1001`.
- The file can be backed up, or edited by hand while the server runs: an invalid file is ignored
  with a warning, and the portal refuses to save rather than overwrite it.

## Dashboard

An **activity bar** on the left (at the
bottom of the screen on phones) switches between views, those of the active site at the top, under
*Measure* and *Optimize*, and those of every site (Amazon quota, AI cost, Server settings) at the bottom. It
names the views on wide screens and shows their icons alone on narrower ones. The AMW logo and title lead
back to the overview, and a **title bar** shows the
current view, the active site with its gear, the period selector (1, 7, 30 or 90 days up to today,
or **Custom** dates within the last 90 days) and a refresh button. The period applies to every view except the products to replace and the keywords, which
are running lists, and the settings.

**The active site.** The portal opens on the site used last, remembered by the browser, or on the
first of your [sites](#sites). Sites are only added, edited and removed with the **gear** to the
right of the site list, at the top of the page; with no site yet, the views ask to add one there.
Every view but the **Server settings**
shows this site only: there is no view of every site together, apart from the
[Amazon quota](#amazon-quota), shared by the whole Associates account. The switcher of the title
bar changes the active site, and its **gear** opens the list of sites. **Settings of each site.** Stuffing, the appearance effect, the theme (and the theme test)
and the button label belong to the active site. A site follows the settings of every site until
you save its own in the portal; from then on, its changes leave the other sites alone. The A/B
tests are measured per site, and only one runs at a time on a site. AMW counts the figures of each listed site separately since 5.5: the days
before show nothing. A product to replace belongs to a site while one of its pages still embeds
it.

| View | Address | Content |
|---|---|---|
| **Overview** | `#/overview` | Key figures (visits of the pages with a card in view, counted once per page and browser tab session with no cookie nor identifier, from this version on; impressions, distinct products shown over the period, product requests, share served from the Redis cache, products not found, clicks, overall click-through rate), the hits per day / clicks per day charts, and the daily click-through rate of the site (blank on days without impressions), beside its 5 pages with the most clicks. |
| **Products** | `#/products` | Most displayed products, or ranked by clicks or CTR with a click on the column header (the server ranks every product before the row limit): impressions, clicks and click-through rate per product, and how long its copy has been in the cache (fetched from Amazon at most 24 hours ago, the exact time on hover; `—` when it is not cached). A product no longer in the cache keeps the last title Amazon returned, with a generic picture and no link; *Unknown title* when AMW never kept one. |
| **Pages** | `#/pages` | Best performing pages: the pages embedding the widget (top 20) with their impressions, clicks and click-through rate. Click a column header to rank them by impressions, clicks or CTR. |
| **To replace** | `#/notfound` | Products Amazon no longer returns and still requested over the period (by their last failed lookup; the number of failed lookups counts from the first one), with how long they have been missing (hours, then days after 48 h), a link to their Amazon page (product page for an ASIN, search for a keyword) and the pages where they are still embedded. Click the *Failed lookups*, *Missing for* or *Pages* header to rank them. |
| **AI Recommendation** | `#/keywords` | Pages of the active site with a [widget without an `id`](widget.md#auto) and the Amazon search chosen for them, with a search field. Edit the keywords by hand, or empty them so that the page has no chosen product; see [Keywords](#keywords). *Without keywords*, at the top, keeps the pages left without them. |
| **AI cost** | `#/aicost` | At the bottom of the menu, shared by every site: the [estimated cost](#ai-cost) of the Claude API calls of the period. |
| **Design** | `#/abtests` | The theme, appearance effect and button label of the site, each in a block that unfolds, previewed, applied or compared in an A/B test, with the click-through rate of each over the period; see [Design](#effects). |
| **Stuffing** | `#/stuffing` | [Cards added to the articles](integration.md#stuffing): an on/off switch (off by default), the numbers of cards, the share of each source of products (sliders making 100 %) and, for the best deals, the search. |
| **Custom products** | `#/custom` | The products you choose for the active site, 20 at most: added with **+**, moved with the arrows, removed with the bin, each shown with its image and title. They are the cards of the custom list source, and complete the other sources. The cards [draw them at random](integration.md#custom-products), whatever their order in the list, and more often those with the best click-through rate. **Banners** of your own, outside Amazon (an id, a title, an https image, a link and an optional button text), can join the list: their cards show no price, no *#Amazon* ribbon and no affiliate disclosure, cost no Amazon call and count no statistics; the other sources show Amazon products only. A product not in the cache is looked up on Amazon, which uses one call of the quota. Saving the list leaves the other Stuffing settings as they are. |
| **Best deals** | `#/deals` | The searches the best deals cards of the active site draw from, 5 at most: keywords, category, smallest discount and most products for each. **Preview** shows the products of the cards in their order, with their discount and a *Flash sale* tag; a search is cached 24 hours, previews included, so it costs up to 3 Amazon calls (3 pages) a day. |
| **AI** | `#/insights` | The AI-generated summary and recommendations, see [Insights (AI)](#insights). |
| **Sites** | `#/sites` | Opened with the gear of the site switcher, not from the activity bar: your sites, with a description, a URL and a tracking ID each, the only ones that may show the widget and get recommendations. See [Sites](#sites). |
| **Amazon quota** | `#/quota` | The [estimate](#amazon-quota) of your Amazon quota, shared by every site, against the calls of every site over the last 30 days. |
| **Server settings** | `#/settings` | The settings of every site. Settings in use since the server started, available without Redis. Each one shows its name in the configuration files, its environment variable (marked *environment only* for the secrets that have no configuration key, such as `Admin.password`) and what it does. Otherwise read-only: change the configuration file or the environment variables, then restart. Secrets are never displayed, only whether they are configured. The [**Test the Amazon API**](#amazon-test) button checks the Amazon settings. It is also where you change the [live settings](#live-settings), stored in Redis or in `Admin.settingsFile`. |

**Click-through rates** are colored against the click-through rate of the active site over the
period, the one of the overview: green from 1.25 times it, red under 0.75 times, neutral in
between, and plain grey under 100 impressions, too few to judge. The tooltip gives the comparison.

**Tables** show 25, 50, 100 or 200 rows per page (chosen below the table and remembered by the
browser), up to the 500 first rows. The search field above the products, pages and products to
replace filters the loaded rows: title, ASIN or keywords, and page URLs. Their **Export CSV**
button downloads every loaded row matching the search, not only the page on screen; the overview also exports the daily
figures and all the sites. Files are comma-separated UTF-8 with CTR as a ratio (`0.05` for
5 %). Cells starting with `=`, `+`, `-` or `@` get a leading `'`, because titles and URLs come
from third parties and must not run as formulas in a spreadsheet.

The selected view is kept in the address (`/amw/admin/#/pages`), so reloading the page,
bookmarking a view and the browser back button all work.

- **Keyboard**: <kbd>Tab</kbd> reaches the activity bar, the arrow keys (and
  <kbd>Home</kbd> / <kbd>End</kbd>) move between views, <kbd>Enter</kbd> or
  <kbd>Space</kbd> opens the focused one.
- **Theme**: light or dark, following the system preference by default. The sun / moon
  button at the bottom of the activity bar switches it; the choice is remembered in the
  browser. The sign out button sits below it.

### Screenshots

All the data below is fictitious.

=== "Overview"

    ![The Overview view of the portal](../assets/screenshots/admin-overview.png){ loading=lazy }

    Key figures, charts, click-through rate per site and Amazon quota.

=== "Products"

    ![The Products view of the portal](../assets/screenshots/admin-products.png){ loading=lazy }

    Most displayed products.

=== "Pages"

    ![The Pages view of the portal](../assets/screenshots/admin-pages.png){ loading=lazy }

    Best performing pages, with sorting, the site filter, pagination and the CSV export.

=== "To replace"

    ![The To replace view of the portal](../assets/screenshots/admin-notfound.png){ loading=lazy }

    Products the Amazon API does not return.

=== "Insights"

    ![The Insights view of the portal](../assets/screenshots/admin-insights.png){ loading=lazy }

    AI-generated summary and recommendations.

=== "Settings"

    ![The Settings view of the portal](../assets/screenshots/admin-settings.png){ loading=lazy }

    Settings in use, secrets hidden, and the Amazon test.

### Impressions, clicks and pages

- An **impression** is one product displayed by a page during a visit, reported with
  the `/view` beacon whatever cache the product came from (browser, CDN, the widget's own
  5-minute cache). Within one browser tab session, a product counts once per page: reloading
  the page or showing the product twice adds nothing. A page showing three products counts
  three impressions per visit, and lazy loaded cards only count once they load. Products not
  found are not impressions. Direct API calls to `/product`, and visitors whose browser blocks
  the beacon, are not counted.
- Impressions measure **tab sessions, not people**: the widget only remembers them in the
  browser's `sessionStorage`, with no cookie and no identifier, so a new tab or another
  browser counts again. Where `sessionStorage` is blocked, a reload also counts again.
- **Product requests** are the lookups that reached AMW (`Cache`, `Amazon` and `Not
  found` in the chart). They fall when a CDN serves the products: this measures the load
  on the server and the Amazon quota, not the audience.
- A **click** is one `/click` beacon, sent by the widget when its affiliate link is
  followed.
- A **product** is an ASIN. Keywords only appear for the days recorded before impressions
  were reported by the widget.
- A **product to replace** is one the Amazon API reported as missing, so its card stays hidden. It
  is not always gone from the site: Amazon answers the same way for a product its API cannot
  serve, and a request with `Amazon.condition: New` may leave out one sold used. A product without
  an offer or an image is not concerned: its card is shown without a price or an image. It leaves the list as soon
  as Amazon returns it again (back in the catalogue), with the pages recorded for it.
- **Days are UTC**: the counters roll over at midnight UTC, so evening traffic in
  Europe or America may be counted on the next day.
- The **page** is the `Referer` header of the product request or of the click beacon,
  reduced to its origin and path: the query string and the fragment are dropped, as
  they may carry personal or session data. Requests without a usable `Referer` count in
  the global figures but in no page.

!!! note "Browsers often send only the site, not the page"
    Under the default `strict-origin-when-cross-origin` referrer policy, browsers only
    send the origin (`https://blog.example/`) on cross-origin requests, so pages of a
    same site are grouped together when AMW runs on another domain. The recommended
    setup, AMW proxied under the same origin as your site (see
    [Reverse proxy](../installation/reverse-proxy.md)), gets the full page path;
    otherwise set a less strict `Referrer-Policy` on your site, such as
    `no-referrer-when-downgrade`. **Firefox and Safari ignore it** between two different sites
    and still send the origin only.

The `Referer` is sent by the client and can be forged: every set is bounded (1,000
pages and 1,000 products per day, 500 products to replace, 20 pages per missing
product) and the portal only renders `http(s)` URLs as links, opened with
`rel="noopener noreferrer"`.

!!! warning "Statistics share Redis with the product cache"
    They are stored in the same Redis as the cached products. The repository's Redis
    configuration evicts any key when it reaches `maxmemory` (`allkeys-lru`, 256 MB),
    so under memory pressure old statistics can disappear along with cached products.
    Give Redis enough memory for both, or point AMW to a Redis whose eviction policy
    fits your retention needs.

## Insights (AI) {#insights}

The analysis covers the **active site** only: its daily figures, products, pages and products to
replace. Each site keeps its own last report per period.

The insights, in the **AI** view, are the only place where the portal uses AI: they send the
statistics of the selected period to Claude (Claude Opus 5.5, through the Anthropic API)
and show what Claude makes of them:

- a **summary** of the period in 3 to 6 sentences;
- at most 6 **recommendations**, each naming the pages or products concerned, for
  example a page that gets many impressions but few clicks, a product Amazon no longer knows
  to replace on a given page, or a traffic trend.

Claude only sees the figures the portal already shows (see [AI insights](#ai-insights)
for the exact list): no IP address, user agent or cookie, which AMW never stores anyway.

!!! note "Enabling it"
    The feature is disabled by default. Set `Admin.insights: true` (or
    `AMW_ADMIN_INSIGHTS=true`) and put your Claude API key in `ANTHROPIC_API_KEY`
    (for Docker, in `.env`), then restart AMW. Each analysis is billed to your
    Anthropic account, a few thousand tokens per call.

- Opening the view never calls Claude: it shows the last analysis of the selected
  period, whatever its age, with when it was generated and by which model. A period
  never analysed shows a **Generate** button.
- **Generate** / **Regenerate** asks Claude for a new analysis of the period. It takes
  10 to 60 seconds: a progress indicator shows meanwhile. Clicks within a minute of the
  previous analysis return it instead of making a new call.
- The last analysis of each period is stored in Redis (kept 90 days, like the
  statistics), so it survives a restart.
- When the feature is disabled the view says why and how to enable it.
- The content is labelled **AI-generated**: it can be wrong, check it before acting on
  it. It is derived from client-controlled data (page URLs), so the portal renders it
  as plain text only, never as HTML or Markdown.

## Keywords { #keywords }

The **AI Recommendation** view (formerly *Keywords*) lists the pages whose keywords were chosen by Claude, most recent first:
the page, its title, the keywords, and a link to see what Amazon returns for them. It needs
[`Recommendation.enabled`](../installation/configuration.md#recommendation). Like the other
tables, it can be searched, paged and exported as CSV.

A manual edit is kept like any recommendation, without expiry, and the first suggestion from
Claude stays shown next to it. It is not billed and Claude is not called again for this page.
AMW uses it for the next request it receives, but **a product already cached stays until it
expires**: up to 24 hours in a CDN or a browser. To apply it sooner, purge the URL shown after
saving, `<path>/product?page=<md5>`, in your CDN; browsers keep their copy until it expires.

## Estimating the Amazon quota {#amazon-quota}

The **Amazon quota** view estimates your [Amazon quota](caching.md#amazon-api-quotas), shared by
every site: type the shipped
revenue of the last 30 days, taken from your Associates reports, and compare the result with the
Amazon calls of every site over the last 30 days.

- The amount stays in your browser (`localStorage`) and is never sent to the server.
- It is an **estimate**: only Amazon knows your real allocation, its rule names no currency, and
  the portal assumes at least one request per second, which the rule does not state.
- A chart shows, for each day of the period, the share of the daily quota used: Amazon calls that
  day divided by the estimated daily quota, with a 100 % line. Days above it are in red: Amazon
  throttled the calls. **Figures per day** lists the same values as a table. Without a revenue,
  the chart shows the calls per day.
- AMW counts every request it sends to Amazon (product lookups, batches, the previews of the
  Stuffing page, the Amazon test) since 5.5. Earlier days are *estimated* from the lookups that
  went to Amazon, which count the products remembered as not found without a call.
- When the busiest day stays below a quarter of the quota, the chart follows the calls and leaves
  the 100 % line out, so that small shares stay visible.
## Estimated AI cost {#ai-cost}

The **AI cost** view, at the bottom of the menu with the views of every site, shows what the Claude API calls of the period (AI insights and product
recommendations) should cost: calls and tokens per feature and model, and an amount in US
dollars computed from a table of list prices kept in the code.

- It is an **estimate**: the Anthropic invoice is the reference, and the prices of the table
  can become outdated with a release of AMW. A model missing from the table shows its tokens
  and no price, and the total then says so.
- Calls are counted from the upgrade on, including those whose answer is refused or unusable,
  which are billed too. Counters are kept 90 days like the other statistics, and require Redis.
## Testing the Amazon API {#amazon-test}

The **Test the Amazon API** button of the Settings view runs a real product search with the
settings of the server, then says whether Amazon accepted the credentials, the partner tag
and the marketplace, or what to check.

- Each test uses **one call of your Amazon quota**, and only runs when you click. A click
  less than 10 seconds after a test shows its result again without calling Amazon.
- It also checks that the links Amazon returns carry your partner tag.
- It bypasses the circuit breaker, so it also works while AMW has stopped calling Amazon.
- Changing a setting needs a restart of the server before the test can see it.

## Sites {#sites}

The **gear** next to the site switcher opens the **Sites** view,
which shows one card per site. **Add a site** opens a new card. The pencil of a card
turns it into a form, saved with **Save** or left unchanged with **Cancel**. The bin removes a site
once confirmed in its card. Each change is saved at once. Each site has:

- a **host**, lowercase with the port if not the default (`www.example.com`, `localhost:8082`);
  list `example.com` and `www.example.com` if you use both;
- a **description** and a **URL**, shown in the portal only;
- a **tracking ID**, see [below](#partner-tags).

Only these sites may show the widget and, when recommendations are on, spend Claude credits. An
empty list allows every site, without recommendations. The list starts as `Server.allowedSites`
(with the tracking IDs set per site before 5.5); once saved, it replaces that setting, which then
only applies again if the portal setting is removed from Redis or `Admin.settingsFile`. The API and
CORS apply a change within a minute, pages when `widget.js` leaves the caches, up to an hour later.

### Tracking ID per site {#partner-tags}

Each site can have its own Amazon tracking ID (such as `mysite-21`): the links of its cards then
carry it, and your Associates reports show the purchases of each site. An empty field keeps
`Amazon.partnerTag`.

- Create the tracking IDs in your Associates account first: they must belong to the account of the
  API credentials, or the purchases are not credited.
- The API answers stay the same for every site, so that browsers and CDNs share them: the
  server adds the tracking IDs to `widget.js`, which writes the one of the site into the Amazon links
  it renders. A page loading a hashed `widget.<hash>.js` keeps `Amazon.partnerTag`.
- A change reaches pages when `widget.js` leaves the browser and CDN caches, up to an hour later.

## Live settings {#live-settings}

The **Live settings** card of the **Settings** view changes these settings of the configuration
file while the server runs, without a restart:

| Setting | Configuration key |
|---|---|
| Default theme | `Server.theme` |
| HTTP cache of the products | `Server.httpCache` |
| Rate limits per IP | `Server.rateLimit`, `Server.clickRateLimit`, `Server.viewRateLimit` |
| Recommendations, and their daily limit | `Recommendation.enabled`, `Recommendation.dailyLimit` |
| Most clicked product on pages without one | `Recommendation.fallback` |
| AI insights | `Admin.insights` |

- Only the values that differ from the file are stored, with the other portal settings (Redis or
  [`Admin.settingsFile`](#settings-file)); **Back to the configuration** forgets them all.
- Every server process applies a change within a minute. Browsers and CDNs keep what they cached
  for up to its HTTP cache.
- The AI features can be **paused**, not turned on: one off in the configuration has no API key
  checked at startup. Paused insights keep showing the last report.
- Ports, Redis, the Amazon credentials, the secrets, `Admin.allowedIps` and `Server.trustProxy`
  stay in the configuration: a mistake there could lock you out of the portal, or a stolen session
  open it.

The tables below the cards show the configuration read at startup.

## Backing up the settings {#backup}

The **Export settings** button, at the top of the **Settings** view, exports what was changed in the portal (Stuffing,
effects, theme test, sites, live settings) as a JSON file, and **Import settings** restores such a file, on the same server
or another one. The import checks every section first: one invalid section, or recommended cards
on a server without `Recommendation.enabled`, and nothing changes. A section missing from the file
keeps its current value. Keep a copy after a change, so that a lost Redis is a two-click repair.

## Design and A/B tests {#effects}

The **Design** view (formerly *A/B tests*) sets the [theme](widget.md#themes), the [appearance effect](widget.md#effects)
and the button label of the active site, or compares a few of them, and shows the impressions,
clicks and click-through rate of each on the selected period. A **preview** on top of the view
shows a sample card with the theme, effect and label chosen in the blocks, before they are
applied, drawn by the real `widget.js` without calling Amazon or counting anything (*Replay the
effect* plays it again).

- **Apply** gives every visitor of the site the value chosen in the list, at once. Effects are
  ticked rather than chosen in a list: several ticked effects play together, and that combination
  (`slide+pulse`) can then be compared in a test like a single effect. The **duration** of each
  effect, in seconds, is saved apart with **Save the durations**, and is locked while an effect
  test runs.
- **Start the test**: select two values at least, the current one being selected already. Each
  browser tab session then gets one of them at random, in place of `Server.theme` and of
  `data-theme` for the themes. The current value is the control group (*None* for the effects);
  when it is left out, the first one is. A page that sets its theme with `AmwWidget.setApiConfig`
  is left out of the measure.
- **Keep** a line of the results to end the test with that value for every visitor, or **Stop the
  test** to go back to the value of the site. A timer next to *Stop the test* shows how long the test has been
  running (`startedAt`, recorded by the server when the test starts).
- **Result** compares each group with the control group: *Better* or *Worse* need 500 impressions
  and 10 clicks on both sides, and a difference unlikely to be chance (two-proportion test, with a
  `z` from 1.96 for two groups to 2.77 for ten, which keeps the risk of a false winner near 5 % over
  all the comparisons). Before that it says *Not enough data yet*.
- **Against control** gives the uplift with its range under it, at the same confidence (95 % over
  all the comparisons): *+12 % [+3 % ; +21 %]* means the true gain is likely between 3 and 21 %. A
  range that crosses zero is no verdict yet.
- **Time to a verdict**: once a running test has a full day of data, the result of each group
  without a verdict says how many more days the current traffic needs to reach both the minimums
  and the significance, if the click-through rates stay as they are. *Unlikely within 3 months*
  means any gap is too small to be worth waiting for. The days counted are those of the test within
  the selected period: choose a period that covers the whole test.
- **Daily click-through rate**: under the results, a chart draws the click-through rate of each
  group day by day over the period. A gap that holds over the days is worth more than one made in
  the first days only, when a new look draws clicks by being new. Days without impressions are gaps.
- **Nothing else changes during a test**: while a test runs on a site, its theme, effect and
  button label are locked (`409` from the API), as the test would measure these changes too. Only
  the running test can change or stop; stop it to change the others again.
- **Choose the duration before you start, and decide at the end.** Reading the table every day and
  stopping when a line looks good is how false winners get chosen. A low click-through rate can take
  several weeks to reach these numbers. *Duration* (1, 2 or 4 weeks, two by default, or *Until
  stopped*) plans the end of the test (`endsAt`): it then stops by itself and every visitor gets the
  control group again, with no server restart and no portal open. *Keep* still ends it earlier.
- **Past tests** lists the tests that ended on the site, newest first (50 kept): their dates,
  variants, how they ended (*Kept*, *Stopped* or *Planned end*) and the impressions and clicks of each
  variant over the test. When a variant beat the control group by the rules above, *Apply* gives it
  to the site in one click, once no test runs.
- It is an approximation: several cards of one session are not fully independent. A small gain stays
  uncertain even when it is flagged.
- Only cards shown with effects on, or during a theme test, count, so history from before is not mixed in. Visitors
  who prefer reduced motion are left out, and only the click reaches AMW, not the purchase.
- Privacy: the widget keeps the group in `sessionStorage` and sends only its name with the
  impressions and clicks, with no cookie and no identifier. Counters are kept 90 days, and need Redis.

## API

The portal reads JSON endpoints under `<Server.path>/admin/api`, all requiring the
bearer token returned by `POST /api/login` (`{"password": "..."}`). `POST /api/logout`
(authenticated, HTTP 204) revokes every session; it answers 503 when the settings store could not
be written, in which case only the AMW process that answered refuses the old tokens.

Every `days=` of the statistics accepts, in its place, `from=` and `to=` (YYYY-MM-DD, UTC, both
included): the custom period of the portal. Dates before the retention, or after today, are cut;
invalid or reversed dates fall back to `days`. The insights, kept per number of days, analyse as
many days up to today.

| Endpoint | Description |
|---|---|
| `GET /api/status` | Whether statistics are available, the retention in days and the running `version` (`release`, plus `revision` and `buildDate` for the published Docker images), shown in the portal footer. |
| `GET /api/settings` | Settings in use, as a list of sections (`title`, `entries`). An entry has a `key` and a `value` (`null` when the default of the option applies); a secret has `secret: true` and `configured` instead, never its value. Local paths are left out. |
| `GET /api/effect` | Appearance effect: `mode` (`none`, `compare`, an effect or effects joined by `+` in a fixed order, such as `slide+pulse`), `effects` (those compared), `durations` (ms per effect, when set), `editable`. |
| `PUT /api/effect` | Changes it, with `{"mode": "compare", "effects": ["none", "zoom", "slide+pulse"]}` (`effects` defaults to the single effects) and optionally `"durations": {"slide": 900}` (whole ms, 100 to 3000; left out, the durations of the site are kept; `{}` clears them). `400` for an unknown mode or combination, fewer than two effects to compare or a duration out of bounds, `503` without Redis. |
| `GET /admin/preview?theme=&effect=&label=&durations=&lang=` | Without a token: a page with a sample card in that theme, effect (or combination) and label, drawn by `widget.js` with no Amazon call and no count; `durations` as `slide:900,pulse:1200`. Only the portal may frame it; unknown names are ignored. |
| `GET /api/stats/effects?days=` | Impressions and clicks per effect: `effect`, `views`, `clicks`, `ctr`, and `daily` (`date`, `views`, `clicks`, `ctr`, null without impressions). |
| `GET /api/sites` | [Sites](#sites): `sites` (`host`, `description`, `url`, `partnerTag`, `recommendations`: whether its pages may ask Claude, true by default), `saved` (false while the list is `Server.allowedSites`), `defaultTag` (`Amazon.partnerTag`), `recommendationEnabled`, `editable`. |
| `PUT /api/sites` | Replaces the list, with `{"sites": [{"host": "www.example.com", "partnerTag": "example-21"}]}` (50 sites at most). `400` for a host listed twice, or a host, URL (`http` or `https` only) or tracking ID that is not valid, `503` without Redis or `Admin.settingsFile`. |
| `GET /api/tunables` | The [live settings](#live-settings): `configured` (the file), `overrides` (the portal's), `effective`, `themes`, `editable`. |
| `PUT /api/tunables` | Replaces the overrides with the body, such as `{"theme": "neon", "httpCache": 600}`; `{}` follows the file again. `400` for an unknown or invalid setting, `503` without Redis or `Admin.settingsFile`. |
| `GET /api/settings/export` | The settings changed in the portal: `stuffing`, `effect`, `themeTest`, `partnerTags`, with `amw` (the release) and `exportedAt`. |
| `POST /api/settings/import` | Saves the sections of such a file, all or none: `{"imported": ["stuffing", …]}`. `400` when no section is present or one is invalid, `503` without Redis or `Admin.settingsFile`. |
| `GET /api/theme-test` | Theme test: `mode` (`off` or `compare`), `themes`, `theme` (the theme of the site, when it chose one), `defaultTheme` (`Server.theme`), `editable`. |
| `PUT /api/theme-test` | Changes it, with `{"mode": "compare", "themes": ["shelf", "neon"]}`, or sets the theme of the site with `{"mode": "off", "themes": [], "theme": "neon"}`. `400` for an unknown theme or fewer than two to compare, `503` without Redis. |
| `GET /api/stats/themes?days=` | Impressions and clicks per theme during theme tests: `theme`, `views`, `clicks`, `ctr`, `daily`. |
| `GET /api/button-label` | Label of the card button: `label` (`offer`, `price`, `view` or `buy`), `mode` (`off` or `compare`), `labels` (those compared), `editable`. |
| `PUT /api/button-label` | Changes it, with `{"label": "buy", "mode": "off", "labels": []}`. `400` for an unknown label or fewer than two to compare, `409` while a theme or effect test runs, `503` without a store. |
| `GET /api/stats/labels?days=` | Impressions and clicks per label during label tests: `label`, `views`, `clicks`, `ctr`, `daily`. |
| `days` on `PUT` | Starting a test on any of the three, `"days": 14` (1 to 90) plans its end: the server sets `startedAt` and `endsAt`, kept while the test runs, and the test goes back to the control group at `endsAt`. Without it, the test runs until stopped. |
| `GET /api/ab-history?site=` | The A/B tests that ended: `tests` (`kind`, `variants`, `control`, `startedAt`, `endedAt`, `endsAt`, `reason`, `kept`, `results` of `name`, `views`, `clicks`), newest first. Reading it, or any test setting, records a test past its planned end. |
| `GET /api/products?ids=` | Previews of up to 20 ASINs (comma-separated): `results` with `id`, `status` (`200`, or `404` when Amazon does not return it) and `product` (`title`, `image`, `url`). From the cache, then one Amazon call for the others; not counted in the statistics. |
| `GET /api/stuffing` | Cards added by Stuffing: `enabled`, `count`, `mode` (`recommendation`, `popular`, `manual`, `deals` or `mix`), `containerId`, `products`, `wordsPerCard`, `sites` (number of cards by host), `deals` (`keywords`, `searchIndex`, `minSavingPercent`), `weights` (`recommendation`, `popular`, `manual`, `deals`: the shares of `mix`, from 0 to 100, making 100), `own` with `?site=`, `allowedSites`, `editable`, `recommendationEnabled`. |
| `PUT /api/stuffing` | Changes them, with `{"enabled": true, "count": 2, "mode": "manual", "containerId": "main-content", "products": ["B084DN3XVN"], "wordsPerCard": 300, "sites": {"www.example.com": 3}}`. `400` for an invalid value, `deals` mode without keywords, or cards (`count` or a site) in `recommendation` mode without recommendations; `503` without Redis. |
| `PUT /api/stuffing/products?site=` | Replaces the custom products alone, with `{"products": ["B084DN3XVN", "banner:newsletter"], "banners": [{"id": "newsletter", "title": "Join the newsletter", "image": "https://…", "url": "https://…", "label": "Subscribe"}]}` (`banners` left out keeps those of the site), keeping the other Stuffing settings; a site following every site then gets its own settings. `400` for more than 20 ASINs, an invalid or repeated one, `503` without Redis or `Admin.settingsFile`. |
| `PUT /api/stuffing/deals?site=` | Replaces the best deals searches alone, with `{"searches": [{"keywords": "lego", "searchIndex": "ToysAndGames", "minSavingPercent": 20, "maxProducts": 5}]}` (5 searches, 10 products each at most). `400` for an invalid search, or no search while the cards draw best deals. |
| `GET /api/deals/preview?keywords=&searchIndex=&minSavingPercent=&maxProducts=` | The products of one search in the order of the cards, with `savings` and `dealEnd` (end of a flash sale), from the cache of the cards, then Amazon. |
| `POST /api/amazon/test` | Runs a real product search (one call of the Amazon quota), answered `200` whatever the outcome: `ok`, `message`, `failure` when it failed (`credentials`, `forbidden`, `request`, `throttled`, `timeout`, `other`), `product`, `marketplace`, `partnerTag`, `durationMs`, `cached`. |
| `GET /api/stats/daily?days=&site=` | Hits per source, clicks and `amazonCalls` (requests sent to Amazon, `null` before AMW counted them and for a single site), one entry per day. `site`, on this endpoint and the products, pages and products to replace, keeps the figures of one host of the [Sites](#sites) page; `400` for a value that is not a host. |
| `GET /api/stats/products?days=&limit=&sort=&site=` | Most displayed products; `sort` is `impressions` (default), `clicks` or `ctr`, applied before the limit (`400` otherwise). `/api/stats/products/count` counts them. |
| `GET /api/stats/pages?days=&limit=&sort=&site=` | Best performing pages: `url`, `impressions`, `clicks`, `ctr`. `sort` is `clicks` (default), `impressions` or `ctr`; `site` (or `domain`, a hostname) keeps the pages of one site. Invalid values return `400`. |
| `GET /api/stats/domains?days=` | Sites embedding the widget, most impressions first: `domain`, `impressions`, `clicks`, `ctr`. |
| `GET /api/stats/domains/daily?days=&limit=` | Sites with the most impressions (`limit` 5 by default, 20 at most) with `daily`: `date`, `impressions`, `clicks`, `ctr` (`null` on days without impressions). |
| `GET /api/stats/notfound?limit=&site=` | Products to replace, with their `title` when known, their pages, `firstSeen` (start of the absence, cleared when Amazon returns the product again), `lastSeen` and `url` (Amazon page on the configured marketplace, without the partner tag). |
| `GET /api/recommendations?limit=` | Stored recommendations, most recent first: `total` and `items` with `hash`, `url`, `title`, `product`, `createdAt`, `editedAt`, `suggested` and `searchUrl`. `{"available": false, "reason"}` when disabled. `limit` defaults to 500, its maximum. |
| `PUT /api/recommendations/<md5>` | Edits a recommendation, with `{"product": "keywords"}` or `{"product": null}`. `400` when invalid (2 to 100 characters), `404` when the page has none. |
| `GET /api/stats/llm?days=` | Claude API usage, most expensive first: `feature`, `model`, `calls`, `inputTokens`, `outputTokens`, `estimatedCost` (US dollars, `null` for an unknown price). |
| `GET /api/insights?days=` | Last AI insights of the period (`summary`, `recommendations`, `generatedAt`, `model`, `cached`), never calls Claude; `{"available": true, "days", "missing": true}` when the period was never analysed, `{"available": false, "reason"}` when disabled. See [Insights (AI)](#insights). |
| `POST /api/insights?days=` | Generates new AI insights of the period (same shape); 502 when Claude cannot answer. |

`days` defaults to 30 (at most 90) and `limit` to 50 (at most 500).

## Privacy

Only aggregated counters are stored, with the URL of the pages embedding the widget
(without query string). No IP address, user agent or cookie is ever stored.

### AI insights

With `Admin.insights: true` and `ANTHROPIC_API_KEY` set, the portal can ask Claude
(Claude Opus 5.5, through the Anthropic API) to analyse a period and suggest what to do:
pages that get impressions but few clicks, products to replace, trends.

- **What is sent**: the figures the portal shows for the period (daily counters, the 20
  most displayed products with their title, the 20 best performing pages, the 20
  products to replace with up to 5 pages each). Page URLs are already stripped of their
  query string; no IP address, user agent or cookie exists to be sent.
- **Cost**: each analysis is one Claude API call, billed to your Anthropic account (a few
  thousand tokens). An analysis is only made when an admin asks for it (never when the
  view opens), the last one of each period is kept in Redis, and a regeneration within a
  minute of the previous one returns the same report.
- **Trust**: the answer is model output, shown as plain text and labelled as such. Page
  URLs and product titles come from browsers and from Amazon: Claude is told to treat
  them as data, but a forged `Referer` can still end up quoted in the analysis.
- If Claude declines a request, it is retried on the fallback model Anthropic
  recommends; the report shows which model answered.
