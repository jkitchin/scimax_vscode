import { describe, it, expect, vi, beforeEach } from 'vitest';

let editorSetting = 'scimax';
let externalSetting: unknown = undefined;
let fileExists = true;
const executeCommand = vi.fn();
const openExternal = vi.fn(async (..._a: unknown[]) => true);
const showWarningMessage = vi.fn();
vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: (section: string) => ({
            get: () => (section === 'scimax.links' ? externalSetting : editorSetting),
        }),
        fs: { stat: async () => { if (!fileExists) throw new Error('ENOENT'); return {}; } },
    },
    commands: { executeCommand: (...a: unknown[]) => executeCommand(...a) },
    env: { openExternal: (...a: unknown[]) => openExternal(...a) },
    window: { showWarningMessage: (...a: unknown[]) => showWarningMessage(...a), showErrorMessage: vi.fn() },
}));

import * as fs from 'fs';
import * as path from 'path';
import {
    DEFAULT_OPEN_EXTERNALLY, OpenExternallyEditorProvider, isViewable, openExternally, opensExternally, openViewable, previewEditorFor,
} from '../openViewable';

describe('previewEditorFor', () => {
    beforeEach(() => { editorSetting = 'scimax'; executeCommand.mockReset(); });

    it('shows drawings in the drawing editor and images in the image preview', () => {
        expect(previewEditorFor('/a/map.excalidraw.svg')).toBe('scimax.excalidraw');
        expect(previewEditorFor('/a/map.excalidraw')).toBe('scimax.excalidraw');
        expect(previewEditorFor('/a/map.excalidraw.json')).toBe('scimax.excalidraw');
        expect(previewEditorFor('/a/map.excalidraw.png')).toBe('editor.excalidraw');
        expect(previewEditorFor('/a/plot.SVG')).toBe('imagePreview.previewEditor');
        expect(previewEditorFor('/a/photo.jpeg')).toBe('imagePreview.previewEditor');
        expect(previewEditorFor('/a/notes.org')).toBeUndefined();
        expect(isViewable('/a/data.json')).toBe(false);
    });

    it('follows scimax.excalidraw.editor', () => {
        editorSetting = 'pomdtr';
        expect(previewEditorFor('/a/map.excalidraw.svg')).toBe('editor.excalidraw');
    });

    it('falls back to the image preview when a drawing editor is missing', async () => {
        editorSetting = 'pomdtr';
        executeCommand.mockImplementation(async (cmd: string, _uri: unknown, id: string) => {
            if (cmd === 'vscode.openWith' && id === 'editor.excalidraw') throw new Error('no such editor');
        });
        const uri = { fsPath: '/a/map.excalidraw.svg' };
        await openViewable(uri as never);
        expect(executeCommand.mock.calls.map(c => c[2])).toEqual(['editor.excalidraw', 'imagePreview.previewEditor']);
    });
});

describe('opensExternally', () => {
    beforeEach(() => {
        externalSetting = undefined;
        fileExists = true;
        openExternal.mockClear();
        showWarningMessage.mockClear();
    });

    it('sends Office documents to the system app, not text or images', () => {
        expect(opensExternally('/a/talk.pptx')).toBe(true);
        expect(opensExternally('/a/Report.DOCX')).toBe(true);
        expect(opensExternally('/a/data.xlsx')).toBe(true);
        expect(opensExternally('/a/notes.org')).toBe(false);
        expect(opensExternally('/a/plot.png')).toBe(false);
        expect(opensExternally('/a/Makefile')).toBe(false);
    });

    it('follows scimax.links.openExternally, with or without dots', () => {
        externalSetting = ['.pdf', 'MP4'];
        expect(opensExternally('/a/paper.pdf')).toBe(true);
        expect(opensExternally('/a/clip.mp4')).toBe(true);
        expect(opensExternally('/a/talk.pptx')).toBe(false);
    });

    it('matches the default in package.json', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../package.json'), 'utf8'));
        const sections = [pkg.contributes.configuration].flat() as Array<{ properties?: Record<string, { default?: unknown }> }>;
        const setting = sections.map(c => c.properties?.['scimax.links.openExternally']).find(Boolean);
        expect(setting?.default).toEqual(DEFAULT_OPEN_EXTERNALLY);
    });

    it('opens an existing file with the system app', async () => {
        const uri = { fsPath: '/a/talk.pptx' };
        await openExternally(uri as never);
        expect(openExternal).toHaveBeenCalledWith(uri);
    });

    it('reports a missing file instead of creating or opening it', async () => {
        fileExists = false;
        await openExternally({ fsPath: '/a/missing.pptx' } as never);
        expect(openExternal).not.toHaveBeenCalled();
        expect(showWarningMessage).toHaveBeenCalled();
    });
});

describe('OpenExternallyEditorProvider', () => {
    beforeEach(() => {
        externalSetting = undefined;
        fileExists = true;
        openExternal.mockClear();
        executeCommand.mockReset();
    });

    const panel = () => ({ webview: { html: '' }, viewColumn: 2, dispose: vi.fn() });

    it('hands a .docx to the system app and closes its tab', async () => {
        const provider = new OpenExternallyEditorProvider();
        const uri = { fsPath: '/a/Nomination Information.docx' };
        const doc = provider.openCustomDocument(uri as never);
        const p = panel();
        await provider.resolveCustomEditor(doc, p as never);
        expect(p.dispose).toHaveBeenCalled();
        expect(openExternal).toHaveBeenCalledWith(uri);
        expect(executeCommand).not.toHaveBeenCalled();
    });

    it('reopens in VS Code a type taken out of the setting', async () => {
        externalSetting = ['pptx'];
        const provider = new OpenExternallyEditorProvider();
        const uri = { fsPath: '/a/report.docx' };
        const p = panel();
        await provider.resolveCustomEditor(provider.openCustomDocument(uri as never), p as never);
        expect(openExternal).not.toHaveBeenCalled();
        expect(p.dispose).toHaveBeenCalled();
        expect(executeCommand).toHaveBeenCalledWith('vscode.openWith', uri, 'default', 2);
    });

    it('is the default editor for every default type (package.json)', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../package.json'), 'utf8'));
        const editor = pkg.contributes.customEditors.find((e: { viewType: string }) => e.viewType === 'scimax.openExternally');
        expect(editor.priority).toBe('default');
        expect(editor.selector.map((s: { filenamePattern: string }) => s.filenamePattern))
            .toEqual(DEFAULT_OPEN_EXTERNALLY.map(e => `*.${e}`));
    });
});
