import * as vscode from 'vscode';
import {
    getTodoWorkflowForDocument,
    DEFAULT_TODO_STATES,
    type TodoWorkflow
} from '../org/todoStates';
import { findHashtags } from '../parser/hashtags';

// Define token types - must match package.json semanticTokenTypes
const tokenTypes = [
    'orgLink',
    'orgCitation',
    'orgTimestamp',
    'orgHeading1',
    'orgHeading2',
    'orgHeading3',
    'orgHeading4',
    'orgHeading5',
    'orgHeading6',
    'orgTodo',
    'orgDone',
    'orgTag',
    'orgHashtag',
    // Used by the Markdown task highlighting (src/org/hashtagProvider.ts);
    // org gets these colours from its grammar.
    'orgPriority',
    'orgPlanning',
    'orgRef',
    'orgLabel'
];

// Define token modifiers - must match package.json semanticTokenModifiers
const tokenModifiers = [
    'active',
    'inactive',
    'done'
];

export const semanticTokensLegend = new vscode.SemanticTokensLegend(
    tokenTypes,
    tokenModifiers
);

export interface TokenMatch {
    line: number;
    startChar: number;
    length: number;
    tokenType: number;
    tokenModifiers: number;
}

const REF_LINK = /^(ref|eqref|pageref|nameref|autoref|cref|Cref):/;

/** The token type of a bracket link's target: a citation, cross-reference, label, or other link. */
export function linkType(target: string): 'orgCitation' | 'orgRef' | 'orgLabel' | 'orgLink' {
    if (/^cite[a-zA-Z]*:/.test(target)) return 'orgCitation';
    if (REF_LINK.test(target)) return 'orgRef';
    if (/^label:/.test(target)) return 'orgLabel';
    return 'orgLink';
}

function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Map a heading's leading stars to a 1..6 level. Levels deeper than 6
// share H6 styling because there are only six per-level token types.
export function headingLevelFromStars(stars: string): number {
    return Math.min(stars.length, 6);
}

export const HEADING_TOKEN_TYPES = [
    'orgHeading1',
    'orgHeading2',
    'orgHeading3',
    'orgHeading4',
    'orgHeading5',
    'orgHeading6',
] as const;

function buildHeadingRegex(workflow: TodoWorkflow | null): RegExp {
    // Union of document workflow states and default states so existing
    // documents without #+TODO: still highlight standard keywords.
    const stateSet = new Set<string>(workflow?.allStates ?? []);
    for (const s of DEFAULT_TODO_STATES) {
        stateSet.add(s);
    }

    const statePattern = [...stateSet].map(escapeRegex).join('|');

    return new RegExp(
        `^(\\*+)\\s+(?:(${statePattern})\\s+)?(?:(\\[#[A-Za-z0-9]\\])\\s+)?(?:(COMMENT)\\s+)?(.*?)(\\s+:[\\w@#%:]+:)?\\s*$`
    );
}

export class OrgSemanticTokenProvider implements vscode.DocumentSemanticTokensProvider {

