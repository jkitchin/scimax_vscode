/**
 * Pure helpers for the M-o actions of the C-s line search.
 * Pure functions on line text, so they can be unit tested.
 */
import { findTermRanges, matchesAllTerms, queryTerms } from './searchHighlight';

/** A match on one line: [line, start, end), character offsets. */
export type LineMatch = [number, number, number];

/**
 * The phrase that find & replace acts on: the whole query, trimmed,
 * with runs of whitespace kept as typed (so "foo  bar" stays as is).
 */
export function replacePhrase(query: string): string {
    return query.trim();
}

/**
 * Every occurrence of phrase in lines, case-insensitive and literal.
 */
export function phraseMatches(lines: string[], phrase: string): LineMatch[] {
    const needle = phrase.toLowerCase();
    if (needle.length === 0) return [];
    const matches: LineMatch[] = [];
    lines.forEach((text, line) => {
        for (const [s, e] of findTermRanges(text, [needle])) {
            matches.push([line, s, e]);
        }
    });
    return matches;
}

/**
 * Every occurrence of every query term, on the lines that contain all terms
 * (the lines the search shows). Overlapping terms merge into one range.
 */
export function termMatches(lines: string[], query: string): LineMatch[] {
    const terms = queryTerms(query);
    if (terms.length === 0) return [];
    const matches: LineMatch[] = [];
    lines.forEach((text, line) => {
        if (!matchesAllTerms(text, terms)) return;
        for (const [s, e] of findTermRanges(text, terms)) {
            matches.push([line, s, e]);
        }
    });
    return matches;
}

/** Line numbers that contain every term of the query. */
export function matchingLines(lines: string[], query: string): number[] {
    const terms = queryTerms(query);
    if (terms.length === 0) return [];
    const result: number[] = [];
    lines.forEach((text, line) => {
        if (matchesAllTerms(text, terms)) result.push(line);
    });
    return result;
}
