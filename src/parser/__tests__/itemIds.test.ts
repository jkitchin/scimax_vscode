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
    itemRecordsInText,
    duplicateItemRecords,
    findItemMentions,
    extractItemId,
    itemRecordsOrgText,
    batchTitle,
    LABEL_LAYOUTS,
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
        expect(findItemRecord(text, 's-7k3qx9')).toEqual({
            headingLine: 1, title: 'Wafer 12', properties: { ITEM_ID: 'S-7K3QX9', ITEM_KIND: 'Sample' },
        });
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
        expect(html).toContain('width: 8mm; height: 200mm');
    });
});

describe('itemRecordsInText', () => {
    const text = [
        '#+TITLE: x',
        ':ITEM_ID: S-NOHEAD',
        '* Stock :chem:',
        ':PROPERTIES:',
        ':ITEM_ID:   R-AAAA11',
        ':OWNER: JK',
        ':END:',
        ':ITEM_ID: S-NOTINDRAWER',
        '** Aliquot 1',
        '  :PROPERTIES:',
        '  :item_id: R-AAAA12',
        '  :END:',
        '** Bad id',
        ':PROPERTIES:',
        ':ITEM_ID: not valid!',
        ':END:',
        '* Copy of stock',
        ':PROPERTIES:',
        ':ITEM_ID: r-aaaa11',
        ':END:',
    ].join('\n');

    it('reads records from property drawers only, with their headings', () => {
        const records = itemRecordsInText(text);
        expect(records.map(r => [r.id, r.headingLine, r.level, r.title])).toEqual([
            ['R-AAAA11', 2, 1, 'Stock'],
            ['R-AAAA12', 8, 2, 'Aliquot 1'],
            ['r-aaaa11', 16, 1, 'Copy of stock'],
        ]);
        expect(records[0].properties.OWNER).toBe('JK');
        expect(records[0].idLine).toBe(4);
        expect(text.split('\n')[4].slice(records[0].idStart)).toBe('R-AAAA11');
    });

    it('finds duplicates ignoring case', () => {
        expect(duplicateItemRecords(text).map(r => r.headingLine)).toEqual([2, 16]);
    });
});

describe('findItemMentions', () => {
    it('finds links to one ID with the heading they are under', () => {
        const text = [
            'Intro uses item:S-1.',
            '* Run 1',
            'Used [[item:s-1][wafer]] and [[item:S-12]].',
            '## Markdown heading',
            '- item:S-1 again',
        ].join('\n');
        expect(findItemMentions(text, 'S-1').map(m => [m.line, m.heading])).toEqual([
            [0, undefined], [2, 'Run 1'], [4, 'Markdown heading'],
        ]);
    });
});

describe('extractItemId', () => {
    it('reads bare IDs, links and item: text', () => {
        expect(extractItemId('  S-7K3QX9\n')).toBe('S-7K3QX9');
        expect(extractItemId('item:S-7K3QX9')).toBe('S-7K3QX9');
        expect(extractItemId('see [[item:R-1][x]]')).toBe('R-1');
        expect(extractItemId('')).toBeUndefined();
        expect(extractItemId('hello world')).toBeUndefined();
    });

    it('undoes the QR template', () => {
        const t = 'https://lab.example.org/items/{id}?src=qr';
        expect(extractItemId('https://lab.example.org/items/S-7K3QX9?src=qr', t)).toBe('S-7K3QX9');
        expect(extractItemId('HTTPS://LAB.EXAMPLE.ORG/items/S-7K3QX9', 'https://lab.example.org/items/{id}')).toBe('S-7K3QX9');
        expect(extractItemId('LAB:S-1;', 'LAB:{id};')).toBe('S-1');
        expect(extractItemId('https://lab.example.org/x/S%2E1', 'https://lab.example.org/x/{id}')).toBe('S.1');
    });

    it('falls back to an ID-shaped part of other text', () => {
        expect(extractItemId('https://other.example/q?item=INST-4M0ZQ2', 'https://lab/{id}')).toBe('INST-4M0ZQ2');
    });
});

