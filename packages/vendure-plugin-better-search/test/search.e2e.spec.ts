import { AssetServerPlugin } from '@vendure/asset-server-plugin';
import {
  CurrencyCode,
  LanguageCode,
} from '@vendure/common/lib/generated-types';
import {
  DefaultLogger,
  EventBus,
  LogLevel,
  mergeConfig,
  RequestContextService,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SimpleGraphQLClient,
  SqljsInitializer,
  TestServer,
  testConfig,
} from '@vendure/testing';
import gql from 'graphql-tag';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initialData } from '../../test/src/initial-data';
import { waitFor } from '../../test/src/test-helpers';
import { BetterSearchLog, BetterSearchPlugin } from '../src';
import { BetterSearchIndexEvent } from '../src/events/better-search-index.event';
import { IndexService } from '../src/services/index.service';
import { SearchLogService } from '../src/services/search-log.service';
import { SearchLogAggregationService } from '../src/services/search-log-aggregation.service';
import {
  ASSIGN_PRODUCTS_TO_CHANNEL,
  CREATE_CHANNEL,
  GET_PRODUCTS,
  INSPECT_INDEX,
  INSPECT_SEARCH_INDEX,
  REINDEX,
  SEARCH_QUERY,
  SEARCH_SUGGESTIONS_QUERY,
  UPDATE_PRODUCT,
  WARMUP_QUERY,
} from './helpers';

/** Subset of Vendure's SearchResult we care about in these tests. */
interface SearchResultItem {
  productId: string;
  slug: string;
  productName: string;
  productAsset: { id: string; preview: string } | null;
  price: { min: number; max: number };
  priceWithTax: { min: number; max: number };
  score: number;
}

let server: TestServer;
let adminClient: SimpleGraphQLClient;
let shopClient: SimpleGraphQLClient;

beforeAll(async () => {
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  const config = mergeConfig(testConfig, {
    logger: new DefaultLogger({ level: LogLevel.Debug }),
    apiOptions: { port: 3051 },
    importExportOptions: {
      importAssetsDir: path.join(__dirname),
    },
    plugins: [
      BetterSearchPlugin.init({
        indexAdditionalFields: (ctx, _variants, mapped) => {
          return {
            indexedFields: [...mapped.indexedFields, 'myCustomIndexablefield'],
            documents: mapped.documents
              .filter(
                (d) =>
                  ctx.channel.token === 'relevance' ||
                  !d.sku.startsWith('RIVAL'),
              )
              .map((document) => ({
                ...document,
                myCustomIndexablefield: 'someStringThatIsUnique', // this will be searchable
                assetThumbnail: 'storedonlythumbnailtoken', // this is only stored
                privateSearchValue: 'not-exposed',
              })),
          };
        },
        exposeAdditionalGraphqlFields: {
          assetThumbnail: {
            graphqlType: 'String',
            value: (_ctx, document) => document.assetThumbnail,
          },
          customReference: {
            graphqlType: 'String!',
            value: (_ctx, document) => document.myCustomIndexablefield,
          },
        },
      }),
      AssetServerPlugin.init({
        route: 'assets',
        assetUploadDir: path.join(__dirname, '__data__/assets'),
        assetUrlPrefix: 'http://localhost:3051/assets/',
      }),
    ],
  });

  // Listen for index build completion on the default channel before starting
  let defaultChannelIndexBuilt = false;
  ({ server, adminClient, shopClient } = createTestEnvironment(config));
  await server.init({
    initialData,
    productsCsvPath: './test/search-products.csv',
  });

  // Setup event listener for the default channel's index build
  const subscription = server.app
    .get(EventBus)
    .ofType(BetterSearchIndexEvent)
    .subscribe((e) => {
      if (
        e.ctx.channel.token === 'e2e-default-channel' &&
        e.numberOfProductsIndexed > 0 &&
        e.type === 'full'
      ) {
        defaultChannelIndexBuilt = true;
      }
    });

  // buildMissingIndexes runs before products are imported, so explicitly run
  // one full rebuild after import before testing partial updates.
  await adminClient.asSuperAdmin();
  const requestContextService = server.app.get(RequestContextService);
  const indexService = server.app.get(IndexService);
  const defaultCtx = await requestContextService.create({
    apiType: 'admin',
    channelOrToken: 'e2e-default-channel',
  });
  await indexService.triggerReindex(defaultCtx);

  // Wait for the index to be rebuilt with the imported products
  await waitFor(() => defaultChannelIndexBuilt, 300);
  subscription.unsubscribe();

  // Pre-warm the GraphQL/Nest pipeline with a dummy search so the first real
  // test doesn't pay schema-build / first-request latency.
  await shopClient.query(WARMUP_QUERY, { term: 'warmup' }).catch(() => {});
}, 60000);

describe('Additional GraphQL fields', () => {
  it('preserves additional fields in filter-only searches', async () => {
    const fixtures = await shopClient.query<{
      collections: { items: Array<{ id: string; name: string }> };
    }>(FILTER_FIXTURES);
    const electronics = fixtures.collections.items.find(
      (collection) => collection.name === 'Electronics',
    )!;
    const result = await shopClient.query<{
      search: { items: Array<{ customReference: string; slug: string }> };
    }>(ADDITIONAL_FIELDS_QUERY, {
      input: { collectionId: electronics.id, groupByProduct: true },
    });
    expect(result.search.items.map((item) => item.slug).sort()).toEqual([
      'peripherals-history-wireless-mouse',
      'quasar',
      'quasar-telescope',
      'telescope',
      'wireless-mouse',
      'wireless-mouse-usb',
    ]);
    expect(result.search.items.map((item) => item.customReference)).toEqual(
      Array(6).fill('someStringThatIsUnique'),
    );
  });

  it('indexes additional fields using the default mapping and exposes their values', async () => {
    const result = await shopClient.query<{
      search: { items: Array<{ customReference: string; slug: string }> };
    }>(ADDITIONAL_FIELDS_QUERY, {
      input: { term: 'someStringThatIsUnique', take: 1 },
    });
    expect(result.search.items).toHaveLength(1);
    expect(result.search.items[0]).toMatchObject({
      customReference: 'someStringThatIsUnique',
      slug: expect.any(String),
    });
  });

  it('exposes stored-only fields without making them searchable or exposing private fields', async () => {
    const result = await shopClient.query<{
      search: { items: Array<{ assetThumbnail: string }> };
      __type: { fields: Array<{ name: string }> };
    }>(STORED_ONLY_FIELDS_QUERY, { input: { term: 'apple', take: 1 } });
    expect(result.search.items).toEqual([
      { assetThumbnail: 'storedonlythumbnailtoken' },
    ]);
    expect(result.__type.fields.map((field) => field.name)).not.toContain(
      'privateSearchValue',
    );
    const unsearchable = await shopClient.query(STORED_ONLY_FIELDS_QUERY, {
      input: { term: 'storedonlythumbnailtoken' },
    });
    expect(unsearchable.search.items).toEqual([]);
  });
});

