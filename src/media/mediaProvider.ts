/**
 * Getting photos, recordings and files into a notebook.
 *
 * 1. Paste and drop (org files):
 *    - Ctrl/Cmd+V with an image on the clipboard (a screenshot, an image
 *      copied in a browser, a photo copied on an iPhone with Universal
 *      Clipboard) saves it in the notebook's media folder and inserts a link.
 *      With text on the clipboard it is the normal paste. On Windows (and
 *      with scimax.media.pasteImage on macOS) copied files work too.
 *    - Shift+drag files (e.g. from AirDrop's Downloads) into an org file:
 *      files outside the workspace are copied into the media folder.
 * 2. Phone inbox: an iOS Shortcut saves photos, recordings and notes (with
 *    an optional caption and scanned item IDs) to a synced folder, by
 *    default iCloud Drive/Scimax Inbox. scimax.media.insertFromInbox moves
 *    the chosen captures into the notebook's media folder and inserts them;
 *    a status bar counter shows how many are waiting.
 *
 * The pure parts are in ./mediaCapture.ts.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import {
    Capture,
    InboxFile,
    MediaKind,
    ageText,
    extOf,
    filePathsInText,
    groupInbox,
    inboxEntry,
    insertText,
    linkPath,
    mediaFileName,
    mediaKind,
    needsImageConversion,
    parseCaptureMeta,
    sizeText,
    uniqueName,
} from './mediaCapture';
import { createLogger } from '../utils/logger';

const log = createLogger('Media');

const NOTE_LANGUAGES = ['org', 'markdown', 'quarto'];

interface MediaSettings {
    inboxFolder: string;
    folder: string;
    moveFromInbox: boolean;
    imageWidth: number;
    statusBar: boolean;
    qrTemplate: string;
}

function settings(): MediaSettings {
    const config = vscode.workspace.getConfiguration('scimax.media');
    const width = config.get<number>('imageWidth', 600);
    return {
        inboxFolder: resolveInboxFolder(config.get<string>('inboxFolder', '')),
        folder: (config.get<string>('folder', 'media') || 'media').trim(),
        moveFromInbox: config.get<boolean>('moveFromInbox', true),
        imageWidth: Number.isFinite(width) && width >= 0 ? Math.floor(width) : 600,
        statusBar: config.get<boolean>('inboxStatusBar', true),
        qrTemplate: vscode.workspace.getConfiguration('scimax.item').get<string>('qrTemplate', '{id}'),
    };
}

/** The inbox folder: the setting (with ~ expanded), or iCloud Drive's Scimax Inbox. */
function resolveInboxFolder(setting: string): string {
    const s = setting.trim();
    if (s) return s.startsWith('~') ? path.join(os.homedir(), s.slice(1)) : s;
    if (process.platform === 'darwin') {
        return path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Scimax Inbox');
    }
    if (process.platform === 'win32') {
        return path.join(os.homedir(), 'iCloudDrive', 'Scimax Inbox');
    }
    return '';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function run(command: string, args: string[], timeoutMs = 15000): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise(resolve => {
        execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
            resolve({ code: error ? 1 : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        });
    });
}

function isNoteDoc(doc: vscode.TextDocument): boolean {
    return doc.uri.scheme === 'file' && NOTE_LANGUAGES.includes(doc.languageId);
}

function formatOf(doc: vscode.TextDocument): 'org' | 'markdown' {
    return doc.languageId === 'org' || doc.fileName.endsWith('.org') ? 'org' : 'markdown';
}

function exists(p: string): boolean {
    try { fs.accessSync(p); return true; } catch { return false; }
}

/** Move a file, falling back to copy + delete across volumes. */
async function moveFile(src: string, dest: string): Promise<void> {
    try {
        await fs.promises.rename(src, dest);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        await fs.promises.copyFile(src, dest);
        await fs.promises.unlink(src);
    }
}

let heicWarned = false;

