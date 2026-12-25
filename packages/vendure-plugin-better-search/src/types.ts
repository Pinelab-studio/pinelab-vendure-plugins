import {
  ID,
  Injector,
  ProductVariant,
  RequestContext,
  ScheduledTaskConfig,
  SerializedRequestContext,
} from '@vendure/core';

/** A JSON-serializable document, one per variant, shared by all engines. */
export interface SearchDocument extends Record<string, unknown> {
  id: string;
  productId: string;
  productName: string;
  productAssetId: string;
  productAssetPreview: string;
  slug: string;
  description: string;
  price: number;
  priceWithTax: number;
  sku: string;
  facetIds: string[];
  facetValueIds: string[];
  collectionIds: string[];
  collectionNames: string[];
}

/** Documents and the field schema used when building a full index. */
export interface SearchDocumentMapping {
  documents: SearchDocument[];
  indexedFields: string[];
}

/** Maps a full or affected variant batch; omit variants to exclude them from the index. */
export type SearchDocumentMapper = (
  ctx: RequestContext,
  variants: ProductVariant[],
  defaultDocumentMapping: SearchDocumentMapping,
  injector: Injector,
) => SearchDocumentMapping | Promise<SearchDocumentMapping>;

/** Static GraphQL output types and synchronous values derived from indexed documents. */
export type AdditionalGraphqlFields<T extends SearchDocument = SearchDocument> =
  Record<
    string,
    {
      graphqlType: string;
      value: (ctx: RequestContext, document: T) => unknown;
    }
  >;

/** Serializable payload processed by the better-search-index worker queue. */
export type IndexJobData =
  | { type: 'full'; ctx: SerializedRequestContext }
  | {
      type: 'partial';
      ctx: SerializedRequestContext;
      updateProductIds: string[];
      updateVariantIds: string[];
      removeProductIds: string[];
      removeVariantIds: string[];
    };

/**
 * Internal document type returned by search engines.
 * Contains all fields needed to construct a Vendure SearchResult.
 */
export interface BetterSearchDocument {
  /** Original indexed document, including consumer-defined fields. */
  document: SearchDocument;
  /** Variant ID (equals the document id in the search index) */
  productVariantId: string;
  productId: string;
  /** Featured product asset id, when available. */
  productAssetId?: string | null;
  /** Featured product asset preview URL, when available. */
  productAssetPreview?: string | null;
  productName: string;
  /** Fallback to productName when variant name is not separately loaded */
  productVariantName: string;
  slug: string;
  description: string;
  sku: string;
  /** Lowest price across variants (in channel's minor currency unit) */
  lowestPrice: number;
  lowestPriceWithTax: number;
  /** Highest price across variants (in channel's minor currency unit) */
  highestPrice: number;
  highestPriceWithTax: number;
  /** Parent facet IDs (deduped) */
  facetIds: string[];
  facetValueIds: string[];
  collectionIds: string[];
  collectionNames: string[];
  score: number;
}

/**
 * @description
 * The plugin can be configured using the following options:
 */
export interface BetterSearchOptions {
  /**
   * Maximum search logs retained per channel across languages, default 10_000.
   * Accepts finite positive integers; false or 0 disables storing and clears
   * existing logs during nightly cleanup. The cap can be exceeded between runs.
   */
  maxLogsPerChannel?: number | false;

  /**
   * Seconds to cache each channel-scoped search aggregate list response, default 60.
   * Accepts finite non-negative integers; 0 disables cache reads and writes.
   * Searches and cleanup do not invalidate cached results before expiry.
   */
  searchLogAggregationCacheTtlSeconds?: number;

  /**
   * The debounce time for index rebuilds.
   *
   * E.g. 5000 means that if a product is updated,
   * the plugin will wait for 5 seconds for more events to come in, and then rebuild the index.
   */
  debounceIndexRebuildMs?: number;

  /**
   * Allows enabling/disabling the search plugin per channel.
   * When this function returns `false` for a given channel, search queries
   * will return empty results, and index building will be skipped for that channel.
   *
   * Default is enabled for all channels
   */
  isEnabled?: (ctx: RequestContext) => boolean | Promise<boolean>;

  /**
   * Cron schedule for the nightly full reindex task.
   * Defaults to every day at 4:00 AM.
   */
  reindexSchedule?: ScheduledTaskConfig['schedule'];

  /** Search engine implementation used to build indexes and execute searches. */
  searchEngine?: SearchEngine;

  /** Maps full/partial batches. Partial updates ignore returned indexedFields. */
  indexAdditionalFields?: SearchDocumentMapper;

  /** Explicitly exposes indexed data on the Shop API SearchResult type. */
  exposeAdditionalGraphqlFields?: AdditionalGraphqlFields;
}

/**
 * A lightweight search suggestion returned by the search-as-you-type endpoint.
 */
export interface SearchSuggestion {
  /** The suggested search term. */
  suggestion: string;
}

/**
 * A strategy to create a search index and search for results.
 */
export interface SearchEngine<TIndex = unknown> {
  /**
   * Function that creates the index based on given documents.
   */
  createIndex(
    ctx: RequestContext,
    documents: SearchDocument[],
    indexedFields: string[],
  ): Promise<TIndex>;

  /**
   * Adds or replaces the supplied variant documents and returns the updated index.
   */
  updateDocuments(
    ctx: RequestContext,
    searchIndex: TIndex,
    documents: SearchDocument[],
  ): Promise<TIndex>;

  /**
   * Removes documents matching variant IDs or their stored product IDs.
   */
  removeDocuments(
    ctx: RequestContext,
    searchIndex: TIndex,
    variantIds: ID[],
    productIds: ID[],
  ): Promise<TIndex>;

  search(
    ctx: RequestContext,
    searchIndex: TIndex,
    term: string,
  ): Promise<BetterSearchDocument[]>;

  /**
   * Returns a list of lightweight search suggestions for the given term.
   * The implementation is engine-specific and should not include the term
   * itself in the result.
   */
  searchSuggestions(
    ctx: RequestContext,
    searchIndex: TIndex,
    term: string,
  ): Promise<SearchSuggestion[]> | SearchSuggestion[];

  /**
   * Extracts stored documents from the index for inspection purposes.
   * Returns each document as a plain JSON-serializable object.
   */
  getDocuments(
    searchIndex: TIndex,
    skip: number,
    take: number,
  ): Promise<Record<string, unknown>[]>;

  /**
   * Serializes the in-memory index to a string for database storage.
   */
  serializeIndex(searchIndex: TIndex): string;

  /**
   * Deserializes a string from the database back into an in-memory index.
   */
  deserializeIndex(serialized: string): TIndex;
}
