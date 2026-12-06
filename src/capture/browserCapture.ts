/**
 * Capture from the browser through `vscode://jkitchin.scimax-vscode/...`
 * URIs, as org-protocol does for Emacs. A bookmarklet sends the page; these
 * routes turn it into text:
 *
 *   /capture     selected text as a quote, with source link and date
 *   /store-link  a link to the page, for the next Insert Link (C-c C-l)
 *   /cite        the page's paper (by DOI) added to the bibliography and cited
 *
 * A URI can come from any web page, so the routes only ever insert text,
 * cap its size (see browserCaptureFormat), and ask before writing anything.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { JournalManager } from '../journal/journalManager';
import type { ReferenceManager } from '../references/referenceManager';
import { formatCitation, formatCitationLink } from '../references/bibtexParser';
import { storeExternalLink } from '../org/scimaxOrg';
import { registerUriRoute } from '../utils/uriHandler';
import { extensionLogger as log } from '../utils/logger';
import {
    CapturePayload, bookmarklet, doiFromUrl, formatCapture, normalizeDoi,
    orgLinkDescription, orgLinkTarget, parseCaptureQuery,
} from './browserCaptureFormat';

type Target = { kind: 'journal' } | { kind: 'editor'; editor: vscode.TextEditor };

const JOURNAL = "Today's Journal";
const HERE = 'At Cursor';

function isNoteEditor(editor: vscode.TextEditor | undefined): editor is vscode.TextEditor {
    if (!editor || editor.document.isUntitled) return false;
    const lang = editor.document.languageId;
    return lang === 'org' || lang === 'markdown' || lang === 'quarto';
}

/** Short preview of a capture for the confirmation dialog. */
function preview(payload: CapturePayload): string {
    const parts = [payload.title, payload.url].filter(Boolean) as string[];
    if (payload.text) {
        parts.push('', payload.text.length > 600 ? payload.text.slice(0, 600) + '…' : payload.text);
    }
    return parts.join('\n');
}

/**
 * Ask where the capture goes: today's journal, or the cursor in the note
 * that was active when the link arrived. Undefined when cancelled.
 */
async function chooseTarget(message: string, detail: string, active: vscode.TextEditor | undefined,
    journal: JournalManager): Promise<Target | undefined> {
    const journalPath = journal.getTodayEntry().path;
    const here = isNoteEditor(active) && active.document.uri.fsPath !== journalPath ? active : undefined;
    const buttons = here ? [JOURNAL, HERE] : [JOURNAL];
    const where = here ? `${detail}\n\n${HERE}: ${path.basename(here.document.uri.fsPath)}` : detail;
    const choice = await vscode.window.showInformationMessage(message, { modal: true, detail: where }, ...buttons);
    if (choice === JOURNAL) return { kind: 'journal' };
    if (choice === HERE && here) return { kind: 'editor', editor: here };
    return undefined;
}

function isMarkdownDoc(document: vscode.TextDocument): boolean {
    return document.languageId !== 'org' && !document.fileName.endsWith('.org');
}