/** True when `file` is inside one of the workspace folders. */
function inWorkspace(file: string): boolean {
    return (vscode.workspace.workspaceFolders ?? []).some(f => {
        const rel = path.relative(f.uri.fsPath, file);
        return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    });
}

/**
 * Put a file in the document's media folder (converting HEIC/TIFF images
 * on macOS) and return its link path relative to the document.
 */
async function storeInMedia(
    src: string,
    doc: vscode.TextDocument,
    options: { move: boolean; date: Date; name?: string },
): Promise<string> {
    const docDir = path.dirname(doc.uri.fsPath);
    const mediaDir = path.resolve(docDir, settings().folder);
    await fs.promises.mkdir(mediaDir, { recursive: true });
    const original = options.name ?? path.basename(src);
    const convertTo = process.platform === 'darwin' ? needsImageConversion(original) : undefined;
    const name = uniqueName(mediaFileName(original, options.date, convertTo), n => exists(path.join(mediaDir, n)));
    const dest = path.join(mediaDir, name);
    let converted = false;
    if (convertTo) {
        const result = await run('sips', ['-s', 'format', convertTo === 'jpg' ? 'jpeg' : 'png', src, '--out', dest], 60000);
        converted = result.code === 0 && exists(dest);
        if (!converted) log.warn('sips could not convert image; keeping the original', { src, stderr: result.stderr });
    }
    if (converted) {
        if (options.move) await fs.promises.unlink(src).catch(() => undefined);
        return linkPath(path.relative(docDir, dest));
    }
    if (!convertTo && needsImageConversion(original) === 'jpg' && !heicWarned) {
        heicWarned = true;
        void vscode.window.showWarningMessage(
            `${original} is a HEIC photo, which VS Code and most browsers cannot show. `
            + 'Add a "Convert Image to JPEG" step to the phone Shortcut (see the Phone Inbox docs).');
    }
    const plainDest = convertTo
        ? path.join(mediaDir, uniqueName(mediaFileName(original, options.date), n => exists(path.join(mediaDir, n))))
        : dest;
    if (options.move) await moveFile(src, plainDest);
    else await fs.promises.copyFile(src, plainDest);
    return linkPath(path.relative(docDir, plainDest));
}

/** Insert text at the cursor on a line of its own. */
async function insertBlock(editor: vscode.TextEditor, text: string): Promise<void> {
    const pos = editor.selection.active;
    const line = editor.document.lineAt(pos.line);
    const before = line.text.slice(0, pos.character).trim() ? '\n' : '';
    const after = line.text.slice(pos.character).trim() ? '\n' : '';
    await editor.edit(edit => edit.insert(pos, before + text + after));
    void vscode.commands.executeCommand('scimax.imageOverlays.refresh', { silent: true }).then(() => undefined, () => undefined);
}

/**
 * The editor to insert into: the active org or Markdown file, or else
 * today's journal entry (cursor at its end).
 */
async function targetEditor(): Promise<vscode.TextEditor | undefined> {
    const active = vscode.window.activeTextEditor;
    if (active && isNoteDoc(active.document)) {
        if (active.document.isUntitled) {
            vscode.window.showInformationMessage('Save the file first, so the media folder has a place to go');
            return undefined;
        }
        return active;
    }
    try {
        await vscode.commands.executeCommand('scimax.journal.today');
    } catch {
        // No journal.
    }
    const journal = vscode.window.activeTextEditor;
    if (!journal || !isNoteDoc(journal.document)) {
        vscode.window.showInformationMessage('Open an org or Markdown file to insert into');
        return undefined;
    }
    const end = journal.document.lineAt(journal.document.lineCount - 1).range.end;
    journal.selection = new vscode.Selection(end, end);
    journal.revealRange(new vscode.Range(end, end));
    return journal;
}

// ---------------------------------------------------------------------------
// 1. Clipboard
// ---------------------------------------------------------------------------

type ClipboardContent = { kind: 'files'; paths: string[] } | { kind: 'image'; path: string } | undefined;

