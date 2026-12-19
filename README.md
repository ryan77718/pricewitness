# PriceWitness

A community price-comparison site for products, travel, rides and subscriptions. It answers one everyday question: *was I charged about what other people were, for the same thing?* Shoppers can check a price privately, add it with one tap, start a new comparison, comment and save items to follow.

## Check a price

The home page opens with **Check a price**. A shopper pastes a link or types the store and item (or shares from a phone), picks the matching item and types the price they saw. Under the box, **Add a price** runs the same search (no examples) but opens the add form for the item picked, so a price joins other people's instead of starting a duplicate. The search tries the words as typed, then without sizes, then (when the store isn't one the site knows) without the first one or two words, then the store, then single words; items holding more of the typed words come first (`searchPlan` and `rankMatches` in `public/answer.js`). The device asks `GET /api/community?mode=answer&id=…` for what *other* people saw (the viewer's own prices are left out; the answer says only how many there are, as `mine`) and compares on the device, so the price is never sent unless the shopper taps **Add my price**. The answer is green, orange or gray, with how sure it is, ordinary reasons for a gap and one-minute double-checks (signed out, website versus app, or a friend's link `/?item=…&check=1`). The rules live in `public/answer.js` and on the methods page under "The price check answer"; the screens are in `public/check.js`. An add answers `{thread, kept}`, one word per price sent for what the site holds in its place (`keptState` in `worker/evidence.js`), and the screen says a price was added only when `kept` says the site holds it (`addOutcome` in `public/check.js`).

When nothing matches, the shopper starts a new comparison. The form asks only for what it needs (the store, the item with its size, and the price, plus the area for local offers); everything else folds under **Add details**. `public/markets.js` marks which details a store's form can skip (`variantOptional`, `optional: true`), and the Worker accepts those blank. Labelled examples also show the **What can I do?** steps, with nothing counted and sharing turned off.

Links are read on the device for the store, item number and product name; the store's site is never visited. An iPhone Share shortcut can open `/#check=` followed by the URL-encoded shared text. Text after the `#` never reaches the server and is cleared from the address right away. On Android, the installed app's share helper (`public/share-worker.js`, a service worker) reads a share on the phone and keeps only the store and a single price, which it hands to the page after the `#` the same way. A share that reaches the server instead (no helper yet) is not read: the server opens an empty price check (`/#share=1`).

## Reading for the shopper

The **Use a screenshot** and **Scan a barcode** buttons read a picture on the device (`public/reader.js`). Words are read by Tesseract and barcodes by the browser's `BarcodeDetector`, or by the zxing reader where there is none. `public/read-text.js` turns the words into a store and labeled amounts; only the store name and the amounts the shopper confirms are used. The browser helper (`companion/`) reads a store page only after the shopper clicks, and opens `/#read=1&from=helper&store=…&code=…&name=…&cents=…` with what it found.

The reading files are unmodified copies of open-source packages in `public/vendor` (sources, versions and licences in `public/vendor/NOTICE.txt`). The build copies them to `dist/static/vendor` as plain files instead of building them into the Worker, because they are several megabytes. `npm start` serves them locally. A host must serve `dist/static` at the site root; the Worker hands `/vendor/…` requests to an `ASSETS` binding when one is configured.

## Speaking up

When a check comes out orange, **What can I do?** offers three moves the shopper makes themselves: a money-back message for the company, a complaint to paste into the right office's form, and a share picture with words to post (`public/speak.js` holds the wording and the directory of offices and state laws, checked Nov 30, 2026; `public/share-card.js` draws the picture on the device). Taps of "I asked for money back", "I filed it" and "I shared it", and the answers to the 2- and 6-week "did you get money back?" question, are stored as reactions (one per person and comparison) and shown only as totals, once three people have added prices.

## You and stickers

The **You** button opens a private dialog (`profile()` in `public/app.js`; `/?view=you` opens it directly). Its first part, "Your stickers", is filled from `GET /api/community?mode=you` (`readYou` in `worker/read.js`), which answers only for the device code in `X-PW-Device`. The answer is worked out each time from that shopper's own prices and, for the items they are on, a count of different shoppers: how many (up to three) and how many came before this shopper. Nothing is stored: there is no table and no list of stickers, and the answer holds only `stickers`, `did` and, only when the most recently received price is a copy, `copy` (`item` and `title`). Every word and the markup live in `public/you.js`. There are two stickers:

