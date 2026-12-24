# Better Search storefront filtering

**Goal:** Support Vendure’s existing facet filters, collection selectors, sorting, and sidebar counts without changing Better Search’s relevance ranking or engine interface.

## Expected behavior

- **Facets:** Each variant stores one deduplicated list of its own facet value IDs plus its parent product’s. Every `facetValueFilters` clause must match that same list. Each `or` clause requires at least one match; separate clauses are ANDed. Sibling variants can’t satisfy each other’s clauses. Keep legacy `facetValueIds` and `facetValueOperator` behavior.
- **Collections:** Support `collectionSlug` and `collectionSlugs` with or without a term. Match any valid requested slug in the active channel. If none resolve, return no matches. When both ID and slug filters are supplied, apply both.
- **Browsing and sorting:** An omitted or blank term browses the active channel’s catalog, including sort-only queries. Keep existing one-character text behavior. Support `sort.name` and `sort.price` in both directions before pagination. Grouped price sorting uses the **cheapest matching variant** in either direction. Without an explicit sort, keep relevance ordering.
- **Sidebar counts:** Count across all filtered results before pagination. Count each facet value or collection once per matching variant, or once per matching product when grouped. An empty page still returns counts if there are matches elsewhere. Return translated metadata without exposing private or out-of-channel entities through Shop API buckets.

## Implementation

In `packages/vendure-plugin-better-search`:

1. Update `src/services/index.service.ts` to load variant facet values on full rebuilds and both partial update paths. Store the union in the existing `facetValueIds` field. Route collection membership changes through the existing debounced partial indexing path using `CollectionModificationEvent`.
2. Update `src/services/search.service.ts` to resolve slugs through Vendure’s `CollectionService`, then filter variants, group, sort, and paginate. Reuse the same path for term searches and catalog browsing. Keep analytics and custom indexed fields unchanged.
3. Build buckets from the filtered, unpaginated results. Wire the Shop and Admin `SearchResponse` resolvers to hydrate requested buckets in batches using Vendure services, not per result. Keep the existing schema, Admin permissions, and serialized index format.

## Tests cover

Add GraphQL regressions in `test/search.e2e.spec.ts`:

| Scenario | Expected result |
|---|---|
| `(Nike OR Adidas) AND (Red OR Blue)` | Both groups must match the same variant. Product-level values are inherited; sibling-only values don’t match. |
| Product or variant facet is edited | The API reflects the new assignments after the partial reindex, without a full rebuild. |
| Slug-only, multiple slugs, and an unknown slug | Valid selectors match their ID equivalents; an unknown-only selector returns nothing. Adding or removing collection membership updates results. |
| Blank input and explicit sorting | The catalog is browsable. For prices `10–100` and `50–60`, ascending puts `10–100` first and descending reverses the order. Name and price sorts precede pagination. |
| Two matching variants of one product; page size one or offset past the end | Their shared buckets count `2` ungrouped and `1` grouped on either page. Shop metadata respects language, privacy, and channel. Admin uses the same counts for public fixtures. |

**Done when:** The regressions pass alongside the existing suite, `yarn lint`, and `yarn build`. After upgrading, run the existing full reindex for each enabled channel to backfill variant facet values. No database migration is needed.
