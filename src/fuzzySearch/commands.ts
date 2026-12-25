import * as vscode from 'vscode';
import * as path from 'path';
import { getDatabase } from '../database/lazyDb';
import { isMarkdownLike } from '../shared/markdownLike';
import { SearchHighlighter, queryTerms, matchesAllTerms } from './searchHighlight';
import {
    LineMatch, matchingLines, phraseMatches, replacePhrase, termMatches
} from './searchActions';

interface LineItem extends vscode.QuickPickItem {
    filePath: string;
    lineNumber: number;
    lineText: string;
}

/**
 * Get all lines from a document with their line numbers
 */
function getDocumentLines(document: vscode.TextDocument): LineItem[] {
    const lines: LineItem[] = [];
    const fileName = path.basename(document.fileName);

    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i);
        const text = line.text;

        // Skip empty lines
        if (text.trim().length === 0) {
            continue;
        }

        lines.push({
            label: `${i + 1}: ${text}`,
            description: fileName,
            filePath: document.uri.fsPath,
            lineNumber: i,
            lineText: text
        });
    }

    return lines;
}

/**
 * Filter lines by search query: space-separated terms, all must occur
 * (any order, case-insensitive).
 *
 * Results are marked alwaysShow so VS Code's own quick-pick filter, which
 * wants the whole query as one fuzzy match against the label, does not hide
 * lines we matched (e.g. "bit view" on "bit.ly/x weekly view").
 */
function filterLines(lines: LineItem[], query: string): LineItem[] {
    const terms = queryTerms(query);
    if (terms.length === 0) {
        return lines;
    }
    return lines
        .filter(item => matchesAllTerms(item.lineText, terms))
        .map(item => ({ ...item, alwaysShow: true }));
}

/**
 * Navigate to a specific line in a file
 */
async function goToLine(filePath: string, lineNumber: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(filePath);
    const editor = await vscode.window.showTextDocument(document);

    const position = new vscode.Position(lineNumber, 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(
        new vscode.Range(position, position),
        vscode.TextEditorRevealType.InCenter
    );
}

/** The C-s picker that is open, so M-o (scimax.fuzzySearchActions) can reach it. */
let activeLineSearch: { showActions: () => Promise<void> } | undefined;

/**
 * Fuzzy search current file with live preview
 * Shows all matching lines as you type. M-o offers actions on the query
 * (find & replace, multiple cursors, ...); cancelling those comes back here.
 */
async function fuzzySearch(
    initialValue = '',
    startPosition?: vscode.Position
): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const document = editor.document;
    const allLines = getDocumentLines(document);

    // Save original position to restore if cancelled
    const originalPosition = startPosition ?? editor.selection.active;
    // Set when the picker closes for M-o, so the position is not restored
    let leavingForActions = false;

    const quickPick = vscode.window.createQuickPick<LineItem>();
    quickPick.placeholder = 'Search current file (type to filter). RET goes to line, M-o for actions';
    quickPick.matchOnDescription = false;
    quickPick.matchOnDetail = false;
    quickPick.items = filterLines(allLines, initialValue);

    // Live preview: navigate to selected line as user browses
    const highlighter = new SearchHighlighter(editor);
    let shownLines: number[] = quickPick.items.map(l => l.lineNumber);

    quickPick.onDidChangeActive(items => {
        highlighter.update(quickPick.value, items[0]?.lineNumber, shownLines);
        if (items.length > 0) {
            const item = items[0];
            const position = new vscode.Position(item.lineNumber, 0);
            editor.selection = new vscode.Selection(position, position);
            editor.revealRange(
                new vscode.Range(position, position),
                vscode.TextEditorRevealType.InCenter
            );
        }
    });

    // Filter lines as user types
    quickPick.onDidChangeValue(value => {
        const filtered = filterLines(allLines, value);
        shownLines = filtered.map(l => l.lineNumber);
        quickPick.items = filtered;
        highlighter.update(value, quickPick.activeItems[0]?.lineNumber, shownLines);
    });

    // Handle selection
    quickPick.onDidAccept(() => {
        const selected = quickPick.selectedItems[0];
        if (selected) {
            goToLine(selected.filePath, selected.lineNumber);
        }
        quickPick.hide();
    });

    const picker = {
        showActions: async () => {
            const query = quickPick.value;
            const activeLine = quickPick.activeItems[0]?.lineNumber;
            leavingForActions = true;
            quickPick.hide();
            const ran = await showLineSearchActions(editor, query, activeLine);
            if (!ran) {
                // Cancelled: back to the search where we left it
                await vscode.window.showTextDocument(editor.document, editor.viewColumn);
                await fuzzySearch(query, originalPosition);
            }
        }
    };
    activeLineSearch = picker;
    void vscode.commands.executeCommand('setContext', 'scimax.lineSearchActive', true);

    // Restore position if cancelled
    quickPick.onDidHide(() => {
        if (activeLineSearch === picker) {
            activeLineSearch = undefined;
            void vscode.commands.executeCommand('setContext', 'scimax.lineSearchActive', false);
        }
        if (quickPick.selectedItems.length === 0 && !leavingForActions) {
            // Cancelled - restore original position
            editor.selection = new vscode.Selection(originalPosition, originalPosition);
            editor.revealRange(
                new vscode.Range(originalPosition, originalPosition),
                vscode.TextEditorRevealType.InCenter
            );
        }
        highlighter.dispose();
        quickPick.dispose();
    });

    quickPick.value = initialValue;
    quickPick.show();
}

