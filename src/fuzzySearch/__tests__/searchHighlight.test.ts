import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { queryTerms, matchesAllTerms, findTermRanges } from '../searchHighlight';

describe('fuzzy search matching', () => {
    const lines = [
        'http://bit.ly/jkitchin-calendar  monthly view',
        'http://bit.ly/jkitchin-week weekly view',
        'unrelated line',
    ];

    it('matches space-separated terms in any order', () => {
        const terms = queryTerms('bit view');
        expect(lines.filter(l => matchesAllTerms(l, terms))).toEqual(lines.slice(0, 2));
        expect(lines.filter(l => matchesAllTerms(l, queryTerms('VIEW Bit')))).toHaveLength(2);
    });

    it('finds every occurrence of each term, case-insensitive', () => {
        const text = 'http://bit.ly/jkitchin-week weekly view';
        const ranges = findTermRanges(text, queryTerms('week VIEW'));
        expect(ranges.map(([s, e]) => text.slice(s, e))).toEqual(['week', 'week', 'view']);
    });

    it('merges overlapping term ranges', () => {
        expect(findTermRanges('abcdef', ['abc', 'bcd'])).toEqual([[0, 4]]);
        expect(findTermRanges('aaaa', ['aa'])).toEqual([[0, 4]]);
    });

    it('returns nothing for empty queries', () => {
        expect(queryTerms('   ')).toEqual([]);
        expect(findTermRanges('anything', [])).toEqual([]);
    });
});
