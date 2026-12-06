/**
 * Scimax-org: Text markup, DWIM return, and navigation features
 * Inspired by scimax-org.el from Emacs scimax
 */

import * as vscode from 'vscode';
import { itemLinkAt } from '../parser/itemIds';
import { isViewable, openViewable, opensExternally, openExternally } from '../utils/openViewable';
import { openMailto } from './mail';
import { pushKill, killRange } from '../killRing/commands';
import { setContextKey, trackEditorContext } from '../utils/contextKeys';
import * as path from 'path';
import {
    getTodoWorkflowForDocument,
    getNextTodoState,
    getAllTodoStatesForDocument
} from './todoStates';
import {
    guardCompletion,
    runDependencyTriggers,
} from './dependencyGuard';
import {
    getDayOfWeek,
    findRepeaterInLines,
    advanceDateByRepeater,
    formatOrgTimestamp
} from '../parser/orgRepeater';
import {
    updateDynamicBlockAtCursor,
    isInDynamicBlock
} from '../parser/orgDynamicBlocks';
import { OrgParser } from '../parser/orgParser';
import {
    resolveLoggingConfig,
    combineEditsForRepeatLogging,
    LoggingConfig
} from './progressLogging';
import { createLogger } from '../utils/logger';
import { NON_ASCII_MAP, NonAsciiReplacement } from '../utils/nonAsciiMap';
import {
    findPlanningLine,
    buildPlanningLine,
    removeClosed,
} from './planningLine';
import { pushMark } from '../mark/markRing';
import { extractCiteKeysFromPath } from '../references/citationParser';
import { findBareRefs, REF_LINK_PATH_RE } from '../references/refLinks';
import { findBracketLinkAt, formatBracketLink } from './bracketLink';
import { marpLinkArgs } from '../marp/marpExport';
import * as os from 'os';
import { expandTilde } from '../utils/pathResolver';
import { isMarkdownNonProseLine, markdownHeadingLevel } from '../shared/markdownDocument';
import { findMarkdownLinkAt, formatMarkdownLink, markdownHeadingSlug, markdownHeadingTitle, orgLinkToMarkdownTarget } from '../shared/markdownLinks';
import { isMarkdownLike } from '../shared/markdownLike';
import { hashtagAtCursor } from './hashtagProvider';

// Re-export planning line utilities for external use
export { findPlanningLine, buildPlanningLine, removeClosed };

const log = createLogger('Org');

// =============================================================================
// Heading Detection Helpers (org and markdown support)
// =============================================================================

/**
 * Get the heading pattern for the document type
 */
function getHeadingPattern(document: vscode.TextDocument): RegExp {
    if (isMarkdownLike(document.languageId)) {
        return /^(#{1,6})\s/;
    }
    return /^(\*+)\s/;
}

/**
 * Get the heading character for the document type
 */
function getHeadingChar(document: vscode.TextDocument): string {
    return isMarkdownLike(document.languageId) ? '#' : '*';
}

/**
 * True if the line is markdown code, front matter or an HTML comment (where `#` is not a heading)
 */
function isInMarkdownCodeBlock(document: vscode.TextDocument, lineNumber: number): boolean {
    return isMarkdownNonProseLine(document, lineNumber);
}

/**
 * Check if a line is a heading and return its level
 */
function getHeadingLevel(document: vscode.TextDocument, lineNumber: number): number {
    if (isInMarkdownCodeBlock(document, lineNumber)) return 0;
    const match = document.lineAt(lineNumber).text.match(getHeadingPattern(document));
    return match ? match[1].length : 0;
}

/**
 * Check if a line is a heading
 */
function isHeadingLine(document: vscode.TextDocument, lineNumber: number): boolean {
    return getHeadingLevel(document, lineNumber) > 0;
}

// =============================================================================
// Text Markup Functions
// =============================================================================

/**
 * Apply markup to selection or word at point
 * If there's a selection, wrap it. Otherwise, wrap the word at cursor.
 */
async function applyMarkup(
    prefix: string,
    suffix: string,
    editor?: vscode.TextEditor
): Promise<void> {
    editor = editor || vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const selection = editor.selection;

    // Check if cursor is inside empty markup markers - if so, move outside
    if (selection.isEmpty) {
        const position = selection.active;
        const line = document.lineAt(position.line).text;
        const col = position.character;

        // Check if we're between prefix and suffix markers
        if (col >= prefix.length && col + suffix.length <= line.length) {
            const before = line.substring(col - prefix.length, col);
            const after = line.substring(col, col + suffix.length);

            if (before === prefix && after === suffix) {
                // Move cursor outside the closing marker
                const newPosition = position.translate(0, suffix.length);
                editor.selection = new vscode.Selection(newPosition, newPosition);
                return;
            }
        }
    }

    // Check if no selection and no word at cursor - use snippet for proper cursor positioning
    if (selection.isEmpty) {
        const position = selection.active;
        const wordRange = document.getWordRangeAtPosition(position);

        if (!wordRange) {
            // No word at cursor - insert empty markup with cursor between markers
            // Escape snippet syntax characters ($ } \\) in the markers
            const esc = (t: string) => t.replace(/[$}\\]/g, m => '\\' + m);
            const snippet = new vscode.SnippetString(`${esc(prefix)}$0${esc(suffix)}`);
            await editor.insertSnippet(snippet);
            return;
        }

        // Has word at cursor - check if already wrapped in markers
        const line = document.lineAt(wordRange.start.line).text;
        const beforeStart = wordRange.start.character - prefix.length;
        const afterEnd = wordRange.end.character;

        if (beforeStart >= 0 && afterEnd + suffix.length <= line.length) {
            const beforeWord = line.substring(beforeStart, wordRange.start.character);
            const afterWord = line.substring(afterEnd, afterEnd + suffix.length);

            if (beforeWord === prefix && afterWord === suffix) {
                // Already wrapped - just move cursor outside
                const newPosition = new vscode.Position(wordRange.start.line, afterEnd + suffix.length);
                editor.selection = new vscode.Selection(newPosition, newPosition);
                return;
            }
        }

        // Not wrapped yet - wrap it and move cursor outside
        const word = document.getText(wordRange);
        await editor.edit(editBuilder => {
            editBuilder.replace(wordRange, `${prefix}${word}${suffix}`);
        });
        // Move cursor to end (after closing marker)
        const newCol = wordRange.start.character + prefix.length + word.length + suffix.length;
        const newPosition = new vscode.Position(wordRange.start.line, newCol);
        editor.selection = new vscode.Selection(newPosition, newPosition);
    } else {
        // Has selection - wrap selection and move cursor outside
        const text = document.getText(selection);
        await editor.edit(editBuilder => {
            editBuilder.replace(selection, `${prefix}${text}${suffix}`);
        });
        // Move cursor to end (after closing marker)
        const newCol = selection.start.character + prefix.length + text.length + suffix.length;
        const newPosition = new vscode.Position(selection.start.line, newCol);
        editor.selection = new vscode.Selection(newPosition, newPosition);
    }
}

type MarkupKind = 'bold' | 'italic' | 'underline' | 'code' | 'verbatim' | 'strike';

const ORG_MARKUP: Record<MarkupKind, [string, string]> = {
    bold: ['*', '*'],
    italic: ['/', '/'],
    underline: ['_', '_'],
    code: ['~', '~'],
    verbatim: ['=', '='],
    strike: ['+', '+'],
};

// Markdown has no underline or separate verbatim; use HTML <u> and inline code
const MARKDOWN_MARKUP: Record<MarkupKind, [string, string]> = {
    bold: ['**', '**'],
    italic: ['*', '*'],
    underline: ['<u>', '</u>'],
    code: ['`', '`'],
    verbatim: ['`', '`'],
    strike: ['~~', '~~'],
};

/**
 * Markers for a markup kind in the given language (org syntax unless markdown)
 */
export function markupMarkers(kind: MarkupKind, languageId: string | undefined): [string, string] {
    return (isMarkdownLike(languageId) ? MARKDOWN_MARKUP : ORG_MARKUP)[kind];
}

async function applyMarkupKind(kind: MarkupKind): Promise<void> {
    const [prefix, suffix] = markupMarkers(kind, vscode.window.activeTextEditor?.document.languageId);
    await applyMarkup(prefix, suffix);
}

/**
 * Make text bold (org *bold*, markdown **bold**)
 */
export async function boldRegionOrPoint(): Promise<void> {
    await applyMarkupKind('bold');
}

/**
 * Make text italic (org /italic/, markdown *italic*)
 */
export async function italicRegionOrPoint(): Promise<void> {
    await applyMarkupKind('italic');
}

/**
 * Make text underlined (org _underlined_, markdown <u>underlined</u>)
 */
export async function underlineRegionOrPoint(): Promise<void> {
    await applyMarkupKind('underline');
}

/**
 * Make text code (org ~code~, markdown `code`)
 */
export async function codeRegionOrPoint(): Promise<void> {
    await applyMarkupKind('code');
}

/**
 * Make text verbatim (org =verbatim=, markdown `verbatim`)
 */
export async function verbatimRegionOrPoint(): Promise<void> {
    await applyMarkupKind('verbatim');
}

/**
 * Make text strikethrough (org +strikethrough+, markdown ~~strikethrough~~)
 */
export async function strikethroughRegionOrPoint(): Promise<void> {
    await applyMarkupKind('strike');
}

// =============================================================================
// Word Case Functions (Emacs-style M-c, M-l, M-u)
// =============================================================================

/**
 * Move cursor to the start of the next word
 */
async function moveToNextWord(editor: vscode.TextEditor): Promise<void> {
    const position = editor.selection.active;
    const document = editor.document;
    const line = document.lineAt(position.line);

    // First, skip any remaining characters of current word
    let col = position.character;
    while (col < line.text.length && /\w/.test(line.text[col])) {
        col++;
    }

    // Then skip any whitespace/non-word characters
    while (col < line.text.length && !/\w/.test(line.text[col])) {
        col++;
    }

    // If we reached end of line, try next line
    if (col >= line.text.length && position.line < document.lineCount - 1) {
        const nextLine = document.lineAt(position.line + 1);
        let nextCol = 0;
        while (nextCol < nextLine.text.length && !/\w/.test(nextLine.text[nextCol])) {
            nextCol++;
        }
        const newPosition = new vscode.Position(position.line + 1, nextCol);
        editor.selection = new vscode.Selection(newPosition, newPosition);
    } else {
        const newPosition = new vscode.Position(position.line, col);
        editor.selection = new vscode.Selection(newPosition, newPosition);
    }
}

/**
 * Capitalize word at point and move to next word (Emacs M-c)
 * Capitalizes the first letter and lowercases the rest
 */
export async function capitalizeWordAndMove(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const wordRange = document.getWordRangeAtPosition(position);

    if (wordRange) {
        const word = document.getText(wordRange);
        const capitalized = word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        await editor.edit(editBuilder => {
            editBuilder.replace(wordRange, capitalized);
        });
    }

    await moveToNextWord(editor);
}

/**
 * Lowercase word at point and move to next word (Emacs M-l)
 */
export async function lowercaseWordAndMove(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const wordRange = document.getWordRangeAtPosition(position);

    if (wordRange) {
        const word = document.getText(wordRange);
        await editor.edit(editBuilder => {
            editBuilder.replace(wordRange, word.toLowerCase());
        });
    }

    await moveToNextWord(editor);
}

/**
 * Uppercase word at point and move to next word (Emacs M-u)
 */
export async function uppercaseWordAndMove(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const wordRange = document.getWordRangeAtPosition(position);

    if (wordRange) {
        const word = document.getText(wordRange);
        await editor.edit(editBuilder => {
            editBuilder.replace(wordRange, word.toUpperCase());
        });
    }

    await moveToNextWord(editor);
}

// =============================================================================
// Non-ASCII Character Replacement
// =============================================================================

// NON_ASCII_MAP and the NonAsciiReplacement type live in ../utils/nonAsciiMap
// (a dependency-free module shared with the LaTeX/HTML export escaping layer).

// Session storage for user-defined replacements
const userDefinedReplacements: Record<string, NonAsciiReplacement> = {};

/**
 * Find all non-ASCII characters in text
 */
function findNonAsciiChars(text: string): { char: string; positions: number[] }[] {
    const nonAscii: Map<string, number[]> = new Map();

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char.charCodeAt(0) > 127) {
            const positions = nonAscii.get(char) || [];
            positions.push(i);
            nonAscii.set(char, positions);
        }
    }

    return Array.from(nonAscii.entries()).map(([char, positions]) => ({ char, positions }));
}

/**
 * Get replacement for a character based on context
 */
function getReplacementForContext(
    char: string,
    context: 'ascii' | 'latex' | 'html'
): string | undefined {
    // Check user-defined first
    if (userDefinedReplacements[char]) {
        return userDefinedReplacements[char][context];
    }
    // Then check built-in map
    if (NON_ASCII_MAP[char]) {
        return NON_ASCII_MAP[char][context];
    }
    return undefined;
}

/**
 * Replace non-ASCII characters in the current document
 * Detects context (LaTeX, HTML, or plain text) and uses appropriate replacements
 */
