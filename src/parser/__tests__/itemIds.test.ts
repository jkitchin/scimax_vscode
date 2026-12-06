import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({
    window: { createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} }) },
    workspace: { getConfiguration: () => ({ get: () => undefined }) },
}));

import {
    CROCKFORD_ALPHABET,
    DEFAULT_ITEM_KINDS,
    collectItemIds,
    exportItemLink,
    findItemLinks,
    findItemRecord,
    generateItemId,
    isValidItemId,
    itemIdPropertyValue,
    itemKindOf,
    itemLinkAt,
    itemQrPayload,
    labelSheetHtml,
    normalizeItemKinds,
} from '../itemIds';
import { parseOrg } from '../orgParserUnified';
import { exportToHtml } from '../orgExportHtml';
import { exportToLatex } from '../orgExportLatex';

describe('generateItemId', () => {
    it('makes PREFIX-XXXXXX from Crockford base32', () => {
        const id = generateItemId('s');
        expect(id).toMatch(/^S-[0-9A-HJKMNP-TV-Z]{6}$/);
        expect(isValidItemId(id)).toBe(true);
    });

    it('maps each byte mod 32 onto the alphabet', () => {
        const bytes = () => Uint8Array.from([0, 31, 32, 255, 18, 10]);
        expect(generateItemId('INST', 6, bytes)).toBe(`INST-${'0Z0ZJA'}`);
        expect(CROCKFORD_ALPHABET).not.toMatch(/[ILOU]/);
    });

    it('honours the length and rejects bad prefixes and lengths', () => {
        expect(generateItemId('R', 10)).toMatch(/^R-.{10}$/);
        expect(() => generateItemId('1X')).toThrow(/prefix/);
        expect(() => generateItemId('A-B')).toThrow(/prefix/);
        expect(() => generateItemId('S', 3)).toThrow(/length/);
    });

    it('does not repeat in practice', () => {
        const ids = new Set(Array.from({ length: 2000 }, () => generateItemId('S')));
        expect(ids.size).toBe(2000);
    });
});

describe('kinds', () => {
    it('keeps valid entries, upper-cases prefixes and drops repeats', () => {
        expect(normalizeItemKinds([
            { name: 'Sample', prefix: 's' },
            { name: 'Dup', prefix: 'S' },
            { name: 'Bad', prefix: '9x' },
            { name: '', prefix: 'Q' },
            { name: 'Cell line', prefix: 'CL' },
        ])).toEqual([{ name: 'Sample', prefix: 'S' }, { name: 'Cell line', prefix: 'CL' }]);
    });

    it('falls back to the defaults', () => {
        expect(normalizeItemKinds(undefined)).toEqual(DEFAULT_ITEM_KINDS);
        expect(normalizeItemKinds([{ name: 'x' }])).toEqual(DEFAULT_ITEM_KINDS);
    });

    it('finds the kind from the prefix', () => {
        expect(itemKindOf('INST-4M0ZQ2', DEFAULT_ITEM_KINDS)?.name).toBe('Instrument');
        expect(itemKindOf('s-123456', DEFAULT_ITEM_KINDS)?.name).toBe('Sample');
        expect(itemKindOf('X-123456', DEFAULT_ITEM_KINDS)).toBeUndefined();
        expect(itemKindOf('NODASH', DEFAULT_ITEM_KINDS)).toBeUndefined();
    });
});

describe('item links', () => {
    it('finds bracket links with and without descriptions', () => {
        const line = 'Used [[item:S-7K3QX9]] and [[item:R-0A1B2C][the buffer]].';
        expect(findItemLinks(line)).toEqual([
            { start: 5, end: 22, id: 'S-7K3QX9', description: undefined, bracket: true },
            { start: 27, end: 56, id: 'R-0A1B2C', description: 'the buffer', bracket: true },
        ]);
    });

    it('finds bare links, leaving out trailing punctuation', () => {
        const links = findItemLinks('see item:S-7K3QX9. Also (item:INST-1).');
        expect(links.map(l => l.id)).toEqual(['S-7K3QX9', 'INST-1']);
        expect(links.every(l => !l.bracket)).toBe(true);
    });

    it('does not match mid-word or inside a bracket link twice', () => {
        expect(findItemLinks('lineitem:S-1')).toEqual([]);
        expect(findItemLinks('[[item:S-1]]')).toHaveLength(1);
    });

    it('locates the link at a column', () => {
        const line = 'x [[item:S-1]] y';
        expect(itemLinkAt(line, 0)).toBeUndefined();
        expect(itemLinkAt(line, 2)?.id).toBe('S-1');
        expect(itemLinkAt(line, 14)?.id).toBe('S-1');
        expect(itemLinkAt(line, 15)).toBeUndefined();
    });

    it('collects IDs from links and properties', () => {
        const text = '* Buffer\n:PROPERTIES:\n:ITEM_ID: R-0A1B2C\n:END:\nMade from [[item:S-1]] and item:S-1 and item:S-2';
        expect(collectItemIds(text)).toEqual(['R-0A1B2C', 'S-1', 'S-2']);
        expect(itemIdPropertyValue('  :item_id:  S-9  ')).toBe('S-9');
        expect(itemIdPropertyValue(':ITEM_ID: bad id')).toBeUndefined();
    });
});

