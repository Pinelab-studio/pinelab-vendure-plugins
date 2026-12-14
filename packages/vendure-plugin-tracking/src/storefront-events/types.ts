import type { ZodType } from 'zod';

/** Configuration for raw storefront event collection and retention. */
export interface StorefrontEventsOptions {
  /** Event names and the Zod schemas used to validate and parse their flat data objects. */
  allowedEvents: Readonly<Record<string, ZodType>>;
  /** Positive whole days to retain events by server-side receipt time. Defaults to 365. */
  rawEventRetentionDays?: number;
}

export type StorefrontEventData = Record<
  string,
  string | number | boolean | null
>;
