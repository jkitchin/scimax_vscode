/**
 * Lab item IDs in the editor: `[[item:S-7K3QX9]]` links to samples,
 * reagents, instruments and other physical things.
 *
 * - Hover a link (or an `:ITEM_ID:` property) for its QR code, its record
 *   heading, where it is used, and links to copy the ID, the org link or
 *   the QR text, print a label, or go to (or create) the record.
 * - scimax.item.new makes an ID of a chosen kind: on a heading it becomes
 *   the heading's `:ITEM_ID:`, elsewhere an `[[item:...]]` link is inserted.
 *   scimax.item.newBatch makes many records at once.
 * - scimax.item.assign gives the heading at point an ID.
 * - scimax.item.insertLink picks a known item and inserts a link to it.
 * - scimax.item.goto opens an item's record heading (also C-c C-o and
 *   clicking the link); scimax.item.whereUsed lists the links to it.
 * - scimax.item.scan / scanInsert keep an input open for a barcode
 *   scanner: each scan opens the record, or inserts a link.
 * - scimax.item.printLabels writes a page of QR labels (free flow, a label
 *   printer roll, or a sheet of Avery labels) and opens it to print.
 * - Diagnostics flag two records with the same ID and links to IDs that
 *   have no record, with quick fixes.
 *
 * The pure parts (ID format, link syntax, records, label page) live in
 * src/parser/itemIds.ts.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { randomBytes } from 'crypto';
import QRCode from 'qrcode';
import {
    DEFAULT_ITEM_ID_LENGTH,
    DEFAULT_QR_TEMPLATE,
    ITEM_ID_PROPERTY,
    ITEM_KIND_PROPERTY,
    ItemKind,
    LABEL_LAYOUTS,
    batchTitle,
    collectItemIds,
    duplicateItemRecords,
    extractItemId,
    findItemLinks,
    findItemMentions,
    findItemRecord,
    generateItemId,
    isValidItemId,
    isValidItemPrefix,
    itemIdPropertyValue,
    itemKindOf,
    itemLink,
    itemLinkAt,
    itemQrPayload,
    itemRecordsInText,
    itemRecordsOrgText,
    labelSheetHtml,
    normalizeItemKinds,
} from '../parser/itemIds';
import { getDatabase } from '../database/lazyDb';
import { getHeadingLevel } from './speedCommands/context';
import { setPropertyValue } from './speedCommands/metadata';

const LANGUAGES = ['org', 'markdown', 'quarto'];
const MAX_READ_BYTES = 10 * 1024 * 1024;

/** Commands the hover's links may run. */
const HOVER_COMMANDS = [
    'scimax.item.copyId',
    'scimax.item.copyLink',
    'scimax.item.copyQrText',
    'scimax.item.printLabels',
    'scimax.item.goto',
    'scimax.item.whereUsed',
    'scimax.item.createRecord',
    'scimax.item.openLocation',
];

interface ItemSettings {
    kinds: ItemKind[];
    idLength: number;
    qrTemplate: string;
    labelLayout: string;
    labelWidthMm: number;
    labelHeightMm: number;
    labelFields: string[];
    autoPrint: boolean;
    diagnostics: boolean;
}

function settings(): ItemSettings {
    const config = vscode.workspace.getConfiguration('scimax.item');
    const length = config.get<number>('idLength', DEFAULT_ITEM_ID_LENGTH);
    const fields = config.get<unknown>('label.fields', []);
    return {
        kinds: normalizeItemKinds(config.get('kinds')),
        idLength: Number.isInteger(length) && length >= 4 && length <= 32 ? length : DEFAULT_ITEM_ID_LENGTH,
        qrTemplate: config.get<string>('qrTemplate', DEFAULT_QR_TEMPLATE),
        labelLayout: config.get<string>('label.layout', 'flow'),
        labelWidthMm: config.get<number>('label.widthMm', 50),
        labelHeightMm: config.get<number>('label.heightMm', 25),
        labelFields: Array.isArray(fields) ? fields.filter((f): f is string => typeof f === 'string' && !!f.trim()) : [],
        autoPrint: config.get<boolean>('label.autoPrint', true),
        diagnostics: config.get<boolean>('diagnostics', true),
    };
}

// ---------------------------------------------------------------------------
// QR codes
// ---------------------------------------------------------------------------

const qrCache = new Map<string, string>();

/** The QR code for a text as an SVG document (cached). */
async function qrSvg(text: string): Promise<string> {
    const cached = qrCache.get(text);
    if (cached) return cached;
    const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    if (qrCache.size > 200) qrCache.clear();
    qrCache.set(text, svg);
    return svg;
}

// ---------------------------------------------------------------------------
// Files: the open document's text when open (unsaved edits count), else disk
// ---------------------------------------------------------------------------

function isOrgDoc(doc: vscode.TextDocument): boolean {
    return doc.uri.scheme === 'file' && (doc.languageId === 'org' || doc.fileName.endsWith('.org'));
}

function openDocument(filePath: string): vscode.TextDocument | undefined {
    return vscode.workspace.textDocuments.find(d => d.uri.scheme === 'file' && d.uri.fsPath === filePath);
}

async function readText(filePath: string): Promise<string | undefined> {
    const doc = openDocument(filePath);
    if (doc) return doc.getText();
    try {
        const stat = await fs.promises.stat(filePath);
        if (stat.size > MAX_READ_BYTES) return undefined;
        return await fs.promises.readFile(filePath, 'utf8');
    } catch {
        return undefined;
    }
}

