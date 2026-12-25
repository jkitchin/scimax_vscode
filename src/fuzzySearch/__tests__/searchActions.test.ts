import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { matchingLines, phraseMatches, replacePhrase, termMatches } from '../searchActions';

const lines = [
    'Foo bar baz',
    'nothing here',
    'bar then foo, FOO again',
    '',
];

describe('C-s search actions', () => {
    it('uses the trimmed query as the replace phrase', () => {
        expect(replacePhrase('  foo bar ')).toBe('foo bar');
        expect(replacePhrase('   ')).toBe('');
    });

    it('finds every phrase occurrence, case-insensitive', () => {
        expect(phraseMatches(lines, 'foo')).toEqual([
            [0, 0, 3], [2, 9, 12], [2, 14, 17],
        ]);
        expect(phraseMatches(lines, 'foo bar')).toEqual([[0, 0, 7]]);
        expect(phraseMatches(lines, '')).toEqual([]);
    });

    it('treats the phrase literally, not as a regex', () => {
        expect(phraseMatches(['a.b axb'], 'a.b')).toEqual([[0, 0, 3]]);
    });

    it('marks every term on lines that contain all terms', () => {
        expect(termMatches(lines, 'bar foo')).toEqual([
            [0, 0, 3], [0, 4, 7],
            [2, 0, 3], [2, 9, 12], [2, 14, 17],
        ]);
        // "baz" only on line 0, so line 2 is out
        expect(termMatches(lines, 'baz foo')).toEqual([[0, 0, 3], [0, 8, 11]]);
    });

    it('lists the lines the search shows', () => {
        expect(matchingLines(lines, 'foo')).toEqual([0, 2]);
        expect(matchingLines(lines, 'here nothing')).toEqual([1]);
        expect(matchingLines(lines, '  ')).toEqual([]);
    });
});
