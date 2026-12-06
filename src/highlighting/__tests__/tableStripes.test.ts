import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { stripedTableRows } from '../blockDecorations';

describe('stripedTableRows', () => {
    it('stripes every other data row, restarting after each rule', () => {
        const rows = [
            '| Name | Value |',
            '|------+-------|',
            '| a    |     1 |',
            '| b    |     2 |',
            '| c    |     3 |',
            '| d    |     4 |',
            '|------+-------|',
            '| sum  |    10 |',
            '| mean |   2.5 |',
        ];
        expect(stripedTableRows(rows)).toEqual([false, false, false, true, false, true, false, false, true]);
    });

    it('stripes a table without rules from its second row', () => {
        expect(stripedTableRows(['| 1 |', '| 2 |', '| 3 |', '| 4 |'])).toEqual([false, true, false, true]);
    });

    it('never stripes rules, indented or not', () => {
        expect(stripedTableRows(['  |---|', '  | x |', '  |---|'])).toEqual([false, false, false]);
    });
});