async function database() {
    try {
        return await getDatabase();
    } catch {
        return undefined;
    }
}

// ---------------------------------------------------------------------------
// Records: the heading whose :ITEM_ID: is the ID
// ---------------------------------------------------------------------------

interface ItemRecord {
    filePath: string;
    /** 0-based line of the heading */
    line: number;
    title: string;
    properties: Record<string, string>;
}

/** The record heading of an ID: open org documents first, then the database. */
async function findRecord(id: string): Promise<ItemRecord | undefined> {
    for (const doc of vscode.workspace.textDocuments) {
        if (!isOrgDoc(doc)) continue;
        const found = findItemRecord(doc.getText(), id);
        if (found) return { filePath: doc.uri.fsPath, line: found.headingLine, title: found.title, properties: found.properties };
    }
    const db = await database();
    if (!db) return undefined;
    try {
        const rows = await db.searchHeadingsFiltered({ properties: [{ key: ITEM_ID_PROPERTY, value: id }], limit: 50 });
        for (const row of rows) {
            const props = parseProps(row.properties);
            if (props[ITEM_ID_PROPERTY]?.toLowerCase() !== id.toLowerCase()) continue;
            // The index may be stale: confirm the line in the file when we can.
            const text = await readText(row.file_path);
            const found = text !== undefined ? findItemRecord(text, id) : undefined;
            if (found) return { filePath: row.file_path, line: found.headingLine, title: found.title, properties: found.properties };
            if (text === undefined) {
                return { filePath: row.file_path, line: Math.max(0, Number(row.line_number) - 1), title: row.title, properties: props };
            }
        }
    } catch {
        // Database error: only open documents were searched.
    }
    return undefined;
}

/** Heading properties from the database's JSON, keys upper-cased. */
function parseProps(json: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    try {
        const obj = typeof json === 'string' ? JSON.parse(json) : json;
        if (obj && typeof obj === 'object') {
            for (const [k, v] of Object.entries(obj)) out[k.toUpperCase()] = String(v);
        }
    } catch {
        // Bad JSON: no properties.
    }
    return out;
}

interface KnownItem {
    id: string;
    title: string;
    filePath: string;
    kind?: string;
}

/**
 * Every item record: the database's, then open org documents' (which win,
 * since they may have unsaved edits). Several records with one ID are all
 * listed.
 */
async function allRecords(): Promise<KnownItem[]> {
    const openFiles = new Set(vscode.workspace.textDocuments.filter(isOrgDoc).map(d => d.uri.fsPath));
    const items = (await indexedRecords()).filter(r => !openFiles.has(r.filePath));
    for (const doc of vscode.workspace.textDocuments) {
        if (!isOrgDoc(doc)) continue;
        for (const r of itemRecordsInText(doc.getText())) {
            items.push({ id: r.id, title: r.title, filePath: doc.uri.fsPath, kind: r.properties[ITEM_KIND_PROPERTY] });
        }
    }
    return items;
}

/** The database's item records, cached briefly (diagnostics ask on every edit). */
let indexCache: { at: number; items: KnownItem[] } | undefined;
const INDEX_CACHE_MS = 30_000;

async function indexedRecords(): Promise<KnownItem[]> {
    if (indexCache && Date.now() - indexCache.at < INDEX_CACHE_MS) return indexCache.items;
    const items: KnownItem[] = [];
    const db = await database();
    if (db) {
        try {
            const rows = await db.searchHeadingsFiltered({ properties: [{ key: ITEM_ID_PROPERTY }], limit: 10000 });
            for (const row of rows) {
                const props = parseProps(row.properties);
                const id = props[ITEM_ID_PROPERTY];
                if (id && isValidItemId(id)) {
                    items.push({ id, title: row.title, filePath: row.file_path, kind: props[ITEM_KIND_PROPERTY] });
                }
            }
        } catch {
            // Database error: open documents only.
        }
    }
    indexCache = { at: Date.now(), items };
    return items;
}

