import * as vscode from 'vscode';

/**
 * Split a search query into lowercase, space-separated terms.
 */
export function queryTerms(query: string): string[] {
    return query.toLowerCase().split(/\s+/).filter(p => p.length > 0);
}

/**
 * True when every term occurs in text (case-insensitive, any order).
 */
export function matchesAllTerms(text: string, terms: string[]): boolean {
    const lower = text.toLowerCase();
    return terms.every(t => lower.includes(t));
}

/**
 * Character ranges [start, end) of every occurrence of every term in text,
 * case-insensitive, sorted and merged so overlapping terms make one range.
 */
export function findTermRanges(text: string, terms: string[]): [number, number][] {
    const lower = text.toLowerCase();
    const ranges: [number, number][] = [];
    for (const term of terms) {
        let from = 0;
        while (from <= lower.length - term.length) {
            const idx = lower.indexOf(term, from);
            if (idx < 0) break;
            ranges.push([idx, idx + term.length]);
            from = idx + term.length;
        }
    }
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: [number, number][] = [];
    for (const r of ranges) {
        const last = merged[merged.length - 1];
        if (last && r[0] <= last[1]) {
            last[1] = Math.max(last[1], r[1]);
        } else {
            merged.push([r[0], r[1]]);
        }
    }
    return merged;
}

// Orange ">" for the gutter: readable on both light and dark themes.
const GUTTER_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">' +
    '<path d="M4 2 L12 8 L4 14" fill="none" stroke="#ff8c00" stroke-width="3" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Most matching lines to decorate with term highlights (bounds work on huge files). */
const MAX_DECORATED_LINES = 2000;

/**
 * Editor decorations shown while a fuzzy search picker is open:
 * the current line gets a strong background, a border and a ">" in the gutter;
 * matched terms are highlighted on the current line and, more lightly,
 * on every other matching line.
 */
export class SearchHighlighter implements vscode.Disposable {
    private readonly currentLine: vscode.TextEditorDecorationType;
    private readonly currentMatch: vscode.TextEditorDecorationType;
    private readonly otherMatch: vscode.TextEditorDecorationType;

    constructor(private readonly editor: vscode.TextEditor) {
        this.currentLine = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            backgroundColor: new vscode.ThemeColor('scimax.fuzzySearch.currentLineBackground'),
            borderWidth: '1px 0',
            borderStyle: 'solid',
            borderColor: new vscode.ThemeColor('scimax.fuzzySearch.currentLineBorder'),
            gutterIconPath: vscode.Uri.parse(
                `data:image/svg+xml;base64,${Buffer.from(GUTTER_SVG).toString('base64')}`
            ),
            gutterIconSize: 'contain',
            overviewRulerColor: new vscode.ThemeColor('scimax.fuzzySearch.currentLineBorder'),
            overviewRulerLane: vscode.OverviewRulerLane.Full,
        });
        this.currentMatch = vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor('editor.findMatchBackground'),
            borderColor: new vscode.ThemeColor('editor.findMatchBorder'),
            borderStyle: 'solid',
            borderWidth: '1px',
            fontWeight: 'bold',
        });
        this.otherMatch = vscode.window.createTextEditorDecorationType({
            backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
            borderColor: new vscode.ThemeColor('editor.findMatchHighlightBorder'),
            borderStyle: 'solid',
            borderWidth: '1px',
        });
    }

    /**
     * Redraw for the given query, current line and matching line numbers.
     * currentLine may be undefined (nothing selected).
     */
    update(query: string, currentLine: number | undefined, matchingLines: number[]): void {
        const doc = this.editor.document;
        const terms = queryTerms(query);

        if (currentLine === undefined || currentLine >= doc.lineCount) {
            this.editor.setDecorations(this.currentLine, []);
            this.editor.setDecorations(this.currentMatch, []);
        } else {
            this.editor.setDecorations(this.currentLine, [doc.lineAt(currentLine).range]);
            this.editor.setDecorations(
                this.currentMatch,
                this.termRanges(currentLine, terms)
            );
        }

        const others: vscode.Range[] = [];
        if (terms.length > 0) {
            for (const line of matchingLines.slice(0, MAX_DECORATED_LINES)) {
                if (line !== currentLine && line < doc.lineCount) {
                    others.push(...this.termRanges(line, terms));
                }
            }
        }
        this.editor.setDecorations(this.otherMatch, others);
    }

    private termRanges(line: number, terms: string[]): vscode.Range[] {
        if (terms.length === 0) return [];
        const text = this.editor.document.lineAt(line).text;
        return findTermRanges(text, terms).map(
            ([s, e]) => new vscode.Range(line, s, line, e)
        );
    }

    dispose(): void {
        this.currentLine.dispose();
        this.currentMatch.dispose();
        this.otherMatch.dispose();
    }
}
