import { RequestContext } from '@vendure/core';
import type { SearchOptions } from 'minisearch';
import { describe, expect, it } from 'vitest';
import { SearchDocument } from '../types';
import { MinisearchEngine } from './minisearch-engine';

const ctx = RequestContext.empty();

describe('MiniSearch options', () => {
  it.each<[SearchOptions, string, string[]]>([
    [{ fuzzy: false }, 'mius', []],
    [{ fuzzy: false }, 'muiz', []],
    [{ fuzzy: false }, 'appelbanaan', []],
    [{ fuzzy: 1 }, 'bed', ['Red']],
    [{ fuzzy: 1 }, 'mius', []],
    [{ fuzzy: (word) => word === 'bed' }, 'bed', ['Red']],
    [{ fuzzy: () => false }, 'muiz', []],
    [{ prefix: false }, 'ban', []],
    [{ prefix: true }, 'ban geranium', ['Appel Banaan']],
    [{ prefix: (_, i) => i === 0 }, 'ban app', ['Appel Banaan']],
  ])('respects %j for %s', async (options, query, expected) => {
    const engine = new MinisearchEngine(options);
    const index = await engine.createIndex(
      ctx,
      [
        document('1', 'Red'),
        document('2', 'Muis'),
        document('3', 'Appel Banaan'),
      ],
      ['productName'],
    );
    const hits = await engine.search(ctx, index, query);
    expect(hits.map((hit) => hit.productName)).toEqual(expected);
  });

  it('does not count half of a compound as a second match for AND', async () => {
    const engine = new MinisearchEngine({ combineWith: 'AND' });
    const index = await engine.createIndex(
      ctx,
      [document('1', 'Appel'), document('2', 'Appel Banaan')],
      ['productName'],
    );
    const hits = await engine.search(ctx, index, 'appel appelbanaan');
    expect(hits.map((hit) => hit.productName)).toEqual(['Appel Banaan']);
  });

  it('respects field weights on exact catalog terms', async () => {
    const engine = new MinisearchEngine({ boost: { reference: 100 } });
    const index = await engine.createIndex(
      ctx,
      [
        document('1', 'Copper lamp'),
        { ...document('2', 'Shade'), reference: 'copper' },
      ],
      ['productName', 'reference'],
    );
    expect((await engine.search(ctx, index, 'copper'))[0].productName).toBe(
      'Shade',
    );
  });
});

describe('Correction limits', () => {
  it.each([
    ['teelscpoe', true],
    ['telescpof', true],
    ['teleskopp', true],
    ['teleskapp', false],
    ['teelskpof', false],
  ] as const)('counts adjacent swaps as one edit: %s', async (term, found) => {
    const engine = new MinisearchEngine();
    const index = await engine.createIndex(
      ctx,
      [document('1', 'Telescope')],
      ['productName'],
    );
    expect(await engine.search(ctx, index, term)).toHaveLength(found ? 1 : 0);
  });

  it('keeps exact product names ahead of transposed alternatives', async () => {
    const engine = new MinisearchEngine();
    const docs = [
      document('1', 'Form'),
      document('2', 'From'),
      document('3', 'Form Letter'),
    ];
    const index = await engine.createIndex(ctx, docs, ['productName']);
    expect((await engine.search(ctx, index, 'form'))[0].productName).toBe(
      'Form',
    );
  });

  it('requires both parts of a split and does not split short words', async () => {
    const engine = new MinisearchEngine();
    const index = await engine.createIndex(
      ctx,
      [
        document('1', 'Appel'),
        document('2', 'Banaan'),
        document('3', 'Be Druk'),
      ],
      ['productName'],
    );
    expect(await engine.search(ctx, index, 'appelbanaan')).toEqual([]);
    expect(await engine.search(ctx, index, 'bedruk')).toEqual([]);
  });

  it('ranks complete corrected queries ahead of rare partial matches', async () => {
    const engine = new MinisearchEngine();
    const docs = [
      document('1', 'House'),
      ...Array.from({ length: 20 }, (_, i) =>
        document(String(i + 2), 'Wireless Mouse'),
      ),
    ];
    const index = await engine.createIndex(ctx, docs, ['productName']);
    expect(
      (await engine.search(ctx, index, 'wireless house'))[0].productName,
    ).toBe('Wireless Mouse');
  });
});

it('corrects shared indexed fields across replacements, reloads and deletions', async () => {
  const engine = new MinisearchEngine();
  const first = {
    ...document('1', 'First'),
    reference: 'plank',
    stored: 'muis',
  };
  const second = { ...document('2', 'Second'), reference: 'plank' };
  const index = await engine.createIndex(ctx, [first, second], ['reference']);
  expect(await engine.search(ctx, index, 'mius')).toEqual([]);
  expect(await engine.search(ctx, index, 'palnk')).toHaveLength(2);
  await engine.updateDocuments(ctx, index, [{ ...first, reference: 'stoel' }]);
  expect(await engine.search(ctx, index, 'sto el')).toEqual([]);
  expect(await engine.search(ctx, index, 'steol')).toHaveLength(1);
  const loaded = engine.deserializeIndex(engine.serializeIndex(index));
  expect(await engine.search(ctx, loaded, 'steol')).toHaveLength(1);
  expect(
    (await engine.search(ctx, loaded, 'palnk')).map((hit) => hit.productId),
  ).toEqual(['2']);
  await engine.removeDocuments(ctx, loaded, [], ['2']);
  expect(await engine.search(ctx, loaded, 'palnk')).toEqual([]);
});

function document(id: string, productName: string): SearchDocument {
  return {
    id,
    productId: id,
    productName,
    slug: '',
    description: '',
    sku: id,
    price: 100,
    priceWithTax: 120,
    productAssetId: '',
    productAssetPreview: '',
    facetIds: [],
    facetValueIds: [],
    collectionIds: [],
    collectionNames: [],
  };
}