/** One entry per ID, for pickers. */
async function knownItems(): Promise<KnownItem[]> {
    const byId = new Map<string, KnownItem>();
    for (const item of await allRecords()) byId.set(item.id.toUpperCase(), item);
    return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Where used: links to an ID in org and Markdown files
// ---------------------------------------------------------------------------

interface ItemUse {
    filePath: string;
    /** 0-based line */
    line: number;
    heading?: string;
    text: string;
}

/**
 * Links to an ID. Files come from the database's full-text index plus open
 * documents; with no database (or `scanWorkspace`), from a workspace scan.
 */
async function findUses(id: string, scanWorkspace = false): Promise<ItemUse[]> {
    const files = new Set<string>();
    for (const doc of vscode.workspace.textDocuments) {
        if (doc.uri.scheme === 'file' && LANGUAGES.includes(doc.languageId)) files.add(doc.uri.fsPath);
    }
    const db = await database();
    if (db) {
        try {
            for (const f of await db.findFilesContaining(id)) files.add(f);
        } catch {
            // Fall through to the workspace scan.
            scanWorkspace = true;
        }
    }
    if (!db || scanWorkspace) {
        const uris = await vscode.workspace.findFiles('**/*.{org,md,qmd}', '**/{node_modules,.git}/**', 5000);
        for (const uri of uris) files.add(uri.fsPath);
    }
    const uses: ItemUse[] = [];
    for (const filePath of files) {
        if (!/\.(org|md|markdown|qmd)$/i.test(filePath)) continue;
        const text = await readText(filePath);
        if (!text || !text.toLowerCase().includes(id.toLowerCase())) continue;
        for (const m of findItemMentions(text, id)) {
            uses.push({ filePath, line: m.line, heading: m.heading, text: m.text });
        }
    }
    uses.sort((a, b) => a.filePath.localeCompare(b.filePath) || a.line - b.line);
    return uses;
}

/** A result, or undefined when it takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    return Promise.race([promise, new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), ms))]);
}

// ---------------------------------------------------------------------------
// Hover
// ---------------------------------------------------------------------------

function commandLink(label: string, command: string, args: unknown[]): string {
    return `[${label}](command:${command}?${encodeURIComponent(JSON.stringify(args))})`;
}

/** The item ID at a position: in a link, or on an :ITEM_ID: line. */
function itemAt(document: vscode.TextDocument, position: vscode.Position): { id: string; range: vscode.Range } | undefined {
    const line = document.lineAt(position.line).text;
    const link = itemLinkAt(line, position.character);
    if (link) return { id: link.id, range: new vscode.Range(position.line, link.start, position.line, link.end) };
    const prop = itemIdPropertyValue(line);
    if (prop) {
        const start = line.indexOf(prop, line.toUpperCase().indexOf(':ITEM_ID:') + 9);
        if (position.character >= start && position.character <= start + prop.length) {
            return { id: prop, range: new vscode.Range(position.line, start, position.line, start + prop.length) };
        }
    }
    return undefined;
}

const HOVER_USES = 5;

class ItemHoverProvider implements vscode.HoverProvider {
    async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
        const hit = itemAt(document, position);
        if (!hit) return undefined;
        const { id } = hit;
        const config = settings();
        const payload = itemQrPayload(id, config.qrTemplate);
        const [svg, record, uses] = await Promise.all([
            qrSvg(payload).catch(() => undefined),
            findRecord(id),
            within(findUses(id), 800).catch(() => undefined),
        ]);

        const md = new vscode.MarkdownString();
        md.supportHtml = true;
        md.supportThemeIcons = true;
        md.isTrusted = { enabledCommands: HOVER_COMMANDS };
        if (svg) {
            md.appendMarkdown(`<img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="140" height="140" alt="QR code"/>\n\n`);
        }
        const kind = itemKindOf(id, config.kinds);
        md.appendMarkdown(`**\`${id}\`**${kind ? ` &middot; ${kind.name}` : ''}\n\n`);
        if (record) {
            const where = `${path.basename(record.filePath)}:${record.line + 1}`;
            md.appendMarkdown(`${commandLink(escapeMd(record.title || '(untitled heading)'), 'scimax.item.goto', [id])} &mdash; ${escapeMd(where)}\n\n`);
        } else {
            md.appendMarkdown(`*No heading has \`:ITEM_ID: ${id}\`* &nbsp; ${commandLink('$(add) Create record', 'scimax.item.createRecord', [id])}\n\n`);
        }
        if (payload !== id) md.appendMarkdown(`QR: \`${payload.replace(/`/g, "'")}\`\n\n`);

        if (uses) {
            if (uses.length) {
                md.appendMarkdown(`**Used in ${uses.length} place${uses.length === 1 ? '' : 's'}:**\n\n`);
                for (const use of uses.slice(0, HOVER_USES)) {
                    const label = escapeMd(use.heading || path.basename(use.filePath));
                    md.appendMarkdown(`- ${commandLink(label, 'scimax.item.openLocation', [use.filePath, use.line])} &mdash; ${escapeMd(`${path.basename(use.filePath)}:${use.line + 1}`)}\n`);
                }
                md.appendMarkdown('\n');
            } else {
                md.appendMarkdown('*Not linked anywhere yet*\n\n');
            }
        }
        md.appendMarkdown([
            commandLink('$(copy) ID', 'scimax.item.copyId', [id]),
            commandLink('$(link) Link', 'scimax.item.copyLink', [id]),
            ...(payload !== id ? [commandLink('$(copy) QR text', 'scimax.item.copyQrText', [id])] : []),
            commandLink('$(references) Where used', 'scimax.item.whereUsed', [id]),
            commandLink('$(printer) Label', 'scimax.item.printLabels', [[id]]),
        ].join(' &nbsp; '));
        return new vscode.Hover(md, hit.range);
    }
}

