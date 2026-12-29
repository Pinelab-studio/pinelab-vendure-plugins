# Vendure Tracking Plugin

[Official documentation here](https://engineering.pinelab.studio/plugin/vendure-plugin-tracking)

Connect UTM parameters to orders, opt in to collecting custom storefront events, or schedule SQL jobs that refresh your own analytics tables.

# UTM Tracking

![UTM Tracker Plugin](https://engineering.pinelab.studio/plugin-images/utm-tracker.jpeg)

When using multiple marketing platforms, each platform has their own attribution model, and each doesn't know what the other already attributed. This can lead to over attribution, or double-attribution. This means your ROAS or ROI might look better than it actually is.

This plugin connects UTM parameters directly to orders, so that attribution can never exceed the actual value of an order. This might lead to slight under-attribution, but never to over attribution.

## Getting started

1. Add the plugin to your `vendure-config.ts`

```ts
import {
  TrackingPlugin,
  FirstClickAttribution,
  LastClickAttribution,
  LinearAttribution,
  UShapedAttribution,
  NoopAttribution,
} from '@pinelab/vendure-plugin-tracking';

TrackingPlugin.init({
  utm: {
    // Replace with new NoopAttribution() to collect tracking data without attribution.
    attributionModel: new FirstClickAttribution(),
    maxParametersPerOrder: 5, // The maximum number of UTM parameters that can be added to an order. If a customer adds more than this number, the oldest UTM parameters will be removed.
    maxAttributionAgeInDays: 10, // The maximum age of a UTM parameter to be attributed. If a UTM parameter is older than this number of days, it will not be attributed.
    getCampaignDisplayName: (ctx, utmParameters) => {
      // Allows you to set a custom display name for a campaign, based on the ctx and utm params.
      // Useful for example with Google Ads, where the campaign is the campaign ID, not the campaign name.
      if (utmParameters.campaign === '1234567890') {
        return `Campaign 1`;
      } else if (utmParameters.campaign === '1234567891') {
        return `Campaign 2`;
      } else {
        return utmParameters.campaign;
      }
    }
  }
}),
```

Set `utm.attributionModel` to `new NoopAttribution()` to retain tracking parameters without attributing order value. The attributed percentage and value remain null after order placement, and the **UTM attribution** table displays `-` for the attributed value.

2. Generate and run a database migration for the plugin entities. Upgrading from a version before 1.7.0 requires an additive nullable `clid` column on `utm_order_parameter`; existing rows remain valid with a null client ID. Review the generated migration before running it.

The React order detail extension displays two tables. **UTM attribution** keeps the campaign display name and attributed value view. **UTM Parameters** shows the raw Connected, Source, Medium, Campaign, Term, Content, and Client ID values for every retained parameter set. Missing values display `-`. No Admin UI compilation step is needed, but this plugin doesn't include diagrams or charts. Use your own data visualization or BI tool for further analysis.

## Upgrading from UTM Tracker

Replace `@pinelab/vendure-plugin-utm-tracker` with `@pinelab/vendure-plugin-tracking` in your dependencies and imports. Rename `UTMTrackerPlugin` to `TrackingPlugin` and, if used, `UTMTrackerPluginInitOptions` to `TrackingPluginInitOptions`. Move the existing configuration options under `utm`. Attribution models and GraphQL operations remain unchanged. No database migration is needed for the rename; existing UTM records remain accessible. Rebuild the Dashboard with the renamed plugin.

## Enable UTM parameters in your marketing tools

Most platforms like Klaviyo or Google Ads allow you to automatically add UTM parameters to your campaigns. This is needed to extract the parameters on your storefront.

## Storefront usage

To add parameters to an order, you can use the `addUTMParametersToOrder` mutation:

```graphql
mutation addUTMParametersToOrder($inputs: [UTMParameterInput!]!) {
  addUTMParametersToOrder(inputs: $inputs)
}
```

Example variables:

```json
{
  "inputs": [
    {
      "connectedAt": "2025-01-01T00:00:00.000Z",
      "source": "test-source1",
      "medium": "test-medium1",
      "campaign": "test-campaign1",
      "term": "test-term1",
      "content": "test-content1",
      "clid": "client-id-1"
    },
    {
      "connectedAt": "2025-01-02T00:00:00.000Z",
      "clid": "client-id-only"
    }
  ]
}
```

`clid` is optional and can be supplied with UTM values or by itself. `connectedAt` remains required for every parameter set.

Keep in mind that UTM parameters can only be added to an active order! On most page visits, an active order is not present yet, so you should save the parameters in a cookie or local storage, along with the connectedAt date, and add them to the order when the order is created. You should not create a new order for each page visit, because this drastically increase the amount of orders in your database (Most visitors will never create an order, so this is a waste of resources).

You should do something like this in your storefront:

```js
import {storeUtmParameters,  clearUtmParameters} from './utm-util.js'; // See script below

async mounted() { // Or, `useEffect` in React
  const utmParameters = storeUtmParameters(window.location.search); // Store params in local storage on page load
  const activeOrder = await getActiveOrder(); // Or your equivalent of fetching the active order
  if (activeOrder && utmParameters) {
    await addUTMParametersToOrder(utmParameters); // The newly added mutation
    clearUtmParameters(); // Clear the parameters from local storage, so they are not added again later
  }
},
```

<details>
<summary>`utm-util.js` file</summary>

```js
/**
 * Local storage key for storing UTM parameters.
 */
const key = 'vendure_utm_parameters';

/**
 * Parses the given path name, and saves the UTM parameters to the local storage.
 * Does nothing if the path name doesn't contain any UTM parameters.
 *
 * Do not pass full url, but use window.location.search instead.
 */
export function storeUtmParameters(queryParams) {
  const urlParams = new URLSearchParams(queryParams);
  const storedParameters = localStorage.getItem(key);
  const utmParameters = storedParameters ? JSON.parse(storedParameters) : [];
  const hasTrackingParameters =
    Array.from(urlParams.keys()).some((key) => key.startsWith('utm_')) ||
    urlParams.has('clid');
  if (!hasTrackingParameters) {
    // Return existing parameters if no new ones are found. Or undefined if no parameters are stored.
    return utmParameters.length > 0 ? utmParameters : undefined;
  }
  utmParameters.push({
    connectedAt: new Date().toISOString(),
    source: urlParams.get('utm_source') || undefined,
    medium: urlParams.get('utm_medium') || undefined,
    campaign: urlParams.get('utm_campaign') || undefined,
    term: urlParams.get('utm_term') || undefined,
    content: urlParams.get('utm_content') || undefined,
    clid: urlParams.get('clid') || undefined,
  });
  localStorage.setItem(key, JSON.stringify(utmParameters));
  return utmParameters;
}

/**
 * Clears the UTM parameters from the local storage.
 */
export function clearUtmParameters() {
  localStorage.removeItem(key);
}
```

</details>

## Insights and visualizations

This plugin doesn't include any visualization by default, but you can easily write your own insights with SQL. For example, this query will give you the total attributed revenue per source:

```sql
SELECT utm.utmSource, utm.utmMedium, utm.utmCampaign, utm.utmTerm, utm.utmContent, SUM(utm.attributedRevenue) AS totalAttributedRevenue
FROM utm_order_parameter utm
JOIN `order` o ON utm.orderId = o.id
WHERE o.orderPlacedAt IS NOT NULL
  AND o.state != 'Cancelled'
GROUP BY utm.utmSource;
```

You can use different GROUP BY clauses to get the total attributed revenue per medium, campaign, term, content, etc.

# Storefront events

Enable `storefrontEvents` to collect batches of raw events from your storefront, with a Zod schema for each event you accept. This feature is independent of UTM tracking. It does not aggregate, anonymize, or expose events through the API.

## Set up collection and retention

Storefront events require Vendure 3.3+ and a running Vendure worker with `DefaultSchedulerPlugin` (or an equivalent scheduler strategy). Install `zod` v4 in your Vendure project to define the event schemas.

```ts
import { TrackingPlugin } from '@pinelab/vendure-plugin-tracking';
import { DefaultSchedulerPlugin } from '@vendure/core';
import { z } from 'zod';

const plugins = [
  DefaultSchedulerPlugin.init(), // Keep your existing scheduler if already configured.
  TrackingPlugin.init({
    storefrontEvents: {
      rawEventRetentionDays: 365, // Optional; positive whole days, defaults to 365.
      allowedEvents: {
        page_view: z.strictObject({
          slug: z.string().min(1).max(200),
          productId: z.string().min(1).optional(),
          collectionId: z.string().min(1).optional(),
        }),
        client_error: z.strictObject({
          code: z.enum(['CHECKOUT_REQUEST_FAILED']),
          operation: z.enum(['checkout']),
        }),
      },
    },
  }),
];
```

Generate a [Vendure migration](https://docs.vendure.io/current/framework/developer-guide/migrations/) with your full Vendure config, including the scheduler. Review and apply it before starting collection in production. UTM-only installs do not need the events table.

`purge-storefront-events` runs nightly at 02:00 in the scheduler's timezone and deletes events older than the retention window based on server-side `createdAt`, not browser-supplied `occurredAt`. Disabling the feature also stops cleanup; it does not delete existing rows.

## Send a batch from the storefront

Send `POST /storefront-events` with `Content-Type: application/json`. Each event uses a timezone-qualified `occurredAt` timestamp and a flat `data` object: values may be strings, numbers, booleans, or `null`. The collector stores the schema's parsed data. Limit batches to 25 events and 64 KiB of uncompressed JSON.

For `page_view`, send the `slug` and include the Vendure `productId` for product pages or `collectionId` for collection pages. Omit both IDs for other pages.

Use the same Vendure server as the Shop API. Include the same `vendure-token` channel header if using a non-default channel. Pass the storefront language as `?languageCode=nl` when it differs from the channel default. If the storefront uses Shop bearer auth, send the existing Shop `Authorization` header. For a cross-origin API, use its full URL, allow only your storefront origins in `apiOptions.cors`, and configure credentialed requests and cookies as needed.

```js
const pendingEvents = [];

function trackEvent(name, data) {
  if (pendingEvents.length < 25) {
    pendingEvents.push({ name, occurredAt: new Date().toISOString(), data });
  }
}

async function flushEvents() {
  if (pendingEvents.length === 0) return;

  try {
    const response = await fetch('/storefront-events', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: pendingEvents.splice(0, 25) }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

trackEvent('page_view', { slug: 'shirt', productId: '42' });
trackEvent('page_view', { slug: 'shirts', collectionId: '7' });
// Call on a timer or when a relevant storefront action completes.
void flushEvents();
```

- `204`: Stored the entire batch. `422`: Rejected the entire batch; the JSON response includes a zero-based `index` if an event failed validation (e.g. `{ "statusCode": 422, "message": "Invalid storefront event data", "index": 1 }`).
- `400`: Malformed JSON. `413`: Body too large. `415`: Unsupported content type or encoding. `429`: More than 60 requests per minute per client IP. The limit is in-memory per server instance, so use an edge limit for a shared quota. Configure Vendure's `apiOptions.trustProxy` for your trusted reverse proxy where supported (3.4+).

Guests can submit events without creating a session or cart. Each event stores the resolved channel ID and `languageCode` from Vendure's request context, any existing session, active user, and active order IDs, and the request's `User-Agent` (up to 512 characters; `null` if absent). These are snapshots at receipt, not at `occurredAt`. Treat the data as potentially identifying, collect it only with an appropriate privacy basis, and restrict access. Client-reported events are not proof that a purchase or other action occurred.

## Report customer-facing errors safely

Report failures you can act on, such as a checkout request that failed unexpectedly. Use a stable error code and a fixed operation name. Show the customer a useful error independently of whether telemetry succeeds.

```js
async function onCheckout() {
  try {
    await submitCheckout();
  } catch {
    showCheckoutError();
    trackEvent('client_error', {
      code: 'CHECKOUT_REQUEST_FAILED',
      operation: 'checkout',
    });
    void flushEvents();
  }
}
```

Don't send raw exception messages, stack traces, full URLs, form values, payment details, or customer data. Deduplicate or sample repeated failures instead of logging on every retry. Keep telemetry best-effort: don't block checkout, retry indiscriminately, or report a failed telemetry request to the same collector.

# Scheduled analytics jobs

Add `analyticsJobs` to `TrackingPlugin.init()` to refresh consumer-owned tables from orders, products, storefront events, or other sources in the same database. Jobs do not require storefront event collection, and the target tables do not need TypeORM entities. Leaving jobs out registers neither analytics tasks nor the checkpoint entity.

- Use Vendure 3.3+ and run a worker with `DefaultSchedulerPlugin` (or an equivalent scheduler strategy). Generate, review, and apply your normal [Vendure migration](https://docs.vendure.io/current/framework/developer-guide/migrations/) with the jobs and scheduler configured before starting the worker.
- A standalone job has its own `schedule`. To run dependent jobs in order on one schedule, configure a group as `{ id, schedule, jobs: [firstStep, secondStep] }`. Each step has its own `id`, `createOrUpdateSqlTable`, and `transformSql`, but no `schedule`. Each standalone job or group registers one Vendure task named `tracking-analytics-<id>`. Set `timeout: 7_200_000` on a group to give that task two hours instead of Vendure’s default 60 seconds. Other tasks keep their own timeouts.
- Give standalone jobs, groups, and steps stable IDs: 1–236 lowercase ASCII letters, digits, hyphens, or underscores, starting with a letter or digit. Task IDs must be unique, and standalone jobs and grouped steps must have unique checkpoint IDs. A new checkpoint ID starts without a checkpoint; it does not clear the target table.
- **Read Vendure and plugin source tables, but never write to or alter them.** Write only to consumer-owned `analytics_` tables, or to a dedicated `analytics` schema where supported. Names are a convention, not a permission boundary: job SQL is trusted deployment configuration and runs with Vendure's database privileges. Use your configured database's SQL dialect and a SQL driver and tables that support transactional writes.

`createOrUpdateSqlTable` runs **before every refresh**, outside the refresh transaction. Pass an idempotent SQL string or an array of strings for multiple setup queries. The plugin sends each string in order as written; it does not split scripts. A setup error skips the transform. Applied schema changes may remain even if the transform fails, and schema changes do not backfill old rows automatically.

`transformSql` and the checkpoint write commit in the same transaction. Use transactional data writes, not DDL or transaction-control statements, in the transform. The plugin binds `:lastSuccessfulRunStartedAt` (`NULL` on the first run) and `:runStartedAt` as UTC timestamp values (`YYYY-MM-DD HH:mm:ss.sss`); cast them as needed for your dialect. Use these names only as placeholders, not in quoted SQL text or comments. These are actual run starts, not scheduled times or finish times. A failed refresh rolls back its writes without advancing the checkpoint. A successful refresh advances it even if no rows were written.

Group steps share a single `:runStartedAt` captured before any setup, but each reads and advances its own checkpoint. If a step fails, the remaining steps are skipped and earlier commits are kept. On the next run, each step uses its own last successful checkpoint.

## PostgreSQL example: pseudonymized storefront events

This example assumes the default `storefront_event` table name and that server-side `"createdAt"` values are stored in UTC. Use UTC for your Vendure process and database sessions, or adapt the query to your stored timestamps. Enable storefront event collection as shown above to populate the source. Provision PostgreSQL's `pgcrypto` extension and a non-empty, high-entropy secret in the `tracking.analytics_hmac_key` session setting for Vendure's database role, including worker connections. Supply it through your deployment's secret provisioning, not in this SQL or in source control. Keep the key stable to preserve joins and retry-safe event keys.

```ts
import { DefaultSchedulerPlugin } from '@vendure/core';
import { TrackingPlugin } from '@pinelab/vendure-plugin-tracking';

const plugins = [
  DefaultSchedulerPlugin.init(), // Keep your existing scheduler if already configured.
  TrackingPlugin.init({
    // Keep your storefrontEvents configuration here if collecting the source events.
    analyticsJobs: [{
      id: 'storefront-event-facts',
      schedule: '*/15 * * * *',
      createOrUpdateSqlTable: `
        CREATE TABLE IF NOT EXISTS analytics_storefront_events (
          event_key text PRIMARY KEY,
          event_name text NOT NULL,
          created_at timestamp NOT NULL,
          page_slug text,
          product_id text,
          collection_id text,
          error_code text,
          error_operation text,
          session_key text,
          user_key text
        )
      `,
      transformSql: `
        WITH bounds AS (
          SELECT CAST(:lastSuccessfulRunStartedAt AS timestamp) AS previous_start,
                 CAST(:runStartedAt AS timestamp) AS run_start,
                 NULLIF(current_setting('tracking.analytics_hmac_key'), '') AS hmac_key
        ), source_events AS (
          SELECT e.*, e.data::jsonb AS payload, bounds.hmac_key
          FROM storefront_event AS e CROSS JOIN bounds
          WHERE (bounds.previous_start IS NULL
                 OR e."createdAt" >= bounds.previous_start - interval '5 minutes')
            AND e."createdAt" < bounds.run_start
        )
        INSERT INTO analytics_storefront_events (
          event_key, event_name, created_at, page_slug, product_id,
          collection_id, error_code, error_operation, session_key, user_key
        )
        SELECT encode(hmac(jsonb_build_array('event', id)::text, hmac_key, 'sha256'), 'hex'),
               name, "createdAt",
               CASE WHEN name = 'page_view' THEN payload ->> 'slug' END,
               CASE WHEN name = 'page_view' THEN payload ->> 'productId' END,
               CASE WHEN name = 'page_view' THEN payload ->> 'collectionId' END,
               CASE WHEN name = 'client_error' THEN payload ->> 'code' END,
               CASE WHEN name = 'client_error' THEN payload ->> 'operation' END,
               CASE WHEN "sessionId" IS NOT NULL THEN encode(hmac(
                 jsonb_build_array('session', "channelId", "sessionId")::text, hmac_key, 'sha256'
               ), 'hex') END,
               CASE WHEN "activeUserId" IS NOT NULL THEN encode(hmac(
                 jsonb_build_array('user', "channelId", "activeUserId")::text, hmac_key, 'sha256'
               ), 'hex') END
        FROM source_events
        ON CONFLICT (event_key) DO NOTHING
      `,
    }],
  }),
];
```

This produces at most one row per source event. The example product view becomes `page_slug = 'shirt'` and `product_id = '42'`; the collection view becomes `page_slug = 'shirts'` and `collection_id = '7'`. The checkout error becomes `error_code = 'CHECKOUT_REQUEST_FAILED'` and `error_operation = 'checkout'`.

The keyed HMACs produce **pseudonymized**, not anonymous, data. `session_key` links events within a session in one channel, and `user_key` links signed-in sessions for the same Vendure user within a channel. Missing session and user IDs stay `NULL`. The target does not copy raw user agents, session or user IDs, order IDs, or the full payload. Still restrict access to the output and the key.

The first run reads all retained events with a server-side `createdAt` before its start. Later runs read `[lastSuccessfulRunStartedAt − 5 minutes, runStartedAt)`. The overlap catches late commits within that window, and `ON CONFLICT` on the stable `event_key` prevents duplicates. Increase the lookback if writes routinely arrive later; this rechecks more rows on each run. Late rows outside the lookback need a separate backfill, and rows already purged cannot be recovered from the source table.

To add a column later, run a guarded `ALTER` as part of setup (for example, wrap the original `CREATE` and this `ALTER` in one PostgreSQL `DO` block to also support fresh installs):

```sql
ALTER TABLE analytics_storefront_events ADD COLUMN IF NOT EXISTS language_code text;
```

Update the transform to populate the new column for future rows. Backfill existing rows separately if needed.
