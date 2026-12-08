/**
 * Fast Export Parser for org-mode
 * Uses regex-based parsing instead of character-by-character for better performance
 * Optimized for export operations (HTML, LaTeX, Markdown, PDF)
 */

import { unescapeOrgCode } from './orgEscape';
import type {
    OrgDocumentNode,
    HeadlineElement,
    SectionElement,
    OrgElement,
    OrgObject,
    ParagraphElement,
    SrcBlockElement,
    ExampleBlockElement,
    VerseBlockElement,
    QuoteBlockElement,
    ExportBlockElement,
    KeywordElement,
    TableElement,
    TableRowElement,
    TableCellObject,
    PlainListElement,
    ItemElement,
    FixedWidthElement,
    CommentElement,
    DrawerElement,
    FootnoteDefinitionElement,
    PlanningElement,
    TimestampObject,
    BoldObject,
    ItalicObject,
    UnderlineObject,
    StrikeThroughObject,
    CodeObject,
    VerbatimObject,
    LinkObject,
    PlainTextObject,
    LatexFragmentObject,
    LatexEnvironmentElement,
    SubscriptObject,
    SuperscriptObject,
    EntityObject,
    OrgRange,
    AffiliatedKeywords,
} from './orgElementTypes';

import { createPlainText } from './orgObjects';
import { parseCaption, parseColonAttributes, mergeCaptions } from './orgAffiliatedKeywords';
import { getEntity } from './orgEntities';
import { normalizeLineEndings } from '../utils/escapeUtils';

// =============================================================================
// Fast Inline Object Parser (Regex-based)
// =============================================================================

// Pre-compiled regex patterns to avoid re-creation on each call
// Using simpler patterns without lookbehind/lookahead to prevent catastrophic backtracking
const LINK_PATTERN = /\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g;
// Citation pattern: cite:key1,key2 (v2) or cite:&key1;&key2 (v3)
// Matches word chars, &, ;, ,, :, - internally, but the key may NOT end in
// punctuation: the final char class excludes , ; and : so a trailing separator
// or a colon introducing an equation/list (`cite:key:`) is left as text rather
// than absorbed into the key (which would export \cite{key:} and be dropped by
// BibTeX). Internal colons are still allowed via the middle class. See #52.
const CITATION_PATTERN = /(cite[pt]?|citenum|citeauthor|citeyear|Citep|Citet|citealp|citealt):([\w&;,:-]*[\w&-])/g;
const REF_PATTERN = /(ref|eqref|pageref|nameref|autoref|cref|Cref|label):([a-zA-Z0-9_:-]+)/g;
const DOI_PATTERN = /doi:(10\.\d{4,9}\/[^\s<>[\](){}]+)/g;
// Plain web links: https://example.com/path. Org-mode rules: no whitespace,
// brackets or angle brackets; one level of balanced parentheses is allowed
// (Wikipedia URLs); the last character is a letter, digit, "/" or a closing
// paren group, so trailing sentence punctuation (and emphasis markers such as
// "=" or "*") are left as text. Not preceded by a word character.
const PLAIN_URL_PATTERN = /(?<![\w@])(?:https?:\/\/|mailto:)(?:[^\s()<>[\]]|\([^\s()<>[\]]*\))*(?:[\p{L}\p{N}/]|\([^\s()<>[\]]*\))/gu;
// Angle links: <https://example.com> or <mailto:me@example.com>
const ANGLE_LINK_PATTERN = /<((?:https?:\/\/|mailto:)[^<>\n]+)>/g;
const BIBLIOGRAPHY_PATTERN = /bibliography:([^\s<>[\](){}]+)/g;
const BIBSTYLE_PATTERN = /(?:bibliographystyle|bibstyle):([^\s<>[\](){}]+)/g;

// Simplified markup patterns - use non-greedy matching with length limits
// These are more permissive but much faster and won't cause backtracking
// Opening marker must be preceded by start-of-string, whitespace, or - ( { ' "
// Closing marker must be followed by end-of-string, whitespace, or - . , : ! ? ; ' " ) } \ [ ]
// Org emphasis markers (*/_+=~) are also allowed on either side so that
// chained markup like =foo=/=bar= or *a*/=b= parses each span individually.
const PRE = '(?:^|(?<=[\\s\\-({\'"*/_+=~]))';
const POST_CHARS = '[\\s\\-.,:!?;\\\'")}\\\\\\[\\]*/_+=~]';
const POST = `(?=${POST_CHARS}|$)`;
const BOLD_PATTERN = new RegExp(`${PRE}\\*([^\\s*](?:[^*]*[^\\s*])?)\\*${POST}`, 'g');
// Italic content may contain an interior slash as long as that slash is
// immediately followed by an alphanumeric (so it is NOT a valid closing
// marker), e.g. "/J. Phys. Chem. A/C/". The closing slash still requires a
// non-alphanumeric / post-emphasis char after it.
const ITALIC_PATTERN = new RegExp(`${PRE}\\/([^\\s/](?:(?:[^/]|\\/(?=[a-zA-Z0-9]))*[^\\s/])?)\\/(?![a-zA-Z0-9])${POST}`, 'g');
const UNDERLINE_PATTERN = new RegExp(`${PRE}_([^\\s_](?:[^_]*[^\\s_])?)_(?![a-zA-Z])${POST}`, 'g');
const STRIKE_PATTERN = new RegExp(`${PRE}\\+([^\\s+](?:[^+]*[^\\s+])?)\\+(?![a-zA-Z0-9])${POST}`, 'g');
// Code and verbatim may contain their own marker when it cannot close the
// span (it is not followed by a closing character), as in Org:
// =feral_ordering=metis= is one code span.
const CODE_PATTERN = new RegExp(`${PRE}=([^\\s=](?:(?:[^=]|=(?!${POST_CHARS}|$))*[^\\s=])?)=${POST}`, 'g');
const VERBATIM_PATTERN = new RegExp(`${PRE}~([^\\s~](?:(?:[^~]|~(?!${POST_CHARS}|$))*[^\\s~])?)~${POST}`, 'g');
// Emacs-style command markup: `command'
const COMMAND_PATTERN = /`([^`'\n]+)'/g;

// Subscript and superscript patterns
// Subscript: _{content} (braced) or _word (simple, single word/digits after word char)
const SUBSCRIPT_BRACED_PATTERN = /(?<=[a-zA-Z0-9])_\{([^}]+)\}/g;
const SUBSCRIPT_SIMPLE_PATTERN = /(?<=[a-zA-Z0-9])_([a-zA-Z0-9]+)(?![a-zA-Z0-9{])/g;
// Superscript: ^{content} (braced) or ^word (simple)
const SUPERSCRIPT_BRACED_PATTERN = /(?<=[a-zA-Z0-9])\^\{([^}]+)\}/g;
const SUPERSCRIPT_SIMPLE_PATTERN = /(?<=[a-zA-Z0-9])\^([a-zA-Z0-9]+)(?![a-zA-Z0-9{])/g;

// LaTeX math patterns
// Display math: $$...$$ or \[...\]
// The \[...\] form uses a lazy match terminated by literal \] so content
// may contain bracketed groups like \\[2pt] without prematurely closing.
const DISPLAY_MATH_PATTERN = /\$\$([^$]+)\$\$|\\\[([\s\S]+?)\\\]/g;
// Inline math: $...$ (not $$) or \(...\)
// Org-mode border rules (from org-latex-regexps):
//   - Pre-char: must not be $
//   - First content char: not in " \t\n\r,;.$"
//   - Last content char:  not in " \t\n\r,.$"
//   - Closing $ must not be followed by another $ (avoids $$ collision)
//   - Content must not span newlines or contain $
// These border rules alone suffice to reject currency like "$5K and $6K"
// (content ends in space). Org's stricter post-char rule (no letters after
// closing $) is intentionally relaxed so common forms like "$^{\circ}$C"
// still render as math.
// The \(...\) form uses a lazy match terminated by literal \) so content
// may contain ordinary parentheses like \(E(\mathbf{x}_i)\). The unified
// parser allows the content to span newlines, so we mirror that here.
const INLINE_MATH_PATTERN = /(?<!\$)\$([^ \t\n\r,;.$](?:[^$\n\r]*?[^ \t\n\r,.$])?)\$(?!\$)|\\\(([\s\S]+?)\\\)/g;
// Line break: \\ at end of line (optionally followed by trailing whitespace)
// Matches the org-mode spec: PRE\\SPACE at end of a line.
// Consuming the trailing whitespace through the line terminator prevents stray
// newlines from leaking into the next plain-text segment (which would otherwise
// produce a spurious paragraph break in LaTeX export).
const LINE_BREAK_PATTERN = /\\\\[ \t]*(?:\n|$)/g;
// LaTeX command pattern: \command{arg}, \command[opt]{arg}, or multi-arg like \setcounter{page}{1}
const LATEX_COMMAND_PATTERN = /\\([a-zA-Z]+)(?:\[[^\]]*\])*\{([^}]*)\}(?:\{[^}]*\})*/g;
// Standalone LaTeX command pattern: \noindent, \newpage, \clearpage, \bigskip, etc. (no braces)
// Must not match \[ or \( (math delimiters) or \\ (line break) - those are handled separately
const LATEX_STANDALONE_COMMAND_PATTERN = /\\([a-zA-Z]{2,})(?![a-zA-Z{[(])/g;

// Macro pattern: {{{macro(args)}}} or {{{macro}}}
const MACRO_PATTERN = /\{\{\{([a-zA-Z0-9_-]+)(?:\(([^)]*)\))?\}\}\}/g;

// Export snippet pattern: @@backend:value@@
const EXPORT_SNIPPET_PATTERN = /@@([a-zA-Z]+):([^@]+)@@/g;

// Target pattern: <<target>> - creates a named anchor
const TARGET_PATTERN = /<<([^<>\n]+)>>/g;

// Radio target pattern: <<<target>>> - creates a clickable anchor
const RADIO_TARGET_PATTERN = /<<<([^<>\n]+)>>>/g;

// Footnote reference pattern: [fn:label] or [fn:label:inline definition] or [fn::inline definition]
const FOOTNOTE_REF_PATTERN = /\[fn:([a-zA-Z0-9_-]*):?([^\]]*)\]/g;

// Org-cite pattern: [cite:@key], [cite/style:@key], [cite/style/variant:@key],
// [cite//variant:@key] (default style + variant), [cite:@key1;@key2]
// Captures: [1]=style/variant string (optional; may begin with '/' for empty style),
//           [2]=full citation content (keys with optional prefix/suffix)
const ORG_CITE_PATTERN = /\[cite(?:\/([a-zA-Z/][a-zA-Z/-]*))?:([^\]]+)\]/g;

