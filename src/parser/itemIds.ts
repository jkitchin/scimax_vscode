/**
 * Item IDs: short identifiers for physical things in a lab (samples,
 * instruments, reagents, ...), written as `item:` links.
 *
 * An ID is a kind prefix, a hyphen and random Crockford base32 characters,
 * e.g. `S-7K3QX9` for a sample or `INST-4M0ZQ2` for an instrument. Crockford
 * base32 leaves out I, L, O and U, so an ID copied by hand from a label
 * cannot mix up 1/I/L or 0/O. Six random characters give about a billion
 * IDs per prefix, so people can generate them offline without coordinating.
 *
 * An item's record is the heading whose `:ITEM_ID:` property holds the ID
 * (and `:ITEM_KIND:` its kind). Links to it are `[[item:S-7K3QX9]]`,
 * `[[item:S-7K3QX9][label]]` or a bare `item:S-7K3QX9` in text.
 *
 * Everything here is free of VS Code so the CLI and tests can use it.
 */

import { randomBytes } from 'crypto';
import { escapeHtml, escapeLatex } from '../utils/escapeUtils';

/** Crockford base32 digits (no I, L, O, U). */
export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The heading property that names an item's record. */
export const ITEM_ID_PROPERTY = 'ITEM_ID';
/** The heading property that holds an item's kind. */
export const ITEM_KIND_PROPERTY = 'ITEM_KIND';

export const DEFAULT_ITEM_ID_LENGTH = 6;
/** QR payload template: `{id}` is replaced by the ID. */
export const DEFAULT_QR_TEMPLATE = '{id}';

/** A kind of item and the prefix of its IDs. */
export interface ItemKind {
    name: string;
    prefix: string;
}

export const DEFAULT_ITEM_KINDS: ItemKind[] = [
    { name: 'Sample', prefix: 'S' },
    { name: 'Reagent', prefix: 'R' },
    { name: 'Instrument', prefix: 'INST' },
];

/** A prefix: a letter, then letters or digits. */
const PREFIX_RE = /^[A-Za-z][A-Za-z0-9]*$/;

/**
 * What an item link's path may hold: a letter or digit, then letters,
 * digits, `.`, `_` or `-`, not ending in punctuation. Wider than what
 * generateItemId makes, so IDs from another system can be linked too.
 */
const ITEM_ID_BODY = '[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?';
const ITEM_ID_RE = new RegExp(`^${ITEM_ID_BODY}$`);

export function isValidItemPrefix(prefix: string): boolean {
    return PREFIX_RE.test(prefix);
}

export function isValidItemId(id: string): boolean {
    return ITEM_ID_RE.test(id);
}

/**
 * Usable kinds from a setting's value: entries with a name and a valid
 * prefix, first one winning for a repeated prefix. Falls back to the
 * defaults when none is usable.
 */
export function normalizeItemKinds(value: unknown): ItemKind[] {
    const kinds: ItemKind[] = [];
    if (Array.isArray(value)) {
        for (const entry of value) {
            const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
            const prefix = typeof entry?.prefix === 'string' ? entry.prefix.trim().toUpperCase() : '';
            if (!name || !isValidItemPrefix(prefix)) continue;
            if (kinds.some(k => k.prefix === prefix)) continue;
            kinds.push({ name, prefix });
        }
    }
    return kinds.length ? kinds : DEFAULT_ITEM_KINDS.map(k => ({ ...k }));
}

/** The kind whose prefix an ID starts with, if any. */
export function itemKindOf(id: string, kinds: ItemKind[]): ItemKind | undefined {
    const dash = id.indexOf('-');
    if (dash <= 0) return undefined;
    const prefix = id.slice(0, dash).toUpperCase();
    return kinds.find(k => k.prefix === prefix);
}

/**
 * A new random item ID, `PREFIX-XXXXXX`.
 * @param bytes source of random bytes (for tests); crypto.randomBytes by default
 */