/** JXA: file URLs on the pasteboard, else image data written to argv[0].ext. */
const MAC_CLIPBOARD = `
ObjC.import('AppKit');
function run(argv) {
  const out = argv[0];
  const pb = $.NSPasteboard.generalPasteboard;
  const opts = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), $.NSPasteboardURLReadingFileURLsOnlyKey);
  const urls = pb.readObjectsForClassesOptions($.NSArray.arrayWithObject($.NSURL), opts);
  if (urls && !urls.isNil() && urls.count > 0) {
    const paths = [];
    for (let i = 0; i < urls.count; i++) paths.push(urls.objectAtIndex(i).path.js);
    return 'FILES\\n' + paths.join('\\n');
  }
  const types = [['public.jpeg', 'jpg'], ['public.png', 'png'], ['public.heic', 'heic'], ['public.tiff', 'tiff']];
  for (const [type, ext] of types) {
    const data = pb.dataForType(type);
    if (data && !data.isNil() && data.length > 0) {
      data.writeToFileAtomically(out + '.' + ext, true);
      return 'IMAGE ' + ext;
    }
  }
  return 'NONE';
}`;

function windowsClipboardScript(out: string): string {
    const q = out.replace(/'/g, "''");
    return `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$files = [System.Windows.Forms.Clipboard]::GetFileDropList()
if ($files -and $files.Count -gt 0) { Write-Output 'FILES'; foreach ($f in $files) { Write-Output $f }; exit 0 }
$img = [System.Windows.Forms.Clipboard]::GetImage()
if ($img) { $img.Save('${q}.png', [System.Drawing.Imaging.ImageFormat]::Png); Write-Output 'IMAGE png'; exit 0 }
Write-Output 'NONE'
`;
}

async function linuxClipboard(out: string): Promise<ClipboardContent> {
    const wayland = !!process.env.WAYLAND_DISPLAY;
    const types = wayland
        ? await run('wl-paste', ['--list-types'], 5000)
        : await run('xclip', ['-selection', 'clipboard', '-t', 'TARGETS', '-o'], 5000);
    if (types.code !== 0) return undefined;
    const list = types.stdout.split(/\r?\n/).map(t => t.trim());
    if (list.includes('text/uri-list')) {
        const uris = wayland
            ? await run('wl-paste', ['--type', 'text/uri-list'], 5000)
            : await run('xclip', ['-selection', 'clipboard', '-t', 'text/uri-list', '-o'], 5000);
        const paths = uris.stdout.split(/\r?\n/).filter(l => l.startsWith('file://')).map(l => vscode.Uri.parse(l.trim()).fsPath);
        if (paths.length) return { kind: 'files', paths };
    }
    const type = ['image/png', 'image/jpeg'].find(t => list.includes(t));
    if (!type) return undefined;
    const ext = type === 'image/png' ? 'png' : 'jpg';
    const file = `${out}.${ext}`;
    // Write via a shell-free pipe: read the bytes and save them ourselves.
    const data = await new Promise<Buffer | undefined>(resolve => {
        const args = wayland ? ['--type', type] : ['-selection', 'clipboard', '-t', type, '-o'];
        execFile(wayland ? 'wl-paste' : 'xclip', args, { encoding: 'buffer', maxBuffer: 200 * 1024 * 1024, timeout: 10000 },
            (error, stdout) => resolve(error ? undefined : stdout as Buffer));
    });
    if (!data?.length) return undefined;
    await fs.promises.writeFile(file, data);
    return { kind: 'image', path: file };
}

/** What the clipboard holds besides text: files, or an image (saved to a temp file). */
async function readClipboard(): Promise<ClipboardContent> {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scimax-paste-'));
    const out = path.join(tmpDir, `clipboard-${randomBytes(6).toString('hex')}`);
    const parse = (stdout: string): ClipboardContent => {
        const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines[0] === 'FILES') {
            // Nothing was written to the temp folder.
            fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
            return lines.length > 1 ? { kind: 'files', paths: lines.slice(1) } : undefined;
        }
        const m = lines[0]?.match(/^IMAGE (\w+)$/);
        return m && exists(`${out}.${m[1]}`) ? { kind: 'image', path: `${out}.${m[1]}` } : undefined;
    };
    try {
        if (process.platform === 'darwin') {
            const r = await run('osascript', ['-l', 'JavaScript', '-e', MAC_CLIPBOARD, out]);
            if (r.code !== 0) log.warn('Reading the clipboard failed', { stderr: r.stderr });
            return parse(r.stdout);
        }
        if (process.platform === 'win32') {
            const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', windowsClipboardScript(out)]);
            if (r.code !== 0) log.warn('Reading the clipboard failed', { stderr: r.stderr });
            return parse(r.stdout);
        }
        return await linuxClipboard(out);
    } catch (err) {
        log.warn('Reading the clipboard failed', { error: String(err) });
        return undefined;
    }
}

