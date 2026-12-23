/**
 * Scimax's own colours for TODO keywords, done keywords, citations, links,
 * cross-references and labels, drawn as decorations in registered theme
 * colours:
 *
 *   scimax.todoForeground      TODO, NEXT, WAIT, ... (not-done states)
 *   scimax.doneForeground      DONE, CANCELLED, ... (done states)
 *   scimax.citationForeground  cite:key links (green)
 *   scimax.linkForeground      other links and URLs (blue)
 *   scimax.refForeground       ref:, eqref:, cref:, ... (maroon)
 *   scimax.labelForeground     label: links and #+NAME: names (purple)
 *
 * Each has light, dark and high-contrast defaults (package.json
 * contributes.colors), and a theme or `workbench.colorCustomizations` can
 * set its own. This replaces forcing colours through
 * `editor.semanticTokenColorCustomizations` defaults, which act like user
 * settings and so override every theme. Everything else (headings,
 * tags, timestamps) takes the theme's colours through semanticTokenScopes.
 *
 * In Markdown and Quarto files only the TODO and done keywords of task
 * headings (`## TODO Title`) are coloured; otherwise they would take the
 * theme's heading colour wherever its semantic tokens do not apply.
 *
 * The ranges come from the same functions as the semantic tokens
 * (collectTokens, markdownTaskTokens), so the two always agree.
 * `scimax.highlighting.keywordColors` turns the decorations off.
 */

import * as vscode from 'vscode';
import { markdownTaskTokens } from '../parser/markdownTasks';
import { isMarkdownLike } from '../shared/markdownLike';
import { OrgSemanticTokenProvider, tokenTypeIndex, type TokenMatch } from './semanticTokenProvider';

/** Each coloured token type, its theme colour, and whether it is bold. */
const STYLES: Array<{ type: string; color: string; bold?: boolean }> = [
    { type: 'orgTodo', color: 'scimax.todoForeground', bold: true },
    { type: 'orgDone', color: 'scimax.doneForeground', bold: true },
    { type: 'orgCitation', color: 'scimax.citationForeground' },
    { type: 'orgLink', color: 'scimax.linkForeground' },
    { type: 'orgRef', color: 'scimax.refForeground' },
    { type: 'orgLabel', color: 'scimax.labelForeground' },
];

/** The decoration for each token type index, while the colours are on. */
let decorations: Map<number, vscode.TextEditorDecorationType> | undefined;

const provider = new OrgSemanticTokenProvider();
const timers = new Map<string, NodeJS.Timeout>();

function enabled(): boolean {
    return vscode.workspace.getConfiguration('scimax.highlighting').get<boolean>('keywordColors', true);
}

function createDecorationTypes(): void {
    decorations = new Map(STYLES.map(s => [tokenTypeIndex(s.type), vscode.window.createTextEditorDecorationType({
        color: new vscode.ThemeColor(s.color),
        fontWeight: s.bold ? 'bold' : undefined,
    })]));
}

function disposeDecorationTypes(): void {
    decorations?.forEach(d => d.dispose());
    decorations = undefined;
}

function isColoured(document: vscode.TextDocument): boolean {
    return (document.languageId === 'org' || isMarkdownLike(document.languageId)) && document.uri.scheme === 'file';
}

/** The tokens to colour: all of org's, or a Markdown document's TODO and done keywords. */
export function keywordTokens(document: vscode.TextDocument): Array<Omit<TokenMatch, 'tokenModifiers'>> {
    if (!isMarkdownLike(document.languageId)) return provider.collectTokens(document);
    return markdownTaskTokens(document.getText())
        .filter(t => t.kind === 'todo' || t.kind === 'done')
        .map(t => ({
            line: t.line,
            startChar: t.start,
            length: t.length,
            tokenType: tokenTypeIndex(t.kind === 'done' ? 'orgDone' : 'orgTodo'),
        }));
}

function update(editor: vscode.TextEditor): void {
    if (!decorations || !isColoured(editor.document)) return;
    const ranges = new Map<number, vscode.Range[]>([...decorations.keys()].map(k => [k, []]));
    for (const t of keywordTokens(editor.document)) {
        ranges.get(t.tokenType)?.push(new vscode.Range(t.line, t.startChar, t.line, t.startChar + t.length));
    }
    for (const [type, decoration] of decorations) editor.setDecorations(decoration, ranges.get(type)!);
}

function updateVisible(): void {
    for (const editor of vscode.window.visibleTextEditors) update(editor);
}

function schedule(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    const pending = timers.get(key);
    if (pending) clearTimeout(pending);
    timers.set(key, setTimeout(() => {
        timers.delete(key);
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document === document) update(editor);
        }
    }, 150));
}

export function registerKeywordColors(context: vscode.ExtensionContext): void {
    if (enabled()) createDecorationTypes();
    updateVisible();
    context.subscriptions.push(
        vscode.window.onDidChangeVisibleTextEditors(updateVisible),
        vscode.workspace.onDidChangeTextDocument(e => {
            if (decorations && isColoured(e.document)) schedule(e.document);
        }),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (!e.affectsConfiguration('scimax.highlighting.keywordColors')) return;
            disposeDecorationTypes();
            if (enabled()) createDecorationTypes();
            updateVisible();
        }),
        { dispose: () => { disposeDecorationTypes(); timers.forEach(clearTimeout); timers.clear(); } },
    );
}