export async function replaceNonAsciiChars(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const text = document.getText();

    // Detect context based on language ID
    let context: 'ascii' | 'latex' | 'html' = 'ascii';
    if (document.languageId === 'latex' || document.languageId === 'tex') {
        context = 'latex';
    } else if (document.languageId === 'html' || document.languageId === 'xml') {
        context = 'html';
    }

    // Find all non-ASCII characters
    const nonAsciiChars = findNonAsciiChars(text);

    if (nonAsciiChars.length === 0) {
        vscode.window.showInformationMessage('No non-ASCII characters found');
        return;
    }

    // Categorize characters
    const knownChars: { char: string; replacement: string; positions: number[] }[] = [];
    const unknownChars: { char: string; positions: number[] }[] = [];

    for (const { char, positions } of nonAsciiChars) {
        const replacement = getReplacementForContext(char, context);
        if (replacement !== undefined) {
            knownChars.push({ char, replacement, positions });
        } else {
            unknownChars.push({ char, positions });
        }
    }

    // Handle unknown characters first - ask user what to do
    for (const { char, positions } of unknownChars) {
        const charCode = char.charCodeAt(0);
        const charDisplay = `'${char}' (U+${charCode.toString(16).toUpperCase().padStart(4, '0')})`;

        const action = await vscode.window.showQuickPick([
            { label: 'Enter replacement', description: 'Provide a custom replacement' },
            { label: 'Ignore', description: 'Skip this character' },
            { label: 'Delete', description: 'Remove this character' },
            { label: 'Cancel', description: 'Stop replacement process' }
        ], {
            placeHolder: `Unknown character ${charDisplay} found ${positions.length} time(s). What to do?`
        });

        if (!action || action.label === 'Cancel') {
            return;
        }

        if (action.label === 'Enter replacement') {
            const replacement = await vscode.window.showInputBox({
                prompt: `Enter replacement for ${charDisplay}`,
                placeHolder: 'Replacement text'
            });

            if (replacement !== undefined) {
                // Store for this session
                userDefinedReplacements[char] = {
                    ascii: replacement,
                    latex: replacement,
                    html: replacement
                };
                knownChars.push({ char, replacement, positions });
            }
        } else if (action.label === 'Delete') {
            knownChars.push({ char, replacement: '', positions });
        }
        // 'Ignore' does nothing - character stays
    }

    // Perform replacements
    if (knownChars.length === 0) {
        vscode.window.showInformationMessage('No replacements to make');
        return;
    }

    // Build replacement map
    const replacementMap = new Map<string, string>();
    for (const { char, replacement } of knownChars) {
        replacementMap.set(char, replacement);
    }

    // Apply replacements
    let newText = text;
    let totalReplacements = 0;

    for (const [char, replacement] of replacementMap) {
        const regex = new RegExp(char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
        const matches = newText.match(regex);
        if (matches) {
            totalReplacements += matches.length;
            newText = newText.replace(regex, replacement);
        }
    }

    if (newText !== text) {
        const fullRange = new vscode.Range(
            document.positionAt(0),
            document.positionAt(text.length)
        );

        await editor.edit(editBuilder => {
            editBuilder.replace(fullRange, newText);
        });

        const contextName = context === 'latex' ? 'LaTeX' : context === 'html' ? 'HTML' : 'ASCII';
        vscode.window.showInformationMessage(
            `Replaced ${totalReplacements} non-ASCII character(s) with ${contextName} equivalents`
        );
    }
}

/**
 * Make text an Emacs-style command (`command')
 */
export async function commandRegionOrPoint(): Promise<void> {
    await applyMarkup('`', "'");
}

/**
 * Apply brace-style markup like subscript/superscript
 * - If cursor is before }, jump out
 * - If selection, wrap in prefix{...} and jump out
 * - Otherwise, insert prefix{} with cursor inside
 */
async function applyBraceMarkup(
    prefix: string,
    editor?: vscode.TextEditor
): Promise<void> {
    editor = editor || vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const selection = editor.selection;

    // Check if cursor is just before } - if so, jump out
    if (selection.isEmpty) {
        const position = selection.active;
        const line = document.lineAt(position.line).text;
        const col = position.character;

        if (col < line.length && line[col] === '}') {
            // Move cursor past the }
            const newPosition = position.translate(0, 1);
            editor.selection = new vscode.Selection(newPosition, newPosition);
            return;
        }
    }

    if (selection.isEmpty) {
        // No selection - insert template with cursor inside braces
        const snippet = new vscode.SnippetString(`${prefix}{$0}`);
        await editor.insertSnippet(snippet);
    } else {
        // Has selection - wrap and move cursor outside
        const text = document.getText(selection);
        await editor.edit(editBuilder => {
            editBuilder.replace(selection, `${prefix}{${text}}`);
        });
        // Move cursor to end (after closing brace)
        const newCol = selection.start.character + prefix.length + 1 + text.length + 1;
        const newPosition = new vscode.Position(selection.start.line, newCol);
        editor.selection = new vscode.Selection(newPosition, newPosition);
    }
}

/**
 * Make text subscript (_{subscript})
 */
export async function subscriptRegionOrPoint(): Promise<void> {
    if (isMarkdownLike(vscode.window.activeTextEditor?.document.languageId)) {
        await applyMarkup('<sub>', '</sub>');
        return;
    }
    await applyBraceMarkup('_');
}

/**
 * Make text superscript (^{superscript})
 */
export async function superscriptRegionOrPoint(): Promise<void> {
    if (isMarkdownLike(vscode.window.activeTextEditor?.document.languageId)) {
        await applyMarkup('<sup>', '</sup>');
        return;
    }
    await applyBraceMarkup('^');
}

/**
 * Wrap in LaTeX math ($math$)
 */
export async function latexMathRegionOrPoint(): Promise<void> {
    await applyMarkup('$', '$');
}

/**
 * Wrap in LaTeX display math (\[math\])
 */
export async function latexDisplayMathRegionOrPoint(): Promise<void> {
    // Markdown renderers (Pandoc, KaTeX, MathJax in the preview) use $$...$$
    if (isMarkdownLike(vscode.window.activeTextEditor?.document.languageId)) {
        await applyMarkup('$$', '$$');
        return;
    }
    await applyMarkup('\\[', '\\]');
}

// =============================================================================
// DWIM Comment (Do What I Mean)
// =============================================================================

/**
 * Toggle org-mode line comments (# ) on the current line or selection.
 * - No selection: toggle `# ` prefix on the current line
 * - Selection: if ALL selected lines start with `# `, remove it; otherwise add it
 * Mirrors Emacs comment-dwim (M-;) behavior for org-mode.
 */
export async function dwimComment(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    // In markdown `# ` makes a heading; use the language's own <!-- --> comments
    if (isMarkdownLike(editor.document.languageId)) {
        await vscode.commands.executeCommand('editor.action.commentLine');
        return;
    }

    const document = editor.document;
    const selection = editor.selection;

    if (selection.isEmpty) {
        // Single line toggle
        const line = document.lineAt(selection.active.line);
        const text = line.text;
        await editor.edit(editBuilder => {
            if (text.startsWith('# ')) {
                editBuilder.delete(new vscode.Range(
                    line.range.start,
                    new vscode.Position(line.lineNumber, 2)
                ));
            } else if (text === '#') {
                editBuilder.delete(new vscode.Range(
                    line.range.start,
                    new vscode.Position(line.lineNumber, 1)
                ));
            } else {
                editBuilder.insert(line.range.start, '# ');
            }
        });
    } else {
        // Multi-line: collect all lines in the selection
        const startLine = selection.start.line;
        const endLine = selection.end.line === selection.start.line
            ? selection.end.line
            : selection.end.character === 0
                ? selection.end.line - 1
                : selection.end.line;

        const lines: vscode.TextLine[] = [];
        for (let i = startLine; i <= endLine; i++) {
            lines.push(document.lineAt(i));
        }

        const allCommented = lines.every(l => l.text.startsWith('# ') || l.text === '#');

        await editor.edit(editBuilder => {
            for (const line of lines) {
                if (allCommented) {
                    if (line.text.startsWith('# ')) {
                        editBuilder.delete(new vscode.Range(
                            line.range.start,
                            new vscode.Position(line.lineNumber, 2)
                        ));
                    } else if (line.text === '#') {
                        editBuilder.delete(new vscode.Range(
                            line.range.start,
                            new vscode.Position(line.lineNumber, 1)
                        ));
                    }
                } else {
                    if (!line.text.startsWith('# ') && line.text !== '#') {
                        editBuilder.insert(line.range.start, '# ');
                    }
                }
            }
        });
    }
}

// =============================================================================
// DWIM Return (Do What I Mean)
// =============================================================================

/**
 * Smart return that creates appropriate content based on context:
 * - On a link: open the link
 * - On a heading: create new heading after subtree, or delete if empty
 * - On a list item: create new item, or delete if empty
 * - On a checkbox: create new checkbox item, or delete if empty
 * - In a table: move to next row, or delete if empty
 * - In a src block: normal newline
 * - Otherwise: normal newline
 */
export async function dwimReturn(): Promise<boolean> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return false;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const lineText = line.text;

    // Check if in a src block (or markdown code, front matter, comment) - use normal newline
    if (isInSrcBlock(document, position) || isInMarkdownCodeBlock(document, position.line)) {
        return false;
    }
    const isMarkdown = isMarkdownLike(document.languageId);

    // Check if on a link - open it (unless at end of line)
    const linkInfo = getLinkAtPoint(document, position);
    if (linkInfo && position.character < line.text.length) {
        await openLinkAtPoint();
        return true;
    }

    // Check if in a table
    if (isInTable(lineText)) {
        return await handleTableReturn(editor, position);
    }

    // Check if on a heading first (but not inline task). In org-mode `*` at
    // column 0 is always a heading, never a list bullet, so this must be
    // checked before the list/checkbox matchers.
    // In markdown a `*` at column 0 is a list bullet, not a heading.
    const headingMatch = isMarkdown ? null : lineText.match(/^(\*+)\s+/);
    if (headingMatch) {
        // Check for inline task (starts with many stars and ends with many stars)
        const inlineTaskMatch = lineText.match(/^\*{3,}\s+.*\s+\*{3,}$/);
        if (inlineTaskMatch) {
            // Don't handle inline tasks specially
            return false;
        }
        return await handleHeadingReturn(editor, position, headingMatch);
    }

    // Check if on a checkbox item (must check before regular list).
    // In org `*` bullets require leading whitespace (otherwise it'd be a heading).
    const checkboxMatch = isMarkdown
        ? lineText.match(/^(\s*[-+*]|\s*\d+[.)])\s+\[[ Xx-]\]\s*(.*)$/)
        : lineText.match(/^(\s*[-+]|\s+\*|\s*\d+[.)])\s+\[[ Xx-]\]\s*(.*)$/);
    if (checkboxMatch) {
        // Re-parse into the (indent, bullet, content) shape handleCheckboxReturn expects.
        const parts = lineText.match(/^(\s*)([-+*]|\d+[.)])\s+\[[ Xx-]\]\s*(.*)$/);
        if (parts) {
            return await handleCheckboxReturn(editor, position, parts);
        }
    }

    // Check if on a list item. `*` bullets require leading whitespace to
    // distinguish from headings.
    const listMatch =
        lineText.match(/^(\s*)([-+]|\d+[.)])\s+(.*)$/) ||
        lineText.match(isMarkdown ? /^(\s*)(\*)\s+(.*)$/ : /^(\s+)(\*)\s+(.*)$/);
    if (listMatch) {
        return await handleListReturn(editor, position, listMatch);
    }

    // Default: normal newline
    return false;
}

/**
 * Check if cursor is inside a source block
 */
function isInSrcBlock(document: vscode.TextDocument, position: vscode.Position): boolean {
    // Search upward for #+BEGIN_SRC
    for (let i = position.line; i >= 0; i--) {
        const lineText = document.lineAt(i).text.trim().toLowerCase();
        if (lineText.startsWith('#+begin_src')) {
            // Found start, check if we're before the end
            for (let j = position.line; j < document.lineCount; j++) {
                const endLine = document.lineAt(j).text.trim().toLowerCase();
                if (endLine.startsWith('#+end_src')) {
                    return true;
                }
            }
            return false;
        }
        if (lineText.startsWith('#+end_src')) {
            return false;
        }
    }
    return false;
}

/**
 * Check if line is in a table
 */
function isInTable(lineText: string): boolean {
    return lineText.trim().startsWith('|');
}

/**
 * Handle return in a table - move to next row, create new row, or delete empty row
 */
async function handleTableReturn(
    editor: vscode.TextEditor,
    position: vscode.Position
): Promise<boolean> {
    const document = editor.document;
    const currentLine = document.lineAt(position.line);
    const currentLineText = currentLine.text;

    // Check if current row is empty (all cells are whitespace only)
    // Skip separator rows (containing only |, -, +)
    const isSeparator = /^\s*\|[-+|:]+\|\s*$/.test(currentLineText);
    if (!isSeparator) {
        const cells = currentLineText.split('|').slice(1, -1);
        // A line like `| text` or a bare `|` has no cells; it is not an empty row
        const isEmptyRow = cells.length > 0 && cells.every(cell => cell.trim() === '');

        if (isEmptyRow) {
            // Delete the empty row
            await editor.edit(editBuilder => {
                editBuilder.delete(currentLine.rangeIncludingLineBreak);
            });
            return true;
        }
    }

    const nextLine = position.line + 1;
    if (nextLine < document.lineCount) {
        const nextLineText = document.lineAt(nextLine).text;
        if (isInTable(nextLineText)) {
            // Move to first cell of next row
            const firstPipe = nextLineText.indexOf('|');
            const newPos = new vscode.Position(nextLine, firstPipe + 2);
            editor.selection = new vscode.Selection(newPos, newPos);
            return true;
        }
    }

    // Create new row - copy structure from current row
    const cells = currentLineText.split('|').slice(1, -1);
    const newRow = '|' + cells.map(c => ' '.repeat(c.length)).join('|') + '|';

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line + 1, 0), newRow + '\n');
    });

    // Move to first cell
    const newPos = new vscode.Position(position.line + 1, 2);
    editor.selection = new vscode.Selection(newPos, newPos);
    return true;
}

/**
 * Handle return on a list item - create new item or delete empty item
 */
async function handleListReturn(
    editor: vscode.TextEditor,
    position: vscode.Position,
    match: RegExpMatchArray
): Promise<boolean> {
    const [fullMatch, indent, bullet, content] = match;
    const document = editor.document;
    const line = document.lineAt(position.line);

    // Check for empty definition list item (- ::)
    if (content.trim() === '::' || content.trim() === '') {
        // Empty item - delete the line
        await editor.edit(editBuilder => {
            editBuilder.delete(line.rangeIncludingLineBreak);
        });
        return true;
    }

    // Check if we're at end of line
    if (position.character < line.text.length) {
        // Not at end of line - do normal return
        return false;
    }

    // Create new item at end of line
    let newBullet = bullet;
    // If numbered list, increment
    const numMatch = bullet.match(/^(\d+)([.)])/);
    if (numMatch) {
        newBullet = `${parseInt(numMatch[1]) + 1}${numMatch[2]}`;
    }

    // Check if this is a definition list item (contains ::)
    const isDefinitionItem = content.includes('::');
    const newContent = isDefinitionItem ? ' :: ' : ' ';

    const newItem = `\n${indent}${newBullet}${newContent}`;

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, line.text.length), newItem);
    });

    // Move cursor to end of new bullet
    const cursorOffset = isDefinitionItem ? indent.length + newBullet.length + 4 : indent.length + newBullet.length + 1;
    const newPos = new vscode.Position(position.line + 1, cursorOffset);
    editor.selection = new vscode.Selection(newPos, newPos);
    return true;
}

/**
 * Handle return on a checkbox item - create new checkbox or delete empty item
 */
async function handleCheckboxReturn(
    editor: vscode.TextEditor,
    position: vscode.Position,
    match: RegExpMatchArray
): Promise<boolean> {
    const [fullMatch, indent, bullet, content] = match;
    const document = editor.document;
    const line = document.lineAt(position.line);

    // If content is empty, delete the line
    if (content.trim() === '') {
        await editor.edit(editBuilder => {
            editBuilder.delete(line.rangeIncludingLineBreak);
        });
        return true;
    }

    // Check if we're at end of line
    if (position.character < line.text.length) {
        // Not at end of line - do normal return
        return false;
    }

    // Create new checkbox item at end of line
    let newBullet = bullet;
    const numMatch = bullet.match(/^(\d+)([.)])/);
    if (numMatch) {
        newBullet = `${parseInt(numMatch[1]) + 1}${numMatch[2]}`;
    }

    const newItem = `\n${indent}${newBullet} [ ] `;

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, line.text.length), newItem);
    });

    const newPos = new vscode.Position(position.line + 1, indent.length + newBullet.length + 5);
    editor.selection = new vscode.Selection(newPos, newPos);
    return true;
}

/**
 * Handle return on a heading - create new heading after subtree or delete if empty
 */
async function handleHeadingReturn(
    editor: vscode.TextEditor,
    position: vscode.Position,
    match: RegExpMatchArray
): Promise<boolean> {
    const document = editor.document;
    const stars = match[1];
    const currentLine = document.lineAt(position.line);
    const lineText = currentLine.text;

    // Cursor at BOL: insert a blank line above the heading, moving it down.
    // Insert the newline directly rather than falling back to `type '\n'`,
    // which applies auto-indent and would push the heading off column 0.
    if (position.character === 0) {
        await editor.edit(editBuilder => {
            editBuilder.insert(position, '\n');
        });
        const newPos = new vscode.Position(position.line + 1, 0);
        editor.selection = new vscode.Selection(newPos, newPos);
        editor.revealRange(new vscode.Range(newPos, newPos));
        return true;
    }

    // Extract the heading title (after stars and space, before tags)
    const titleMatch = lineText.match(/^\*+\s+(.*?)(?:\s+:[\w:]+:)?\s*$/);
    const title = titleMatch ? titleMatch[1].trim() : '';

    // Remove TODO keywords and priorities from title for emptiness check
    const cleanTitle = title
        .replace(/^(TODO|DONE|NEXT|WAIT|CANCELLED|IN-PROGRESS|WAITING)\s+/, '')
        .replace(/^\[#[A-Z]\]\s*/, '')
        .trim();

    // If heading is empty, replace with blank line so cursor stays on it
    if (cleanTitle === '') {
        await editor.edit(editBuilder => {
            const range = new vscode.Range(
                currentLine.range.start,
                currentLine.range.end
            );
            editBuilder.replace(range, '');
        });
        // Position cursor at start of the now-blank line
        const newPos = new vscode.Position(position.line, 0);
        editor.selection = new vscode.Selection(newPos, newPos);
        return true;
    }

    // Find end of subtree
    const level = stars.length;
    let endLine = position.line;

    for (let i = position.line + 1; i < document.lineCount; i++) {
        const nextLine = document.lineAt(i).text;
        const nextHeadingMatch = nextLine.match(/^(\*+)\s+/);
        if (nextHeadingMatch) {
            // Found another heading - check if it's same level or higher (fewer stars)
            if (nextHeadingMatch[1].length <= level) {
                break;
            }
        }
        endLine = i;
    }

    // Insert new heading after subtree
    const insertLine = endLine;
    const insertPos = new vscode.Position(insertLine, document.lineAt(insertLine).text.length);
    const newHeading = `\n\n${stars} `;

    await editor.edit(editBuilder => {
        editBuilder.insert(insertPos, newHeading);
    });

    // Move cursor to the new heading
    const newPos = new vscode.Position(insertLine + 2, stars.length + 1);
    editor.selection = new vscode.Selection(newPos, newPos);
    editor.revealRange(new vscode.Range(newPos, newPos));
    return true;
}

// =============================================================================
// Navigation Functions
// =============================================================================

/**
 * Push mark and show status bar reminder before navigation.
 * This allows users to return to their previous position with C-x C-x.
 */
async function pushMarkBeforeJump(): Promise<void> {
    await pushMark();
    vscode.window.setStatusBarMessage('C-x C-x to return', 3000);
}

/**
 * Jump to a heading in the current buffer using quick pick
 */
export async function jumpToHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    await pushMarkBeforeJump();

    const document = editor.document;
    const headings: { label: string; line: number; level: number }[] = [];
    const isMarkdown = isMarkdownLike(document.languageId);

    // Pattern for headings: org uses *, markdown uses #
    const headingPattern = isMarkdown ? /^(#{1,6})\s+(.*)$/ : /^(\*+)\s+(.*)$/;

    // Find all headings
    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const match = isInMarkdownCodeBlock(document, i) ? null : line.match(headingPattern);
        if (match) {
            const level = match[1].length;
            const title = match[2].replace(/\s*:[\w:]+:\s*$/, ''); // Remove tags
            const indent = '  '.repeat(level - 1);
            headings.push({
                label: `${indent}${title}`,
                line: i,
                level
            });
        }
    }

    if (headings.length === 0) {
        vscode.window.showInformationMessage('No headings found in document');
        return;
    }

    const selected = await vscode.window.showQuickPick(
        headings.map(h => ({
            label: h.label,
            description: `Line ${h.line + 1}`,
            line: h.line
        })),
        {
            placeHolder: 'Jump to heading...',
            matchOnDescription: true
        }
    );

    if (selected) {
        const pos = new vscode.Position(selected.line, 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
    }
}

/**
 * Jump to next heading (supports org and markdown)
 */
export async function nextHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    await pushMarkBeforeJump();

    const document = editor.document;
    const currentLine = editor.selection.active.line;

    for (let i = currentLine + 1; i < document.lineCount; i++) {
        if (isHeadingLine(document, i)) {
            const pos = new vscode.Position(i, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            return;
        }
    }

    vscode.window.showInformationMessage('No more headings');
}

/**
 * Jump to previous heading (supports org and markdown)
 */
export async function previousHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    await pushMarkBeforeJump();

    const document = editor.document;
    const currentLine = editor.selection.active.line;

    for (let i = currentLine - 1; i >= 0; i--) {
        if (isHeadingLine(document, i)) {
            const pos = new vscode.Position(i, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            return;
        }
    }

    vscode.window.showInformationMessage('No previous heading');
}

/**
 * Jump to parent heading (supports org and markdown)
 */
export async function parentHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    await pushMarkBeforeJump();

    const document = editor.document;
    const currentLine = editor.selection.active.line;

    // Find current heading level
    let currentLevel = 0;
    for (let i = currentLine; i >= 0; i--) {
        const level = getHeadingLevel(document, i);
        if (level > 0) {
            currentLevel = level;
            break;
        }
    }

    if (currentLevel <= 1) {
        vscode.window.showInformationMessage('Already at top level');
        return;
    }

    // Find parent (heading with lower level)
    for (let i = currentLine - 1; i >= 0; i--) {
        const level = getHeadingLevel(document, i);
        if (level > 0 && level < currentLevel) {
            const pos = new vscode.Position(i, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            return;
        }
    }

    vscode.window.showInformationMessage('No parent heading found');
}

// =============================================================================
// Heading Manipulation
// =============================================================================

/**
 * Promote heading (decrease level) - supports org and markdown
 */
export async function promoteHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const level = getHeadingLevel(document, position.line);

    if (level <= 1) {
        vscode.window.showInformationMessage('Cannot promote further');
        return;
    }

    await editor.edit(editBuilder => {
        editBuilder.delete(new vscode.Range(position.line, 0, position.line, 1));
    });
}

/**
 * Demote heading (increase level) - supports org and markdown
 */
export async function demoteHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const level = getHeadingLevel(document, position.line);

    if (level === 0) {
        vscode.window.showInformationMessage('Not on a heading');
        return;
    }

    // Markdown headings max out at level 6
    if (isMarkdownLike(document.languageId) && level >= 6) {
        vscode.window.showInformationMessage('Cannot demote further (max level 6)');
        return;
    }

    const headingChar = getHeadingChar(document);
    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, 0), headingChar);
    });
}

