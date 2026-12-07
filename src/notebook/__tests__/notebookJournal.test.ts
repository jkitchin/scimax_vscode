import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { notebookJournalDirectory, createNotebookJournal } from '../notebookJournal';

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

describe('createNotebookJournal', () => {
    let home: string;
    const configOf = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, '.scimax', 'config.json'), 'utf8'));

    beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'nbj-')); });
    afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

    it('creates the config and the journal in a project without one', () => {
        const proj = path.join(home, 'proj');
        fs.mkdirSync(proj);
        const result = createNotebookJournal(proj, 'journal', home);
        expect(result).toEqual({ directory: path.join(proj, 'journal'), created: true });
        expect(fs.statSync(result.directory).isDirectory()).toBe(true);
        expect(configOf(proj)).toEqual({ name: 'proj', journalDirectory: 'journal' });
        expect(notebookJournalDirectory(path.join(proj, 'a.org'), home)).toBe(result.directory);
    });

    it('keeps the other fields of an existing config', () => {
        const proj = path.join(home, 'proj');
        fs.mkdirSync(path.join(proj, '.scimax'), { recursive: true });
        fs.writeFileSync(path.join(proj, '.scimax', 'config.json'),
            JSON.stringify({ name: 'Mine', masterFile: 'README.org', keywords: ['a'] }));
        createNotebookJournal(proj, 'notes/log', home);
        expect(configOf(proj)).toEqual({ name: 'Mine', masterFile: 'README.org', keywords: ['a'], journalDirectory: 'notes/log' });
        expect(fs.existsSync(path.join(proj, 'notes', 'log'))).toBe(true);
    });

    it('leaves an existing journal alone', () => {
        const proj = path.join(home, 'proj');
        fs.mkdirSync(path.join(proj, '.scimax'), { recursive: true });
        fs.writeFileSync(path.join(proj, '.scimax', 'config.json'), JSON.stringify({ journalDirectory: 'old' }));
        expect(createNotebookJournal(proj, 'new', home)).toEqual({ directory: path.join(proj, 'old'), created: false });
        expect(configOf(proj).journalDirectory).toBe('old');
        expect(fs.existsSync(path.join(proj, 'old'))).toBe(true);
    });

    it('refuses a config that is not valid JSON', () => {
        const proj = path.join(home, 'proj');
        fs.mkdirSync(path.join(proj, '.scimax'), { recursive: true });
        fs.writeFileSync(path.join(proj, '.scimax', 'config.json'), '{ broken');
        expect(() => createNotebookJournal(proj, 'journal', home)).toThrow();
        expect(fs.readFileSync(path.join(proj, '.scimax', 'config.json'), 'utf8')).toBe('{ broken');
    });
});