describe('Relevance > Existing relevance guarantees', () => {
  it('searches a custom static field configured through the plugin mapper', async () => {
    const { items } = await search('someStringThatIsUnique');
    expect(items.length).toBeGreaterThan(0);
  });

  /**
   * Exact matches should rank higher than keyword repetition.
   */
  it('favors exact matches over keyword repetition (query: "apple")', async () => {
    const { items } = await search('apple');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['apple', 'apple-repeated', 'apple-banana-orange']);
  });

  it('favors exact matches over keyword repetition with typo (query: "appel")', async () => {
    const { items } = await search('appel');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['apple', 'apple-repeated', 'apple-banana-orange']);
  });

  /**
   * When searching for "wireless mouse", a product whose entire name is "Wireless Mouse"
   * should rank highest because it's a perfect, concise match. A slightly longer product
   * like "Wireless Mouse with USB Receiver" should come next. A very long product description
   * that buries "wireless mouse" deep inside a wall of text should rank lowest.
   *
   * Without length normalization, long documents tend to float up simply because
   * they contain more words — even when the match is incidental.
   */
  it('prefers concise, focused matches over long documents that mention the term in passing (query: "wireless mouse")', async () => {
    const { items } = await search('wireless mouse');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual([
      'wireless-mouse',
      'wireless-mouse-usb',
      'peripherals-history-wireless-mouse',
    ]);
  });

  it('prefers concise matches with typo (query: "wireles mouse")', async () => {
    const { items } = await search('wireles mouse');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual([
      'wireless-mouse',
      'wireless-mouse-usb',
      'peripherals-history-wireless-mouse',
    ]);
  });

  /**
   * For the query "red leather shoes", a product that contains all three words
   * ("Red Leather Shoes") should rank first. A product with two of the three words
   * in the correct order ("Leather Shoes") should come next.
   */
  it('rewards matching all query terms over repeating a single term (query: "red leather shoes")', async () => {
    const { items } = await search('red leather shoes');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual([
      'red-leather-shoes',
      'leather-shoes',
      'red-plastic-shoes',
    ]);
  });

  it('rewards matching all query terms with typo (query: "redd lether shoes")', async () => {
    const { items } = await search('redd lether shoes');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual([
      'red-leather-shoes',
      'leather-shoes',
      'red-plastic-shoes',
    ]);
  });

  /**
   * "Quasar" is a rare term that barely appears in the catalog, while "telescope" is more common.
   * When searching for "quasar telescope", the product that contains both words should rank first.
   * The product that only contains the rare word "quasar" should rank above the one that
   * just repeats the common word "telescope" three times.
   *
   * This validates that the search correctly weights rare/unique terms higher (IDF),
   * so niche products are findable and common-word spam doesn't dominate.
   */
  it('weights rare terms higher than common terms (query: "quasar telescope")', async () => {
    const { items } = await search('quasar telescope');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['quasar-telescope', 'quasar', 'telescope']);
  });

  it('weights rare terms higher with typo (query: "quasar teleskop")', async () => {
    const { items } = await search('quasar teleskop');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['quasar-telescope', 'quasar', 'telescope']);
  });

  /**
   * A realistic e-commerce query: "nike running shoes". The product named
   * "Nike Running Shoes for Men" matches all three terms naturally and should rank first.
   * "Shoes for Running" only matches two of the three terms and misses the brand entirely,
   * so it should rank last.
   */
  it('ranks a natural product title above keyword-stuffed titles (query: "nike running shoes")', async () => {
    const { items } = await search('nike running shoes');
    const slugs = items.map((i) => i.slug).slice(0, 2);
    expect(slugs).toEqual(['nike-running-shoes-men', 'shoes-for-running']);
  });

  it('ranks natural title above keyword-stuffed with typo (query: "nike runing shoes")', async () => {
    const { items } = await search('nike runing shoes');
    const slugs = items.map((i) => i.slug).slice(0, 2);
    expect(slugs).toEqual(['nike-running-shoes-men', 'shoes-for-running']);
  });

  /**
   * Search should be case insensitive: "APPLE" and "apple" should return the same
   * relevant results so users are not penalized for caps or caps lock.
   */
  it('is case insensitive (query: "APPLE")', async () => {
    const { items } = await search('APPLE');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['apple', 'apple-repeated', 'apple-banana-orange']);
  });

  /**
   * Search should ignore special characters and symbols.
   */
  it('supports special characters and symbols (query: "Äpple")', async () => {
    const { items } = await search('Äpple');
    const slugs = items.map((i) => i.slug).slice(0, 3);
    expect(slugs).toEqual(['apple', 'apple-repeated', 'apple-banana-orange']);
  });

  /**
   * Plural and singular forms should match: searching "apples" or "shoe" should
   * find documents that contain "apple" or "shoes", so users find products
   * without having to guess the exact form.
   */
  it('matches plural/singular forms (query: "apples")', async () => {
    const { items } = await search('apples');
    const slugs = items.map((i) => i.slug);
    expect(slugs).toEqual(['apple', 'apple-repeated', 'apple-banana-orange']);
  });

  /**
   * Partial word matches improve findability: "wire" should match "Wireless",
   * "run" should match "Running", so users get results without typing full words.
   */
  it('finds results with partial word match (query: "wire")', async () => {
    const { items } = await search('wire');
    const slugs = items.map((i) => i.slug);
    expect(slugs).toContain('wireless-mouse');
    expect(
      slugs.indexOf('wireless-mouse'),
      'concise match should rank first',
    ).toBe(0);
  });
});