export function generateItemId(
    prefix: string,
    length: number = DEFAULT_ITEM_ID_LENGTH,
    bytes: (n: number) => Uint8Array = randomBytes,
): string {
    if (!isValidItemPrefix(prefix)) {
        throw new Error(`Invalid item ID prefix "${prefix}": use a letter followed by letters or digits`);
    }
    if (!Number.isInteger(length) || length < 4 || length > 32) {
        throw new Error(`Invalid item ID length ${length}: use 4 to 32`);
    }
    // 256 is a multiple of 32, so taking each byte mod 32 is unbiased.
    const random = bytes(length);
    let body = '';
    for (let i = 0; i < length; i++) {
        body += CROCKFORD_ALPHABET[random[i] % 32];
    }
    return `${prefix.toUpperCase()}-${body}`;
}

/** The org link for an ID: `[[item:ID]]`. */
export function itemLink(id: string): string {
    return `[[item:${id}]]`;
}

/** What the QR code for an ID encodes: the template with `{id}` filled in. */
export function itemQrPayload(id: string, template: string = DEFAULT_QR_TEMPLATE): string {
    const t = template.trim() || DEFAULT_QR_TEMPLATE;
    if (!t.includes('{id}')) return id;
    // In a URL the ID goes in as a path or query value.
    const value = /^[a-z][a-z0-9+.-]*:/i.test(t) ? encodeURIComponent(id) : id;
    return t.split('{id}').join(value);
}

export interface ItemLinkMatch {
    /** Column of the link's first character */
    start: number;
    /** Column after the link's last character */
    end: number;
    id: string;
    /** The bracket link's description, if any */
    description?: string;
    /** True for `[[item:...]]`, false for a bare `item:...` */
    bracket: boolean;
}

const BRACKET_RE = new RegExp(`\\[\\[item:(${ITEM_ID_BODY})\\](?:\\[([^\\]]*)\\])?\\]`, 'g');
// A bare link starts at the line start or after whitespace or ( and ends
// before trailing punctuation (the ID body cannot end in . _ -).
const BARE_RE = new RegExp(`(?<![^\\s(])item:(${ITEM_ID_BODY})`, 'g');

/** Every item link on a line, in order. */
export function findItemLinks(line: string): ItemLinkMatch[] {
    const found: ItemLinkMatch[] = [];
    for (const m of line.matchAll(BRACKET_RE)) {
        found.push({
            start: m.index!,
            end: m.index! + m[0].length,
            id: m[1],
            description: m[2] || undefined,
            bracket: true,
        });
    }
    for (const m of line.matchAll(BARE_RE)) {
        const start = m.index!;
        if (found.some(f => start >= f.start && start < f.end)) continue;
        found.push({ start, end: start + m[0].length, id: m[1], bracket: false });
    }
    return found.sort((a, b) => a.start - b.start);
}

/** The item link covering `column` (cursor just after it counts), if any. */
export function itemLinkAt(line: string, column: number): ItemLinkMatch | undefined {
    return findItemLinks(line).find(m => column >= m.start && column <= m.end);
}

const ITEM_ID_PROPERTY_RE = /^\s*:ITEM_ID:\s+(\S+)\s*$/i;

/** The ID on an `:ITEM_ID:` property line, if the line is one. */
export function itemIdPropertyValue(line: string): string | undefined {
    const m = line.match(ITEM_ID_PROPERTY_RE);
    return m && isValidItemId(m[1]) ? m[1] : undefined;
}

/** Distinct item IDs in a text, in first-seen order: links and :ITEM_ID: properties. */
export function collectItemIds(text: string): string[] {
    const ids = new Set<string>();
    for (const line of text.split(/\r?\n/)) {
        const prop = itemIdPropertyValue(line);
        if (prop) ids.add(prop);
        for (const m of findItemLinks(line)) ids.add(m.id);
    }
    return [...ids];
}

export interface ItemRecordInText {
    id: string;
    /** 0-based line of the record's heading */
    headingLine: number;
    /** 0-based line of the `:ITEM_ID:` property */
    idLine: number;
    /** Column where the ID starts on that line */
    idStart: number;
    /** Heading level (number of stars) */
    level: number;
    /** The heading's title (stars, TODO keyword, priority and tags left out) */
    title: string;
    /** The heading's properties, keys upper-cased */
    properties: Record<string, string>;
}

