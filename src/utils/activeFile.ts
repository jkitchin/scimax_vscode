/**
 * The file behind the active tab, whatever kind of editor shows it.
 *
 * vscode.window.activeTextEditor is undefined for files VS Code shows in a
 * custom editor, a notebook, an image preview or a "binary file" page (e.g. a
 * .docx or .pptx), so commands that act on "the current file" read the tab.
 */
import * as os from 'os';
import * as vscode from 'vscode';

/** The file: URI of the active tab, or undefined when it has none. */
export function activeTabFile(): vscode.Uri | undefined {
    const input = vscode.window.tabGroups?.activeTabGroup?.activeTab?.input;
    let uri: vscode.Uri | undefined;
    if (input instanceof vscode.TabInputText
        || input instanceof vscode.TabInputCustom
        || input instanceof vscode.TabInputNotebook) {
        uri = input.uri;
    } else if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
        uri = input.modified;
    }
    uri = uri ?? vscode.window.activeTextEditor?.document.uri;
    return uri?.scheme === 'file' ? uri : undefined;
}

/**
 * A folder to use when there is no file: the first workspace folder, else the
 * home directory.
 */
export function fallbackFolder(): vscode.Uri {
    const folder = vscode.workspace.workspaceFolders?.find(f => f.uri.scheme === 'file');
    return folder?.uri ?? vscode.Uri.file(os.homedir());
}