/**
 * Promote subtree (heading and all children) - supports org and markdown
 */
export async function promoteSubtree(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const { startLine, endLine } = getSubtreeRange(document, position.line);

    // Check if can promote
    const firstLine = document.lineAt(startLine).text;
    const level = getHeadingLevel(document, startLine);
    if (level <= 1) {
        vscode.window.showInformationMessage('Cannot promote further');
        return;
    }

    await editor.edit(editBuilder => {
        for (let i = startLine; i <= endLine; i++) {
            const line = document.lineAt(i).text;
            if (isHeadingLine(document, i)) {
                editBuilder.delete(new vscode.Range(i, 0, i, 1));
            }
        }
    });
}

/**
 * Demote subtree (heading and all children) - supports org and markdown
 */
export async function demoteSubtree(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const { startLine, endLine } = getSubtreeRange(document, position.line);

    // Check if any heading would exceed max level (markdown: 6)
    if (isMarkdownLike(document.languageId)) {
        for (let i = startLine; i <= endLine; i++) {
            const level = getHeadingLevel(document, i);
            if (level >= 6) {
                vscode.window.showInformationMessage('Cannot demote: subtree contains heading at max level (6)');
                return;
            }
        }
    }

    const headingChar = getHeadingChar(document);
    await editor.edit(editBuilder => {
        for (let i = startLine; i <= endLine; i++) {
            const line = document.lineAt(i).text;
            if (isHeadingLine(document, i)) {
                editBuilder.insert(new vscode.Position(i, 0), headingChar);
            }
        }
    });
}

/**
 * Get the range of a subtree (heading + all children) - supports org and markdown
 */
function getSubtreeRange(document: vscode.TextDocument, line: number): { startLine: number; endLine: number } {
    const lineText = document.lineAt(line).text;
    const level = getHeadingLevel(document, line);

    if (level === 0) {
        // Not on a heading, find the parent heading
        for (let i = line - 1; i >= 0; i--) {
            if (isHeadingLine(document, i)) {
                return getSubtreeRange(document, i);
            }
        }
        return { startLine: line, endLine: line };
    }

    let endLine = line;

    // Find end of subtree (next heading at same or higher level, or end of file)
    for (let i = line + 1; i < document.lineCount; i++) {
        const nextLevel = getHeadingLevel(document, i);
        if (nextLevel > 0 && nextLevel <= level) {
            break;
        }
        endLine = i;
    }

    return { startLine: line, endLine };
}

/**
 * Move subtree up (swap with previous sibling) - supports org and markdown
 */
export async function moveSubtreeUp(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const current = getSubtreeRange(document, position.line);

    if (current.startLine === 0) {
        vscode.window.showInformationMessage('Already at top');
        return;
    }

    // Get the level of current heading
    const level = getHeadingLevel(document, current.startLine);

    // Find the previous sibling at the same level
    let prevStart = -1;
    for (let i = current.startLine - 1; i >= 0; i--) {
        const prevLevel = getHeadingLevel(document, i);
        if (prevLevel > 0) {
            if (prevLevel === level) {
                prevStart = i;
                break;
            } else if (prevLevel < level) {
                // Hit a parent heading, no previous sibling
                break;
            }
        }
    }

    if (prevStart === -1) {
        vscode.window.showInformationMessage('No previous sibling to swap with');
        return;
    }

    // Get the previous subtree range
    const prev = getSubtreeRange(document, prevStart);

    // Collect both subtrees as line arrays so the swap preserves whatever
    // trailing-newline state the document had. Using line+1 column 0 ranges
    // breaks when current.endLine is the last line of a file without a final
    // newline, producing mashed output like `* test3* test`.
    const collectLines = (startLine: number, endLine: number): string[] => {
        const lines: string[] = [];
        for (let i = startLine; i <= endLine; i++) {
            lines.push(document.lineAt(i).text);
        }
        return lines;
    };
    const currentLines = collectLines(current.startLine, current.endLine);
    const prevLines = collectLines(prev.startLine, prev.endLine);

    const combinedRange = new vscode.Range(
        new vscode.Position(prev.startLine, 0),
        document.lineAt(current.endLine).range.end
    );
    const swappedText = [...currentLines, ...prevLines].join('\n');

    await editor.edit(editBuilder => {
        editBuilder.replace(combinedRange, swappedText);
    });

    // Move cursor with the subtree
    const newLine = prev.startLine + (position.line - current.startLine);
    const newPos = new vscode.Position(newLine, position.character);
    editor.selection = new vscode.Selection(newPos, newPos);
    editor.revealRange(new vscode.Range(newPos, newPos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

/**
 * Move subtree down (swap with next sibling) - supports org and markdown
 */
export async function moveSubtreeDown(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const current = getSubtreeRange(document, position.line);

    if (current.endLine >= document.lineCount - 1) {
        vscode.window.showInformationMessage('Already at bottom');
        return;
    }

    // Get the level of current heading
    const level = getHeadingLevel(document, current.startLine);

    // Find the next sibling at the same level
    let nextStart = -1;
    for (let i = current.endLine + 1; i < document.lineCount; i++) {
        const nextLevel = getHeadingLevel(document, i);
        if (nextLevel > 0) {
            if (nextLevel === level) {
                nextStart = i;
                break;
            } else if (nextLevel < level) {
                // Hit a parent heading, no next sibling
                break;
            }
        }
    }

    if (nextStart === -1) {
        vscode.window.showInformationMessage('No next sibling to swap with');
        return;
    }

    // Get the next subtree range
    const next = getSubtreeRange(document, nextStart);

    // Collect both subtrees as line arrays so the swap preserves whatever
    // trailing-newline state the document had.
    const collectLines = (startLine: number, endLine: number): string[] => {
        const lines: string[] = [];
        for (let i = startLine; i <= endLine; i++) {
            lines.push(document.lineAt(i).text);
        }
        return lines;
    };
    const currentLines = collectLines(current.startLine, current.endLine);
    const nextLines = collectLines(next.startLine, next.endLine);

    const combinedRange = new vscode.Range(
        new vscode.Position(current.startLine, 0),
        document.lineAt(next.endLine).range.end
    );
    const swappedText = [...nextLines, ...currentLines].join('\n');

    await editor.edit(editBuilder => {
        editBuilder.replace(combinedRange, swappedText);
    });

    // Move cursor with the subtree (it moves down by the size of the next subtree)
    const newLine = current.startLine + nextLines.length + (position.line - current.startLine);
    const newPos = new vscode.Position(newLine, position.character);
    editor.selection = new vscode.Selection(newPos, newPos);
    editor.revealRange(new vscode.Range(newPos, newPos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

/**
 * Mark (select) the current subtree
 * This selects the entire subtree so you can cut, copy, or delete it
 */
export async function markSubtree(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const { startLine, endLine } = getSubtreeRange(document, position.line);

    // Select from start of heading to end of subtree (including trailing newline if present)
    const startPos = new vscode.Position(startLine, 0);
    const endPos = endLine < document.lineCount - 1
        ? new vscode.Position(endLine + 1, 0)
        : new vscode.Position(endLine, document.lineAt(endLine).text.length);

    editor.selection = new vscode.Selection(startPos, endPos);
    editor.revealRange(new vscode.Range(startPos, endPos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

/**
 * Kill (delete) current subtree
 */
export async function killSubtree(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const { startLine, endLine } = getSubtreeRange(document, position.line);

    // Copy to clipboard first
    const subtreeRange = new vscode.Range(startLine, 0, endLine + 1, 0);
    const subtreeText = document.getText(subtreeRange);
    await pushKill(subtreeText);

    await editor.edit(editBuilder => {
        editBuilder.delete(subtreeRange);
    });

    vscode.window.showInformationMessage('Subtree killed and copied to clipboard');
}

/**
 * Clone (copy) current subtree below
 */
export async function cloneSubtree(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const { startLine, endLine } = getSubtreeRange(document, position.line);

    const subtreeRange = new vscode.Range(startLine, 0, endLine + 1, 0);
    const subtreeText = document.getText(subtreeRange);

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(endLine + 1, 0), subtreeText);
    });
}

/**
 * Insert a new heading respecting current context
 */
export async function insertHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const headingPattern = getHeadingPattern(document);
    const headingChar = getHeadingChar(document);

    // Find the current heading level
    let level = 1;
    for (let i = position.line; i >= 0; i--) {
        const match = isInMarkdownCodeBlock(document, i) ? null : document.lineAt(i).text.match(headingPattern);
        if (match) {
            level = match[1].length;
            break;
        }
    }

    const heading = '\n' + headingChar.repeat(level) + ' ';

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, document.lineAt(position.line).text.length), heading);
    });

    const newPos = new vscode.Position(position.line + 1, level + 1);
    editor.selection = new vscode.Selection(newPos, newPos);
}

/**
 * Insert a new subheading (one level deeper)
 */
export async function insertSubheading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const headingPattern = getHeadingPattern(document);
    const headingChar = getHeadingChar(document);

    // Find the current heading level
    let level = 1;
    for (let i = position.line; i >= 0; i--) {
        const match = isInMarkdownCodeBlock(document, i) ? null : document.lineAt(i).text.match(headingPattern);
        if (match) {
            level = match[1].length + 1;
            break;
        }
    }
    // Markdown has no heading level beyond 6
    if (isMarkdownLike(document.languageId)) {
        level = Math.min(level, 6);
    }

    const heading = '\n' + headingChar.repeat(level) + ' ';

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, document.lineAt(position.line).text.length), heading);
    });

    const newPos = new vscode.Position(position.line + 1, level + 1);
    editor.selection = new vscode.Selection(newPos, newPos);
}

/**
 * Insert an inline task at the current position
 * Inline tasks use 15 stars (the default inlinetask-min-level)
 */
export async function insertInlineTask(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);

    // Inline tasks use 15 stars by default
    const stars = '*'.repeat(15);
    const taskLine = `${stars} TODO `;
    const endLine = `${stars} END`;

    // Insert at end of current line or on new line if line has content
    const insertText = line.text.trim() === ''
        ? `${taskLine}\n${endLine}`
        : `\n${taskLine}\n${endLine}`;

    const insertPos = line.text.trim() === ''
        ? new vscode.Position(position.line, 0)
        : new vscode.Position(position.line, line.text.length);

    await editor.edit(editBuilder => {
        editBuilder.insert(insertPos, insertText);
    });

    // Position cursor after "TODO "
    const newLine = line.text.trim() === '' ? position.line : position.line + 1;
    const cursorCol = stars.length + 6; // "*************** TODO " = 15 + 6
    const newPos = new vscode.Position(newLine, cursorCol);
    editor.selection = new vscode.Selection(newPos, newPos);
}

// =============================================================================
// TODO/Checkbox Functions
// =============================================================================

/**
 * Format an inactive timestamp for CLOSED
 */
function formatClosedTimestamp(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const dow = getDayOfWeek(now);
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `[${year}-${month}-${day} ${dow} ${hours}:${minutes}]`;
}

/**
 * Find existing CLOSED line for a heading (for backward compatibility).
 * This checks if any planning line contains CLOSED.
 * Returns the line number if found, -1 otherwise.
 */