/** Every item record (heading with a valid `:ITEM_ID:`) in an org text, in order. */
export function itemRecordsInText(text: string): ItemRecordInText[] {
    const lines = text.split(/\r?\n/);
    const records: ItemRecordInText[] = [];
    let heading: { line: number; level: number; title: string } | undefined;
    let props: Record<string, string> = {};
    let idLine = -1;
    let inDrawer = false;
    const finish = () => {
        const id = props[ITEM_ID_PROPERTY];
        if (heading && id && isValidItemId(id)) {
            const line = lines[idLine];
            records.push({
                id,
                headingLine: heading.line,
                idLine,
                idStart: line.indexOf(id, line.toUpperCase().indexOf(':ITEM_ID:') + 9),
                level: heading.level,
                title: heading.title,
                properties: props,
            });
        }
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const h = line.match(/^(\*+)\s+(.*)$/);
        if (h) {
            finish();
            heading = { line: i, level: h[1].length, title: headingTitle(h[2]) };
            props = {};
            idLine = -1;
            inDrawer = false;
            continue;
        }
        if (!heading) continue;
        if (/^\s*:PROPERTIES:\s*$/i.test(line)) { inDrawer = true; continue; }
        if (!inDrawer) continue;
        if (/^\s*:END:\s*$/i.test(line)) { inDrawer = false; continue; }
        const p = line.match(/^\s*:([^:\s]+):\s*(.*?)\s*$/);
        if (!p) continue;
        const key = p[1].toUpperCase();
        if (key in props) continue;
        props[key] = p[2];
        if (key === ITEM_ID_PROPERTY) idLine = i;
    }
    finish();
    return records;
}

export interface ItemRecordLocation {
    /** 0-based line of the record's heading */
    headingLine: number;
    /** The heading's title (stars, TODO keyword and tags left out) */
    title: string;
    /** The heading's properties, keys upper-cased */
    properties: Record<string, string>;
}

/** The heading in an org text whose `:ITEM_ID:` is `id` (case-insensitive). */
export function findItemRecord(text: string, id: string): ItemRecordLocation | undefined {
    const want = id.toLowerCase();
    const r = itemRecordsInText(text).find(rec => rec.id.toLowerCase() === want);
    return r && { headingLine: r.headingLine, title: r.title, properties: r.properties };
}

/** Records in a text that share an ID with another record in the same text. */
export function duplicateItemRecords(text: string): ItemRecordInText[] {
    const records = itemRecordsInText(text);
    const counts = new Map<string, number>();
    for (const r of records) counts.set(r.id.toLowerCase(), (counts.get(r.id.toLowerCase()) ?? 0) + 1);
    return records.filter(r => (counts.get(r.id.toLowerCase()) ?? 0) > 1);
}

export interface ItemMention {
    /** 0-based line */
    line: number;
    start: number;
    end: number;
    /** Title of the heading the mention is under, if any */
    heading?: string;
    /** The line's text, trimmed */
    text: string;
}

