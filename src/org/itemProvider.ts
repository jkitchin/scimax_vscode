/**
 * Lab item IDs in the editor: `[[item:S-7K3QX9]]` links to samples,
 * reagents, instruments and other physical things.
 *
 * - Hover a link (or an `:ITEM_ID:` property) for its QR code, its record
 *   heading, and links to copy the ID, the org link or the QR text, print a
 *   label, or go to the record.
 * - scimax.item.new makes an ID of a chosen kind: on a heading it becomes
 *   the heading's `:ITEM_ID:`, elsewhere an `[[item:...]]` link is inserted.
 * - scimax.item.assign gives the heading at point an ID.
 * - scimax.item.insertLink picks a known item and inserts a link to it.
 * - scimax.item.goto opens an item's record heading (also C-c C-o and
 *   clicking the link).
 * - scimax.item.printLabels writes a page of QR labels and opens it in the
 *   browser to print.
 *
 * The pure parts (ID format, link syntax, label page) live in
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
    collectItemIds,
    findItemRecord,
    generateItemId,
    headingTitle,
    isValidItemId,
    isValidItemPrefix,
    itemIdPropertyValue,
    itemKindOf,
    itemLink,
    itemLinkAt,
    itemQrPayload,
    labelSheetHtml,
    normalizeItemKinds,
} from '../parser/itemIds';
import { getDatabase } from '../database/lazyDb';
import { getHeadingLevel } from './speedCommands/context';
import { setPropertyValue } from './speedCommands/metadata';

const LANGUAGES = ['org', 'markdown', 'quarto'];

/** Commands the hover's links may run. */
const HOVER_COMMANDS = [
    'scimax.item.copyId',
    'scimax.item.copyLink',
    'scimax.item.copyQrText',
    'scimax.item.printLabels',
    'scimax.item.goto',
];

interface ItemSettings {
    kinds: ItemKind[];
    idLength: number;
    qrTemplate: string;
    labelWidthMm: number;
    labelHeightMm: number;
    autoPrint: boolean;
}