function escapeMd(text: string): string {
    return text.replace(/[\\`*_[\]<>]/g, c => '\\' + c);
}

// ---------------------------------------------------------------------------
// Picking and making IDs
// ---------------------------------------------------------------------------

/** The ID passed to a command, or the one at the cursor, or one picked or typed. */
async function resolveId(arg: unknown, prompt: string): Promise<string | undefined> {
    if (typeof arg === 'string' && isValidItemId(arg)) return arg;
    const editor = vscode.window.activeTextEditor;
    if (editor) {
        const hit = itemAt(editor.document, editor.selection.active);
        if (hit) return hit.id;
    }
    const items = await knownItems();
    if (items.length) {
        const typedValue = { value: '' };
        const picked = await pickItem(items, `${prompt} (or type or scan an ID)`, typedValue);
        if (picked) return picked.id;
        return extractItemId(typedValue.value, settings().qrTemplate);
    }
    const typed = await vscode.window.showInputBox({ prompt: `${prompt} (type or scan an ID)`, placeHolder: 'e.g. S-7K3QX9' });
    return typed ? extractItemId(typed, settings().qrTemplate) : undefined;
}

/** Pick a known item; `typed` gets what was typed when nothing matched. */
async function pickItem(items: KnownItem[], placeHolder: string, typed?: { value: string }): Promise<KnownItem | undefined> {
    const qp = vscode.window.createQuickPick<vscode.QuickPickItem & { item: KnownItem }>();
    qp.items = items.map(item => ({
        label: item.id,
        description: item.title,
        detail: [item.kind, path.basename(item.filePath)].filter(Boolean).join(' · '),
        item,
    }));
    qp.placeholder = placeHolder;
    qp.matchOnDescription = true;
    qp.matchOnDetail = true;
    const result = await new Promise<KnownItem | undefined>(resolve => {
        qp.onDidAccept(() => {
            const chosen = qp.selectedItems[0]?.item;
            if (!chosen && typed) typed.value = qp.value;
            resolve(chosen);
            qp.hide();
        });
        qp.onDidHide(() => resolve(undefined));
        qp.show();
    });
    qp.dispose();
    return result;
}

/** Ask for a kind; returns it (or a one-off prefix typed as "Other"). */
async function pickKind(kinds: ItemKind[]): Promise<ItemKind | undefined> {
    if (kinds.length === 1) return kinds[0];
    const other = { label: '$(edit) Other prefix…', itemKind: undefined as ItemKind | undefined };
    const picked = await vscode.window.showQuickPick(
        [...kinds.map(k => ({ label: k.name, description: `${k.prefix}-…`, itemKind: k as ItemKind | undefined })), other],
        { placeHolder: 'Kind of item' },
    );
    if (!picked) return undefined;
    if (picked.itemKind) return picked.itemKind;
    const prefix = (await vscode.window.showInputBox({
        prompt: 'ID prefix (a letter, then letters or digits); add kinds in the scimax.item.kinds setting',
        validateInput: v => isValidItemPrefix(v.trim()) ? undefined : 'Use a letter followed by letters or digits',
    }))?.trim();
    return prefix ? { name: '', prefix: prefix.toUpperCase() } : undefined;
}

/** `count` fresh IDs that no known item has, all different. */
async function freshIds(prefix: string, length: number, count = 1): Promise<string[]> {
    const taken = new Set((await allRecords()).map(i => i.id.toUpperCase()));
    const ids: string[] = [];
    for (let tries = 0; ids.length < count && tries < count * 20 + 20; tries++) {
        const id = generateItemId(prefix, length);
        if (taken.has(id)) continue;
        taken.add(id);
        ids.push(id);
    }
    return ids;
}

async function freshId(prefix: string, length: number): Promise<string> {
    return (await freshIds(prefix, length))[0] ?? generateItemId(prefix, length);
}

function enclosingHeading(document: vscode.TextDocument, fromLine: number): number {
    for (let i = fromLine; i >= 0; i--) {
        if (/^\*+\s/.test(document.lineAt(i).text)) return i;
    }
    return -1;
}

/** The line after a heading's subtree (where its last child would end). */
function subtreeEnd(document: vscode.TextDocument, headingLine: number): number {
    const level = getHeadingLevel(document, headingLine);
    for (let i = headingLine + 1; i < document.lineCount; i++) {
        const m = document.lineAt(i).text.match(/^(\*+)\s/);
        if (m && m[1].length <= level) return i;
    }
    return document.lineCount;
}

/** Give a heading an :ITEM_ID: (and :ITEM_KIND:). */
async function assignToHeading(editor: vscode.TextEditor, headingLine: number): Promise<void> {
    const document = editor.document;
    // A heading that already has an ID keeps it.
    for (let i = headingLine + 1; i < document.lineCount; i++) {
        const text = document.lineAt(i).text;
        if (/^\*+\s/.test(text)) break;
        const existing = itemIdPropertyValue(text);
        if (existing) {
            await vscode.env.clipboard.writeText(itemLink(existing));
            vscode.window.showInformationMessage(`This heading is already ${existing}; its link is on the clipboard.`);
            return;
        }
    }
    const config = settings();
    const kind = await pickKind(config.kinds);
    if (!kind) return;
    const id = await freshId(kind.prefix, config.idLength);
    await setPropertyValue(editor, headingLine, ITEM_ID_PROPERTY, id);
    if (kind.name) await setPropertyValue(editor, headingLine, ITEM_KIND_PROPERTY, kind.name);
    await vscode.env.clipboard.writeText(itemLink(id));
    void announce([id], `${id} assigned to this heading; its link is on the clipboard.`);
}

async function announce(ids: string[], message: string): Promise<void> {
    const choice = await vscode.window.showInformationMessage(message, ids.length === 1 ? 'Print label' : 'Print labels');
    if (choice) await printLabels(ids);
}

async function newItem(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const line = editor.selection.active.line;
    if (isOrgDoc(editor.document) && getHeadingLevel(editor.document, line) > 0) {
        await assignToHeading(editor, line);
        return;
    }
    const config = settings();
    const kind = await pickKind(config.kinds);
    if (!kind) return;
    const id = await freshId(kind.prefix, config.idLength);
    await editor.edit(edit => {
        for (const selection of editor.selections) edit.replace(selection, itemLink(id));
    });
    void announce([id], `${id} inserted.`);
}

async function assignItem(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isOrgDoc(editor.document)) {
        vscode.window.showInformationMessage('Item IDs go on org headings');
        return;
    }
    const headingLine = enclosingHeading(editor.document, editor.selection.active.line);
    if (headingLine < 0) {
        vscode.window.showInformationMessage('Not under a heading');
        return;
    }
    await assignToHeading(editor, headingLine);
}

/**
 * Many records at once: children of the heading around the cursor, or
 * top-level headings at the cursor when there is none.
 */
async function newBatch(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isOrgDoc(editor.document)) {
        vscode.window.showInformationMessage('Open an org file to put the item records in');
        return;
    }
    const config = settings();
    const kind = await pickKind(config.kinds);
    if (!kind) return;
    const countText = await vscode.window.showInputBox({
        prompt: 'How many items?',
        value: '12',
        validateInput: v => /^\d+$/.test(v.trim()) && +v >= 1 && +v <= 500 ? undefined : 'A number from 1 to 500',
    });
    if (!countText) return;
    const count = parseInt(countText, 10);
    const pattern = await vscode.window.showInputBox({
        prompt: 'Heading title: {n} is the number (01, 02, ...), {id} the ID',
        value: `${kind.name || 'Item'} {n}`,
    });
    if (pattern === undefined) return;

    const ids = await freshIds(kind.prefix, config.idLength, count);
    if (ids.length < count) {
        vscode.window.showErrorMessage(`Could only make ${ids.length} new ${kind.prefix} IDs; try a longer scimax.item.idLength`);
        return;
    }
    const doc = editor.document;
    const parent = enclosingHeading(doc, editor.selection.active.line);
    const level = parent >= 0 ? getHeadingLevel(doc, parent) + 1 : 1;
    const text = itemRecordsOrgText(level, ids.map((id, i) => ({
        id, title: batchTitle(pattern, i + 1, count, id), kind: kind.name || undefined,
    })));
    let insertAt: vscode.Position;
    if (parent >= 0) {
        const end = subtreeEnd(doc, parent);
        insertAt = end < doc.lineCount ? new vscode.Position(end, 0) : doc.lineAt(doc.lineCount - 1).range.end;
    } else {
        insertAt = new vscode.Position(editor.selection.active.line, 0);
    }
    const atEndOfText = insertAt.line === doc.lineCount - 1 && insertAt.character > 0;
    await editor.edit(edit => edit.insert(insertAt, atEndOfText ? `\n${text}` : text));
    void announce(ids, `Made ${count} ${kind.name || kind.prefix} records (${ids[0]} … ${ids[ids.length - 1]}).`);
}

async function insertItemLink(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const items = await knownItems();
    if (!items.length) {
        vscode.window.showInformationMessage('No items yet: make one with "Scimax: New Item ID"');
        return;
    }
    const item = await pickItem(items, 'Item to link to');
    if (!item) return;
    await editor.edit(edit => {
        for (const selection of editor.selections) edit.replace(selection, itemLink(item.id));
    });
}

// ---------------------------------------------------------------------------
// Going to records and uses
// ---------------------------------------------------------------------------

async function openAt(filePath: string, line: number, preserveFocus = false): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(filePath);
    const editor = await vscode.window.showTextDocument(doc, { preserveFocus, preview: preserveFocus });
    const pos = new vscode.Position(Math.min(line, doc.lineCount - 1), 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

async function gotoItem(arg?: unknown): Promise<void> {
    const id = await resolveId(arg, 'Item to go to');
    if (!id) return;
    const record = await findRecord(id);
    if (!record) {
        const choice = await vscode.window.showInformationMessage(
            `No heading has :ITEM_ID: ${id}.`, 'Create record', 'Where used');
        if (choice === 'Create record') await createRecord(id);
        if (choice === 'Where used') await whereUsed(id);
        return;
    }
    await openAt(record.filePath, record.line);
}

async function whereUsed(arg?: unknown): Promise<void> {
    const id = await resolveId(arg, 'Item to find');
    if (!id) return;
    const uses = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `Finding links to ${id}` },
        () => findUses(id),
    );
    const record = await findRecord(id);
    const items: Array<vscode.QuickPickItem & { filePath?: string; line?: number }> = [];
    if (record) {
        items.push({ label: `$(symbol-key) ${record.title || id}`, description: 'record', detail: `${path.basename(record.filePath)}:${record.line + 1}`, filePath: record.filePath, line: record.line });
        items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
    }
    for (const use of uses) {
        items.push({
            label: use.heading || path.basename(use.filePath),
            description: `${path.basename(use.filePath)}:${use.line + 1}`,
            detail: use.text,
            filePath: use.filePath,
            line: use.line,
        });
    }
    if (!uses.length && !record) {
        vscode.window.showInformationMessage(`Nothing links to ${id}, and no heading has it as :ITEM_ID:`);
        return;
    }
    const picked = await vscode.window.showQuickPick(items, {
        placeHolder: `${uses.length} link${uses.length === 1 ? '' : 's'} to ${id}`,
        matchOnDescription: true,
        matchOnDetail: true,
    });
    if (picked?.filePath !== undefined && picked.line !== undefined) await openAt(picked.filePath, picked.line);
}

async function copy(arg: unknown, what: 'id' | 'link' | 'qr'): Promise<void> {
    const id = await resolveId(arg, 'Item to copy');
    if (!id) return;
    const text = what === 'id' ? id : what === 'link' ? itemLink(id) : itemQrPayload(id, settings().qrTemplate);
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`Copied ${text}`, 3000);
}

// ---------------------------------------------------------------------------
// Scanning: an input that stays open, one scan after another
// ---------------------------------------------------------------------------

async function scan(mode: 'goto' | 'insert'): Promise<void> {
    const target = mode === 'insert' ? vscode.window.activeTextEditor : undefined;
    if (mode === 'insert' && !target) {
        vscode.window.showInformationMessage('Put the cursor where the links should go, then scan');
        return;
    }
    const template = settings().qrTemplate;
    const box = vscode.window.createInputBox();
    box.title = mode === 'goto' ? 'Scan items: each scan opens its record' : 'Scan items: each scan inserts a link';
    box.placeholder = 'Scan a label (or type an ID) and press Enter; Esc to stop';
    box.ignoreFocusOut = true;
    let scanned = 0;
    box.onDidChangeValue(() => { box.validationMessage = undefined; });
    box.onDidAccept(async () => {
        const raw = box.value;
        box.value = '';
        if (!raw.trim()) return;
        const id = extractItemId(raw, template);
        if (!id) {
            box.validationMessage = `No item ID in "${raw.trim()}"`;
            return;
        }
        scanned++;
        const record = await findRecord(id);
        const name = record ? `${id}: ${record.title}` : `${id} (no record)`;
        if (mode === 'goto') {
            if (record) await openAt(record.filePath, record.line, true);
            box.prompt = `Last: ${name}`;
        } else {
            const editor = target!;
            await editor.edit(edit => {
                for (const selection of editor.selections) edit.replace(selection, `${itemLink(id)}\n`);
            });
            box.prompt = `${scanned} inserted. Last: ${name}`;
        }
    });
    box.onDidHide(() => box.dispose());
    box.show();
}

// ---------------------------------------------------------------------------
// Fixing records
// ---------------------------------------------------------------------------

/** A new record heading for an ID that has none, at the end of the current org file. */
async function createRecord(arg?: unknown): Promise<void> {
    const id = typeof arg === 'string' && isValidItemId(arg) ? arg : await resolveId(arg, 'Item ID to make a record for');
    if (!id) return;
    if (await findRecord(id)) {
        vscode.window.showInformationMessage(`${id} already has a record`);
        return;
    }
    let editor = vscode.window.activeTextEditor;
    if (!editor || !isOrgDoc(editor.document)) {
        const org = vscode.window.visibleTextEditors.find(e => isOrgDoc(e.document));
        if (!org) {
            vscode.window.showInformationMessage('Open the org file the record should go in');
            return;
        }
        editor = await vscode.window.showTextDocument(org.document);
    }
    const kind = itemKindOf(id, settings().kinds);
    const title = await vscode.window.showInputBox({ prompt: `Title of ${id}'s record`, value: kind ? `${kind.name} ${id}` : id });
    if (title === undefined) return;
    const doc = editor.document;
    const end = doc.lineAt(doc.lineCount - 1).range.end;
    const text = itemRecordsOrgText(1, [{ id, title: title.trim() || id, kind: kind?.name }]);
    const prefix = end.character > 0 ? '\n' : '';
    await editor.edit(edit => edit.insert(end, prefix + text));
    await openAt(doc.uri.fsPath, end.line + (prefix ? 1 : 0));
}

/** Give the record at (file, :ITEM_ID: line) a new ID of the same prefix. */
async function reassign(fileOrUri?: unknown, line?: unknown): Promise<void> {
    let editor = vscode.window.activeTextEditor;
    let idLine = typeof line === 'number' ? line : undefined;
    const target = typeof fileOrUri === 'string' ? fileOrUri : undefined;
    if (target && (!editor || editor.document.uri.fsPath !== target)) {
        editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(target));
    }
    if (!editor) return;
    const doc = editor.document;
    if (idLine === undefined) {
        const heading = enclosingHeading(doc, editor.selection.active.line);
        const rec = itemRecordsInText(doc.getText()).find(r => r.headingLine === heading);
        if (!rec) {
            vscode.window.showInformationMessage('This heading has no :ITEM_ID:');
            return;
        }
        idLine = rec.idLine;
    }
    const lineText = doc.lineAt(idLine).text;
    const old = itemIdPropertyValue(lineText);
    if (!old) return;
    const prefix = old.includes('-') ? old.slice(0, old.indexOf('-')) : '';
    const kind = isValidItemPrefix(prefix) ? { prefix } : await pickKind(settings().kinds);
    if (!kind) return;
    const id = await freshId(kind.prefix, settings().idLength);
    const start = lineText.indexOf(old, lineText.toUpperCase().indexOf(':ITEM_ID:') + 9);
    await editor.edit(edit => edit.replace(new vscode.Range(idLine!, start, idLine!, start + old.length), id));
    void announce([id], `Record changed from ${old} to ${id}. Links to ${old} still point to the other record.`);
}

// ---------------------------------------------------------------------------
// Diagnostics: duplicate IDs, links with no record
// ---------------------------------------------------------------------------

const DUPLICATE_CODE = 'item-duplicate';
const NO_RECORD_CODE = 'item-no-record';

async function itemDiagnostics(doc: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
    const text = doc.getText();
    const diagnostics: vscode.Diagnostic[] = [];
    const here = doc.uri.fsPath;
    const records = isOrgDoc(doc) ? itemRecordsInText(text) : [];
    const linkIds = new Map<string, Array<{ line: number; start: number; end: number; id: string }>>();
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
        if (!line.toLowerCase().includes('item:')) return;
        for (const m of findItemLinks(line)) {
            const key = m.id.toUpperCase();
            if (!linkIds.has(key)) linkIds.set(key, []);
            linkIds.get(key)!.push({ line: i, start: m.start, end: m.end, id: m.id });
        }
    });
    if (!records.length && !linkIds.size) return [];

    // Records elsewhere: other open documents and the database. Only IDs
    // this document uses are kept, so a large index costs one query.
    const elsewhere = new Map<string, Set<string>>();
    for (const r of await allRecords()) {
        if (r.filePath === here) continue;
        const key = r.id.toUpperCase();
        if (!elsewhere.has(key)) elsewhere.set(key, new Set());
        elsewhere.get(key)!.add(r.filePath);
    }
    const haveIndex = !!(await database());

    const inThisFile = new Set(records.map(r => r.id.toUpperCase()));
    const dupHere = new Set(duplicateItemRecords(text).map(r => r.idLine));
    for (const r of records) {
        const others = elsewhere.get(r.id.toUpperCase());
        if (!dupHere.has(r.idLine) && !others) continue;
        const where = [
            ...(dupHere.has(r.idLine) ? ['another heading in this file'] : []),
            ...[...(others ?? [])].map(f => path.basename(f)),
        ].join(', ');
        const d = new vscode.Diagnostic(
            new vscode.Range(r.idLine, r.idStart, r.idLine, r.idStart + r.id.length),
            `Item ID ${r.id} is also the :ITEM_ID: of ${where}. Copied heading? Give one of them a new ID.`,
            vscode.DiagnosticSeverity.Warning,
        );
        d.source = 'scimax';
        d.code = DUPLICATE_CODE;
        diagnostics.push(d);
    }

    // A link with no record anywhere. Without an index, records in files
    // that are not open are unknown, so nothing is flagged.
    if (haveIndex) {
        for (const [key, links] of linkIds) {
            if (inThisFile.has(key) || elsewhere.has(key)) continue;
            for (const l of links) {
                const d = new vscode.Diagnostic(
                    new vscode.Range(l.line, l.start, l.line, l.end),
                    `No heading has :ITEM_ID: ${l.id}`,
                    vscode.DiagnosticSeverity.Information,
                );
                d.source = 'scimax';
                d.code = NO_RECORD_CODE;
                diagnostics.push(d);
            }
        }
    }
    return diagnostics;
}

