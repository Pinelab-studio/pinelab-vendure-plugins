# Project Description

This plugin offers more intuitive search than Vendure's `DefaultSearchPlugin` before the need of an external platform like TypeSense or ElasticSearch.

This plug is meant for small to medium sized shops with up to ~10000 variants.

# Analysis & Proof of Concept Phase

### Goals

1. Performant in-memory search, without affecting customer-facing API calls.
2. Provide relevant, type-tolerant (fuzzy matching) search results, while still meeting goal 1

## Requirements

- [ ] Provide relevant, type-tolerant (fuzzy matching) search results
- [ ] Performant in-memory search, without affecting customer-facing API calls (without blocking the node event loop) **without sacrificing relevance**
- [ ] Allow indexing custom fields, and return them in the search results.
- Allow boosting specific fields and specific documents in the result set.
- [ ] Must be configurable: After researching relevance, it became clear relevance is not only technical but also domain-specific. Consumers of the plugin should be able to **boost specific fields**, as well as **boosting or deboosting specific documents** in the result set.
- [ ] Include search analytics so that relevance can be tuned based on live customer data. This is crucial for relevance tuning.

## Approach and Phases

### Synthetic relevance testing

First we implement MiniSearch, Orama and FlexSearch to see if they can pass the basic synthetic relevance tests defined in the e2e test. All engines passed the synthetic relevance tests.

**Findings:**

Currently both Minisearch and Orama pass the basic relevance test, but Orama needs less customization because its built-in BM25 algorithm already handles relevance well. MiniSearch is missing features like stemming and length normalization, so the code works around them manually and still has some inconsistent fuzzy settings left in.

Current favorite is Orama.

Update april 14:
Implemented FlexSearch. FlexSearch is supposed to be faster for simple full-text lookup, but it doesn't natively support weighted multi-field scoring or BM25-style relevance ranking. We had to build a mini ranking engine around it. Upcoming performance tests will show us the results.

Update may 1:
Also implemented and tested Orama with semantic search. Not necessary per se, but could be a fancy add-on.

Next steps: Performance testing, pick one, implement it in a running shop, and test relevance there.

### Synthetic performance testing

We will test performance of each of the engines in a local resource restricted environment to see which performs best.

We have tested each engine with an X number of queries in an isolated node env on the same machine. See @package.json for run commands, and @benchmark-engines.ts for the performance test case.

Results:

**Syntehtic performance Results**

12 queries × 50 loops = **600 searches** per engine.

| Engine       | Total time | RSS    |
| ------------ | ---------- | ------ |
| `flexsearch` | 8 ms       | 168 MB |
| `minisearch` | 39 ms      | 173 MB |
| `orama-bm25` | 362 ms     | 198 MB |
| `orama-qps`  | 379 ms     | 195 MB |
| `semantic`   | 52 967 ms  | 966 MB |

For a small-to-medium Vendure shop (≤10k variants) needing fast, relevant, typo-tolerant in-memory search, we will go with Minisearch: at ~0.065 ms per query (39 ms for 600 queries) it is roughly 9× faster than Orama-BM25/QPS while passing every synthetic relevance test, has the lowest memory footprint of the BM25-family engines (173 MB RSS), and natively supports field boosting, document boosting, fuzzy matching and stemming hooks.

FlexSearch is faster (8 ms) but its relevance is shaky and requires a hand-rolled BM25-style ranker, Orama is the obvious fallback if Minisearch's manual stemming/length-normalization workarounds become a maintenance burden, and the semantic engine (53 s, 966 MB RSS) is unfit for this scope and only worth revisiting later as a worker-thread re-ranker for long-tail queries.

Next step: implement minisearch as Vendure Search plugin, see next step below.

### Prepare for live project

1. Run the best performing engine locally against a live dataset and evaluate the relevance manually.
2. Fully implement engine so the algorithm can be used as Vendure search plugin:
   1. Implement search in worker thread to not block the main thread.
   2. Filtering by facets and collections. If this is not possible, move to the next candidate.
   3. Implement search-as-you-type endpoint to save compute power.
3. Run load test against deployed search and see if the non-search actions in Vendure are unaffected by heavy search.

**Requirements for search plugin impl**

- Implement basic search strategy interface, to make this a proper search plugin.
  - Findings: EXCELLENT results on the live dataset of Wormenkwekerijwasse.nl, much better than current solution. Moving on to implementing features below.
- Make channel and language aware, and allow only enabling for specific channel
- Index in worker and serialize index to database
- Lighter search as you type endpoint, instead of a full search
- Run search in worker thread, in main instance, because we need to expose it via shop-api `search` query

# Worker thread benchmarking result

We have tested running the searches in a worker in a concurrency benchmark setup, but searching in a worker thread was actually **slower**

- Test setup: Benchmark script spins up server in process 1, and a client in process 2. The client concurrently queries the search api (worker thread) + fetching a product (main event loop)
- Worker implementation: A Node.js worker thread is started, and is handed the search term and a serialized version of the search index. Searching then happens outside of the main event loop/process
- Results when running search operation in a separate worker:

```
=== Concurrent Benchmark Results ===
Concurrency:       20 workers
Duration:          5.0s

Search queries:
  Total:           1466
  Success:         1466
  Error:           0
  Per second:      291.9

Product queries:
  Total:           1524
  Success:         1524
  Error:           0
  Per second:      303.4

Total requests:    2990
Total per second:  595.3
Benchmark finished.
```

- Results without separate worker thread (searching in the main eventloop/process)

```=== Concurrent Benchmark Results ===
Concurrency:       20 workers
Duration:          5.0s

Search queries:
  Total:           1737
  Success:         1737
  Error:           0
  Per second:      345.9

Product queries:
  Total:           1641
  Success:         1641
  Error:           0
  Per second:      326.8

Total requests:    3378
Total per second:  672.6
Benchmark finished.
```

Searching in worker has been consistently slower. Assumption is that serializing the index everytime has too much overhead to be beneficial.

Conclusion: We will stick with the current path: Index in a Vendure worker instance, search in the main process and not offload search to a Node worker thread

- Cache index in worker thread, but allow cache busting. (Get last updated date from column in DB?)
- Partial reindexing >> debounce should remember what variants/products should be reindexed
- Basic analytics to evaluate live usage
- Index custom fields: Internal, and exposed fields
- Loading additional data, like extra relations or external sources
- Implement filtering as defined by Vendure's search interface
- Log index size every X % of the time for monitoring.

>>> We are here now! Validate live usage and analytics

### Live project relevance+performance testing

We deploy the implemented engine of the previous phase in a live shop and have customers actually use it.

1. Monitor CPU and memory usage compared to current search solution when deployed.
2. Implement analytics to review usage (empty results, most searched keywords, duration of searches etc) and improve relevance and perhaps improve performance.

### Relevance improvements

These are requirements that we can add after testing live usage, but are a must for proper e-commerce search. Without these, the provided solution can not be seen as a drop-in replacement for search.

- Boost specific documents, for example boosting popular products
- Allow index inspection in admin