describe('Relevance', () => {
  const en = LanguageCode.en;
  const nl = LanguageCode.nl;
  const nike = 'Nike Running Shoes for Men';
  const nikeNl = 'Nike hardloopschoenen voor heren';

  beforeAll(async () => {
    const { createChannel } = await adminClient.query(CREATE_CHANNEL, {
      input: {
        code: 'relevance',
        token: 'relevance',
        defaultLanguageCode: en,
        availableLanguageCodes: [en, nl],
        defaultCurrencyCode: CurrencyCode.USD,
        availableCurrencyCodes: [CurrencyCode.USD],
        defaultShippingZoneId: 1,
        defaultTaxZoneId: 1,
        pricesIncludeTax: true,
      },
    });
    const { products } = await adminClient.query(GET_PRODUCTS);
    await adminClient.query(ASSIGN_PRODUCTS_TO_CHANNEL, {
      input: {
        channelId: createChannel.id,
        productIds: products.items.map((p: { id: string }) => p.id),
      },
    });
    const ctx = await server.app
      .get(RequestContextService)
      .create({ apiType: 'admin', channelOrToken: 'relevance' });
    await server.app.get(IndexService).buildIndex(ctx);
    shopClient.setChannelToken('relevance');
  }, 30000);

  afterAll(() => shopClient.setChannelToken('e2e-default-channel'));

  describe('Common spelling mistakes', () => {
    it.each([
      [en, 'appple', 'Apple'],
      [en, 'applr', 'Apple'],
      [en, 'wireles mouse', 'Wireless Mouse'],
      [en, 'wirrless mouse', 'Wireless Mouse'],
      [en, 'redd lether shoes', 'Red Leather Shoes'],
      [en, 'nike runing shoes', nike],
      [en, 'nikr', nike],
      [en, 'quasar teleskop', 'Quasar Telescope'],
      [nl, 'draadloose muis', 'Draadloze muis'],
      [nl, 'draadloze muiz', 'Draadloze muis'],
      [nl, 'muiz', 'Draadloze muis'],
      [nl, 'draadloz muis', 'Draadloze muis'],
      [nl, 'rode leeren schoenen', 'Rode leren schoenen'],
      [nl, 'nike hardloopschoen', nikeNl],
      [nl, 'telescoop', 'Telescoop'],
      [nl, 'teleskoop', 'Telescoop'],
    ] as const)('%s: %s ranks %s first', expectFirst);
  });

  describe('Adjacent character transpositions', () => {
    it.each([
      [en, 'aplpe', 'Apple'],
      [en, 'wireless moues', 'Wireless Mouse'],
      [en, 'moues', 'Wireless Mouse'],
      [en, 'nike runnign sho', nike],
      [en, 'telescpoe', 'Telescope'],
      [nl, 'mius', 'Draadloze muis'],
      [nl, 'draadloze mius', 'Draadloze muis'],
      [nl, 'rode leren schoenne', 'Rode leren schoenen'],
    ] as const)('%s: %s ranks %s first', expectFirst);
  });

  describe('Avoiding false positives', () => {
    it.each([
      [en, 'bed', 'Red Leather Shoes'],
      [en, 'usa', 'Wireless Mouse with USB Receiver'],
      [en, 'mould', 'Wireless Mouse'],
      [nl, 'mist', 'Draadloze muis'],
      [en, 'wire zzzzzz', 'Wireless Mouse'],
    ] as const)('%s: %s excludes %s', async (language, term, excluded) => {
      expect(await names(language, term)).not.toContain(excluded);
    });
  });

  describe('Exact matches versus fuzzy matches', () => {
    it.each([
      [en, 'bike', 'Mountain Bike'],
      [en, 'house', 'Wooden House'],
      [en, 'apply', 'Apply'],
      [nl, 'huis', 'Houten huis'],
      [nl, 'roze', 'Roze leren schoenen'],
      [nl, 'leren', 'Leren schoenen'],
      [nl, 'muis', 'Draadloze muis'],
    ] as const)('%s: %s ranks %s first', expectFirst);
  });

  describe('Multi-word contextual relevance', () => {
    it.each([
      [en, 'wireless house', 'Wireless Mouse'],
      [en, 'bike running shoes', nike],
      [nl, 'draadloze huis', 'Draadloze muis'],
      [nl, 'roze leren schoenen', 'Roze leren schoenen'],
      [nl, 'rode leren schoenen', 'Rode leren schoenen'],
    ] as const)('%s: %s ranks %s first', expectFirst);
  });

  describe('Compound words', () => {
    it.each([
      [nl, 'appelbanaan', 'Appel Banaan Sinaasappel'],
      [nl, 'hardloop schoenen', nikeNl],
      [nl, 'nike hardloop schoenen', nikeNl],
    ] as const)('%s: %s ranks %s first', expectFirst);
  });

  describe('Language isolation', () => {
    it.each([
      [en, 'appel', 'Apple'],
      [nl, 'appel', 'Appel'],
    ] as const)('%s: %s ranks %s first', expectFirst);
    it('does not correct against the Dutch index in English', async () => {
      expect(await names(en, 'draadloose')).toEqual([]);
    });
  });

  async function expectFirst(
    language: LanguageCode,
    term: string,
    expected: string,
  ) {
    expect((await names(language, term))[0]).toBe(expected);
  }

  async function names(languageCode: LanguageCode, term: string) {
    const { search } = await shopClient.query<{
      search: { items: SearchResultItem[] };
    }>(
      SEARCH_QUERY,
      { input: { term, groupByProduct: true } },
      { languageCode },
    );
    return search.items.map((item) => item.productName);
  }
});