class ItemCodeActionProvider implements vscode.CodeActionProvider {
    static readonly kinds = [vscode.CodeActionKind.QuickFix];

    provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
        const actions: vscode.CodeAction[] = [];
        for (const d of context.diagnostics) {
            if (d.source !== 'scimax') continue;
            const id = document.getText(d.range);
            if (d.code === DUPLICATE_CODE) {
                const a = new vscode.CodeAction(`Give this heading a new ID (instead of ${id})`, vscode.CodeActionKind.QuickFix);
                a.command = { title: a.title, command: 'scimax.item.reassign', arguments: [document.uri.fsPath, d.range.start.line] };
                a.diagnostics = [d];
                actions.push(a);
            } else if (d.code === NO_RECORD_CODE) {
                const linkId = findItemLinks(id)[0]?.id ?? id;
                const a = new vscode.CodeAction(`Create a record heading for ${linkId}`, vscode.CodeActionKind.QuickFix);
                a.command = { title: a.title, command: 'scimax.item.createRecord', arguments: [linkId] };
                a.diagnostics = [d];
                actions.push(a);
            }
        }
        return actions;
    }
}

function registerItemDiagnostics(context: vscode.ExtensionContext, selector: vscode.DocumentSelector): void {
    const collection = vscode.languages.createDiagnosticCollection('scimax.items');
    const timers = new Map<string, NodeJS.Timeout>();
    const applies = (doc: vscode.TextDocument) => doc.uri.scheme === 'file' && LANGUAGES.includes(doc.languageId);

    async function refresh(doc: vscode.TextDocument): Promise<void> {
        if (!applies(doc)) return;
        if (!settings().diagnostics) { collection.delete(doc.uri); return; }
        const version = doc.version;
        const diagnostics = await itemDiagnostics(doc).catch(() => []);
        if (doc.version === version && !doc.isClosed) collection.set(doc.uri, diagnostics);
    }
    function schedule(doc: vscode.TextDocument): void {
        if (!applies(doc)) return;
        const key = doc.uri.toString();
        clearTimeout(timers.get(key));
        timers.set(key, setTimeout(() => { timers.delete(key); void refresh(doc); }, 600));
    }
    /** Other open files may have gained or lost a duplicate. */
    function refreshVisible(): void {
        for (const editor of vscode.window.visibleTextEditors) schedule(editor.document);
    }

    context.subscriptions.push(
        collection,
        vscode.languages.registerCodeActionsProvider(selector, new ItemCodeActionProvider(), {
            providedCodeActionKinds: ItemCodeActionProvider.kinds,
        }),
        vscode.window.onDidChangeActiveTextEditor(editor => { if (editor) schedule(editor.document); }),
        vscode.workspace.onDidChangeTextDocument(e => schedule(e.document)),
        vscode.workspace.onDidOpenTextDocument(schedule),
        // A save is re-indexed: forget the cached index so it is read again.
        vscode.workspace.onDidSaveTextDocument(() => { indexCache = undefined; setTimeout(refreshVisible, 1500); }),
        vscode.workspace.onDidCloseTextDocument(doc => collection.delete(doc.uri)),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('scimax.item')) refreshVisible();
        }),
        { dispose: () => timers.forEach(t => clearTimeout(t)) },
    );
    refreshVisible();
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