describe('batches', () => {
    it('numbers titles with padding', () => {
        expect(batchTitle('Tube {n}', 3, 24, 'S-1')).toBe('Tube 03');
        expect(batchTitle('{id} wafer', 1, 5, 'S-1')).toBe('S-1 wafer');
        expect(batchTitle('Tube', 7, 100, 'S-1')).toBe('Tube 007');
        expect(batchTitle('', 1, 1, 'S-9')).toBe('S-9');
    });

    it('writes record headings that read back', () => {
        const text = itemRecordsOrgText(2, [
            { id: 'S-AAAA01', title: 'Tube 1', kind: 'Sample' },
            { id: 'S-AAAA02', title: 'Tube 2' },
        ]);
        expect(text).toBe('** Tube 1\n:PROPERTIES:\n:ITEM_ID: S-AAAA01\n:ITEM_KIND: Sample\n:END:\n'
            + '** Tube 2\n:PROPERTIES:\n:ITEM_ID: S-AAAA02\n:END:\n');
        expect(itemRecordsInText(text).map(r => [r.id, r.level, r.title])).toEqual([
            ['S-AAAA01', 2, 'Tube 1'], ['S-AAAA02', 2, 'Tube 2'],
        ]);
    });
});

describe('label layouts', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `S-${String(i).padStart(4, '0')}`, qrSvg: svg }));

    it('sheet presets fit their page', () => {
        for (const layout of Object.values(LABEL_LAYOUTS)) {
            if (layout.mode !== 'sheet') continue;
            const right = layout.marginLeftMm! + (layout.columns! - 1) * layout.pitchXMm! + layout.labelWidthMm!;
            const bottom = layout.marginTopMm! + (layout.rows! - 1) * layout.pitchYMm! + layout.labelHeightMm!;
            expect(right, layout.name).toBeLessThanOrEqual(layout.pageWidthMm!);
            expect(bottom, layout.name).toBeLessThanOrEqual(layout.pageHeightMm!);
        }
    });

    it('places labels on the grid, skipping used positions, across pages', () => {
        const html = labelSheetHtml(many(30), { layout: 'avery-5160', skip: 2 });
        expect(html.match(/class="page"/g)).toHaveLength(2);
        expect(html.match(/class="label"/g)).toHaveLength(30);
        // Third position: column 2, row 0.
        expect(html).toContain('left:144.46mm;top:12.7mm');
        expect(html).toContain('@page { size: 215.9mm 279.4mm; margin: 0; }');
    });

    it('roll puts one label on each label-sized page', () => {
        const html = labelSheetHtml(many(3), { layout: 'roll', widthMm: 30, heightMm: 15 });
        expect(html).toContain('@page { size: 30mm 15mm; margin: 0; }');
        expect(html.match(/class="label roll"/g)).toHaveLength(3);
    });

    it('stacks narrow labels and drops lines that do not fit', () => {
        const label = { id: 'S-1', title: 'Wafer', lines: ['JK', '2026-12-06'], qrSvg: svg };
        const tube = labelSheetHtml([label], { widthMm: 12, heightMm: 12 });
        expect(tube).toContain('flex-direction: column');
        expect(tube).not.toContain('Wafer');
        const wide = labelSheetHtml([label], { widthMm: 60, heightMm: 30 });
        expect(wide).toContain('flex-direction: row');
        expect(wide).toContain('<div class="title">Wafer</div><div class="line">JK</div><div class="line">2026-12-06</div>');
        const short = labelSheetHtml([label], { layout: 'roll', widthMm: 40, heightMm: 8 });
        expect(short).toContain('JK');
        expect(short).not.toContain('2026-12-06');
    });

    it('falls back to flow for an unknown layout', () => {
        expect(labelSheetHtml(many(1), { layout: 'nope' })).toContain('class="sheet"');
    });
});
