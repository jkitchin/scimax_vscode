/**
 * Open a file the way a person following a link expects to see it: an
 * Excalidraw drawing in a drawing editor and an image (SVG included) in VS
 * Code's image preview, rather than as SVG/JSON text. Other files open in
 * their default editor.
 *
 * Also the commands that switch an SVG or drawing between its text and its
 * preview (Cmd+Shift+V / Ctrl+Shift+V, like Markdown's preview).
 */
import * as path from 'path';
import * as vscode from 'vscode';

const DRAWING_RE = /\.excalidraw(\.json|\.svg)?$/i;
const EXCALIDRAW_PNG_RE = /\.excalidraw\.png$/i;
const IMAGE_RE = /\.(svg|png|jpe?g|gif|webp|bmp|ico|avif)$/i;

/** VS Code's built-in image preview (the media-preview extension). */
const IMAGE_PREVIEW = 'imagePreview.previewEditor';
const SCIMAX_EXCALIDRAW = 'scimax.excalidraw';
const POMDTR_EXCALIDRAW = 'editor.excalidraw';

/** The editor that previews this file, or undefined if it has none. */
export function previewEditorFor(filePath: string): string | undefined {
    if (EXCALIDRAW_PNG_RE.test(filePath)) return POMDTR_EXCALIDRAW;
    if (DRAWING_RE.test(filePath)) {
        const choice = vscode.workspace.getConfiguration('scimax.excalidraw').get<string>('editor', 'scimax');
        return choice === 'pomdtr' ? POMDTR_EXCALIDRAW : SCIMAX_EXCALIDRAW;
    }
    if (IMAGE_RE.test(filePath)) return IMAGE_PREVIEW;
    return undefined;
}

/** True when following a link to this file should show a preview, not text. */
export function isViewable(filePath: string): boolean {
    return previewEditorFor(filePath) !== undefined;
}

/**
 * Open `uri` in its preview editor. Falls back to the image preview for a
 * drawing whose editor is not installed, and to VS Code's default otherwise.
 */
export async function openViewable(uri: vscode.Uri, viewColumn?: vscode.ViewColumn): Promise<void> {
    const editor = previewEditorFor(uri.fsPath);
    const tries = editor ? [editor] : [];
    if (editor && editor !== IMAGE_PREVIEW && IMAGE_RE.test(uri.fsPath)) tries.push(IMAGE_PREVIEW);
    for (const id of tries) {
        try {
            await vscode.commands.executeCommand('vscode.openWith', uri, id, viewColumn);
            return;
        } catch {
            // Editor not available (e.g. the Excalidraw extension is not installed)
        }
    }
    await vscode.commands.executeCommand('vscode.open', uri, viewColumn);
}

/**
 * File types VS Code cannot show (Office and iWork documents, archives). A
 * link to one opens it in the system's default app instead.
 */
export const DEFAULT_OPEN_EXTERNALLY = [
    'doc', 'docx', 'docm', 'dot', 'dotx', 'rtf', 'odt', 'pages',
    'ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'pot', 'potx', 'odp', 'key',
    'xls', 'xlsx', 'xlsm', 'xlsb', 'ods', 'numbers',
    'vsd', 'vsdx', 'pub', 'mpp', 'one', 'msg', 'eml',
    'zip', 'dmg', 'pkg', 'exe', 'msi',
];

/** Extensions (lower case, no dot) from scimax.links.openExternally. */
function externalExtensions(): Set<string> {
    const setting = vscode.workspace.getConfiguration('scimax.links').get<unknown>('openExternally');
    const list = Array.isArray(setting) ? setting : DEFAULT_OPEN_EXTERNALLY;
    return new Set(list.map(e => String(e).toLowerCase().replace(/^\*?\./, '')));
}

/** True when a link to this file should open in the system's default app. */
export function opensExternally(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase().slice(1);
    return ext !== '' && externalExtensions().has(ext);
}

/**
 * Open a file in the system's default app (PowerPoint, Word, Keynote, ...),
 * as `open` / `xdg-open` / `start` would. A missing file is reported, not
 * created.
 */
export async function openExternally(uri: vscode.Uri): Promise<void> {
    try {
        await vscode.workspace.fs.stat(uri);
    } catch {
        vscode.window.showWarningMessage(`File not found: ${uri.fsPath}`);
        return;
    }
    const ok = await vscode.env.openExternal(uri);
    if (!ok) vscode.window.showErrorMessage(`Could not open ${path.basename(uri.fsPath)} with the system's default app`);
}

export const OPEN_EXTERNALLY_VIEW_TYPE = 'scimax.openExternally';

/**
 * The default editor for .docx, .pptx and the other types VS Code cannot show
 * (package.json customEditors). Instead of VS Code's "file is not displayed"
 * page, opening one from the Explorer, Quick Open or a link hands it to the
 * system's default app and closes the tab. A type taken out of
 * scimax.links.openExternally reopens in VS Code's own editor.
 */
export class OpenExternallyEditorProvider implements vscode.CustomReadonlyEditorProvider {
    openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
        return { uri, dispose: () => { /* nothing held */ } };
    }

    async resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): Promise<void> {
        const uri = document.uri;
        const name = path.basename(uri.fsPath);
        panel.webview.html = `<!DOCTYPE html><html><body style="font-family: var(--vscode-font-family); padding: 1em;">Opening ${escapeHtml(name)} in the system's default app&hellip;</body></html>`;
        if (opensExternally(uri.fsPath)) {
            panel.dispose();
            await openExternally(uri);
        } else {
            const column = panel.viewColumn;
            panel.dispose();
            await vscode.commands.executeCommand('vscode.openWith', uri, 'default', column);
        }
    }
}

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/** The file of the active tab, text or custom editor. */
function activeFile(): vscode.Uri | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) return input.uri;
    return vscode.window.activeTextEditor?.document.uri;
}

/**
 * Cmd+Shift+V in an SVG or drawing's text: show it as an image / drawing in
 * place of the text, as Markdown's preview does.
 */
async function showPreview(uri?: vscode.Uri): Promise<void> {
    const target = uri instanceof vscode.Uri ? uri : activeFile();
    if (!target) return;
    if (!isViewable(target.fsPath)) {
        vscode.window.showInformationMessage(`Scimax: no preview for ${path.basename(target.fsPath)}`);
        return;
    }
    const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === target.toString());
    if (doc?.isDirty) await doc.save();
    await openViewable(target, vscode.ViewColumn.Active);
}

/** Back from the preview to the file's text. */
async function showSource(uri?: vscode.Uri): Promise<void> {
    const target = uri instanceof vscode.Uri ? uri : activeFile();
    if (!target) return;
    await vscode.commands.executeCommand('vscode.openWith', target, 'default', vscode.ViewColumn.Active);
}

export function registerViewableCommands(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.file.showPreview', showPreview),
        vscode.commands.registerCommand('scimax.file.showSource', showSource),
        vscode.window.registerCustomEditorProvider(OPEN_EXTERNALLY_VIEW_TYPE, new OpenExternallyEditorProvider()),
    );
}