let storageDir: string | undefined;

/** IDs to print when none are passed: the selection's, the one at point, or picked from the file's. */
async function idsToPrint(): Promise<string[]> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return [];
    const doc = editor.document;
    const selected = editor.selections.filter(s => !s.isEmpty).map(s => doc.getText(s)).join('\n');
    if (selected) {
        const ids = collectItemIds(selected);
        if (ids.length) return ids;
    }
    const hit = itemAt(doc, editor.selection.active);
    if (hit) return [hit.id];
    const ids = collectItemIds(doc.getText());
    if (!ids.length) {
        vscode.window.showInformationMessage('No item IDs in this file');
        return [];
    }
    if (ids.length === 1) return ids;
    const picked = await vscode.window.showQuickPick(
        ids.map(id => ({ label: id, picked: true })),
        { canPickMany: true, placeHolder: 'Items to print labels for' },
    );
    return picked?.map(p => p.label) ?? [];
}

/** Extra label lines from a record: each field's property value, or today's date for DATE. */
function labelLines(fields: string[], properties: Record<string, string> | undefined): string[] {
    const lines: string[] = [];
    for (const field of fields) {
        const key = field.trim().toUpperCase();
        const value = properties?.[key]?.trim();
        if (value) lines.push(value);
        else if (key === 'DATE') lines.push(new Date().toISOString().slice(0, 10));
    }
    return lines;
}