interface LineSearchAction extends vscode.QuickPickItem {
    run: () => Promise<void>;
}

/** Document text split into lines, in document order. */
function documentLineTexts(document: vscode.TextDocument): string[] {
    const lines: string[] = [];
    for (let i = 0; i < document.lineCount; i++) {
        lines.push(document.lineAt(i).text);
    }
    return lines;
}

function toRange(m: LineMatch): vscode.Range {
    return new vscode.Range(m[0], m[1], m[0], m[2]);
}

/**
 * The M-o menu of the C-s search. Returns false when the user cancels,
 * so the caller can reopen the search.
 */
async function showLineSearchActions(
    editor: vscode.TextEditor,
    query: string,
    activeLine: number | undefined
): Promise<boolean> {
    const phrase = replacePhrase(query);
    if (phrase.length === 0) {
        vscode.window.showInformationMessage('Type a search first, then M-o for actions');
        return false;
    }
    const document = editor.document;
    const texts = documentLineTexts(document);
    const lines = matchingLines(texts, query);
    const quoted = `"${phrase}"`;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

    const actions: LineSearchAction[] = [
        {
            label: '$(replace) Find and replace',
            description: `step through ${quoted} in the replace widget`,
            run: async () => {
                await vscode.window.showTextDocument(document, editor.viewColumn);
                // Select the match at (or after) the current line so the widget
                // seeds from it rather than from the word at the cursor.
                const matches = phraseMatches(texts, phrase);
                const first = matches.find(m => activeLine === undefined || m[0] >= activeLine)
                    ?? matches[0];
                if (first) {
                    const r = toRange(first);
                    editor.selection = new vscode.Selection(r.start, r.end);
                    editor.revealRange(r, vscode.TextEditorRevealType.InCenter);
                }
                await vscode.commands.executeCommand('editor.actions.findWithArgs', {
                    searchString: phrase,
                    isRegex: false,
                    isCaseSensitive: false,
                    matchWholeWord: false
                });
                await vscode.commands.executeCommand('editor.action.startFindReplaceAction');
            }
        },
        {
            label: '$(replace-all) Replace all in file...',
            description: `replace every ${quoted} (case-insensitive)`,
            run: async () => {
                const replacement = await vscode.window.showInputBox({
                    prompt: `Replace ${quoted} with`,
                    placeHolder: 'replacement text (empty deletes)'
                });
                if (replacement === undefined) return;
                const matches = phraseMatches(texts, phrase);
                if (matches.length === 0) {
                    vscode.window.showInformationMessage(`No occurrences of ${quoted}`);
                    return;
                }
                await vscode.window.showTextDocument(document, editor.viewColumn);
                const ok = await editor.edit(edit => {
                    for (const m of matches) edit.replace(toRange(m), replacement);
                });
                if (ok) {
                    vscode.window.showInformationMessage(
                        `Replaced ${plural(matches.length, 'occurrence')} of ${quoted}`
                    );
                }
            }
        },
        {
            label: '$(multiple-windows) Edit matches with multiple cursors',
            description: 'a cursor on every highlighted match',
            run: async () => {
                const matches = termMatches(texts, query);
                if (matches.length === 0) return;
                await vscode.window.showTextDocument(document, editor.viewColumn);
                // Put the match on the current line first so it stays in view
                const firstIdx = Math.max(0, matches.findIndex(
                    m => activeLine !== undefined && m[0] >= activeLine));
                const ordered = [...matches.slice(firstIdx), ...matches.slice(0, firstIdx)];
                editor.selections = ordered.map(m => {
                    const r = toRange(m);
                    return new vscode.Selection(r.start, r.end);
                });
                editor.revealRange(toRange(ordered[0]), vscode.TextEditorRevealType.InCenter);
                vscode.window.setStatusBarMessage(
                    `${plural(matches.length, 'cursor')} (Escape to leave)`, 4000);
            }
        },
        {
            label: '$(search) Search in project',
            description: `find (and replace) ${quoted} in all files`,
            run: async () => {
                await vscode.commands.executeCommand('workbench.action.findInFiles', {
                    query: phrase,
                    isRegex: false,
                    isCaseSensitive: false,
                    triggerSearch: true
                });
            }
        },
        {
            label: '$(copy) Copy matching lines',
            description: plural(lines.length, 'line'),
            run: async () => {
                await vscode.env.clipboard.writeText(lines.map(l => texts[l]).join('\n') + '\n');
                vscode.window.setStatusBarMessage(`Copied ${plural(lines.length, 'line')}`, 3000);
            }
        },
        {
            label: '$(trash) Delete matching lines',
            description: `${plural(lines.length, 'line')} (undo with C-/)`,
            run: async () => {
                if (lines.length === 0) return;
                await vscode.window.showTextDocument(document, editor.viewColumn);
                await editor.edit(edit => {
                    for (const l of lines) edit.delete(document.lineAt(l).rangeIncludingLineBreak);
                });
                vscode.window.setStatusBarMessage(`Deleted ${plural(lines.length, 'line')}`, 3000);
            }
        }
    ];

    const choice = await vscode.window.showQuickPick(actions, {
        placeHolder: `Action for ${quoted} (${plural(lines.length, 'matching line')})`
    });
    if (!choice) return false;
    await choice.run();
    return true;
}