    provideDocumentSemanticTokens(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.SemanticTokens {
        const tokensBuilder = new vscode.SemanticTokensBuilder(semanticTokensLegend);
        for (const t of this.collectTokens(document, token)) {
            tokensBuilder.push(t.line, t.startChar, t.length, t.tokenType, t.tokenModifiers);
        }
        return tokensBuilder.build();
    }

    /**
     * The document's tokens, sorted by position. Shared with the keyword
     * colour decorations (keywordColors.ts), so both see the same ranges.
     */
    collectTokens(document: vscode.TextDocument, token?: vscode.CancellationToken): TokenMatch[] {
        const tokens: TokenMatch[] = [];

        const text = document.getText();
        const lines = text.split('\n');

        // Build a document-specific heading regex so custom #+TODO: states
        // (e.g. ACCEPTED, REJECTED, PREPARATION) are recognized and can be
        // colored as todo/done.
        const workflow = document.languageId === 'org'
            ? getTodoWorkflowForDocument(document)
            : null;
        const headingRegex = buildHeadingRegex(workflow);

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            if (token?.isCancellationRequested) {
                break;
            }

            const line = lines[lineNum];

            // Find links
            this.findLinks(line, lineNum, tokens);

            // Find citations
            this.findCitations(line, lineNum, tokens);

            // Find timestamps
            this.findTimestamps(line, lineNum, tokens);

            // Find headings
            this.findHeadings(line, lineNum, tokens, workflow, headingRegex);
        }

        // Hashtags in body text (skips comments and code blocks)
        for (const h of findHashtags(lines)) {
            tokens.push({
                line: h.line,
                startChar: h.start,
                length: h.end - h.start,
                tokenType: tokenTypes.indexOf('orgHashtag'),
                tokenModifiers: 0
            });
        }

        // Sort tokens by position (required by VS Code)
        tokens.sort((a, b) => {
            if (a.line !== b.line) {
                return a.line - b.line;
            }
            return a.startChar - b.startChar;
        });
        return tokens;
    }