/** Org/Markdown text for one file put in the notebook. */
async function textForFile(file: string, doc: vscode.TextDocument, options: { move: boolean; date: Date; name?: string }): Promise<string> {
    const linked = inWorkspace(file) && !options.move
        ? linkPath(path.relative(path.dirname(doc.uri.fsPath), file))
        : await storeInMedia(file, doc, options);
    const kind: MediaKind = mediaKind(linked);
    return insertText({
        format: formatOf(doc),
        kind: kind === 'text' ? 'document' : kind,
        path: linked,
        name: path.basename(linked),
        date: options.date,
        imageWidth: settings().imageWidth,
    });
}

/**
 * Paste an image or copied files from the clipboard. Returns false when the
 * clipboard holds neither.
 */
async function pasteMedia(editor: vscode.TextEditor, options: { filesOnly?: boolean } = {}): Promise<boolean> {
    const content = await readClipboard();
    if (!content) return false;
    if (options.filesOnly && content.kind !== 'files') {
        await fs.promises.rm(path.dirname(content.path), { recursive: true, force: true }).catch(() => undefined);
        return false;
    }
    const doc = editor.document;
    const now = new Date();
    const blocks: string[] = [];
    if (content.kind === 'image') {
        blocks.push(await textForFile(content.path, doc, { move: true, date: now, name: `pasted.${extOf(content.path)}` }));
        await fs.promises.rm(path.dirname(content.path), { recursive: true, force: true }).catch(() => undefined);
    } else {
        for (const file of content.paths) {
            if (!exists(file) || fs.statSync(file).isDirectory()) continue;
            blocks.push(await textForFile(file, doc, { move: false, date: now }));
        }
    }
    if (!blocks.length) return false;
    await insertBlock(editor, blocks.join('\n'));
    return true;
}

/**
 * Ctrl/Cmd+V in org: the normal paste for text, else an image or files.
 * Text that is only paths of existing files may be how copied files show as
 * text (an iPhone photo by Universal Clipboard reads as its path in a
 * shared-pasteboard folder), so then the clipboard is asked for files; a
 * path copied as plain text ("Copy Path") still pastes as text.
 */
async function smartPaste(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const text = await vscode.env.clipboard.readText();
    if (!editor || !isNoteDoc(editor.document) || editor.document.isUntitled) {
        await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
        return;
    }
    if (text) {
        const isFile = (p: string) => {
            try {
                return fs.statSync(p).isFile();
            } catch {
                return false;
            }
        };
        if (!filePathsInText(text, isFile) || !(await pasteMedia(editor, { filesOnly: true }))) {
            await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
        }
        return;
    }
    if (!(await pasteMedia(editor))) {
        await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
    }
}

/** The explicit command: files first (even when the clipboard also has their names as text). */
async function pasteImageCommand(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isNoteDoc(editor.document)) {
        vscode.window.showInformationMessage('Open an org or Markdown file to paste into');
        return;
    }
    if (editor.document.isUntitled) {
        vscode.window.showInformationMessage('Save the file first, so the media folder has a place to go');
        return;
    }
    if (!(await pasteMedia(editor))) {
        vscode.window.showInformationMessage('No image or file on the clipboard');
    }
}