function findClosedLine(document: vscode.TextDocument, headingLine: number): number {
    // Look at lines immediately after the heading for planning line with CLOSED
    for (let i = headingLine + 1; i < document.lineCount; i++) {
        const lineText = document.lineAt(i).text;

        // Check for CLOSED in a planning line
        if (lineText.match(/^\s*CLOSED:\s*\[/)) {
            return i;
        }

        // Check if this line has CLOSED along with DEADLINE/SCHEDULED
        if (lineText.match(/CLOSED:\s*\[/) && lineText.match(/(DEADLINE|SCHEDULED):/)) {
            return i;
        }

        // Skip DEADLINE and SCHEDULED lines (planning line without CLOSED)
        if (lineText.match(/^\s*(DEADLINE|SCHEDULED):/)) {
            continue;
        }

        // Stop at next heading
        if (lineText.match(/^\*+\s/)) {
            break;
        }

        // Stop at non-planning content (property drawers are OK)
        if (lineText.match(/^\s*:/) || lineText.trim() === '') {
            continue;
        }

        // Any other content, stop looking
        break;
    }
    return -1;
}

/**
 * Find the planning line number (DEADLINE/SCHEDULED without CLOSED) for a heading.
 * Returns the line number if found, -1 otherwise.
 */
function findPlanningLineNumber(document: vscode.TextDocument, headingLine: number): number {
    // The planning line must be immediately after the heading
    const nextLine = headingLine + 1;
    if (nextLine >= document.lineCount) {
        return -1;
    }

    const lineText = document.lineAt(nextLine).text;

    // Check if it's a planning line (DEADLINE or SCHEDULED, with or without CLOSED)
    if (lineText.match(/^\s*(CLOSED|DEADLINE|SCHEDULED):/)) {
        return nextLine;
    }

    return -1;
}

/**
 * Update CLOSED timestamp when transitioning TODO states.
 * In org-mode, CLOSED, DEADLINE, and SCHEDULED should all be on the same planning line.
 * @param editor The active text editor
 * @param headingLine The line number of the heading
 * @param wasInDoneState Whether the previous state was a done state
 * @param isNowInDoneState Whether the new state is a done state
 */
export async function updateClosedTimestamp(
    editor: vscode.TextEditor,
    headingLine: number,
    wasInDoneState: boolean,
    isNowInDoneState: boolean
): Promise<void> {
    const document = editor.document;
    const closedTimestamp = formatClosedTimestamp();

    if (isNowInDoneState && !wasInDoneState) {
        // Transitioning TO done state - add CLOSED timestamp
        const planningLineNum = findPlanningLineNumber(document, headingLine);

        if (planningLineNum !== -1) {
            // There's an existing planning line - update it with CLOSED
            const existingLine = document.lineAt(planningLineNum).text;
            const newLine = buildPlanningLine(existingLine, closedTimestamp);
            const lineRange = document.lineAt(planningLineNum).range;

            await editor.edit(editBuilder => {
                editBuilder.replace(lineRange, newLine);
            });
        } else {
            // No existing planning line - create a new one
            const headingText = document.lineAt(headingLine).text;
            const indent = headingText.match(/^(\s*)/)?.[1] || '';
            const closedLine = `${indent}CLOSED: ${closedTimestamp}`;

            await editor.edit(editBuilder => {
                if (headingLine + 1 < document.lineCount) {
                    editBuilder.insert(new vscode.Position(headingLine + 1, 0), closedLine + '\n');
                } else {
                    // Heading on the last line: an insert past the end would
                    // land on the heading line itself.
                    editBuilder.insert(document.lineAt(headingLine).range.end, '\n' + closedLine);
                }
            });
        }
    } else if (!isNowInDoneState) {
        // Not done (now) - remove any CLOSED timestamp. As in org-mode this
        // does not depend on the previous state, so a stale CLOSED under a
        // not-done heading is cleared too.
        const planningLineNum = findPlanningLineNumber(document, headingLine);

        if (planningLineNum !== -1) {
            const existingLine = document.lineAt(planningLineNum).text;

            // Check if line contains CLOSED
            if (existingLine.match(/CLOSED:\s*\[/)) {
                const newLine = removeClosed(existingLine);

                if (newLine === '') {
                    // Line only had CLOSED - delete the entire line (on the
                    // last line, with the line break before it)
                    const lineRange = planningLineNum + 1 < document.lineCount
                        ? document.lineAt(planningLineNum).rangeIncludingLineBreak
                        : new vscode.Range(document.lineAt(planningLineNum - 1).range.end, document.lineAt(planningLineNum).range.end);
                    await editor.edit(editBuilder => {
                        editBuilder.delete(lineRange);
                    });
                } else {
                    // Line has other planning keywords - just remove CLOSED
                    const lineRange = document.lineAt(planningLineNum).range;
                    await editor.edit(editBuilder => {
                        editBuilder.replace(lineRange, newLine);
                    });
                }
            }
        }
    }
}

/**
 * Find DEADLINE or SCHEDULED with repeater for a heading
 * Only looks at lines immediately after the heading (before next heading or content)
 */
function findRepeaterForHeading(
    document: vscode.TextDocument,
    headingLine: number
): { lineNumber: number; match: RegExpMatchArray; type: 'DEADLINE' | 'SCHEDULED' } | null {
    // Extract lines from heading to next heading (or up to 10 lines)
    const lines: string[] = [];
    for (let i = headingLine; i < document.lineCount && lines.length < 10; i++) {
        const lineText = document.lineAt(i).text;
        lines.push(lineText);
        // Stop at next heading (but include the first line which is the current heading)
        if (i > headingLine && (document.languageId === 'org' ? /^\*+\s/ : /^(\*+|#{1,6})\s/).test(lineText)) {
            lines.pop(); // Don't include the next heading
            break;
        }
    }

    const result = findRepeaterInLines(lines, 0);
    if (!result) return null;

    return {
        lineNumber: headingLine + result.lineIndex,
        match: result.match,
        type: result.type
    };
}

/**
 * Cycle TODO state on current heading
 * Uses file-specific TODO states from #+TODO: keywords if defined
 */
export async function cycleTodoState(): Promise<void> {
    await changeTodoState();
}

/**
 * Change the TODO state of the heading at point. With no target, advance to
 * the next state in the cycle; with a target ('' = remove the keyword), jump
 * straight to it. Both paths share CLOSED, repeater, logging, statistics and
 * dependency handling.
 */
export async function changeTodoState(targetState?: string): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    // A `#` line inside a fenced code block, front matter or comment is not a heading
    if (isInMarkdownCodeBlock(document, position.line)) {
        vscode.window.showInformationMessage('Not on a heading');
        return;
    }
    const line = document.lineAt(position.line);
    // Markdown headings (`## TODO Title`) cycle like org ones; a bracketed
    // `[TODO]` keyword is rewritten in the bare form.
    const markdown = document.languageId !== 'org';
    const prefix = markdown ? '#{1,6}' : '\\*+';
    const lineText = markdown ? line.text.replace(/^(#{1,6}\s+)\[([A-Z][A-Z0-9_-]*)\](?=\s|$)/, '$1$2') : line.text;

    // Get TODO workflow for this document
    const workflow = getTodoWorkflowForDocument(document);
    const doneStates = new Set(workflow.doneStates);

    // Get all recognized TODO states for this document
    const allStates = getAllTodoStatesForDocument(document);
    const statesPattern = Array.from(allStates)
        .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|');

    // Build dynamic regex to match heading with any recognized TODO state
    const headingRegex = new RegExp(`^(${prefix})\\s+(?:(${statesPattern})(?=\\s|$))?\\s*(.*)`);
    const headingMatch = lineText.match(headingRegex);

    if (!headingMatch) {
        // Try simpler match for headings without TODO states
        const simpleMatch = lineText.match(new RegExp(`^(${prefix})\\s+(.*)`));
        if (!simpleMatch) {
            vscode.window.showInformationMessage('Not on a heading');
            return;
        }
        // Heading without any TODO state
        const [, stars, rest] = simpleMatch;
        const nextState = targetState !== undefined ? targetState : getNextTodoState(undefined, document);
        if (!nextState) return;

        const newLine = nextState
            ? `${stars} ${nextState} ${rest}`
            : `${stars} ${rest}`;

        await editor.edit(editBuilder => {
            editBuilder.replace(line.range, newLine);
        });

        // Handle CLOSED timestamp (was not done, check if now done)
        const isNowDone = doneStates.has(nextState);
        await updateClosedTimestamp(editor, position.line, false, isNowDone);

        await updateStatisticsCookies(editor, position.line, stars.length);
        return;
    }

    const [, stars, currentState, rest] = headingMatch;
    let nextState = targetState !== undefined ? targetState : getNextTodoState(currentState, document);
    if (targetState !== undefined && (currentState || '') === targetState) return;

    // Determine done state transitions
    const wasDone = currentState ? doneStates.has(currentState) : false;
    const isNowDone = nextState ? doneStates.has(nextState) : false;

    // org-depend style blocking: refuse to complete a task whose dependencies
    // (or earlier ORDERED siblings) are not yet done.
    if (await guardCompletion(document, position.line, doneStates, wasDone, isNowDone)) {
        return;
    }

    // Check for repeater when transitioning TO done state
    let repeaterInfo: ReturnType<typeof findRepeaterForHeading> = null;
    if (isNowDone && !wasDone) {
        repeaterInfo = findRepeaterForHeading(document, position.line);
        log.debug(`Checked for repeater: ${repeaterInfo ? 'found' : 'not found'}`);
    }

    if (repeaterInfo) {
        log.debug(`Processing repeating task with repeater: ${repeaterInfo.match[8]}`);
        // This is a repeating task - advance the timestamp and reset to first active state
        const match = repeaterInfo.match;
        const year = parseInt(match[3]);
        const month = parseInt(match[4]);
        const day = parseInt(match[5]);
        const hour = match[6] ? parseInt(match[6]) : undefined;
        const minute = match[7] ? parseInt(match[7]) : undefined;
        const repeater = match[8];

        // Advance the date
        const newDate = advanceDateByRepeater(year, month, day, repeater);

        // Build new timestamp
        const newTimestamp = formatOrgTimestamp(newDate, {
            hour,
            minute,
            repeater,
            active: true
        });

        // Build the new DEADLINE/SCHEDULED line
        const indent = match[1];
        const keyword = match[2];
        const newDeadlineLine = `${indent}${keyword}: ${newTimestamp}`;

        // The "done" state that was attempted before we reset
        const attemptedDoneState = nextState;

        // Reset to first active state instead of done state
        nextState = workflow.activeStates[0] || 'TODO';

        const newLine = `${stars} ${nextState} ${rest}`;

        // Check logging configuration
        const loggingConfig = resolveLoggingConfig(document, position.line);
        log.debug(`Progress logging config: logRepeat=${loggingConfig.logRepeat}, logIntoDrawer=${loggingConfig.logIntoDrawer}`);
        let note: string | undefined;

        // If note mode, prompt for note BEFORE making any edits
        if (loggingConfig.logRepeat === 'note') {
            note = await vscode.window.showInputBox({
                prompt: 'Note for state change (optional)',
                placeHolder: 'Enter a note or press Enter to skip'
            });
            // undefined means cancelled, empty string means no note
            if (note === undefined) {
                note = undefined; // User cancelled, proceed without note
            } else if (note === '') {
                note = undefined; // Empty note, don't include
            }
        }

        // Build logging edits BEFORE any document changes (positions are relative to current state)
        let logEdits: { range: vscode.Range; newText: string }[] = [];
        if (loggingConfig.logRepeat !== 'false') {
            log.debug(`Progress logging enabled, building edits for state change: ${currentState} -> ${attemptedDoneState}`);
            const timestamp = new Date();
            logEdits = combineEditsForRepeatLogging(
                document,
                position.line,
                attemptedDoneState || 'DONE', // The state we tried to go to
                currentState,                  // The state we came from
                loggingConfig,
                timestamp,
                note
            );
            log.debug(`Generated ${logEdits.length} logging edits`);
            for (const edit of logEdits) {
                log.debug(`Edit at line ${edit.range.start.line}: ${edit.newText.substring(0, 80)}`);
            }
        } else {
            log.debug(`Progress logging disabled (logRepeat = ${loggingConfig.logRepeat})`);
        }

        // Apply ALL edits in a single transaction to maintain correct positions
        await editor.edit(editBuilder => {
            // Update heading line
            editBuilder.replace(line.range, newLine);
            // Update timestamp line
            editBuilder.replace(
                document.lineAt(repeaterInfo!.lineNumber).range,
                newDeadlineLine
            );
            // Apply logging edits (positions calculated before any changes)
            for (const edit of logEdits) {
                editBuilder.replace(edit.range, edit.newText);
            }
        });

        // Don't add CLOSED for repeating tasks
        await updateStatisticsCookies(editor, position.line, stars.length);
        return;
    }

    // Non-repeating task - normal TODO cycling
    const newLine = nextState
        ? `${stars} ${nextState} ${rest}`
        : `${stars} ${rest}`;

    await editor.edit(editBuilder => {
        editBuilder.replace(line.range, newLine);
    });

    // Handle CLOSED timestamp
    await updateClosedTimestamp(editor, position.line, wasDone, isNowDone);

    // Update statistics cookies in parent headings
    await updateStatisticsCookies(editor, position.line, stars.length);

    // Fire dependency triggers: surface/promote tasks this completion unblocks.
    // Fire-and-forget so the (DB-backed) reverse lookup never delays cycling.
    if (isNowDone && !wasDone) {
        void runDependencyTriggers(document, position.line);
    }
}

/**
 * Update statistics cookies [n/m] or [n%] in parent headings
 * Exported for use by other modules (e.g., timestampProvider)
 * Uses file-specific TODO states from #+TODO: keywords if defined
 */
export async function updateStatisticsCookies(
    editor: vscode.TextEditor,
    changedLine: number,
    changedLevel: number
): Promise<void> {
    const document = editor.document;
    const workflow = getTodoWorkflowForDocument(document);
    const doneStates = new Set(workflow.doneStates);
    const todoStates = new Set(workflow.activeStates);
    // Markdown headings are `#` lines; their keyword may be `[TODO]`.
    const markdown = document.languageId !== 'org';
    const headingRegex = markdown ? /^(#{1,6})\s+/ : /^(\*+)\s+/;

    // Find parent heading (lower level number = higher in hierarchy)
    let parentLine = -1;
    let parentLevel = changedLevel;

    for (let i = changedLine - 1; i >= 0; i--) {
        const line = document.lineAt(i).text;
        const match = line.match(headingRegex);
        if (match && match[1].length < parentLevel) {
            parentLine = i;
            parentLevel = match[1].length;
            break;
        }
    }

    if (parentLine < 0) return;

    const parentText = document.lineAt(parentLine).text;

    // Check if parent has a statistics cookie
    const cookieMatch = parentText.match(/\[(\d+)\/(\d+)\]|\[(\d+)%\]/);
    if (!cookieMatch) return;

    // Count children at the level directly below parent
    const childLevel = parentLevel + 1;
    let doneCount = 0;
    let totalCount = 0;

    // Find the end of this parent's subtree
    let endLine = document.lineCount;
    for (let i = parentLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(headingRegex);
        if (match && match[1].length <= parentLevel) {
            endLine = i;
            break;
        }
    }

    // Build dynamic regex for matching TODO states
    const allStates = getAllTodoStatesForDocument(document);
    const statesPattern = Array.from(allStates)
        .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|');
    const headingWithStateRegex = markdown
        ? new RegExp(`^(#{1,6})\\s+(?:\\[?(${statesPattern})\\]?(?=\\s|$))?`)
        : new RegExp(`^(\\*+)\\s+(${statesPattern})?\\s*`);

    // Count direct children with TODO states
    for (let i = parentLine + 1; i < endLine; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(headingWithStateRegex);
        if (match && match[1].length === childLevel) {
            const state = match[2];
            if (state) {
                totalCount++;
                if (doneStates.has(state)) {
                    doneCount++;
                }
            } else if (todoStates.has('') === false) {
                // Headings without TODO state can be counted if they exist
                // but typically we only count those with explicit states
            }
        }
    }

    // Also count plain headings as part of total if cookie exists
    // Re-scan to include all direct child headings
    totalCount = 0;
    doneCount = 0;
    for (let i = parentLine + 1; i < endLine; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(headingWithStateRegex);
        if (match && match[1].length === childLevel) {
            totalCount++;
            const state = match[2];
            if (state && doneStates.has(state)) {
                doneCount++;
            }
        }
    }

    if (totalCount === 0) return;

    // Build new cookie
    let newCookie: string;
    if (cookieMatch[3] !== undefined) {
        // Percentage format [n%]
        const percent = Math.round((doneCount / totalCount) * 100);
        newCookie = `[${percent}%]`;
    } else {
        // Fraction format [n/m]
        newCookie = `[${doneCount}/${totalCount}]`;
    }

    // Replace the cookie in the parent line
    const newParentText = parentText.replace(/\[\d+\/\d+\]|\[\d+%\]/, newCookie);

    if (newParentText !== parentText) {
        await editor.edit(editBuilder => {
            const parentRange = document.lineAt(parentLine).range;
            editBuilder.replace(parentRange, newParentText);
        });

        // Recursively update parent's parent
        await updateStatisticsCookies(editor, parentLine, parentLevel);
    }
}

/**
 * Update statistics cookie at the current heading
 * Called when C-c C-c is pressed on a heading with [n/m] or [n%]
 */
export async function updateStatisticsAtCursor(): Promise<boolean> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return false;

    const document = editor.document;
    const position = editor.selection.active;
    const lineText = document.lineAt(position.line).text;

    // Check if we're on a heading with a statistics cookie
    const headingMatch = lineText.match(/^(\*+)\s+/);
    if (!headingMatch) return false;

    const cookieMatch = lineText.match(/\[(\d+)\/(\d+)\]|\[(\d+)%\]/);
    if (!cookieMatch) return false;

    const level = headingMatch[1].length;
    const workflow = getTodoWorkflowForDocument(document);
    const doneStates = new Set(workflow.doneStates);

    // Find the end of this heading's subtree
    let endLine = document.lineCount;
    for (let i = position.line + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(/^(\*+)\s+/);
        if (match && match[1].length <= level) {
            endLine = i;
            break;
        }
    }

    // Build dynamic regex for matching TODO states
    const allStates = getAllTodoStatesForDocument(document);
    const statesPattern = Array.from(allStates)
        .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|');
    const headingWithStateRegex = new RegExp(`^(\\*+)\\s+(${statesPattern})?\\s*`);

    // Count direct children at the level directly below
    const childLevel = level + 1;
    let doneCount = 0;
    let totalCount = 0;

    for (let i = position.line + 1; i < endLine; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(headingWithStateRegex);
        if (match && match[1].length === childLevel) {
            totalCount++;
            const state = match[2];
            if (state && doneStates.has(state)) {
                doneCount++;
            }
        }
    }

    if (totalCount === 0) {
        vscode.window.showInformationMessage('No child headings found to count');
        return true;
    }

    // Build new cookie
    let newCookie: string;
    if (cookieMatch[3] !== undefined) {
        // Percentage format [n%]
        const percent = Math.round((doneCount / totalCount) * 100);
        newCookie = `[${percent}%]`;
    } else {
        // Fraction format [n/m]
        newCookie = `[${doneCount}/${totalCount}]`;
    }

    // Replace the cookie in the heading
    const newLineText = lineText.replace(/\[\d+\/\d+\]|\[\d+%\]/, newCookie);

    if (newLineText !== lineText) {
        await editor.edit(editBuilder => {
            const lineRange = document.lineAt(position.line).range;
            editBuilder.replace(lineRange, newLineText);
        });
        vscode.window.showInformationMessage(`Updated: ${newCookie}`);
    } else {
        vscode.window.showInformationMessage(`Statistics already current: ${newCookie}`);
    }

    return true;
}

/**
 * Check if a list has the radio attribute (#+attr_org: :radio t)
 * The attribute must be directly above the first list item (no blank lines)
 * Returns true if the list containing the given line is a radio list
 */
function isRadioList(document: vscode.TextDocument, lineNumber: number): boolean {
    const lineText = document.lineAt(lineNumber).text;

    // Get the indentation level of the current checkbox
    const indentMatch = lineText.match(/^(\s*)/);
    const baseIndent = indentMatch ? indentMatch[1].length : 0;

    // First, find the first item of this list (search backwards for list items at same indent)
    let firstListItemLine = lineNumber;
    for (let i = lineNumber - 1; i >= 0; i--) {
        const prevLine = document.lineAt(i).text;

        // Stop at blank lines or headings
        if (prevLine.trim() === '' || /^(\*+)\s+/.test(prevLine)) {
            break;
        }

        // Skip attribute lines
        if (/^\s*#\+/.test(prevLine)) {
            continue;
        }

        // Check if it's a list item at the same indentation level
        const listMatch = prevLine.match(/^(\s*)([-+*]|\d+[.)])\s+/);
        if (listMatch) {
            const prevIndent = listMatch[1].length;
            if (prevIndent === baseIndent) {
                firstListItemLine = i;
            } else if (prevIndent < baseIndent) {
                // Hit a parent list item, stop
                break;
            }
        }
    }

    // Now check if there's #+attr_org: :radio t directly above the first list item
    // (allowing for multiple attribute lines but no blank lines)
    for (let i = firstListItemLine - 1; i >= 0; i--) {
        const prevLine = document.lineAt(i).text;

        // Check for attr_org with radio attribute
        if (/^\s*#\+attr_org:.*:radio\s+t/i.test(prevLine)) {
            return true;
        }

        // If it's another attribute line, keep looking
        if (/^\s*#\+/.test(prevLine)) {
            continue;
        }

        // Any other content (blank line, heading, text, list item) means no radio attribute
        break;
    }

    return false;
}

/**
 * Find all checkbox lines in the same list as the given line
 * Returns line numbers of all checkboxes at the same or deeper indentation level
 */
function findCheckboxesInList(document: vscode.TextDocument, lineNumber: number): number[] {
    const checkboxLines: number[] = [];
    const lineText = document.lineAt(lineNumber).text;

    // Get the indentation level of the current checkbox
    const indentMatch = lineText.match(/^(\s*)/);
    const baseIndent = indentMatch ? indentMatch[1].length : 0;

    // Find the start of the list (search backwards)
    let listStart = lineNumber;
    for (let i = lineNumber - 1; i >= 0; i--) {
        const prevLine = document.lineAt(i).text;

        // Stop at blank lines, headings, or attr lines
        if (prevLine.trim() === '' || /^(\*+)\s+/.test(prevLine) || /^\s*#\+/.test(prevLine)) {
            listStart = i + 1;
            break;
        }

        // Check if it's a list item
        const listMatch = prevLine.match(/^(\s*)([-+*]|\d+[.)])\s+/);
        if (listMatch) {
            const prevIndent = listMatch[1].length;
            if (prevIndent < baseIndent) {
                // Parent list item - stop here
                listStart = i + 1;
                break;
            }
        }

        if (i === 0) {
            listStart = 0;
        }
    }

    // Find the end of the list and collect checkboxes (search forwards)
    for (let i = listStart; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;

        // Stop at blank lines or headings
        if (line.trim() === '' || /^(\*+)\s+/.test(line)) {
            break;
        }

        // Skip attr lines
        if (/^\s*#\+/.test(line)) {
            continue;
        }

        // Check for checkbox
        const checkboxMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+\[([ Xx-])\]/);
        if (checkboxMatch) {
            const itemIndent = checkboxMatch[1].length;
            // Include checkboxes at the same indentation level
            if (itemIndent === baseIndent) {
                checkboxLines.push(i);
            }
        }
    }

    return checkboxLines;
}

/**
 * Toggle checkbox at point
 * Supports radio lists where only one item can be checked (#+attr_org: :radio t)
 */
export async function toggleCheckbox(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const lineText = line.text;

    // In a table, C-c C-c re-aligns it (as in org-mode)
    if (isInTable(lineText)) {
        await vscode.commands.executeCommand('scimax.table.align');
        return;
    }

    // Match checkbox: - [ ], - [X], - [-]
    const checkboxMatch = lineText.match(/^(\s*[-+*]|\s*\d+[.)])\s+\[([ Xx-])\]\s+(.*)$/);
    if (!checkboxMatch) {
        vscode.window.showInformationMessage('Not on a checkbox');
        return;
    }

    const [, bullet, state, content] = checkboxMatch;
    const newState = state === ' ' ? 'X' : ' ';
    const newLine = `${bullet} [${newState}] ${content}`;

    // Check if this is a radio list
    const isRadio = isRadioList(document, position.line);

    if (isRadio && newState === 'X') {
        // Radio list: uncheck all other checkboxes first, then check this one
        const checkboxLines = findCheckboxesInList(document, position.line);

        await editor.edit(editBuilder => {
            for (const checkboxLine of checkboxLines) {
                if (checkboxLine === position.line) {
                    // Check the current checkbox
                    editBuilder.replace(line.range, newLine);
                } else {
                    // Uncheck other checkboxes
                    const otherLine = document.lineAt(checkboxLine);
                    const otherText = otherLine.text;
                    const otherMatch = otherText.match(/^(\s*[-+*]|\s*\d+[.)])\s+\[([ Xx-])\]\s+(.*)$/);
                    if (otherMatch && otherMatch[2].toLowerCase() === 'x') {
                        const [, otherBullet, , otherContent] = otherMatch;
                        const uncheckedLine = `${otherBullet} [ ] ${otherContent}`;
                        editBuilder.replace(otherLine.range, uncheckedLine);
                    }
                }
            }
        });
    } else {
        // Regular checkbox or unchecking in radio list
        await editor.edit(editBuilder => {
            editBuilder.replace(line.range, newLine);
        });
    }

    // Update checkbox statistics cookies in parent heading
    await updateCheckboxStatistics(editor, position.line);
}

/**
 * Toggle checkbox at a specific line (for click handling)
 * This is called when user clicks on a checkbox
 */
export async function toggleCheckboxAt(uri: vscode.Uri, lineNumber: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);

    // Move cursor to the line
    const position = new vscode.Position(lineNumber, 0);
    editor.selection = new vscode.Selection(position, position);

    // Now call the regular toggle function
    await toggleCheckbox();
}