    private findLinks(line: string, lineNum: number, tokens: TokenMatch[]): void {
        // Bracket links: [[target][description]] or [[target]]
        const bracketLinkRegex = /\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g;
        let match;

        const bracketSpans: Array<[number, number]> = [];
        while ((match = bracketLinkRegex.exec(line)) !== null) {
            // A citation, cross-reference or label link gets its own type.
            const type = linkType(match[1]);
            bracketSpans.push([match.index, match.index + match[0].length]);
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf(type),
                tokenModifiers: 0
            });
        }
        const inBracketLink = (at: number) => bracketSpans.some(([a, b]) => at >= a && at < b);

        // Plain cross-references and labels: ref:fig-1, eqref:eq-2, label:fig-1
        const plainRefRegex = /(?<![\w])(ref|eqref|pageref|nameref|autoref|cref|Cref|label):([^\s<>[\](){}]+?)(?=[\s.,;:!?)]|$)/g;
        while ((match = plainRefRegex.exec(line)) !== null) {
            if (inBracketLink(match.index)) continue;
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf(match[1] === 'label' ? 'orgLabel' : 'orgRef'),
                tokenModifiers: 0
            });
        }

        // The name in #+NAME: is a label too.
        const name = line.match(/^(\s*#\+NAME:\s*)(\S.*?)\s*$/i);
        if (name) {
            tokens.push({
                line: lineNum,
                startChar: name[1].length,
                length: name[2].length,
                tokenType: tokenTypes.indexOf('orgLabel'),
                tokenModifiers: 0
            });
        }

        // Plain URLs
        const urlRegex = /(?<![\\w])https?:\/\/[^\s<>[\](){}]+/g;
        while ((match = urlRegex.exec(line)) !== null) {
            if (inBracketLink(match.index)) continue;
            // Punctuation ending a sentence is not part of the URL.
            const url = match[0].replace(/[.,;:!?]+$/, '');
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: url.length,
                tokenType: tokenTypes.indexOf('orgLink'),
                tokenModifiers: 0
            });
        }

        // Angle links: <http://...>
        const angleLinkRegex = /<(https?:\/\/[^>]+)>/g;
        while ((match = angleLinkRegex.exec(line)) !== null) {
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgLink'),
                tokenModifiers: 0
            });
        }
    }

    private findCitations(line: string, lineNum: number, tokens: TokenMatch[]): void {
        // Bracket citations: [cite:@key] or [cite/style:@key]
        const bracketCiteRegex = /\[cite(?:\/[^:]*)?:([^\]]+)\]/g;
        let match;

        while ((match = bracketCiteRegex.exec(line)) !== null) {
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgCitation'),
                tokenModifiers: 0
            });
        }

        // org-ref style citations: cite:key, citep:key, citet:key, etc.
        // Supports both v2 (cite:key1,key2) and v3 (cite:&key1;&key2) syntax
        const orgRefCiteRegex = /(?<![\w])(?:cite|citep|citet|citeauthor|citeyear|Citep|Citet|citealp|citealt):([\w:,&;-]+)/g;
        while ((match = orgRefCiteRegex.exec(line)) !== null) {
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgCitation'),
                tokenModifiers: 0
            });
        }

        // @ style citations: @key
        const atCiteRegex = /(?<![\\w@])@([\w:-]+)/g;
        while ((match = atCiteRegex.exec(line)) !== null) {
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgCitation'),
                tokenModifiers: 0
            });
        }
    }

    private findTimestamps(line: string, lineNum: number, tokens: TokenMatch[]): void {
        // Active timestamps: <2024-01-15 Mon 10:00>
        const activeTimestampRegex = /<\d{4}-\d{2}-\d{2}[^>]*>/g;
        let match;

        while ((match = activeTimestampRegex.exec(line)) !== null) {
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgTimestamp'),
                tokenModifiers: 1 << tokenModifiers.indexOf('active') // active modifier
            });
        }

        // Inactive timestamps: [2024-01-15 Mon 10:00]
        const inactiveTimestampRegex = /\[\d{4}-\d{2}-\d{2}[^\]]*\]/g;
        while ((match = inactiveTimestampRegex.exec(line)) !== null) {
            // Skip if this looks like a footnote [fn:...]
            if (/^\[fn:/.test(match[0])) {
                continue;
            }
            tokens.push({
                line: lineNum,
                startChar: match.index,
                length: match[0].length,
                tokenType: tokenTypes.indexOf('orgTimestamp'),
                tokenModifiers: 1 << tokenModifiers.indexOf('inactive') // inactive modifier
            });
        }
    }

    private findHeadings(
        line: string,
        lineNum: number,
        tokens: TokenMatch[],
        workflow: TodoWorkflow | null,
        headingRegex: RegExp
    ): void {
        // Match heading line: * TODO [#A] Title :tags:
        const match = headingRegex.exec(line);

        if (match) {
            const stars = match[1];
            const todo = match[2];
            const title = match[5];
            const tags = match[6];

            // Heading level capped at 6 (deeper levels share H6 styling)
            const level = headingLevelFromStars(stars);
            const headingTokenType = HEADING_TOKEN_TYPES[level - 1];

            // Token for the title portion
            if (title && title.trim()) {
                const titleStart = line.indexOf(title);
                if (titleStart >= 0) {
                    tokens.push({
                        line: lineNum,
                        startChar: titleStart,
                        length: title.length,
                        tokenType: tokenTypes.indexOf(headingTokenType),
                        tokenModifiers: 0
                    });
                }
            }

            // Token for TODO keyword
            if (todo) {
                const todoStart = line.indexOf(todo);
                if (todoStart >= 0) {
                    const doneStates = workflow?.doneStates ?? ['DONE', 'CANCELLED'];
                    const isDone = doneStates.includes(todo);
                    tokens.push({
                        line: lineNum,
                        startChar: todoStart,
                        length: todo.length,
                        tokenType: tokenTypes.indexOf(isDone ? 'orgDone' : 'orgTodo'),
                        tokenModifiers: isDone ? (1 << tokenModifiers.indexOf('done')) : 0
                    });
                }
            }

            // Token for tags
            if (tags) {
                const tagsStart = line.lastIndexOf(tags.trim());
                if (tagsStart >= 0) {
                    tokens.push({
                        line: lineNum,
                        startChar: tagsStart,
                        length: tags.trim().length,
                        tokenType: tokenTypes.indexOf('orgTag'),
                        tokenModifiers: 0
                    });
                }
            }
        }
    }
}

/** The index of a token type in the legend, for matching TokenMatch.tokenType. */
export function tokenTypeIndex(type: string): number {
    return tokenTypes.indexOf(type);
}

export function registerSemanticTokenProvider(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.languages.registerDocumentSemanticTokensProvider(
            { language: 'org', scheme: 'file' },
            new OrgSemanticTokenProvider(),
            semanticTokensLegend
        )
    );
}