// ---------------------------------------------------------------------------
// Drop
// ---------------------------------------------------------------------------

class MediaDropProvider implements vscode.DocumentDropEditProvider {
    async provideDocumentDropEdits(
        document: vscode.TextDocument,
        _position: vscode.Position,
        dataTransfer: vscode.DataTransfer,
        token: vscode.CancellationToken,
    ): Promise<vscode.DocumentDropEdit | undefined> {
        if (document.uri.scheme !== 'file' || document.isUntitled) return undefined;
        const paths: string[] = [];
        const uriList = await dataTransfer.get('text/uri-list')?.asString();
        for (const line of (uriList ?? '').split(/\r?\n/)) {
            const l = line.trim();
            if (l.startsWith('file:')) paths.push(vscode.Uri.parse(l).fsPath);
        }
        const blobs: Array<{ name: string; data: Uint8Array }> = [];
        for (const [, item] of dataTransfer) {
            const file = item.asFile();
            if (!file) continue;
            if (file.uri?.scheme === 'file') {
                if (!paths.includes(file.uri.fsPath)) paths.push(file.uri.fsPath);
            } else {
                blobs.push({ name: file.name, data: await file.data() });
            }
        }
        if (token.isCancellationRequested || (!paths.length && !blobs.length)) return undefined;
        const now = new Date();
        const parts: string[] = [];
        for (const p of paths) {
            if (!exists(p) || fs.statSync(p).isDirectory()) continue;
            parts.push(await textForFile(p, document, { move: false, date: now }));
        }
        for (const blob of blobs) {
            const tmp = path.join(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'scimax-drop-')), path.basename(blob.name || 'dropped'));
            await fs.promises.writeFile(tmp, blob.data);
            parts.push(await textForFile(tmp, document, { move: true, date: now }));
        }
        if (!parts.length) return undefined;
        return new vscode.DocumentDropEdit(parts.join('\n'));
    }
}

// ---------------------------------------------------------------------------
// 2. Phone inbox
// ---------------------------------------------------------------------------

async function listInbox(folder: string): Promise<Capture[]> {
    let names: string[];
    try {
        names = await fs.promises.readdir(folder);
    } catch {
        return [];
    }
    const files: InboxFile[] = [];
    for (const name of names) {
        try {
            const stat = await fs.promises.stat(path.join(folder, name));
            if (!stat.isFile()) continue;
            const entry = inboxEntry(name, stat.size, stat.mtimeMs);
            if (entry) files.push(entry);
        } catch {
            // Vanished meanwhile.
        }
    }
    return groupInbox(files);
}

/** Make sure an iCloud placeholder is downloaded; returns the real path. */
async function ensureDownloaded(folder: string, file: InboxFile): Promise<string> {
    const real = path.join(folder, file.name);
    if (!file.placeholder || exists(real)) return real;
    if (process.platform === 'darwin') await run('brctl', ['download', real], 10000);
    const deadline = Date.now() + 120_000;
    while (!exists(real)) {
        if (Date.now() > deadline) throw new Error(`${file.name} did not download from iCloud`);
        await new Promise(r => setTimeout(r, 500));
    }
    return real;
}

const KIND_ICONS: Record<MediaKind, string> = {
    image: '$(file-media)', audio: '$(mic)', video: '$(device-camera-video)', document: '$(file)', text: '$(note)', other: '$(file)',
};

