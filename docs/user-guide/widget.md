# Product cards

Each `<div class="amw" id="ASIN">` placed in a page becomes a product card. This page
shows what visitors see; [Add widgets to your website](integration.md) explains how to
embed them.

![A blog article with three AMW product cards](../assets/screenshots/blog-article.png){ loading=lazy }

## Anatomy of a card

![Product card with a savings badge](../assets/screenshots/product-card.png){ loading=lazy }

| Element | Content |
|---|---|
| Image | The product's main image, from Amazon's CDN, at the size shown (200 px, 400 px on dense screens), whole on a light background. |
| Title | The product title, on two lines at most, cut after a whole word. |
| Price | The price of the first offer, as formatted by Amazon for your marketplace. |
| Savings badge | `-NN%`, large and in a color of its own beside the price, shown only when the offer has a discount. |
| Call to action | A localized button label (see [Languages](#languages)), with an arrow. On phones the button takes the width of the text. |
| Last update | When AMW fetched the product from Amazon, formatted with the visitor's locale. A long [cache](caching.md) means an older date. |
| `#Amazon` ribbon | Corner ribbon telling visitors the link leads to Amazon. |

The **whole card is a link** to the product page on Amazon, carrying your partner tag,
opened in a new tab with `rel="sponsored nofollow"` as search engines expect for
affiliate links.

## Product without offer

When Amazon returns no offer (out of stock, marketplace-only listing, ...), the price is
replaced by a localized "not available" label; the card still links to the product.

![Product card without offer](../assets/screenshots/product-unavailable.png){ loading=lazy }

## Lazy loading

Cards are filled **only when they are about to become visible** (300 px before they
enter the viewport, using `IntersectionObserver`), so a long article with many products
loads as fast as one without.

A card **appears only with its product**: until the answer arrives it stays invisible,
but keeps the height it will take (184 px, 232 px on screens narrower than 576 px), so
the text of the article does not move when it shows up.

Browsers without `IntersectionObserver` load every card immediately. Cards added to the
page later (single-page applications, infinite scroll) are detected automatically.

## Errors

When Amazon does not know the product (wrong ASIN, product withdrawn from the
catalogue: HTTP 404), the widget shows a **replacement product** instead (see below). You find
the missing products, with the pages that embed them, among the
[products to replace](admin-portal.md#impressions-clicks-and-pages) of the administration
portal, and the browser console logs `AMW: Amazon does not know product <ASIN>` with `data-debug`.

When the product cannot be loaded (Amazon or network error, timeout after 10 s), the
widget retries once after 1 s, then shows a localized error message:

![Product card error state](../assets/screenshots/product-error.png){ loading=lazy }

### Replacement products { #replacement }

The replacement of a missing product comes, in this order, from:

1. the [sources](integration.md#stuffing) set for the cards of the page (AI recommendations,
   custom products, most clicked products or best deals), even when Stuffing adds no card;
2. your [custom products](integration.md#custom-products);
3. the most clicked products of the site, when `Recommendation.fallback` is on.

Several missing products on a page get different replacements, never a product another card of
the page already shows. Without any candidate, the card hides itself. Clicks and views count for
the product displayed, and the missing one stays among the products to replace: change its ASIN
when the article is about that very product.

With AI recommendations on, a page with a missing product is analysed once by Claude, like a page
with an [automatic product](#auto), within the same `Recommendation.dailyLimit`.

## Automatic product { #auto }

Without an `id`, the card shows the product a reader of the page is most likely to buy, with
no ASIN to choose:

```html
<div class="amw"></div>
```

The first time a page is requested, AMW downloads it to read its title (`<title>`, then
`og:title`), its site (`og:site_name`) and its description (`<meta name="description">`, then
`og:description`), and Claude picks the Amazon search terms: the tags written for search engines
describe the subject best, so make them precise. The search terms are kept in Redis without expiry,
so later visits make no Claude call; pages analysed before 5.5 keep theirs until you edit them in
the [Keywords](admin-portal.md#keywords) view or delete their key. The widget only sends the MD5 of the page URL, without
query string: pages differing only by their query string share one product.

Claude also gives one or two broader search terms for each product, from the most to the least
specific, such as *panneau solaire souple* then *panneau solaire* for *panneau solaire souple 200W
van*. When Amazon finds nothing for the search terms, often because they are too specific, AMW
searches the broader ones in turn. This costs no Claude call, only one Amazon search per term
that finds nothing; terms edited in the portal are searched as written.

If no product suits the page (a legal notice, for example), or if Amazon finds none, even with the
broader terms, the card shows the most clicked product of the same site over the last 30 days. With no clicks yet, it
hides itself. A chosen product changes only if the Amazon search result changes.

This needs [`Recommendation.enabled`](../installation/configuration.md#recommendation),
which is off by default, as well as Redis and a Claude API key. Only these public details of
the page are sent to Anthropic, never anything about the visitor.

!!! note "Behaviour change"
    A `.amw` element without an `id` used to be ignored with a console warning. It now asks
    for a recommendation, and hides itself while the feature is off.

## Appearance effects { #effects }

A card can appear with a short movement when the visitor reaches it. Choose the effect in the
**Design** view of the [administration portal](admin-portal.md#effects), or with `Effect.mode`
in the [configuration](../installation/configuration.md).

| `Effect.mode` | What happens |
|---|---|
| `none` | No effect, the default |
| `fade` | The card fades in |
| `slide` | The card slides up as it fades in |
| `zoom` | The card grows slightly as it fades in |
| `pulse` | The button pulses twice |
| `shine` | A light streak sweeps once across the button |
| `reveal` | Once the price is in view, the old price is crossed out, then the price and the discount appear |
| `dwell` | When the card has stayed in view for 1.5 s, a light streak sweeps once across the button |
| `slide+pulse`… | Several effects play together: the names above joined by `+`, in the order of this table |
| `compare` | Each tab session gets one of the effects or combinations selected in the portal (all the single effects by default) at random, to [measure them](admin-portal.md#effects) |

A combination such as `slide+pulse` is counted as a variant of its own in the A/B tests. The
**Design** view also sets the **duration** of each effect (0.1 to 3 s; by default 0.5 s for fade
and slide, 0.4 s for zoom, 0.8 s for pulse, shine and dwell, 1.4 s for reveal), for every variant of a test alike.

`reveal` and `dwell` answer the reader's attention: they play once, when the card is really in view
in the active tab, while the others play as soon as the card has loaded, which can be just before
the reader reaches it. `reveal` only shows on a product with a discount, and ends on the same card
as `none`. The old price is the one Amazon counts the discount from; when Amazon does not give it,
only the discount is animated. `dwell` has nothing to animate on the `compact` card, which has no
button. In a test, the cards without anything to animate count too, which narrows the gap measured.

Visitors who ask their system to reduce motion see no effect. An effect is not known to earn more
clicks, and a movement can also feel like an advertisement: measure before keeping one.

## Themes { #themes }

=== "default"

    ![The default theme](../assets/screenshots/theme-default.png){ loading=lazy }

    Violet to graphite gradient, with a violet button.

=== "native"

    ![The native theme](../assets/screenshots/theme-native.png){ loading=lazy }

    Takes the font and the colors of your page, here on a light page.

    On a dark page:

    ![The native theme on a dark page](../assets/screenshots/theme-native-dark.png){ loading=lazy }

=== "shelf"

    ![The shelf theme](../assets/screenshots/theme-shelf.png){ loading=lazy }

    White board, thin red rail, price on a flat yellow tag.

=== "receipt"

    ![The receipt theme](../assets/screenshots/theme-receipt.png){ loading=lazy }

    Thermal paper and monospace print, with a dashed rule before the small print.

=== "blueprint"

    ![The blueprint theme](../assets/screenshots/theme-blueprint.png){ loading=lazy }

    Navy sheet with a faint drafting grid.

=== "outdoor"

    ![The outdoor theme](../assets/screenshots/theme-outdoor.png){ loading=lazy }

    Deep pine green, cream text and a soft amber button.

=== "terminal"

    ![The terminal theme](../assets/screenshots/theme-terminal.png){ loading=lazy }

    Green on near black, with a prompt before the title.

=== "magazine"

    ![The magazine theme](../assets/screenshots/theme-magazine.png){ loading=lazy }

    Off-white paper, serif titles and two printed rules.

=== "pastel"

    ![The pastel theme](../assets/screenshots/theme-pastel.png){ loading=lazy }

    Pale lilac tint, round corners and a pill-shaped plum button.

=== "neon"

    ![The neon theme](../assets/screenshots/theme-neon.png){ loading=lazy }

    Deep indigo, a thin magenta edge with a faint glow, and a cyan price.

=== "denim"

    ![The denim theme](../assets/screenshots/theme-denim.png){ loading=lazy }

    Indigo cloth with a faint twill, and a copper button.

=== "leather"

    ![The leather theme](../assets/screenshots/theme-leather.png){ loading=lazy }

    Dark saddle brown, serif titles and a tan button.

=== "canvas"

    ![The canvas theme](../assets/screenshots/theme-canvas.png){ loading=lazy }

    Light sand card, with pine green text and button.

=== "alpine"

    ![The alpine theme](../assets/screenshots/theme-alpine.png){ loading=lazy }

    Cool slate, snow white text and a coral button.

=== "aurora"

    ![The aurora theme](../assets/screenshots/theme-aurora.png){ loading=lazy }

    Indigo, violet and teal gradient, with a light pill-shaped button.

=== "sunset"

    ![The sunset theme](../assets/screenshots/theme-sunset.png){ loading=lazy }

    Plum to terracotta gradient, with a warm cream button.

=== "carbon"

    ![The carbon theme](../assets/screenshots/theme-carbon.png){ loading=lazy }

    Carbon gradient inside a cyan to blue edge, with a luminous button.

=== "titanium"

    ![The titanium theme](../assets/screenshots/theme-titanium.png){ loading=lazy }

    Silver gradient, ink text and a graphite button.

=== "onyx"

    ![The onyx theme](../assets/screenshots/theme-onyx.png){ loading=lazy }

    Black lacquer inside a champagne gold edge, serif titles and a gold button.

=== "pearl"

    ![The pearl theme](../assets/screenshots/theme-pearl.png){ loading=lazy }

    Pearl gradient, a fine gold edge, serif titles and a black button.

=== "christmas"

    ![The christmas theme](../assets/screenshots/theme-christmas.png){ loading=lazy }

    Seasonal: fir green, a thin gold edge, a deep red button, and a light snowfall behind the text.

=== "halloween"

    ![The halloween theme](../assets/screenshots/theme-halloween.png){ loading=lazy }

    Seasonal: dark aubergine, a faint warm glow in the corner, a pumpkin button, and embers rising slowly behind the text.

=== "blackfriday"

    ![The blackfriday theme](../assets/screenshots/theme-blackfriday.png){ loading=lazy }

    Seasonal: a black card with a yellow price and button, and a glint that runs now and then along a yellow line.

Only `native` follows the colors of the page; the other themes look the same on any page.

| Theme | Design | Good for |
|---|---|---|
| `default` | Violet to graphite gradient, violet button | Any site, as a neutral dark card |
| `native` | Your page's font and colors, thin frame | Blending into an article, in light or dark mode |
| `shelf` | White board, thin red rail, price on a flat yellow tag | Deals and shopping guides |
| `receipt` | Thermal paper, monospace print, dashed rule | Personal blogs, wish lists |
| `blueprint` | Navy sheet with a faint drafting grid | Tech and DIY sites |
| `outdoor` | Deep pine, cream text, amber button | Travel and outdoor sites |
| `terminal` | Green on near black, prompt before the title | Development and sysadmin blogs |
| `magazine` | Off-white paper, serif titles, printed rules | Long reads and editorial sites |
| `pastel` | Pale lilac tint, round corners, plum button | Lifestyle, family and craft sites |
| `neon` | Deep indigo, thin magenta edge, cyan price | Gaming and entertainment sites |
| `denim` | Indigo twill, copper button | DIY, workwear and fashion sites |
| `leather` | Dark saddle brown, serif titles, tan button | Craft, travel and accessories sites |
| `canvas` | Light sand card, pine text and button | Light pages: garden, home and nature sites |
| `alpine` | Cool slate, coral button | Sport, ski and mountain sites |
| `aurora` | Indigo, violet and teal gradient, light button | Modern sites: apps, startups, creators |
| `sunset` | Plum to terracotta gradient, cream button | Lifestyle, travel and music sites |
| `carbon` | Carbon gradient, cyan to blue edge and button | High-tech, hardware and gaming sites |
| `titanium` | Silver gradient, graphite button | High-tech and design sites with light pages |
| `onyx` | Black and champagne gold, serif titles | Luxury, watches, audio and spirits |
| `pearl` | Pearl gradient, fine gold edge, black button | Luxury, beauty and fashion on light pages |
| `christmas` | Fir green, thin gold edge, red button | The weeks before Christmas |
| `halloween` | Dark aubergine, faint warm glow, pumpkin button | Late October |
| `blackfriday` | Black card, one yellow line, yellow price and button | Black Friday and Cyber Monday |

The three seasonal themes are **animated**: `christmas` (snow), `halloween` (embers) and
`blackfriday` (glint). The movement runs behind the text, pauses while the pointer or the keyboard
focus is on the card, and is off for visitors who ask their system to reduce motion. To keep the
design without the movement on your site:

```css
.amw-widget::before, .amw-widget::after { animation: none !important; }
```

Set the default of the server with [`Server.theme`](../installation/configuration.md#server)
(`SERVER_THEME`). An invalid name stops the server at startup, and browsers and CDNs
pick up a change once their copy of `widget.js` expires (one hour).

A site can choose its own, which takes precedence (this is how sites sharing one server
get different designs):

```html
<script src="/item/widget.js" data-theme="native" defer></script>
```

From JavaScript, `AmwWidget.setApiConfig({ theme: 'shelf' })` applies to the widgets
rendered afterwards. An unknown name is ignored with a warning in the console.

Integrations using a hashed `widget.<hash>.js` do not receive `Server.theme`, as that
file never changes: they use `data-theme`.

A [theme A/B test](admin-portal.md#effects), set in the portal, replaces both `Server.theme` and
`data-theme` while it runs: each tab session gets one of the selected themes.

Each alternative theme is its own stylesheet (`themes/<theme>.css`), loaded with `widget.css`
only when it is active: a page does not download the designs it does not use. A theme file that
loads slowly can leave a card in the default look for a moment.

### Adjusting a theme

The colors and shapes are CSS variables named `--amw-*`, listed at the top of
[`widget.css`](https://github.com/ltoinel/amw/blob/develop/src/widgets/widget.css). Your
page can override them, for example to use your brand color. A theme's own values have
a higher specificity, so match its selector:

```css
.amw-widget[data-amw-theme="shelf"] { --amw-buy-bg: #004b87; --amw-buy-image: none; }
```

## Card templates { #templates }

The markup of a card is an HTML template, `src/widgets/templates/<name>.html`, inlined into
`widget.js` by the build: choosing one costs no extra request.

| Template | Look |
|---|---|
| `default` | The card above: image, title, price, button and the *#Amazon* ribbon |
| `compact` | One line for narrow columns and lists: a small image beside the title and the price |

A card chooses its template, over the one of the site:

```html
<div class="amw" id="B084DN3XVN" data-amw-template="compact"></div>
```

The site sets the template of its other cards on the script, or from JavaScript for the cards
rendered afterwards. An unknown name keeps the default card, with a warning in the console.

```html
<script src="/item/widget.js" data-template="compact" defer></script>
```

```js
AmwWidget.setApiConfig({ template: 'compact' });
```

Templates combine with [themes](#themes): the theme sets the colours and the template the layout.
A card with another template than `default` carries `data-amw-card="<name>"` for CSS.

### Writing a template

Add `src/widgets/templates/<name>.html` (lowercase letters, digits and dashes) and run `npm run
build`. A template is markup only: the widget fills it with `textContent` and checked URLs,
never with HTML, so product data cannot inject markup whatever the template. It must hold the
elements the widget fills, found by class: `amw-widget-main-link` (the link of the card),
`amw-widget-img`, `amw-widget-caption`, `amw-widget-price`, `amw-widget-timestamp`,
`amw-widget-content`, `amw-widget-body` and `amw-widget-spinner`; `amw-widget-btn-warning` (the
call to action) and `amw-widget-disclosure` (removed when the site turns the disclosure off) are
optional. `data-amw-text="buy"`, `"loading"` or `"notice"` gets that text in the language of the
card. The tests check every template for these elements and for scripts or event handlers.

## Languages

The widget uses the first language it supports among, in order:

1. the `data-lang` attribute of the widget's `<div>` (to show one card in another language);
2. the page's `<html lang="...">` attribute;
3. the visitor's browser languages (`navigator.languages`);
4. English.

Language tags are matched case-insensitively on their primary subtag, so `en-US`,
`en-GB` and `EN` all select English, and `pt-BR` selects Portuguese. The full tag keeps
its region for the update date, formatted with `Intl.DateTimeFormat` in that language
(`en-GB` writes 23 Oct 2026, `en-US` Oct 23, 2026), whatever the browser's own locale.

| Language | Tags | Button label | Without an offer |
|---|---|---|---|
| English (fallback) | `en`, `en-*` | See the offer on Amazon | Check the price on Amazon |
| French | `fr`, `fr-*` | Voir l'offre sur Amazon | Voir le prix sur Amazon |
| Spanish | `es`, `es-*` | Ver la oferta en Amazon | Ver el precio en Amazon |
| German | `de`, `de-*` | Zum Angebot bei Amazon | Preis bei Amazon ansehen |
| Italian | `it`, `it-*` | Vedi l'offerta su Amazon | Vedi il prezzo su Amazon |
| Portuguese | `pt`, `pt-*` | Ver a oferta na Amazon | Ver o preço na Amazon |
| Dutch | `nl`, `nl-*` | Bekijk het aanbod op Amazon | Bekijk de prijs op Amazon |

The button invites the reader to look rather than to buy, and names Amazon: affiliate tests
published by publishers find that such a low-commitment call to action draws the most clicks
from an article. A card without an offer shows no price, so its button offers to see it. The
labels are the `buy` and `buy_no_price` keys of `AmwWidget.setTranslations`.

The portal can choose another label for the cards with an offer, or compare labels in an
[A/B test](admin-portal.md#effects): `offer` (the default above), `price` (the label without an
offer), `view` ("View on Amazon", "Voir sur Amazon"…) or `buy` ("Buy on Amazon", "Acheter sur
Amazon"…). A page that sets its own `buy` with `AmwWidget.setTranslations` keeps it whatever the
portal chooses, and also on the cards without an offer unless it sets `buy_no_price`.

The affiliate disclosure of each language is the wording of the Amazon Associates
program of that country.

### Affiliate disclosure

Each card shows the affiliate disclosure under it. `data-disclosure="off"` hides it (the site
then discloses elsewhere), and `data-disclosure="Your text"` replaces it. On a page with several
cards, `data-disclosure-once` shows it under the first card displayed only:

```html
<script src="/item/widget.js" data-disclosure-once defer></script>
```

The first card *displayed*, not the first of the page: cards load as they come into view, so a
visitor landing in the middle of a page still finds the disclosure on the first card in front of
them. Banners never carry it. The cards the Stuffing adds always behave so, without the attribute:
only the first card displayed shows the disclosure, and the next stuffed cards drop it. `AmwWidget.setApiConfig({ disclosureOnce: true })` does the same for
the cards rendered afterwards. The values `off`, `false`, `0` and `no` turn it off.

The Amazon Associates agreement asks for a clear and conspicuous disclosure, and advertising must
be identifiable as such: a mention in the legal notice alone is not enough. Once per page, near
the links, is the least to keep.

### Adding a language or changing a label

`AmwWidget.setTranslations(language, labels)` adds a language, or overrides some labels
of an existing one, for the widgets rendered afterwards. Labels a new language leaves
out come from English; they are inserted as text, never as HTML.

```html
<!-- In <head>, without defer or async: widgets are rendered at DOMContentLoaded, after -->
<script src="https://your-blog.example/item/widget.js"></script>
<script>
  AmwWidget.setTranslations('pl', {
    buy: 'Zobacz w Amazon',
    disclosure: 'Jako Partner Amazon zarabiam na kwalifikujących się zakupach.'
  });
  AmwWidget.setTranslations('fr', { buy: 'Acheter' });
</script>
```

When `widget.js` is loaded with `defer` or `async`, it renders the widgets as soon as it
runs, before a later script can call `setTranslations()`: only the cards not yet in view
(lazy loading, the default) and the widgets added afterwards then use the new labels.

Available labels: `buy`, `default_title` (title of a product without one),
`price_disclaimer` (with a `{date}` placeholder), `disclosure`, `not_available`,
`loading`, `error_network`, `error_timeout`, `error_retry_message`,
`savings`, `sponsored`, `new_tab`.

The same card on a page with `<html lang="fr">`:

![Product card in French](../assets/screenshots/product-card-fr.png){ loading=lazy }

## SEO: structured data

For each rendered product, the widget appends a schema.org `Product` JSON-LD block to
`<head>` (name, image, brand, SKU/ASIN, offer price, currency and availability), which
search engines can use for rich results. Only crawlers read it, so it is injected when
the browser is idle (`requestIdleCallback`, at most 2 s later) and never delays the
card. Card links are marked `sponsored nofollow`.

## Performance in the browser

| Behaviour | Value |
|---|---|
| Lazy loading | starts 50 px before the card enters the viewport |
| Product requests | one cacheable [`/product`](api.md#get-product) request per product, 5 at a time; widgets showing the same product share it |
| View beacon | the cards displayed within one second share one [`/view`](api.md#post-view) beacon, also sent when the page is left; a product is reported once per page and tab session |
| Request timeout | 10 s |
| Retries | 1 retry after 1 s on timeout or error |
| In-memory cache | 5 minutes per product and language, per page |
| Stylesheet | injected once per page |
| Script size | about 17 KB minified, compressed with brotli or gzip by the server |

## In production

AMW cards in a real blog post (French page, dark theme):

![AMW widgets in a French blog post](../assets/amazon-modern-widget.png){ width="600" loading=lazy }
