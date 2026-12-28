import type { RequestContext } from '@vendure/core';
import MiniSearch, { Options } from 'minisearch';
import { MinisearchEngine, MinisearchIndex, SearchDocument } from '../src';

type Record = { id: string; document: SearchDocument };

export class BaselineEngine extends MinisearchEngine {
  private settings(fields: string[]): Options<Record> {
    return {
      fields,
      storeFields: ['document'],
      extractField: (record, field) =>
        field === 'id'
          ? record.id
          : field === 'document'
            ? record.document
            : record.document[field],
      searchOptions: {
        boost: { productName: 2, slug: 1.5, description: 1 },
        prefix: true,
        fuzzy: 0.2,
      },
    };
  }

  async createIndex(
    _ctx: RequestContext,
    documents: SearchDocument[],
    indexedFields: string[],
  ) {
    const fields = [...new Set(indexedFields)];
    const index = new MiniSearch(this.settings(fields));
    index.addAll(documents.map((document) => ({ id: document.id, document })));
    return { indexedFields: fields, index };
  }

  deserializeIndex(serialized: string) {
    const { indexedFields, index } = JSON.parse(serialized);
    return {
      indexedFields,
      index: MiniSearch.loadJSON(
        JSON.stringify(index),
        this.settings(indexedFields),
      ),
    };
  }

  async updateDocuments(
    _ctx: RequestContext,
    searchIndex: MinisearchIndex,
    documents: SearchDocument[],
  ) {
    const { index } = searchIndex;
    index.discardAll(documents.filter((d) => index.has(d.id)).map((d) => d.id));
    index.addAll(documents.map((document) => ({ id: document.id, document })));
    return searchIndex;
  }

  async search(
    _ctx: RequestContext,
    searchIndex: MinisearchIndex,
    term: string,
  ) {
    const hits = searchIndex.index.search(term, {
      prefix: true,
      fuzzy: 0.3,
      boostDocument: (_id, word, fields) => {
        const document = fields?.document as SearchDocument | undefined;
        return document?.productName === word || document?.slug === word
          ? 1.2
          : 1;
      },
    });
    return hits.map((hit) => {
      const d = hit.document as SearchDocument;
      return {
        document: d,
        productVariantId: d.id,
        productId: d.productId,
        productName: d.productName,
        productVariantName: d.productName,
        productAssetId: d.productAssetId || null,
        productAssetPreview: d.productAssetPreview || null,
        slug: d.slug,
        description: d.description,
        sku: d.sku,
        lowestPrice: d.price,
        highestPrice: d.price,
        lowestPriceWithTax: d.priceWithTax,
        highestPriceWithTax: d.priceWithTax,
        facetIds: d.facetIds,
        facetValueIds: d.facetValueIds,
        collectionIds: d.collectionIds,
        collectionNames: d.collectionNames,
        score: Math.round(hit.score * 100) / 100,
      };
    });
  }
}