/**
 * Fuzzy search all open files with live preview
 * Searches across all open buffers
 */
async function fuzzySearchOpenFiles(): Promise<void> {
    const originalEditor = vscode.window.activeTextEditor;
    const originalPosition = originalEditor?.selection.active;
    const originalDocument = originalEditor?.document;

    // Get all open text documents
    const openDocuments = vscode.workspace.textDocuments.filter(doc => {
        // Filter out internal VS Code documents
        return doc.uri.scheme === 'file' && !doc.isClosed;
    });

    if (openDocuments.length === 0) {
        vscode.window.showWarningMessage('No open files');
        return;
    }

    // Collect lines from all open documents
    const allLines: LineItem[] = [];
    const separators: Map<string, vscode.QuickPickItem> = new Map();

    for (const doc of openDocuments) {
        const fileName = path.basename(doc.fileName);
        separators.set(doc.uri.fsPath, {
            label: fileName,
            kind: vscode.QuickPickItemKind.Separator
        });
        allLines.push(...getDocumentLines(doc));
    }

    // Build items with separators grouped by file
    function buildItemsWithSeparators(lines: LineItem[]): (LineItem | vscode.QuickPickItem)[] {
        const items: (LineItem | vscode.QuickPickItem)[] = [];
        let currentFile = '';

        for (const line of lines) {
            if (line.filePath !== currentFile) {
                currentFile = line.filePath;
                const sep = separators.get(currentFile);
                if (sep) {
                    items.push(sep);
                }
            }
            items.push(line);
        }

        return items;
    }

    const quickPick = vscode.window.createQuickPick<LineItem | vscode.QuickPickItem>();
    quickPick.placeholder = `Search ${openDocuments.length} open files (type to filter)`;
    quickPick.matchOnDescription = true;
    quickPick.matchOnDetail = false;
    quickPick.items = buildItemsWithSeparators(allLines);

    let accepted = false;
    let lastPreviewedFile: string | undefined;

    // Decorations only in the editor the search started from
    const highlighter = originalEditor ? new SearchHighlighter(originalEditor) : undefined;
    const originalPath = originalDocument?.uri.fsPath;
    const linesInOriginal = (lines: LineItem[]) =>
        lines.filter(l => l.filePath === originalPath).map(l => l.lineNumber);
    let shownLines = linesInOriginal(allLines);
    const redraw = (active: LineItem | undefined) => {
        const current = active?.filePath === originalPath ? active?.lineNumber : undefined;
        highlighter?.update(quickPick.value, current, shownLines);
    };

    // Live preview: show line in current editor if same file, otherwise just show file name
    quickPick.onDidChangeActive(async items => {
        redraw(items[0] as LineItem | undefined);
        if (items.length > 0) {
            const item = items[0] as LineItem;
            // Check if this is a real line item (not a separator)
            if (item.filePath && typeof item.lineNumber === 'number') {
                // Only do live preview for the current document to avoid focus issues
                if (originalEditor && item.filePath === originalDocument?.uri.fsPath) {
                    const position = new vscode.Position(item.lineNumber, 0);
                    originalEditor.selection = new vscode.Selection(position, position);
                    originalEditor.revealRange(
                        new vscode.Range(position, position),
                        vscode.TextEditorRevealType.InCenter
                    );
                }
                lastPreviewedFile = item.filePath;
            }
        }
    });

    // Filter lines as user types
    quickPick.onDidChangeValue(value => {
        const filtered = filterLines(allLines, value);
        shownLines = linesInOriginal(filtered);
        quickPick.items = buildItemsWithSeparators(filtered);
        redraw(quickPick.activeItems[0] as LineItem | undefined);
    });

    // Handle selection
    quickPick.onDidAccept(() => {
        const selected = quickPick.selectedItems[0] as LineItem;
        if (selected && selected.filePath && typeof selected.lineNumber === 'number') {
            accepted = true;
            quickPick.hide();
            // Navigate to the selected line after hiding the quick pick
            goToLine(selected.filePath, selected.lineNumber);
        }
    });

    quickPick.onDidHide(() => {
        // Restore original position if cancelled
        if (!accepted && originalEditor && originalPosition) {
            originalEditor.selection = new vscode.Selection(originalPosition, originalPosition);
            originalEditor.revealRange(
                new vscode.Range(originalPosition, originalPosition),
                vscode.TextEditorRevealType.InCenter
            );
        }
        highlighter?.dispose();
        quickPick.dispose();
    });

    quickPick.show();
}

