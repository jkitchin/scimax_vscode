import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as os from 'os';

const state: { input?: unknown; textEditorUri?: unknown; folders?: unknown[] } = {};

vi.mock('vscode', () => {
    class Uri {
        constructor(public scheme: string, public fsPath: string) {}
        static file(p: string) { return new Uri('file', p); }
    }
    class TabInputText { constructor(public uri: unknown) {} }
    class TabInputCustom { constructor(public uri: unknown, public viewType = 'x') {} }
    class TabInputNotebook { constructor(public uri: unknown) {} }
    class TabInputTextDiff { constructor(public original: unknown, public modified: unknown) {} }
    class TabInputNotebookDiff { constructor(public original: unknown, public modified: unknown) {} }
    class TabInputWebview { constructor(public viewType: string) {} }
    return {
        Uri, TabInputText, TabInputCustom, TabInputNotebook, TabInputTextDiff, TabInputNotebookDiff, TabInputWebview,
        window: {
            get tabGroups() { return { activeTabGroup: { activeTab: state.input === undefined ? undefined : { input: state.input } } }; },
            get activeTextEditor() { return state.textEditorUri ? { document: { uri: state.textEditorUri } } : undefined; },
        },
        workspace: { get workspaceFolders() { return state.folders; } },
    };
});

import * as vscode from 'vscode';
import { activeTabFile, fallbackFolder } from '../activeFile';

const file = (p: string) => vscode.Uri.file(p);

describe('activeTabFile', () => {
    beforeEach(() => { state.input = undefined; state.textEditorUri = undefined; state.folders = undefined; });

    it('finds the file of a tab with no text editor (a .docx)', () => {
        state.input = new vscode.TabInputText(file('/a/Nomination.docx'));
        expect(activeTabFile()?.fsPath).toBe('/a/Nomination.docx');
    });

    it('finds the file of a custom editor or notebook tab', () => {
        state.input = new vscode.TabInputCustom(file('/a/deck.pptx'), 'viewer');
        expect(activeTabFile()?.fsPath).toBe('/a/deck.pptx');
        state.input = new vscode.TabInputNotebook(file('/a/n.ipynb'), 'jupyter');
        expect(activeTabFile()?.fsPath).toBe('/a/n.ipynb');
    });

    it('uses the modified side of a diff', () => {
        state.input = new vscode.TabInputTextDiff(file('/a/old.org'), file('/a/new.org'));
        expect(activeTabFile()?.fsPath).toBe('/a/new.org');
    });

    it('falls back to the active text editor, and ignores non-file schemes', () => {
        state.input = new vscode.TabInputWebview('dired');
        state.textEditorUri = file('/a/notes.org');
        expect(activeTabFile()?.fsPath).toBe('/a/notes.org');
        state.textEditorUri = { scheme: 'untitled', fsPath: 'Untitled-1' };
        expect(activeTabFile()).toBeUndefined();
    });

    it('is undefined with nothing open', () => {
        expect(activeTabFile()).toBeUndefined();
    });
});

describe('fallbackFolder', () => {
    beforeEach(() => { state.folders = undefined; });

    it('uses the first file workspace folder', () => {
        state.folders = [{ uri: { scheme: 'vscode-remote', fsPath: '/r' } }, { uri: file('/work') }];
        expect(fallbackFolder().fsPath).toBe('/work');
    });

    it('uses the home folder with no workspace', () => {
        expect(fallbackFolder().fsPath).toBe(os.homedir());
    });
});