- **Your first price** (`first-price`): the shopper has at least one price on the site that is not marked a copy.
- **One of an item's first 3 shoppers** (`three-shoppers`): an item has three or more shoppers and this shopper is one of the first three still on it. "First" is the order in which each shopper's earliest counted price still on the item was stored (`rowid`); a store-list price replaced by the same shopper's newer one keeps its place. Stickers follow today's records, so another shopper removing a price can give this sticker or take it away. Only the `YOU_ITEMS` (200) items the shopper most recently added a counted price to are looked at.

A price marked as a copy of another shopper's proof is not a counted price: it counts toward neither sticker and does not make its sender a shopper on the item, the same rule as the item page's "N prices from M people". Removing a price removes a sticker that depended on it.

`did` is about the shopper's newest price: of their prices that are not copies, the one with the latest `received_at`. A row with no `received_at` is older than any row that has one, and ties go to the larger `rowid`; the same order picks the `YOU_ITEMS` items. `did` is `null` when the shopper has no counted price. Otherwise it holds the item's id and title and one of three kinds: `reached` (the item has three or more shoppers and this shopper is one of the first three still on it), `short` (the item has fewer than three shoppers; `needed` is 1 or 2; said only for a typed comparison, a price check, or a clock window that is still running) and `added` (anything else). `copy` is in the answer only when, of all the shopper's prices, copies included, the one with the latest `received_at` (in the same order) is a copy; it holds that price's item id and title. The page then adds a line about that price (`copySentence` in `public/you.js`) after the `did` sentence, in the same paragraph, or on its own when `did` is `null`. Beside that line, the `added` sentence reads "Your newest price that counts toward a sticker is on …" instead of "Your newest price is on …". After a price is added from a price check, the "Added. Thank you." message links to the You page. If the read fails, "Try again" refills only the sticker part (`retryYou` in `public/app.js`).

The pictures are four files in `public`: `sticker-first-price.png`, `sticker-three-shoppers.png`, `mark-underline.png` and `mark-circle.png`. They hold no words; labels and descriptions are written in `public/you.js`. The site's look stays plain, and hand-drawn marks appear in exactly two places: the underline under "fairly?" in the home headline, and the circle round the one number that mattered on the You page. Stickers appear only inside the You page, upright, with no added outline or shadow.

## Explore prices

The explorer opens with the newest comparison that has prices from at least two different shoppers. The arrows browse up to four offers, with labeled examples filling any empty places. Select a price tag, bar, or dot to inspect the underlying reports. **Low & high** shows dates and conditions side by side.

Drag the price marker or type a price to compare it with the middle price and see how many prices were lower; **Is it fair?** opens the full answer. For grouped prices the chart gives a lower bound whenever the exact count is uncertain. The price stays on the device. Each chart uses at most 16 price groups and requests individual sightings one page at a time.

## Run locally

