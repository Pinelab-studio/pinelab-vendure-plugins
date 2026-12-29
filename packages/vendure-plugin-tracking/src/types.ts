import type { StorefrontEventsOptions } from './storefront-events/types';
import type { UTMTrackerOptions } from './utm/types';

export type { StorefrontEventsOptions } from './storefront-events/types';

/** Configuration for the Tracking plugin. */
export interface TrackingPluginInitOptions {
  /** Configure order attribution and retention of UTM parameters. Omit to use the UTM defaults. */
  utm?: Partial<UTMTrackerOptions>;
  /** Opt in to collecting and purging raw storefront events. */
  storefrontEvents?: StorefrontEventsOptions;
  /**
   * Opt in to scheduled SQL refreshes, independently of storefront event collection.
   * Requires Vendure 3.3+ and a running worker with `DefaultSchedulerPlugin` or an equivalent scheduler.
   * Generate, review, and apply your normal Vendure migration for the checkpoint entity before starting the worker.
   */
  analyticsJobs?: readonly (AnalyticsJob | AnalyticsJobGroup)[];
}

/**
 * A scheduled SQL refresh of consumer-owned analytics tables. SQL is trusted deployment configuration
 * and runs with Vendure's configured TypeORM connection and privileges. Read Vendure and plugin source
 * tables, but never write to or alter them. Write only to your own `analytics_` tables or a dedicated
 * `analytics` schema; those names do not restrict permissions. Use your database's SQL dialect and
 * a SQL driver and tables that support transactional writes.
 */
export interface AnalyticsJobStep {
  /**
   * Unique, stable checkpoint ID across all standalone jobs and grouped steps. Use 1–236 lowercase
   * ASCII letters, digits, hyphens, or underscores, starting with a letter or digit. Changing it
   * starts a fresh checkpoint without clearing the target table.
   */
  id: string;
  /**
   * Idempotent setup SQL, such as a guarded CREATE or ALTER, executed before every refresh and outside
   * its transaction. Each array entry is sent separately and in order; SQL strings are not split.
   * If setup fails, the transform is skipped. Applied schema changes can remain after a refresh fails
   * and do not backfill old rows automatically.
   */
  createOrUpdateSqlTable: string | readonly string[];
  /**
   * Transactional SQL that defines which rows to refresh. Do not use DDL or transaction-control
   * statements here. `:lastSuccessfulRunStartedAt` (NULL on the first run) and `:runStartedAt` are
   * bound parameters representing actual UTC run starts (`YYYY-MM-DD HH:mm:ss.sss`); cast them as
   * needed for your dialect. Use these names only as placeholders, not in quoted SQL text or comments.
   * The transform and checkpoint commit together. Failures leave the
   * checkpoint unchanged; a successful transform that writes no rows still advances it.
   *
   * For storefront events, use a retry-safe key and a half-open window over server-side UTC `createdAt`,
   * not browser-supplied `occurredAt`. To link events without copying raw identifiers, use keyed HMACs
   * with an externally provisioned secret and keep missing IDs `NULL`. Treat the result as pseudonymized.
   * This is not change-data capture: late writes may need an overlapping window, and purged source
   * events cannot be recovered.
   */
  transformSql: string;
}

export interface AnalyticsJob extends AnalyticsJobStep {
  /** Cron expression used by Vendure's scheduler. */
  schedule: string;
}

export interface AnalyticsJobGroup {
  id: string;
  schedule: string;
  timeout?: number | string;
  jobs: readonly AnalyticsJobStep[];
}
