import { ID, Order, RequestContext } from '@vendure/core';
import { UtmOrderParameter } from './entities/utm-order-parameter.entity';

/** Configuration for collecting UTM parameters and attributing order value. */
export interface UTMTrackerOptions {
  /** Strategy used to attribute order value. Defaults to first-click attribution. */
  attributionModel: AttributionModel;
  /**
   * Determine the maximum number of UTM parameters that can be added to an order.
   * Default is 5. If a customer adds more than this number, the oldest UTM parameters will be removed.
   */
  maxParametersPerOrder: number;
  /**
   * Any parameters older than this number of days will not be considered for attribution.
   * Default is 30 days.
   */
  maxAttributionAgeInDays: number;
  /**
   * Optional function to set a custom display name for a campaign.
   * By default utmCampaign is used, but with Google Ads for example, the campaign is the campaign ID, not the campaign name.
   */
  getCampaignDisplayName?: (
    ctx: RequestContext,
    utmParameters: UTMParameterInput,
  ) => string | undefined;
}

/** Strategy that assigns order value to tracked UTM touchpoints. */
export interface AttributionModel {
  /** Human-readable name recorded alongside the attribution. */
  name: string;
  /**
   * Skip attribution persistence entirely. This is intended for strategies
   * that collect tracking parameters without attributing order value.
   */
  skipAttribution?: boolean;
  /**
   * Determine the attribution percentage for each UTM parameter of the given order.
   * The parameters are already sorted by connectedAt timestamp, descending (newest first)
   */
  calculateAttribution(
    utmParameters: UtmOrderParameter[],
    order: Order,
  ): AttributionResult[];
}

/** Share of order value attributed to one UTM touchpoint. */
export interface AttributionResult {
  /** ID of the UTM parameter record receiving attribution. */
  utmParameterId: ID;
  /** Fraction of order value, from 0 to 1. */
  attributionPercentage: number;
}

/** Tracking values captured for one touchpoint. Supply at least one tracking value. */
export interface UTMParameterInput {
  /** When the storefront captured the tracking values. */
  connectedAt: Date;
  /** Advertising client ID, which can be supplied without UTM parameters. */
  clid?: string;
  /** Traffic source (`utm_source`). */
  source?: string;
  /** Marketing medium (`utm_medium`). */
  medium?: string;
  /** Campaign name or ID (`utm_campaign`). */
  campaign?: string;
  /** Search term or keyword (`utm_term`). */
  term?: string;
  /** Creative or link variant (`utm_content`). */
  content?: string;
}
