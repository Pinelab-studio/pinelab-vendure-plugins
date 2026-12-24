import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CacheService,
  ConfigService,
  PaginatedList,
  RequestContext,
  TransactionalConnection,
} from '@vendure/core';
import type { Repository } from 'typeorm';
import {
  SearchLogAggregate,
  SearchLogAggregateListOptions,
} from '../api/generated/graphql';
import { BETTER_SEARCH_PLUGIN_OPTIONS } from '../constants';
import { BetterSearchLog } from '../entities/better-search-log.entity';
import { BetterSearchOptions } from '../types';

type CachedAggregateList = {
  totalItems: number;
  items: Array<
    Omit<SearchLogAggregate, 'lastSearchedAt'> & { lastSearchedAt: string }
  >;
};

/** Restores DateTime values consistently after JSON cache serialization. */
function hydrate(
  result: CachedAggregateList,
): PaginatedList<SearchLogAggregate> {
  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      lastSearchedAt: new Date(item.lastSearchedAt),
    })),
  };
}

type Filter = Record<string, unknown>;
type BindValue = (operand: unknown) => string;
const fields = [
  'term',
  'searchCount',
  'lastSearchedAt',
  'resultCount',
  'languageCode',
];
const comparisons = new Map([
  ['eq', '='],
  ['notEq', '<>'],
  ['lt', '<'],
  ['lte', '<='],
  ['gt', '>'],
  ['gte', '>='],
  ['before', '<'],
  ['after', '>'],
]);

/** Canonicalizes list options for independent, deterministic cache keys. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value instanceof Date) return value.toISOString();
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

/** Separates pre-aggregation dates from post-aggregation filters; mixed OR has no unambiguous meaning. */
export function splitAggregateFilter(filter: Filter): [Filter, Filter] {
  const dates: Filter = {};
  const aggregates: Filter = {};
  for (const [key, value] of Object.entries(filter)) {
    if (value == null) continue;
    if (key === 'lastSearchedAt') {
      dates[key] = value;
      continue;
    }
    if (key !== '_and' && key !== '_or') {
      aggregates[key] = value;
      continue;
    }
    if (!Array.isArray(value)) throw new Error(`Invalid ${key} filter`);
    const [dateParts, aggregateParts] = splitAggregateGroup(key, value);
    if (dateParts.length) dates[key] = dateParts;
    if (aggregateParts.length || !value.length)
      aggregates[key] = aggregateParts;
  }
  return [dates, aggregates];
}

function splitAggregateGroup(
  key: '_and' | '_or',
  filters: Filter[],
): [Filter[], Filter[]] {
  const parts = filters.map(splitAggregateFilter);
  const dates = parts.map(([date]) => date);
  const aggregates = parts.map(([, aggregate]) => aggregate);
  const hasFilters = (filter: Filter) => Object.keys(filter).length > 0;
  if (key === '_and') {
    return [dates.filter(hasFilters), aggregates.filter(hasFilters)];
  }
  const hasDates = dates.some(hasFilters);
  const hasAggregates = aggregates.some(hasFilters);
  if (hasDates && hasAggregates) {
    throw new Error('Date and aggregate filters cannot be combined inside _or');
  }
  return [hasDates ? dates : [], hasAggregates ? aggregates : []];
}

