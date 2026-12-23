/**
 * Block Decorations for org-mode
 * Adds background colors to source blocks, example blocks, etc.
 * Supports per-language colors for source blocks
 */

import * as vscode from 'vscode';

// Decoration types for different block backgrounds
let srcBlockDecoration: vscode.TextEditorDecorationType;
let srcBlockHeaderDecoration: vscode.TextEditorDecorationType;
let exampleBlockDecoration: vscode.TextEditorDecorationType;
let quoteBlockDecoration: vscode.TextEditorDecorationType;
let otherBlockDecoration: vscode.TextEditorDecorationType;
// Begin/end lines of example, quote and other blocks (darker than the body)
let exampleBlockHeaderDecoration: vscode.TextEditorDecorationType;
let quoteBlockHeaderDecoration: vscode.TextEditorDecorationType;
let otherBlockHeaderDecoration: vscode.TextEditorDecorationType;
let resultsDecoration: vscode.TextEditorDecorationType;
let tableDecoration: vscode.TextEditorDecorationType;
let tableStripeDecoration: vscode.TextEditorDecorationType;
let tableCurrentRowDecoration: vscode.TextEditorDecorationType;

/** Lines of each document that are table rows, from its last decoration pass. */
const tableLinesByDocument = new WeakMap<vscode.TextDocument, Set<number>>();

/** A table rule line: |---+---| */
const TABLE_RULE = /^\s*\|-/;

/**
 * The name of the block a #+begin_NAME line opens (lower-cased), or null.
 * The whole name is taken, so #+begin_notes is "notes", not "note".
 * Dynamic blocks (#+BEGIN: name) are not matched.
 */
