/**
 * A notebook's own journal: `journalDirectory` in its .scimax/config.json.
 *
 * When the file being edited is inside a notebook (the nearest directory
 * above it with a .scimax/config.json) whose config sets journalDirectory,
 * the journal commands use that directory instead of scimax.journal.directory.
 * A relative journalDirectory is relative to the notebook. Pure (no vscode),
 * so it is tested directly.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** A config's journalDirectory, resolved against its notebook; undefined when unset. */
function resolveJournal(notebookPath: string, config: any, home: string): string | undefined {
    const journal = typeof config?.journalDirectory === 'string' ? config.journalDirectory.trim() : '';
    if (!journal) return undefined;
    const expanded = journal.startsWith('~') ? path.join(home, journal.slice(1)) : journal;
    return path.resolve(notebookPath, expanded);
}

/**
 * The journal directory of the notebook holding `filePath`, or undefined when
 * the file is in no notebook or its notebook sets no journalDirectory. The
 * search stops below the home directory (and the filesystem root), so a
 * ~/.scimax folder is never taken for a notebook.
 */
export function notebookJournalDirectory(filePath: string, home: string = os.homedir()): string | undefined {
    const stop = path.resolve(home);
    let dir = path.dirname(path.resolve(filePath));
    while (dir !== stop && dir !== path.dirname(dir)) {
        const configFile = path.join(dir, '.scimax', 'config.json');
        if (fs.existsSync(configFile)) {
            try {
                const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
                return resolveJournal(dir, config, home);
            } catch {
                return undefined;
            }
        }
        dir = path.dirname(dir);
    }
    return undefined;
}

/**
 * Give the notebook at `notebookPath` its own journal: set journalDirectory
 * in its .scimax/config.json (creating the config, named after the folder,
 * when there is none; other fields are kept) and create the directory. A
 * notebook that already has a journal keeps it: `created` is false and
 * `directory` is the existing one (made if missing). Throws on a config.json
 * that is not valid JSON, rather than overwriting it.
 */
export function createNotebookJournal(
    notebookPath: string,
    journalDirectory: string = 'journal',
    home: string = os.homedir()
): { directory: string; created: boolean } {
    const configFile = path.join(notebookPath, '.scimax', 'config.json');
    let config: Record<string, unknown> = { name: path.basename(notebookPath) };
    if (fs.existsSync(configFile)) {
        const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`${configFile} does not hold a JSON object`);
        }
        config = parsed;
    }

    const existing = resolveJournal(notebookPath, config, home);
    if (existing) {
        fs.mkdirSync(existing, { recursive: true });
        return { directory: existing, created: false };
    }

    const journal = journalDirectory.trim() || 'journal';
    config.journalDirectory = journal;
    const directory = resolveJournal(notebookPath, config, home)!;
    fs.mkdirSync(directory, { recursive: true });
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8');
    return { directory, created: true };
}