/**
 * Update checkbox statistics cookies [n/m] or [n%] in parent heading or list item
 */
async function updateCheckboxStatistics(
    editor: vscode.TextEditor,
    changedLine: number
): Promise<void> {
    const document = editor.document;
    const changedLineText = document.lineAt(changedLine).text;

    // Get the indentation of the changed checkbox
    const indentMatch = changedLineText.match(/^(\s*)/);
    const checkboxIndent = indentMatch ? indentMatch[1].length : 0;

    // First, look for a parent list item with a statistics cookie (less indented)
    let parentLine = -1;
    let parentType: 'list' | 'heading' = 'heading';

    for (let i = changedLine - 1; i >= 0; i--) {
        const line = document.lineAt(i).text;

        // Check for heading
        if (line.match(/^(\*+)\s+/)) {
            // Check if it has a statistics cookie
            if (/\[\d+\/\d+\]|\[\d+%\]/.test(line)) {
                parentLine = i;
                parentType = 'heading';
            }
            break; // Stop at heading regardless
        }

        // Check for parent list item (less indented, with statistics cookie)
        const listMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+/);
        if (listMatch) {
            const listIndent = listMatch[1].length;
            if (listIndent < checkboxIndent && /\[\d+\/\d+\]|\[\d+%\]/.test(line)) {
                parentLine = i;
                parentType = 'list';
                break;
            }
        }
    }

    if (parentLine < 0) return;

    const parentText = document.lineAt(parentLine).text;
    const parentIndentMatch = parentText.match(/^(\s*)/);
    const parentIndent = parentIndentMatch ? parentIndentMatch[1].length : 0;

    // Find the end of the parent's content
    let endLine = document.lineCount;
    for (let i = parentLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;

        // Stop at headings
        if (line.match(/^(\*+)\s+/)) {
            endLine = i;
            break;
        }

        // For list items, stop at blank lines or items at same/lower indent level
        if (parentType === 'list') {
            if (line.trim() === '') {
                endLine = i;
                break;
            }
            const listMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+/);
            if (listMatch) {
                const lineIndent = listMatch[1].length;
                if (lineIndent <= parentIndent) {
                    endLine = i;
                    break;
                }
            }
        }
    }

    // Count direct child checkboxes (one level deeper than parent)
    let checkedCount = 0;
    let totalCount = 0;
    const targetIndent = parentType === 'list' ? parentIndent + 2 : -1; // For lists, check indent

    for (let i = parentLine + 1; i < endLine; i++) {
        const line = document.lineAt(i).text;
        const checkboxMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+\[([ Xx-])\]/);
        if (checkboxMatch) {
            const itemIndent = checkboxMatch[1].length;
            // For list parent, only count direct children (specific indent level)
            // For heading parent, count all checkboxes
            if (parentType === 'heading' || itemIndent === targetIndent ||
                (parentType === 'list' && itemIndent > parentIndent)) {
                // Only count direct children for list parents
                if (parentType === 'list' && itemIndent !== parentIndent + 2) {
                    continue;
                }
                totalCount++;
                if (checkboxMatch[3].toLowerCase() === 'x') {
                    checkedCount++;
                }
            }
        }
    }

    if (totalCount === 0) return;

    // Build new cookie
    const cookieMatch = parentText.match(/\[(\d+)\/(\d+)\]|\[(\d+)%\]/);
    if (!cookieMatch) return;

    let newCookie: string;
    if (cookieMatch[3] !== undefined) {
        // Percentage format [n%]
        const percent = Math.round((checkedCount / totalCount) * 100);
        newCookie = `[${percent}%]`;
    } else {
        // Fraction format [n/m]
        newCookie = `[${checkedCount}/${totalCount}]`;
    }

    // Replace the cookie in the parent line
    const newParentText = parentText.replace(/\[\d+\/\d+\]|\[\d+%\]/, newCookie);

    if (newParentText !== parentText) {
        await editor.edit(editBuilder => {
            const parentRange = document.lineAt(parentLine).range;
            editBuilder.replace(parentRange, newParentText);
        });
    }
}

/**
 * Insert a new checkbox item
 */
export async function insertCheckbox(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const line = document.lineAt(position.line);
    const lineText = line.text;

    // Detect current indentation
    const indentMatch = lineText.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : '';

    const checkbox = `\n${indent}- [ ] `;

    await editor.edit(editBuilder => {
        editBuilder.insert(new vscode.Position(position.line, line.text.length), checkbox);
    });

    const newPos = new vscode.Position(position.line + 1, indent.length + 6);
    editor.selection = new vscode.Selection(newPos, newPos);
}

// =============================================================================
// List Functions
// =============================================================================

/**
 * Check if cursor is on an ordered list item
 */
export function isOnOrderedListItem(document: vscode.TextDocument, line: number): boolean {
    const lineText = document.lineAt(line).text;
    return /^\s*\d+[.)]\s/.test(lineText);
}

/**
 * Check if cursor is on any list item (ordered or unordered)
 */
export function isOnListItem(document: vscode.TextDocument, line: number): boolean {
    const lineText = document.lineAt(line).text;
    return /^\s*(?:[-+*]|\d+[.)])\s/.test(lineText);
}

/**
 * Find the start and end of an ordered list containing the given line
 */
function findOrderedListBounds(document: vscode.TextDocument, line: number): { start: number; end: number } | null {
    const lineText = document.lineAt(line).text;

    // Check if current line is an ordered list item
    if (!/^\s*\d+[.)]\s/.test(lineText)) {
        return null;
    }

    // Get the indentation of the current item
    const currentIndent = lineText.match(/^(\s*)/)?.[1].length ?? 0;

    // Find start of list (search backwards)
    let start = line;
    for (let i = line - 1; i >= 0; i--) {
        const text = document.lineAt(i).text;

        // Empty line might end list section
        if (text.trim() === '') {
            // Check if previous line continues the list
            if (i > 0) {
                const prevText = document.lineAt(i - 1).text;
                const prevIndent = prevText.match(/^(\s*)/)?.[1].length ?? 0;
                if (/^\s*\d+[.)]\s/.test(prevText) && prevIndent === currentIndent) {
                    continue; // Skip blank line within list
                }
            }
            break;
        }

        // Check for ordered list item at same indentation
        const match = text.match(/^(\s*)\d+[.)]\s/);
        if (match && match[1].length === currentIndent) {
            start = i;
            continue;
        }

        // Check for continuation (more indented content)
        const indent = text.match(/^(\s*)/)?.[1].length ?? 0;
        if (indent > currentIndent) {
            continue; // Part of previous item's content
        }

        // Different structure, stop
        break;
    }

    // Find end of list (search forwards)
    let end = line;
    for (let i = line + 1; i < document.lineCount; i++) {
        const text = document.lineAt(i).text;

        // Empty line might end list
        if (text.trim() === '') {
            // Check if next non-blank continues list
            let j = i + 1;
            while (j < document.lineCount && document.lineAt(j).text.trim() === '') {
                j++;
            }
            if (j < document.lineCount) {
                const nextText = document.lineAt(j).text;
                const nextIndent = nextText.match(/^(\s*)/)?.[1].length ?? 0;
                if (/^\s*\d+[.)]\s/.test(nextText) && nextIndent === currentIndent) {
                    i = j - 1; // Will be incremented
                    continue;
                }
            }
            break;
        }

        // Check for ordered list item at same indentation
        const match = text.match(/^(\s*)\d+[.)]\s/);
        if (match && match[1].length === currentIndent) {
            end = i;
            continue;
        }

        // Check for continuation (more indented content)
        const indent = text.match(/^(\s*)/)?.[1].length ?? 0;
        if (indent > currentIndent) {
            end = i; // Part of current item's content
            continue;
        }

        // Different structure, stop
        break;
    }

    return { start, end };
}

/**
 * Renumber an ordered list
 * Fixes the numbers to be sequential starting from 1
 */
export async function renumberList(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;

    // Find list bounds
    const bounds = findOrderedListBounds(document, position.line);
    if (!bounds) {
        vscode.window.showInformationMessage('Not on an ordered list item');
        return;
    }

    // Get indentation level of list items
    const firstItemText = document.lineAt(bounds.start).text;
    const listIndent = firstItemText.match(/^(\s*)/)?.[1].length ?? 0;

    // Detect the separator style (. or ))
    const separatorMatch = firstItemText.match(/^\s*\d+([.)]\s)/);
    const separator = separatorMatch ? separatorMatch[1] : '. ';

    // Collect all edits
    const edits: { range: vscode.Range; newText: string }[] = [];
    let counter = 1;

    for (let i = bounds.start; i <= bounds.end; i++) {
        const lineText = document.lineAt(i).text;
        const match = lineText.match(/^(\s*)(\d+)([.)]\s)(.*)/);

        if (match) {
            const [, indent, , sep, rest] = match;

            // Only renumber items at the same indentation level
            if (indent.length === listIndent) {
                const newLine = `${indent}${counter}${sep}${rest}`;
                if (newLine !== lineText) {
                    edits.push({
                        range: document.lineAt(i).range,
                        newText: newLine
                    });
                }
                counter++;
            }
        }
    }

    if (edits.length === 0) {
        vscode.window.showInformationMessage('List is already correctly numbered');
        return;
    }

    // Apply all edits
    await editor.edit(editBuilder => {
        for (const edit of edits) {
            editBuilder.replace(edit.range, edit.newText);
        }
    });

    vscode.window.showInformationMessage(`Renumbered ${counter - 1} list items`);
}

/**
 * Setup list context tracking
 */
export function setupListContext(context: vscode.ExtensionContext): void {
    trackEditorContext(context, editor => {
        const langId = editor?.document.languageId;

        // Only track for org and markdown files
        if (!editor || (langId !== 'org' && !isMarkdownLike(langId))) {
            setContextKey('scimax.inOrderedList', false);
            setContextKey('scimax.onListItem', false);
            return;
        }

        const position = editor.selection.active;
        const line = editor.document.lineAt(position.line).text;

        // Check if on any list item (unordered: - + * or ordered: 1. 1))
        // But not on a heading (org: * at start, markdown: # at start)
        const isOrgHeading = langId === 'org' && /^\*+\s/.test(line);
        const isMdHeading = isMarkdownLike(langId) && /^#+\s/.test(line);
        const listMatch = /^(\s*)([-+*]|\d+[.)])\s+/.test(line);
        // A `- ` line in a markdown code block or front matter is not a list item
        const inMdCode = isInMarkdownCodeBlock(editor.document, position.line);
        const onListItem = listMatch && !isOrgHeading && !isMdHeading && !inMdCode;
        setContextKey('scimax.onListItem', onListItem);

        // Also track ordered list for org files
        if (langId === 'org') {
            const onOrderedList = isOnOrderedListItem(editor.document, position.line);
            setContextKey('scimax.inOrderedList', onOrderedList);
        } else {
            setContextKey('scimax.inOrderedList', false);
        }
    });
}

/**
 * Cycle list item indentation (indent with Tab)
 * Cycles through: no indent -> 2 spaces -> 4 spaces -> 6 spaces -> no indent
 */
export async function cycleListIndent(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const position = editor.selection.active;
    const line = editor.document.lineAt(position.line);
    const lineText = line.text;

    // Match list item: leading whitespace + bullet/number + space + content
    const match = lineText.match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
    if (!match) return;

    const [, indent, bullet, content] = match;
    const indentSize = 2; // Standard indent step
    const maxIndent = 6;  // Max 3 levels (0, 2, 4, 6)

    // Calculate new indentation (cycle forward)
    const currentSpaces = indent.length;
    const newSpaces = currentSpaces >= maxIndent ? 0 : currentSpaces + indentSize;

    const newLine = ' '.repeat(newSpaces) + bullet + ' ' + content;

    await editor.edit(editBuilder => {
        editBuilder.replace(line.range, newLine);
    });
}

/**
 * Cycle list item outdent (Shift+Tab)
 * Cycles in reverse: 6 spaces -> 4 spaces -> 2 spaces -> no indent -> 6 spaces
 */
export async function cycleListOutdent(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const position = editor.selection.active;
    const line = editor.document.lineAt(position.line);
    const lineText = line.text;

    // Match list item: leading whitespace + bullet/number + space + content
    const match = lineText.match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
    if (!match) return;

    const [, indent, bullet, content] = match;
    const indentSize = 2; // Standard indent step
    const maxIndent = 6;  // Max 3 levels (0, 2, 4, 6)

    // Calculate new indentation (cycle backward)
    const currentSpaces = indent.length;
    const newSpaces = currentSpaces <= 0 ? maxIndent : currentSpaces - indentSize;

    const newLine = ' '.repeat(newSpaces) + bullet + ' ' + content;

    await editor.edit(editBuilder => {
        editBuilder.replace(line.range, newLine);
    });
}

/**
 * Setup dynamic block context tracking
 */
export function setupDynamicBlockContext(context: vscode.ExtensionContext): void {
    trackEditorContext(context, editor => {
        if (!editor || editor.document.languageId !== 'org') {
            setContextKey('scimax.inDynamicBlock', false);
            return;
        }

        const position = editor.selection.active;
        const inBlock = isInDynamicBlock(editor.document, position);
        setContextKey('scimax.inDynamicBlock', inBlock);
    });
}

// =============================================================================
// Link Functions
// =============================================================================

/**
 * Stored link for org-store-link / org-insert-link workflow
 * Stores both full path (for cross-file) and fuzzy link (for same-file)
 */
type StoredLink = {
    filePath: string;      // Full path to source file
    fuzzyLink: string;     // Link without file path (e.g., "*Heading", "#custom-id")
    fullLink: string;      // Full link with file (e.g., "file:name.org::*Heading")
    description: string;   // Description for the link
};

// In-memory cache (for same-window use)
let storedLink: StoredLink | null = null;

// Extension context for cross-window persistence via globalState
let _extensionContext: vscode.ExtensionContext | undefined;

function persistStoredLink(link: StoredLink | null): void {
    storedLink = link;
    _extensionContext?.globalState.update('scimax.storedLink', link);
}

function loadStoredLink(): StoredLink | null {
    if (storedLink) return storedLink;
    const persisted = _extensionContext?.globalState.get<StoredLink>('scimax.storedLink');
    if (persisted) {
        storedLink = persisted;
    }
    return storedLink;
}

/**
 * Store a link based on context at point (like org-store-link)
 * - On a heading: stores [[*heading]] / [[file:path::*heading]]
 * - On #+NAME: line: stores [[block-name]] / [[file:path::block-name]]
 * - Near CUSTOM_ID: stores [[#id]] / [[file:path::#id]]
 * - At line start: stores line number
 * - Mid-line: stores line:column
 */