/** Compiles allowlisted Vendure operators into parameterized SQL expressions. */
function compileAggregateFilters(
  repository: Repository<BetterSearchLog>,
  options: SearchLogAggregateListOptions,
) {
  const {
    driver,
    options: { type },
  } = repository.manager.connection;
  const [dateFilter, aggregateFilter] = splitAggregateFilter(
    options.filter ?? {},
  );
  let counter = 0;
  const parameters: Record<string, unknown> = {};
  const bind = (value: unknown) => {
    const name = `filter${counter++}`;
    parameters[name] = value;
    return `:${name}`;
  };
  const bindDate = (operand: unknown) => {
    if (operand == null) return bind(operand);
    if (!(operand instanceof Date) && typeof operand !== 'string') {
      throw new Error('Invalid aggregate date filter');
    }
    const timestamp = operand instanceof Date ? operand : new Date(operand);
    if (!Number.isFinite(timestamp.getTime())) {
      throw new Error('Invalid aggregate date filter');
    }
    return bind(
      driver.preparePersistentValue(
        timestamp,
        repository.metadata.findColumnWithPropertyName('createdAt')!,
      ),
    );
  };
  function compileOperator(
    column: string,
    operator: string,
    operand: unknown,
    parameter: BindValue,
  ): string {
    const comparison = comparisons.get(operator);
    if (comparison) return `${column} ${comparison} ${parameter(operand)}`;
    switch (operator) {
      case 'isNull':
        return `${column} IS ${operand ? '' : 'NOT '}NULL`;
      case 'between': {
        const range = operand as { start: unknown; end: unknown };
        return `${column} BETWEEN ${parameter(range.start)} AND ${parameter(range.end)}`;
      }
      case 'in':
      case 'notIn':
        return compileMembership(
          column,
          operand as unknown[],
          operator === 'notIn',
          parameter,
        );
      case 'regex':
      case 'contains':
      case 'notContains':
        return compileTextFilter(column, operator, operand, type, bind);
      default:
        throw new Error(`Unsupported aggregate operator: ${operator}`);
    }
  }

  function compile(
    filter: Filter,
    resolveColumn: (field: string) => string,
    parameter: BindValue,
  ): string {
    const clauses = Object.entries(filter).flatMap(([field, value]) => {
      if (field === '_and' || field === '_or') {
        const children = (value as Filter[]).map((child) =>
          compile(child, resolveColumn, parameter),
        );
        return compileLogicalGroup(field, children);
      }
      if (!fields.includes(field)) {
        throw new Error(`Unsupported aggregate filter: ${field}`);
      }
      const column = resolveColumn(field);
      return Object.entries(value as Filter)
        .filter(([, operand]) => operand != null)
        .map(([operator, operand]) =>
          compileOperator(column, operator, operand, parameter),
        );
    });
    const joiner = options.filterOperator === 'OR' ? ' OR ' : ' AND ';
    return clauses.length ? `(${clauses.join(joiner)})` : '1=1';
  }

  const dateSql = compile(dateFilter, () => 'log.createdAt', bindDate);
  const aggregateSql = compile(
    aggregateFilter,
    (field) => `aggregate.${driver.escape(field)}`,
    bind,
  );
  if (
    options.filterOperator === 'OR' &&
    Object.keys(dateFilter).length &&
    Object.keys(aggregateFilter).length
  ) {
    throw new Error(
      'Date and aggregate filters cannot be combined with filterOperator OR',
    );
  }
  return { dateSql, aggregateSql, parameters };
}

function compileLogicalGroup(operator: '_and' | '_or', children: string[]) {
  const isConjunction = operator === '_and';
  if (!children.length) return isConjunction ? '1=1' : '1=0';
  return `(${children.join(isConjunction ? ' AND ' : ' OR ')})`;
}

function compileMembership(
  column: string,
  items: unknown[],
  negated: boolean,
  bind: BindValue,
): string {
  if (!items.length) return negated ? '1=1' : '1=0';
  return `${column} ${negated ? 'NOT IN' : 'IN'} (${items.map(bind).join(', ')})`;
}

function compileTextFilter(
  column: string,
  operator: 'regex' | 'contains' | 'notContains',
  operand: unknown,
  database: string,
  bind: BindValue,
): string {
  if (operator === 'regex') {
    if (!['postgres', 'mysql', 'mariadb'].includes(database)) {
      throw new Error('Regex aggregate filters require PostgreSQL or MySQL');
    }
    return `${column} ${database === 'postgres' ? '~' : 'REGEXP'} ${bind(operand)}`;
  }
  if (typeof operand !== 'string') {
    throw new Error('Invalid aggregate string filter');
  }
  const pattern = `%${operand.replace(/[!%_]/g, '!$&')}%`;
  return `${column} ${operator === 'notContains' ? 'NOT LIKE' : 'LIKE'} ${bind(pattern)} ESCAPE '!'`;
}

/** Computes retained search statistics in SQL and caches complete list responses. */
@Injectable()
export class SearchLogAggregationService {
  /** Injects SQL access, the configured Vendure cache, list limits, and plugin options. */
  constructor(
    private connection: TransactionalConnection,
    private cache: CacheService,
    private config: ConfigService,
    @Inject(BETTER_SEARCH_PLUGIN_OPTIONS) private options: BetterSearchOptions,
  ) {}