describe('findItemRecord', () => {
    const text = [
        '* Samples',
        '** TODO [#A] Wafer 12 :si:batch2:',
        ':PROPERTIES:',
        ':ITEM_ID: S-7K3QX9',
        ':ITEM_KIND: Sample',
        ':END:',
        '* Other',
    ].join('\n');

    it('finds the heading and its bare title, ignoring case of the ID', () => {
        expect(findItemRecord(text, 's-7k3qx9')).toEqual({ headingLine: 1, title: 'Wafer 12' });
        expect(findItemRecord(text, 'S-NOPE00')).toBeUndefined();
    });
});

describe('QR payload', () => {
    it('is the bare ID by default', () => {
        expect(itemQrPayload('S-1')).toBe('S-1');
        expect(itemQrPayload('S-1', '  ')).toBe('S-1');
        expect(itemQrPayload('S-1', 'no placeholder')).toBe('S-1');
    });

    it('fills in a template, encoding the ID in a URL', () => {
        expect(itemQrPayload('S-1', 'LAB:{id}')).toBe('LAB:S-1');
        expect(itemQrPayload('S.1', 'https://lab.example.org/i/{id}?q={id}')).toBe('https://lab.example.org/i/S.1?q=S.1');
        expect(itemQrPayload('A&B', 'Item {id}')).toBe('Item A&B');
    });
});

describe('export', () => {
    it('renders the ID in monospace, or the description', () => {
        expect(exportItemLink('S-1', undefined, 'html')).toBe('<span class="item-id" data-item-id="S-1"><code>S-1</code></span>');
        expect(exportItemLink('S_1', undefined, 'latex')).toBe('\\texttt{S\\_1}');
        expect(exportItemLink('S-1', 'wafer', 'text')).toBe('wafer');
    });

    it('goes through the HTML and LaTeX exporters', () => {
        const doc = parseOrg('Used [[item:S-7K3QX9]] and [[item:R-1][buffer]] and item:INST-2.\n');
        const html = exportToHtml(doc, {});
        expect(html).toContain('<code>S-7K3QX9</code>');
        expect(html).toContain('data-item-id="R-1">buffer</span>');
        expect(html).toContain('<code>INST-2</code></span>.');
        expect(html).not.toContain('href="item:');
        const latex = exportToLatex(doc, {});
        expect(latex).toContain('\\texttt{S-7K3QX9}');
        expect(latex).toContain('buffer');
    });
});

describe('labelSheetHtml', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

    it('lays out one label per ID and copy, escaping text', () => {
        const html = labelSheetHtml([
            { id: 'S-1', title: 'Wafer <12>', qrSvg: svg },
            { id: 'S-2', qrSvg: svg },
        ], { widthMm: 40, heightMm: 20, copies: 2 });
        expect(html.match(/class="label"/g)).toHaveLength(4);
        expect(html).toContain('Wafer &lt;12&gt;');
        expect(html).toContain('width: 40mm; height: 20mm');
        expect(html).toContain('data:image/svg+xml;base64,');
        expect(html).toContain('4 labels');
        expect(html).not.toContain('window.print');
    });

    it('can open the print dialog and clamps silly sizes', () => {
        const html = labelSheetHtml([{ id: 'S-1', qrSvg: svg }], { widthMm: 1, heightMm: 1e6, autoPrint: true });
        expect(html).toContain('window.print()');
        expect(html).toContain('width: 10mm; height: 200mm');
    });
});
