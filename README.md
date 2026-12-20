# Visitor Analytics, Behaviour Tracking & CRM — perfume store

A working reference implementation: a demo storefront, a tracking SDK, a CRM, marketing automation and a separate admin dashboard, all on one backend and one database.
**It is not wired to your real store.** No store or admin code was available, so a demo store ("Ceylon Dusk", fictional products) is included to prove the system end to end. Section 6 shows how to connect your own store.

## 1. Run it
```
npm install
npm start                      # store: http://localhost:3000   admin: http://localhost:3000/admin/
npm test                       # 17 automated tests
npm run simulate -- 60 --spread   # DEV ONLY: fake traffic through the real APIs so dashboards have data
```
Needs Node 22.5+ (uses built-in `node:sqlite`, which prints an experimental warning).
First start prints the owner login (or uses `ADMIN_EMAIL` / `ADMIN_PASSWORD`). Dev encryption keys are generated in `data/.dev-keys.json`.
Never run `simulate` against a real database. All dashboard numbers come from stored events and orders; there are no hardcoded sample values.

## 2. Layout
- `server/` Express API. `routes/track.js` (public tracking), `routes/store.js` (cart, checkout, accounts), `routes/admin*.js` (dashboard API, RBAC).
- `server/services/` tracking, scoring, segments, CRM + identity linking, automation, integrations queue, privacy, settings.
- `public/tracker.js` first-party SDK, consent banner, consent-gated third-party tags, heatmap and recording capture.
- `public/store/` demo storefront. `public/admin/` dashboard (12 required pages plus Products, Marketing, Integrations, Privacy, Settings, Users).
- `test/` node:test suite (starts the real server on a temp database).

## 3. Privacy design (what is enforced in code)
- Nothing optional runs before the visitor chooses. Reject-all is as prominent as accept-all. Four separate consents: analytics, recordings, marketing, personalisation. Global Privacy Control forces marketing off. The consent log is append-only.
- Visitor/session IDs are server-issued first-party cookies. No fingerprinting. IP addresses are never stored (used once for country/city, then dropped).
- Anonymous visitors are never contacted and no attempt is made to find their email/phone.
- Anonymous browsing is linked to a customer only with analytics + personalisation consent and no account-level opt-out. It is unlinked when consent is withdrawn.
- Recordings need their own consent. Every input is masked in the browser, checkout/account/login pages are never recorded, `data-pa-block` elements are never recorded, and the server blanks typed text again.
- Name, email, phone, addresses are AES-256-GCM encrypted. Lookups use HMAC blind indexes. Passwords use scrypt. A test checks the database file for plaintext.
- Roles: owner, admin, marketing, analyst (masked PII), support. Sensitive views and exports are audit-logged. Admin cookie is HttpOnly + SameSite=Strict with a CSRF header.
- Business events (purchase, add to cart, wishlist, sign-up) are recorded server-side only, so browsers cannot forge them.
- Customer data export and erasure (self-service and by admin), visitor "delete my data", configurable retention with a daily purge.

## 4. Integrations
GA4, GTM, Google Ads, Meta Pixel, TikTok Pixel and Clarity load only after the matching consent (Consent Mode v2 for Google). Meta CAPI, TikTok Events API and GA4 Measurement Protocol are sent from a retrying server queue. The browser and server copy share one `event_id` and the queue is unique per platform + event id, so platforms de-duplicate. Meta/TikTok server events need marketing consent. Secrets are encrypted and never returned to the browser.

## 5. Honest limitations — read before going live
- **Provider delivery is untested live.** Email (SMTP), SMS (Twilio), WhatsApp Cloud API, Meta CAPI, TikTok Events API and GA4 Measurement Protocol were never called against real accounts. Without credentials, messages run in dry-run mode (generated, consent-checked and logged, not sent). Use each platform's test-event tool before trusting it.
- WhatsApp business-initiated messages need templates approved by Meta.
- Google Ads: browser conversion tag with transaction-id dedupe and enhanced conversions only. Server-side offline conversion upload is not built.
- Retargeting audiences are hashed CSV downloads from consented customers, not an API push to ad platforms.
- Payment is simulated (cash on delivery / "hosted card" stub). Plug in a real payment provider.
- SQLite on one server. Fine for a small store; for high traffic or several servers, move to PostgreSQL. The rate limiter is in memory.
- Approximate location uses an offline GeoIP database (country/city level, can be wrong; VPNs distort it).
- Heatmaps are built from stored click coordinates over a live iframe of the page. If a page layout changes, old clicks may no longer line up with elements.
- Cross-device identity only works after login/checkout. This is by design.
- Interest scores and segment thresholds are sensible defaults, not tuned on your data. Review them in Settings.
- Tests cover core privacy and data flows, not every screen. The browser was checked manually on the main flows (consent, purchase, all admin pages, recording replay). Run a legal review of the consent texts for your markets (UAE PDPL, GDPR, etc.).

## 6. Connecting your real store
1. Add `<script src="https://YOUR-API/tracker.js" defer></script>` to every page (set `STORE_ORIGIN` / `ADMIN_ORIGIN`).
2. Give product pages `<meta name="pa-product" content="PRODUCT_ID">` and add `data-pa-block` to anything sensitive.
3. Replace the demo `routes/store.js` calls with your platform's webhooks: on cart change, checkout start, order paid, sign-up and wishlist, call the same functions the demo routes use (`tracking.serverEvent`, `crm.create`, order tables). Keep the rule: business events come from your server, never from the browser.
4. Sync products and stock into the `products` table (or point `inventory` reads at your system).
5. Set the production keys in `.env.example`, put it behind HTTPS, set `ADMIN_PORT` or a separate admin host, and restrict who can reach the admin.
