import { fork } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import {
  mergeConfig,
  RequestContextService,
  TransactionalConnection,
} from '@vendure/core';
import {
  createTestEnvironment,
  registerInitializer,
  SqljsInitializer,
  testConfig,
} from '@vendure/testing';
import { initialData } from '../../test/src/initial-data';
import { BetterSearchPlugin, MinisearchEngine, SearchDocument } from '../src';
import { BetterSearchIndex } from '../src/entities/better-search-index.entity';
import { createIndexKey } from '../src/services/util';
import { BaselineEngine } from './baseline-engine';
import { SEARCH_QUERY } from './helpers';

type Scenario = 'baseline' | 'customized';
const queries: Record<string, [string, string | null][]> = {
  exact: [
    ['apple', 'Apple'],
    ['wireless mouse', 'Wireless Mouse'],
  ],
  short: [
    ['ap', 'Apple'],
    ['bed', 'Red Bed'],
    ['usb', 'USB'],
  ],
  prefix: [
    ['wire', 'Wireless Mouse'],
    ['nike running sho', 'Nike Running Shoes'],
  ],
  typo: [
    ['wireles mouse', 'Wireless Mouse'],
    ['lether shoes', 'Leather Shoes'],
  ],
  swap: [
    ['mius', 'Draadloze muis'],
    ['telescpoe', 'Telescope'],
  ],
  multiple: [['redd lether shoes', 'Red Leather Shoes']],
  compound: [
    ['hardloop schoenen', 'hardloopschoenen'],
    ['appelbanaan', 'Appel Banaan'],
  ],
  many: [
    ['shoes', 'Shoes'],
    ['schoenen', 'schoenen'],
  ],
  empty: [['qzxqzxqz', null]],
  worst: [
    ['x'.repeat(80), null],
    ['qzzzz badxx wyrlesss moues telesskop', 'Wireless Mouse'],
  ],
};

function catalog(size: number): SearchDocument[] {
  const fixtures = [
    'Apple',
    'Apple Banana Orange',
    'Red Bed',
    'Wireless Mouse',
    'Wireless Mouse with USB Receiver',
    'Nike Running Shoes for Men',
    'Red Leather Shoes',
    'Telescope',
    'Draadloze muis',
    'Nike hardloopschoenen voor heren',
    'Appel Banaan Sinaasappel',
  ];
  const types = [
    'Trail Shoes',
    'Leren schoenen',
    'Wandeljas',
    'Winter Coat',
    'Sports Bag',
    'Fietshelm',
    'Notebook',
    'Houten tafel',
    'Trui',
    'Travel Case',
    'Koffer',
    'Jacket',
    'Trainingsbroek',
    'Bracelet',
    'Monitor',
    'Leeslamp',
  ];
  return Array.from({ length: size }, (_, i) => {
    const product =
      i < fixtures.length
        ? i
        : fixtures.length + Math.floor((i - fixtures.length) / 2);
    const code = ((product * 7919) % 1000003).toString(36);
    const productName =
      fixtures[i] ?? `${types[product % types.length]} Model${code}`;
    return {
      id: String(i + 1),
      productId: String(product + 1),
      sku: `SKU${i}`,
      productName,
      slug: productName.toLowerCase().replaceAll(' ', '-'),
      description:
        i % 7 === 0
          ? `${productName} ${'Outdoor collection travel accessories sport comfort '.repeat(15)} ${code}`
          : productName,
      price: 100 + i,
      priceWithTax: 120 + i,
      productAssetId: '',
      productAssetPreview: '',
      facetIds: [],
      facetValueIds: [],
      collectionIds: [],
      collectionNames: [],
    };
  });
}

function percentile(values: number[], p: number) {
  return values.sort((a, b) => a - b)[Math.ceil((values.length * p) / 100) - 1];
}

function heap() {
  if (!global.gc) throw new Error('Run with --expose-gc');
  global.gc();
  return process.memoryUsage().heapUsed;
}

async function measure(scenario: Scenario, size: number) {
  const engine =
    scenario === 'baseline' ? new BaselineEngine() : new MinisearchEngine();
  registerInitializer('sqljs', new SqljsInitializer('__data__'));
  const { server, shopClient } = createTestEnvironment(
    mergeConfig(testConfig, {
      apiOptions: { port: 3052 },
      plugins: [
        BetterSearchPlugin.init({
          searchEngine: engine,
          maxLogsPerChannel: false,
          isEnabled: () => false,
        }),
      ],
    }),
  );
  await server.init({ initialData: { ...initialData, collections: [] } });
  try {
    const ctx = await server.app
      .get(RequestContextService)
      .create({ apiType: 'shop', channelOrToken: 'e2e-default-channel' });
    const docs = catalog(size);
    const fields = ['productName', 'slug', 'description'];
    const create = async () => {
      const start = performance.now();
      const index = await engine.createIndex(ctx, docs, fields);
      return {
        ms: performance.now() - start,
        data: engine.serializeIndex(index),
      };
    };
    await engine.createIndex(ctx, docs.slice(0, 1000), fields);
    const builds: number[] = [];
    let data = '';
    for (let i = 0; i < 3; i++) {
      heap();
      const result = await create();
      builds.push(result.ms);
      data = result.data;
    }
    await server.app
      .get(TransactionalConnection)
      .getRepository(BetterSearchIndex)
      .save({ id: createIndexKey(ctx), data });
    const before = heap();
    const loadStart = performance.now();
    const index = engine.deserializeIndex(data);
    const loadMs = performance.now() - loadStart;
    const heapBytes = heap() - before;
    const updates = docs.slice(-50);
    const updateStart = performance.now();
    await engine.updateDocuments(ctx, index, updates);
    const updateMs = performance.now() - updateStart;
    const searches = await measureSearches(scenario, size, {
      engine: async (term) => {
        const items = await engine.search(ctx, index, term);
        return { items, totalItems: items.length };
      },
      shop: async (term) => {
        const { search } = await shopClient.query(SEARCH_QUERY, {
          input: { term, take: 10 },
        });
        return search;
      },
    });
    return {
      scenario,
      size,
      buildMs: percentile(builds, 50),
      bytes: Buffer.byteLength(data),
      heapBytes,
      loadMs,
      updateMs,
      ...searches,
    };
  } finally {
    await server.destroy();
  }
}

