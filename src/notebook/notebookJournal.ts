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
                const journal = typeof config?.journalDirectory === 'string' ? config.journalDirectory.trim() : '';
                if (!journal) return undefined;
                const expanded = journal.startsWith('~') ? path.join(home, journal.slice(1)) : journal;
                return path.resolve(dir, expanded);
            } catch {
                return undefined;
            }
        }
        dir = path.dirname(dir);
    }
    return undefined;
}