  /** Returns active-channel term groups with standard list options. */
  async findAll(
    ctx: RequestContext,
    options: SearchLogAggregateListOptions = {},
  ): Promise<PaginatedList<SearchLogAggregate>> {
    const take =
      options.take ?? Math.min(10, this.config.apiOptions.adminListQueryLimit);
    const skip = options.skip ?? 0;
    if (
      !Number.isInteger(take) ||
      take < 0 ||
      take > this.config.apiOptions.adminListQueryLimit ||
      !Number.isInteger(skip) ||
      skip < 0
    ) {
      throw new Error('Invalid search aggregate pagination');
    }
    const ttl = this.options.searchLogAggregationCacheTtlSeconds ?? 60;
    const key = `better-search:aggregates:v1:${ctx.channelId}:${createHash(
      'sha256',
    )
      .update(JSON.stringify(canonical({ ...options, take, skip })))
      .digest('hex')}`;
    if (ttl) {
      const cached = await this.cache.get<CachedAggregateList>(key);
      if (cached) return hydrate(cached);
    }
    const result = await this.queryAggregates(ctx, options, take, skip);
    if (ttl) await this.cache.set(key, result, { ttl: ttl * 1000 });
    return hydrate(result);
  }

  private async queryAggregates(
    ctx: RequestContext,
    options: SearchLogAggregateListOptions,
    take: number,
    skip: number,
  ): Promise<CachedAggregateList> {
    const repository = this.connection.getRepository(ctx, BetterSearchLog);
    const {
      driver,
      options: { type },
    } = repository.manager.connection;
    const { dateSql, aggregateSql, parameters } = compileAggregateFilters(
      repository,
      options,
    );
    const term =
      type === 'mysql' || type === 'mariadb' ? 'BINARY log.term' : 'log.term';
    const ranked = repository
      .createQueryBuilder('log')
      .select('log.term', 'term')
      .addSelect('log.resultCount', 'resultCount')
      .addSelect('log.languageCode', 'languageCode')
      .addSelect('log.createdAt', 'lastSearchedAt')
      .addSelect(`COUNT(*) OVER (PARTITION BY ${term})`, 'searchCount')
      .addSelect(
        `ROW_NUMBER() OVER (PARTITION BY ${term} ORDER BY log.createdAt DESC, log.id DESC)`,
        'rank',
      )
      .where('log.channelId = :channelId', { channelId: ctx.channelId })
      .andWhere(dateSql)
      .setParameters(parameters);
    const query = repository.manager
      .createQueryBuilder()
      .select('aggregate.*')
      .from(`(${ranked.getQuery()})`, 'aggregate')
      .where(`aggregate.${driver.escape('rank')} = 1`)
      .andWhere(aggregateSql)
      .setParameters(ranked.getParameters());
    const count = await query
      .clone()
      .select('COUNT(*)', 'count')
      .getRawOne<{ count: string | number }>();
    const sort =
      options.sort && Object.values(options.sort).some((value) => value != null)
        ? options.sort
        : { searchCount: 'DESC' };
    for (const [field, direction] of Object.entries(sort)) {
      if (direction == null) continue;
      if (
        !fields.includes(field) ||
        !['ASC', 'DESC'].includes(direction as string)
      )
        throw new Error('Unsupported aggregate sort');
      query.addOrderBy(
        `aggregate.${driver.escape(field)}`,
        direction as 'ASC' | 'DESC',
      );
    }
    query.addOrderBy(`aggregate.${driver.escape('term')}`, 'ASC');
    const rows =
      take === 0
        ? []
        : await query.offset(skip).limit(take).getRawMany<SearchLogAggregate>();
    return {
      totalItems: Number(count?.count ?? 0),
      items: rows.map((row) => ({
        term: row.term,
        languageCode: row.languageCode,
        id: createHash('sha256')
          .update(JSON.stringify([String(ctx.channelId), row.term]))
          .digest('hex'),
        searchCount: Number(row.searchCount),
        resultCount: Number(row.resultCount),
        lastSearchedAt: (
          driver.prepareHydratedValue(
            row.lastSearchedAt,
            repository.metadata.findColumnWithPropertyName('createdAt')!,
          ) as Date
        ).toISOString(),
      })),
    };
  }
}