async function printLabels(arg?: unknown): Promise<void> {
    const ids = Array.isArray(arg) ? arg.filter((x): x is string => typeof x === 'string' && isValidItemId(x))
        : typeof arg === 'string' && isValidItemId(arg) ? [arg]
        : await idsToPrint();
    if (!ids.length) return;
    const config = settings();
    const layout = LABEL_LAYOUTS[config.labelLayout] ?? LABEL_LAYOUTS.flow;
    let skip = 0;
    if (layout.mode === 'sheet') {
        const perPage = layout.columns! * layout.rows!;
        const start = await vscode.window.showInputBox({
            prompt: `Start at label position (1 to ${perPage}, across then down) on the ${layout.name} sheet`,
            value: '1',
            validateInput: v => /^\d+$/.test(v.trim()) && +v >= 1 && +v <= perPage ? undefined : `A number from 1 to ${perPage}`,
        });
        if (start === undefined) return;
        skip = parseInt(start, 10) - 1;
    }
    const labels = await Promise.all(ids.map(async id => {
        const record = await findRecord(id);
        return {
            id,
            title: record?.title,
            lines: labelLines(config.labelFields, record?.properties),
            qrSvg: await qrSvg(itemQrPayload(id, config.qrTemplate)),
        };
    }));
    const html = labelSheetHtml(labels, {
        layout: layout.name,
        widthMm: config.labelWidthMm,
        heightMm: config.labelHeightMm,
        skip,
        autoPrint: config.autoPrint,
    });
    const dir = path.join(storageDir ?? os.tmpdir(), 'item-labels');
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, `labels-${randomBytes(8).toString('hex')}.html`);
    await fs.promises.writeFile(file, html, 'utf8');
    await vscode.env.openExternal(vscode.Uri.file(file));
}

