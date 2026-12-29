import MiniSearch, { Query, SearchOptions, SearchResult } from 'minisearch';
import type { SearchDocument } from '../types';

const tokenize: (term: string) => string[] = MiniSearch.getDefault('tokenize');
const processTerm: (term: string) => string =
  MiniSearch.getDefault('processTerm');
const maxExpandedWords = 8;
const maxCompoundLength = 24;
const minPartLength = 3;

type Alternatives = Map<string, string[][]>;

export function searchProducts<T>(
  index: MiniSearch<T>,
  term: string,
  options: SearchOptions,
) {
  const combine = options.combineWith?.toLowerCase();
  if (options.fuzzy != null || combine === 'and_not') {
    return index.search(term, options);
  }
  const process = options.processTerm ?? processTerm;
  const words = (options.tokenize ?? tokenize)(term)
    .flatMap((word) => process(word))
    .filter((word): word is string => !!word);
  const unique = [...new Set(words)];
  const expanded = words.slice(0, maxExpandedWords);
  const alternatives: Alternatives = new Map(
    expanded.map((word) => [word, []]),
  );
  const corrections = correctionQueries(expanded, alternatives);
  const search = () =>
    index.search(
      {
        queries: [
          term,
          {
            queries: corrections,
            prefix: false,
            fuzzy: false,
            processTerm: (word) => word,
            tokenize: (word) => [word],
          },
        ],
        combineWith: 'OR',
      },
      {
        ...options,
        tokenize: () => words,
        processTerm: (word) => word,
      },
    );
  let hits = search();
  const missing = expanded.find(
    (word) =>
      word.length >= 8 &&
      word.length <= 16 &&
      !hits.some((hit) => matches(hit, word, alternatives)),
  );
  if (missing) {
    corrections.push(...twoEdits(missing, alternatives));
    hits = search();
  }
  const complete = (hit: SearchResult) => {
    for (const word of unique) {
      if (!matches(hit, word, alternatives)) return false;
    }
    return true;
  };
  const results = combine === 'and' ? hits.filter(complete) : hits;
  if (results.length < 2) return results;
  const normalized = term.trim().toLowerCase();
  if (
    unique.length === 1 &&
    results.every(
      (hit) => hit.terms.includes(unique[0]) && !exactName(hit, normalized),
    )
  )
    return results;
  boostMatches(results, normalized, unique, complete);
  return results.sort((a, b) => b.score - a.score);
}

export function typoLimit(word: string, position: number) {
  if (position >= maxExpandedWords || word.length < 4 || word.length > 64)
    return 0;
  return word.length < 8 ? 1 : 2;
}

function correctionQueries(
  words: string[],
  alternatives: Alternatives,
): Query[] {
  const queries: Query[] = [];
  for (const [i, word] of words.entries()) {
    if (word.length < minPartLength || word.length > maxCompoundLength)
      continue;
    const next = words[i + 1];
    if (
      next?.length >= minPartLength &&
      word.length + next.length <= maxCompoundLength
    ) {
      alternatives.get(word)?.push([word + next]);
      alternatives.get(next)?.push([word + next]);
      queries.push(word + next);
    }
    if (typoLimit(word, i) === 1) {
      for (const swap of swaps(word)) {
        alternatives.get(word)?.push([swap]);
        queries.push(swap);
      }
    }
    for (let j = minPartLength; j <= word.length - minPartLength; j++) {
      const parts = [word.slice(0, j), word.slice(j)];
      alternatives.get(word)?.push(parts);
      queries.push({ queries: parts, combineWith: 'AND' });
    }
  }
  return queries;
}

function twoEdits(word: string, alternatives: Alternatives): Query[] {
  const single = [...swaps(word)];
  const double = new Set(single.flatMap((swap) => [...swaps(swap)]));
  double.delete(word);
  for (const variant of [...single, ...double])
    alternatives.get(word)?.push([variant]);
  return [{ queries: single, fuzzy: 1 }, ...double];
}

function* swaps(word: string) {
  for (let i = 1; i < word.length; i++) {
    if (word[i - 1] !== word[i])
      yield word.slice(0, i - 1) + word[i] + word[i - 1] + word.slice(i + 1);
  }
}

function matches(hit: SearchResult, word: string, alternatives: Alternatives) {
  if (hit.queryTerms.includes(word)) return true;
  for (const parts of alternatives.get(word) ?? []) {
    if (
      hit.queryTerms.includes(parts[0]) &&
      (parts.length === 1 || hit.queryTerms.includes(parts[1]))
    )
      return true;
  }
  return false;
}

function boostMatches(
  hits: SearchResult[],
  term: string,
  words: string[],
  complete: (hit: SearchResult) => boolean,
) {
  const tier = hits[0].score + 1;
  const onlyCorrections =
    words.length === 1 &&
    !hits.some((hit) => hit.terms.some((t) => t.startsWith(words[0])));
  if (onlyCorrections) return preferCommonCorrections(hits);
  for (const hit of hits) {
    if (exactName(hit, term)) hit.score += 3 * tier;
    else if (words.every((word) => hit.terms.includes(word)))
      hit.score += 2 * tier;
    else if (words.length > 1 && complete(hit)) hit.score += tier;
  }
}

function exactName(hit: SearchResult, term: string) {
  const name = (hit.document as SearchDocument).productName;
  return (
    name.length === term.length &&
    name.toLowerCase() === term &&
    hit.terms.some((t) => hit.match[t].includes('productName'))
  );
}

function preferCommonCorrections(hits: SearchResult[]) {
  const counts = new Map<string, number>();
  for (const hit of hits) {
    for (const t of hit.terms) counts.set(t, (counts.get(t) ?? 0) + 1);
    if (counts.size > 32) return;
  }
  if (counts.size < 2) return;
  for (const hit of hits) {
    if (hit.terms.length === 1)
      hit.score *= Math.sqrt(counts.get(hit.terms[0]) ?? 1);
  }
}