export async function storeLink(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;
    const lineText = document.lineAt(position.line).text;
    const filePath = document.uri.fsPath;
    const fileName = filePath.split('/').pop() || filePath;

    // Markdown heading: store it as a heading link; insertLink turns it into
    // [Title](#title) or [Title](file.md#title) in markdown
    if (isMarkdownLike(document.languageId) && markdownHeadingLevel(document, position.line) > 0) {
        const title = (markdownHeadingTitle(lineText)?.title ?? '').replace(/^(TODO|DONE)\s+/, '');
        if (title) {
            persistStoredLink({
                filePath,
                fuzzyLink: `*${title}`,
                fullLink: `file:${fileName}::*${title}`,
                description: title
            });
            vscode.window.showInformationMessage(`Stored link: ${formatMarkdownLink('#' + markdownHeadingSlug(title), title)}`);
            return;
        }
    }

    // Check if on a heading - extract title without TODO state, priority, or tags
    const headingMatch = lineText.match(/^(\*+)\s+(.+?)(?:\s+:[\w:]+:\s*)?$/);
    if (headingMatch) {
        let headingTitle = headingMatch[2].trim();
        // Strip TODO keyword (any all-caps word at start)
        headingTitle = headingTitle.replace(/^[A-Z]+\s+/, '');
        // Strip priority like [#A]
        headingTitle = headingTitle.replace(/^\[#[A-Z]\]\s*/, '');
        headingTitle = headingTitle.trim();
        persistStoredLink({
            filePath,
            fuzzyLink: `*${headingTitle}`,
            fullLink: `file:${fileName}::*${headingTitle}`,
            description: headingTitle
        });
        vscode.window.showInformationMessage(`Stored link: [[*${headingTitle}]]`);
        return;
    }

    // Check if on a named source block
    const namedBlockMatch = lineText.match(/^#\+NAME:\s*(.+)$/i);
    if (namedBlockMatch) {
        const blockName = namedBlockMatch[1].trim();
        persistStoredLink({
            filePath,
            fuzzyLink: blockName,
            fullLink: `file:${fileName}::${blockName}`,
            description: blockName
        });
        vscode.window.showInformationMessage(`Stored link: [[${blockName}]]`);
        return;
    }

    // Check if there's a CUSTOM_ID property nearby (search up to find heading with CUSTOM_ID)
    for (let i = position.line; i >= 0; i--) {
        const line = document.lineAt(i).text;
        if (line.match(/^\*+\s/)) {
            // Found parent heading, check for CUSTOM_ID in properties
            for (let j = i + 1; j < Math.min(i + 10, document.lineCount); j++) {
                const propLine = document.lineAt(j).text;
                if (propLine.match(/^\*+\s/) || propLine.trim() === '') break;
                const customIdMatch = propLine.match(/:CUSTOM_ID:\s*(.+)/i);
                if (customIdMatch) {
                    const customId = customIdMatch[1].trim();
                    persistStoredLink({
                        filePath,
                        fuzzyLink: `#${customId}`,
                        fullLink: `file:${fileName}::#${customId}`,
                        description: customId
                    });
                    vscode.window.showInformationMessage(`Stored link: [[#${customId}]]`);
                    return;
                }
                if (propLine.includes(':END:')) break;
            }
            break;
        }
    }

    // Default: store file with line number or character offset
    // Note: Line/char links always need file: prefix - no fuzzy equivalent exists
    const lineNum = position.line + 1;
    const charNum = position.character;

    if (charNum === 0) {
        // At beginning of line - just use line number
        const link = `file:${fileName}::${lineNum}`;
        persistStoredLink({
            filePath,
            fuzzyLink: link,  // No fuzzy equivalent for line numbers
            fullLink: link,
            description: `${fileName}:${lineNum}`
        });
        vscode.window.showInformationMessage(`Stored link: [[${link}]]`);
    } else {
        // Mid-line - use character offset from beginning of file
        const charOffset = document.offsetAt(position);
        const link = `file:${fileName}::c${charOffset}`;
        persistStoredLink({
            filePath,
            fuzzyLink: link,  // No fuzzy equivalent for char offset
            fullLink: link,
            description: `${fileName}:${lineNum}:${charNum}`
        });
        vscode.window.showInformationMessage(`Stored link: [[${link}]]`);
    }
}

/**
 * Get the currently stored link (for use by insertLink)
 */
export function getStoredLink(): StoredLink | null {
    return loadStoredLink();
}

/**
 * Store a web link (from the browser capture URI) for the next insertLink,
 * as org-protocol's store-link does. `url` must already be bracket-safe.
 */
export function storeExternalLink(url: string, description: string): void {
    persistStoredLink({ filePath: '', fuzzyLink: url, fullLink: url, description });
}

/**
 * Clear the stored link
 */
export function clearStoredLink(): void {
    persistStoredLink(null);
}

/**
 * Edit the org bracket link at the cursor: prompt for its target and
 * description, prefilled with the current values (like Emacs C-c C-l on a link).
 * Returns false when the cursor is not on a bracket link.
 */
async function editLinkAtPoint(editor: vscode.TextEditor): Promise<boolean> {
    const position = editor.selection.active;
    const link = findBracketLinkAt(editor.document.lineAt(position.line).text, position.character);
    if (!link) return false;

    const target = await vscode.window.showInputBox({
        prompt: 'Edit link target',
        value: link.target
    });
    if (!target) return true;

    const description = await vscode.window.showInputBox({
        prompt: 'Edit link description (empty for none)',
        value: link.description ?? ''
    });
    if (description === undefined) return true;

    const range = new vscode.Range(position.line, link.start, position.line, link.end);
    const newLink = formatBracketLink(target, description);
    await editor.edit(editBuilder => editBuilder.replace(range, newLink));
    const after = new vscode.Position(position.line, link.start + newLink.length);
    editor.selection = new vscode.Selection(after, after);
    return true;
}

/**
 * Insert an org link
 * On an existing bracket link, edits that link instead
 * If a link was previously stored with storeLink, offers to use it
 * Uses fuzzy link syntax when inserting in the same file
 */
export async function insertLink(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const isMarkdown = isMarkdownLike(editor.document.languageId);
    if (isMarkdown ? await editMarkdownLinkAtPoint(editor) : await editLinkAtPoint(editor)) return;

    let url: string | undefined;
    let description: string | undefined;

    // If we have a stored link, offer to use it
    const currentStoredLink = loadStoredLink();
    if (currentStoredLink) {
        // Determine if we're in the same file
        const currentFilePath = editor.document.uri.fsPath;
        const isSameFile = currentFilePath === currentStoredLink.filePath;

        // Use fuzzy link for same file, full link for different file
        const linkToUse = isSameFile ? currentStoredLink.fuzzyLink : currentStoredLink.fullLink;
        const displayLink = isSameFile ? `[[${currentStoredLink.fuzzyLink}]]` : `[[${currentStoredLink.fullLink}]]`;

        const choice = await vscode.window.showQuickPick(
            [
                { label: 'Use stored link', description: displayLink, value: 'stored' },
                { label: 'Enter new link', description: 'Type a URL or path', value: 'new' }
            ],
            { placeHolder: 'Insert link' }
        );

        if (!choice) return;

        if (choice.value === 'stored') {
            url = linkToUse;
            description = currentStoredLink.description;
            // Clear the stored link after use
            persistStoredLink(null);
        }
    }

    if (!url) {
        url = await vscode.window.showInputBox({
            prompt: 'Enter URL or path',
            placeHolder: 'https://example.com or ./file.org'
        });

        if (!url) return;

        description = await vscode.window.showInputBox({
            prompt: 'Enter description (optional)',
            placeHolder: 'Link description'
        });
    }

    const link = isMarkdown
        ? formatMarkdownLink(orgLinkToMarkdownTarget(url), description)
        : formatBracketLink(url, description);

    await editor.edit(editBuilder => {
        editBuilder.insert(editor.selection.active, link);
    });
}

/**
 * Edit the markdown [text](target) link at the cursor. Returns false when
 * the cursor is not on one.
 */
async function editMarkdownLinkAtPoint(editor: vscode.TextEditor): Promise<boolean> {
    const position = editor.selection.active;
    const link = findMarkdownLinkAt(editor.document.lineAt(position.line).text, position.character);
    if (!link) return false;

    const target = await vscode.window.showInputBox({ prompt: 'Edit link target', value: link.target });
    if (!target) return true;
    const text = await vscode.window.showInputBox({ prompt: 'Edit link text', value: link.text });
    if (text === undefined) return true;

    const range = new vscode.Range(position.line, link.start, position.line, link.end);
    const newLink = (link.image ? '!' : '') + formatMarkdownLink(target, text);
    await editor.edit(editBuilder => editBuilder.replace(range, newLink));
    return true;
}

/**
 * Check if cursor is on a link and return the link info
 */
export function getLinkAtPoint(document: vscode.TextDocument, position: vscode.Position): { url: string; start: number; end: number; markdown?: boolean } | null {
    const line = document.lineAt(position.line).text;

    // Markdown inline links and images: [text](target), ![alt](target)
    if (isMarkdownLike(document.languageId)) {
        const mdLink = findMarkdownLinkAt(line, position.character);
        if (mdLink) {
            return { url: mdLink.target, start: mdLink.start, end: mdLink.end, markdown: true };
        }
    }

    // Link patterns to check
    const patterns = [
        // Org bracket links: [[url]] or [[url][description]]
        /\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g,
        // Citation links: cite:key or cite:key1,key2
        /(?<![\\w])(?:cite|citep|citet|citeauthor|citeyear|Citep|Citet|citealp|citealt):[\w:-]+(?:,[\w:-]+)*/g,
        // Bare URLs
        /https?:\/\/[^\s\]>)]+/g,
    ];

    // Bare lab item links: item:S-7K3QX9 (trailing punctuation dropped)
    const item = itemLinkAt(line, position.character);
    if (item && !item.bracket) {
        return { url: `item:${item.id}`, start: item.start, end: item.end };
    }

    // Bare reference links: ref:label, eqref:label (trailing punctuation dropped)
    for (const ref of findBareRefs(line)) {
        if (position.character >= ref.start && position.character <= ref.end) {
            return { url: `${ref.type}:${ref.label}`, start: ref.start, end: ref.end };
        }
    }

    for (const pattern of patterns) {
        pattern.lastIndex = 0; // Reset regex state
        let match;
        while ((match = pattern.exec(line)) !== null) {
            const start = match.index;
            const end = start + match[0].length;

            if (position.character >= start && position.character <= end) {
                // Extract the actual URL
                const url = match[1] || match[0]; // match[1] for bracket links, match[0] for others
                return { url, start, end };
            }
        }
    }

    return null;
}

/**
 * Check if cursor is on a link (for context)
 */
export function isOnLink(document: vscode.TextDocument, position: vscode.Position): boolean {
    return getLinkAtPoint(document, position) !== null;
}

/**
 * Delete file link at point and optionally delete the actual file
 */
export async function deleteFileLinkAtPoint(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;

    const linkInfo = getLinkAtPoint(document, position);
    if (!linkInfo) {
        vscode.window.showInformationMessage('No link at cursor');
        return;
    }

    const url = linkInfo.url;

    // Check if it's a file link
    let filePath: string | undefined;
    if (url.startsWith('file:')) {
        filePath = url.replace(/^file:/, '').split('::')[0]; // Remove search component
    } else if (!url.startsWith('http') && !url.startsWith('*') && !url.startsWith('#') &&
               !url.startsWith('id:') && !url.includes(':')) {
        // Looks like a relative file path
        filePath = url;
    }

    if (!filePath) {
        vscode.window.showInformationMessage('Not a file link');
        return;
    }

    // Resolve to absolute path
    const currentDir = path.dirname(document.uri.fsPath);
    const absolutePath = path.isAbsolute(filePath) ? filePath : path.resolve(currentDir, filePath);

    // Check if file exists
    const fs = await import('fs');
    const fileExists = fs.existsSync(absolutePath);

    // Ask user what to do
    const options: string[] = ['Delete link only'];
    if (fileExists) {
        options.unshift('Delete link and file');
    }

    const choice = await vscode.window.showQuickPick(options, {
        placeHolder: fileExists
            ? `Delete [[file:${filePath}]] - file exists at ${absolutePath}`
            : `Delete [[file:${filePath}]] - file does not exist`,
    });

    if (!choice) return;

    // Delete the link text
    const line = position.line;
    const linkRange = new vscode.Range(line, linkInfo.start, line, linkInfo.end);

    await editor.edit(editBuilder => {
        editBuilder.delete(linkRange);
    });

    // Delete the file if requested
    if (choice === 'Delete link and file' && fileExists) {
        try {
            fs.unlinkSync(absolutePath);
            vscode.window.showInformationMessage(`Deleted: ${absolutePath}`);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Failed to delete file: ${msg}`);
        }
    }
}

/**
 * Open link at point
 */
/**
 * Make the editor group beside the current one active (creating it to the
 * right when there is only one), so the next file opens there.
 */
async function focusOtherEditorGroup(): Promise<void> {
    if (vscode.window.tabGroups.all.length < 2) {
        await vscode.commands.executeCommand('workbench.action.newGroupRight');
    } else {
        await vscode.commands.executeCommand('workbench.action.focusNextGroup');
    }
}

/** C-u C-c C-o: open the link at point in the other editor group */
export async function openLinkAtPointOtherWindow(): Promise<void> {
    return openLinkAtPoint({ otherWindow: true });
}

export async function openLinkAtPoint(options: { otherWindow?: boolean } = {}): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;

    const linkInfo = getLinkAtPoint(document, position);
    // Web, mail and slideshow links open outside the editor: no group to make
    if (linkInfo && options.otherWindow === true && !/^(https?|mailto|doi|marp):/i.test(linkInfo.url)) {
        await focusOtherEditorGroup();
    }
    if (!linkInfo) {
        // A #hashtag opens the list of its occurrences in every file.
        const hashtag = hashtagAtCursor();
        if (hashtag) {
            await vscode.commands.executeCommand('scimax.hashtag.show', hashtag.tag);
            return;
        }
        vscode.window.showInformationMessage('No link at cursor');
        return;
    }

    const url = linkInfo.url;

    if (linkInfo.markdown) {
        await openMarkdownLink(url, document);
        return;
    }

    // Handle different link types
    if (/^mailto:/i.test(url)) {
        await openMailto(url);
    } else if (url.startsWith('http://') || url.startsWith('https://')) {
        vscode.env.openExternal(vscode.Uri.parse(url));
    } else if (url.startsWith('nb:')) {
        // Notebook link - delegate to notebook module command
        await vscode.commands.executeCommand('scimax.notebook.openLink', url.slice(3));
    } else if (url.startsWith('marp:')) {
        // Marp slideshow link: [[marp:deck.md]] or [[marp:deck.md::3]]
        await vscode.commands.executeCommand(
            'scimax.marp.present',
            marpLinkArgs(url.slice(5), document.uri.fsPath, os.homedir())
        );
    } else if (url.startsWith('file:')) {
        await openFileLink(url, document);
    } else if (/^(cite[pt]?|citeauthor|citeyear|Citep|Citet|citealp|citealt|citenum):/.test(url)) {
        // Citation link - jump to the entry in the bib file. Covers both the
        // plain form (cite:&key) and the org link form ([[cite:&key]]).
        const citePath = url.slice(url.indexOf(':') + 1);
        const keys = extractCiteKeysFromPath(citePath);
        if (keys.length > 0) {
            await vscode.commands.executeCommand('scimax.ref.gotoCitation', { key: keys[0], keys });
        }
    } else if (url.startsWith('*')) {
        // Internal heading link: [[*Heading]]
        await searchAndJumpToHeading(document, url.slice(1));
    } else if (url.startsWith('#')) {
        // Internal custom ID link: [[#custom-id]]
        await searchAndJumpToCustomId(document, url.slice(1));
    } else if (url.startsWith('item:')) {
        // Lab item link: [[item:S-7K3QX9]] - its :ITEM_ID: record heading
        await vscode.commands.executeCommand('scimax.item.goto', url.slice(5));
    } else if (url.startsWith('id:')) {
        // ID link: [[id:uuid]] - search for :ID: property
        await searchAndJumpToId(url.slice(3));
    } else if (REF_LINK_PATH_RE.test(url)) {
        // Reference link: ref:name, eqref:name - #+name:, label:, \label{}, ...
        await vscode.commands.executeCommand('scimax.ref.gotoLabel', {
            file: document.uri.fsPath,
            label: url.replace(REF_LINK_PATH_RE, '$2')
        });
    } else if (url.includes('::')) {
        // File link with search component but without file: prefix
        // e.g., [[05-links.org::#custom-id]] or [[file.org::*Heading]]
        await openFileLink(url, document);
    } else {
        // Treat as relative file path or internal link (fuzzy match)
        const targetUri = resolveLinkPath(url, document);

        // An existing directory opens in dired, with or without an extension
        try {
            const stat = await vscode.workspace.fs.stat(targetUri);
            if (stat.type & vscode.FileType.Directory) {
                await vscode.commands.executeCommand('scimax.dired.open', targetUri.fsPath);
                return;
            }
        } catch {
            // Not there: fall through to create it or search for a target
        }

        // Check if it looks like a file path (has extension)
        const hasExtension = /\.[a-zA-Z0-9]+$/.test(url);

        if (hasExtension && isViewable(targetUri.fsPath)) {
            await openViewableLink(targetUri);
        } else if (hasExtension) {
            // It's a file link - create if it doesn't exist
            try {
                await vscode.workspace.fs.stat(targetUri);
            } catch {
                // File doesn't exist - create parent directories and the file
                const parentDir = vscode.Uri.joinPath(targetUri, '..');
                try {
                    await vscode.workspace.fs.stat(parentDir);
                } catch {
                    // Parent directory doesn't exist - create it recursively
                    await vscode.workspace.fs.createDirectory(parentDir);
                }
                await vscode.workspace.fs.writeFile(targetUri, new Uint8Array());
            }
            await vscode.commands.executeCommand('vscode.open', targetUri);
        } else {
            // No extension - try fuzzy search for heading or named element
            await searchAndJumpToTarget(document, url);
        }
    }
}

/**
 * Follow a markdown link destination: a URL, `#anchor` in this file, or a
 * relative/absolute path with an optional `#anchor`.
 */
async function openMarkdownLink(target: string, document: vscode.TextDocument): Promise<void> {
    if (/^mailto:/i.test(target)) {
        await openMailto(target);
        return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^file:/i.test(target)) {
        // http(s) and other URL schemes
        await vscode.env.openExternal(vscode.Uri.parse(target));
        return;
    }
    if (target.startsWith('#')) {
        await jumpToMarkdownAnchor(document, decodeURIComponent(target.slice(1)));
        return;
    }

    const hashIndex = target.indexOf('#');
    const rawPath = (hashIndex >= 0 ? target.slice(0, hashIndex) : target).replace(/^file:/i, '');
    const anchor = hashIndex >= 0 ? decodeURIComponent(target.slice(hashIndex + 1)) : '';
    const targetUri = resolveLinkPath(decodeURIComponent(rawPath), document);

    try {
        const stat = await vscode.workspace.fs.stat(targetUri);
        if (stat.type & vscode.FileType.Directory) {
            await vscode.commands.executeCommand('scimax.dired.open', targetUri.fsPath);
            return;
        }
    } catch {
        vscode.window.showWarningMessage(`File not found: ${targetUri.fsPath}`);
        return;
    }

    if (!anchor) {
        if (isViewable(targetUri.fsPath)) await openViewable(targetUri);
        else await vscode.commands.executeCommand('vscode.open', targetUri);
        return;
    }
    const doc = await vscode.workspace.openTextDocument(targetUri);
    await vscode.window.showTextDocument(doc);
    if (doc.languageId === 'org') {
        await searchAndJumpToCustomId(doc, anchor);
    } else {
        await jumpToMarkdownAnchor(doc, anchor);
    }
}

/**
 * Jump to the markdown heading whose anchor is `anchor`: an explicit
 * `{#id}` attribute, or the GitHub-style slug of its title (duplicates get
 * -1, -2, ... suffixes).
 */
async function jumpToMarkdownAnchor(document: vscode.TextDocument, anchor: string): Promise<void> {
    const wanted = anchor.toLowerCase();
    const seen = new Map<string, number>();
    for (let i = 0; i < document.lineCount; i++) {
        if (markdownHeadingLevel(document, i) === 0) continue;
        const heading = markdownHeadingTitle(document.lineAt(i).text);
        if (!heading) continue;
        let slug = markdownHeadingSlug(heading.title);
        const count = seen.get(slug) ?? 0;
        seen.set(slug, count + 1);
        if (count > 0) slug = `${slug}-${count}`;
        if (heading.id?.toLowerCase() === wanted || slug === wanted) {
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document === document) {
                const pos = new vscode.Position(i, 0);
                editor.selection = new vscode.Selection(pos, pos);
                await vscode.commands.executeCommand('editor.unfold', { selectionLines: [i] });
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            }
            return;
        }
    }
    vscode.window.showWarningMessage(`Heading not found: #${anchor}`);
}

/**
 * Resolve a link's path: ~ is the home directory, and a relative path is
 * relative to the linking document's directory.
 */
function resolveLinkPath(linkPath: string, document: vscode.TextDocument): vscode.Uri {
    const expanded = expandTilde(linkPath);
    if (path.isAbsolute(expanded)) {
        return vscode.Uri.file(expanded);
    }
    return vscode.Uri.joinPath(document.uri, '..', expanded);
}

/**
 * Open a file: link, handling :: search syntax
 * Supports: file:name.org::123 (line), file:name.org::c456 (char offset),
 *           file:name.org::*Heading, file:name.org::#custom-id
 */
/**
 * Open a link to an image or drawing as a picture. A missing drawing is
 * created empty, so writing a link and following it starts a new drawing; a
 * missing image is reported, not created.
 */
async function openViewableLink(targetUri: vscode.Uri): Promise<void> {
    try {
        await vscode.workspace.fs.stat(targetUri);
    } catch {
        if (!/\.excalidraw(\.json|\.svg)?$/i.test(targetUri.fsPath)) {
            vscode.window.showWarningMessage(`File not found: ${targetUri.fsPath}`);
            return;
        }
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(targetUri, '..'));
        await vscode.workspace.fs.writeFile(targetUri, new Uint8Array());
    }
    await openViewable(targetUri);
}

async function openFileLink(url: string, currentDocument: vscode.TextDocument): Promise<void> {
    const fileUrl = url.replace(/^file:/, '');

    // Parse the :: search part if present
    const parts = fileUrl.split('::');
    const filePath = parts[0];
    const searchPart = parts[1];

    // Resolve the file path; an empty one means the current file
    const targetUri = filePath ? resolveLinkPath(filePath, currentDocument) : currentDocument.uri;

    // An image or drawing with no ::search opens as a picture, not as text
    if (!searchPart && filePath && isViewable(targetUri.fsPath)) {
        await openViewableLink(targetUri);
        return;
    }

    // Office documents and the like open in the system's default app
    if (filePath && opensExternally(targetUri.fsPath)) {
        await openExternally(targetUri);
        return;
    }

    // Create the file if it doesn't exist; a directory opens in dired
    try {
        const stat = await vscode.workspace.fs.stat(targetUri);
        if (stat.type & vscode.FileType.Directory) {
            await vscode.commands.executeCommand('scimax.dired.open', targetUri.fsPath);
            return;
        }
    } catch {
        // File doesn't exist - create parent directories and the file
        try {
            const parentDir = vscode.Uri.joinPath(targetUri, '..');
            try {
                await vscode.workspace.fs.stat(parentDir);
            } catch {
                // Parent directory doesn't exist - create it recursively
                await vscode.workspace.fs.createDirectory(parentDir);
            }
            await vscode.workspace.fs.writeFile(targetUri, new Uint8Array());
        } catch (createError: any) {
            vscode.window.showErrorMessage(`Failed to create file: ${createError.message}`);
            return;
        }
    }

    // Excalidraw drawings open in their default editor (the canvas), as a
    // Cmd-click on the same link does; showTextDocument would force raw text.
    if (!searchPart && /\.excalidraw(\.json|\.svg)?$/i.test(targetUri.fsPath)) {
        await vscode.commands.executeCommand('vscode.open', targetUri);
        return;
    }

    // Open the file
    let doc: vscode.TextDocument;
    let editor: vscode.TextEditor;
    try {
        doc = await vscode.workspace.openTextDocument(targetUri);
        editor = await vscode.window.showTextDocument(doc);
    } catch (openError: any) {
        vscode.window.showErrorMessage(`Failed to open file: ${targetUri.fsPath} - ${openError.message}`);
        return;
    }

    // Navigate to the target if specified
    if (searchPart) {
        if (/^c\d+$/.test(searchPart)) {
            // Character offset: ::c1234
            const charOffset = parseInt(searchPart.slice(1), 10);
            const pos = doc.positionAt(charOffset);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        } else if (searchPart.startsWith('*')) {
            // Heading search: ::*Heading Title
            await searchAndJumpToHeading(doc, searchPart.slice(1));
        } else if (searchPart.startsWith('#')) {
            // Custom ID: ::#custom-id
            await searchAndJumpToCustomId(doc, searchPart.slice(1));
        } else if (/^\d+$/.test(searchPart)) {
            // Line number: ::123
            const lineNum = parseInt(searchPart, 10) - 1; // 1-indexed to 0-indexed
            if (lineNum >= 0 && lineNum < doc.lineCount) {
                const pos = new vscode.Position(lineNum, 0);
                editor.selection = new vscode.Selection(pos, pos);
                // Unfold at target line so content is visible
                await vscode.commands.executeCommand('editor.unfold', { selectionLines: [lineNum] });
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            }
        } else {
            // Fuzzy search for target (named element, etc.)
            await searchAndJumpToTarget(doc, searchPart);
        }
    }
}

/**
 * Search for a heading and jump to it
 * Ignores TODO keywords, priorities, and tags when matching
 */
async function searchAndJumpToHeading(document: vscode.TextDocument, headingTitle: string): Promise<void> {
    const searchText = headingTitle.toLowerCase();

    const isMarkdown = isMarkdownLike(document.languageId);
    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const rawTitle = isMarkdown
            ? (markdownHeadingLevel(document, i) > 0 ? markdownHeadingTitle(line)?.title : undefined)
            : line.match(/^(\*+)\s+(.+?)(?:\s+:[\w:]+:\s*)?$/)?.[2];
        if (rawTitle) {
            let title = rawTitle.trim();
            // Strip TODO keyword (any all-caps word at start)
            title = title.replace(/^[A-Z]+\s+/, '');
            // Strip priority like [#A]
            title = title.replace(/^\[#[A-Z]\]\s*/, '');
            title = title.trim().toLowerCase();

            if (title === searchText || title.includes(searchText)) {
                const editor = vscode.window.activeTextEditor;
                if (editor && editor.document === document) {
                    const pos = new vscode.Position(i, 0);
                    editor.selection = new vscode.Selection(pos, pos);
                    // Unfold at target line so content is visible
                    await vscode.commands.executeCommand('editor.unfold', { selectionLines: [i] });
                    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
                    return;
                }
            }
        }
    }
    vscode.window.showWarningMessage(`Heading not found: ${headingTitle}`);
}

/**
 * Search for a custom ID and jump to it
 */
async function searchAndJumpToCustomId(document: vscode.TextDocument, customId: string): Promise<void> {
    const searchId = customId.toLowerCase();

    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;
        const match = line.match(/:CUSTOM_ID:\s*(.+)/i);
        if (match && match[1].trim().toLowerCase() === searchId) {
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document === document) {
                const pos = new vscode.Position(i, 0);
                editor.selection = new vscode.Selection(pos, pos);
                // Unfold at target line so content is visible
                await vscode.commands.executeCommand('editor.unfold', { selectionLines: [i] });
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
                return;
            }
        }
    }
    vscode.window.showWarningMessage(`Custom ID not found: #${customId}`);
}

/**
 * Search for an ID property and jump to it
 * Searches current document first, then all org files in workspace
 */
async function searchAndJumpToId(id: string): Promise<void> {
    const searchId = id.toLowerCase();

    // Helper function to find ID in a document and navigate to it
    async function findInDocument(doc: vscode.TextDocument): Promise<boolean> {
        for (let i = 0; i < doc.lineCount; i++) {
            const line = doc.lineAt(i).text;
            const match = line.match(/:ID:\s*(.+)/i);
            if (match && match[1].trim().toLowerCase() === searchId) {
                const editor = await vscode.window.showTextDocument(doc);
                // Navigate to the heading above this property
                let headingLine = i;
                for (let j = i - 1; j >= 0; j--) {
                    if (doc.lineAt(j).text.match(/^\*+\s/)) {
                        headingLine = j;
                        break;
                    }
                }
                const pos = new vscode.Position(headingLine, 0);
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
                return true;
            }
        }
        return false;
    }

    // First, search in the active document
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const found = await findInDocument(activeEditor.document);
        if (found) {
            return;
        }
    }

    // Search across all org files in the workspace
    const orgFiles = await vscode.workspace.findFiles('**/*.org', '**/node_modules/**');

    for (const fileUri of orgFiles) {
        // Skip the active file (already searched)
        if (activeEditor && fileUri.fsPath === activeEditor.document.uri.fsPath) {
            continue;
        }

        try {
            const doc = await vscode.workspace.openTextDocument(fileUri);
            const found = await findInDocument(doc);
            if (found) {
                return;
            }
        } catch {
            // Skip files that can't be opened
            continue;
        }
    }

    vscode.window.showWarningMessage(`ID not found: ${id}`);
}

