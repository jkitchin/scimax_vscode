/**
 * M-o on a file link: a menu of alternative actions on the linked file
 * (reveal in Finder, terminal in its folder, copy its path, ...). A single
 * key runs an action, as in the other scimax M-o menus.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { getLinkAtPoint } from './scimaxOrg';
import { fileLinkTarget, resolveFileLinkPath, relinkTarget } from './fileLinkPath';

/** The file link under the cursor, resolved. */
export interface FileLinkAtPoint {
    editor: vscode.TextEditor;
    /** The path as written in the link */
    target: string;
    /** Absolute path */
    filePath: string;
    exists: boolean;
    isDirectory: boolean;
    /** The folder actions run in: the directory itself, or the file's folder */
    folder: string;
    line: number;
    start: number;
    end: number;
    markdown: boolean;
}

export function fileLinkAtPoint(editor: vscode.TextEditor): FileLinkAtPoint | undefined {
    const doc = editor.document;
    const link = getLinkAtPoint(doc, editor.selection.active);
    if (!link) return undefined;
    const target = fileLinkTarget(link.url, !!link.markdown);
    if (!target) return undefined;

    const fromDir = doc.isUntitled
        ? (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd())
        : path.dirname(doc.uri.fsPath);
    const filePath = resolveFileLinkPath(target, fromDir);
    let exists = false;
    let isDirectory = false;
    try {
        isDirectory = fs.statSync(filePath).isDirectory();
        exists = true;
    } catch {
        // Missing: actions that need the file are left out of the menu
    }
    return {
        editor, target, filePath, exists, isDirectory,
        folder: isDirectory ? filePath : path.dirname(filePath),
        line: editor.selection.active.line,
        start: link.start, end: link.end,
        markdown: !!link.markdown,
    };
}

const revealLabel = process.platform === 'darwin' ? 'Reveal in Finder'
    : process.platform === 'win32' ? 'Reveal in File Explorer' : 'Reveal in file manager';

interface FileLinkAction {
    key: string;
    label: string;
    description: (link: FileLinkAtPoint) => string;
    /** Shown only when this holds (default: always) */
    when?: (link: FileLinkAtPoint) => boolean;
    run: (link: FileLinkAtPoint) => Promise<void>;
}

const folderExists = (link: FileLinkAtPoint) => fs.existsSync(link.folder);

export const FILE_LINK_ACTIONS: FileLinkAction[] = [
    {
        key: 'o', label: 'Open', description: () => 'as C-c C-o does',
        run: async () => { await vscode.commands.executeCommand('scimax.org.openLink'); },
    },
    {
        key: 'O', label: 'Open in other window', description: () => 'the editor group beside this one',
        run: async () => { await vscode.commands.executeCommand('scimax.org.openLinkOtherWindow'); },
    },
    {
        key: 'e', label: 'Open with default app', description: () => 'the system\'s app for this file type',
        when: link => link.exists,
        run: async link => { await vscode.env.openExternal(vscode.Uri.file(link.filePath)); },
    },
    {
        key: 'f', label: revealLabel, description: link => link.filePath,
        when: link => link.exists,
        run: async link => { await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(link.filePath)); },
    },
    {
        key: 't', label: 'External terminal in folder', description: link => link.folder,
        when: folderExists,
        run: async link => openExternalTerminal(link.folder),
    },
    {
        key: 'i', label: 'Integrated terminal in folder', description: link => link.folder,
        when: folderExists,
        run: async link => {
            vscode.window.createTerminal({ name: path.basename(link.folder), cwd: link.folder }).show();
        },
    },
    {
        key: 'd', label: 'Dired in folder', description: link => link.folder,
        when: folderExists,
        run: async link => { await vscode.commands.executeCommand('scimax.dired.open', link.folder); },
    },
    {
        key: 'w', label: 'Open folder in new VS Code window', description: link => link.folder,
        when: folderExists,
        run: async link => {
            await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(link.folder), { forceNewWindow: true });
        },
    },
    {
        key: 'c', label: 'Copy absolute path', description: link => link.filePath,
        run: async link => copy(link.filePath),
    },
    {
        key: 'n', label: 'Copy file name', description: link => path.basename(link.filePath),
        run: async link => copy(path.basename(link.filePath)),
    },
    {
        key: 'C', label: 'Copy folder path', description: link => link.folder,
        run: async link => copy(link.folder),
    },
    {
        key: 'R', label: 'Rename/move file and update link', description: () => 'asks for the new path',
        when: link => link.exists,
        run: renameLinkedFile,
    },
    {
        key: 'x', label: 'Delete link (and optionally the file)', description: () => 'asks first',
        run: async () => { await vscode.commands.executeCommand('scimax.org.deleteFileLink'); },
    },
];