export function blockBeginName(line: string): string | null {
    const m = line.match(/^\s*#\+begin_(\S+)/i);
    return m ? m[1].toLowerCase() : null;
}

/**
 * The line of the #+end_NAME that closes the block opened at `start`,
 * or -1 if it is never closed.
 */
export function findBlockEnd(lines: readonly string[], start: number, name: string): number {
    const lower = name.toLowerCase();
    for (let j = start + 1; j < lines.length; j++) {
        const m = lines[j].match(/^\s*#\+end_(\S+)\s*$/i);
        if (m && m[1].toLowerCase() === lower) {
            return j;
        }
    }
    return -1;
}

/**
 * Which rows of one table get the stripe: every other data row, counting
 * again from the first row after each rule, so the header and first body
 * row are plain. Rules are never striped.
 */
export function stripedTableRows(rows: readonly string[]): boolean[] {
    let dataRow = 0;
    return rows.map(row => {
        if (TABLE_RULE.test(row)) {
            dataRow = 0;
            return false;
        }
        return dataRow++ % 2 === 1;
    });
}

// Whole-line decoration per heading level (index 0 = level 1, ... index 5 = level 6+)
const headingDecorations: vscode.TextEditorDecorationType[] = [];

// Per-language decoration types for source blocks
const languageDecorations: Map<string, vscode.TextEditorDecorationType> = new Map();
const languageHeaderDecorations: Map<string, vscode.TextEditorDecorationType> = new Map();

// Languages with specific colors (others fall back to default)
const SUPPORTED_LANGUAGES = [
    'python',
    'jupyter-python',
    'jupyter-julia',
    'jupyter-r',
    'bash',
    'shell',
    'sh',
    'emacs-lisp',
    'elisp',
    'javascript',
    'js',
    'typescript',
    'ts',
    'sql',
    'r',
    'julia',
    'rust',
    'go',
    'c',
    'cpp',
    'java',
];

/**
 * Initialize decoration types with theme-configurable colors
 * Colors can be set in theme files or workbench.colorCustomizations
 */
function createDecorationTypes(): void {
    // Dispose existing decorations if any
    srcBlockDecoration?.dispose();
    srcBlockHeaderDecoration?.dispose();
    exampleBlockDecoration?.dispose();
    quoteBlockDecoration?.dispose();
    otherBlockDecoration?.dispose();
    exampleBlockHeaderDecoration?.dispose();
    quoteBlockHeaderDecoration?.dispose();
    otherBlockHeaderDecoration?.dispose();
    resultsDecoration?.dispose();
    tableDecoration?.dispose();
    tableStripeDecoration?.dispose();
    tableCurrentRowDecoration?.dispose();

    for (const decoration of headingDecorations) {
        decoration.dispose();
    }
    headingDecorations.length = 0;

    // Dispose language-specific decorations
    for (const decoration of languageDecorations.values()) {
        decoration.dispose();
    }
    languageDecorations.clear();

    for (const decoration of languageHeaderDecorations.values()) {
        decoration.dispose();
    }
    languageHeaderDecorations.clear();

    // Default source block body - uses theme color 'scimax.srcBlockBackground'
    srcBlockDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.srcBlockBackground'),
        isWholeLine: true,
    });

    // Default source block header/footer - uses theme color 'scimax.srcBlockHeaderBackground'
    srcBlockHeaderDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.srcBlockHeaderBackground'),
        isWholeLine: true,
    });

    // Create per-language decoration types
    for (const lang of SUPPORTED_LANGUAGES) {
        // Normalize language name for theme color key (replace hyphens with camelCase)
        const colorKey = normalizeLanguageKey(lang);

        // Body decoration for this language
        languageDecorations.set(lang, vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor(`scimax.srcBlock.${colorKey}Background`),
            isWholeLine: true,
        }));

        // Header decoration for this language
        languageHeaderDecorations.set(lang, vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor(`scimax.srcBlock.${colorKey}HeaderBackground`),
            isWholeLine: true,
        }));
    }

    // Example block - uses theme color 'scimax.exampleBlockBackground'
    exampleBlockDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.exampleBlockBackground'),
        isWholeLine: true,
    });

    // Quote block - uses theme color 'scimax.quoteBlockBackground'
    quoteBlockDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.quoteBlockBackground'),
        isWholeLine: true,
    });

    // Any other #+begin_NAME block (center, verse, notes, note, tip, ...)
    // - uses theme color 'scimax.blockBackground'
    otherBlockDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.blockBackground'),
        isWholeLine: true,
    });

    // Begin/end lines, like the source block header/footer
    exampleBlockHeaderDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.exampleBlockHeaderBackground'),
        isWholeLine: true,
    });
    quoteBlockHeaderDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.quoteBlockHeaderBackground'),
        isWholeLine: true,
    });
    otherBlockHeaderDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.blockHeaderBackground'),
        isWholeLine: true,
    });

    // Results block - uses theme color 'scimax.resultsBackground'
    resultsDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.resultsBackground'),
        isWholeLine: true,
    });

    // Table - uses theme color 'scimax.tableBackground'
    tableDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.tableBackground'),
        isWholeLine: true,
    });

    // Alternate table rows and the row under the cursor. Both are drawn over
    // the table background (and the editor's current-line highlight), so
    // their translucent colors darken what is beneath.
    tableStripeDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.tableStripeBackground'),
        isWholeLine: true,
    });
    tableCurrentRowDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: new vscode.ThemeColor('scimax.tableCurrentRowBackground'),
        isWholeLine: true,
    });

    // Heading whole-line backgrounds, one per level (1..6)
    for (let level = 1; level <= 6; level++) {
        headingDecorations.push(vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor(`scimax.heading${level}Background`),
            isWholeLine: true,
        }));
    }
}

function headingBarsEnabled(): boolean {
    return vscode.workspace
        .getConfiguration('scimax.highlighting')
        .get<boolean>('headingBackgroundBars', true);
}

function highlightingSetting(key: string): boolean {
    return vscode.workspace.getConfiguration('scimax.highlighting').get<boolean>(key, true);
}

/** Darken the table row(s) under the cursor(s). */
function updateTableCurrentRow(editor: vscode.TextEditor): void {
    if (!tableCurrentRowDecoration) {
        return;
    }
    const tableLines = tableLinesByDocument.get(editor.document);
    const ranges: vscode.Range[] = [];
    if (tableLines && editor.document.languageId === 'org' && highlightingSetting('tableCurrentRow')) {
        const seen = new Set<number>();
        for (const selection of editor.selections) {
            const line = selection.active.line;
            if (tableLines.has(line) && !seen.has(line)) {
                seen.add(line);
                ranges.push(new vscode.Range(line, 0, line, 0));
            }
        }
    }
    editor.setDecorations(tableCurrentRowDecoration, ranges);
}

