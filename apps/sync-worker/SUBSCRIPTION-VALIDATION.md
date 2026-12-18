# Server-side subscription check: options

Status: **design only, nothing implemented.** Needs the owner's answers to the
questions at the end before any code is written.

## The problem

Cloud sync is the paid feature (`cloud_sync_monthly`, $2/month), but only the
app checks the subscription (`apps/mobile/src/subscription.ts`):

- `hasCloudSync()` returns **true** when billing is unavailable (Expo Go, web,
  un-prebuilt build) or when the store connection fails. That is deliberate: it
  keeps a paying user from being locked out by a flaky Play connection.
- The Worker accepts any request that carries a valid shop code. A modified
  app, a script, or a build without billing syncs for free.

The client fail-open is fine **once the server is the gate**. Then the app's
check is only UX (show the paywall early), and the Worker's check is the one
that counts.

## How Google Play verification works

1. The app buys the subscription and gets a **purchase token** (expo-iap:
   `purchase.purchaseToken`).
2. The server calls the Play Developer API:
   `GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/io.openpocket.pos/purchases/subscriptionsv2/tokens/{purchaseToken}`
3. The response's `subscriptionState` says whether it is valid
   (`SUBSCRIPTION_STATE_ACTIVE`, `_IN_GRACE_PERIOD`, and `_CANCELED` until
   `lineItems[].expiryTime`; not `_ON_HOLD`, `_PAUSED`, `_EXPIRED`, `_PENDING`).
   `lineItems[].productId` must be `cloud_sync_monthly`.
   `externalAccountIdentifiers.obfuscatedExternalAccountId` is set if the app
   passed `obfuscatedAccountIdAndroid` at purchase time (see question 2).
4. Auth: a Google Cloud **service account** invited in Play Console. The Worker
   signs a JWT with the account's private key (RS256 via WebCrypto, no npm
   dependency), swaps it at `https://oauth2.googleapis.com/token` for an access
   token (scope `https://www.googleapis.com/auth/androidpublisher`, valid 1 h),
   and caches it.

Quota: the Play Developer API allows 200,000 queries a day by default, so it
can't be called on every push/pull. Every option below caches the result.

## Options

### A. Verify once, cache the expiry in D1, re-check lazily (recommended)

- App sends the purchase token in a header (`x-play-purchase-token`) on
  `/sync/register`, and again whenever the Worker answers **402**.
- Worker calls `subscriptionsv2.get`, then stores on the shop's `sync_tokens`
  row: `play_purchase_token`, `entitled_until` (expiry ms), `checked_at`.
- `/sync/push` and `/sync/pull` only read `entitled_until` (one D1 read they
  already do via `storeForToken`). Past expiry: re-check with Google once (it
  may have renewed). Still expired, after a grace period: `402
  {"error":"subscription_required"}`. The app shows the paywall.
- Every device linked to the shop shares the entitlement, because they share
  the shop code. Only the device that bought needs the purchase token.
- Cost: about 1 Play API call per shop per month, plus 1 at link time.
- Weak spot: a refund or cancellation is only noticed at the next expiry
  (≤ 1 month).

Work: a D1 migration (`0002`: three columns on `sync_tokens`), about 80 lines in
the Worker (JWT + fetch + gate), and about 20 in the app (send the token,
handle 402).

### B. A + Real-time developer notifications (RTDN)

As A, plus Google pushes subscription events (renewed, canceled, revoked,
refunded) to a Pub/Sub topic, which posts them to a new Worker route
`/play/rtdn`. The Worker updates `entitled_until` at once.

- Refunds and chargebacks are cut off within minutes, not at the end of the month.
- Extra setup: a Pub/Sub topic plus a push subscription with OIDC auth, RTDN
  turned on in Play Console, and the Worker verifying Google's OIDC JWT on that
  route.
- Worth it only if refund abuse shows up. A is a prerequisite anyway.

### C. A billing middleman (RevenueCat or similar)

The app uses the vendor's SDK instead of expo-iap. The Worker asks the vendor's
REST API (one secret key) whether the shop has the entitlement. The vendor
handles iOS, Android, RTDN and receipt edge cases.

- Least server code, and iOS comes for free.
- New vendor, revenue share above the free tier, and the app's billing code
  gets rewritten (`subscription.ts`, paywall).

### Not recommended: check Google on every request

Simple, but it burns quota (each push and pull costs one call), adds 100–300 ms,
and a Google outage takes sync down.

## Secrets and config

| Name | Kind | For | Notes |
|------|------|-----|-------|
| `PLAY_SERVICE_ACCOUNT_JSON` | Worker secret (`npx wrangler secret put`) | A, B | Key JSON of a service account. Invite its email in Play Console → Users and permissions, with "View financial data" for the app. |
| `PLAY_PACKAGE_NAME` | `[vars]` in wrangler.toml | A, B | `io.openpocket.pos` |
| `PLAY_RTDN_AUDIENCE`, `PLAY_RTDN_SA_EMAIL` | `[vars]` | B | Audience and service-account email the Pub/Sub push OIDC token must carry. |
| `ENTITLEMENT_GRACE_MS` | `[vars]` | A, B | How long past expiry to keep syncing (see question 3). |
| `REVENUECAT_SECRET_KEY` | Worker secret | C | Instead of all of the above. |
| `APPSTORE_ISSUER_ID`, `APPSTORE_KEY_ID`, `APPSTORE_PRIVATE_KEY` | Worker secrets | iOS, A/B | App Store Server API (`/inApps/v1/subscriptions/{transactionId}`). Only when an iOS build ships. |

Nothing is stored in the repo. Rotating the service-account key = `wrangler
secret put` again.

## Questions for the owner

1. **Which option:** A, B, or C? (Recommended: A now, B later if refunds become
   a problem.)
2. **One subscription per shop?** If yes, the app passes
   `obfuscatedAccountIdAndroid = sha256(shop code)` when buying, and the Worker
   refuses a purchase token whose `obfuscatedExternalAccountId` belongs to
   another shop. Without it, one $2 purchase token could unlock any number of
   shops.
3. **Grace when Google can't be reached or a renewal is late:** how many days
   past `expiryTime` does sync keep working? (Suggestion: 3 days. Play's own
   grace period is already reported as `IN_GRACE_PERIOD`.)
4. **Existing shops:** shop codes created before enforcement have no purchase
   token. Grandfather them until a date (they get the paywall then), or forever?
5. **What a lapsed shop can do:** block push and pull (402), or allow pull
   only, so a lapsed user can still restore their own data onto a new phone?
   (Suggestion: allow pull, block push.)
6. **iOS:** is an App Store build planned? If not, skip the App Store secrets.
7. The **demo shop code** stays exempt (it's read-only already). Confirm.

Deploy order once implemented: D1 migration → Worker with the gate **turned off**
(a `[vars] ENFORCE_SUBSCRIPTION = "false"`) → app update that sends the
purchase token → wait until most active shops have synced with it → set the var
to `true`.