/**
 * Fuzzy search headings/symbols in current file
 * Focused on structure (headings, functions, etc.)
 */
async function fuzzySearchOutline(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const document = editor.document;
    const lines: LineItem[] = [];
    const fileName = path.basename(document.fileName);

    // Patterns for different file types
    const isOrg = document.languageId === 'org';
    const isMarkdown = isMarkdownLike(document.languageId);

    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i);
        const text = line.text;

        let isHeading = false;
        let icon = '';

        if (isOrg) {
            // Org-mode headings start with *
            if (/^\*+ /.test(text)) {
                isHeading = true;
                const level = text.match(/^\*+/)?.[0].length || 1;
                icon = '$(symbol-class) '.repeat(Math.min(level, 3));
            }
        } else if (isMarkdown) {
            // Markdown headings start with #
            if (/^#{1,6} /.test(text)) {
                isHeading = true;
                const level = text.match(/^#+/)?.[0].length || 1;
                icon = '$(symbol-class) '.repeat(Math.min(level, 3));
            }
        } else {
            // For other files, look for function definitions
            if (/^(function|def|class|interface|type|const|let|var|export|async|public|private|protected)\s/.test(text)) {
                isHeading = true;
                icon = '$(symbol-method) ';
            }
        }

        if (isHeading) {
            lines.push({
                label: `${icon}${i + 1}: ${text.trim()}`,
                description: fileName,
                filePath: document.uri.fsPath,
                lineNumber: i,
                lineText: text
            });
        }
    }

    if (lines.length === 0) {
        vscode.window.showInformationMessage('No headings or symbols found');
        return;
    }

    const originalPosition = editor.selection.active;

    const quickPick = vscode.window.createQuickPick<LineItem>();
    quickPick.placeholder = 'Search headings/symbols (type to filter)';
    quickPick.matchOnDescription = false;
    quickPick.items = lines;

    const highlighter = new SearchHighlighter(editor);
    let shownLines: number[] = lines.map(l => l.lineNumber);

    quickPick.onDidChangeActive(items => {
        highlighter.update(quickPick.value, items[0]?.lineNumber, shownLines);
        if (items.length > 0) {
            const item = items[0];
            const position = new vscode.Position(item.lineNumber, 0);
            editor.selection = new vscode.Selection(position, position);
            editor.revealRange(
                new vscode.Range(position, position),
                vscode.TextEditorRevealType.InCenter
            );
        }
    });

    quickPick.onDidChangeValue(value => {
        const filtered = filterLines(lines, value);
        shownLines = filtered.map(l => l.lineNumber);
        quickPick.items = filtered;
        highlighter.update(value, quickPick.activeItems[0]?.lineNumber, shownLines);
    });

    quickPick.onDidAccept(() => {
        const selected = quickPick.selectedItems[0];
        if (selected) {
            goToLine(selected.filePath, selected.lineNumber);
        }
        quickPick.hide();
    });

    quickPick.onDidHide(() => {
        if (quickPick.selectedItems.length === 0) {
            editor.selection = new vscode.Selection(originalPosition, originalPosition);
            editor.revealRange(
                new vscode.Range(originalPosition, originalPosition),
                vscode.TextEditorRevealType.InCenter
            );
        }
        highlighter.dispose();
        quickPick.dispose();
    });

    quickPick.show();
}