/** Insert capture text at the target and show it. */
async function insertCapture(target: Target, journal: JournalManager,
    build: (markdown: boolean, heading: boolean) => string): Promise<void> {
    if (target.kind === 'journal') {
        const editor = await journal.openEntry(new Date());
        const doc = editor.document;
        const text = build(isMarkdownDoc(doc), true);
        const end = doc.lineAt(doc.lineCount - 1).range.end;
        const existing = doc.getText();
        const sep = existing.length === 0 ? '' : existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
        await editor.edit(eb => eb.insert(end, sep + text));
        const last = editor.document.lineCount - 1;
        const pos = new vscode.Position(last, 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        return;
    }
    const editor = await vscode.window.showTextDocument(target.editor.document, target.editor.viewColumn);
    const pos = editor.selection.active;
    const atLineStart = editor.document.lineAt(pos.line).text.slice(0, pos.character).trim() === '';
    const text = build(isMarkdownDoc(editor.document), false);
    await editor.edit(eb => eb.insert(pos, (atLineStart ? '' : '\n') + text));
}

async function handleCapture(uri: vscode.Uri, journal: JournalManager): Promise<void> {
    const active = vscode.window.activeTextEditor;
    const payload = parseCaptureQuery(uri.query);
    if (!payload) {
        vscode.window.showWarningMessage('Scimax: the capture link carried nothing to capture.');
        return;
    }
    const target = await chooseTarget(
        payload.text ? 'Capture this quote?' : 'Capture this page?', preview(payload), active, journal);
    if (!target) return;
    const now = new Date();
    await insertCapture(target, journal, (markdown, heading) => formatCapture(payload, now, { heading, markdown }));
}

async function handleStoreLink(uri: vscode.Uri): Promise<void> {
    const payload = parseCaptureQuery(uri.query);
    if (!payload?.url) {
        vscode.window.showWarningMessage('Scimax: the store-link link has no web address.');
        return;
    }
    const description = orgLinkDescription(payload.title ?? payload.url);
    storeExternalLink(orgLinkTarget(payload.url), description);
    vscode.window.showInformationMessage(`Scimax: stored link "${description}". Insert it with Insert Link (C-c C-l).`);
}

/** The bibliography new entries go to: the first configured, else an open .bib. */
function targetBibFile(manager: ReferenceManager): string | undefined {
    const files = manager.getConfig().bibliographyFiles;
    if (files.length > 0) {
        const home = process.env.HOME || process.env.USERPROFILE || '';
        return files[0].replace(/^~/, home);
    }
    return vscode.workspace.textDocuments.find(d => d.languageId === 'bibtex')?.uri.fsPath;
}

async function handleCite(uri: vscode.Uri, journal: JournalManager,
    getManager: () => ReferenceManager | undefined): Promise<void> {
    const active = vscode.window.activeTextEditor;
    const manager = getManager();
    if (!manager) {
        vscode.window.showErrorMessage('Scimax: references are not available, so the paper cannot be cited.');
        return;
    }
    const payload = parseCaptureQuery(uri.query) ?? {};
    let doi = payload.doi ?? doiFromUrl(payload.url);
    if (!doi) {
        const typed = await vscode.window.showInputBox({
            prompt: `No DOI found on ${payload.title ?? 'the page'}. Enter one to cite it.`,
            placeHolder: '10.1000/example',
            validateInput: v => (normalizeDoi(v) ? null : 'A DOI starts with 10.'),
        });
        doi = normalizeDoi(typed);
        if (!doi) return;
    }

    let key: string;
    let message: string;
    let detail: string;
    let addEntry: (() => Promise<void>) | undefined;
    const existing = manager.findByDOI(doi);
    if (existing) {
        key = existing.entry.key;
        message = `Cite ${key}?`;
        detail = `Already in ${path.basename(existing.sourceFile)}.\n\n${formatCitation(existing.entry, 'full')}`;
    } else {
        const bib = targetBibFile(manager);
        if (!bib) {
            vscode.window.showErrorMessage(
                'Scimax: no bibliography to add the paper to. Set scimax.ref.bibliographyFiles or open a .bib file.');
            return;
        }
        const entry = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: `Looking up ${doi}…` },
            () => manager.fetchFromDOI(doi as string));
        if (!entry) {
            vscode.window.showErrorMessage(`Scimax: no record found for DOI ${doi}.`);
            return;
        }
        key = entry.key;
        message = `Add ${entry.key} to ${path.basename(bib)} and cite it?`;
        detail = formatCitation(entry, 'full');
        addEntry = async () => {
            await manager.addEntryWithUniqueKey(entry, bib);
            key = entry.key;
        };
    }

    const target = await chooseTarget(message, detail, active, journal);
    if (!target) return;
    if (addEntry) await addEntry();

    const config = manager.getConfig();
    const paper: CapturePayload = { ...payload, url: payload.url ?? `https://doi.org/${doi}` };
    const now = new Date();
    await insertCapture(target, journal, (markdown, heading) => {
        const cite = formatCitationLink(key, config.defaultCiteStyle, markdown ? 'markdown' : 'org',
            undefined, undefined, config.citationSyntax, config.citationLinkStyle);
        return formatCapture(paper, now, { heading, markdown, extra: cite });
    });
    log.info(`Cited ${key} from browser capture`);
}

const BOOKMARKLETS = [
    { label: 'Scimax Capture', route: 'capture' as const, description: 'Selected text as a quote, with link and date' },
    { label: 'Scimax Cite', route: 'cite' as const, description: 'The page\'s paper into the bibliography, with a citation' },
    { label: 'Scimax Store Link', route: 'store-link' as const, description: 'A link to the page for Insert Link' },
];

/** Register the browser capture routes and the bookmarklet command. */
export function registerBrowserCapture(context: vscode.ExtensionContext, journal: JournalManager,
    getManager: () => ReferenceManager | undefined): void {
    context.subscriptions.push(
        registerUriRoute('/capture', uri => handleCapture(uri, journal)),
        registerUriRoute('/store-link', uri => handleStoreLink(uri)),
        registerUriRoute('/cite', uri => handleCite(uri, journal, getManager)),
        vscode.commands.registerCommand('scimax.capture.copyBookmarklet', async () => {
            const pick = await vscode.window.showQuickPick(BOOKMARKLETS, {
                placeHolder: 'Copy which bookmarklet? Paste it as the URL of a new browser bookmark.',
            });
            if (!pick) return;
            await vscode.env.clipboard.writeText(bookmarklet(pick.route));
            vscode.window.showInformationMessage(
                `Copied the ${pick.label} bookmarklet. Make a bookmark named "${pick.label}" and paste it as the URL.`);
        }),
    );
}
