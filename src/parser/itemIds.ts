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

export interface ItemRecordLocation {
    /** 0-based line of the record's heading */
    headingLine: number;
    /** The heading's title (stars, TODO keyword and tags left out) */
    title: string;
}

/**
 * The heading in an org text whose `:ITEM_ID:` is `id` (case-insensitive),
 * found by scanning property lines and walking back to their heading.
 */
export function findItemRecord(text: string, id: string): ItemRecordLocation | undefined {
    const lines = text.split(/\r?\n/);
    const want = id.toLowerCase();
    for (let i = 0; i < lines.length; i++) {
        const value = itemIdPropertyValue(lines[i]);
        if (!value || value.toLowerCase() !== want) continue;
        for (let j = i - 1; j >= 0; j--) {
            const h = lines[j].match(/^\*+\s+(.*)$/);
            if (h) return { headingLine: j, title: headingTitle(h[1]) };
        }
        return undefined;
    }
    return undefined;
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
    /** The QR code as an SVG document */
    qrSvg: string;
}

export interface LabelSheetOptions {
    /** Label width in mm */
    widthMm?: number;
    /** Label height in mm */
    heightMm?: number;
    /** Copies of each label */
    copies?: number;
    /** Open the print dialog when the page loads */
    autoPrint?: boolean;
}

/**
 * A printable HTML page of labels, each a QR code beside the ID and name.
 * Labels flow across the page, which fits sheets of labels; on a roll label
 * printer whose paper is the label size, each label is one page.
 */
export function labelSheetHtml(labels: ItemLabel[], options: LabelSheetOptions = {}): string {
    const w = clampMm(options.widthMm, 50);
    const h = clampMm(options.heightMm, 25);
    const copies = Math.max(1, Math.min(100, Math.floor(options.copies ?? 1)));
    const qr = Math.min(h - 2, w / 2);
    const cells: string[] = [];
    for (const label of labels) {
        const svg = `data:image/svg+xml;base64,${Buffer.from(label.qrSvg).toString('base64')}`;
        const cell = `<div class="label"><img class="qr" src="${svg}" alt="QR code for ${escapeHtml(label.id)}"><div class="text"><div class="id">${escapeHtml(label.id)}</div>${label.title ? `<div class="title">${escapeHtml(label.title)}</div>` : ''}</div></div>`;
        for (let i = 0; i < copies; i++) cells.push(cell);
    }
    const count = cells.length;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Item labels</title>
<style>
  @page { margin: 5mm; }
  body { margin: 0; font-family: Helvetica, Arial, sans-serif; }
  .hint { margin: 1em; color: #555; font-size: 12px; }
  .sheet { display: flex; flex-wrap: wrap; gap: 2mm; }
  .label { box-sizing: border-box; width: ${w}mm; height: ${h}mm; padding: 1mm; border: 0.2mm dashed #bbb;
           display: flex; align-items: center; gap: 1.5mm; overflow: hidden; break-inside: avoid; }
  .qr { width: ${qr}mm; height: ${qr}mm; flex: none; image-rendering: pixelated; }
  .text { min-width: 0; }
  .id { font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace; font-weight: bold; font-size: ${Math.max(6, Math.min(14, h / 3))}pt; word-break: break-all; }
  .title { font-size: ${Math.max(5, Math.min(10, h / 4.5))}pt; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
  @media print { .hint { display: none; } .label { border-color: transparent; } }
</style>
</head>
<body>
<p class="hint">${count} label${count === 1 ? '' : 's'}, ${w} &times; ${h} mm. Print at 100% scale. The dashed outlines do not print.</p>
<div class="sheet">
${cells.join('\n')}
</div>
${options.autoPrint ? '<script>window.addEventListener("load", () => window.print());</script>' : ''}
</body>
</html>
`;
}

function clampMm(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(10, Math.min(200, value));
}