async function readSmall(file: string): Promise<string | undefined> {
    try {
        const stat = await fs.promises.stat(file);
        return stat.size > 1024 * 1024 ? undefined : await fs.promises.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}

/** Insert one capture's files at the editor's cursor; returns the text inserted. */
async function captureText(folder: string, capture: Capture, doc: vscode.TextDocument, config: MediaSettings): Promise<string> {
    const metaFile = capture.metadata ? await ensureDownloaded(folder, capture.metadata) : undefined;
    const meta = metaFile ? parseCaptureMeta((await readSmall(metaFile)) ?? '', config.qrTemplate) : undefined;
    const textFile = capture.text ? await ensureDownloaded(folder, capture.text) : undefined;
    const sideText = textFile ? (await readSmall(textFile))?.trim() : undefined;
    const created = meta?.created ? new Date(meta.created) : undefined;
    const date = created && !isNaN(created.getTime()) ? created : new Date(capture.mtimeMs);

    let caption = meta?.caption;
    let text = meta?.text;
    if (sideText) {
        // A short one-line text beside a photo is its caption; otherwise a transcript or note.
        if (!caption && capture.kind === 'image' && !sideText.includes('\n') && sideText.length <= 200) caption = sideText;
        else text = text ? `${text}\n\n${sideText}` : sideText;
    }

    const store = async (file: InboxFile) =>
        storeInMedia(await ensureDownloaded(folder, file), doc, { move: config.moveFromInbox, date, name: file.name });
    const primaryPath = capture.primary ? await store(capture.primary) : undefined;
    const attachments: string[] = [];
    for (const a of capture.attachments) attachments.push(await store(a));

    if (config.moveFromInbox) {
        for (const f of [metaFile, textFile]) if (f) await fs.promises.unlink(f).catch(() => undefined);
    }
    return insertText({
        format: formatOf(doc),
        kind: capture.kind,
        path: primaryPath,
        name: primaryPath ? path.basename(primaryPath) : undefined,
        caption,
        items: meta?.items,
        text,
        date,
        imageWidth: config.imageWidth,
        attachments,
    });
}

async function insertCaptures(captures: Capture[]): Promise<void> {
    if (!captures.length) return;
    const config = settings();
    const editor = await targetEditor();
    if (!editor) return;
    const blocks: string[] = [];
    // Oldest first, so the notebook reads in the order things happened.
    for (const capture of [...captures].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
        try {
            blocks.push(await captureText(config.inboxFolder, capture, editor.document, config));
        } catch (err) {
            vscode.window.showErrorMessage(`Could not bring in ${capture.stem}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    if (blocks.length) await insertBlock(editor, blocks.join('\n'));
    void refreshStatus();
}

/** Check the inbox folder exists; offer to create it. */
async function inboxReady(folder: string): Promise<boolean> {
    if (!folder) {
        const choice = await vscode.window.showInformationMessage(
            'Set scimax.media.inboxFolder to the synced folder your phone saves to.', 'Open Setting');
        if (choice) void vscode.commands.executeCommand('workbench.action.openSettings', 'scimax.media.inboxFolder');
        return false;
    }
    if (exists(folder)) return true;
    const choice = await vscode.window.showInformationMessage(
        `The phone inbox ${folder} does not exist yet.`, 'Create It', 'Choose Another Folder');
    if (choice === 'Create It') {
        await fs.promises.mkdir(folder, { recursive: true });
        vscode.window.showInformationMessage('Inbox created. Point your phone Shortcut\'s Save File action at it (see the Phone Inbox docs).');
        return false;
    }
    if (choice === 'Choose Another Folder') void vscode.commands.executeCommand('workbench.action.openSettings', 'scimax.media.inboxFolder');
    return false;
}

async function insertFromInbox(): Promise<void> {
    const { inboxFolder } = settings();
    if (!(await inboxReady(inboxFolder))) return;
    const captures = await listInbox(inboxFolder);
    if (!captures.length) {
        vscode.window.showInformationMessage('The phone inbox is empty');
        return;
    }
    const metaCaptions = new Map<Capture, string>();
    await Promise.all(captures.map(async c => {
        if (c.metadata && !c.metadata.placeholder) {
            const meta = parseCaptureMeta((await readSmall(path.join(inboxFolder, c.metadata.name))) ?? '');
            const label = [meta.caption, ...meta.items].filter(Boolean).join(' · ');
            if (label) metaCaptions.set(c, label);
        }
    }));
    const picked = await vscode.window.showQuickPick(
        captures.map(c => ({
            label: `${KIND_ICONS[c.kind]} ${metaCaptions.get(c) ?? c.stem}`,
            description: `${c.kind === 'text' ? 'note' : c.kind} · ${ageText(c.mtimeMs)}`,
            detail: c.files.map(f => `${f.name} (${f.placeholder ? 'in iCloud' : sizeText(f.size)})`).join(', '),
            capture: c,
        })),
        { canPickMany: true, placeHolder: 'Captures to insert (newest first); they go in oldest first', matchOnDetail: true },
    );
    if (!picked?.length) return;
    await insertCaptures(picked.map(p => p.capture));
}

async function insertLatestFromInbox(): Promise<void> {
    const { inboxFolder } = settings();
    if (!(await inboxReady(inboxFolder))) return;
    const [latest] = await listInbox(inboxFolder);
    if (!latest) {
        vscode.window.showInformationMessage('The phone inbox is empty');
        return;
    }
    await insertCaptures([latest]);
}

async function openInbox(): Promise<void> {
    const { inboxFolder } = settings();
    if (await inboxReady(inboxFolder)) {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(inboxFolder));
    }
}

// Status bar: how many captures are waiting.

let statusItem: vscode.StatusBarItem | undefined;
let watcher: fs.FSWatcher | undefined;
let watchedFolder = '';
let refreshTimer: NodeJS.Timeout | undefined;

async function refreshStatus(): Promise<void> {
    if (!statusItem) return;
    const config = settings();
    if (!config.statusBar || !config.inboxFolder || !exists(config.inboxFolder)) {
        statusItem.hide();
        watch('');
        return;
    }
    watch(config.inboxFolder);
    const count = (await listInbox(config.inboxFolder)).length;
    if (!count) {
        statusItem.hide();
        return;
    }
    statusItem.text = `$(device-mobile) ${count}`;
    statusItem.tooltip = `${count} capture${count === 1 ? '' : 's'} in the phone inbox: click to insert`;
    statusItem.show();
}

function scheduleRefresh(): void {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void refreshStatus(), 1000);
}

function watch(folder: string): void {
    if (folder === watchedFolder) return;
    watcher?.close();
    watcher = undefined;
    watchedFolder = folder;
    if (!folder) return;
    try {
        watcher = fs.watch(folder, () => scheduleRefresh());
        watcher.on('error', () => { watcher?.close(); watcher = undefined; watchedFolder = ''; });
    } catch {
        watchedFolder = '';
    }
}

export function registerMediaProvider(context: vscode.ExtensionContext): void {
    statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    statusItem.command = 'scimax.media.insertFromInbox';
    const poll = setInterval(() => void refreshStatus(), 60_000);
    context.subscriptions.push(
        statusItem,
        { dispose: () => { clearInterval(poll); clearTimeout(refreshTimer); watcher?.close(); } },
        vscode.languages.registerDocumentDropEditProvider({ language: 'org', scheme: 'file' }, new MediaDropProvider()),
        vscode.commands.registerCommand('scimax.media.smartPaste', smartPaste),
        vscode.commands.registerCommand('scimax.media.pasteImage', pasteImageCommand),
        vscode.commands.registerCommand('scimax.media.insertFromInbox', insertFromInbox),
        vscode.commands.registerCommand('scimax.media.insertLatestFromInbox', insertLatestFromInbox),
        vscode.commands.registerCommand('scimax.media.openInbox', openInbox),
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('scimax.media')) void refreshStatus();
        }),
        vscode.window.onDidChangeWindowState(state => { if (state.focused) scheduleRefresh(); }),
    );
    void refreshStatus();
}

/** For tests: the inbox pipeline without the UI. */
export const __testing = { listInbox, captureText, storeInMedia, settings, readClipboard };