On Windows with Node.js 24 or later, double-click `Start-PriceWitness.cmd` to launch the site. From this directory, run `npm start` and open [PriceWitness](http://127.0.0.1:4387/). There are no packages to install. As on the hosted site, the browser makes its own private device code the first time it adds something (`public/device.js`); contributions persist to `.sites-runtime/preview.sqlite`. The person check is off locally.

## Build and check

Run `npm run build` followed by `npm test`. The running local preview picks up the rebuilt Worker on the next request. Tests use an isolated in-memory database. The build creates an ES module Worker under `dist/server`, and copies the pages and reading files to `dist/static` to be served as plain files.

## Hosting on Cloudflare

`wrangler.jsonc` holds the settings: one Worker (`dist/server/index.js`) for the server, the pages served as plain files from `dist/static` (they don't run the Worker, so page views don't count toward the daily request limit), and a D1 database bound as `DB` with the migrations in `drizzle`. The free Workers plan is enough for a pilot. Every page also carries `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` (the `_headers` file the build writes, and the Worker's own copy for the local preview), so no other site can show the pages inside a frame.

Behind a sign-in such as Cloudflare Access, the browser fetches what the installed phone app needs with the sign-in cookie: the manifest link has `crossorigin="use-credentials"`, and the build turns `share-worker.js` and its imports (`share-draft.js`, `markets.js`, `companion/providers.js`) into one classic script, because Chrome fetched the module version without the cookie.

A new device passes Cloudflare's person check (Turnstile) once, before its first contribution. The site asks for it with a `428` answer and the browser loads Turnstile only then. `REQUIRE_BOT_CHECK` is `yes` in `wrangler.jsonc`; until `TURNSTILE_SITE_KEY` is filled in and `TURNSTILE_SECRET` is saved as a secret, adding stays paused rather than unchecked.

First deployment, with Cloudflare's command-line tool (`npx wrangler`):

1. `npx wrangler login`, then `npx wrangler d1 create pricewitness`, and put the database id in `wrangler.jsonc`.
2. `npx wrangler d1 migrations apply pricewitness --remote`.
3. Create a Turnstile widget for the site's address in the Cloudflare dashboard. Put its site key in `wrangler.jsonc` and save its secret key with `npx wrangler secret put TURNSTILE_SECRET`.
4. `npx wrangler deploy`. To keep a test copy private, put a Cloudflare Access login in front of its address.

Apply new migrations (step 2) before deploying code that needs them.

## Owner tools

The site's owner can remove a price, a comment or a whole item, and show again a comment hidden by reports, at `/owner` (`public/owner.html`, `public/owner.js`), which calls `/api/owner` (`worker/owner.js`). The page lists the newest 100 of each, with times to the hour and no device codes.

How the owner is recognised: every request that passes Cloudflare Access carries a token signed by Cloudflare (header `Cf-Access-Jwt-Assertion`, and the same token in the cookie `CF_Authorization`). The Worker checks that the token is signed by the Access team's public key, is for this application, has not expired and names an email listed in `OWNER_EMAILS`. Invited people pass the same sign-in, but their email isn't the owner's, so they are refused ("This page is only for the site's owner."). With any setting empty, or no Access in front of the site, nobody is the owner: if the login gate is ever removed, the owner page simply stops working.

Three settings in `wrangler.jsonc` hold the owner's details and are left empty in the committed file: `OWNER_EMAILS` (comma-separated), `ACCESS_TEAM` (the team domain ending in `.cloudflareaccess.com`) and `ACCESS_AUD` (the Access application's audience tag). Put the real values only in an uncommitted copy used for deploying. The local preview has no Access, so it needs `PW_OWNER_LOCAL=yes` (`scripts/preview.mjs`) to make its visitor the owner; this works only with no `ASSETS` binding and at 127.0.0.1.

A removal by the owner leaves the same traces as a shopper's own: a note that keeps counting toward the sender's daily limit for the rest of the day (`removed_recently`), the price's fingerprint in the public daily list, and the receipts that stop a resent app event from bringing a price back. Examples can't be removed.

## Comparison model

### Connected local prices

Open **Connect an app** to find 45 supported providers across nine sectors. Browse a sector or search across the directory and choose an offer to report or connect. See [the feed research and launch priorities](docs/price-feed-research.md). The Chrome / Edge companion runs on the provider's website after the shopper pairs it and clicks a visible USD price. It sends changes for up to 15 minutes while the tab is visible. Sharing ends when the page navigates, the selected price disappears, the timer expires or the shopper stops it. The companion is supplied as an unpacked extension for this preview. On the hosted site connecting apps is off: the page shows no "Connect an app" button while `APPS_SHOWN` in `public/feed-panel.js` is false, and the server refuses `connect` and app uploads unless `CONNECT_APPS` is `"yes"` (`worker/feeds.js`); on a local copy the server accepts them, but the page hides the button until `APPS_SHOWN` is set to true. Adding one price from the list of stores still works.

Compatible apps and shortcuts can use the same connection by sending JSON to `POST /api/price-events` with a scoped bearer token. Each event carries a unique `eventId`, a UTC `observedAt` timestamp and integer `cents`. The reply is `{thread, kept}`, and `kept` holds one word for the event's price, read right after the event is handled. `yes` means the site holds this price. `copy` means the site holds this price marked a copy, because another shopper sent the same proof fingerprint first, so price checks leave it out. `other` means that in this price's place the site holds a different price from the same shopper. `no` means the site holds nothing in its place, as when the shopper removed the price before the event was sent again. The connection code is shown once. Disconnecting it revokes future access. The site stores its hash. These are shopper-authorized contributions. Merchant sign-in and provider-issued OAuth connections are outside this build.

The installable web app accepts shared links or text from the Android share sheet on supporting browsers. It extracts a recognized provider and an unambiguous amount, then opens an editable draft. The shopper reviews the offer, location and price before publishing.

All observations use USD. Travel forms use storefront country, airports or property location and travel dates. Groceries and electronics match UPC or SKU plus offer details. Broadband uses service ZIP, and subscriptions match billing term and price stage. Local physical offers use US ZIP codes. Ride comparisons include the directed route and ride type in 15-minute windows. Delivery comparisons match the branch, basket, fulfillment and, for delivery, the destination in 30-minute windows. Retail comparisons match the seller, item variant, fulfillment and store or shipping area within a UTC day. Each shopper contributes their latest quote per comparison. Visible comparisons check for updates every 15 seconds. Search accepts ZIP codes, branch names and product codes. From any local comparison, **Connect this offer** reuses its exact terms.

A comparison matches the retailer, item, variant or itinerary, category, and currency. The price gap equals (highest minus lowest) divided by lowest. The app shows a monetary difference when the lowest price is zero. Account context and fees are supplied by the contributor. Examples are labeled and cannot be mixed with real price sightings.

There are no accounts. The first time a browser adds a price, saves an item, comments or connects an app, it makes a private random code and keeps it on the device (`public/device.js`). It sends the code as `X-PW-Device`; the server stores only its SHA-256 fingerprint, which links a shopper to their own prices and private saves (`shopperId` in `worker/api.js`). Public rows show the contributor's chosen alias. It does not request retailer credentials or use external analytics scripts.

### Evidence, privacy and price checks

The public [methods page](public/methods.html) (`/methods`) explains matching, every stored field, evidence levels, fingerprints, privacy rules and the limits of the data in plain language. Keep it in step with the code.

Every sighting can carry optional evidence: the crossed-out "was" price, checkout fees and total, position in search results, whether the page showed a personalized-price notice (and its wording), the shopper's setup (signed in, member, device, app or website, where they were, seen before) and their state. The option lists live in `public/evidence.js` and are shared by the forms and the Worker. Setup answers and state are never shown one report at a time; totals appear once three different shoppers report the same offer. Other people see sighting times, item start times and comment times to the hour, and a price check's start to the hour; a price check's minute spread shows once 3 shoppers have reported. A clock window's start is shown as the window.

Each stored sighting gets a SHA-256 record fingerprint (recipe in `worker/evidence.js` and on the methods page) that is appended to a public daily list at `GET /api/ledger` (`?day=YYYY-MM-DD&format=text` for the plain list; its SHA-256 is the day's root). Screenshots are fingerprinted in the shopper's browser and never uploaded. The browser companion fingerprints the page text around the selected price and keeps that text in the extension's local storage, where the shopper can download it.

To stamp a completed day's list with two RFC 3161 timestamp services, run `node scripts/stamp-ledger.mjs https://your-site.example [YYYY-MM-DD]`; it writes `ledger/<day>.txt` and `.tsr` receipts to commit. Add `--no-stamp` to save the list without contacting the services.

### Keeping the data honest

One person can add up to 100 prices and post up to 20 comments in any 24 hours (connected apps are not counted toward the price limit), and have up to 30 apps connected. In a shopper's first 7 days the limits are 20 prices, 5 comments and 3 apps; their prices still show right away. The first week is worked out from the shopper's own records each time (`isNewShopper` in `worker/api.js`), so nothing new is stored. The one exception is removals: a price or comment removed within a day of being added leaves a note (`removed_recently`: the device's fingerprint, the kind, the record's id and when it was added), deleted once it is a day old, so removing and re-adding can't reset the daily limits (`removalNotes` in `worker/api.js`). Notes are not made for prices more than a day old or from a connected app. Every rule works on the one id `shopperId` returns: the fingerprint of the device's private code. A screenshot or page fingerprint is never checked by the site, so it adds nothing to how sure an answer is; a fingerprint another shopper sent first marks the new price as a copy, listed at level 0 and not counted as another shopper (`proofLevel` in `worker/evidence.js`, `copiedSQL` in `worker/read.js`). A price more than 3 times the middle price, or under a third of it, is labelled "Far from the other prices" once a comparison has 4 prices. It still shows on the chart and in the list, but the gap, the "$X apart" headline and the private price check's usual range leave it out (`farFromMiddle` in `public/data.js`, applied by `worker/read.js`; the answer says how many were left out). Each device can report someone else's comment once, and a comment reported from 3 different devices is hidden from everyone but its author. The methods page explains these under "Keeping the data honest" and "Evidence levels".

A price check code (for example `clt-grocery-1`) groups reports from one organized test into their own comparisons, with no clock windows. Volunteers can open `/?test=clt-grocery-1` to have the code filled in. Connected feeds take the code when they are created.

## Status

PriceWitness is an early prototype. Since December 2026 a test copy has run on Cloudflare, open only to invited people who sign in through Cloudflare Access; it is not a public launch. Connecting apps is turned off there. The browser companion is loaded as an unpacked extension. Expect things to change.

## Contact

For questions, press, funding and partnerships, email [price_witness@outlook.com](mailto:price_witness@outlook.com).

## Reporting a security or privacy problem

Please do not open a public issue for a security or privacy problem. See [SECURITY.md](SECURITY.md) for how to report one privately.

## License

The code is released under the [MIT License](LICENSE). Company and product names appear only to identify the offers shoppers report. Example comparisons in the app are illustrative and are not real price observations.