describe('Pagination', () => {
  type SearchQueryResult = { search: { items: SearchResultItem[] } };

  it('resolves featured product assets to absolute URLs', async () => {
    const result = await shopClient.query<SearchQueryResult>(SEARCH_QUERY, {
      input: { term: 'apple', groupByProduct: true, take: 1 },
    });
    await expectSearchPrices(result.search.items);
    const asset = result.search.items[0]?.productAsset;

    expect(asset).toMatchObject({ id: expect.any(String) });
    expect(asset?.preview).toMatch(/^http:\/\/localhost:3051\/assets\//);
  });

  it('preserves featured assets after a partial product update', async () => {
    const productsResult = (await adminClient.query(GET_PRODUCTS)) as {
      products: { items: Array<{ id: string; slug: string }> };
    };
    const apple = productsResult.products.items.find(
      (product) => product.slug === 'apple',
    )!;
    const before = await shopClient.query<SearchQueryResult>(SEARCH_QUERY, {
      input: { term: 'apple', groupByProduct: true },
    });
    const assetBefore = before.search.items.find(
      (item) => item.productId === apple.id,
    )?.productAsset;
    expect(assetBefore?.id).toBeTruthy();

    await adminClient.query(UPDATE_PRODUCT, {
      input: {
        id: apple.id,
        translations: [
          {
            languageCode: LanguageCode.en,
            description: 'Partial update keeps the featured image',
          },
        ],
      },
    });
    const after = await shopClient.query<SearchQueryResult>(SEARCH_QUERY, {
      input: { term: 'apple', groupByProduct: true },
    });
    expect(
      after.search.items.find((item) => item.productId === apple.id)
        ?.productAsset,
    ).toMatchObject({
      id: assetBefore!.id,
      preview: expect.stringMatching(/^http:\/\/localhost:3051\/assets\//),
    });
  });

  it('returns distinct products across consecutive pages when grouped by product', async () => {
    const firstPage = await shopClient.query<SearchQueryResult>(SEARCH_QUERY, {
      input: { term: 'ap', groupByProduct: true, skip: 0, take: 3 },
    });
    const secondPage = await shopClient.query<SearchQueryResult>(SEARCH_QUERY, {
      input: { term: 'ap', groupByProduct: true, skip: 3, take: 3 },
    });
    await expectSearchPrices(firstPage.search.items);
    await expectSearchPrices(secondPage.search.items);
    const firstProductIds = firstPage.search.items.map(
      (item) => item.productId,
    );
    const secondProductIds = secondPage.search.items.map(
      (item) => item.productId,
    );

    expect(
      [...firstPage.search.items, ...secondPage.search.items].every((item) =>
        /\bap/i.test(item.productName),
      ),
    ).toBe(true);
    expect(firstProductIds).toHaveLength(3);
    expect(secondProductIds).toHaveLength(3);
    expect(new Set(firstProductIds).size).toBe(3);
    expect(new Set(secondProductIds).size).toBe(3);
    // Make sure there is no overlap between resultsets: no overlap means pagination works
    expect(secondProductIds.every((id) => !firstProductIds.includes(id))).toBe(
      true,
    );
  });
});

describe('Filtering', () => {
  let sportsId: string;
  let nikeId: string;
  let electronicsId: string;

  beforeAll(async () => {
    const result = await adminClient.query<{
      facets: { items: Array<{ values: Array<{ id: string; name: string }> }> };
      collections: { items: Array<{ id: string; name: string }> };
    }>(FILTER_FIXTURES);
    const values = result.facets.items.flatMap((facet) => facet.values);
    sportsId = values.find(
      (value) => value.name.toLowerCase() === 'sports',
    )!.id;
    nikeId = values.find((value) => value.name.toLowerCase() === 'nike')!.id;
    electronicsId = result.collections.items.find(
      (collection) => collection.name === 'Electronics',
    )!.id;
  });

  it.each([
    {
      operator: 'OR',
      expectedSlugs: ['nike-running-shoes-men', 'shoes-for-running'],
    },
    {
      operator: 'AND',
      expectedSlugs: ['nike-running-shoes-men'],
    },
  ])(
    'searches by facetValueFilters with $operator',
    async ({ operator, expectedSlugs }) => {
      const result = await shopClient.query<{
        search: { totalItems: number; items: SearchResultItem[] };
      }>(SEARCH_QUERY, {
        input: {
          term: 'shoes',
          facetValueFilters:
            operator === 'OR'
              ? [{ or: [sportsId, nikeId] }]
              : [{ and: sportsId }, { and: nikeId }],
          groupByProduct: true,
        },
      });
      expect(result.search.totalItems).toBe(expectedSlugs.length);
      expect(result.search.items.map((item) => item.slug).sort()).toEqual(
        expectedSlugs,
      );
    },
  );

  it('searches by collectionIds containing a single ID', async () => {
    const result = await shopClient.query<{
      search: { totalItems: number; items: SearchResultItem[] };
    }>(SEARCH_QUERY, {
      input: {
        term: 'someStringThatIsUnique',
        collectionIds: [electronicsId],
        groupByProduct: true,
      },
    });
    expect(result.search.totalItems).toBe(6);
    expect(result.search.items.map((item) => item.slug).sort()).toEqual([
      'peripherals-history-wireless-mouse',
      'quasar',
      'quasar-telescope',
      'telescope',
      'wireless-mouse',
      'wireless-mouse-usb',
    ]);
  });
});

describe('searchSuggestions', () => {
  it('returns suggestions for a 2-letter term', async () => {
    const result = (await shopClient.query(SEARCH_SUGGESTIONS_QUERY, {
      term: 'ap',
    })) as {
      searchSuggestions: { suggestion: string }[];
    };
    expect(result.searchSuggestions.length).toBeGreaterThan(0);
    expect(result.searchSuggestions[0]).toHaveProperty('suggestion');
    expect(result.searchSuggestions[0].suggestion).toBeTruthy();
  });

  it('suggests complete product names that can be used to search the catalog', async () => {
    const { searchSuggestions } = await shopClient.query<{
      searchSuggestions: { suggestion: string }[];
    }>(SEARCH_SUGGESTIONS_QUERY, { term: 'appl' });
    const suggestions = searchSuggestions.map((item) => item.suggestion);
    expect(suggestions).toContain('Apple');
    expect(suggestions).toContain('Apple Banana Orange');
    expect(new Set(suggestions).size).toBe(suggestions.length);
    expect(suggestions.length).toBeLessThanOrEqual(10);
    const { items } = await search('apple');
    expect(items.some((item) => item.slug === 'apple')).toBe(true);
  });

  it('suggests terms from plugin-configured custom indexed fields', async () => {
    const { searchSuggestions } = await shopClient.query<{
      searchSuggestions: { suggestion: string }[];
    }>(SEARCH_SUGGESTIONS_QUERY, { term: 'somestringthatis' });
    const names = searchSuggestions.map((item) => item.suggestion);
    expect(names.length).toBeGreaterThan(0);
    expect(names).not.toContain('somestringthatisunique');
    for (const name of names) {
      const { items } = await search(name);
      expect(items.some((item) => item.productName === name)).toBe(true);
    }
  });

  it.each(['', 'a', 'applf', 'zzzzzzzzzzzzzzzzzzzzzzzz'])(
    'returns no suggestions for %j',
    async (term) => {
      const result = await shopClient.query<{
        searchSuggestions: { suggestion: string }[];
      }>(SEARCH_SUGGESTIONS_QUERY, { term });
      expect(result.searchSuggestions).toEqual([]);
    },
  );
});

describe('Multi-channel and multi-language', () => {
  let secondChannelId: string;
  let secondChannelToken: string;
  let appleProductId: string;

  afterAll(() => {
    adminClient.setChannelToken('e2e-default-channel');
    shopClient.setChannelToken('e2e-default-channel');
  });

  beforeAll(async () => {
    await adminClient.asSuperAdmin();
    const createResult = (await adminClient.query(CREATE_CHANNEL, {
      input: {
        code: 'second-channel',
        token: 'second-channel',
        defaultLanguageCode: LanguageCode.en,
        defaultCurrencyCode: CurrencyCode.USD,
        defaultShippingZoneId: 1,
        defaultTaxZoneId: 1,
        pricesIncludeTax: true,
        availableLanguageCodes: [LanguageCode.en, LanguageCode.de],
        availableCurrencyCodes: [CurrencyCode.USD],
      },
    })) as { createChannel: { id: string; code: string; token: string } };
    secondChannelId = createResult.createChannel.id;
    secondChannelToken = createResult.createChannel.token;

    const productsResult = (await adminClient.query(GET_PRODUCTS)) as {
      products: { items: Array<{ id: string; slug: string; name: string }> };
    };
    const appleProduct = productsResult.products.items.find(
      (p) => p.slug === 'apple',
    );
    appleProductId = appleProduct!.id;

    // Wait for the second channel's index to be built after assigning products
    let secondChannelIndexBuilt = false;
    const subscription = server.app
      .get(EventBus)
      .ofType(BetterSearchIndexEvent)
      .subscribe((e) => {
        if (e.ctx.channel.token === secondChannelToken) {
          secondChannelIndexBuilt = true;
        }
      });

    await adminClient.query(ASSIGN_PRODUCTS_TO_CHANNEL, {
      input: {
        channelId: secondChannelId,
        productIds: [appleProductId],
      },
    });

    // New channels do not exist during bootstrap, so create their initial full index explicitly.
    adminClient.setChannelToken(secondChannelToken);
    const ctx = await server.app.get(RequestContextService).create({
      apiType: 'admin',
      channelOrToken: secondChannelToken,
    });
    await server.app.get(IndexService).triggerReindex(ctx);

    await waitFor(() => secondChannelIndexBuilt, 10000);
    subscription.unsubscribe();
  }, 30000);

  it('finds only products assigned to the second channel', async () => {
    shopClient.setChannelToken(secondChannelToken);
    adminClient.setChannelToken(secondChannelToken);

    const searchResult = (await shopClient.query(SEARCH_QUERY, {
      input: { term: 'apple' },
    })) as { search: { totalItems: number; items: SearchResultItem[] } };
    expect(searchResult.search.totalItems).toBeGreaterThan(0);
    expect(searchResult.search.items[0].slug).toBe('apple');
    await expectSearchPrices(searchResult.search.items);

    const indexResult = await adminClient.query(INSPECT_INDEX, {
      skip: 0,
      take: 50,
    });
    const indexData = (
      indexResult as unknown as {
        inspectSearchIndex: Record<string, unknown>[];
      }
    ).inspectSearchIndex;
    expect(indexData.length).toBe(1);

    for (const term of ['wireless', 'wireles']) {
      const wirelessResult = await shopClient.query(SEARCH_QUERY, {
        input: { term },
      });
      expect(wirelessResult.search.totalItems).toBe(0);
    }
  }, 30000);

  it('partially updates a shared product across all assigned channels and languages', async () => {
    await adminClient.asSuperAdmin();
    adminClient.setChannelToken(secondChannelToken);
    const completed = new Set<string>();
    const fullEvents: BetterSearchIndexEvent[] = [];
    const subscription = server.app
      .get(EventBus)
      .ofType(BetterSearchIndexEvent)
      .subscribe((event) => {
        if (event.type === 'full') fullEvents.push(event);
        else
          completed.add(`${event.ctx.channel.token}:${event.ctx.languageCode}`);
      });
    try {
      await adminClient.query(UPDATE_PRODUCT, {
        input: {
          id: appleProductId,
          translations: [
            {
              languageCode: LanguageCode.en,
              name: 'Shared Orchard',
              slug: 'apple',
              description: 'Shared Orchard',
            },
            {
              languageCode: LanguageCode.de,
              name: 'Gemeinsamer Obstgarten',
              slug: 'apfel',
              description: 'Gemeinsamer Obstgarten',
            },
          ],
        },
      });
      const expected = [
        'e2e-default-channel:en',
        `${secondChannelToken}:en`,
        `${secondChannelToken}:de`,
      ];
      await waitFor(
        () => expected.every((key) => completed.has(key)) || undefined,
        100,
        10000,
      );
      for (const token of ['e2e-default-channel', secondChannelToken]) {
        shopClient.setChannelToken(token);
        for (const [languageCode, term] of [
          [LanguageCode.en, 'Shared Orchard'],
          [LanguageCode.de, 'Gemeinsamer Obstgarten'],
        ] as const) {
          if (
            token === 'e2e-default-channel' &&
            languageCode === LanguageCode.de
          )
            continue;
          await waitFor(
            async () => {
              const result = await shopClient.query(
                SEARCH_QUERY,
                { input: { term } },
                { languageCode },
              );
              return (
                result.search.items.some(
                  (item: SearchResultItem) =>
                    item.productId === appleProductId &&
                    item.productName === term,
                ) || undefined
              );
            },
            100,
            15000,
          );
        }
      }
      expect(fullEvents).toHaveLength(0);
    } finally {
      subscription.unsubscribe();
      adminClient.setChannelToken(secondChannelToken);
      shopClient.setChannelToken(secondChannelToken);
    }
  }, 30000);

  it('finds translated products in the correct language', async () => {
    // Listen for events so we know when reindex
    let indexEvent: BetterSearchIndexEvent;
    const subscription = server.app
      .get(EventBus)
      .ofType(BetterSearchIndexEvent)
      .subscribe((e) => {
        if (e.ctx.languageCode === 'de' && e.type === 'partial') {
          indexEvent = e;
        }
      });

    await adminClient.query(UPDATE_PRODUCT, {
      input: {
        id: appleProductId,
        translations: [
          {
            languageCode: LanguageCode.en,
            name: 'Apple',
            slug: 'apple',
            description: 'Apple.',
          },
          {
            languageCode: LanguageCode.de,
            name: 'Apfel',
            slug: 'apfel',
            description: 'Apfel.',
          },
        ],
      },
    });

    const event = await waitFor(() => (indexEvent ? indexEvent : undefined));
    subscription.unsubscribe();
    expect(event.numberOfProductsIndexed).toBe(1);
    expect(event.type).toBe('partial');
    shopClient.setChannelToken(secondChannelToken);
    const germanResult = await shopClient.query(
      SEARCH_QUERY,
      {
        input: { term: 'Apfel' },
      },
      { languageCode: 'de' },
    );
    expect(germanResult.search.totalItems).toBeGreaterThan(0);
    expect(germanResult.search.items[0].slug).toBe('apfel');
  });
});

describe('Partial reindexing', () => {
  it('indexes two products updated by concurrent mutations', async () => {
    await adminClient.asSuperAdmin();
    const productsResult = (await adminClient.query(GET_PRODUCTS)) as {
      products: { items: Array<{ id: string; slug: string; name: string }> };
    };
    const products = ['apple-repeated', 'apple-banana-orange'].map((slug) => {
      const product = productsResult.products.items.find(
        (item) => item.slug === slug,
      );
      expect(product).toBeDefined();
      return product!;
    });

    await Promise.all(
      products.map((product, index) =>
        adminClient.query(UPDATE_PRODUCT, {
          input: {
            id: product.id,
            translations: [
              {
                languageCode: LanguageCode.en,
                name: `Concurrent Reindex Product ${index + 1}`,
                slug: product.slug,
                description: `Concurrent partial reindex test product ${
                  index + 1
                }.`,
              },
            ],
          },
        }),
      ),
    );

    const result = await waitFor(
      async () => {
        const response = (await shopClient.query(SEARCH_QUERY, {
          input: { term: 'Concurrent Reindex Product' },
        })) as { search: { items: SearchResultItem[] } };
        const resultIds = new Set(
          response.search.items.map((item) => item.productId),
        );
        return products.every((product) => resultIds.has(product.id))
          ? response.search.items.filter((item) =>
              products.some((product) => product.id === item.productId),
            )
          : undefined;
      },
      100,
      10000,
    );

    expect(result).toHaveLength(2);
    await expectSearchPrices(result);
    expect(result.map((item) => item.productName).sort()).toEqual([
      'Concurrent Reindex Product 1',
      'Concurrent Reindex Product 2',
    ]);
  });
});

describe('Manual reindexing', () => {
  it('queues a full reindex through the standard Admin API mutation', async () => {
    await adminClient.asSuperAdmin();
    let completed = false;
    const subscription = server.app
      .get(EventBus)
      .ofType(BetterSearchIndexEvent)
      .subscribe((event) => {
        if (
          event.type === 'full' &&
          event.ctx.channel.token === 'e2e-default-channel'
        ) {
          completed = true;
        }
      });

    try {
      const result = (await adminClient.query(REINDEX)) as {
        reindex: { id: string; state: string; queueName: string };
      };
      expect(result.reindex.id).toBeTruthy();
      expect(result.reindex.queueName).toBe('better-search-index');

      await waitFor(() => completed || undefined, 100, 10000);
      const { items } = await search('nike');
      expect(items.length).toBeGreaterThan(0);
    } finally {
      subscription.unsubscribe();
    }
  });
});

describe('Admin search compatibility', () => {
  it('supports search and index-status operations without DefaultSearchPlugin', async () => {
    await adminClient.asSuperAdmin();
    const result = await adminClient.query<{
      pendingSearchIndexUpdates: number;
      search: {
        totalItems: number;
        items: SearchResultItem[];
        facetValues: unknown[];
        collections: unknown[];
      };
    }>(ADMIN_SEARCH_COMPATIBILITY);
    expect(result.pendingSearchIndexUpdates).toBe(0);
    expect(result.search.totalItems).toBeGreaterThan(0);
    expect(result.search.items.length).toBeGreaterThan(0);
    expect(result.search.facetValues).toEqual([]);
    expect(result.search.collections).toEqual([]);
    const flush = await adminClient.query<{
      runPendingSearchIndexUpdates: { success: boolean };
    }>(RUN_PENDING_SEARCH_UPDATES);
    expect(flush.runPendingSearchIndexUpdates.success).toBe(true);
  });
});

describe('inspectSearchIndex', () => {
  beforeAll(async () => {
    await adminClient.asSuperAdmin();
  });

  it('returns stored documents with expected fields', async () => {
    const result = await adminClient.query(INSPECT_SEARCH_INDEX);
    const data = (
      result as unknown as { inspectSearchIndex: Record<string, unknown>[] }
    ).inspectSearchIndex;
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
    expect(data[0]).toHaveProperty('id');
    expect(data[0]).toHaveProperty('sku');
    expect(data[0]).toHaveProperty('productName');
  });
});

it('Started the server', () => {
  expect(server.app.getHttpServer()).toBeDefined();
});

describe('Stores search events', () => {
  it('stores normalized shop terms and totals even for empty pagination pages', async () => {
    const repository = server.app
      .get(TransactionalConnection)
      .getRepository(BetterSearchLog);
    const term = '  APPLE  ';
    const result = (await shopClient.query(SEARCH_QUERY, {
      input: { term, skip: 10000, take: 1 },
    })) as { search: { totalItems: number } };
    await vi.waitFor(async () => {
      const row = await repository.findOne({
        where: { term: 'apple', resultCount: result.search.totalItems },
      });
      expect(row).not.toBeNull();
    });
  });

  it('stores zero results and excludes admin, suggestions, and short terms', async () => {
    const repository = server.app
      .get(TransactionalConnection)
      .getRepository(BetterSearchLog);
    await shopClient.query(SEARCH_QUERY, {
      input: { term: 'zzzzzzzzzzzzzzzzzzzzzzzz' },
    });
    await vi.waitFor(async () =>
      expect(
        await repository.findOne({
          where: { term: 'zzzzzzzzzzzzzzzzzzzzzzzz', resultCount: 0 },
        }),
      ).not.toBeNull(),
    );
    await adminClient.query(SEARCH_QUERY, {
      input: { term: 'log-admin-only' },
    });
    await shopClient.query(SEARCH_SUGGESTIONS_QUERY, {
      term: 'log-suggestion-only',
    });
    await shopClient.query(SEARCH_QUERY, { input: { term: 'ab' } });
    expect(
      await repository.count({
        where: [
          { term: 'log-admin-only' },
          { term: 'log-suggestion-only' },
          { term: 'ab' },
        ],
      }),
    ).toBe(0);
  });

  it('retains newest logs per channel across languages and clears disabled history', async () => {
    const connection = server.app.get(TransactionalConnection);
    const repository = connection.getRepository(BetterSearchLog);
    const channelId = 987654;
    const time = new Date('2020-01-01T00:00:00Z');
    await repository.insert(
      [0, 1, 2, 3].map((i) => ({
        channelId,
        term: `cleanup-${i}`,
        resultCount: i,
        languageCode: i % 2 ? LanguageCode.de : LanguageCode.en,
        createdAt: time,
        updatedAt: time,
      })),
    );
    const cleanup = new SearchLogService(connection, { maxLogsPerChannel: 2 });
    await cleanup.cleanup();
    expect(await repository.count({ where: { channelId } })).toBe(2);
    await new SearchLogService(connection, {
      maxLogsPerChannel: false,
    }).cleanup();
    expect(await repository.count()).toBe(0);
  });
});

describe('Search log aggregates', () => {
  it('aggregates languages, selects latest counts, and supports standard list options', async () => {
    const repository = server.app
      .get(TransactionalConnection)
      .getRepository(BetterSearchLog);
    const ctx = await server.app
      .get(RequestContextService)
      .create({ apiType: 'admin', channelOrToken: 'e2e-default-channel' });
    const old = new Date('2021-01-01T00:00:00Z');
    const recent = new Date('2021-01-02T00:00:00Z');
    await repository.insert([
      {
        channelId: ctx.channelId,
        term: 'aggregate-apple',
        languageCode: LanguageCode.en,
        resultCount: 20,
        createdAt: old,
        updatedAt: old,
      },
      {
        channelId: ctx.channelId,
        term: 'aggregate-apple',
        languageCode: LanguageCode.de,
        resultCount: 3,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        channelId: ctx.channelId,
        term: 'aggregate-banana',
        languageCode: LanguageCode.en,
        resultCount: 9,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        channelId: 876543,
        term: 'aggregate-apple',
        languageCode: LanguageCode.en,
        resultCount: 100,
        createdAt: recent,
        updatedAt: recent,
      },
    ]);
    const variables = {
      options: { filter: { term: { contains: 'aggregate-' } } },
    };
    const response = await adminClient.query(SEARCH_LOG_AGGREGATES, variables);
    expect(response.searchLogAggregates.totalItems).toBe(2);
    expect(response.searchLogAggregates.items[0]).toMatchObject({
      term: 'aggregate-apple',
      searchCount: 2,
      resultCount: 3,
      languageCode: 'de',
      lastSearchedAt: recent.toISOString(),
    });
    const cached = await adminClient.query(SEARCH_LOG_AGGREGATES, variables);
    expect(cached).toEqual(response);
    const sorted = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: { ...variables.options, sort: { resultCount: 'DESC' } },
    });
    expect(sorted.searchLogAggregates.items[0].term).toBe('aggregate-banana');
    const boolean = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: {
        filter: {
          _and: [
            variables.options.filter,
            { _or: [{ resultCount: { lt: 5 } }, { searchCount: { gt: 10 } }] },
          ],
        },
      },
    });
    expect(boolean.searchLogAggregates.totalItems).toBe(1);
    const literal = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: { filter: { term: { contains: '%_' } } },
    });
    expect(literal.searchLogAggregates.totalItems).toBe(0);
    const filtered = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: {
        filter: { term: { contains: 'aggregate-' }, resultCount: { lt: 5 } },
      },
    });
    expect(filtered.searchLogAggregates.totalItems).toBe(1);
    expect(filtered.searchLogAggregates.items[0].searchCount).toBe(2);
    const dated = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: {
        filter: {
          term: { eq: 'aggregate-apple' },
          lastSearchedAt: { before: recent.toISOString() },
        },
      },
    });
    expect(dated.searchLogAggregates.items[0]).toMatchObject({
      searchCount: 1,
      resultCount: 20,
      languageCode: 'en',
    });
    const page = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: { ...variables.options, skip: 1, take: 1 },
    });
    expect(page.searchLogAggregates.totalItems).toBe(2);
    expect(page.searchLogAggregates.items[0].term).toBe('aggregate-banana');
    const empty = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: { ...variables.options, skip: 99 },
    });
    expect(empty.searchLogAggregates).toEqual({ totalItems: 2, items: [] });
    await expect(
      shopClient.query(SEARCH_LOG_AGGREGATES, variables),
    ).rejects.toThrow();
    await adminClient.asAnonymousUser();
    try {
      await expect(
        adminClient.query(SEARCH_LOG_AGGREGATES, variables),
      ).rejects.toThrow();
    } finally {
      await adminClient.asSuperAdmin();
    }
    await repository.insert({
      channelId: ctx.channelId,
      term: 'aggregate-apple',
      languageCode: LanguageCode.en,
      resultCount: 1,
      createdAt: recent,
      updatedAt: recent,
    });
    const tied = await adminClient.query(SEARCH_LOG_AGGREGATES, {
      options: { filter: { term: { eq: 'aggregate-apple' } } },
    });
    expect(tied.searchLogAggregates.items[0]).toMatchObject({
      searchCount: 3,
      resultCount: 1,
      languageCode: 'en',
      id: response.searchLogAggregates.items[0].id,
    });
    expect(await adminClient.query(SEARCH_LOG_AGGREGATES, variables)).toEqual(
      response,
    );
    const service = server.app.get(SearchLogAggregationService);
    const otherCtx = await server.app
      .get(RequestContextService)
      .create({ apiType: 'admin', channelOrToken: 'e2e-default-channel' });
    Object.defineProperty(otherCtx, 'channelId', { value: 876543 });
    const other = await service.findAll(otherCtx, variables.options);
    expect(other.items[0].searchCount).toBe(1);
    expect(other.items[0].resultCount).toBe(100);
    await repository.delete({ term: 'aggregate-apple' });
    await repository.delete({ term: 'aggregate-banana' });
  });
});