/** Links to `id` in a text (case-insensitive), with the heading each is under. */
export function findItemMentions(text: string, id: string): ItemMention[] {
    const want = id.toLowerCase();
    const mentions: ItemMention[] = [];
    let heading: string | undefined;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const h = line.match(/^(?:\*+|#{1,6})\s+(.*)$/);
        if (h) heading = headingTitle(h[1].replace(/\s+#+\s*$/, ''));
        if (!line.toLowerCase().includes(want)) continue;
        for (const m of findItemLinks(line)) {
            if (m.id.toLowerCase() !== want) continue;
            mentions.push({ line: i, start: m.start, end: m.end, heading, text: line.trim() });
        }
    }
    return mentions;
}

/**
 * The item ID in scanned or pasted text: the text a QR code holds (per the
 * template), an org link, `item:ID`, or a bare ID. Scanners sometimes add
 * whitespace or change case; IDs are matched case-insensitively elsewhere.
 */
export function extractItemId(text: string, template: string = DEFAULT_QR_TEMPLATE): string | undefined {
    const s = text.trim();
    if (!s) return undefined;
    const link = findItemLinks(s)[0];
    if (link) return link.id;
    const t = template.trim();
    if (t.includes('{id}') && t !== '{id}') {
        const [before, ...rest] = t.split('{id}');
        const after = rest.join('{id}');
        const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const isUrl = /^[a-z][a-z0-9+.-]*:/i.test(t);
        // Stop at the template's next literal character (or at /?# in a URL).
        const stop = after ? esc(after[0]) : isUrl ? '/?#' : '\\s';
        const m = s.match(new RegExp(`^${esc(before)}([^${stop}]+)`, 'i'));
        if (m) {
            let id = m[1];
            if (isUrl) {
                try { id = decodeURIComponent(id); } catch { /* keep as is */ }
            }
            if (isValidItemId(id)) return id;
        }
    }
    if (isValidItemId(s)) return s;
    // A URL or other text with an ID in it: the last PREFIX-XXXX looking part.
    const loose = [...s.matchAll(/(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]*-[0-9A-Za-z]{4,})(?![A-Za-z0-9])/g)];
    return loose.length ? loose[loose.length - 1][1] : undefined;
}

/**
 * Org text for new record headings at `level`, one per item, each with its
 * `:ITEM_ID:` and `:ITEM_KIND:`.
 */
export function itemRecordsOrgText(level: number, items: Array<{ id: string; title: string; kind?: string }>): string {
    const stars = '*'.repeat(Math.max(1, level));
    return items.map(item => [
        `${stars} ${item.title}`,
        ':PROPERTIES:',
        `:${ITEM_ID_PROPERTY}: ${item.id}`,
        ...(item.kind ? [`:${ITEM_KIND_PROPERTY}: ${item.kind}`] : []),
        ':END:',
    ].join('\n')).join('\n') + '\n';
}

/** A batch title: `{n}` is the 1-based number (zero-padded to the batch's width), `{id}` the ID. */
export function batchTitle(pattern: string, n: number, count: number, id: string): string {
    const num = String(n).padStart(String(count).length, '0');
    const p = pattern.trim() || '{id}';
    const filled = p.split('{n}').join(num).split('{id}').join(id);
    return p.includes('{n}') || p.includes('{id}') ? filled : `${filled} ${num}`;
}

/** A heading's title without TODO keyword, priority cookie or tags. */
export function headingTitle(rest: string): string {
    return rest
        .replace(/\s+:[\w@#%:-]+:\s*$/, '')
        .replace(/^(TODO|DONE|NEXT|WAITING|HOLD|CANCELLED|CANCELED|STARTED)\s+/, '')
        .replace(/^\[#[A-Z0-9]\]\s+/, '')
        .trim();
}

/** Export of an `item:` link: the ID in monospace (or the description). */
export function exportItemLink(
    id: string,
    description: string | undefined,
    backend: 'html' | 'latex' | 'text',
): string {
    const text = description || id;
    switch (backend) {
        case 'html':
            return `<span class="item-id" data-item-id="${escapeHtml(id)}">${description ? escapeHtml(text) : `<code>${escapeHtml(text)}</code>`}</span>`;
        case 'latex':
            return description ? escapeLatex(text) : `\\texttt{${escapeLatex(text)}}`;
        default:
            return text;
    }
}

export interface ItemLabel {
    id: string;
    /** Item name, printed under the ID */
    title?: string;
    /** Extra lines (e.g. `Owner: JK`), printed under the title */
    lines?: string[];
    /** The QR code as an SVG document */
    qrSvg: string;
}

/**
 * Where labels go on the paper. Sizes in mm. A sheet preset places labels
 * on a fixed grid on each page; `flow` lets them run across the page; `roll`
 * prints one label per page whose size is the label's (label printers).
 */
export interface LabelLayout {
    name: string;
    description: string;
    mode: 'flow' | 'roll' | 'sheet';
    /** Label size; for flow and roll, the width/height settings */
    labelWidthMm?: number;
    labelHeightMm?: number;
    pageWidthMm?: number;
    pageHeightMm?: number;
    columns?: number;
    rows?: number;
    marginTopMm?: number;
    marginLeftMm?: number;
    /** Distance from one label's left edge to the next one's */
    pitchXMm?: number;
    /** Distance from one label's top edge to the next one's */
    pitchYMm?: number;
}

const LETTER = { pageWidthMm: 215.9, pageHeightMm: 279.4 };
const A4 = { pageWidthMm: 210, pageHeightMm: 297 };

export const LABEL_LAYOUTS: Record<string, LabelLayout> = {
    flow: { name: 'flow', description: 'Labels of the set size, run across the page', mode: 'flow' },
    roll: { name: 'roll', description: 'One label per page, page = label size (label printers)', mode: 'roll' },
    'avery-5160': {
        name: 'avery-5160', description: 'Avery 5160 / 8160, Letter, 30 per sheet, 1" x 2-5/8"', mode: 'sheet', ...LETTER,
        labelWidthMm: 66.675, labelHeightMm: 25.4, columns: 3, rows: 10,
        marginTopMm: 12.7, marginLeftMm: 4.7625, pitchXMm: 69.85, pitchYMm: 25.4,
    },
    'avery-5167': {
        name: 'avery-5167', description: 'Avery 5167 / 8167, Letter, 80 per sheet, 1/2" x 1-3/4"', mode: 'sheet', ...LETTER,
        labelWidthMm: 44.45, labelHeightMm: 12.7, columns: 4, rows: 20,
        marginTopMm: 12.7, marginLeftMm: 7.62, pitchXMm: 52.3875, pitchYMm: 12.7,
    },
    'avery-l7160': {
        name: 'avery-l7160', description: 'Avery L7160, A4, 21 per sheet, 63.5 x 38.1 mm', mode: 'sheet', ...A4,
        labelWidthMm: 63.5, labelHeightMm: 38.1, columns: 3, rows: 7,
        marginTopMm: 15.15, marginLeftMm: 7.2, pitchXMm: 66.04, pitchYMm: 38.1,
    },
    'avery-l7651': {
        name: 'avery-l7651', description: 'Avery L7651, A4, 65 per sheet, 38.1 x 21.2 mm', mode: 'sheet', ...A4,
        labelWidthMm: 38.1, labelHeightMm: 21.2, columns: 5, rows: 13,
        marginTopMm: 10.7, marginLeftMm: 4.67, pitchXMm: 40.64, pitchYMm: 21.2,
    },
};

export interface LabelSheetOptions {
    /** A LABEL_LAYOUTS name (default flow) */
    layout?: string;
    /** Label width in mm, for flow and roll */
    widthMm?: number;
    /** Label height in mm, for flow and roll */
    heightMm?: number;
    /** Copies of each label */
    copies?: number;
    /** On a sheet, label positions to leave empty first (a partly used sheet) */
    skip?: number;
    /** Open the print dialog when the page loads */
    autoPrint?: boolean;
}

/**
 * A printable HTML page of labels: a QR code with the ID, name and extra
 * lines beside it (or under it, on a narrow label).
 */
export function labelSheetHtml(labels: ItemLabel[], options: LabelSheetOptions = {}): string {
    const layout = LABEL_LAYOUTS[options.layout ?? 'flow'] ?? LABEL_LAYOUTS.flow;
    const sheet = layout.mode === 'sheet';
    const w = sheet ? layout.labelWidthMm! : clampMm(options.widthMm, 50);
    const h = sheet ? layout.labelHeightMm! : clampMm(options.heightMm, 25);
    const copies = Math.max(1, Math.min(100, Math.floor(options.copies ?? 1)));
    // Narrow labels (tube tops, flags) stack the QR above the ID.
    const stacked = w < 1.6 * h;
    const qr = stacked ? Math.min(w - 2, h * 0.62) : Math.min(h - 2, w / 2);
    const idPt = round(Math.max(5, Math.min(14, (stacked ? h * 0.3 : h) / 3)));
    const smallPt = round(Math.max(4.5, Math.min(10, h / 4.5)));
    // Room for the title and extra lines: a short label shows the ID only.
    const textRoom = stacked ? 0 : Math.floor((h - 2 - idPt * 0.42) / (smallPt * 0.4));

    const cells: string[] = [];
    for (const label of labels) {
        const svg = `data:image/svg+xml;base64,${Buffer.from(label.qrSvg).toString('base64')}`;
        const extra = [label.title, ...(label.lines ?? [])].filter((x): x is string => !!x).slice(0, Math.max(0, textRoom));
        const cell = `<img class="qr" src="${svg}" alt="QR code for ${escapeHtml(label.id)}"><div class="text"><div class="id">${escapeHtml(label.id)}</div>${extra.map((t, i) => `<div class="${i === 0 && label.title ? 'title' : 'line'}">${escapeHtml(t)}</div>`).join('')}</div>`;
        for (let i = 0; i < copies; i++) cells.push(cell);
    }
    const count = cells.length;

    let body: string;
    let pageCss: string;
    if (sheet) {
        const perPage = layout.columns! * layout.rows!;
        const skip = Math.max(0, Math.min(perPage - 1, Math.floor(options.skip ?? 0)));
        const slots: string[] = [...Array(skip).fill(''), ...cells];
        const pages: string[] = [];
        for (let p = 0; p * perPage < slots.length; p++) {
            const onPage = slots.slice(p * perPage, (p + 1) * perPage);
            pages.push(`<div class="page">${onPage.map((c, i) => {
                if (!c) return '';
                const col = i % layout.columns!;
                const row = Math.floor(i / layout.columns!);
                const left = round(layout.marginLeftMm! + col * layout.pitchXMm!);
                const top = round(layout.marginTopMm! + row * layout.pitchYMm!);
                return `<div class="label" style="left:${left}mm;top:${top}mm">${c}</div>`;
            }).join('')}</div>`);
        }
        body = pages.join('\n');
        pageCss = `@page { size: ${layout.pageWidthMm}mm ${layout.pageHeightMm}mm; margin: 0; }
  .page { position: relative; width: ${layout.pageWidthMm}mm; height: ${layout.pageHeightMm}mm; overflow: hidden;
          break-after: page; outline: 0.3mm solid #ddd; margin-bottom: 4mm; }
  .page .label { position: absolute; }
  @media print { .page { outline: none; margin: 0; } }`;
    } else if (layout.mode === 'roll') {
        body = cells.map(c => `<div class="label roll">${c}</div>`).join('\n');
        pageCss = `@page { size: ${w}mm ${h}mm; margin: 0; }
  .roll { break-after: page; margin-bottom: 2mm; }
  @media print { .roll { margin: 0; } }`;
    } else {
        body = `<div class="sheet">\n${cells.map(c => `<div class="label">${c}</div>`).join('\n')}\n</div>`;
        pageCss = `@page { margin: 5mm; }
  .sheet { display: flex; flex-wrap: wrap; gap: 2mm; }`;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Item labels</title>
<style>
  ${pageCss}
  body { margin: 0; font-family: Helvetica, Arial, sans-serif; }
  .hint { margin: 1em; color: #555; font-size: 12px; }
  .label { box-sizing: border-box; width: ${w}mm; height: ${h}mm; padding: 1mm; border: 0.2mm dashed #bbb;
           display: flex; flex-direction: ${stacked ? 'column' : 'row'}; align-items: center; justify-content: ${stacked ? 'center' : 'flex-start'};
           gap: ${stacked ? 0.5 : 1.5}mm; overflow: hidden; break-inside: avoid; }
  .qr { width: ${round(qr)}mm; height: ${round(qr)}mm; flex: none; image-rendering: pixelated; }
  .text { min-width: 0; ${stacked ? 'text-align: center;' : ''} }
  .id { font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace; font-weight: bold; font-size: ${idPt}pt; word-break: break-all; }
  .title, .line { font-size: ${smallPt}pt; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  @media print { .hint { display: none; } .label { border-color: transparent; } }
</style>
</head>
<body>
<p class="hint">${count} label${count === 1 ? '' : 's'}, ${escapeHtml(layout.description)}, ${round(w)} &times; ${round(h)} mm. Print at 100% scale (no "fit to page"). Outlines do not print; check alignment with a test print on plain paper.</p>
${body}
${options.autoPrint ? '<script>window.addEventListener("load", () => window.print());</script>' : ''}
</body>
</html>
`;
}

function round(x: number): number {
    return Math.round(x * 100) / 100;
}

function clampMm(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(8, Math.min(200, value));
}