// Statistics cookie pattern: [1/3] or [50%]
const STATISTICS_COOKIE_PATTERN = /\[(\d+\/\d+|\d+%)\]/g;

// Planning line patterns
const RE_PLANNING_LINE = /^\s*(SCHEDULED|DEADLINE|CLOSED):/;
const RE_SCHEDULED = /SCHEDULED:\s*(<[^>]+>|\[[^\]]+\])/;
const RE_DEADLINE = /DEADLINE:\s*(<[^>]+>|\[[^\]]+\])/;
const RE_CLOSED = /CLOSED:\s*(\[[^\]]+\])/;

/**
 * Parse inline objects using regex patterns - much faster than character-by-character
 */
export function parseObjectsFast(text: string): OrgObject[] {
    // Fast path: if text is very short or has no special characters, return as plain text
    if (text.length === 0) {
        return [];
    }

    if (text.length < 3 || !/[*/_+=~[\]:$\\<{@^]/.test(text)) {
        return [createPlainText(text, 0, text.length)];
    }

    const objects: OrgObject[] = [];

    interface MatchInfo {
        start: number;
        end: number;
        object: OrgObject;
    }

    const allMatches: MatchInfo[] = [];

    // The text the patterns are scanned against. Initially the original text,
    // but after the high-priority link-like objects are claimed it is replaced
    // by a version with emphasis-marker characters (*/_+=~) inside those claimed
    // ranges neutralized — see the masking step below the link patterns. This
    // keeps an emphasis span from being anchored or extended by a marker that
    // lives inside a link/citation (e.g. the slashes in a URL). Match indices
    // and lengths still line up with `text` because masking preserves length.
    let scanText = text;

    // Helper to run a pattern and collect matches.
    //
    // The handler may call parseObjectsFast() recursively to parse nested
    // markup (e.g. the content of an italic span). Because the module-level
    // patterns are stateful (the `g` flag tracks lastIndex), that recursion can
    // re-enter and reset THIS pattern's lastIndex mid-iteration, corrupting the
    // loop and silently dropping later matches. To stay reentrancy-safe, fully
    // drain the regex into a local array first, then invoke handlers.
    const collectMatches = (
        pattern: RegExp,
        handler: (m: RegExpExecArray) => OrgObject | null
    ) => {
        pattern.lastIndex = 0;
        let match;
        let iterations = 0;
        const maxIterations = 10000; // Safety limit

        const rawMatches: RegExpExecArray[] = [];
        while ((match = pattern.exec(scanText)) !== null && iterations++ < maxIterations) {
            rawMatches.push(match);
            // Prevent infinite loops on zero-length matches
            if (match[0].length === 0) {
                pattern.lastIndex++;
            }
        }

        for (const m of rawMatches) {
            const obj = handler(m);
            if (obj) {
                allMatches.push({
                    start: m.index,
                    end: m.index + m[0].length,
                    object: obj,
                });
            }
        }
    };

    // Links (highest priority)
    collectMatches(LINK_PATTERN, (m) => {
        const linkType = detectLinkType(m[1]);
        // Strip the `type:` prefix (file:, cite:, doi:, ref:, ...) from the path
        const path = stripLinkTypePrefix(linkType, m[1]);
        return {
            type: 'link' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: {
                linkType,
                path,
                format: 'bracket' as const,
                // rawLink is the URL portion WITHOUT the surrounding [[ ]] brackets,
                // matching the canonical parser (orgObjects.ts). Using m[0] here
                // leaked the literal brackets into export output for bare links.
                rawLink: m[1],
            },
            children: m[2] ? [createPlainText(m[2], m.index! + m[1].length + 3, m.index! + m[1].length + 3 + m[2].length)] : undefined,
        };
    });

    // Angle and plain web links. Collected before citations etc. so their
    // emphasis-like characters (the "//" in a URL) get masked below.
    const webLink = (url: string, start: number, end: number): LinkObject => {
        const mailto = /^mailto:/i.test(url);
        return {
            type: 'link' as const,
            range: { start, end },
            postBlank: 0,
            properties: {
                linkType: mailto ? 'mailto' : 'http',
                path: mailto ? url.slice('mailto:'.length) : url,
                format: 'plain' as const,
                rawLink: url,
            },
        };
    };
    if (text.includes(':')) {
        collectMatches(ANGLE_LINK_PATTERN, (m) =>
            webLink(m[1], m.index!, m.index! + m[0].length));
        collectMatches(PLAIN_URL_PATTERN, (m) =>
            webLink(m[0], m.index!, m.index! + m[0].length));
    }

    // Citations
    collectMatches(CITATION_PATTERN, (m) => ({
        type: 'link' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            linkType: m[1].toLowerCase(),
            path: m[2],
            format: 'plain' as const,
            rawLink: m[0],
        },
    }));

    // Cross-references
    collectMatches(REF_PATTERN, (m) => ({
        type: 'link' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            linkType: m[1],
            path: m[2],
            format: 'plain' as const,
            rawLink: m[0],
        },
    }));

    // DOI links
    collectMatches(DOI_PATTERN, (m) => ({
        type: 'link' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            linkType: 'doi',
            path: m[1],
            format: 'plain' as const,
            rawLink: m[0],
        },
    }));

    // Bibliography links
    collectMatches(BIBLIOGRAPHY_PATTERN, (m) => ({
        type: 'link' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            linkType: 'bibliography',
            path: m[1],
            format: 'plain' as const,
            rawLink: m[0],
        },
    }));

    // Bibliography style links
    collectMatches(BIBSTYLE_PATTERN, (m) => ({
        type: 'link' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            linkType: 'bibstyle',
            path: m[1],
            format: 'plain' as const,
            rawLink: m[0],
        },
    }));

    // Neutralize emphasis-marker characters that live inside an already-claimed
    // range (links, citations, refs, …) so they cannot anchor or extend an
    // emphasis span. Without this, a bracketed link whose URL contains slashes
    // (e.g. [[https://github.com/org/repo][...]]) lets the italic regex open
    // inside the URL and run to a later closing "/", producing one giant match
    // that overlaps the link, gets discarded as an overlap, and swallows the
    // real emphasis with it. Masking preserves length so indices stay aligned;
    // emphasis handlers below derive their content from the original `text`.
    if (allMatches.length > 0) {
        const MARKERS = new Set(['*', '/', '_', '+', '=', '~']);
        const chars = text.split('');
        for (const claimed of allMatches) {
            for (let i = claimed.start; i < claimed.end; i++) {
                if (MARKERS.has(chars[i])) {
                    chars[i] = '\x00';
                }
            }
        }
        scanText = chars.join('');
    }

    // Content of an emphasis span, taken from the ORIGINAL text (not scanText)
    // so neutralized markers never leak into the output. Emphasis markers are a
    // single character and the PRE/POST guards are zero-width lookarounds, so
    // m[0] is exactly "<marker>content<marker>".
    const emphContent = (m: RegExpExecArray): string =>
        text.slice(m.index! + 1, m.index! + m[0].length - 1);

    // Text markup (only if text contains the marker characters)
    // Recursively parse children to support nested markup like */bold italic/*
    if (text.includes('*')) {
        collectMatches(BOLD_PATTERN, (m) => ({
            type: 'bold' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            children: parseObjectsFast(emphContent(m)),
        }));
    }

    if (text.includes('/')) {
        collectMatches(ITALIC_PATTERN, (m) => ({
            type: 'italic' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            children: parseObjectsFast(emphContent(m)),
        }));
    }

    // Subscript and superscript MUST be processed BEFORE underline
    // because _{x} could be misinterpreted as part of _text_ underline
    if (text.includes('_')) {
        // Braced subscript: _{content}
        collectMatches(SUBSCRIPT_BRACED_PATTERN, (m) => ({
            type: 'subscript' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { usesBraces: true },
            children: parseObjectsFast(m[1]),
        } as SubscriptObject));

        // Simple subscript: _word
        collectMatches(SUBSCRIPT_SIMPLE_PATTERN, (m) => ({
            type: 'subscript' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { usesBraces: false },
            children: [createPlainText(m[1], m.index! + 1, m.index! + 1 + m[1].length)],
        } as SubscriptObject));

        // Underline: _text_ (after subscript to avoid conflicts)
        collectMatches(UNDERLINE_PATTERN, (m) => ({
            type: 'underline' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            children: parseObjectsFast(emphContent(m)),
        }));
    }

    if (text.includes('^')) {
        // Braced superscript: ^{content}
        collectMatches(SUPERSCRIPT_BRACED_PATTERN, (m) => ({
            type: 'superscript' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { usesBraces: true },
            children: parseObjectsFast(m[1]),
        } as SuperscriptObject));

        // Simple superscript: ^word
        collectMatches(SUPERSCRIPT_SIMPLE_PATTERN, (m) => ({
            type: 'superscript' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { usesBraces: false },
            children: [createPlainText(m[1], m.index! + 1, m.index! + 1 + m[1].length)],
        } as SuperscriptObject));
    }

    if (text.includes('+')) {
        collectMatches(STRIKE_PATTERN, (m) => ({
            type: 'strike-through' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            children: parseObjectsFast(emphContent(m)),
        }));
    }

    // =code= and ~verbatim~ are scanned together, left to right, each search
    // starting where the last span ended. Scanned separately, the `=` inside
    // `~=~` would start a code match that runs on to the end of a later
    // `=u=`; it is dropped as overlapping, and `=u=`, already consumed by it,
    // is lost.
    const hasCode = text.includes('=');
    const hasVerbatim = text.includes('~');
    if (hasCode || hasVerbatim) {
        const spans: RegExpExecArray[] = [];
        let from = 0;
        while (from < scanText.length && spans.length < 10000) {
            CODE_PATTERN.lastIndex = from;
            VERBATIM_PATTERN.lastIndex = from;
            const c = hasCode ? CODE_PATTERN.exec(scanText) : null;
            const v = hasVerbatim ? VERBATIM_PATTERN.exec(scanText) : null;
            const m = c && (!v || c.index <= v.index) ? c : v;
            if (!m) break;
            spans.push(m);
            from = m.index + Math.max(m[0].length, 1);
        }
        for (const m of spans) {
            allMatches.push({
                start: m.index,
                end: m.index + m[0].length,
                object: {
                    // =text= is verbatim and ~text~ is code in org-mode
                    type: scanText[m.index] === '=' ? 'verbatim' : 'code',
                    range: { start: m.index, end: m.index + m[0].length },
                    postBlank: 0,
                    properties: { value: emphContent(m) },
                } as OrgObject,
            });
        }
    }

    // Emacs-style command markup: `command'
    if (text.includes('`') && text.includes("'")) {
        collectMatches(COMMAND_PATTERN, (m) => ({
            type: 'command' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { value: m[1] },
        }));
    }

    // LaTeX math (higher priority, check first)
    if (text.includes('$') || text.includes('\\')) {
        // Display math first ($$...$$ or \[...\]) - has higher priority
        collectMatches(DISPLAY_MATH_PATTERN, (m) => {
            // m[1] is from $$...$$ pattern, m[2] is from \[...\] pattern
            const content = m[1] || m[2];
            const isDoubleDollar = m[0].startsWith('$$');
            return {
                type: 'latex-fragment' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    value: m[0],
                    fragmentType: 'display-math' as const,
                },
            };
        });

        // Inline math ($...$ or \(...\))
        collectMatches(INLINE_MATH_PATTERN, (m) => {
            // m[1] is from $...$ pattern, m[2] is from \(...\) pattern
            const content = m[1] || m[2];
            return {
                type: 'latex-fragment' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    value: m[0],
                    fragmentType: 'inline-math' as const,
                },
            };
        });

        // Line breaks (\\)
        collectMatches(LINE_BREAK_PATTERN, (m) => ({
            type: 'line-break' as const,
            range: { start: m.index!, end: m.index! + 2 }, // Only the \\ part, not trailing whitespace
            postBlank: 0,
        }));

        // LaTeX commands: \ref{}, \cite{}, \eqref{}, \label{}, \pageref{}, \autoref{}, etc.
        // Also handles entity forms like \alpha{} (empty braces)
        collectMatches(LATEX_COMMAND_PATTERN, (m) => {
            const cmdName = m[1];
            const arg = m[2];
            // Check for entity with empty braces: \alpha{}, \rightarrow{}
            if (arg === '') {
                const entity = getEntity(cmdName);
                if (entity) {
                    return {
                        type: 'entity' as const,
                        range: { start: m.index!, end: m.index! + m[0].length },
                        postBlank: 0,
                        properties: {
                            name: cmdName,
                            usesBrackets: true,
                            latex: entity.latex,
                            html: entity.html,
                            utf8: entity.utf8,
                        },
                    } as EntityObject;
                }
            }
            return {
                type: 'latex-fragment' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    value: m[0],
                    fragmentType: 'command' as const,
                },
            };
        });

        // Standalone LaTeX commands: \noindent, \newpage, \clearpage, \bigskip, etc.
        // Check if it's an org entity (\alpha, \rightarrow) and emit entity object instead
        collectMatches(LATEX_STANDALONE_COMMAND_PATTERN, (m) => {
            const cmdName = m[1];
            const entity = getEntity(cmdName);
            if (entity) {
                return {
                    type: 'entity' as const,
                    range: { start: m.index!, end: m.index! + m[0].length },
                    postBlank: 0,
                    properties: {
                        name: cmdName,
                        usesBrackets: false,
                        latex: entity.latex,
                        html: entity.html,
                        utf8: entity.utf8,
                    },
                } as EntityObject;
            }
            return {
                type: 'latex-fragment' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    value: m[0],
                    fragmentType: 'command' as const,
                },
            };
        });
    }

    // Macros: {{{macro(args)}}}
    if (text.includes('{{{')) {
        collectMatches(MACRO_PATTERN, (m) => {
            const key = m[1];
            const argsStr = m[2] || '';
            const args = argsStr ? argsStr.split(',').map(a => a.trim()) : [];
            return {
                type: 'macro' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    key,
                    args,
                    value: m[0],
                },
            };
        });
    }

    // Export snippets: @@backend:value@@
    if (text.includes('@@')) {
        collectMatches(EXPORT_SNIPPET_PATTERN, (m) => ({
            type: 'export-snippet' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: {
                backend: m[1],
                value: m[2],
            },
        }));
    }

    // Footnote references: [fn:label] or [fn:label:definition] or [fn::definition]
    if (text.includes('[fn:')) {
        collectMatches(FOOTNOTE_REF_PATTERN, (m) => {
            const label = m[1] || undefined;
            const inlineContent = m[2] || undefined;

            // Determine if this is an inline footnote
            const isInline = inlineContent !== undefined && inlineContent.length > 0;

            const obj: any = {
                type: 'footnote-reference' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    label: label || undefined,
                    referenceType: isInline ? 'inline' : 'standard',
                },
            };

            // For inline footnotes, parse the content as children
            if (isInline) {
                obj.children = [createPlainText(inlineContent, m.index! + 4 + (label?.length || 0) + 1, m.index! + m[0].length - 1)];
            }

            return obj;
        });
    }

    // Org-cite citations: [cite:@key], [cite/style:@key], [cite/style/variant:@key],
    // and the rich form [cite/style/variant:common-prefix; pre @key post; ...; common-suffix]
    if (text.includes('[cite')) {
        collectMatches(ORG_CITE_PATTERN, (m) => {
            const styleRaw = m[1] || undefined;  // e.g., 't', 'a/c', 'bare-caps'
            const content = m[2];

            // Split style/variant. Org-cite separates the base style from variants
            // with '/', and combined variants may use '-' (e.g., bare-caps) or 'cf'.
            // Note: an empty first segment (from a leading '/', e.g. [cite//c:@k])
            // means the default style with the listed variant(s).
            let style = 'default';
            let variants: string[] = [];
            if (styleRaw) {
                const parts = styleRaw.split('/');
                style = parts[0] || 'default';
                variants = parts.slice(1).filter(p => p.length > 0);
            }

            // Parse common prefix / per-key prefix-suffix / common suffix.
            // Format: "common-prefix; pre1 @key1 post1; pre2 @key2 post2; common-suffix"
            // Only segments containing '@' are key segments; segments before the
            // first key segment are common prefix, segments after the last are common suffix.
            const segments = content.split(';').map(s => s);
            const keyIndices: number[] = [];
            segments.forEach((seg, i) => { if (seg.includes('@')) keyIndices.push(i); });

            let commonPrefix: string | undefined;
            let commonSuffix: string | undefined;
            const references: { key: string; prefix?: string; suffix?: string }[] = [];
            const keys: string[] = [];

            if (keyIndices.length === 0) {
                // No '@' found - treat content as a single bare key (lenient fallback).
                const trimmed = content.trim();
                if (trimmed) {
                    references.push({ key: trimmed });
                    keys.push(trimmed);
                }
            } else {
                const firstKeyIdx = keyIndices[0];
                const lastKeyIdx = keyIndices[keyIndices.length - 1];
                if (firstKeyIdx > 0) {
                    commonPrefix = segments.slice(0, firstKeyIdx).join(';').trim() || undefined;
                }
                if (lastKeyIdx < segments.length - 1) {
                    commonSuffix = segments.slice(lastKeyIdx + 1).join(';').trim() || undefined;
                }
                for (const i of keyIndices) {
                    const seg = segments[i];
                    const keyMatch = seg.match(/@([a-zA-Z0-9_][a-zA-Z0-9_.:/+-]*)/);
                    if (!keyMatch) continue;
                    const key = keyMatch[1];
                    const at = seg.indexOf(keyMatch[0]);
                    const pre = seg.slice(0, at).trim() || undefined;
                    const post = seg.slice(at + keyMatch[0].length).trim() || undefined;
                    references.push({ key, prefix: pre, suffix: post });
                    keys.push(key);
                }
            }

            return {
                type: 'citation' as const,
                range: { start: m.index!, end: m.index! + m[0].length },
                postBlank: 0,
                properties: {
                    style,
                    variants,
                    prefix: commonPrefix,
                    suffix: commonSuffix,
                    keys,
                    references,
                    rawValue: m[0],
                },
            };
        });
    }

    // Statistics cookies: [1/3] or [50%]
    // Must check before generic bracket patterns
    collectMatches(STATISTICS_COOKIE_PATTERN, (m) => ({
        type: 'statistics-cookie' as const,
        range: { start: m.index!, end: m.index! + m[0].length },
        postBlank: 0,
        properties: {
            value: m[0],  // Include brackets: [1/3] or [50%]
        },
    }));

    // Targets: <<target>> and <<<radio-target>>>
    if (text.includes('<<')) {
        // Radio targets first (<<<...>>>) since they're longer
        collectMatches(RADIO_TARGET_PATTERN, (m) => ({
            type: 'radio-target' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            children: [createPlainText(m[1], m.index! + 3, m.index! + 3 + m[1].length)],
        }));

        // Regular targets (<<...>>)
        collectMatches(TARGET_PATTERN, (m) => ({
            type: 'target' as const,
            range: { start: m.index!, end: m.index! + m[0].length },
            postBlank: 0,
            properties: { value: m[1] },
        }));
    }

    // If no matches found, return text as single plain text object
    if (allMatches.length === 0) {
        return [createPlainText(text, 0, text.length)];
    }

    // Verbatim/code spans take priority over emphasis (bold, italic,
    // underline, strike-through) when an emphasis match strictly contains a
    // verbatim/code match AND that emphasis is only an artifact of the
    // permissive marker-neighbor PRE/POST rules — i.e. it is wedged between
    // other emphasis markers. This prevents `=foo=/=bar=/=baz=` from being
    // misread as `=foo=` + italic `/=bar=/` + `=baz=` (the spurious italic's
    // outer `/` are flanked by `=`), while preserving genuine emphasis that
    // wraps a verbatim span, e.g. `*=Euler.lean=*` (bold of a code identifier),
    // whose outer markers sit at real boundaries (start/end, whitespace, …).
    const codeRanges = allMatches
        .filter(m => m.object.type === 'verbatim' || m.object.type === 'code')
        .map(m => ({ start: m.start, end: m.end }));
    if (codeRanges.length > 0) {
        const isEmphasis = (t: string) =>
            t === 'italic' || t === 'bold' || t === 'underline' || t === 'strike-through';
        // The emphasis-marker characters the permissive PRE/POST admit as
        // neighbors. An emphasis flanked by one of these was matched only
        // because of that permissiveness and is the spurious case to drop.
        const MARKER_CHARS = new Set(['*', '/', '_', '+', '=', '~']);
        for (let i = allMatches.length - 1; i >= 0; i--) {
            const m = allMatches[i];
            if (!isEmphasis(m.object.type)) continue;
            const before = m.start > 0 ? text[m.start - 1] : '';
            const after = m.end < text.length ? text[m.end] : '';
            const wedgedBetweenMarkers = MARKER_CHARS.has(before) || MARKER_CHARS.has(after);
            if (!wedgedBetweenMarkers) continue;
            for (const r of codeRanges) {
                if (m.start < r.start && m.end > r.end) {
                    allMatches.splice(i, 1);
                    break;
                }
            }
        }
    }

    // Sort by start position
    allMatches.sort((a, b) => a.start - b.start);

    // Build result, filling gaps with plain text
    let pos = 0;
    for (const m of allMatches) {
        // Skip overlapping matches
        if (m.start < pos) continue;

        // Add plain text before this match
        if (m.start > pos) {
            objects.push(createPlainText(text.slice(pos, m.start), pos, m.start));
        }

        objects.push(m.object);
        pos = m.end;
    }

    // Add remaining text
    if (pos < text.length) {
        objects.push(createPlainText(text.slice(pos), pos, text.length));
    }

    return objects;
}