/** Validates indexed ranges against prices resolved by the storefront in the same channel. */
async function expectSearchPrices(items: SearchResultItem[]): Promise<void> {
  for (const item of items) {
    const { product } = await shopClient.query<{
      product: { variants: Array<{ price: number; priceWithTax: number }> };
    }>(PRODUCT_PRICES, { slug: item.slug });
    expect(product.variants.length).toBeGreaterThan(0);
    expect(product.variants.every((variant) => variant.price > 0)).toBe(true);
    expect(item.price).toEqual({
      min: Math.min(...product.variants.map((variant) => variant.price)),
      max: Math.max(...product.variants.map((variant) => variant.price)),
    });
    expect(item.priceWithTax).toEqual({
      min: Math.min(...product.variants.map((variant) => variant.priceWithTax)),
      max: Math.max(...product.variants.map((variant) => variant.priceWithTax)),
    });
  }
}

/** Searches the fixture catalog and validates prices alongside relevance. */
async function search(query: string): Promise<{ items: SearchResultItem[] }> {
  const result = await shopClient.query(SEARCH_QUERY, {
    input: { term: query },
  });
  const items = (result as { search: { items: SearchResultItem[] } }).search
    .items;
  await expectSearchPrices(items);
  return { items };
}

const STORED_ONLY_FIELDS_QUERY = gql`
  query StoredOnlyFields($input: SearchInput!) {
    search(input: $input) {
      items {
        assetThumbnail
      }
    }
    __type(name: "SearchResult") {
      fields {
        name
      }
    }
  }
`;