function settings(): ItemSettings {
    const config = vscode.workspace.getConfiguration('scimax.item');
    const length = config.get<number>('idLength', DEFAULT_ITEM_ID_LENGTH);
    return {
        kinds: normalizeItemKinds(config.get('kinds')),
        idLength: Number.isInteger(length) && length >= 4 && length <= 32 ? length : DEFAULT_ITEM_ID_LENGTH,
        qrTemplate: config.get<string>('qrTemplate', DEFAULT_QR_TEMPLATE),
        labelWidthMm: config.get<number>('label.widthMm', 50),
        labelHeightMm: config.get<number>('label.heightMm', 25),
        autoPrint: config.get<boolean>('label.autoPrint', true),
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
// Records: the heading whose :ITEM_ID: is the ID
// ---------------------------------------------------------------------------

interface ItemRecord {
    filePath: string;
    /** 0-based line of the heading */
    line: number;
    title: string;
}

/** The record heading of an ID: open org documents first, then the database. */
async function findRecord(id: string): Promise<ItemRecord | undefined> {
    for (const doc of vscode.workspace.textDocuments) {
        if (doc.languageId !== 'org' || doc.uri.scheme !== 'file') continue;
        const found = findItemRecord(doc.getText(), id);
        if (found) return { filePath: doc.uri.fsPath, line: found.headingLine, title: found.title };
    }
    try {
        const db = await getDatabase();
        if (!db) return undefined;
        const rows = await db.searchHeadingsFiltered({ properties: [{ key: ITEM_ID_PROPERTY, value: id }], limit: 50 });
        for (const row of rows) {
            const props = parseProps(row.properties);
            if (props[ITEM_ID_PROPERTY]?.toLowerCase() !== id.toLowerCase()) continue;
            // The index may be stale: confirm the line in the file when we can.
            const located = locateInFile(row.file_path, id);
            return located ?? { filePath: row.file_path, line: Math.max(0, Number(row.line_number) - 1), title: row.title };
        }
    } catch {
        // No database: only open documents are searched.
    }
    return undefined;
}

function locateInFile(filePath: string, id: string): ItemRecord | undefined {
    try {
        const found = findItemRecord(fs.readFileSync(filePath, 'utf8'), id);
        return found && { filePath, line: found.headingLine, title: found.title };
    } catch {
        return undefined;
    }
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

/** Every item with a record: the database's, plus open org documents' (which win). */
async function knownItems(): Promise<KnownItem[]> {
    const items = new Map<string, KnownItem>();
    try {
        const db = await getDatabase();
        const rows = db ? await db.searchHeadingsFiltered({ properties: [{ key: ITEM_ID_PROPERTY }], limit: 5000 }) : [];
        for (const row of rows) {
            const props = parseProps(row.properties);
            const id = props[ITEM_ID_PROPERTY];
            if (id && isValidItemId(id)) {
                items.set(id, { id, title: row.title, filePath: row.file_path, kind: props[ITEM_KIND_PROPERTY] });
            }
        }
    } catch {
        // No database.
    }
    for (const doc of vscode.workspace.textDocuments) {
        if (doc.languageId !== 'org' || doc.uri.scheme !== 'file') continue;
        const lines = doc.getText().split(/\r?\n/);
        let title = '';
        let kind: string | undefined;
        for (let i = 0; i < lines.length; i++) {
            const h = lines[i].match(/^\*+\s+(.*)$/);
            if (h) { title = headingTitle(h[1]); kind = undefined; continue; }
            const k = lines[i].match(/^\s*:ITEM_KIND:\s+(.+?)\s*$/i);
            if (k) kind = k[1];
            const id = itemIdPropertyValue(lines[i]);
            if (id) items.set(id, { id, title, filePath: doc.uri.fsPath, kind });
        }
    }
    return [...items.values()];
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

class ItemHoverProvider implements vscode.HoverProvider {
    async provideHover(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
        const hit = itemAt(document, position);
        if (!hit) return undefined;
        const { id } = hit;
        const config = settings();
        const payload = itemQrPayload(id, config.qrTemplate);
        const [svg, record] = await Promise.all([qrSvg(payload).catch(() => undefined), findRecord(id)]);

        const md = new vscode.MarkdownString();
        md.supportHtml = true;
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
            md.appendMarkdown(`*No heading with \`:ITEM_ID: ${id}\` found*\n\n`);
        }
        if (payload !== id) md.appendMarkdown(`QR: \`${payload.replace(/`/g, "'")}\`\n\n`);
        md.appendMarkdown([
            commandLink('$(copy) ID', 'scimax.item.copyId', [id]),
            commandLink('$(link) Link', 'scimax.item.copyLink', [id]),
            ...(payload !== id ? [commandLink('$(copy) QR text', 'scimax.item.copyQrText', [id])] : []),
            commandLink('$(printer) Label', 'scimax.item.printLabels', [[id]]),
        ].join(' &nbsp; '));
        md.supportThemeIcons = true;
        return new vscode.Hover(md, hit.range);
    }
}

function escapeMd(text: string): string {
    return text.replace(/[\\`*_[\]<>]/g, c => '\\' + c);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** The ID passed to a command, or the one at the cursor, or one asked for. */
async function resolveId(arg: unknown, prompt: string): Promise<string | undefined> {
    if (typeof arg === 'string' && isValidItemId(arg)) return arg;
    const editor = vscode.window.activeTextEditor;
    if (editor) {
        const hit = itemAt(editor.document, editor.selection.active);
        if (hit) return hit.id;
    }
    const items = await knownItems();
    if (items.length) return (await pickItem(items, prompt))?.id;
    const typed = await vscode.window.showInputBox({ prompt, placeHolder: 'e.g. S-7K3QX9' });
    const id = typed?.trim().replace(/^item:/i, '');
    return id && isValidItemId(id) ? id : undefined;
}

async function pickItem(items: KnownItem[], placeHolder: string): Promise<KnownItem | undefined> {
    const picked = await vscode.window.showQuickPick(
        items.map(item => ({
            label: item.id,
            description: item.title,
            detail: [item.kind, path.basename(item.filePath)].filter(Boolean).join(' · '),
            item,
        })),
        { placeHolder, matchOnDescription: true, matchOnDetail: true },
    );
    return picked?.item;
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

/** A fresh ID that no known item already has. */
async function freshId(prefix: string, length: number): Promise<string> {
    const taken = new Set((await knownItems()).map(i => i.id.toUpperCase()));
    for (let i = 0; i < 20; i++) {
        const id = generateItemId(prefix, length);
        if (!taken.has(id)) return id;
    }
    return generateItemId(prefix, length);
}

function enclosingHeading(document: vscode.TextDocument, fromLine: number): number {
    for (let i = fromLine; i >= 0; i--) {
        if (/^\*+\s/.test(document.lineAt(i).text)) return i;
    }
    return -1;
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
    announce(id, 'assigned to this heading; its link is on the clipboard');
}

async function announce(id: string, what: string): Promise<void> {
    const choice = await vscode.window.showInformationMessage(`${id} ${what}.`, 'Print label');
    if (choice === 'Print label') await printLabels([id]);
}

async function newItem(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const line = editor.selection.active.line;
    if (editor.document.languageId === 'org' && getHeadingLevel(editor.document, line) > 0) {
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
    announce(id, 'inserted');
}

async function assignItem(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'org') {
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

async function gotoItem(arg?: unknown): Promise<void> {
    const id = await resolveId(arg, 'Item to go to');
    if (!id) return;
    const record = await findRecord(id);
    if (!record) {
        const choice = await vscode.window.showInformationMessage(
            `No heading has :ITEM_ID: ${id}.`, 'Search mentions');
        if (choice === 'Search mentions') {
            await vscode.commands.executeCommand('workbench.action.findInFiles', {
                query: id, isRegex: false, matchWholeWord: true, triggerSearch: true,
            });
        }
        return;
    }
    const doc = await vscode.workspace.openTextDocument(record.filePath);
    const editor = await vscode.window.showTextDocument(doc);
    const pos = new vscode.Position(record.line, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

async function copy(arg: unknown, what: 'id' | 'link' | 'qr'): Promise<void> {
    const id = await resolveId(arg, 'Item to copy');
    if (!id) return;
    const text = what === 'id' ? id : what === 'link' ? itemLink(id) : itemQrPayload(id, settings().qrTemplate);
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`Copied ${text}`, 3000);
}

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

async function printLabels(arg?: unknown): Promise<void> {
    const ids = Array.isArray(arg) ? arg.filter((x): x is string => typeof x === 'string' && isValidItemId(x))
        : typeof arg === 'string' && isValidItemId(arg) ? [arg]
        : await idsToPrint();
    if (!ids.length) return;
    const config = settings();
    const labels = await Promise.all(ids.map(async id => ({
        id,
        title: (await findRecord(id))?.title,
        qrSvg: await qrSvg(itemQrPayload(id, config.qrTemplate)),
    })));
    const html = labelSheetHtml(labels, {
        widthMm: config.labelWidthMm,
        heightMm: config.labelHeightMm,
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
        vscode.commands.registerCommand('scimax.item.assign', assignItem),
        vscode.commands.registerCommand('scimax.item.insertLink', insertItemLink),
        vscode.commands.registerCommand('scimax.item.goto', gotoItem),
        vscode.commands.registerCommand('scimax.item.copyId', (id?: string) => copy(id, 'id')),
        vscode.commands.registerCommand('scimax.item.copyLink', (id?: string) => copy(id, 'link')),
        vscode.commands.registerCommand('scimax.item.copyQrText', (id?: string) => copy(id, 'qr')),
        vscode.commands.registerCommand('scimax.item.printLabels', printLabels),
    );
}