/**
 * Search for a target (#+NAME:, <<target>>, etc.) and jump to it
 */
async function searchAndJumpToTarget(document: vscode.TextDocument, target: string): Promise<void> {
    const searchTarget = target.toLowerCase();

    for (let i = 0; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;

        // Check for #+NAME:
        const nameMatch = line.match(/^#\+NAME:\s*(.+)$/i);
        if (nameMatch && nameMatch[1].trim().toLowerCase() === searchTarget) {
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document === document) {
                const pos = new vscode.Position(i, 0);
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
                return;
            }
        }

        // Check for <<target>>
        const targetMatch = line.match(/<<([^>]+)>>/);
        if (targetMatch && targetMatch[1].trim().toLowerCase() === searchTarget) {
            const editor = vscode.window.activeTextEditor;
            if (editor && editor.document === document) {
                const pos = new vscode.Position(i, line.indexOf('<<'));
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
                return;
            }
        }
    }

    // Fallback: plain text search
    const text = document.getText();
    const index = text.toLowerCase().indexOf(searchTarget);
    if (index !== -1) {
        const editor = vscode.window.activeTextEditor;
        if (editor && editor.document === document) {
            const pos = document.positionAt(index);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
            return;
        }
    }

    vscode.window.showWarningMessage(`Target not found: ${target}`);
}

// =============================================================================
// ID Property Functions
// =============================================================================

/**
 * Generate a UUID v4
 */
function generateUUID(): string {
    // Use crypto.randomUUID if available (Node 19+), otherwise fallback
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    // Fallback implementation
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

/**
 * Add an ID property (UUID) to the current heading
 * If already on a heading with a properties drawer, adds :ID: property
 * If no properties drawer exists, creates one
 */
export async function addIdToHeading(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;

    const document = editor.document;
    const position = editor.selection.active;

    // Find the heading for the current position
    let headingLine = -1;
    for (let i = position.line; i >= 0; i--) {
        const line = document.lineAt(i).text;
        if (/^\*+\s/.test(line)) {
            headingLine = i;
            break;
        }
    }

    if (headingLine === -1) {
        vscode.window.showWarningMessage('Not under a heading');
        return;
    }

    const uuid = generateUUID();

    // Check if there's already a properties drawer
    let propertiesStart = -1;
    let propertiesEnd = -1;
    let existingIdLine = -1;

    for (let i = headingLine + 1; i < document.lineCount; i++) {
        const line = document.lineAt(i).text;

        // Stop if we hit another heading
        if (/^\*+\s/.test(line)) break;

        // Check for :PROPERTIES:
        if (/^\s*:PROPERTIES:\s*$/i.test(line)) {
            propertiesStart = i;
            continue;
        }

        // Check for :END:
        if (propertiesStart !== -1 && /^\s*:END:\s*$/i.test(line)) {
            propertiesEnd = i;
            break;
        }

        // Check for existing :ID:
        if (propertiesStart !== -1 && /^\s*:ID:\s*/i.test(line)) {
            existingIdLine = i;
        }

        // Stop if we hit content (non-empty line that's not a property)
        if (propertiesStart === -1 && line.trim() !== '' && !line.match(/^\s*:/)) {
            break;
        }
    }

    await editor.edit(editBuilder => {
        if (existingIdLine !== -1) {
            // Replace existing ID
            const existingLine = document.lineAt(existingIdLine);
            editBuilder.replace(
                new vscode.Range(existingIdLine, 0, existingIdLine, existingLine.text.length),
                `:ID: ${uuid}`
            );
            vscode.window.showInformationMessage(`Updated ID: ${uuid}`);
        } else if (propertiesStart !== -1 && propertiesEnd !== -1) {
            // Add ID to existing properties drawer (before :END:)
            editBuilder.insert(
                new vscode.Position(propertiesEnd, 0),
                `:ID: ${uuid}\n`
            );
            vscode.window.showInformationMessage(`Added ID: ${uuid}`);
        } else {
            // Create new properties drawer after heading
            const headingText = document.lineAt(headingLine).text;
            const indent = headingText.match(/^(\*+)/)?.[1].length === 1 ? '' : '';
            editBuilder.insert(
                new vscode.Position(headingLine + 1, 0),
                `:PROPERTIES:\n:ID: ${uuid}\n:END:\n`
            );
            vscode.window.showInformationMessage(`Added ID: ${uuid}`);
        }
    });
}

/**
 * Setup link context tracking
 */
export function setupLinkContext(context: vscode.ExtensionContext): void {
    trackEditorContext(context, editor => {
        // Only check for org/markdown files
        if (!editor || !['org', 'markdown', 'quarto'].includes(editor.document.languageId)) {
            setContextKey('scimax.onLink', false);
            return;
        }

        const position = editor.selection.active;
        const onLink = isOnLink(editor.document, position);
        setContextKey('scimax.onLink', onLink);
    });
}

/**
 * Check if the current line is a heading
 */
function isOnHeading(document: vscode.TextDocument, position: vscode.Position): boolean {
    const line = document.lineAt(position.line).text;

    if (document.languageId === 'org') {
        // Org heading: starts with one or more asterisks followed by space
        return /^\*+\s/.test(line);
    } else if (isMarkdownLike(document.languageId)) {
        // Markdown heading: 1-6 hashes followed by space, outside code, front matter and comments
        return isHeadingLine(document, position.line);
    } else if (document.languageId === 'latex') {
        // LaTeX section commands (including starred variants)
        return /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/.test(line);
    }

    return false;
}

/**
 * Update heading-related contexts for the given editor
 */
function updateHeadingContexts(editor: vscode.TextEditor | undefined): void {
    if (!editor) {
        setContextKey('scimax.onHeading', false);
        setContextKey('scimax.onResults', false);
        setContextKey('scimax.onDrawer', false);
        setContextKey('scimax.onStatisticsCookie', false);
        setContextKey('scimax.onLatexBegin', false);
        setContextKey('scimax.onBlockBegin', false);
        return;
    }

    const document = editor.document;

    // Only check for supported file types
    if (!['org', 'markdown', 'quarto', 'latex'].includes(document.languageId)) {
        setContextKey('scimax.onHeading', false);
        setContextKey('scimax.onResults', false);
        setContextKey('scimax.onDrawer', false);
        setContextKey('scimax.onStatisticsCookie', false);
        setContextKey('scimax.onLatexBegin', false);
        setContextKey('scimax.onBlockBegin', false);
        return;
    }

    const position = editor.selection.active;
    const line = document.lineAt(position.line).text;

    const onHeading = isOnHeading(document, position);
    setContextKey('scimax.onHeading', onHeading);

    // Check if on results line (#+RESULTS: or :RESULTS: drawer)
    const onResults = /^\s*#\+RESULTS(\[.*\])?:/i.test(line) || /^\s*:RESULTS:\s*$/i.test(line);
    setContextKey('scimax.onResults', onResults);

    // Check if on drawer line (:NAME: but not :END:)
    const onDrawer = /^\s*:([A-Za-z][A-Za-z0-9_-]*):\s*$/.test(line) && !/^\s*:END:\s*$/i.test(line);
    setContextKey('scimax.onDrawer', onDrawer);

    // Check if on heading with statistics cookie [n/m] or [n%]
    const onStatisticsCookie = /^(\*+)\s+/.test(line) && /\[(\d+)\/(\d+)\]|\[(\d+)%\]/.test(line);
    setContextKey('scimax.onStatisticsCookie', onStatisticsCookie);

    // Check if on LaTeX \begin{...} line
    const onLatexBegin = document.languageId === 'latex' && /^\s*\\begin\{/.test(line);
    setContextKey('scimax.onLatexBegin', onLatexBegin);

    // Check if on a block begin line (#+BEGIN_SRC, #+BEGIN_EXAMPLE, etc.) so Tab
    // can fold the block. Matches the line check in toggleFoldAtCursor.
    const onBlockBegin = (document.languageId === 'org' || isMarkdownLike(document.languageId))
        && /^\s*#\+BEGIN_/i.test(line);
    setContextKey('scimax.onBlockBegin', onBlockBegin);
}

/**
 * Setup heading context tracking for Tab folding
 */
export function setupHeadingContext(context: vscode.ExtensionContext): void {
    trackEditorContext(context, updateHeadingContexts);
}

// =============================================================================
// Query Replace
// =============================================================================

/**
 * Decoration type for highlighting the current match during query-replace
 */
const queryReplaceDecorationType = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
    border: '2px solid',
    borderColor: new vscode.ThemeColor('editor.findMatchBorder')
});

