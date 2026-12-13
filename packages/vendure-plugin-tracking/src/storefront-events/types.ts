import type { ZodType } from 'zod';

export interface StorefrontEventsOptions {
  allowedEvents: Readonly<Record<string, ZodType>>;
  rawEventRetentionDays?: number;
}

export type StorefrontEventData = Record<
  string,
  string | number | boolean | null
>;
