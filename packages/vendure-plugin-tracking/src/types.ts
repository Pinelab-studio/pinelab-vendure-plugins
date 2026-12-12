import { UTMTrackerOptions } from './utm/types';

/**
 * @description
 * The plugin can be configured using the following options:
 */
export interface TrackingPluginInitOptions {
  utm?: Partial<UTMTrackerOptions>;
}