/**
 * Link types written as `type:path` inside a bracketed link, e.g.
 * `[[citep:&key]]` or `[[doi:10.1000/x]]`. Emacs org-ref/scimax inserts
 * citations in exactly this form, so all of its link types have to be
 * recognized here, and the `type:` prefix stripped from the path - otherwise
 * the exporters see a path of `citep:&key` and emit a broken cross-reference.
 */
const PREFIXED_LINK_TYPES = [
    // org-ref citations
    'cite', 'citep', 'citet', 'citenum', 'citeauthor', 'citeyear',
    'citealp', 'citealt', 'Cite', 'Citep', 'Citet', 'Citeauthor', 'Citeyear',
    // cross-references
    'ref', 'eqref', 'pageref', 'nameref', 'autoref', 'cref', 'Cref', 'label',
    // bibliography
    'bibliography', 'bibliographystyle', 'bibstyle',
    // misc
    'doi', 'file',
];

function detectLinkType(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://')) return 'http';
    const colon = path.indexOf(':');
    if (colon > 0) {
        const prefix = path.slice(0, colon);
        if (PREFIXED_LINK_TYPES.includes(prefix)) return prefix;
    }
    if (path.startsWith('#')) return 'custom-id';
    if (path.startsWith('*')) return 'headline';
    if (path.match(/^\.\//)) return 'file';
    return 'fuzzy';
}

/**
 * Strip the `type:` prefix from a bracketed link path for the types that carry
 * one (`[[cite:&key]]` -> path `&key`).
 */
function stripLinkTypePrefix(linkType: string, path: string): string {
    if (PREFIXED_LINK_TYPES.includes(linkType) && path.startsWith(`${linkType}:`)) {
        return path.slice(linkType.length + 1);
    }
    return path;
}

// =============================================================================
// Fast Document Parser
// =============================================================================

interface FastParserState {
    lines: string[];
    lineIndex: number;
    keywords: Record<string, string>;
}

/**
 * Fast export parser - optimized for generating export output
 */
export function parseOrgFast(content: string): OrgDocumentNode {
    const lines = normalizeLineEndings(content).split('\n');
    const state: FastParserState = {
        lines,
        lineIndex: 0,
        keywords: {},
    };

    const doc: OrgDocumentNode = {
        type: 'org-data',
        properties: {},
        keywords: {},
        keywordLists: {},
        children: [],
    };

    // Keywords that can appear multiple times and should be collected as arrays
    const MULTI_VALUE_KEYWORDS = new Set([
        'LATEX_HEADER',
        'LATEX_HEADER_EXTRA',
        'HTML_HEAD',
        'HTML_HEAD_EXTRA',
        'BEAMER_HEADER',
        'MACRO',
    ]);

    // Pre-scan: collect MACRO definitions from ENTIRE document (they can appear anywhere)
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const macroMatch = line.match(/^#\+MACRO:\s*(.*)$/i);
        if (macroMatch) {
            if (!doc.keywordLists['MACRO']) {
                doc.keywordLists['MACRO'] = [];
            }
            doc.keywordLists['MACRO'].push(macroMatch[1]);
        }
    }

    // First pass: extract document keywords from the top
    // Stop when we encounter affiliated keywords (CAPTION, ATTR_*, NAME, etc.)
    // as these should be attached to elements, not treated as document settings
    while (state.lineIndex < lines.length) {
        const line = lines[state.lineIndex];
        const keywordMatch = line.match(/^#\+(\w+):\s*(.*)$/i);
        if (keywordMatch) {
            const key = keywordMatch[1].toUpperCase();
            const value = keywordMatch[2];

            // Check if this is an affiliated keyword - stop document keyword extraction
            if (isAffiliatedKeyword(key)) {
                break;
            }

            if (MULTI_VALUE_KEYWORDS.has(key)) {
                // Collect multi-value keywords into arrays
                if (!doc.keywordLists[key]) {
                    doc.keywordLists[key] = [];
                }
                doc.keywordLists[key].push(value);
            } else {
                state.keywords[key] = value;
                doc.keywords[key] = value;
            }
            state.lineIndex++;
        } else if (line.trim() === '' || line.match(/^#\s/)) {
            state.lineIndex++;
        } else {
            break;
        }
    }

    // Parse preamble (content before first headline)
    const preambleElements = parseSection(state, 0);
    if (preambleElements.length > 0) {
        doc.section = {
            type: 'section',
            range: { start: 0, end: 0 },
            postBlank: 0,
            children: preambleElements,
        };
    }

    // Parse headlines
    while (state.lineIndex < lines.length) {
        const headline = parseHeadline(state);
        if (headline) {
            doc.children.push(headline);
        } else {
            state.lineIndex++;
        }
    }

    return doc;
}

function parseHeadline(state: FastParserState): HeadlineElement | null {
    const line = state.lines[state.lineIndex];
    const match = line.match(/^(\*+)\s+(?:(TODO|DONE|NEXT|WAITING|HOLD|SOMEDAY|CANCELLED|CANCELED)\s+)?(?:\[#([A-Z])\]\s+)?(.+?)(?:\s+:([:\w]+):)?$/);

    if (!match) return null;

    const level = match[1].length;
    const todoKeyword = match[2] || null;
    const priority = match[3] || null;
    let rawTitle = match[4];
    const tagString = match[5];
    const tags = tagString ? tagString.split(':').filter(t => t) : [];

    // Check for COMMENT keyword at start of title
    let commentedp = false;
    const commentMatch = rawTitle.match(/^COMMENT\s+(.*)$/);
    if (commentMatch) {
        commentedp = true;
        rawTitle = commentMatch[1];
    }

    const startLine = state.lineIndex;
    state.lineIndex++;

    // Check for planning line immediately after headline
    let planning: PlanningElement | undefined;
    if (state.lineIndex < state.lines.length) {
        const planningLine = state.lines[state.lineIndex];
        if (RE_PLANNING_LINE.test(planningLine)) {
            const parsed = parsePlanningLine(planningLine);
            if (parsed) {
                planning = parsed;
                state.lineIndex++;
            }
        }
    }

    // Find the end of this headline's content
    let endLine = state.lineIndex;
    while (endLine < state.lines.length) {
        const nextLine = state.lines[endLine];
        const headlineMatch = nextLine.match(/^(\*+)\s+/);
        if (headlineMatch && headlineMatch[1].length <= level) {
            break;
        }
        endLine++;
    }

    // Parse section content
    const sectionElements = parseSection(state, level);

    // Extract property drawer (if any) into headline.propertiesDrawer
    let propertiesDrawer: Record<string, string> | undefined;
    const drawerEl = sectionElements.find(el => el.type === 'property-drawer') as
        | (OrgElement & { children?: Array<{ key: string; value: string }> })
        | undefined;
    if (drawerEl) {
        propertiesDrawer = {};
        for (const child of drawerEl.children || []) {
            if (child.key) {
                propertiesDrawer[child.key] = child.value;
            }
        }
    }

    // Parse child headlines
    const children: HeadlineElement[] = [];
    while (state.lineIndex < endLine) {
        const child = parseHeadline(state);
        if (child) {
            children.push(child);
        } else {
            // If parseHeadline returns null, advance to avoid infinite loop
            state.lineIndex++;
        }
    }

    const headline: HeadlineElement = {
        type: 'headline',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            level,
            rawValue: rawTitle,
            title: parseObjectsFast(rawTitle),
            todoKeyword: todoKeyword || undefined,
            todoType: todoKeyword ? (todoKeyword === 'DONE' || todoKeyword === 'CANCELLED' || todoKeyword === 'CANCELED' ? 'done' : 'todo') : undefined,
            priority: priority || undefined,
            tags,
            archivedp: tags.includes('ARCHIVE'),
            commentedp,
            footnoteSection: false,
            lineNumber: startLine + 1,
            // As parseOrg does, so the heading's HTML id is its CUSTOM_ID and
            // [[#custom-id]] links reach it.
            customId: propertiesDrawer?.CUSTOM_ID || undefined,
        },
        planning,
        propertiesDrawer,
        section: sectionElements.length > 0 ? {
            type: 'section',
            range: { start: 0, end: 0 },
            postBlank: 0,
            children: sectionElements,
        } : undefined,
        children,
    };

    return headline;
}

/**
 * Set of keywords that should be affiliated with the next element
 */
const AFFILIATED_KEYWORD_NAMES = new Set([
    'CAPTION',
    'DATA',
    'HEADER',
    'HEADERS',
    'LABEL',
    'NAME',
    'PLOT',
    'RESNAME',
    'RESULT',
    'RESULTS',
    'SOURCE',
    'SRCNAME',
    'TBLNAME',
]);

/**
 * Check if a keyword should be affiliated with the next element
 */
function isAffiliatedKeyword(key: string): boolean {
    const upperKey = key.toUpperCase();
    return AFFILIATED_KEYWORD_NAMES.has(upperKey) || upperKey.startsWith('ATTR_');
}

/**
 * Collect affiliated keyword into the accumulated object
 */
function collectAffiliatedKeyword(
    affiliated: AffiliatedKeywords,
    key: string,
    value: string
): void {
    const upperKey = key.toUpperCase();

    // Check for ATTR_* keywords
    if (upperKey.startsWith('ATTR_')) {
        const backend = upperKey.slice(5).toLowerCase();
        const attrs = parseColonAttributes(value);
        affiliated.attr[backend] = { ...affiliated.attr[backend], ...attrs };
        return;
    }

    switch (upperKey) {
        case 'CAPTION': {
            const captionResult = parseCaption(value);
            // Multiple consecutive #+CAPTION: lines are concatenated into one
            // caption (this parser collects forward, so append).
            affiliated.caption = mergeCaptions(affiliated.caption, captionResult.caption);
            if (captionResult.inlineLabel && !affiliated.name) {
                affiliated.name = captionResult.inlineLabel;
            }
            break;
        }
        case 'NAME':
        case 'LABEL':
        case 'SRCNAME':
        case 'TBLNAME':
        case 'RESNAME':
            affiliated.name = value;
            break;
        case 'RESULTS':
        case 'RESULT':
            affiliated.results = value;
            break;
        case 'HEADER':
        case 'HEADERS':
            if (!affiliated.header) {
                affiliated.header = [];
            }
            affiliated.header.push(value);
            break;
        case 'PLOT':
            affiliated.plot = value;
            break;
    }
}

function parseSection(state: FastParserState, parentLevel: number): OrgElement[] {
    const elements: OrgElement[] = [];
    let pendingAffiliated: AffiliatedKeywords | null = null;

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];

        // Check for any headline - we stop at headlines and let the caller handle them
        const headlineMatch = line.match(/^(\*+)\s+/);
        if (headlineMatch) {
            // Stop at headlines at same level or lower (fewer or equal asterisks)
            // Also stop at child headlines (more asterisks) - they're parsed separately
            if (headlineMatch[1].length <= parentLevel || parentLevel === 0) {
                break;
            }
            // Child headline - stop section parsing, let parseHeadline handle it
            break;
        }

        // Try to parse different element types
        const startLine = state.lineIndex;
        const element = parseElement(state);
        if (element) {
            if (element.sourceLine === undefined) {
                element.sourceLine = startLine + 1;
            }
            // Check if this is an affiliated keyword that should attach to the next element
            if (element.type === 'keyword') {
                const kw = element as KeywordElement;
                if (isAffiliatedKeyword(kw.properties.key)) {
                    // Start or continue collecting affiliated keywords
                    if (!pendingAffiliated) {
                        pendingAffiliated = { attr: {} };
                    }
                    collectAffiliatedKeyword(pendingAffiliated, kw.properties.key, kw.properties.value);
                    // Don't add this keyword to elements - it will be attached to next element
                    continue;
                }
            }

            // Attach any pending affiliated keywords to this element
            if (pendingAffiliated) {
                (element as any).affiliated = pendingAffiliated;
                pendingAffiliated = null;
            }

            elements.push(element);
        } else {
            // Empty line or unparseable - reset affiliated keywords
            pendingAffiliated = null;
            state.lineIndex++;
        }
    }

    return elements;
}

function parseElement(state: FastParserState): OrgElement | null {
    const line = state.lines[state.lineIndex];

    // Empty line
    if (line.trim() === '') {
        return null;
    }

    // Keyword
    const keywordMatch = line.match(/^#\+(\w+):\s*(.*)$/i);
    if (keywordMatch && !keywordMatch[1].toUpperCase().startsWith('BEGIN')) {
        state.lineIndex++;
        return {
            type: 'keyword',
            range: { start: 0, end: 0 },
            postBlank: 0,
            properties: {
                key: keywordMatch[1].toUpperCase(),
                value: keywordMatch[2],
            },
        } as KeywordElement;
    }

    // Source block
    if (line.match(/^#\+BEGIN_SRC\s*/i)) {
        return parseSrcBlock(state);
    }

    // Example block
    if (line.match(/^#\+BEGIN_EXAMPLE/i)) {
        return parseSimpleBlock(state, 'example-block', 'EXAMPLE');
    }

    // Quote block
    if (line.match(/^#\+BEGIN_QUOTE/i)) {
        return parseSimpleBlock(state, 'quote-block', 'QUOTE');
    }

    // Verse block
    if (line.match(/^#\+BEGIN_VERSE/i)) {
        return parseSimpleBlock(state, 'verse-block', 'VERSE');
    }

    // Center block
    if (line.match(/^#\+BEGIN_CENTER/i)) {
        return parseSimpleBlock(state, 'center-block', 'CENTER');
    }

    // Comment block
    if (line.match(/^#\+BEGIN_COMMENT/i)) {
        return parseSimpleBlock(state, 'comment-block', 'COMMENT');
    }

    // Verbatim block. Not a standard org block, but the name strongly implies
    // literal preformatted text, so treat it like an example block: keep the
    // content raw (unparsed, unescaped) and export it inside a verbatim
    // environment. Must come before the generic special-block handler below.
    if (line.match(/^#\+BEGIN_VERBATIM\b/i)) {
        return parseSimpleBlock(state, 'example-block', 'VERBATIM');
    }

    // Export block
    if (line.match(/^#\+BEGIN_EXPORT\s+(\w+)/i)) {
        return parseExportBlock(state);
    }

    // Generic special block: any other #+BEGIN_<name> ... #+END_<name>. Without
    // this, an unknown block falls through to parseParagraph and its delimiter
    // lines and content get flattened into a paragraph.
    const specialBlockMatch = line.match(/^#\+BEGIN_([A-Za-z][\w-]*)/i);
    if (specialBlockMatch) {
        return parseSpecialBlockFast(state, specialBlockMatch[1]);
    }

    // LaTeX environment: \begin{...}...\end{...}
    const latexEnvMatch = line.match(/^\\begin\{([a-zA-Z*]+)\}/);
    if (latexEnvMatch) {
        return parseLatexEnvironment(state, latexEnvMatch[1]);
    }

    // Table
    if (line.match(/^\s*\|/)) {
        return parseTable(state);
    }

    // List item
    if (line.match(/^\s*[-+*]\s+/) || line.match(/^\s*\d+[.)]\s+/)) {
        return parseList(state);
    }

    // Property drawer (may be indented under headlines)
    if (line.match(/^\s*:PROPERTIES:\s*$/i)) {
        return parsePropertyDrawer(state);
    }

    // Regular drawer (but not :END: which closes drawers/blocks)
    if (line.match(/^\s*:(\w+):\s*$/) && !line.match(/^\s*:END:/i)) {
        return parseDrawer(state);
    }

    // Horizontal rule
    if (line.match(/^-{5,}\s*$/)) {
        state.lineIndex++;
        return {
            type: 'horizontal-rule',
            range: { start: 0, end: 0 },
            postBlank: 0,
        };
    }

    // Fixed width
    if (line.match(/^:\s/)) {
        return parseFixedWidth(state);
    }

    // Comment
    if (line.match(/^#\s/) || line === '#') {
        state.lineIndex++;
        return {
            type: 'comment',
            range: { start: 0, end: 0 },
            postBlank: 0,
            properties: { value: line.slice(2) || '' },
        } as CommentElement;
    }

    // Results block
    if (line.match(/^#\+RESULTS:/i)) {
        return parseResults(state);
    }

    // Footnote definition: [fn:label] content
    const footnoteMatch = line.match(/^\[fn:([a-zA-Z0-9_-]+)\]\s*(.*)/);
    if (footnoteMatch) {
        return parseFootnoteDefinition(state);
    }

    // Paragraph (default)
    return parseParagraph(state);
}

function parseSrcBlock(state: FastParserState): SrcBlockElement | null {
    const startLine = state.lines[state.lineIndex];
    const match = startLine.match(/^#\+BEGIN_SRC\s*(\S*)\s*(.*)?$/i);
    if (!match) return null;

    const language = match[1] || '';
    const parameters = match[2] || '';

    state.lineIndex++;
    const codeLines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (line.match(/^#\+END_SRC/i)) {
            state.lineIndex++;
            break;
        }
        codeLines.push(line);
        state.lineIndex++;
    }

    return {
        type: 'src-block',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            language,
            value: unescapeOrgCode(codeLines.join('\n')),
            parameters,
            headers: {},
            lineNumber: 0,
            endLineNumber: 0,
            preserveIndent: false,
        },
    } as SrcBlockElement;
}

function parseSimpleBlock(state: FastParserState, type: 'example-block' | 'quote-block' | 'verse-block' | 'center-block' | 'comment-block', blockName: string): OrgElement | null {
    state.lineIndex++;
    const contentLines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (line.match(new RegExp(`^#\\+END_${blockName}`, 'i'))) {
            state.lineIndex++;
            break;
        }
        contentLines.push(line);
        state.lineIndex++;
    }

    if (type === 'example-block' || type === 'comment-block') {
        return {
            type,
            range: { start: 0, end: 0 },
            postBlank: 0,
            properties: {
                value: unescapeOrgCode(contentLines.join('\n')),
            },
        } as ExampleBlockElement;
    } else if (type === 'verse-block') {
        // The exporters read the raw text to keep the line breaks
        return {
            type,
            range: { start: 0, end: 0 },
            postBlank: 0,
            properties: {
                value: contentLines.join('\n'),
            },
        } as VerseBlockElement;
    } else {
        // Quote/verse/center blocks contain parsed content
        return {
            type: type,
            range: { start: 0, end: 0 },
            postBlank: 0,
            children: contentLines.map(line => ({
                type: 'paragraph' as const,
                range: { start: 0, end: 0 },
                postBlank: 0,
                children: parseObjectsFast(line),
            })),
        } as QuoteBlockElement;
    }
}

/**
 * Parse a generic special block (#+BEGIN_<name> ... #+END_<name>) whose name is
 * not one of the recognized block types. Content is parsed as org (one paragraph
 * per line, matching the quote/verse/center handling), and the block type is
 * preserved so the export backends can emit \begin{<name>} / <div class="<name>">.
 */
function parseSpecialBlockFast(state: FastParserState, blockType: string): OrgElement {
    state.lineIndex++;
    const contentLines: string[] = [];
    const endRe = new RegExp(`^#\\+END_${blockType}\\b`, 'i');

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (endRe.test(line)) {
            state.lineIndex++;
            break;
        }
        contentLines.push(line);
        state.lineIndex++;
    }

    // Group consecutive non-blank lines into paragraphs (split on blank lines)
    // rather than one paragraph per line, so inline objects that span multiple
    // lines (e.g. \(...\) math) are parsed as a whole.
    const paragraphs: OrgElement[] = [];
    let buffer: string[] = [];
    const flush = () => {
        if (buffer.length === 0) return;
        paragraphs.push({
            type: 'paragraph' as const,
            range: { start: 0, end: 0 },
            postBlank: 0,
            children: parseObjectsFast(buffer.join('\n')),
        } as OrgElement);
        buffer = [];
    };
    for (const line of contentLines) {
        if (line.trim() === '') {
            flush();
        } else {
            buffer.push(line);
        }
    }
    flush();

    return {
        type: 'special-block',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { blockType },
        children: paragraphs,
    } as OrgElement;
}

function parseExportBlock(state: FastParserState): OrgElement | null {
    const startLine = state.lines[state.lineIndex];
    const match = startLine.match(/^#\+BEGIN_EXPORT\s+(\w+)/i);
    if (!match) return null;

    const backend = match[1].toLowerCase();
    state.lineIndex++;
    const contentLines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (line.match(/^#\+END_EXPORT/i)) {
            state.lineIndex++;
            break;
        }
        contentLines.push(line);
        state.lineIndex++;
    }

    return {
        type: 'export-block',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            backend,
            value: unescapeOrgCode(contentLines.join('\n')),
        },
    } as ExportBlockElement;
}

function parseLatexEnvironment(state: FastParserState, envName: string): LatexEnvironmentElement {
    const contentLines: string[] = [];
    const endPattern = new RegExp(`^\\\\end\\{${envName.replace('*', '\\*')}\\}`);

    // Collect all lines including \begin and \end
    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        contentLines.push(line);
        state.lineIndex++;

        if (endPattern.test(line)) {
            break;
        }
    }

    return {
        type: 'latex-environment',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            name: envName,
            value: contentLines.join('\n'),
        },
    };
}

function parseTable(state: FastParserState): TableElement {
    const rows: TableRowElement[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (!line.match(/^\s*\|/)) break;

        if (line.match(/^\s*\|[-+]+\|?\s*$/)) {
            // Separator row
            rows.push({
                type: 'table-row',
                range: { start: 0, end: 0 },
                postBlank: 0,
                properties: { rowType: 'rule' },
                children: [],
            });
        } else {
            // Data row
            const cells: TableCellObject[] = line.split('|').slice(1, -1).map(cell => ({
                type: 'table-cell' as const,
                range: { start: 0, end: 0 } as OrgRange,
                postBlank: 0,
                properties: { value: cell.trim() },
                children: parseObjectsFast(cell.trim()),
            }));
            rows.push({
                type: 'table-row',
                range: { start: 0, end: 0 },
                postBlank: 0,
                properties: { rowType: 'standard' },
                children: cells,
            });
        }
        state.lineIndex++;
    }

    return {
        type: 'table',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { tableType: 'org' },
        children: rows,
    };
}

function parseList(state: FastParserState): PlainListElement {
    const items: ItemElement[] = [];
    const firstLine = state.lines[state.lineIndex];
    // Org: a list is descriptive when its first item is an unordered bullet
    // whose text has the form `TAG :: DESCRIPTION`.
    const listType: 'ordered' | 'unordered' | 'descriptive' =
        firstLine.match(/^\s*\d+[.)]/) ? 'ordered'
        : firstLine.match(/^\s*[-+*]\s+(?:\[[ Xx-]\]\s+)?.*?\s::(?:\s|$)/) ? 'descriptive'
        : 'unordered';
    const baseIndent = firstLine.match(/^(\s*)/)?.[1].length || 0;

    let currentItem: ItemElement | null = null;
    const pendingContent: string[] = [];

    // Convert any accumulated continuation prose into a paragraph child on the
    // current item. Continuation lines (wrapped text beyond the bullet) must be
    // collected here, otherwise multi-line items get truncated to their first
    // physical line on export.
    const flushParagraph = () => {
        if (!currentItem) return;
        const content = pendingContent.join('\n').trim();
        pendingContent.length = 0;
        if (content) {
            currentItem.children.push({
                type: 'paragraph',
                range: { start: 0, end: 0 },
                postBlank: 0,
                children: parseObjectsFast(content),
            });
        }
    };

    const flushItem = () => {
        if (!currentItem) return;
        flushParagraph();
        if (currentItem.children.length === 0) {
            // Preserve an empty paragraph for empty items (matches prior behavior).
            currentItem.children.push({
                type: 'paragraph',
                range: { start: 0, end: 0 },
                postBlank: 0,
                children: parseObjectsFast(''),
            });
        }
        items.push(currentItem);
        currentItem = null;
    };

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        const indent = line.match(/^(\s*)/)?.[1].length || 0;

        // Blank lines are skipped; a following less-indented line terminates the list.
        if (line.trim() === '') {
            state.lineIndex++;
            continue;
        }

        // Stop at headlines (unindented asterisks followed by space are headlines, not list items)
        if (line.match(/^\*+\s+/)) break;

        if (indent < baseIndent) break;

        const itemMatch = line.match(/^(\s*)([-+*]|\d+[.)])\s+(?:\[([ Xx-])\]\s+)?(.*)$/);
        if (itemMatch && indent === baseIndent) {
            // Start a new item at the list's base indentation.
            flushItem();
            const checkbox = itemMatch[3] ? (itemMatch[3] === 'X' || itemMatch[3] === 'x' ? 'on' : itemMatch[3] === '-' ? 'trans' : 'off') as 'on' | 'off' | 'trans' : undefined;
            let itemText = itemMatch[4];
            let tag: ItemElement['properties']['tag'];
            if (listType === 'descriptive') {
                const tagMatch = itemText.match(/^(.*?)\s+::(?:\s+|$)(.*)$/);
                if (tagMatch) {
                    tag = parseObjectsFast(tagMatch[1].trim());
                    itemText = tagMatch[2];
                }
            }
            currentItem = {
                type: 'item',
                range: { start: 0, end: 0 },
                postBlank: 0,
                properties: {
                    bullet: itemMatch[2],
                    counter: undefined,
                    checkbox,
                    tag,
                },
                children: [],
            };
            pendingContent.push(itemText);
            state.lineIndex++;
        } else if (indent > baseIndent && currentItem) {
            // Content indented past the bullet belongs to the current item: a
            // nested list, a table, or wrapped continuation prose.
            if (line.match(/^\s*\|/)) {
                // Table nested in the item: emit any pending prose first, then
                // parse the table block (otherwise its rows leak into the
                // paragraph as literal | text on export).
                flushParagraph();
                currentItem.children.push(parseTable(state));
            } else if (line.match(/^\s*([-+*]|\d+[.)])\s+/)) {
                // Nested list: emit any pending prose first, then recurse.
                flushParagraph();
                currentItem.children.push(parseList(state));
            } else {
                pendingContent.push(line.trim());
                state.lineIndex++;
            }
        } else {
            break;
        }
    }

    flushItem();

    return {
        type: 'plain-list',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { listType },
        children: items,
    };
}

function parsePropertyDrawer(state: FastParserState): OrgElement {
    const properties: Record<string, string> = {};
    state.lineIndex++;

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (line.match(/^\s*:END:\s*$/i)) {
            state.lineIndex++;
            break;
        }
        const propMatch = line.match(/^\s*:(\w+):\s*(.*)$/);
        if (propMatch) {
            properties[propMatch[1].toUpperCase()] = propMatch[2];
        }
        state.lineIndex++;
    }

    return {
        type: 'property-drawer',
        range: { start: 0, end: 0 },
        postBlank: 0,
        children: Object.entries(properties).map(([key, value]) => ({
            type: 'node-property' as const,
            range: { start: 0, end: 0 } as OrgRange,
            postBlank: 0,
            key,
            value,
        })),
    };
}

function parseDrawer(state: FastParserState): OrgElement {
    const startLine = state.lines[state.lineIndex];
    const nameMatch = startLine.match(/^\s*:(\w+):/);
    const name = nameMatch ? nameMatch[1] : 'DRAWER';

    state.lineIndex++;
    const contentLines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (line.match(/^\s*:END:\s*$/i)) {
            state.lineIndex++;
            break;
        }
        contentLines.push(line);
        state.lineIndex++;
    }

    return {
        type: 'drawer',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { name },
        children: contentLines.map(line => ({
            type: 'paragraph' as const,
            range: { start: 0, end: 0 },
            postBlank: 0,
            children: parseObjectsFast(line),
        })),
    } as DrawerElement;
}

function parseFixedWidth(state: FastParserState): OrgElement {
    const lines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];
        if (!line.match(/^:\s?/)) break;
        lines.push(line.slice(2) || '');
        state.lineIndex++;
    }

    return {
        type: 'fixed-width',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { value: lines.join('\n') },
    } as FixedWidthElement;
}

function parseResults(state: FastParserState): OrgElement {
    state.lineIndex++;
    const contentLines: string[] = [];

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];

        // Results can be: colon-prefixed lines, a drawer, or until blank/next element
        if (line.match(/^:\s?/)) {
            contentLines.push(line.slice(2) || '');
            state.lineIndex++;
        } else if (line.match(/^#\+BEGIN_/i)) {
            // Result in a block - skip the whole block
            state.lineIndex++;
            while (state.lineIndex < state.lines.length) {
                if (state.lines[state.lineIndex].match(/^#\+END_/i)) {
                    state.lineIndex++;
                    break;
                }
                contentLines.push(state.lines[state.lineIndex]);
                state.lineIndex++;
            }
        } else if (line.trim() === '' || line.match(/^[*#]/)) {
            break;
        } else {
            contentLines.push(line);
            state.lineIndex++;
        }
    }

    return {
        type: 'fixed-width',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: { value: contentLines.join('\n') },
    } as FixedWidthElement;
}

/**
 * Parse a planning line (SCHEDULED, DEADLINE, CLOSED)
 */
function parsePlanningLine(line: string): PlanningElement | null {
    const props: PlanningElement['properties'] = {};

    // Parse SCHEDULED
    const scheduledMatch = line.match(RE_SCHEDULED);
    if (scheduledMatch) {
        props.scheduled = parseTimestampString(scheduledMatch[1]);
    }

    // Parse DEADLINE
    const deadlineMatch = line.match(RE_DEADLINE);
    if (deadlineMatch) {
        props.deadline = parseTimestampString(deadlineMatch[1]);
    }

    // Parse CLOSED
    const closedMatch = line.match(RE_CLOSED);
    if (closedMatch) {
        props.closed = parseTimestampString(closedMatch[1]);
    }

    // Return null if no planning info found
    if (!props.scheduled && !props.deadline && !props.closed) {
        return null;
    }

    return {
        type: 'planning',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: props,
    };
}

/**
 * Parse a timestamp string into a TimestampObject
 */
function parseTimestampString(ts: string): TimestampObject | undefined {
    if (!ts) return undefined;

    const isActive = ts.startsWith('<');
    // Match: <2024-01-15 Mon 10:00-11:00 +1w>
    const match = ts.match(/^[<[](\d{4})-(\d{2})-(\d{2})(?:\s+\w+)?(?:\s+(\d{2}):(\d{2}))?(?:-(\d{2}):(\d{2}))?(?:\s+([.+]+\d+[hdwmy]))?[>\]]/);

    if (!match) return undefined;

    const yearStart = parseInt(match[1], 10);
    const monthStart = parseInt(match[2], 10);
    const dayStart = parseInt(match[3], 10);
    const hourStart = match[4] ? parseInt(match[4], 10) : undefined;
    const minuteStart = match[5] ? parseInt(match[5], 10) : undefined;
    const hourEnd = match[6] ? parseInt(match[6], 10) : undefined;
    const minuteEnd = match[7] ? parseInt(match[7], 10) : undefined;
    const repeater = match[8] || undefined;

    return {
        type: 'timestamp',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            timestampType: isActive ? 'active' : 'inactive',
            rawValue: ts,
            yearStart,
            monthStart,
            dayStart,
            hourStart,
            minuteStart,
            hourEnd,
            minuteEnd,
            repeaterType: repeater ? (repeater.startsWith('.+') ? '.+' : repeater.startsWith('++') ? '++' : '+') as '+' | '++' | '.+' : undefined,
            repeaterValue: repeater ? parseInt(repeater.replace(/^[.+]+/, ''), 10) : undefined,
            repeaterUnit: repeater ? repeater.slice(-1) as 'h' | 'd' | 'w' | 'm' | 'y' : undefined,
        },
    };
}

function parseFootnoteDefinition(state: FastParserState): FootnoteDefinitionElement | null {
    const line = state.lines[state.lineIndex];
    const match = line.match(/^\[fn:([a-zA-Z0-9_-]+)\]\s*(.*)/);
    if (!match) return null;

    const label = match[1];
    const firstLineContent = match[2] || '';
    state.lineIndex++;

    // Collect continuation lines (indented or blank lines followed by indented)
    const contentLines: string[] = [firstLineContent];
    while (state.lineIndex < state.lines.length) {
        const nextLine = state.lines[state.lineIndex];

        // Stop at blank line followed by non-indented content
        if (nextLine.trim() === '') {
            // Look ahead to see if there's more indented content
            if (state.lineIndex + 1 < state.lines.length) {
                const afterBlank = state.lines[state.lineIndex + 1];
                if (!afterBlank.match(/^\s+/)) {
                    break;
                }
            } else {
                break;
            }
            contentLines.push('');
            state.lineIndex++;
        } else if (nextLine.match(/^\s+/)) {
            // Indented continuation line
            contentLines.push(nextLine.trim());
            state.lineIndex++;
        } else {
            // Non-indented, non-empty line - end of footnote
            break;
        }
    }

    const content = contentLines.join(' ').trim();

    // Create a paragraph element containing the footnote content
    const paragraph: ParagraphElement = {
        type: 'paragraph',
        range: { start: 0, end: 0 },
        postBlank: 0,
        children: parseObjectsFast(content),
    };

    return {
        type: 'footnote-definition',
        range: { start: 0, end: 0 },
        postBlank: 0,
        properties: {
            label,
        },
        children: [paragraph],
    } as FootnoteDefinitionElement;
}

function parseParagraph(state: FastParserState): ParagraphElement | null {
    const lines: string[] = [];
    // Track open \[...\] display math so its content (which may contain
    // lines starting with `|` or other paragraph-breaking characters) is
    // kept inside the same paragraph and parsed as one math fragment.
    let inDisplayMath = false;

    while (state.lineIndex < state.lines.length) {
        const line = state.lines[state.lineIndex];

        if (!inDisplayMath) {
            // End of paragraph conditions
            if (line.trim() === '') break;
            if (line.match(/^(\*+\s|[#:|-])/)) break;
            if (line.match(/^\s*[-+*]\s+/) || line.match(/^\s*\d+[.)]\s+/)) break;
            // Stop at LaTeX environments
            if (line.match(/^\\begin\{/)) break;
        }

        // Track \[ ... \] spans across lines so paragraph-break rules are
        // suspended until the math closes. Count balance per line in case
        // a single line opens and closes.
        const opens = (line.match(/\\\[/g) || []).length;
        const closes = (line.match(/\\\]/g) || []).length;
        if (inDisplayMath) {
            if (closes > opens) inDisplayMath = false;
        } else if (opens > closes) {
            inDisplayMath = true;
        }

        lines.push(line);
        state.lineIndex++;
    }

    // If no lines were consumed, return null to signal no paragraph was found
    // This prevents infinite loops when we encounter lines that can't be parsed as paragraphs
    if (lines.length === 0) {
        return null;
    }

    const text = lines.join('\n');

    return {
        type: 'paragraph',
        range: { start: 0, end: 0 },
        postBlank: 0,
        children: parseObjectsFast(text),
    };
}