interface RecentFileItem extends vscode.QuickPickItem {
    filePath: string;
}

/**
 * Fuzzy-search recently opened org/md files tracked in ScimaxDb.
 * Files are ordered by mtime (most recently modified first).
 * With newWindow (C-x 5 b) the chosen file opens in a new floating window.
 */
async function fuzzySearchRecentFiles(newWindow = false): Promise<void> {
    const db = await getDatabase();
    if (!db) {
        vscode.window.showWarningMessage('Scimax database not available');
        return;
    }

    const files = await db.getRecentFiles(200);
    if (files.length === 0) {
        vscode.window.showInformationMessage('No recently opened files found. Open some org/md files first.');
        return;
    }

    const items: RecentFileItem[] = files.map(f => {
        const basename = path.basename(f.path);
        const dir = path.dirname(f.path);
        const home = process.env.HOME || '';
        const shortDir = home ? dir.replace(home, '~') : dir;
        const when = formatRelativeTime(f.mtime);
        return {
            label: basename,
            description: shortDir,
            detail: when,
            filePath: f.path
        };
    });

    function filterItems(all: RecentFileItem[], query: string): RecentFileItem[] {
        if (!query.trim()) return all;
        const parts = query.toLowerCase().split(/\s+/).filter(p => p.length > 0);
        return all.filter(item => {
            const haystack = `${item.label} ${item.description}`.toLowerCase();
            return parts.every(p => haystack.includes(p));
        });
    }

    const quickPick = vscode.window.createQuickPick<RecentFileItem>();
    quickPick.placeholder = newWindow
        ? 'Recent org/md files, open in new window (type to filter)'
        : 'Recent org/md files (type to filter)';
    quickPick.matchOnDescription = true;
    quickPick.items = items;

    quickPick.onDidChangeValue(value => {
        quickPick.items = filterItems(items, value);
    });

    quickPick.onDidAccept(async () => {
        const selected = quickPick.selectedItems[0];
        quickPick.hide();
        if (!selected) return;
        const doc = await vscode.workspace.openTextDocument(selected.filePath);
        await vscode.window.showTextDocument(doc);
        if (newWindow) {
            try {
                await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
            } catch {
                // Floating editor windows need a newer VS Code; the file stays open here.
                vscode.window.showInformationMessage('This VS Code cannot open editors in a new window.');
            }
        }
    });

    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
}

function formatRelativeTime(ms: number): string {
    const diff = Date.now() - ms;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    if (days < 7) return `${days}d ago`;
    return new Date(ms).toLocaleDateString();
}

/**
 * Register all fuzzy search commands
 */
export function registerFuzzySearchCommands(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.fuzzySearch', () => fuzzySearch()),
        // M-o in the C-s search: actions on the query (find & replace, ...)
        vscode.commands.registerCommand('scimax.fuzzySearchActions', () => activeLineSearch?.showActions()),
        vscode.commands.registerCommand('scimax.fuzzySearchOpenFiles', fuzzySearchOpenFiles),
        vscode.commands.registerCommand('scimax.fuzzySearchOutline', fuzzySearchOutline),
        vscode.commands.registerCommand('scimax.fuzzySearchRecentFiles', () => fuzzySearchRecentFiles()),
        vscode.commands.registerCommand('scimax.fuzzySearchRecentFilesOtherWindow', () => fuzzySearchRecentFiles(true))
    );
}
