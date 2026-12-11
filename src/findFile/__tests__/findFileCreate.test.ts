import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ workspace: {} }));

import { FindFileManager } from '../findFileManager';

describe('find-file create new file (C-x C-f)', () => {
    let dir: string;
    let manager: FindFileManager;

    beforeEach(async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findfile-'));
        fs.writeFileSync(path.join(dir, 'the-best-notes.org'), '');
        fs.writeFileSync(path.join(dir, 'scimax.org'), '');
        manager = new FindFileManager(dir);
        await manager.loadDirectory();
    });

    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('selects the create row when a file name only fuzzy-matches others', () => {
        manager.setFilter('test.org');
        expect(manager.getState().filteredEntries.length).toBeGreaterThan(0);
        expect(manager.isCreateSelected()).toBe(true);
        expect(manager.getSelectedEntry()).toBeNull();
    });

    it('selects the create row when nothing matches', () => {
        manager.setFilter('zzz');
        expect(manager.isCreateSelected()).toBe(true);
    });

    it('keeps the first match selected for abbreviations and substrings', () => {
        manager.setFilter('scmx');
        expect(manager.isCreateSelected()).toBe(false);
        expect(manager.getSelectedEntry()?.name).toBe('scimax.org');
        manager.setFilter('notes.org');
        expect(manager.getSelectedEntry()?.name).toBe('the-best-notes.org');
    });

    it('reaches the create row by moving up, and offers none for an exact name', () => {
        manager.setFilter('scmx');
        manager.moveSelection(-1);
        expect(manager.isCreateSelected()).toBe(true);
        manager.setFilter('scimax.org');
        expect(manager.canCreateFile()).toBe(false);
        manager.moveSelection(-1);
        expect(manager.getSelectedEntry()?.name).toBe('scimax.org');
    });

    it('selects a clicked row so Enter opens it', () => {
        const i = manager.getState().filteredEntries.findIndex(e => e.name === 'the-best-notes.org');
        manager.selectIndex(i);
        expect(manager.getSelectedEntry()?.name).toBe('the-best-notes.org');
        manager.selectIndex(99);
        manager.selectIndex(-1);
        expect(manager.getSelectedEntry()?.name).toBe('the-best-notes.org');
        manager.setFilter('scmx');
        manager.selectIndex(-1);
        expect(manager.isCreateSelected()).toBe(true);
    });

    it('creates the typed file', async () => {
        manager.setFilter('test.org');
        const created = await manager.createFile();
        expect(path.basename(created!)).toBe('test.org');
        expect(fs.existsSync(created!)).toBe(true);
    });
});