export function registerItemProvider(context: vscode.ExtensionContext): void {
    storageDir = context.globalStorageUri.fsPath;
    const selector: vscode.DocumentSelector = LANGUAGES.map(language => ({ language, scheme: 'file' }));
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(selector, new ItemHoverProvider()),
        vscode.commands.registerCommand('scimax.item.new', newItem),
        vscode.commands.registerCommand('scimax.item.newBatch', newBatch),
        vscode.commands.registerCommand('scimax.item.assign', assignItem),
        vscode.commands.registerCommand('scimax.item.reassign', reassign),
        vscode.commands.registerCommand('scimax.item.createRecord', createRecord),
        vscode.commands.registerCommand('scimax.item.insertLink', insertItemLink),
        vscode.commands.registerCommand('scimax.item.goto', gotoItem),
        vscode.commands.registerCommand('scimax.item.whereUsed', whereUsed),
        vscode.commands.registerCommand('scimax.item.openLocation', (file: string, line: number) =>
            typeof file === 'string' && typeof line === 'number' ? openAt(file, line) : undefined),
        vscode.commands.registerCommand('scimax.item.scan', () => scan('goto')),
        vscode.commands.registerCommand('scimax.item.scanInsert', () => scan('insert')),
        vscode.commands.registerCommand('scimax.item.copyId', (id?: string) => copy(id, 'id')),
        vscode.commands.registerCommand('scimax.item.copyLink', (id?: string) => copy(id, 'link')),
        vscode.commands.registerCommand('scimax.item.copyQrText', (id?: string) => copy(id, 'qr')),
        vscode.commands.registerCommand('scimax.item.printLabels', printLabels),
    );
    registerItemDiagnostics(context, selector);
}
