import type { StorefrontEventsOptions } from './storefront-events/types';
import { UTMTrackerOptions } from './utm/types';

export type { StorefrontEventsOptions } from './storefront-events/types';

/**
 * @description
 * The plugin can be configured using the following options:
 */
export interface TrackingPluginInitOptions {
  utm?: Partial<UTMTrackerOptions>;
  storefrontEvents?: StorefrontEventsOptions;
}