async function copy(text: string): Promise<void> {
    await vscode.env.clipboard.writeText(text);
    vscode.window.setStatusBarMessage(`Copied: ${text}`, 3000);
}

/**
 * Open the system terminal in a folder. Uses VS Code's own external terminal
 * settings (terminal.external.osxExec / linuxExec / windowsExec).
 */
export function openExternalTerminal(folder: string): void {
    const config = vscode.workspace.getConfiguration('terminal.external');
    let child;
    if (process.platform === 'darwin') {
        const app = config.get<string>('osxExec') || 'Terminal.app';
        child = spawn('open', ['-a', app, folder], { stdio: 'ignore', detached: true });
    } else if (process.platform === 'win32') {
        const exec = config.get<string>('windowsExec') || 'cmd.exe';
        child = spawn(exec, [], { cwd: folder, stdio: 'ignore', detached: true });
    } else {
        const exec = config.get<string>('linuxExec') || 'x-terminal-emulator';
        child = spawn(exec, [], { cwd: folder, stdio: 'ignore', detached: true });
    }
    child.on('error', err => {
        vscode.window.showErrorMessage(
            `Could not open an external terminal: ${err.message}. ` +
            'Set terminal.external.* in your settings to choose the terminal.');
    });
    child.unref();
}

/** Move the linked file and rewrite the link to point at its new place. */
async function renameLinkedFile(link: FileLinkAtPoint): Promise<void> {
    const newPathInput = await vscode.window.showInputBox({
        prompt: 'Rename/move the linked file to',
        value: link.filePath,
        valueSelection: [link.filePath.length - path.basename(link.filePath).length, link.filePath.length - path.extname(link.filePath).length],
    });
    if (!newPathInput) return;
    const fromDir = path.dirname(link.editor.document.uri.fsPath);
    const newPath = resolveFileLinkPath(newPathInput.trim(), fromDir);
    if (newPath === link.filePath) return;
    if (fs.existsSync(newPath)) {
        vscode.window.showErrorMessage(`Already exists: ${newPath}`);
        return;
    }

    try {
        await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(newPath)));
        await vscode.workspace.fs.rename(vscode.Uri.file(link.filePath), vscode.Uri.file(newPath));
    } catch (err) {
        vscode.window.showErrorMessage(`Rename failed: ${err instanceof Error ? err.message : err}`);
        return;
    }

    // Replace the path inside the link text, keeping its style
    const doc = link.editor.document;
    const linkText = doc.lineAt(link.line).text.slice(link.start, link.end);
    let newTarget = relinkTarget(link.target, newPath, fromDir);
    if (link.markdown) newTarget = newTarget.replace(/ /g, '%20');
    const oldWritten = link.markdown && !linkText.includes(link.target)
        ? link.target.replace(/ /g, '%20') : link.target;
    const at = linkText.indexOf(oldWritten);
    if (at < 0) {
        vscode.window.showWarningMessage(`Moved to ${newPath}, but could not update the link; edit it by hand.`);
        return;
    }
    const from = link.start + at;
    await link.editor.edit(edit => edit.replace(
        new vscode.Range(link.line, from, link.line, from + oldWritten.length), newTarget));
    vscode.window.setStatusBarMessage(`Moved to ${newPath}`, 3000);
}

/** M-o on a file link: pick an action with a single key. */
export async function fileLinkActionsAtPoint(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const link = fileLinkAtPoint(editor);
    if (!link) {
        vscode.window.showInformationMessage('No file link at cursor');
        return;
    }

    const actions = FILE_LINK_ACTIONS.filter(a => !a.when || a.when(link));
    type Item = vscode.QuickPickItem & { action: FileLinkAction };
    const qp = vscode.window.createQuickPick<Item>();
    qp.title = link.exists ? link.filePath : `${link.filePath} (does not exist)`;
    qp.placeholder = 'Press a key to run an action';
    qp.items = actions.map(action => ({
        label: `[${action.key}] ${action.label}`,
        description: action.description(link),
        action,
    }));

    let done = false;
    const run = (action: FileLinkAction) => {
        if (done) return;
        done = true;
        qp.hide();
        void action.run(link).catch(err =>
            vscode.window.showErrorMessage(`${action.label} failed: ${err instanceof Error ? err.message : err}`));
    };
    qp.onDidChangeValue(value => {
        const action = actions.find(a => a.key === value);
        if (action) run(action);
        else if (value.length > 0) qp.value = '';
    });
    qp.onDidAccept(() => {
        const item = qp.activeItems[0];
        if (item) run(item.action);
    });
    qp.onDidHide(() => qp.dispose());
    qp.show();
}

export function registerFileLinkActions(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.fileLinkActions', fileLinkActionsAtPoint)
    );
}
