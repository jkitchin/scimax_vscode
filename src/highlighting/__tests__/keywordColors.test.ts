import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({
    SemanticTokensLegend: class {
        constructor(public tokenTypes: string[], public tokenModifiers: string[]) {}
    },
}));

import { keywordTokens } from '../keywordColors';
import { tokenTypeIndex } from '../semanticTokenProvider';

function found(text: string, languageId: string): Array<[string, string]> {
    const doc = { getText: () => text, languageId } as never;
    const names = new Map(['orgTodo', 'orgDone'].map(n => [tokenTypeIndex(n), n]));
    return keywordTokens(doc).map(t => [
        names.get(t.tokenType) ?? 'other',
        text.split('\n')[t.line].slice(t.startChar, t.startChar + t.length),
    ]);
}

describe('keywordTokens', () => {
    const md = [
        '<!-- #+TODO: REVIEW | ACCEPTED -->',
        '# TODO [#A] Write it :work:',
        '## [DONE] Old, see https://example.org',
        '### REVIEW Draft',
        '### ACCEPTED Paper',
        '```python',
        '# TODO a code comment',
        '```',
        '* TODO a list item',
    ].join('\n');

    it.each(['markdown', 'quarto'])('colours only the task keywords of %s headings', languageId => {
        expect(found(md, languageId)).toEqual([
            ['orgTodo', 'TODO'],
            ['orgDone', '[DONE]'],
            ['orgTodo', 'REVIEW'],
            ['orgDone', 'ACCEPTED'],
        ]);
    });

    it('still uses the org tokens in org files', () => {
        expect(found('* TODO Write\n* DONE Run', 'org').filter(([type]) => type !== 'other'))
            .toEqual([['orgTodo', 'TODO'], ['orgDone', 'DONE']]);
    });
});
