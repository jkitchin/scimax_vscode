import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({
    SemanticTokensLegend: class {
        constructor(public tokenTypes: string[], public tokenModifiers: string[]) {}
    },
}));

import {
    headingLevelFromStars,
    HEADING_TOKEN_TYPES,
    OrgSemanticTokenProvider,
    linkType,
    tokenTypeIndex,
} from '../semanticTokenProvider';

describe('headingLevelFromStars', () => {
    it('maps single star to level 1', () => {
        expect(headingLevelFromStars('*')).toBe(1);
    });

    it('maps double star to level 2', () => {
        expect(headingLevelFromStars('**')).toBe(2);
    });

    it('maps triple star to level 3', () => {
        expect(headingLevelFromStars('***')).toBe(3);
    });

    it('maps six stars to level 6', () => {
        expect(headingLevelFromStars('******')).toBe(6);
    });

    it('caps deeper levels at 6', () => {
        expect(headingLevelFromStars('*******')).toBe(6);
        expect(headingLevelFromStars('**********')).toBe(6);
    });
});

describe('HEADING_TOKEN_TYPES', () => {
    it('exposes one token type per level, indexed level-1', () => {
        expect(HEADING_TOKEN_TYPES).toEqual([
            'orgHeading1',
            'orgHeading2',
            'orgHeading3',
            'orgHeading4',
            'orgHeading5',
            'orgHeading6',
        ]);
    });

    it('looks up the right token type for each capped level', () => {
        for (const stars of ['*', '**', '***', '****', '*****', '******']) {
            const level = headingLevelFromStars(stars);
            expect(HEADING_TOKEN_TYPES[level - 1]).toBe(`orgHeading${stars.length}`);
        }
        // Beyond level 6, both 7-star and 8-star headings resolve to orgHeading6
        expect(HEADING_TOKEN_TYPES[headingLevelFromStars('*******') - 1]).toBe('orgHeading6');
        expect(HEADING_TOKEN_TYPES[headingLevelFromStars('********') - 1]).toBe('orgHeading6');
    });
});

describe('collectTokens (shared with the keyword colour decorations)', () => {
    it('finds TODO and done keywords and citations, sorted by position', () => {
        const text = [
            '* TODO Write the paper',
            '* DONE Run the calculations',
            'As shown in cite:smith-2020,jones-2021 and [[citep:doe-2019]].',
        ].join('\n');
        const doc = { getText: () => text, languageId: 'plaintext' } as never;
        const tokens = new OrgSemanticTokenProvider().collectTokens(doc);
        const of = (type: string) => tokens.filter(t => t.tokenType === tokenTypeIndex(type))
            .map(t => text.split('\n')[t.line].slice(t.startChar, t.startChar + t.length));
        expect(of('orgTodo')).toEqual(['TODO']);
        expect(of('orgDone')).toEqual(['DONE']);
        expect(of('orgCitation').join(' ')).toContain('smith-2020');
        expect(of('orgCitation').join(' ')).toContain('[[citep:doe-2019]]');
        const order = tokens.map(t => t.line * 1000 + t.startChar);
        expect(order).toEqual([...order].sort((a, b) => a - b));
    });
});

describe('links, cross-references and labels', () => {
    it('classifies bracket link targets', () => {
        expect(linkType('cite:smith-2020')).toBe('orgCitation');
        expect(linkType('citep:smith-2020')).toBe('orgCitation');
        expect(linkType('ref:fig-1')).toBe('orgRef');
        expect(linkType('eqref:eq-2')).toBe('orgRef');
        expect(linkType('Cref:tab-1')).toBe('orgRef');
        expect(linkType('label:fig-1')).toBe('orgLabel');
        expect(linkType('https://example.org')).toBe('orgLink');
        expect(linkType('file:notes.org')).toBe('orgLink');
        expect(linkType('references.org')).toBe('orgLink');
    });

    it('finds plain refs and labels, #+NAME: names, and each bracket link once', () => {
        const text = [
            'See ref:fig-1 and eqref:eq-2, defined at label:fig-1.',
            '#+NAME: fig-results',
            'Bracketed [[ref:tab-1]] and [[label:tab-1][the table]] and https://example.org/a-b.',
            'And [[https://example.org/inside]] once.',
        ].join('\n');
        const doc = { getText: () => text, languageId: 'plaintext' } as never;
        const tokens = new OrgSemanticTokenProvider().collectTokens(doc);
        const of = (type: string) => tokens.filter(t => t.tokenType === tokenTypeIndex(type))
            .map(t => text.split('\n')[t.line].slice(t.startChar, t.startChar + t.length));
        expect(of('orgRef')).toEqual(['ref:fig-1', 'eqref:eq-2', '[[ref:tab-1]]']);
        expect(of('orgLabel')).toEqual(['label:fig-1', 'fig-results', '[[label:tab-1][the table]]']);
        expect(of('orgLink')).toEqual(['https://example.org/a-b', '[[https://example.org/inside]]']);
    });
});