const ADDITIONAL_FIELDS_QUERY = gql`
  query AdditionalFields($input: SearchInput!) {
    search(input: $input) {
      items {
        slug
        customReference
      }
    }
  }
`;

const FILTER_FIXTURES = gql`
  query FilterFixtures {
    facets {
      items {
        values {
          id
          name
        }
      }
    }
    collections {
      items {
        id
        name
      }
    }
  }
`;

const ADMIN_SEARCH_COMPATIBILITY = gql`
  query AdminSearchCompatibility {
    pendingSearchIndexUpdates
    search(input: { term: "apple" }) {
      totalItems
      items {
        productId
        productName
        slug
        score
      }
      facetValues {
        count
        facetValue {
          id
        }
      }
      collections {
        count
        collection {
          id
        }
      }
    }
  }
`;

const SEARCH_LOG_AGGREGATES = gql`
  query SearchLogAggregates($options: SearchLogAggregateListOptions) {
    searchLogAggregates(options: $options) {
      totalItems
      items {
        id
        term
        searchCount
        resultCount
        languageCode
        lastSearchedAt
      }
    }
  }
`;

const PRODUCT_PRICES = gql`
  query ProductPrices($slug: String!) {
    product(slug: $slug) {
      id
      variants {
        id
        price
        priceWithTax
      }
    }
  }
`;

const RUN_PENDING_SEARCH_UPDATES = gql`
  mutation RunPendingSearchUpdates {
    runPendingSearchIndexUpdates {
      success
    }
  }
`;
