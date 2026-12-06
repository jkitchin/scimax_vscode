import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const config: Record<string, unknown> = {};
vi.mock('vscode', () => ({
    window: {
        createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} }),
        showWarningMessage: vi.fn(() => Promise.resolve(undefined)),
    },
    workspace: {
        getConfiguration: (section: string) => ({
            get: (key: string, fallback: unknown) => config[`${section}.${key}`] ?? fallback,
        }),
        workspaceFolders: undefined,
    },
    commands: { executeCommand: () => Promise.resolve() },
    Uri: { file: (p: string) => ({ fsPath: p }) },
}));

import { __testing } from '../mediaProvider';
const { listInbox, captureText, settings } = __testing;

let root: string;
let inbox: string;
let notes: string;
const doc = () => ({ uri: { fsPath: path.join(notes, 'lab.org') }, fileName: path.join(notes, 'lab.org'), languageId: 'org' }) as unknown as import('vscode').TextDocument;

function put(name: string, content: string | Buffer, mtime: Date) {
    const p = path.join(inbox, name);
    fs.writeFileSync(p, content);
    fs.utimesSync(p, mtime, mtime);
}

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'scimax-inbox-test-'));
    inbox = path.join(root, 'inbox');
    notes = path.join(root, 'notes');
    fs.mkdirSync(inbox);
    fs.mkdirSync(notes);
    for (const k of Object.keys(config)) delete config[k];
    config['scimax.media.inboxFolder'] = inbox;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('phone inbox pipeline', () => {
    it('moves a lab photo and its sidecar in, with caption and item links', async () => {
        const t = new Date(2026, 11, 6, 14, 30, 12);
        put('lab-photo.jpg', 'JPEGDATA', t);
        put('lab-photo.json', JSON.stringify({ caption: 'Wafer after anneal', items: 'S-7K3QX9' }), t);
        put('.DS_Store', 'x', t);
        const captures = await listInbox(inbox);
        expect(captures).toHaveLength(1);
        const text = await captureText(inbox, captures[0], doc(), settings());
        expect(text).toBe('#+CAPTION: Wafer after anneal\n#+attr_org: :width 600\n'
            + '[[./media/2026-12-06-143012-lab-photo.jpg]]\nItems: [[item:S-7K3QX9]]\n');
        expect(fs.readFileSync(path.join(notes, 'media', '2026-12-06-143012-lab-photo.jpg'), 'utf8')).toBe('JPEGDATA');
        expect(fs.readdirSync(inbox)).toEqual(['.DS_Store']);
    });

    it('puts a recording transcript in a quote, and keeps files when copying', async () => {
        config['scimax.media.moveFromInbox'] = false;
        const t = new Date(2026, 11, 6, 9, 5, 0);
        put('memo.m4a', 'AUDIO', t);
        put('memo.txt', 'Added 2 mL KOH.\nStirred 10 min.', t);
        const [capture] = await listInbox(inbox);
        const text = await captureText(inbox, capture, doc(), settings());
        expect(text).toBe('[[./media/2026-12-06-090500-memo.m4a][Recording 2026-12-06 09:05]]\n'
            + '#+begin_quote\nAdded 2 mL KOH.\nStirred 10 min.\n#+end_quote\n');
        expect(fs.readdirSync(inbox).sort()).toEqual(['memo.m4a', 'memo.txt']);
    });

    it('inserts a text note as text, and uses a short text as a photo caption', async () => {
        const t = new Date(2026, 11, 6, 10, 0, 0);
        put('note.txt', 'Balance reads 1.0023 g', t);
        put('IMG_1.jpg', 'J', new Date(2026, 11, 6, 11, 0, 0));
        put('IMG_1.txt', 'Front of the rig', new Date(2026, 11, 6, 11, 0, 0));
        const captures = await listInbox(inbox);
        expect(captures.map(c => c.stem)).toEqual(['IMG_1', 'note']);
        expect(await captureText(inbox, captures[1], doc(), settings())).toBe('Balance reads 1.0023 g\n');
        expect(await captureText(inbox, captures[0], doc(), settings())).toContain('#+CAPTION: Front of the rig\n');
    });

    it('does not overwrite media already in the notebook', async () => {
        const t = new Date(2026, 11, 6, 12, 0, 0);
        fs.mkdirSync(path.join(notes, 'media'));
        fs.writeFileSync(path.join(notes, 'media', '2026-12-06-120000-a.pdf'), 'OLD');
        put('a.pdf', 'NEW', t);
        const [capture] = await listInbox(inbox);
        const text = await captureText(inbox, capture, doc(), settings());
        expect(text).toBe('[[./media/2026-12-06-120000-a-2.pdf][2026-12-06-120000-a-2.pdf]]\n');
        expect(fs.readFileSync(path.join(notes, 'media', '2026-12-06-120000-a.pdf'), 'utf8')).toBe('OLD');
    });

    it('uses the media folder setting and the sidecar time', async () => {
        config['scimax.media.folder'] = 'figs/phone';
        put('x.png', 'P', new Date(2026, 0, 1));
        put('x.json', JSON.stringify({ created: '2026-12-01T08:00:00' }), new Date(2026, 0, 1));
        const [capture] = await listInbox(inbox);
        const text = await captureText(inbox, capture, doc(), settings());
        expect(text).toContain('[[./figs/phone/2026-12-01-080000-x.png]]');
    });
});
