# appstoreconnect-mcp

[![npm](https://img.shields.io/npm/v/@akoskomuves/appstoreconnect-mcp.svg)](https://www.npmjs.com/package/@akoskomuves/appstoreconnect-mcp)
[![CI](https://github.com/akoskomuves/appstoreconnect-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/akoskomuves/appstoreconnect-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A [Model Context Protocol](https://modelcontextprotocol.io) server for the [Apple App Store Connect API](https://developer.apple.com/documentation/appstoreconnectapi). Drives apps, subscriptions, pricing, and more from any MCP-compatible client (Claude Code, Claude Desktop, Cursor, Windsurf).

The first published surface is **subscription pricing** — including a Purchasing Power Parity rebalance flow that's already been used to schedule 120 production price changes across 65 territories on a real iOS app. New ASC domains (TestFlight, sales, screenshots, IAPs) are designed to plug in one file at a time; see [Roadmap](#roadmap).

## Install (zero-config)

```sh
npx @akoskomuves/appstoreconnect-mcp init
```

The wizard:

1. Opens [App Store Connect → Keys](https://appstoreconnect.apple.com/access/integrations/api) so you can download a `.p8` (skipped if you already have one).
2. Copies the key to `~/.appstore/` with `chmod 600`.
3. Asks for your Issuer ID and (auto-detected) Key ID.
4. Verifies auth with a real API call before writing anything.
5. Detects which MCP clients you have installed — Claude Code, Claude Desktop, Cursor, Windsurf — and registers itself in the ones you pick.

When something looks off later, run a read-only diagnostic:

```sh
npx @akoskomuves/appstoreconnect-mcp doctor
```

### Manual install

If you'd rather wire it up by hand, add to `~/.claude.json` (Claude Code), `claude_desktop_config.json` (Claude Desktop), or your client's equivalent:

```json
{
  "mcpServers": {
    "appstoreconnect": {
      "command": "npx",
      "args": ["-y", "@akoskomuves/appstoreconnect-mcp"],
      "env": {
        "ASC_ISSUER_ID": "...",
        "ASC_KEY_ID": "...",
        "ASC_PRIVATE_KEY_PATH": "~/.appstore/AuthKey_XXXXXXXXXX.p8"
      }
    }
  }
}
```

Or via Claude Code's CLI:

```sh
claude mcp add appstoreconnect \
  -e ASC_ISSUER_ID=... \
  -e ASC_KEY_ID=... \
  -e ASC_PRIVATE_KEY_PATH=~/.appstore/AuthKey_XXXXXXXXXX.p8 \
  -- npx -y @akoskomuves/appstoreconnect-mcp
```

## Configure

Generate an App Store Connect API key at [App Store Connect → Users and Access → Integrations → Keys](https://appstoreconnect.apple.com/access/integrations/api). Pricing writes need the **Admin** role; read-only operations work with **App Manager**.

| Variable | What |
| --- | --- |
| `ASC_ISSUER_ID` | Issuer UUID from the Keys page |
| `ASC_KEY_ID` | 10-character Key ID |
| `ASC_PRIVATE_KEY_PATH` | Path to your downloaded `AuthKey_XXXXXXXXXX.p8` file (`~` is expanded) |

The `.p8` file is a private key — never commit it. Recommended: `~/.appstore/AuthKey_XXXXXXXXXX.p8` outside any repo.

### Optional: In-App Purchase signing key

Only needed for the `asc_sign_*` tools (subscription offer redemption signing). Issue a second key at App Store Connect → Users and Access → Integrations → **In-App Purchase** — this is a separate key from the ASC API key above, generated on a different tab of the same page.

| Variable | What |
| --- | --- |
| `ASC_IAP_ISSUER_ID` | Issuer UUID from the In-App Purchase keys tab (different from `ASC_ISSUER_ID`) |
| `ASC_IAP_KEY_ID` | 10-character Key ID for the IAP key |
| `ASC_IAP_PRIVATE_KEY_PATH` | Path to the IAP signing `.p8` (`~` is expanded) |

The server starts fine without these — only the `asc_sign_*` tools refuse with a setup message if they're missing. Set one or two but not all three and the server rejects with a clear error. Run `appstoreconnect-mcp doctor` to verify the key loads as a valid ES256 PKCS#8.

### Optional: vendor number (sales + finance reports)

Only used by `asc_get_sales_report` / `asc_get_finance_report`. Your vendor number is account-level, shown at [App Store Connect → Payments and Financial Reports](https://appstoreconnect.apple.com/itc/payments_and_financial_reports) next to your team name (a numeric string like `85123456`).

| Variable | What |
| --- | --- |
| `ASC_VENDOR_NUMBER` | Default vendor number for sales/finance report downloads |
| `ASC_ALLOWED_STORAGE_HOSTS` | Extra storage hosts (exact names, comma-separated) that `asc_download_analytics_report_segment` may download from. Only needed if Apple moves its storage; other hosts are refused |

Without it the two report tools still work — they just need `vendorNumber` passed per call (and their error message tells you where to find it). Note: downloading sales/finance reports requires an API key with the **Admin**, **Finance**, or **Sales** role.

## Tools

### Apps
- `asc_list_apps` — list apps (filter by `bundleId`)
- `asc_get_app` — fetch one app by ID

### Subscriptions
- `asc_list_subscription_groups` — groups for an app
- `asc_get_subscription_group` — fetch one group by ID
- `asc_list_subscriptions` — auto-renewable subscriptions in a group
- `asc_get_subscription` — fetch one subscription by ID
- `asc_list_subscription_prices` — current price schedule per subscription. One row per territory (~175 unfiltered) — pass `territoryId` to narrow to one market
- `asc_list_subscription_price_points` — valid price points for a subscription in a territory. Pass `nearAmount` to narrow the response to the nearest tiers around a target price.

### Subscription products (writes)
Creating the hierarchy itself — the step that used to send you to the App Store Connect web UI. Four names, only two of which customers ever see:

| Resource | Attribute | Who sees it |
|---|---|---|
| `SubscriptionGroup` | `referenceName` | internal only |
| `SubscriptionGroupLocalization` | `name` | **customer** — heading above the plan choices |
| `Subscription` | `name` | internal only |
| `SubscriptionLocalization` | `name` | **customer** — the individual plan |

- `asc_post_subscription_group` — create the container every subscription must live in. A customer can hold only **one active subscription per group**, so mutually exclusive plans (Monthly vs Yearly) belong in the *same* group
- `asc_patch_subscription_group` — rename (`referenceName` is the only mutable attribute; groups cannot move between apps)
- `asc_delete_subscription_group` — lists the group's subscriptions first and refuses client-side naming the specific products that block the delete, instead of letting Apple return a bare 409
- `asc_post_subscription` — create an auto-renewable subscription. **`productId` is permanent**: it cannot be changed, and Apple never lets it be reused on the account — not even after the subscription is deleted. `subscriptionPeriod` is optional at create but required before submission; the new product starts in `MISSING_METADATA` and the success message lists the remaining steps
- `asc_patch_subscription` — `name`, `subscriptionPeriod`, `familySharable`, `reviewNote`, `groupLevel`. `productId` has no codepath here by construction. Nested offer/price arrays are deliberately unsupported — their wire semantic is *replace*, so a caller passing one offer would silently delete the rest; use the dedicated offer and price tools
- `asc_delete_subscription` — pre-checks state and refuses for products under review or ever approved, pointing at `asc_post_subscription_availability` as the way to stop selling a live product

### Subscription group localizations
The customer-facing **group heading** — what the App Store renders above the plan choices, and what shows in Settings → Subscriptions. A group with no localizations cannot be submitted.

- `asc_list_subscription_group_localizations` / `asc_get_subscription_group_localization`
- `asc_post_subscription_group_localization` — `name` + `locale`, plus optional `customAppName` (overrides how the *app* name reads inside the subscription sheet; usually omit). Wire gotcha handled: the parent relationship key is `subscriptionGroup`, while `Subscription` calls the same parent `group`
- `asc_patch_subscription_group_localization` — `name` / `customAppName`; locale is the immutable lookup key
- `asc_delete_subscription_group_localization`

### Subscription pricing (writes)
- `asc_post_subscription_price` — set the price for one territory, either the opening price or a scheduled change. **Order matters, and both steps are confirmed live:** territory availability → undated baseline → dated changes.
  - **Omit `startDate` for a subscription's first price in a territory.** The opening row is the undated baseline; a dated first price is a price *change* with nothing to change from. Apple says so outright — *"Invalid startDate. Create a starting price before creating future prices."* — and distance doesn't help (1, 8 and 29 days out all 409).
  - **Availability must exist first.** Without it even a correctly shaped undated POST fails, with a 409 that blames the price point (`ENTITY_ERROR.RELATIONSHIP.INVALID` → `/data/relationships/subscriptionPricePoint/id`). The price point is fine; Apple just can't price a territory the product isn't sold in. The tool translates both of these rather than passing the raw 409 through.
  - `preserveCurrentPrice` defaults to true on a dated change and is omitted on a baseline, where there's no existing cohort to grandfather. The created row reads `preserved: false` until a newer price supersedes it; that is expected, not a grandfathering failure
- `asc_delete_subscription_price` — cancel a pending scheduled change

### App pricing (paid non-subscription apps)
- `asc_list_app_prices` — current price schedule for an app, splitting manual overrides from auto-derived prices and surfacing the base territory
- `asc_list_app_price_points` — valid Apple price tiers for an app in a given territory (~600+ tiers per territory). Pass `nearAmount` (target price) and optional `nearCount` (default 10) to narrow the response to the nearest tiers — Apple does not support a near-amount filter server-side, so the full list is still paginated but only the nearest tiers are surfaced.
- `asc_post_app_price_schedule` — replace the entire price schedule (whole-schedule replace, NOT a merge — matches Apple's API). Pre-flight refuses unless at least one entry targets the base territory with no `startDate`, and requires explicit `acknowledgeReplacesAll: true`. A separate `acknowledgeDeletesScheduledIfBaseChanges` ack is required when changing the base territory (Apple wipes pending scheduled changes on base-change). Apps have no grandfather mechanism — new schedules activate atomically at each entry's `startDate`.

### In-app purchases (consumables, non-consumables, non-renewing subs)
- `asc_list_iaps` — list IAPs for an app (v2 surface only — auto-renewable subscriptions are covered by the Subscriptions tools above). Filterable by `inAppPurchaseType` and `state`. If this returns zero rows for an app you know has IAPs, the IAPs may be legacy-only and need to be migrated in the App Store Connect web UI before they appear here.
- `asc_get_iap` — fetch a single IAP by ID.
- `asc_list_iap_prices` — current price schedule for an IAP (same shape as app prices: manual overrides + auto-derived + base territory).
- `asc_list_iap_price_points` — valid Apple price tiers for an IAP in a given territory. Same `nearAmount` / `nearCount` narrowing as the app and subscription price-point tools.
- `asc_post_iap_price_schedule` — replace the entire IAP price schedule (same whole-schedule replace semantics as `asc_post_app_price_schedule`: `acknowledgeReplacesAll: true`, base-territory entry with no `startDate`, base-change ack required). No grandfather mechanism — same as apps.
- `asc_post_iap` — create a consumable, non-consumable or non-renewing-subscription IAP. **`productId` is permanent** and never reusable on the account, even after a delete. The new IAP starts in `MISSING_METADATA`; the success message lists the remaining steps
- `asc_patch_iap` — `name` (internal), `reviewNote`, `familySharable`; pass `null` to clear. `productId` and `inAppPurchaseType` are immutable and never sent
- `asc_delete_iap` — pre-checks state and refuses for IAPs under review or ever approved, pointing at `asc_post_iap_availability` to stop selling a live one; `force: true` skips the check

### Version-scoped IAP & subscription content (`/v2`)
API 4.x adds `/v2` copies of the IAP, subscription and group localization endpoints and the two promotional-image endpoints. Same resources and attributes as `/v1`, but they attach to a **version** of the product (relationship `version`) rather than the product itself. `/v1` is not deprecated, so the existing localization and image tools stay on it; these are additive. Get the version id from the product's versions list.

- **Localizations**: `asc_{post,get,patch,delete}_{iap,subscription,subscription_group}_version_localization`
- **Images**: `asc_{upload,post,patch,get,delete}_{iap,subscription}_version_image` — the v2 commit takes `uploaded` only (no `sourceFileChecksum`)

### In-app product versions (IAPs, subscriptions, subscription groups)
Since API 4.4.1 every in-app product has two layers. The **product** (`inAppPurchases`, `subscriptions`, `subscriptionGroups`) holds identity and commerce: product ID, type, prices, availability, offers. The tools above work on it. Its **versions** (`inAppPurchaseVersions`, `subscriptionVersions`, `subscriptionGroupVersions`) hold the customer-facing metadata App Review approves: localizations and, for IAPs and subscriptions, images. Each version has a number and a state (`PREPARE_FOR_SUBMISSION` … `APPROVED`, then `REPLACED_WITH_NEW_VERSION` once a newer one is approved). To change approved metadata you create a version, edit it, and submit the version through a review submission. Apple deprecated the product-scoped v1 localization / image endpoints and the standalone IAP / subscription submissions in favour of this model, and **removes them beginning in early 2027**. Since 1.17 the product-id tools (`asc_*_iap_localization`, `asc_*_subscription_localization`, `asc_*_subscription_group_localization`, `asc_*_iap_image`, `asc_*_subscription_image`, the three `asc_post_*_submission` tools) run on the version model: writes land on the latest editable version, refuse while a version is in review, and on an approved version refuse unless you pass `createVersionIfNeeded: true` (or pick one with `versionId`). Localization edits check the version first and explain the lock instead of failing with Apple's 409.

- `asc_list_{iap,subscription,subscription_group}_versions` — versions of one product, newest first, with state and localization count; filter by `state`
- `asc_get_*_version` — one version with its product, localizations and images included
- `asc_post_*_version` — create a new version (relationships-only body). Versions have no PATCH or DELETE, so it refuses while the product already has a `PREPARE_FOR_SUBMISSION` draft and names it. `dryRun` prints the body and the existing versions
- `asc_list_*_version_localizations` — the version-scoped localizations (these carry no `state`, unlike the v1 ones)
- `asc_list_{iap,subscription}_version_images` / `asc_get_{iap,subscription}_version_primary_image` — the version's images (to-many) and its to-one `image`

### In-app purchase offer codes
Offer codes for consumables, non-consumables and non-renewing subscriptions (API 4.2). They work like the subscription offer codes, with a campaign → one-time-use batches / custom codes hierarchy, and with simpler campaigns: just a name, customer eligibility (`NON_SPENDER`, `ACTIVE_SPENDER`, `CHURNED_SPENDER`) and a price per territory (IAP price points). Nothing can be deleted; PATCH only flips `active`.

- `asc_list_iap_offer_codes` · `asc_get_iap_offer_code` · `asc_list_iap_offer_code_prices`
- `asc_post_iap_offer_code` — one POST with every territory price inline. Pre-flights a 10-campaign cap and name uniqueness (both carried over from subscriptions as working assumptions) · `asc_patch_iap_offer_code` (`active`)
- One-time-use batches: `asc_list_*` / `asc_get_*` / `asc_post_*` / `asc_patch_iap_offer_code_one_time_use_codes`, and `asc_export_iap_offer_code_one_time_use_values` (CSV of the redeemable strings)
- Custom codes: `asc_list_iap_offer_code_custom_codes` · `asc_get_*` · `asc_post_iap_offer_code_custom_code` (refuses a string the campaign already has) · `asc_patch_*`

### Subscription introductory offers
Introductory offers target **new** subscribers — the discounted "first window" before the regular price kicks in.

- `asc_list_subscription_introductory_offers` — list intro offers (free trial / pay-as-you-go / pay-up-front) configured for a subscription, across territories. Apple's "all territories" wildcard (a single offer with no `territory`) surfaces as `TERR=(all)` in the table. Pass `territoryId` to narrow to one market — wildcard offers are always kept, since they are live everywhere.
- `asc_get_subscription_introductory_offer` — fetch one offer by ID.
- `asc_post_subscription_introductory_offer` — create an offer. Three `offerMode`s: `FREE_TRIAL` (no price; omit `pricePointId`), `PAY_AS_YOU_GO` (charge the offer price each period for `numberOfPeriods` periods), `PAY_UP_FRONT` (single charge for the whole duration; Apple still requires `numberOfPeriods` — defaults to 1 when omitted). Pass `territoryId` to target one market, or omit it for Apple's "all territories" wildcard (uses the literal price point in every market — no auto-FX). Server-side validation refuses `PAY_*` without `pricePointId`, `PAY_AS_YOU_GO` without `numberOfPeriods`, and `endDate ≤ startDate` — Apple's error is surfaced inline otherwise.
- `asc_patch_subscription_introductory_offer` — narrow update path: only `startDate`, `endDate`, and `pricePointId` can change after creation. To change mode / duration / periods, delete and re-create.
- `asc_delete_subscription_introductory_offer` — delete a pending or active offer. Apple refuses to delete one that is currently redeemable; PATCH `endDate` to today to stop it instead.

### Subscription promotional offers
Promotional offers target **existing or lapsed** subscribers — opposite eligibility from intro offers, set by the resource type itself (no per-offer flag). Apple caps active promo offers at 10 per subscription. After creation, only the per-territory prices can be edited — `name`, `offerCode`, `offerMode`, `duration`, and `numberOfPeriods` are immutable.

- `asc_list_subscription_promotional_offers` — list promo offers configured for a subscription.
- `asc_get_subscription_promotional_offer` — fetch a single offer, including its per-territory prices.
- `asc_list_subscription_promotional_offer_prices` — list per-territory price rows attached to an offer (territory + currency + amount + price-point ID).
- `asc_post_subscription_promotional_offer` — create an offer (`name` + `offerCode` + mode + duration + all per-territory prices) in one atomic POST. Pre-flights Apple's 10-offer cap and `offerCode` collisions, refusing with a clear remedy message instead of letting Apple 409.
- `asc_patch_subscription_promotional_offer_prices` — update the offer's per-territory prices. Apple's wire semantic is replace (the new prices array becomes the post-state, dropping any territory not listed); the tool's `mode: 'replace' | 'add' | 'remove'` parameter hides the footgun — `'add'` reads current prices and merges, `'remove'` reads and filters.
- `asc_delete_subscription_promotional_offer` — DELETE → 204.

### Subscription win-back offers
Win-back offers target **lapsed** subscribers — customers who previously subscribed and churned — and Apple surfaces them automatically to eligible customers based on the offer's eligibility rules (or through your own StoreKit messaging). This is the third offer type alongside introductory and promotional. Richer than promo offers: they add eligibility targeting, a schedule, priority, and an auto-asset intent. `referenceName`, `offerId`, `duration`, `offerMode`, `periodCount`, `targetSubscriptionPlanType`, and the prices are immutable after creation.

- `asc_list_subscription_win_back_offers` — list win-back offers configured for a subscription.
- `asc_get_subscription_win_back_offer` — fetch a single offer, including its subscription and per-territory prices.
- `asc_list_subscription_win_back_offer_prices` — list per-territory price rows attached to an offer (territory + currency + amount + price-point ID).
- `asc_post_subscription_win_back_offer` — create an offer (identity + eligibility rules + schedule + priority + all per-territory prices) in one atomic POST. Eligibility is expressed as `customerEligibilityPaidSubscriptionDurationInMonths`, `customerEligibilityTimeSinceLastSubscribedInMonths` (an `{ minimum, maximum? }` range), and an optional `customerEligibilityWaitBetweenOffersInMonths`. Pre-flights `offerId` collisions and validates the range + `endDate > startDate`.
- `asc_patch_subscription_win_back_offer` — update the mutable attributes only: eligibility, `startDate`/`endDate`, `priority`, and `promotionIntent`. To change identity, mode, duration, periods, or prices, delete and re-create.
- `asc_delete_subscription_win_back_offer` — DELETE → 204.

### Retention messages & offers
App Store Connect API 4.6 lets you speak to subscribers **who start to cancel** an auto-renewable subscription. A **retention message** is a header (up to 66 characters) and body (up to 144) per locale, optionally with an image from the App Asset Library; **retention offers** are discounts for the same subscription shown alongside it. Both are customer-facing. A message (internal `referenceName`, at most 10 per app) holds **versions**; a version holds the localized text and has to pass **App Review** (it is a `retentionMessageVersion` review-submission item) before anyone sees it. Versions have no number and cannot be edited or deleted after submission, so changing approved text means a new version. The wiring lives on the subscription: it has at most one assigned message, and a separate set of the offers it **presents** (creating an offer does not present it). Offers allow at most 10 active per subscription per `targetSubscriptionPlanType`, and only their two eligibility fields can change after creation.

- `asc_list_retention_messages` / `asc_get_retention_message` — an app's messages with their version states and assigned subscriptions.
- `asc_post_retention_message` — create a message. Pre-flights the 10-per-app cap and duplicate `referenceName`; `dryRun` shows the body.
- `asc_delete_retention_message` — refuses while the message is assigned to a subscription or has a version in review or approved; `force: true` skips the pre-check.
- `asc_list_retention_message_subscriptions` — the subscriptions a message is assigned to.
- `asc_list_retention_message_versions` / `asc_get_retention_message_version` — versions with state, localization count and image placement.
- `asc_post_retention_message_version` — create a version (optionally with an `appAssetLibraryPlacements` image). Refuses while a `PREPARE_FOR_SUBMISSION` draft already exists.
- `asc_get_retention_message_version_placement` — the version's image placement, or none.
- Submit a version with `asc_post_review_submission_item` (`itemType: "retentionMessageVersion"`), then `asc_patch_review_submission`.
- `asc_list_retention_message_version_localizations` / `asc_get_retention_message_localization` — the localized header and body.
- `asc_post_retention_message_localization` / `asc_patch_retention_message_localization` — write a locale's header and body. Refuses a new locale on an `APPROVED` version; the locale itself can't change.
- `asc_delete_retention_message_localization` — refuses when the version is in review or approved; `force: true` skips the pre-check.
- `asc_list_subscription_retention_offers` — every retention offer of a subscription; `asc_list_subscription_retention_message_offers` — the ones it presents.
- `asc_get_retention_offer` / `asc_list_retention_offer_prices` — one offer and its per-territory prices.
- `asc_post_retention_offer` — create an offer with its prices in one POST (one subscription price point per territory, no territory field). Refuses a duplicate `offerId`.
- `asc_patch_retention_offer` — change the eligibility (minimum paid months: 1–24, 36, 48, 60; months between offers: 2–24).
- `asc_delete_retention_offer` — refuses while the offer is presented; `force: true` skips the pre-check.
- `asc_get_subscription_retention_message` / `asc_set_subscription_retention_message` — read or assign a subscription's message (assigning replaces the current one; the API has no un-assign).
- `asc_add_subscription_retention_message_offers` / `asc_remove_subscription_retention_message_offers` — choose which offers are presented with the message.

### App Asset Library (screenshots, previews, event assets)
App Store Connect API 4.5.1 replaced screenshot sets, preview sets and in-app event screenshots / video clips with one **App Asset Library** per app. You upload an image or video once, then **place** it: one placement puts one asset on one localization (version, Custom Product Page, experiment treatment or in-app event) in one `placementType` + device `placementGroup` slot. The same asset can be placed on many localizations. The library's id is the app id.

- **Reference data**: `asc_get_asset_library_ref_data` — Apple's catalog of device groups (`IPHONE_DYNAMIC_ISLAND_LARGE_PROFILE`, `IPAD_13_PROFILE`, `IPHONE_DUO_PROFILE`, …), max assets per group (e.g. 10 screenshots, 3 previews) and the pixel/format/duration specs each group takes. Narrow it with `sections` and the filters; the full document is ~130 KB.
- **Library**: `asc_get_app_asset_library` · `asc_list_asset_library_{images,videos}` (category / state / name / spec filters, placement count per asset) · `asc_get_asset_library_{image,video}` · `asc_list_asset_library_{image,video}_placements` (where an asset is shown).
- **Upload**: `asc_upload_asset_library_{image,video}` (composite: reserve → PUT chunks → commit) · raw `asc_post_*` / `asc_patch_*` (`uploaded`, `archived`, `referenceName`, video `previewFrameTimeCode`) · `asc_delete_*`. The commit is `uploaded: true` alone — this API takes no checksum.
- **Placements**: `asc_list_localization_placements` (what a localization shows, per group, in store order) · `asc_get_asset_library_placement` · `asc_post_asset_library_placement` (image **or** video × parent localization) · `asc_delete_asset_library_placement` (the asset stays in the library) · `asc_post_asset_library_placement_ordering_request` (reorder one group).

**Product-page header** (the wide image or video at the top of the product page): upload with `category: "CREATIVE_ASSETS"`, then place it with `placementType: "PRODUCT_PAGE_HEADER_ASSET"`, `placementGroup: "DEFAULT_PROFILE"` on a version, Custom Product Page or experiment-treatment localization. One per localization. Live specs (2026-10-23): PNG 5244x2950 (16:9) or 3840x1646 (21:9), no alpha; or video 3840x1646 (21:9), 30/60 fps, up to 30 s, .mp4/.m4v/.mov. `APP_STORE_SEARCH_RESULTS_ASSET` works the same way. `asc_get_asset_library_ref_data` with `placementTypes: ["PRODUCT_PAGE_HEADER_ASSET"]` shows the current specs.

The old set-based tools (`asc_*_app_screenshot*`, `asc_*_app_preview*`, `asc_*_app_event_screenshot*`, `asc_*_app_event_video_clip*`, `asc_upload_screenshot`, `asc_upload_app_preview`) still work against Apple's deprecated endpoints and now say so in their descriptions.

### IAP & subscription review assets
The **review screenshot** Apple requires before an in-app purchase or subscription can be submitted, plus the optional promotional **images** — and, since v1.5, the **App Review attachments** of a version (files for the reviewer, e.g. a demo video). Five resources, each on the same three-step upload flow as app screenshots (reserve → PUT chunks → commit), with a composite `asc_upload_*` tool that does all three from a local file. Wire gotcha handled for you: the IAP image relates via `inAppPurchase` while the IAP review screenshot uses `inAppPurchaseV2`.

- **Images** (to-many, per IAP / subscription): `asc_list_{iap,subscription}_images` · `asc_get_*` · `asc_upload_*` (composite) · `asc_post_*` / `asc_patch_*` (raw reserve/commit) · `asc_delete_*`.
- **Review screenshots** (to-one, per IAP / subscription): `asc_get_{iap,subscription}_review_screenshot` (returns the single one, or null) · `asc_upload_*` · `asc_post_*` / `asc_patch_*` · `asc_delete_*`. Because it's to-one, the upload/reserve tools refuse if one already exists — delete it first.
- **App Review attachments** (to-many, per version's review detail): `asc_list_review_attachments` · `asc_get_review_attachment` · `asc_upload_review_attachment` (composite) · `asc_post_*` / `asc_patch_*` · `asc_delete_*`. The parent id is the `appStoreReviewDetail` id from `asc_get_app_store_review_detail`.

### App Review details, submissions & release
The last manual steps between "metadata is ready" and "build is live":

- `asc_get_app_store_review_detail` / `asc_post_…` / `asc_patch_…` — the What-to-tell-App-Review card of a version: contact person, demo account (name/password/required), notes. To-one per version; Apple merges on PATCH.
- `asc_post_app_store_version_release_request` — ⚠️ release an approved (`PENDING_DEVELOPER_RELEASE`) version to the public App Store **now** — the "Release this version" click, automated. Only for manually-released versions; no undo.
- `asc_post_iap_submission` / `asc_post_subscription_submission` / `asc_post_subscription_group_submission` — submit an IAP / subscription / subscription group's latest editable **version** for review, without a version release. Apple removes the old standalone submission endpoints in early 2027, so these now create a review submission on `appId` (required: Apple has no link from a product back to its app), add the version as an item and submit it. If the app already has a draft review submission they refuse rather than send whatever else it holds; pass `reviewSubmissionId` to add the item to that draft instead.
- `asc_post_review_submission_item` takes `itemType` + `itemId` for every item kind Apple accepts (up to 200 per submission): App Store versions, custom product page versions, in-app events, experiments, Asset Library images and videos, Background Assets, Game Center versions, retention message versions, and in-app purchase / subscription / subscription group versions. `appStoreVersionId` alone still works.
- `asc_get_subscription_grace_period` / `asc_patch_…` — billing grace period per app: `optIn` / `sandboxOptIn`, duration (3 / 16 / 28 days), `renewalType` (all renewals vs paid-to-paid only). Keeps lapsed subscribers entitled while Apple retries payment.

### App Clips
An App Clip record appears when a build containing the clip is uploaded; the API cannot create one. Everything below hangs off it.

- **Clips**: `asc_list_app_clips` (per app, `bundleId` filter) · `asc_get_app_clip`.
- **Default experience** (the card for Safari banners, Messages and the default link; one per version): `asc_list_app_clip_default_experiences` · `asc_get_…` · `asc_post_…` (`action`, release version, or `templateDefaultExperienceId` to copy last version's card) · `asc_patch_…` · `asc_delete_…`.
- **Version link**: `asc_get_app_store_version_app_clip_default_experience` / `asc_patch_…` (from the version) · `asc_get_app_clip_default_experience_release_version` / `asc_patch_…` (from the experience). Apple's API can't unlink, only re-link.
- **Localizations**: `asc_list_app_clip_default_experience_localizations` · `asc_get_…` · `asc_post_…` (locale + subtitle) · `asc_patch_…` · `asc_delete_…`.
- **Header image** (one per localization): `asc_upload_app_clip_header_image` (composite: reserve → PUT chunks → commit with MD5) · `asc_get_app_clip_header_image` (by image or localization) · raw `asc_post_*` / `asc_patch_*` · `asc_delete_*`.
- **App Review detail**: `asc_get_app_clip_app_store_review_detail` (by detail or experience) · `asc_post_…` / `asc_patch_…` (invocation URLs).
- **Advanced experiences** (per-URL cards: App Clip Codes, NFC, QR, Maps place cards): `asc_list_app_clip_advanced_experiences` (status / place status / action filters) · `asc_get_…` · `asc_upload_app_clip_advanced_experience_image` first, then `asc_post_app_clip_advanced_experience` (link, `isPoweredBy`, default language, header image, localizations inline, optional `place`) · `asc_patch_…` (`removed: true` takes it down; `localizations` replaces them all) · raw image `asc_get_*` / `asc_post_*` / `asc_patch_*`.
- **TestFlight invocations**: `asc_get_beta_app_clip_invocation` · `asc_post_…` (build bundle ID, URL, titles inline) · `asc_patch_…` · `asc_delete_…` · `asc_{post,patch,delete}_beta_app_clip_invocation_localization`.

### Background Assets (Apple-hosted asset packs)
- **Asset packs**: `asc_list_background_assets` (per app; archived / identifier / locale / platform filters; shows the version live on internal beta, external beta and App Store) · `asc_get_background_asset` · `asc_post_background_asset` (`assetPackIdentifier`, fixed after create) · `asc_patch_background_asset` (`archived` only).
- **Versions**: `asc_list_background_asset_versions` (state + per-track release-state filters) · `asc_get_background_asset_version` · `asc_post_background_asset_version` (Apple assigns the number) · `asc_get_background_asset_version_release` (`track`: internalBeta / externalBeta / appStore).
- **Files**: `asc_upload_background_asset_file` (composite: ASSET archive or MANIFEST → reserve → PUT chunks → commit) · `asc_list_background_asset_upload_files` · `asc_get_…` · raw `asc_post_*` / `asc_patch_*`. The commit sends `sourceFileChecksums.file` (MD5 by default, SHA_256 accepted); the singular `sourceFileChecksum` is deprecated on this resource.

### Availabilities (subscriptions, IAPs, plans)
Per-territory availability of in-app products — the sibling of App Availability with one key difference: territory linkage uses **bare 3-letter ISO codes** (plain `territories`), not the opaque composites apps use.

- **Subscriptions**: `asc_get_subscription_availability` · `asc_list_subscription_available_territories` · `asc_post_subscription_availability` (full replacement — send the complete territory list; ⚠️ removed territories go off sale). Since API 4.4 deprecated `SubscriptionAvailability`, these read and write the subscription's **`UPFRONT` plan availability** instead — live data shows it carries the identical territory set, and every subscription has one. Same names and inputs as before.
- **IAPs**: `asc_get_iap_availability` (reads through the v2 parent path) · `asc_list_iap_available_territories` · `asc_post_iap_availability` (same replace semantics).
- **Subscription plans** (per plan type: `UPFRONT` = the standard plan, paid up front each period; `MONTHLY` = monthly billing with a 12-month commitment): `asc_list_subscription_plan_availabilities` · `asc_list_subscription_plan_available_territories` · `asc_post_…` · `asc_patch_…` (the one availability resource with a PATCH).

### Marketplace webhooks (EU alternative marketplaces)
`/v1/marketplaceWebhooks` is deprecated. Marketplace notifications are now regular webhooks on the **marketplace app**, subscribed to the three `ALTERNATIVE_DISTRIBUTION_*` events. `asc_list_marketplace_webhooks` / `asc_post_…` / `asc_patch_…` / `asc_delete_…` keep their names and drive `/v1/webhooks` (create and list take `marketplaceAppId`); pass `legacy: true` to list, patch or delete records created on the old team-level endpoint. On an app that is not a marketplace app, Apple rejects these event types with a 409 — the tool says so.

### Subscription offer signing (in-app redemption)
The cryptographic signer that makes promo/intro offers redeemable in your iOS app via StoreKit. Uses a **separate** signing key from the ASC API key — issued at App Store Connect → Users and Access → Integrations → In-App Purchase. See the [optional config section](#optional-in-app-purchase-signing-key) for env vars. Built on Apple's official [`@apple/app-store-server-library`](https://github.com/apple/app-store-server-library-node).

- `asc_sign_promotional_offer_legacy` — legacy ECDSA-concatenated signature used by StoreKit 1's `SKPaymentDiscount` and the original StoreKit 2 `Product.PurchaseOption.promotionalOffer(offerID:keyID:nonce:signature:timestamp:)` API. Returns the base64 signature plus the nonce, timestamp, and keyId for the caller to pass to StoreKit. Auto-generates a UUID nonce and current timestamp; both overridable for testing.
- `asc_sign_promotional_offer` — JWS v2 format introduced at WWDC 2025 (back-deployed to iOS 15). Use with StoreKit 2's newer promotional-offer purchase options. Returns the JWS compact serialization directly. `transactionId` (the customer's `appTransactionId`) is optional but strongly recommended.
- `asc_sign_introductory_offer_eligibility` — JWS v2 with `aud="introductory-offer-eligibility"`. Lets you override StoreKit's default introductory-offer eligibility check (e.g. grant a returning customer another trial). New in WWDC 2025.

All signatures are valid for 24 hours from signing time — re-sign per redemption attempt rather than pre-signing and caching.

### Age rating

The questionnaire App Review scores an app against — it gates submission, and there was previously no way to set it from here.

- `asc_get_age_rating_declaration` — read the answers. Shows only the non-default ones (a typical declaration has 29 attributes, nearly all at `NONE`/`false`) plus every override, so the few that actually drive the rating stand out.
- `asc_patch_age_rating_declaration` — answer the questionnaire. Content questions take a frequency (`NONE` / `INFREQUENT_OR_MILD` / `FREQUENT_OR_INTENSE`); the rest are booleans, plus the rating overrides and the Kids age band.

Two things about this resource are easy to get wrong, so the tools handle them for you. It hangs off **AppInfo, not the version** — age rating is per-app metadata like categories, and `/v1/appStoreVersions/{id}/ageRatingDeclaration` returns 404. And its ID **is** the AppInfo ID, so passing `appId` resolves the target automatically (if an app has several AppInfos across notarization tracks, the tool reports the candidates instead of guessing).

Apple **merges** on write: omitted keys keep their current value, so a partial update is safe — but you can't clear an answer by leaving it out, you have to send the explicit `NONE`/`false`. Overrides only ever raise the rating, never lower it.

### Build uploads
Upload an `.ipa` / `.pkg` through the API instead of Transporter (API 4.1): create a build upload (app + version + build number + platform) → reserve the file → PUT the chunks to Apple storage → commit with the file's checksum. The commit takes `sourceFileChecksums: { file: { hash, algorithm } }`, a nested object, unlike the flat checksum string screenshots use.

- `asc_upload_build` — the whole flow from a local file (MD5 checksum, UTI from the extension, `dryRun` prints both bodies). Apple then processes the build; follow it with `asc_get_build_upload`
- `asc_list_build_uploads` — an app's uploads, newest first: version, build, platform, state (`AWAITING_UPLOAD` / `PROCESSING` / `COMPLETE` / `FAILED`, with error and warning counts) and the resulting build. A COMPLETE upload's build id equals its upload id. Slots abandoned mid-upload stay `AWAITING_UPLOAD`
- `asc_get_build_upload` (full error / warning detail) · `asc_delete_build_upload` (drop a slot; doesn't touch processed builds)
- Raw steps: `asc_post_build_upload` · `asc_post_build_upload_file` · `asc_upload_asset_chunk` · `asc_patch_build_upload_file` · `asc_list_build_upload_files` · `asc_get_build_upload_file`
- Build bundles (the app, App Clips and extensions inside a processed build): `asc_list_build_bundles` · `asc_list_build_bundle_file_sizes` (download / install size per device) · `asc_get_build_bundle_app_clip_domain_status` (`cache` or `debug`) · `asc_list_build_bundle_beta_app_clip_invocations`

### Xcode Cloud (CI/CD)
The build side of the ship loop: watch runs, read failures, kick builds. Hierarchy: products → workflows → build runs → actions (build/test/archive/analyze) → issues / test results / artifacts. A finished run links the TestFlight builds it produced, handing off to the TestFlight tools.

- **Reads**: `asc_list_ci_products` · `asc_list_ci_workflows` / `asc_get_ci_workflow` (compact config summary: flags, start-condition patterns, actions, resolved Xcode/macOS — `raw:true` for Apple's full ~90k-char document) · `asc_list_ci_build_runs` (by workflow or product) / `asc_get_ci_build_run` · `asc_list_ci_build_actions` · `asc_list_ci_issues` · `asc_list_ci_test_results` · `asc_list_ci_artifacts` / `asc_get_ci_artifact` (pre-signed, time-limited `downloadUrl` — fetch it without the ASC bearer) · `asc_list_ci_build_run_builds` (the TestFlight handoff) · `asc_list_ci_environment_versions` (Xcode/macOS catalogs).
- **SCM reads**: `asc_list_scm_providers` · `asc_list_scm_repositories` · `asc_list_scm_git_references` (branch/tag *reference ids* — what build-start takes) · `asc_list_scm_pull_requests`.
- **Triggers**: `asc_post_ci_build_run` (start a build — optional branch/tag override + `clean`; uses the team's compute hours) · `asc_patch_ci_workflow` (pause/resume via `isEnabled`, `clean`, name, description — start conditions and actions stay Xcode-owned by design).

### Featuring nominations
Pitch a release to Apple's editorial team for App Store featuring (Today tab, curated collections). Drafts are private; submission is one-way.

- `asc_list_nominations` (filter by app / state / type) · `asc_get_nomination` · `asc_post_nomination` (defaults to a reviewable **DRAFT** — `submitted:false`) · `asc_patch_nomination` (edit the draft; `submitted:true` **sends it to Apple** — no un-submit, only `archived:true`) · `asc_delete_nomination`.
- The pitch rides in `description` + `notes`; `publishStartDate`/`publishEndDate` frame the relevance window; `supplementalMaterialsUris` carry press-kit/TestFlight links; `launchInSelectMarketsFirst` is the wire key (Markets, not the UI's "storefronts" wording).

### Game Center: details, groups, achievements, leaderboards
The core Game Center model on Apple's v2 paths (every /v1 achievement / leaderboard / set CRUD path is deprecated). An app has one Game Center detail; achievements, leaderboards and leaderboard sets belong to that detail, or to a Game Center group when several apps share Game Center data. Each item has versions that go through App Review, and each version has localizations with an image.

- **Detail and groups**: `asc_get_app_game_center_detail` (an app without Game Center returns nothing, not an error) · `asc_get_*` / `asc_post_*` / `asc_patch_game_center_detail` · groups `asc_{list,get,post,patch,delete}_game_center_group(s)` · `asc_list_game_center_group_details` · `asc_get_game_center_detail_group`.
- **Achievements, leaderboards, leaderboard sets**: list / get / post / patch / delete for each. Create sends the first version inline. Pass the owner as exactly one of `gameCenterDetailId` or `gameCenterGroupId`.
- **Versions → localizations → images**: list / get / post per family, localizations with get / post / patch / delete, and a composite image upload (reserve → PUT chunks → `uploaded: true`) plus raw reserve / commit / delete.
- **Ordering** replaces the owner's whole list in the order you give, so the tools refuse a list that adds or drops items. **Set membership**: add, replace (reorder) or remove leaderboards in a set; member localizations get list / post / patch / delete.
- **Moderation and submissions**: `asc_list_game_center_leaderboard_score_moderations` · `asc_patch_game_center_score_moderation` (block a score) · `asc_list_game_center_blocked_players` · `asc_patch_game_center_detail_player` (block or unblock a player) · `asc_post_game_center_leaderboard_entry_submission` / `asc_post_game_center_player_achievement_submission` (server-side score and achievement reports). As of 2026-10-24 Apple answers 404 on the blocked-players and score-moderation reads although they are in the spec.
- Deletes are pre-checked against version state, with `force: true` to skip the check.
### Game Center: activities, challenges, matchmaking
The player-facing Game Center surfaces. Activities and challenges belong to an app's Game Center detail (pass `appId` and the tools resolve it) or to a Game Center group shared across apps. Their content lives on versions that ship with App Review: edit a `PREPARE_FOR_SUBMISSION` version, not the live one.

- **Activities**: `asc_list_game_center_activities` · `asc_get_*` / `asc_post_*` / `asc_patch_*` (`archived: true` retires a live one) / `asc_delete_game_center_activity` · `asc_{add,remove}_game_center_activity_{achievements,leaderboards}` (v2 ids).
- **Challenges**: `asc_list_game_center_challenges` (referenceName / archived filters) · `asc_get_*` / `asc_post_*` / `asc_patch_*` / `asc_delete_game_center_challenge` · `asc_set_game_center_challenge_leaderboard` (v2 leaderboard).
- **Versions → localizations → images** (same tools for both, `activity` or `challenge` in the name): `asc_list_*_versions` · `asc_get_*_version` · `asc_post_*_version` (activity versions also `asc_patch_game_center_activity_version` for `fallbackUrl`) · `asc_list_*_localizations` + get / post / patch / delete · `asc_get_*_image` (by id, by localization, or a version's default image) · `asc_upload_*_image` (composite: reserve → PUT chunks → `uploaded: true`, no checksum) + raw post / patch / delete.
- **App versions**: `asc_list_game_center_app_versions` (one per App Store version; `enabled` filter; `compatibilityVersionsOf` lists compatible ones) · `asc_get_*` · `asc_post_*` · `asc_patch_game_center_app_version` (⚠️ `enabled: false` turns Game Center off for that version) · `asc_{add,remove}_game_center_app_version_compatibility`.
- **Matchmaking** (team-wide, not per app): rule sets `asc_{list,get,post,patch,delete}_game_center_matchmaking_rule_set(s)` · rules and teams `asc_{list,post,patch,delete}_game_center_matchmaking_{rules,teams}` (listed through their rule set) · queues `asc_{list,get,post,patch,delete}_game_center_matchmaking_queue(s)` (⚠️ deleting a queue a shipped game names breaks its matchmaking) · `asc_test_game_center_matchmaking_rule_set` (dry-runs made-up requests through a rule set and returns the matches) · `asc_get_game_center_matchmaking_{queue,rule}_metrics` (requests, queue sizes, sessions, rule results and errors as time series).
- Rule expressions are JMESPath-based: literals go in backticks (``requests[0].secondsInQueue >= `5` ``). A bare number is a 409 compile error.

### Provisioning & code signing
The Developer-portal surface (fastlane `match`/`sigh`/`cert` territory). **Role gate:** needs an **Admin** (or Account Holder) API key — App Manager/Developer keys get 403 here (the tools explain it).

- **Bundle IDs**: `asc_list_bundle_ids` (identifier filter) · `asc_get_bundle_id` (with capabilities + profiles) · `asc_post_bundle_id` (identifier immutable — check the reverse-DNS string) · `asc_patch_bundle_id` (rename only) · `asc_delete_bundle_id` (refused while an app is attached).
- **Capabilities**: `asc_post_bundle_id_capability` · `asc_patch_bundle_id_capability` · `asc_delete_bundle_id_capability` — capability changes invalidate existing profiles; regenerate them after.
- **Certificates**: `asc_list_certificates` · `asc_get_certificate` (base64 DER content) · `asc_post_certificate` (from a PEM CSR — the private key never goes to Apple) · `asc_delete_certificate` (⚠️ DELETE = **revoke**; CI signing with it breaks immediately).
- **Profiles**: `asc_list_profiles` · `asc_get_profile` (`profileContent` = the actual base64 `.mobileprovision`) · `asc_post_profile` · `asc_delete_profile`. No PATCH — profiles are immutable; rotate by delete + re-create.
- **Devices**: `asc_list_devices` · `asc_post_device` (⚠️ effectively permanent — devices can only be disabled, never deleted, and count against the 100-per-class yearly limit) · `asc_patch_device` (rename, ENABLED/DISABLED).
- **Pass Type IDs** (Apple Wallet): `asc_list_pass_type_ids` · `asc_get_pass_type_id` · `asc_list_pass_type_id_certificates` · `asc_post_pass_type_id` (identifier immutable) · `asc_patch_pass_type_id` (rename only) · `asc_delete_pass_type_id` (⚠️ revokes its certificates; passes already in wallets stop updating).
- **Merchant IDs** (Apple Pay): `asc_list_merchant_ids` · `asc_get_merchant_id` · `asc_list_merchant_id_certificates` · `asc_post_merchant_id` (identifier immutable) · `asc_patch_merchant_id` (rename only) · `asc_delete_merchant_id` (⚠️ Apple Pay breaks for every app and site using it).

### Users & Access
The team behind the account. **Reads are free; every write that changes the team is confirm-gated.** Needs an **Admin** API key.

> 🔒 **The `confirm: true` gate.** `asc_patch_user`, `asc_delete_user`, `asc_add_user_visible_apps`, `asc_set_user_visible_apps`, `asc_remove_user_visible_apps`, `asc_post_user_invitation` and `asc_delete_user_invitation` send **nothing** to Apple unless the call passes `confirm: true`. Without it they look the person up and return a refusal that names them (name, login, id, current roles) and spells out the exact change: roles lost and gained, apps lost by name, Account Holder and ADMIN warnings. A removed user or a changed role locks a real person out, so there is no default and no `force` — only an explicit `confirm: true` after the account owner has approved that exact change.

- **Users**: `asc_list_users` (username / roles / visible-app filters) · `asc_get_user` · `asc_list_user_visible_apps` · 🔒 `asc_patch_user` (`roles` and `visibleAppIds` **replace** the current lists) · 🔒 `asc_delete_user`.
- **Visible apps**: 🔒 `asc_add_user_visible_apps` · 🔒 `asc_set_user_visible_apps` (replace) · 🔒 `asc_remove_user_visible_apps`. No effect while the user has `allAppsVisible` or an all-app role.
- **Invitations**: `asc_list_user_invitations` · `asc_get_user_invitation` · `asc_list_user_invitation_visible_apps` · 🔒 `asc_post_user_invitation` (sends the email) · 🔒 `asc_delete_user_invitation` (cancel). No PATCH — cancel and re-invite.
- **Actors**: `asc_list_actors` (Apple requires the ids, e.g. from a review submission's `submittedByActor`; ids look like `USER:<uuid>` / `API_KEY:<key id>`) · `asc_get_actor`.

### Legal agreements
- **EULA** (customer-visible on the product page): `asc_get_app_end_user_license_agreement` (reports "standard EULA" when the app has no custom one) · `asc_get_end_user_license_agreement` · `asc_list_end_user_license_agreement_territories` · `asc_post_end_user_license_agreement` · `asc_patch_end_user_license_agreement` (text and/or replace territories) · `asc_delete_end_user_license_agreement` (back to Apple's standard EULA).
- **TestFlight beta license**: `asc_list_beta_license_agreements` · `asc_get_beta_license_agreement` · `asc_get_app_beta_license_agreement` · `asc_get_beta_license_agreement_app` · `asc_patch_beta_license_agreement`. One per app, created by Apple — no create or delete.

### Sandbox testers
StoreKit test accounts, for exercising the monetization surface end-to-end. Testers are created in the ASC UI; the API manages their settings.

- `asc_list_sandbox_testers` · `asc_patch_sandbox_tester` (territory, `interruptPurchases`, accelerated `subscriptionRenewalRate` — a subscription month renews every 3–60 minutes) · `asc_post_sandbox_testers_clear_purchase_history` (sandbox-only wipe so purchase flows can be re-tested; resets intro-offer eligibility too).

### Related reads, linkages & app settings
The rest of API 4.5.1's related-resource reads, relationship writes and single PATCH/DELETEs on resources the other tools already cover.

- `asc_get_related` — one tool for 48 related-resource GETs, keyed `"<parent>.<relationship>"`: a build's app / preReleaseVersion / buildBetaDetail / icons / individualTesters, a beta tester's apps / groups / builds, a profile's devices / certificates, a bundle ID's capabilities / profiles, an app's `ciProduct`, a CI product's repositories, a review submission's items, offer-code prices and more (the tool description lists every key). To-one reads say "none linked" when Apple answers `data: null`.
- By-id reads next to the existing list tools: `asc_get_analytics_report` / `_instance` / `_segment` · `asc_get_alternative_distribution_package_{delta,variant,version}` · `asc_get_ci_product` · `asc_get_ci_build_action` · `asc_get_ci_issue` · `asc_get_ci_test_result` · `asc_get_scm_provider` · `asc_get_scm_pull_request` · `asc_get_iap_content` · `asc_get_app_price_point_v3`.
- App info: `asc_get_app_info_category` (one of the six category slots) · `asc_list_app_info_territory_age_ratings`.
- Pricing: `asc_list_app_price_schedule_prices` / `asc_list_iap_price_schedule_prices` (manual or automatic, by territory) · `asc_list_price_point_equalizations` (app, IAP or subscription; `adjusted` reads the monthly-plan adjusted equalizations — Apple accepts only `planType: MONTHLY` there).
- TestFlight metrics: `asc_get_beta_tester_usages` (app, beta group, or one tester + app; app/group results are always grouped per tester because Apple requires a `groupBy` or filter) · `asc_get_beta_group_public_link_usages` · `asc_get_build_beta_usages`.
- `asc_get_app_performance_overview` — `GET /v1/apps/{id}/performanceOverviews` (API 4.5, `application/vnd.apple.xcode-overview+json`).
- Linkages (`POST` adds, `DELETE` removes only the listed ids, `PATCH` replaces in order): `asc_add/remove_build_beta_groups` · `asc_add/remove_build_individual_testers` · `asc_add/remove_beta_tester_beta_groups` · `asc_add/remove_beta_tester_builds` · `asc_remove_beta_tester_apps` · `asc_remove_app_beta_testers` · `asc_add/remove_app_store_version_localization_search_keywords` · `asc_add/remove_app_custom_product_page_localization_search_keywords` · `asc_set_app_screenshot_set_order` · `asc_set_app_preview_set_order` · `asc_remove_subscription_prices` · `asc_remove_subscription_introductory_offers`.
- `asc_post_app_store_version_promotion` — apply a winning product page optimization treatment to a version.
- Android → iOS app mappings: `asc_list_android_to_ios_app_mappings` · `asc_get_…` · `asc_post_…` (Play package name + app-signing SHA-256 fingerprints) · `asc_patch_…` · `asc_delete_…`.
- Routing app coverage (the `.geojson` file of a navigation app, to-one per version): `asc_get_routing_app_coverage` · `asc_upload_routing_app_coverage` (composite) · `asc_post_…` / `asc_patch_…` · `asc_delete_…`.
- Settings: `asc_patch_app` (App Store Server Notification URLs + versions, content rights, primary locale, streamlined purchasing) · `asc_patch_app_custom_product_page_version` (deep link) · `asc_patch_certificate` (`activated`) · `asc_patch_review_submission_item` (`resolved` / `removed`) · `asc_delete_ci_workflow` · `asc_delete_ci_product`.

### Territories
- `asc_list_territories` — all 175 App Store territories

### PPP rebalancing
- `ppp_load_index` — return the bundled Apple Music Individual-plan price snapshot used as the PPP signal
- `ppp_compute_proposal` — compute a proposed per-territory price schedule (read-only dry-run; uses Apple Music ratios as implied PPP-FX, snaps to valid Apple price points, applies a configurable round strategy and floor). Pass `resourceType: "subscription"` (default) with `subscriptionId`, `resourceType: "app"` with `appId` for paid apps, `resourceType: "iap"` with `iapId`, `resourceType: "introductoryOffer"` with `subscriptionId` plus `offerMode` / `duration` (and `numberOfPeriods` for `PAY_AS_YOU_GO`; `PAY_UP_FRONT` defaults it to 1), or `resourceType: "promotionalOffer"` with `subscriptionId` plus `offerMode` / `duration` / `promoOfferName` / `promoOfferCode` (and `numberOfPeriods` for `PAY_AS_YOU_GO`; `PAY_UP_FRONT` defaults it to 1).
- `ppp_apply_proposal` — recompute and apply the proposal against ASC after confirming via MCP elicitation (or `confirm: true` for unattended use). Refuses if any row drops by more than `maxDropPct` (default 90%); skips territories where ASC billing currency ≠ Apple Music currency.
  - For **subscriptions**: per-territory `subscriptionPrices` POSTs, paced at `maxConcurrency` (default 2), retrying 429s automatically; existing subscribers grandfathered when `preserveCurrentPrice: true` (default).
  - For **apps** and **IAPs**: a single whole-schedule-replace POST (one HTTP call, atomic). Apps/IAPs have no grandfather mechanism — new prices activate at each entry's `startDate`. Requires `acknowledgeDeletesScheduledIfBaseChanges: true` when changing the base territory (Apple wipes pending scheduled changes on base-change).
  - For **introductory offers**: per-territory `subscriptionIntroductoryOffers` POSTs, paced at `maxConcurrency`. The Δ column compares the snapped offer price against the current regular sub price in that territory, so `-50%` means the offer is half off the sub. `FREE_TRIAL` is rejected (no price to compute — use `asc_post_subscription_introductory_offer` with `territoryId` omitted for a single global free trial). Intro offers are additions, not replacements — Apple returns 409 if an active offer already exists for a `(sub, territory)` cell, and those rows show as `failed` in the result table.
  - For **promotional offers**: one atomic POST to `/v1/subscriptionPromotionalOffers` creates the offer + all per-territory PPP-snapped prices in a single request. Create-only — refuses if `offerCode` collides with an existing offer or the sub is at Apple's 10-offer cap. `FREE_TRIAL` rejected (no price to compute). Same Δ-vs-current-sub-price reporting as intro offers.

### Response shape

Every list/get tool returns a compact text table by default — designed for an LLM to read without burning context. Every tool also accepts:

- `raw: true` — return the full JSON:API payload (`data`, `included`, `links`, `meta`) for debugging or advanced use.
- `maxItems: number` — cap auto-pagination (default 500–1000 depending on the tool). The MCP follows `links.next` and merges + dedupes `included` resources across pages.

Sparse fieldsets (`fields[type]=...`) are applied per tool to avoid pulling unused attributes. The whole 175-territory price schedule comes back in one paginated call (200/page) at roughly 1/10th the size of the unfiltered payload.

## Protocol support

Speaks the **MCP 2026-07-28** revision and the 2025-era protocol from the same build — your client picks. There is nothing to configure either way.

On 2026-07-28 the server is stateless (no `initialize` handshake; capabilities come from `server/discover`), and the write-confirmation prompt uses multi-round-trip requests: `ppp_apply_proposal` returns an `input_required` result, your client shows the acknowledgement, and the same tool call is re-issued with your answer. Clients that don't support elicitation are told to re-run with `confirm: true`, exactly as before.

The proposal is recomputed on re-entry rather than carried across the round trip, so prices are re-read from App Store Connect immediately before anything is written — never reused from before you paused to consider. The cost is that an interactive apply computes twice: on a 64-territory subscription that is roughly 95s rather than 48s. Unattended runs with `confirm: true` never ask, so they compute once and are unaffected.

## Production behavior

A few details worth knowing before running `ppp_apply_proposal` against a live App Store Connect account:

- **Rate limit handling.** Apple throttles POST endpoints around 50/min. `client.request` honours `Retry-After` headers and falls back to exponential backoff (2s → 60s, capped, up to 6 retries). A 60-territory rebalance pacing through retries finishes in about 2 minutes wall time with zero manual intervention.
- **Currency-mismatch skip.** If the bundled Apple Music index lists a territory in one currency (say BHD) but ASC bills your subscription in another (USD), the PPP-FX ratio breaks dimensionally. The proposal marks those rows `currency-mismatch (asc=USD, am=BHD)` and excludes them from the apply set. Common in Gulf USD-billed markets (BHR, KWT, OMN). Set those manually if you want to.
- **Sanity floor.** `floorFactor` (default 0.15) is a hard lower bound on per-territory drops as a fraction of the current price — guards against a stale index entry collapsing a price to near-zero. For a more conservative rebalance, pass 0.30 or 0.50.
- **Sanity ceiling on drops.** `maxDropPct` (default 90%) refuses to apply *any* run where a single row drops more than this. If you've ever seen Apple Music tank a market price aggressively, this catches the resulting outlier before you write it to ASC.
- **Refresh the snapshot when you care.** `data/apple-music-prices.json` is a hand-curated snapshot. Each entry is dated; the snapshot date is shown in proposal output. Pull request a refresh when Apple Music prices move and the project will fold it in.

## Anonymous error reports (opt-in, off by default)

This server holds your App Store Connect credentials, so the bar for anything leaving your machine is high. Telemetry is **off unless you explicitly turn it on**, and there is no "enabled by default, opt out later" step.

`appstoreconnect-mcp init` asks once. Change it any time:

```sh
appstoreconnect-mcp telemetry status
appstoreconnect-mcp telemetry on
appstoreconnect-mcp telemetry off
```

### What is sent

| | |
|---|---|
| **Sent** | Tool name (`asc_patch_subscription_localization`), HTTP status (`409`), Apple's error `code` (`ENTITY_ERROR.ATTRIBUTE.INVALID.UNMODIFIABLE`), Apple's generic `title`, the JSON pointer (`/data/attributes/state`), package version, Node version, OS + arch, and a random install UUID. Plus one liveness ping per day. |
| **Never sent** | Apple's error `detail` text, request URLs or paths, app IDs, bundle IDs, app names, prices, subscription names, any request or response body, your issuer ID, key ID, or any credential. Geolocation is explicitly disabled (`$geoip_disable`), so no IP-derived city, postal code or coordinates are recorded either. |

The scrubber is an **allow-list**, not a blocklist: a field Apple adds tomorrow is absent by construction rather than by review. It is enforced by tests in `tests/telemetry-scrubbing.test.ts`, which assert on what is absent as hard as on what is present.

### Why

So a bug like *"Apple started rejecting every `asc_patch_subscription_localization` with a 409"* shows up as a signal instead of waiting for someone to file an issue. That is a real example — it was found by hand, and this is the automated version of it.

### Turning it off everywhere

- `DO_NOT_TRACK=1` is honoured and beats an explicit opt-in.
- `ASC_MCP_TELEMETRY=0` hard-disables; `=1` enables for that run without recording consent on disk.
- `ASC_MCP_TELEMETRY_HOST` / `ASC_MCP_TELEMETRY_KEY` point a fork at its own collector.

Transport is fire-and-forget behind a 3s timeout: it never blocks a tool call, never throws, and never writes to stdout (that stream is the MCP protocol channel).

## PPP rebalancing skill

The `examples/ppp-rebalance/` directory contains a [Claude Code skill](https://docs.claude.com/en/docs/claude-code/skills) that wraps these tools into a Purchasing Power Parity workflow (dry-run → schedule → rollback) with the gotchas baked in.

```sh
mkdir -p ~/.claude/skills && \
  ln -s "$PWD/examples/ppp-rebalance" ~/.claude/skills/ppp-rebalance
```

Then ask Claude: *"Rebalance my subscription prices using the ppp-rebalance skill."*

## Roadmap

v0.1–v1.0 cover monetization + beta distribution + the full App Store product-page surface + live promotional events + territory / rollout / export compliance + push notifications + revenue/analytics reporting + customer feedback + product-page A/B testing + runtime health/accessibility + pre-orders/real-FX + EU DMA alternative distribution: the full pricing/IAP/offers surface (subscriptions, paid apps, IAPs, intro offers, promo offers, offer-code campaigns, signers), TestFlight (builds, beta groups, beta testers, beta localizations, beta review submissions), the per-locale product-page copy (release notes, descriptions, keywords, promotional text), the release lifecycle (App Store Version write + V2 Review Submission), App Info / category / tag / search-keyword surfaces (v0.12), screenshot + preview asset upload + Custom Product Pages (v0.13), In-App Events + Promoted Purchases (v0.14), App Availability + Phased Release + Encryption Declarations (v0.15), the TestFlight feedback loop — beta feedback screenshots/crashes, build notifications, public-link recruitment criteria (v0.16), Webhooks — per-app event push with delivery history, redelivery, and test pings (v0.17), sales/finance report downloads + the Analytics Reports chain (v0.18), customer reviews — read, respond, summarizations (v0.19), App Store Version Experiments — product-page A/B tests with treatments + variant assets (v0.20), diagnostics/perf-power/accessibility surfaces (v0.21), per-territory pre-orders + real-FX PPP (v0.22), and EU DMA / alternative distribution (v1.0). The planned roadmap is complete. The rest is fertile ground for LLM-driven ops because so much App Store work is judgment-heavy text — review responses, pricing positioning — that a model can draft and a human approves.

| Phase | Domain | What it unlocks |
| --- | --- | --- |
| **v0.1** ✓ | Apps · subscriptions · subscription pricing · PPP rebalance | Schedule per-territory price changes by purchasing power. |
| **v0.2.0** ✓ | App pricing (non-subscription): list / list price points / replace schedule · PPP compute extended to apps | PPP dry-run against paid apps; manual apply via `asc_post_app_price_schedule`. |
| **v0.3.0** ✓ | In-app purchases (v2): list / get / price schedule reads + writes | Same monetization surface for IAPs (consumables, non-consumables, non-renewing subs). Auto-renewables stay on the Subscriptions tools. |
| **v0.4.0** ✓ | `ppp_apply_proposal` auto-apply for apps + IAPs · PPP for IAPs · `nearAmount` filter on price-point listings | One-shot PPP rebalance for *every* paid surface, not just subs. |
| **v0.5.0** ✓ | Subscription introductory offers (free trial / pay-as-you-go / pay-up-front): list / get / post / patch / delete · PPP extended to intro offers | PPP-aware "first month" / "first three months" promos that adapt to local purchasing power instead of a literal $0.99 everywhere. |
| **v0.6.0** ✓ | Subscription promotional offers (existing/lapsed subscribers): list / get / post / patch-prices / delete · PPP extended to promo offers (create-only, atomic single-POST) | Win-back campaigns with PPP-aware per-territory pricing. |
| **v0.7.0** ✓ | Subscription offer signing: three signers (legacy ECDSA, JWS v2 promo, JWS v2 intro eligibility) covering every current Apple-supported format | StoreKit redemption end-to-end — promo offers from v0.6 are now usable in an iOS app, not just configurable in ASC. |
| **v0.8.0** ✓ | Subscription offer codes (campaign CRUD-minus-D · per-territory prices · one-time-use code batches · text/csv export via /values) · PPP extended to offer-code campaigns | Promo-code redemption campaigns (App Store Connect → "Offer codes") — generate, deactivate, export CSV. |
| **v0.8.1** ✓ | Subscription offer codes follow-ons: custom (multi-use) codes (list/post/patch) · `environment: SANDBOX\|PRODUCTION` on batch create · `autoRenewEnabled` on campaign create · campaign digest now surfaces autoRenew + prod/sbx code counts · PPP apply forwards autoRenewEnabled | Public-facing redeemable strings (one string, many redemptions) + sandbox-vs-production batch tagging + non-renewing one-shot offer codes. |
| **v0.9.0** ✓ | TestFlight surface across 5 sub-domains: builds (list/get/expire/build-beta-detail) · beta groups (CRUD + tester linkage + build linkage) · beta testers (CRUD + invitation send/resend) · beta build localizations (CRUD per build × locale) · beta app localizations (CRUD per app × locale) · beta app review submissions + details · pre-release versions (read-only). 32 new tools. | "Invite these 30 testers to the new build with this test note in EN/ES/JA." |
| **v0.10.0** ✓ | App-store product page localizations across 4 surfaces: App Store versions (read-only list/get) · App Store version localizations (CRUD — release notes / description / keywords / promotional text / marketing+support URLs) · subscription localizations (CRUD — name + description per locale) · IAP localizations (CRUD — same shape on v2 IAP surface). 17 new tools. | The biggest LLM win. Translate release notes into 35 locales using existing localizations as voice reference, present diff, push on approval. |
| **v0.10.1** ✓ | Fix: state-aware pre-check on `asc_patch_app_store_version_localization` — refuses incompatible field batches client-side with `{state, allowed, blocked, reason, nextEditablePath}` before Apple's bare 409 STATE_ERROR. `MarketingUrlSchema` description rewritten to differentiate App Store product page vs TestFlight surfaces. | Avoid wasted PATCH round-trips against `READY_FOR_SALE` versions. |
| **v0.11.0** ✓ | App Store Version write surface (create / patch / delete with state-gated delete) + V2 Review Submission flow (create draft → add items → submit/cancel + status reads). Closes the release loop — ship a new version end-to-end through the MCP without opening ASC. | "Translate release notes into 35 locales and submit version 2.5 for review." |
| **v0.12.0** ✓ | App Info (list/get + state-gated PATCH for category relationships) · AppInfoLocalization CRUD (name + subtitle + privacy URLs + privacy text per locale) · AppCategory catalog (read-only with subcategories included) · AppTag (list per app + PATCH `visibleInAppStore` visibility toggle) · SearchKeywords aggregated read surface (filter by platform + locale). 12 new tools. | "Swap your app's secondary category from Travel to Sports, then update the subtitle across all 13 locales." |
| **v0.13.0** ✓ | Asset upload: Screenshots + App Previews (three-step reserve / chunk-PUT / commit, exposed as composite shortcuts (`asc_upload_screenshot`, `asc_upload_app_preview`) AND raw three-step variants for manual control). Custom Product Pages: page + version + localization CRUD with state gate on the version. Pinned wire-key gotchas (`isUploaded`→`uploaded`, `isVisible`→`visible`, `videoURL`→`videoUrl`) and no-attrs-block omission on CPP version create. ~25 new tools. | "Generate App Store screenshots for 12 locales from these source files, push them to a Custom Product Page variant called `paid-ads-summer`." |
| **v0.14.0** ✓ | In-App Events: AppEvent + AppEventLocalization CRUD with 10-value state gate (refuses WAITING_FOR_REVIEW / IN_REVIEW), TerritorySchedule arrays (ISO 8601), and event screenshot + video clip upload (composite + raw three-step, reusing the v0.13 asset-upload helpers). Promoted Purchases: CRUD + per-app ordering linkage (bare-array PATCH; array order = storefront order). Pinned wire-key gotchas: `isUploaded`→`uploaded`, `isVisibleForAllUsers`→`visibleForAllUsers`, `isEnabled`→`enabled`. ~28 new tools. | "Create an in-app event 'Salmon Season Opens' for your app running 2026-06-15 to 2026-07-15." |
| **v0.15.0** ✓ | App Availability v2 (POST-only full-replace; 3-letter ISO codes ARE the IDs; pre-order end-tool) + Phased Release (4-state lifecycle PATCH on AppStoreVersion) + Encryption Declarations (append-only declarations + build linkage + supporting-document upload reusing v0.13 asset-upload). Pinned wire-key gotchas: `isAvailableInNewTerritories`→`availableInNewTerritories`, `isAvailableOnFrenchStore`→`availableOnFrenchStore`, `isUploaded`→`uploaded`, `downloadURL`→`downloadUrl`. ~19 new tools. | "Enable your app in 3 new territories and start a phased release on version 2.5." |
| **v0.16** ✓ | TestFlight follow-ons: Beta Feedback Submissions (screenshot + crash feedback lists with build/tester/device filters, crash-log text fetch, deletes) + Build Beta Notifications (manual "new build available" ping; relationships-only POST, no attrs block at all) + Beta Recruitment Criteria (to-ONE per beta group; create/patch/delete + valid-options catalog + compatible-build check). Pinned wire-key gotcha: `buildBundleID`→`buildBundleId` (trailing-ID strip). DELETEs on feedback + criteria documented by Apple but missing from the Swift SDK — verified against Apple doc JSON. Dotted filter `filter[build.preReleaseVersion]`. 14 new tools. | "Summarize beta feedback on build 132 by frequency and severity, draft a triage list." |
| **v0.17** ✓ | Webhooks: per-app CRUD (5 required create attrs incl. write-only HMAC `secret`; pause/resume via `enabled`; secret rotation via PATCH) + delivery history (state/date filters with verbose `filter[createdDateGreaterThanOrEqualTo]` keys, response status + error per attempt) + redelivery (relationships-only POST with self-referential `template`) + test ping. 12-value event-type catalog — `BETA_FEEDBACK_*_CREATED` pairs with the v0.16 feedback readers. Pinned wire-key gotchas: `isEnabled`→`enabled`, `isRedelivery`→`redelivery`, `isPing`→`ping`. 8 new tools. | "Set up a webhook so a Slack channel hears about every new beta build going live; list FAILED deliveries since yesterday and retry them." |
| **v0.18** ✓ | Sales + finance reports (NOT JSON:API — gzipped TSV downloads via new `requestBinary` client path; 10 sales reportTypes × subType × frequency; vendorNumber with `ASC_VENDOR_NUMBER` env fallback; TSV preview digest + `saveTo` full-file export) + Analytics Reports four-level chain (request ONGOING/ONE_TIME_SNAPSHOT → reports by category → instances by granularity/processingDate → segments with pre-signed time-limited URLs + gunzip CSV download tool). Pinned gotchas: `isStoppedDueToInactivity`→`stoppedDueToInactivity`, gzip magic-byte detection, segment URLs fetched WITHOUT the ASC bearer. 9 new tools. | "Why did MRR drop in Brazil last week? Compare to the rebalance activation date." |
| **v0.19** ✓ | Customer reviews: app-wide + version-scoped lists (rating/territory filters, `exists[publishedResponse]` unanswered-queue filter, rating/date sorts), review + response reads, ⚠️ public-facing respond (one response per review, REPLACES on re-post) + response delete, and customer review summarizations (Apple's AI-aggregated product-page summary; `filter[platform]` required). Pinned gotchas: `isExistsPublishedResponse`→`exists[publishedResponse]` (exists-param strip variant), `filter[rating]` takes strings. 6 new tools. | "Draft a response to every 1-star review on the latest version that mentions the export bug. Show me before posting." |
| **v0.20** ✓ | App Store Version Experiments V2 (product-page A/B tests, app-attached — deprecated v1 surface skipped): experiment CRUD with the started-flag lifecycle gate (⚠️ customer-facing once started; submit via the v0.11 review-submission flow first), treatments (+ alternate-icon testing), treatment localizations; variant screenshots/previews ride the existing v0.13 asset tools (parentType appStoreVersionExperimentTreatmentLocalizations). Pinned gotchas: `isStarted`→`started`, list path /v1/apps/{id}/appStoreVersionExperimentsV2 vs CRUD /v2/appStoreVersionExperiments. 12 new tools. | "Set up an A/B test of the blue icon vs the current one at 30% traffic, English + German screenshots." |
| **v0.21** ✓ | Runtime health + accessibility: diagnostic signatures per build (DISK_WRITES/HANGS/LAUNCHES hotspots, impact-weighted) + anonymized call-stack logs (`application/vnd.apple.diagnostic-logs+json`) + Xcode perf/power metrics at app and build level (`application/vnd.apple.xcode-metrics+json`, 8 metric types) + accessibility declarations CRUD ("Accessibility Nutrition Labels": DRAFT → publish gate ⚠️ customer-facing → REPLACED). Pinned: the LARGEST is-strip family yet (9× `isSupports*`→`supports*` + `isPublish`→`publish`), two non-JSON:API content types via Accept overrides. 8 new tools. | "Which call stacks make build 2.5.0 hang? Compare its launch-time percentiles to the app baseline." |
| **v0.22** ✓ | Pre-orders per territory (PATCH territoryAvailabilities: available ⚠️ / releaseDate / preOrderEnabled — completes the v0.15 availability surface) + real-FX for currency-mismatch territories (`fxRates` on ppp_compute_proposal AND ppp_apply_proposal: USER-SUPPLIED USD-per-unit rates rescue USD-billed storefronts where Apple Music prices in local currency; fx-adjusted rows marked `*`; this server never fetches rates from a third party — egress stays Apple-only by design). 1 new tool + PPP engine upgrade. | "Open pre-orders in Japan for Sep 1; rebalance Gulf-territory prices using today's BHD/KWD/OMR rates." |
| **v1.0** ✓ | EU DMA / alternative distribution (entitlement-gated — tools explain the 403 when the account isn't enrolled): web-distribution domains (register/list/delete ⚠️), public signing keys (the private half never goes to Apple), per-version signed packages with pre-signed download URLs + variants + deltas, marketplace search details (`catalogURL`→`catalogUrl` strip), marketplace webhooks (`endpointURL`→`endpointUrl` strip, write-only secret). 19 new tools. | "Package version 3.0 for web distribution and hand the signed URLs to the CDN." |
| **v1.1.0** ✓ | Subscription win-back offers — the third offer type, targeting **lapsed** subscribers (Apple surfaces them automatically to eligible churned customers): list / get / list-prices / post / patch / delete. Richer than promo offers: eligibility targeting (paid-duration + a time-since-last-subscribed `{min,max}` range + wait-between), schedule (start/end), priority, and an auto-asset `promotionIntent`; PATCH is attributes-only (identity + prices immutable, delete + re-create to change them). 6 new tools. | "Win back subscribers who churned 1–6 months ago with a three-month PPP-priced offer, auto-surfaced by Apple." |

| **v1.2.0** ✓ | IAP + subscription **review assets** — the App Store review screenshot Apple requires before an IAP/subscription can be submitted, plus promotional images. Four resources (IAP/subscription × image/review-screenshot) on the v0.13 three-step upload flow, driven from one config table: composite `asc_upload_*` + raw reserve/commit/delete + reads. Images to-many, review screenshots to-one (upload refuses a duplicate). Wire gotcha handled: IAP image relates via `inAppPurchase`, IAP review screenshot via `inAppPurchaseV2`. 22 new tools. | "Attach the review screenshot to my new subscription so I can submit it." |
| **v1.4.0** ✓ | Age rating declarations — read + PATCH the questionnaire App Review scores an app against (13 frequency enums, 11 booleans, rating overrides, Kids age band). Hangs off AppInfo, not the version; declaration id == appInfo id (resolved from appId). Apple merges on PATCH. 2 new tools. | "Answer the age-rating questionnaire so version 3.0 can be submitted." |
| **v1.5.0** ✓ | Ship-loop completeness: **availabilities** (subscription / IAP / plan-type per-territory availability — bare-ISO-code territory linkage, POST-only full replace) + **App Review details** (contact / demo account / notes per version) with **review attachments** as the 5th upload-factory resource + **release requests** (release an approved version now) + **standalone item submissions** (IAP / subscription / group review without a version release) + **billing grace periods**. ~25 new tools. | "Fill in the review card, attach the demo video, submit the new subscription, and release the approved build." |

**The v0.1→v1.0 roadmap is complete** — every originally-planned surface has shipped. Post-1.0 work tracks Apple's API changes (new resources, contract drift — see `scripts/audit-fieldsets.py` + `scripts/audit-required-attributes.py`): **v1.1.0** adds win-back offers, **v1.2.0** adds IAP/subscription review assets (closing the "can't submit without a review screenshot" gap), **v1.4.0** adds age-rating declarations, **v1.5.0** closes the prepare→submit→release loop (availabilities, review details/attachments, standalone submissions, release requests, grace periods), and the App Asset Library (API 4.5.1) replaces the set-based screenshot / preview / event-asset tools.

**Out of scope** (Fastlane / Xcode already do these well): provisioning profiles, certificates, devices, capabilities, Game Center config.

Think of this as the LLM companion for App Store Connect ops. Fastlane is for the build/release pipeline; this is for the post-release knowledge work — release lifecycle, translation, pricing, ASO, customer feedback, in-store promotion, and analytics.

Each new domain is one file under `src/domains/<name>.ts` plus a `register*` call in `src/index.ts`. Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## Develop

```sh
git clone https://github.com/akoskomuves/appstoreconnect-mcp.git
cd appstoreconnect-mcp
npm install
npm run dev   # tsx watch mode
npm test
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contributor flow (changesets, PR template, branch naming).

## License

[MIT](LICENSE) © 2026 Akos Komuves