type Search = (
  term: string,
) => Promise<{ items: { productName: string }[]; totalItems: number }>;

function expectedResult(
  scenario: Scenario,
  term: string,
  expected: string | null,
) {
  if (scenario !== 'baseline') return expected;
  if (term === 'hardloop schoenen') return 'schoenen';
  if (term === 'appelbanaan' || term === 'mius') return null;
  return expected;
}

function isRelevant(
  expected: string | null,
  items: { productName: string }[],
  totalItems: number,
) {
  return expected
    ? items.slice(0, 10).some((item) => item.productName.includes(expected))
    : totalItems === 0;
}

function shuffled<T>(cases: T[], seed: number) {
  const order = cases.slice();
  for (let i = order.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

async function measureSearches(
  scenario: Scenario,
  size: number,
  paths: Record<string, Search>,
) {
  const samples: Record<string, number[]> = {};
  const counts: Record<string, number> = {};
  const errors = new Set<string>();
  const loopP95Ms: Record<string, number> = {};
  const cases = Object.entries(queries).flatMap(([category, entries]) =>
    entries.map(([term, expected]) => ({
      category,
      term,
      expected: expectedResult(scenario, term, expected),
    })),
  );
  const repetitions = size === 10000 ? 150 : 10;
  async function runRound(path: string, search: Search, round: number) {
    for (const { category, term, expected } of shuffled(cases, round)) {
      const start = performance.now();
      const { items, totalItems } = await search(term);
      const elapsed = performance.now() - start;
      if (round < 0) continue;
      const key = `${path}.${category}`;
      samples[key] ??= [];
      samples[key].push(elapsed);
      counts[`${path}.${term}`] = totalItems;
      if (!isRelevant(expected, items, totalItems)) {
        errors.add(`${path}: ${term} expected ${expected ?? 'no results'}`);
      }
    }
    await setImmediate();
  }
  for (const [path, search] of Object.entries(paths)) {
    heap();
    for (let i = -5; i < 0; i++) await runRound(path, search, i);
    const loop = monitorEventLoopDelay({ resolution: 1 });
    loop.enable();
    for (let i = 0; i < repetitions; i++) await runRound(path, search, i);
    loop.disable();
    loopP95Ms[path] = loop.percentile(95) / 1e6;
  }
  const latency = Object.fromEntries(
    Object.entries(samples).map(([key, values]) => [
      key,
      {
        p50: percentile(values, 50),
        p95: percentile(values, 95),
        p99: percentile(values, 99),
      },
    ]),
  );
  return {
    loopP95Ms,
    counts,
    errors: [...errors],
    latency,
  };
}

type Report = Awaited<ReturnType<typeof measure>>;
function run(scenario: Scenario, size: number) {
  return new Promise<Report>((resolve, reject) => {
    const child = fork(__filename, [scenario, String(size)]);
    let report: Report;
    child.once('message', (result: Report) => {
      report = result;
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 && report
        ? resolve(report)
        : reject(new Error(`${scenario} exited ${code}`)),
    );
  });
}

function compare(base: Report, custom: Report) {
  function budget(metric: string, value: number, limit: number) {
    const ok = value <= limit;
    console.log(
      `${ok ? 'PASS' : 'FAIL'} ${metric}: ${value.toFixed(3)} / ${limit.toFixed(3)}`,
    );
    if (!ok) process.exitCode = 1;
  }
  budget('heapBytes', custom.heapBytes, base.heapBytes * 1.2);
  budget('buildMs', custom.buildMs, base.buildMs * 1.25);
  for (const [key, { p95 }] of Object.entries(base.latency)) {
    const fraction = /\.(exact|short|prefix)$/.test(key) ? 0.1 : 0.2;
    budget(
      `${key} P95 ms`,
      custom.latency[key].p95,
      p95 + Math.max(1, p95 * fraction),
    );
  }
}

function scenarios(scenario: string): Scenario[] {
  if (!scenario || scenario === 'both') return ['baseline', 'customized'];
  if (scenario === 'baseline' || scenario === 'customized') return [scenario];
  throw new Error(
    'Expected baseline, customized or both and optional variant count',
  );
}

async function main() {
  const [scenario, size] = process.argv.slice(2);
  if (process.send) {
    process.send(await measure(scenario as Scenario, Number(size)));
    return;
  }
  const order = scenarios(scenario);
  for (const count of size ? [Number(size)] : [1000, 10000, 50000]) {
    const results: Partial<Record<Scenario, Report>> = {};
    for (const name of order) {
      const report = await run(name, count);
      results[name] = report;
      console.log(JSON.stringify(report));
      if (report.errors.length) process.exitCode = 1;
    }
    if (count === 10000 && results.baseline && results.customized)
      compare(results.baseline, results.customized);
    order.reverse();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