/**
 * Interactive query-replace: prompts for search and replacement terms,
 * then steps through each match allowing the user to replace, skip, or replace all.
 */
async function queryReplace(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    // Get search term
    const searchTerm = await vscode.window.showInputBox({
        prompt: 'Query replace',
        placeHolder: 'Search for...'
    });

    if (!searchTerm) {
        return; // User cancelled
    }

    // Get replacement term
    const replacementTerm = await vscode.window.showInputBox({
        prompt: `Query replace "${searchTerm}" with`,
        placeHolder: 'Replace with...'
    });

    if (replacementTerm === undefined) {
        return; // User cancelled (empty string is valid)
    }

    const document = editor.document;
    const text = document.getText();

    // Find all matches
    const matches: vscode.Range[] = [];
    let searchIndex = 0;

    // eslint-disable-next-line no-constant-condition
    while (true) {
        const foundIndex = text.indexOf(searchTerm, searchIndex);
        if (foundIndex === -1) break;

        const startPos = document.positionAt(foundIndex);
        const endPos = document.positionAt(foundIndex + searchTerm.length);
        matches.push(new vscode.Range(startPos, endPos));
        searchIndex = foundIndex + 1;
    }

    if (matches.length === 0) {
        vscode.window.showInformationMessage(`No matches found for "${searchTerm}"`);
        return;
    }

    let replacedCount = 0;
    let currentIndex = 0;

    // Process matches one at a time
    while (currentIndex < matches.length) {
        // Recalculate the current match position (text may have changed from previous replacements)
        const currentText = editor.document.getText();
        let searchPos = 0;
        let matchRange: vscode.Range | undefined;

        // Skip to the nth remaining match
        const skipCount = currentIndex - replacedCount;
        for (let i = 0; i <= skipCount; i++) {
            const foundIndex = currentText.indexOf(searchTerm, searchPos);
            if (foundIndex === -1) {
                matchRange = undefined;
                break;
            }
            const startPos = editor.document.positionAt(foundIndex);
            const endPos = editor.document.positionAt(foundIndex + searchTerm.length);
            matchRange = new vscode.Range(startPos, endPos);
            searchPos = foundIndex + 1;
        }

        if (!matchRange) {
            break; // No more matches
        }

        // Highlight current match
        editor.setDecorations(queryReplaceDecorationType, [matchRange]);

        // Move cursor to the match and reveal it
        editor.selection = new vscode.Selection(matchRange.start, matchRange.end);
        editor.revealRange(matchRange, vscode.TextEditorRevealType.InCenter);

        // Show options
        const remainingMatches = matches.length - currentIndex;
        const choice = await vscode.window.showQuickPick(
            [
                { label: 'y', description: 'Replace this match' },
                { label: 'n', description: 'Skip this match' },
                { label: '!', description: `Replace all remaining (${remainingMatches})` },
                { label: 'q', description: 'Quit' }
            ],
            {
                placeHolder: `Replace "${searchTerm}" with "${replacementTerm}"? (${currentIndex + 1}/${matches.length})`,
                ignoreFocusOut: true
            }
        );

        if (!choice || choice.label === 'q') {
            // Quit
            editor.setDecorations(queryReplaceDecorationType, []);
            vscode.window.showInformationMessage(
                `Query replace finished: ${replacedCount} replacement${replacedCount !== 1 ? 's' : ''} made`
            );
            return;
        }

        if (choice.label === 'y') {
            // Replace this match
            await editor.edit(editBuilder => {
                editBuilder.replace(matchRange!, replacementTerm);
            });
            replacedCount++;
            currentIndex++;
        } else if (choice.label === 'n') {
            // Skip this match
            currentIndex++;
        } else if (choice.label === '!') {
            // Replace all remaining
            editor.setDecorations(queryReplaceDecorationType, []);

            // Find and replace all remaining matches
            let currentText = editor.document.getText();
            let offset = 0;

            for (let i = currentIndex; i < matches.length; i++) {
                const foundIndex = currentText.indexOf(searchTerm, offset);
                if (foundIndex === -1) break;

                const startPos = editor.document.positionAt(foundIndex);
                const endPos = editor.document.positionAt(foundIndex + searchTerm.length);
                const range = new vscode.Range(startPos, endPos);

                await editor.edit(editBuilder => {
                    editBuilder.replace(range, replacementTerm);
                });

                replacedCount++;
                currentText = editor.document.getText();
                offset = foundIndex + replacementTerm.length;
            }

            vscode.window.showInformationMessage(
                `Query replace finished: ${replacedCount} replacement${replacedCount !== 1 ? 's' : ''} made`
            );
            return;
        }
    }

    // Clear decorations
    editor.setDecorations(queryReplaceDecorationType, []);

    vscode.window.showInformationMessage(
        `Query replace finished: ${replacedCount} replacement${replacedCount !== 1 ? 's' : ''} made`
    );
}

// =============================================================================
// TODO List Functions
// =============================================================================

/**
 * Show TODO items in the current file
 * Displays a QuickPick with all TODO items, allowing navigation to each
 */
async function showTodosInFile(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const document = editor.document;
    if (document.languageId !== 'org' && !document.fileName.endsWith('.org')) {
        vscode.window.showWarningMessage('Not an org-mode file');
        return;
    }

    const parser = new OrgParser();
    const orgDoc = parser.parse(document.getText());
    const todos = parser.findTodos(orgDoc);

    if (todos.length === 0) {
        vscode.window.showInformationMessage('No TODO items found in this file');
        return;
    }

    // Create QuickPick items
    const items = todos.map(todo => {
        const stateLabel = todo.todoState || '';
        const priorityLabel = todo.priority ? `[#${todo.priority}]` : '';
        const tagsLabel = todo.tags.length > 0 ? `:${todo.tags.join(':')}:` : '';
        const stars = '*'.repeat(todo.level);

        return {
            label: `${stateLabel} ${todo.title}`.trim(),
            description: `${stars} ${priorityLabel} ${tagsLabel}`.trim(),
            detail: `Line ${todo.lineNumber}`,
            lineNumber: todo.lineNumber
        };
    });

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: `${todos.length} TODO item${todos.length !== 1 ? 's' : ''} in ${path.basename(document.fileName)}`,
        matchOnDescription: true,
        matchOnDetail: true
    });

    if (selected) {
        // Navigate to the selected TODO
        const line = selected.lineNumber - 1; // Convert to 0-indexed
        const position = new vscode.Position(line, 0);
        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(
            new vscode.Range(position, position),
            vscode.TextEditorRevealType.InCenter
        );
    }
}

// =============================================================================
// Fill/Unfill Paragraph
// =============================================================================

/**
 * Check if a line is a paragraph boundary (blank, heading, keyword, drawer, list item, etc.)
 */
function isParagraphBoundary(document: vscode.TextDocument, lineNumber: number): boolean {
    if (lineNumber < 0 || lineNumber >= document.lineCount) {
        return true;
    }
    const text = document.lineAt(lineNumber).text;
    // Blank line
    if (text.trim() === '') {
        return true;
    }
    // Heading (org or markdown)
    if (isHeadingLine(document, lineNumber)) {
        return true;
    }
    // Org keywords and blocks (#+)
    if (/^#\+/.test(text)) {
        return true;
    }
    // Drawer delimiters
    if (/^\s*:(PROPERTIES|END|LOGBOOK|CLOCK):/.test(text)) {
        return true;
    }
    // List items (unordered: - or +, ordered: 1. or 1))
    if (/^\s*[-+]\s/.test(text) || /^\s*\d+[.)]\s/.test(text)) {
        return true;
    }
    // Horizontal rule
    if (/^-----/.test(text)) {
        return true;
    }
    return false;
}

/**
 * Find the paragraph range (start and end lines) around the cursor.
 * Returns null if the cursor is on a boundary line.
 */
function findParagraphRange(document: vscode.TextDocument, cursorLine: number): { start: number; end: number } | null {
    if (isParagraphBoundary(document, cursorLine)) {
        return null;
    }

    let start = cursorLine;
    while (start > 0 && !isParagraphBoundary(document, start - 1)) {
        start--;
    }

    let end = cursorLine;
    while (end < document.lineCount - 1 && !isParagraphBoundary(document, end + 1)) {
        end++;
    }

    return { start, end };
}

/**
 * Fill a single long line into multiple lines at the fill column.
 * Preserves leading indentation from the original line.
 */
function fillLine(text: string, fillColumn: number): string {
    const indentMatch = text.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : '';
    const words = text.trim().split(/\s+/);
    if (words.length === 0 || (words.length === 1 && words[0] === '')) {
        return text;
    }

    const lines: string[] = [];
    let currentLine = indent + words[0];

    for (let i = 1; i < words.length; i++) {
        const candidate = currentLine + ' ' + words[i];
        if (candidate.length > fillColumn && currentLine.length > indent.length) {
            lines.push(currentLine);
            currentLine = indent + words[i];
        } else {
            currentLine = candidate;
        }
    }
    lines.push(currentLine);

    return lines.join('\n');
}

/**
 * Fill or unfill the paragraph at cursor.
 * If the paragraph is a single line, fill (wrap) it at fill-column.
 * If the paragraph spans multiple lines, unfill (join) it into one line.
 */
async function fillOrUnfillParagraph(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        return;
    }

    const document = editor.document;
    const cursorLine = editor.selection.active.line;
    const range = findParagraphRange(document, cursorLine);

    if (!range) {
        return;
    }

    const config = vscode.workspace.getConfiguration('scimax');
    const fillColumn: number = config.get('fillColumn', 80);

    const { start, end } = range;

    if (start === end) {
        // Single line → fill (wrap)
        const lineText = document.lineAt(start).text;
        const filled = fillLine(lineText, fillColumn);
        if (filled === lineText) {
            return;
        }
        const lineRange = document.lineAt(start).range;
        await editor.edit(editBuilder => {
            editBuilder.replace(lineRange, filled);
        });
    } else {
        // Multiple lines → unfill (join into one line)
        const lines: string[] = [];
        for (let i = start; i <= end; i++) {
            lines.push(document.lineAt(i).text.trimEnd());
        }
        // Preserve leading indent from first line
        const indentMatch = lines[0].match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1] : '';
        const joined = indent + lines.map(l => l.trim()).join(' ');
        const replaceRange = new vscode.Range(
            new vscode.Position(start, 0),
            document.lineAt(end).range.end
        );
        await editor.edit(editBuilder => {
            editBuilder.replace(replaceRange, joined);
        });
    }
}

// =============================================================================
// Command Registration
// =============================================================================

/**
 * Register all scimax-org commands
 */
export function registerScimaxOrgCommands(context: vscode.ExtensionContext): void {
    // Store context for cross-window link persistence
    _extensionContext = context;

    // Text markup
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.markup.bold', boldRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.italic', italicRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.underline', underlineRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.code', codeRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.verbatim', verbatimRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.strikethrough', strikethroughRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.command', commandRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.subscript', subscriptRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.superscript', superscriptRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.latexMath', latexMathRegionOrPoint),
        vscode.commands.registerCommand('scimax.markup.latexDisplayMath', latexDisplayMathRegionOrPoint)
    );

    // Word case commands (Emacs M-c, M-l, M-u)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.capitalizeWord', capitalizeWordAndMove),
        vscode.commands.registerCommand('scimax.lowercaseWord', lowercaseWordAndMove),
        vscode.commands.registerCommand('scimax.uppercaseWord', uppercaseWordAndMove)
    );

    // Non-ASCII character replacement
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.replaceNonAscii', replaceNonAsciiChars)
    );

    // File navigation (Emacs M-< and M->)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.beginningOfBuffer', () => {
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                const position = new vscode.Position(0, 0);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(new vscode.Range(position, position));
            }
        }),
        vscode.commands.registerCommand('scimax.endOfBuffer', () => {
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                const lastLine = editor.document.lineCount - 1;
                const lastChar = editor.document.lineAt(lastLine).text.length;
                const position = new vscode.Position(lastLine, lastChar);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(new vscode.Range(position, position));
            }
        })
    );

    // Navigation
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.jumpToHeading', jumpToHeading),
        vscode.commands.registerCommand('scimax.org.nextHeading', nextHeading),
        vscode.commands.registerCommand('scimax.org.previousHeading', previousHeading),
        vscode.commands.registerCommand('scimax.org.parentHeading', parentHeading)
    );

    // Heading manipulation
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.promoteHeading', promoteHeading),
        vscode.commands.registerCommand('scimax.org.demoteHeading', demoteHeading),
        vscode.commands.registerCommand('scimax.org.promoteSubtree', promoteSubtree),
        vscode.commands.registerCommand('scimax.org.demoteSubtree', demoteSubtree),
        vscode.commands.registerCommand('scimax.org.moveSubtreeUp', moveSubtreeUp),
        vscode.commands.registerCommand('scimax.org.moveSubtreeDown', moveSubtreeDown),
        vscode.commands.registerCommand('scimax.org.killSubtree', killSubtree),
        vscode.commands.registerCommand('scimax.org.cloneSubtree', cloneSubtree),
        vscode.commands.registerCommand('scimax.org.markSubtree', markSubtree),
        vscode.commands.registerCommand('scimax.org.insertHeading', insertHeading),
        vscode.commands.registerCommand('scimax.org.insertSubheading', insertSubheading),
        vscode.commands.registerCommand('scimax.org.insertInlineTask', insertInlineTask),
        vscode.commands.registerCommand('scimax.org.addIdToHeading', addIdToHeading)
    );

    // TODO/Checkbox
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.cycleTodo', cycleTodoState),
        vscode.commands.registerCommand('scimax.org.toggleCheckbox', toggleCheckbox),
        vscode.commands.registerCommand('scimax.org.toggleCheckboxAt', async (args: { uri: string; line: number }) => {
            const uri = vscode.Uri.parse(args.uri);
            await toggleCheckboxAt(uri, args.line);
        }),
        vscode.commands.registerCommand('scimax.org.insertCheckbox', insertCheckbox),
        vscode.commands.registerCommand('scimax.org.updateStatistics', updateStatisticsAtCursor),
        vscode.commands.registerCommand('scimax.org.showTodos', showTodosInFile)
    );

    // Links
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.storeLink', storeLink),
        vscode.commands.registerCommand('scimax.org.insertLink', insertLink),
        vscode.commands.registerCommand('scimax.org.openLink', () => openLinkAtPoint()),
        vscode.commands.registerCommand('scimax.org.openLinkOtherWindow', openLinkAtPointOtherWindow),
        vscode.commands.registerCommand('scimax.org.deleteFileLink', deleteFileLinkAtPoint)
    );

    // scimax.onLink: the cursor is on a link (right-click moves the cursor
    // first), for the editor menu's "Open Link in Other Window"
    let onLink = false;
    const updateOnLink = (editor: vscode.TextEditor | undefined) => {
        const now = !!editor
            && /^(org|markdown|quarto)$/.test(editor.document.languageId)
            && getLinkAtPoint(editor.document, editor.selection.active) !== null;
        if (now !== onLink) {
            onLink = now;
            vscode.commands.executeCommand('setContext', 'scimax.onLink', now);
        }
    };
    context.subscriptions.push(
        vscode.window.onDidChangeTextEditorSelection(e => updateOnLink(e.textEditor)),
        vscode.window.onDidChangeActiveTextEditor(updateOnLink)
    );

    // List commands
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.renumberList', renumberList),
        vscode.commands.registerCommand('scimax.list.cycleIndent', cycleListIndent),
        vscode.commands.registerCommand('scimax.list.cycleOutdent', cycleListOutdent)
    );

    // Setup link context tracking for Enter key
    setupLinkContext(context);

    // Setup heading context tracking for Tab folding
    setupHeadingContext(context);

    // Setup list context tracking
    setupListContext(context);

    // Setup dynamic block context tracking
    setupDynamicBlockContext(context);

    // Dynamic block commands
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.updateDynamicBlock', updateDynamicBlockAtCursor)
    );

    // DWIM Return - falls back to default Enter if not handled
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.dwimReturn', async () => {
            const handled = await dwimReturn();
            if (!handled) {
                // Execute the default Enter action (type newline)
                await vscode.commands.executeCommand('type', { text: '\n' });
            }
        })
    );

    // Simple newline insertion (C-j in Emacs)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.insertNewline', async () => {
            await vscode.commands.executeCommand('type', { text: '\n' });
        })
    );

    // Kill line (C-k in Emacs) - kill to end of line onto the kill ring
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.killLine', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                return;
            }

            const document = editor.document;
            const position = editor.selection.active;
            const line = document.lineAt(position.line);

            // If cursor is at end of line, kill the newline (join with next line)
            if (position.character >= line.text.length) {
                if (position.line < document.lineCount - 1) {
                    await killRange(editor, new vscode.Range(position, new vscode.Position(position.line + 1, 0)));
                }
                return;
            }

            // Kill from cursor to end of line; repeated C-k joins into one kill
            await killRange(editor, new vscode.Range(position, line.range.end));
        })
    );

    // Insert file contents at cursor (C-x i in Emacs)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.insertFile', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showWarningMessage('No active editor');
                return;
            }

            // Show file picker
            const result = await vscode.window.showOpenDialog({
                canSelectFiles: true,
                canSelectFolders: false,
                canSelectMany: false,
                openLabel: 'Insert',
                title: 'Select file to insert'
            });

            if (!result || result.length === 0) {
                return;
            }

            const filePath = result[0].fsPath;

            try {
                // Read file contents
                const fs = await import('fs');
                const content = await fs.promises.readFile(filePath, 'utf-8');

                // Insert at cursor position
                await editor.edit(editBuilder => {
                    editBuilder.insert(editor.selection.active, content);
                });

                vscode.window.showInformationMessage(`Inserted ${filePath}`);
            } catch (error: any) {
                vscode.window.showErrorMessage(`Failed to read file: ${error.message}`);
            }
        })
    );

    // Query replace
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.queryReplace', queryReplace)
    );

    // Fill/unfill paragraph (Emacs M-q)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.fillParagraph', fillOrUnfillParagraph)
    );

    // DWIM Comment (Emacs M-;)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.dwimComment', dwimComment)
    );
}