/**
 * Normalize language name to camelCase for theme color keys
 * e.g., 'jupyter-python' -> 'jupyterPython', 'emacs-lisp' -> 'emacsLisp'
 */
function normalizeLanguageKey(lang: string): string {
    return lang.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

/**
 * Update decorations for the given editor
 */
function updateDecorations(editor: vscode.TextEditor): void {
    if (editor.document.languageId !== 'org') {
        return;
    }

    const text = editor.document.getText();
    const lines = text.split('\n');

    // Default source block decorations (for languages without specific colors)
    const srcBlockHeaders: vscode.DecorationOptions[] = [];
    const srcBlockBodies: vscode.DecorationOptions[] = [];

    // Per-language source block decorations
    const languageBlockHeaders: Map<string, vscode.DecorationOptions[]> = new Map();
    const languageBlockBodies: Map<string, vscode.DecorationOptions[]> = new Map();

    // Initialize arrays for each supported language
    for (const lang of SUPPORTED_LANGUAGES) {
        languageBlockHeaders.set(lang, []);
        languageBlockBodies.set(lang, []);
    }

    const exampleBlocks: vscode.DecorationOptions[] = [];
    const quoteBlocks: vscode.DecorationOptions[] = [];
    const otherBlocks: vscode.DecorationOptions[] = [];
    const exampleBlockHeaders: vscode.DecorationOptions[] = [];
    const quoteBlockHeaders: vscode.DecorationOptions[] = [];
    const otherBlockHeaders: vscode.DecorationOptions[] = [];
    const resultsBlocks: vscode.DecorationOptions[] = [];
    const tableRows: vscode.DecorationOptions[] = [];
    const tableStripes: vscode.DecorationOptions[] = [];
    const tableLines = new Set<number>();
    const stripesEnabled = highlightingSetting('tableStripes');

    /** Record the table starting at line i (stripes, row set); returns the line after it. */
    const scanTable = (start: number, decorate: (row: number) => void): number => {
        let end = start;
        while (end < lines.length && /^\s*\|/.test(lines[end])) {
            decorate(end);
            tableLines.add(end);
            end++;
        }
        if (stripesEnabled) {
            stripedTableRows(lines.slice(start, end)).forEach((striped, k) => {
                if (striped) {
                    tableStripes.push({ range: new vscode.Range(start + k, 0, start + k, lines[start + k].length) });
                }
            });
        }
        return end;
    };

    // Per-level heading lines (index 0 = level 1, ... index 5 = level 6+)
    const headingLines: vscode.DecorationOptions[][] = [[], [], [], [], [], []];
    const headingsEnabled = headingBarsEnabled();

    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const lineLower = line.toLowerCase();

        // Headings: ^\*+\s ... (outside source/example/quote blocks, since those branches advance i past their bodies)
        if (headingsEnabled) {
            const headingMatch = line.match(/^(\*+)\s/);
            if (headingMatch) {
                const level = Math.min(headingMatch[1].length, 6);
                headingLines[level - 1].push({
                    range: new vscode.Range(i, 0, i, line.length),
                });
                i++;
                continue;
            }
        }

        // Source blocks
        const srcMatch = line.match(/^#\+begin_src\s+(\S+)/i);
        if (srcMatch || lineLower.match(/^#\+begin_src\s*$/i)) {
            const language = srcMatch ? srcMatch[1].toLowerCase() : '';
            const hasLanguageColor = languageDecorations.has(language);

            // Header line
            if (hasLanguageColor) {
                languageBlockHeaders.get(language)!.push({
                    range: new vscode.Range(i, 0, i, line.length),
                });
            } else {
                srcBlockHeaders.push({
                    range: new vscode.Range(i, 0, i, line.length),
                });
            }
            i++;

            // Body lines
            while (i < lines.length && !lines[i].toLowerCase().match(/^#\+end_src/i)) {
                if (hasLanguageColor) {
                    languageBlockBodies.get(language)!.push({
                        range: new vscode.Range(i, 0, i, lines[i].length),
                    });
                } else {
                    srcBlockBodies.push({
                        range: new vscode.Range(i, 0, i, lines[i].length),
                    });
                }
                i++;
            }

            // Footer line
            if (i < lines.length) {
                if (hasLanguageColor) {
                    languageBlockHeaders.get(language)!.push({
                        range: new vscode.Range(i, 0, i, lines[i].length),
                    });
                } else {
                    srcBlockHeaders.push({
                        range: new vscode.Range(i, 0, i, lines[i].length),
                    });
                }
            }
            i++;
            continue;
        }

        // Example blocks
        if (lineLower.match(/^#\+begin_example(?=\s|$)/i)) {
            exampleBlockHeaders.push({
                range: new vscode.Range(i, 0, i, line.length),
            });
            i++;

            while (i < lines.length && !lines[i].toLowerCase().match(/^#\+end_example\s*$/i)) {
                exampleBlocks.push({
                    range: new vscode.Range(i, 0, i, lines[i].length),
                });
                i++;
            }

            if (i < lines.length) {
                exampleBlockHeaders.push({
                    range: new vscode.Range(i, 0, i, lines[i].length),
                });
            }
            i++;
            continue;
        }

        // Quote blocks
        if (lineLower.match(/^#\+begin_quote(?=\s|$)/i)) {
            quoteBlockHeaders.push({
                range: new vscode.Range(i, 0, i, line.length),
            });
            i++;

            while (i < lines.length && !lines[i].toLowerCase().match(/^#\+end_quote\s*$/i)) {
                quoteBlocks.push({
                    range: new vscode.Range(i, 0, i, lines[i].length),
                });
                i++;
            }

            if (i < lines.length) {
                quoteBlockHeaders.push({
                    range: new vscode.Range(i, 0, i, lines[i].length),
                });
            }
            i++;
            continue;
        }

        // Results blocks (#+RESULTS: and following content)
        if (line.match(/^#\+RESULTS:/i)) {
            resultsBlocks.push({
                range: new vscode.Range(i, 0, i, line.length),
            });
            i++;

            // Include following lines that are part of results
            // (: prefixed lines, or lines until blank line or next element)
            while (i < lines.length) {
                const resultLine = lines[i];
                // Results can be: lines, drawer, table, or other output
                if (resultLine.match(/^:/)) {
                    // : prefixed result lines
                    resultsBlocks.push({
                        range: new vscode.Range(i, 0, i, resultLine.length),
                    });
                    i++;
                } else if (resultLine.match(/^#\+begin_/i)) {
                    // Result in a drawer/block
                    resultsBlocks.push({
                        range: new vscode.Range(i, 0, i, resultLine.length),
                    });
                    i++;
                    const endPattern = resultLine.match(/^#\+begin_(\w+)/i)?.[1];
                    while (i < lines.length && !lines[i].toLowerCase().match(new RegExp(`^#\\+end_${endPattern}`, 'i'))) {
                        resultsBlocks.push({
                            range: new vscode.Range(i, 0, i, lines[i].length),
                        });
                        i++;
                    }
                    if (i < lines.length) {
                        resultsBlocks.push({
                            range: new vscode.Range(i, 0, i, lines[i].length),
                        });
                        i++;
                    }
                } else if (resultLine.match(/^\s*\|/)) {
                    // Table result
                    i = scanTable(i, row => resultsBlocks.push({
                        range: new vscode.Range(row, 0, row, lines[row].length),
                    }));
                } else if (resultLine.trim() === '') {
                    // Blank line ends simple results
                    break;
                } else {
                    // Other content - might be single line result
                    break;
                }
            }
            continue;
        }

        // Any other block: #+begin_center, #+begin_verse, #+begin_notes, ...
        // Shaded only when closed, so an unfinished block does not shade
        // the rest of the file while it is being typed.
        const otherName = blockBeginName(line);
        if (otherName && otherName !== 'src') {
            const end = findBlockEnd(lines, i, otherName);
            if (end >= 0) {
                otherBlockHeaders.push({ range: new vscode.Range(i, 0, i, lines[i].length) });
                for (let k = i + 1; k < end; k++) {
                    otherBlocks.push({ range: new vscode.Range(k, 0, k, lines[k].length) });
                }
                otherBlockHeaders.push({ range: new vscode.Range(end, 0, end, lines[end].length) });
                i = end + 1;
                continue;
            }
        }

        // Tables (not inside results blocks)
        if (line.match(/^\s*\|/)) {
            i = scanTable(i, row => tableRows.push({
                range: new vscode.Range(row, 0, row, lines[row].length),
            }));
            continue;
        }

        i++;
    }

    // Apply default source block decorations
    editor.setDecorations(srcBlockHeaderDecoration, srcBlockHeaders);
    editor.setDecorations(srcBlockDecoration, srcBlockBodies);

    // Apply per-language source block decorations
    for (const lang of SUPPORTED_LANGUAGES) {
        const headerDecoration = languageHeaderDecorations.get(lang);
        const bodyDecoration = languageDecorations.get(lang);
        const headers = languageBlockHeaders.get(lang) || [];
        const bodies = languageBlockBodies.get(lang) || [];

        if (headerDecoration) {
            editor.setDecorations(headerDecoration, headers);
        }
        if (bodyDecoration) {
            editor.setDecorations(bodyDecoration, bodies);
        }
    }

    // Apply other block decorations
    editor.setDecorations(exampleBlockDecoration, exampleBlocks);
    editor.setDecorations(quoteBlockDecoration, quoteBlocks);
    editor.setDecorations(otherBlockDecoration, otherBlocks);
    editor.setDecorations(exampleBlockHeaderDecoration, exampleBlockHeaders);
    editor.setDecorations(quoteBlockHeaderDecoration, quoteBlockHeaders);
    editor.setDecorations(otherBlockHeaderDecoration, otherBlockHeaders);
    editor.setDecorations(resultsDecoration, resultsBlocks);
    editor.setDecorations(tableDecoration, tableRows);
    editor.setDecorations(tableStripeDecoration, tableStripes);
    tableLinesByDocument.set(editor.document, tableLines);
    updateTableCurrentRow(editor);

    // Apply per-level heading background bars (clears them when disabled, since headingLines is empty)
    for (let level = 0; level < headingDecorations.length; level++) {
        editor.setDecorations(headingDecorations[level], headingLines[level]);
    }
}

/**
 * Trigger decoration update with debouncing
 */
let updateTimeout: NodeJS.Timeout | undefined;

function triggerUpdateDecorations(editor: vscode.TextEditor): void {
    if (updateTimeout) {
        clearTimeout(updateTimeout);
    }
    updateTimeout = setTimeout(() => updateDecorations(editor), 100);
}

/**
 * Register block decorations
 */
export function registerBlockDecorations(context: vscode.ExtensionContext): void {
    createDecorationTypes();

    // Update decorations for active editor
    if (vscode.window.activeTextEditor) {
        triggerUpdateDecorations(vscode.window.activeTextEditor);
    }

    // Update when active editor changes
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor) {
                triggerUpdateDecorations(editor);
            }
        })
    );

    // Follow the cursor between table rows
    context.subscriptions.push(
        vscode.window.onDidChangeTextEditorSelection(event => {
            updateTableCurrentRow(event.textEditor);
        })
    );

    // Update when document changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => {
            const editor = vscode.window.activeTextEditor;
            if (editor && event.document === editor.document) {
                triggerUpdateDecorations(editor);
            }
        })
    );

    // Update when configuration changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('scimax.org')
                || event.affectsConfiguration('scimax.highlighting')) {
                createDecorationTypes();
                if (vscode.window.activeTextEditor) {
                    updateDecorations(vscode.window.activeTextEditor);
                }
            }
        })
    );

    // Dispose decoration types on deactivation
    context.subscriptions.push({
        dispose: () => {
            srcBlockDecoration?.dispose();
            srcBlockHeaderDecoration?.dispose();
            exampleBlockDecoration?.dispose();
            quoteBlockDecoration?.dispose();
            otherBlockDecoration?.dispose();
            exampleBlockHeaderDecoration?.dispose();
            quoteBlockHeaderDecoration?.dispose();
            otherBlockHeaderDecoration?.dispose();
            resultsDecoration?.dispose();
            tableDecoration?.dispose();
            tableStripeDecoration?.dispose();
            tableCurrentRowDecoration?.dispose();

            for (const decoration of headingDecorations) {
                decoration.dispose();
            }
            headingDecorations.length = 0;

            // Dispose language-specific decorations
            for (const decoration of languageDecorations.values()) {
                decoration.dispose();
            }
            for (const decoration of languageHeaderDecorations.values()) {
                decoration.dispose();
            }
        }
    });
}
