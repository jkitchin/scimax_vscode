import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { notebookJournalDirectory } from '../notebookJournal';

describe('notebookJournalDirectory', () => {
    let home: string;
    const notebook = (dir: string, config: unknown) => {
        fs.mkdirSync(path.join(dir, '.scimax'), { recursive: true });
        fs.writeFileSync(path.join(dir, '.scimax', 'config.json'),
            typeof config === 'string' ? config : JSON.stringify(config));
    };

    beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'nbj-')); });
    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    it('resolves a relative journalDirectory against the notebook', () => {
        const proj = path.join(home, 'proj');
        notebook(proj, { name: 'proj', journalDirectory: 'journal' });
        expect(notebookJournalDirectory(path.join(proj, 'src', 'a.org'), home)).toBe(path.join(proj, 'journal'));
    });

    it('keeps an absolute journalDirectory and expands ~', () => {
        const proj = path.join(home, 'proj');
        // Fully absolute on every platform (with the drive on Windows)
        const absolute = path.join(path.parse(home).root, 'data', 'j');
        notebook(proj, { journalDirectory: absolute });
        expect(notebookJournalDirectory(path.join(proj, 'a.org'), home)).toBe(absolute);
        notebook(proj, { journalDirectory: '~/j' });
        expect(notebookJournalDirectory(path.join(proj, 'a.org'), home)).toBe(path.join(home, 'j'));
    });

    it('uses the nearest notebook, and none without journalDirectory', () => {
        const outer = path.join(home, 'outer');
        const inner = path.join(outer, 'inner');
        notebook(outer, { journalDirectory: 'journal' });
        notebook(inner, { name: 'inner' });
        expect(notebookJournalDirectory(path.join(inner, 'a.org'), home)).toBeUndefined();
        expect(notebookJournalDirectory(path.join(outer, 'a.org'), home)).toBe(path.join(outer, 'journal'));
    });

    it('ignores files outside notebooks, a home .scimax, and bad JSON', () => {
        notebook(home, { journalDirectory: 'journal' });
        expect(notebookJournalDirectory(path.join(home, 'x', 'a.org'), home)).toBeUndefined();
        const proj = path.join(home, 'proj');
        notebook(proj, '{ not json');
        expect(notebookJournalDirectory(path.join(proj, 'a.org'), home)).toBeUndefined();
    });
});
