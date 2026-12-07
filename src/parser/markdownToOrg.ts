/**
 * Markdown to org-mode conversion.
 *
 * Converts CommonMark / GitHub-flavoured Markdown (plus the common Pandoc,
 * Quarto and Obsidian extensions) to org-mode text:
 *
 *   Markdown                          org
 *   --------------------------------  ---------------------------------------
 *   YAML front matter                 #+TITLE, #+AUTHOR, #+DATE, #+FILETAGS ...
 *   # Heading {#id}                   * Heading  (+ :CUSTOM_ID: id)
 *   ## TODO [#A] Task #tag            ** TODO [#A] Task :tag:  (+ planning line)
 *   **bold** *italic* ~~strike~~      *bold* /italic/ +strike+
 *   `code`                            ~code~
 *   [text](url) ![alt](img.png)       [[url][text]]  [[./img.png]]
 *   [text](#heading-slug)             [[*Heading][text]]
 *   [^1] / [^1]: note                 [fn:1] / [fn:1] note
 *   [@key; @other] (Pandoc)           cite:&key;&other  (or [cite:@key;@other])
 *   $x$  $$x$$                        \(x\)  \[x\]
 *   ```python                         #+BEGIN_SRC python
 *   > quote   > [!NOTE]   ::: note    #+BEGIN_QUOTE  #+BEGIN_NOTE  #+BEGIN_NOTE
 *   - [x] item / 1. item              - [X] item / 1. item
 *   GFM pipe tables                   org tables (aligned)
 *   ---                               -----
 *   <div>html</div>                   #+BEGIN_EXPORT html
 *   <!-- comment -->                  # comment
 *
 * Pure: no vscode imports, so the CLI can use it.
 */

import * as yaml from 'js-yaml';
import { alignTablesInText } from '../org/tableCore';
import { markdownTodoKeywords, MarkdownTaskKeywords } from './markdownTasks';

export type CitationSyntax = 'org-ref-v3' | 'org-ref-v2' | 'org-cite';

export interface MarkdownToOrgOptions {
    /** How Pandoc citations ([@key]) are written. Default org-ref-v3. */
    citationSyntax?: CitationSyntax;
    /**
     * When the document has no front-matter title and its only level-1
     * heading is its first block, make that heading #+TITLE and promote the
     * other headings one level (Pandoc's --shift-heading-level-by=-1).
     * Default false.
     */
    titleFromFirstHeading?: boolean;
    /** Rewrite links to local .md files to point at .org files. Default false. */
    rewriteMarkdownLinks?: boolean;
    /** Align the converted tables. Default true. */
    alignTables?: boolean;
}

// ---------------------------------------------------------------------------
// Shared state for one conversion
// ---------------------------------------------------------------------------

interface LinkDef {
    url: string;
    title?: string;
}

interface Ctx {
    opts: Required<MarkdownToOrgOptions>;
    linkDefs: Map<string, LinkDef>;
    /** Markdown heading anchors (GitHub slugs and {#ids}) -> org link target */
    anchors: Map<string, string>;
    keywords: MarkdownTaskKeywords;
    headingShift: number;
    /** Convert bare `@key` to in-text citations (the document has a bibliography). */
    bareCitations: boolean;
}

// ---------------------------------------------------------------------------
// Block-level regexes
// ---------------------------------------------------------------------------

const ATX_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/;
const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE_RE = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/;
const BULLET_RE = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
const QUOTE_RE = /^ {0,3}> ?/;
const TABLE_DELIM_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const LINK_DEF_RE = /^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*$/;
const DIV_OPEN_RE = /^ {0,3}(:{3,})[ \t]*(\{[^}]*\}|[\w-]+)?[ \t]*(.*?)[ \t]*:*[ \t]*$/;
const DIV_CLOSE_RE = /^ {0,3}:{3,}[ \t]*$/;
const MATH_OPEN_RE = /^ {0,3}\$\$/;
const LATEX_ENV_RE = /^ {0,3}\\begin\{([^}]+)\}/;
const HTML_COMMENT_RE = /^ {0,3}<!--/;
const ORG_KEYWORD_RE = /^#\+[A-Za-z_][\w-]*:/;
const PLANNING_RE = /^\s*(?:SCHEDULED|DEADLINE|CLOSED):/;
/** HTML elements that start an HTML block (CommonMark type 6, plus a few type 1). */
const HTML_BLOCK_TAGS = new Set([
    'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption', 'center', 'col',
    'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure',
    'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr',
    'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem', 'nav', 'noframes', 'ol',
    'optgroup', 'option', 'p', 'param', 'section', 'source', 'summary', 'table', 'tbody', 'td', 'tfoot',
    'th', 'thead', 'title', 'tr', 'track', 'ul', 'pre', 'script', 'style', 'textarea', 'video', 'audio',
    'picture', 'svg', 'canvas', 'img',
]);
/** Admonition names that map to org special blocks. */
const ADMONITIONS = new Set([
    'note', 'tip', 'important', 'warning', 'caution', 'danger', 'info', 'hint', 'attention', 'error', 'seealso',
]);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Convert a Markdown document to org-mode text. */
export function markdownToOrg(markdown: string, options: MarkdownToOrgOptions = {}): string {
    const opts: Required<MarkdownToOrgOptions> = {
        citationSyntax: options.citationSyntax ?? 'org-ref-v3',
        titleFromFirstHeading: options.titleFromFirstHeading ?? false,
        rewriteMarkdownLinks: options.rewriteMarkdownLinks ?? false,
        alignTables: options.alignTables ?? true,
    };

    let text = markdown.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const header: string[] = [];
    const trailer: string[] = [];

    // Front matter
    const fm = extractFrontMatter(text);
    let hasTitle = false;
    let hasBibliography = false;
    if (fm) {
        text = fm.body;
        hasTitle = frontMatterToOrg(fm.data, header, trailer, opts);
        hasBibliography = Object.keys(fm.data).some(k => k.toLowerCase() === 'bibliography');
    }

    let lines = text.split('\n');
    const codeMask = fencedCodeMask(lines);

    const ctx: Ctx = {
        opts,
        linkDefs: new Map(),
        anchors: new Map(),
        keywords: markdownTodoKeywords(text),
        headingShift: 0,
        bareCitations: hasBibliography,
    };

    // Link reference definitions are document-wide; collect and drop them.
    lines = lines.filter((line, i) => {
        if (codeMask[i]) return true;
        if (FOOTNOTE_DEF_RE.test(line)) return true;
        const m = LINK_DEF_RE.exec(line);
        if (!m) return true;
        const key = normalizeLabel(m[1]);
        if (!ctx.linkDefs.has(key)) ctx.linkDefs.set(key, { url: m[2], title: m[3] ?? m[4] ?? m[5] });
        return false;
    });

    // Title from a lone first H1
    if (opts.titleFromFirstHeading && !hasTitle) {
        const title = loneFirstH1(lines);
        if (title) {
            lines.splice(title.line, 1);
            header.push(`#+TITLE: ${convertInline(title.text, ctx)}`);
            ctx.headingShift = 1;
        }
    }

    collectAnchors(lines, ctx);

    const body = convertBlocks(lines, ctx, true);

    const out: string[] = [];
    if (header.length) {
        out.push(...header, '');
    }
    out.push(...body);
    if (trailer.length) {
        out.push('', ...trailer);
    }

    let org = collapseBlankLines(out).join('\n').replace(/^\n+/, '').replace(/\n*$/, '\n');
    if (opts.alignTables) {
        org = alignTablesInText(org, 'org').text;
    }
    return org;
}

/** The org file name for a Markdown file name: notes.md -> notes.org. */
export function orgPathForMarkdown(filePath: string): string {
    return /\.(md|markdown|mdown|mkd|qmd|rmd)$/i.test(filePath)
        ? filePath.replace(/\.(md|markdown|mdown|mkd|qmd|rmd)$/i, '.org')
        : filePath + '.org';
}

// ---------------------------------------------------------------------------
// Front matter
// ---------------------------------------------------------------------------

function extractFrontMatter(text: string): { data: Record<string, unknown>; body: string } | null {
    const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
    if (!m) return null;
    let data: unknown;
    try {
        data = yaml.load(m[1]);
    } catch {
        return null;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    return { data: data as Record<string, unknown>, body: text.slice(m[0].length) };
}

function scalarString(v: unknown): string | null {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
    return null;
}

function listOfStrings(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(x => scalarString(x) ?? (x && typeof x === 'object' && 'name' in x ? String((x as { name: unknown }).name) : '')).filter(Boolean);
    const s = scalarString(v);
    return s ? s.split(/\s*,\s*/).filter(Boolean) : [];
}

/** Write front-matter keys as org keywords. Returns true if there was a title. */
function frontMatterToOrg(data: Record<string, unknown>, header: string[], trailer: string[], opts: Required<MarkdownToOrgOptions>): boolean {
    let hasTitle = false;
    for (const [rawKey, value] of Object.entries(data)) {
        const key = rawKey.toLowerCase();
        switch (key) {
            case 'title':
            case 'subtitle': {
                const s = scalarString(value);
                if (s) {
                    header.push(`#+${key.toUpperCase()}: ${convertInline(oneLine(s))}`);
                    if (key === 'title') hasTitle = true;
                }
                break;
            }
            case 'date':
            case 'email':
            case 'language': {
                const s = scalarString(value);
                if (s !== null) header.push(`#+${key.toUpperCase()}: ${oneLine(s)}`);
                break;
            }
            case 'lang': {
                const s = scalarString(value);
                if (s) header.push(`#+LANGUAGE: ${s}`);
                break;
            }
            case 'author':
            case 'authors': {
                const names = listOfStrings(value);
                if (names.length) header.push(`#+AUTHOR: ${names.join(', ')}`);
                break;
            }
            case 'description':
            case 'abstract':
            case 'summary': {
                const s = scalarString(value);
                if (s) header.push(`#+DESCRIPTION: ${oneLine(s)}`);
                break;
            }
            case 'tags':
            case 'categories': {
                const tags = listOfStrings(value).map(t => t.replace(/[^\w@#%-]+/g, '_'));
                if (tags.length) header.push(`#+FILETAGS: :${tags.join(':')}:`);
                break;
            }
            case 'keywords': {
                const kws = listOfStrings(value);
                if (kws.length) header.push(`#+KEYWORDS: ${kws.join(', ')}`);
                break;
            }
            case 'bibliography': {
                const files = listOfStrings(value);
                if (files.length) {
                    if (opts.citationSyntax === 'org-cite') {
                        for (const f of files) header.push(`#+BIBLIOGRAPHY: ${f}`);
                        trailer.push('#+PRINT_BIBLIOGRAPHY:');
                    } else {
                        trailer.push(`bibliography:${files.join(',')}`);
                    }
                }
                break;
            }
            default: {
                const s = scalarString(value);
                if (s !== null && /^[A-Za-z][\w-]*$/.test(rawKey)) {
                    header.push(`#+${rawKey.toUpperCase()}: ${oneLine(s)}`);
                }
            }
        }
    }
    return hasTitle;
}

function oneLine(s: string): string {
    return s.replace(/\s*\n\s*/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Pre-passes
// ---------------------------------------------------------------------------

function fencedCodeMask(lines: string[]): boolean[] {
    const mask = new Array(lines.length).fill(false);
    let i = 0;
    while (i < lines.length) {
        const m = FENCE_RE.exec(lines[i]);
        if (!m || (m[2][0] === '`' && m[3].includes('`'))) { i++; continue; }
        const close = new RegExp(`^ {0,3}${m[2][0] === '`' ? '`' : '~'}{${m[2].length},}[ \\t]*$`);
        let j = i + 1;
        while (j < lines.length && !close.test(lines[j])) j++;
        for (let k = i; k <= Math.min(j, lines.length - 1); k++) mask[k] = true;
        i = j + 1;
    }
    return mask;
}

function loneFirstH1(lines: string[]): { line: number; text: string } | null {
    const mask = fencedCodeMask(lines);
    let first = -1;
    let h1s = 0;
    let firstH1 = -1;
    for (let i = 0; i < lines.length; i++) {
        if (mask[i]) { if (first < 0) first = i; continue; }
        if (first < 0 && lines[i].trim() !== '') first = i;
        const m = ATX_RE.exec(lines[i]);
        if (m && m[1].length === 1) {
            h1s++;
            if (firstH1 < 0) firstH1 = i;
        }
    }
    if (h1s !== 1 || firstH1 !== first) return null;
    const m = ATX_RE.exec(lines[firstH1])!;
    const text = stripHeadingAttributes(m[2] ?? '').text;
    return text ? { line: firstH1, text } : null;
}

/** GitHub-style heading slug. */
export function githubSlug(text: string): string {
    return text
        .toLowerCase()
        .replace(/<[^>]+>/g, '')
        .replace(/[`*_~[\]()]/g, '')
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .trim()
        .replace(/\s/g, '-');
}

function collectAnchors(lines: string[], ctx: Ctx): void {
    const mask = fencedCodeMask(lines);
    const seen = new Map<string, number>();
    for (let i = 0; i < lines.length; i++) {
        if (mask[i]) continue;
        let raw: string | null = null;
        const m = ATX_RE.exec(lines[i]);
        if (m && m[2]) raw = m[2];
        else if (i + 1 < lines.length && !mask[i + 1] && lines[i].trim() && SETEXT_RE.test(lines[i + 1])
            && !HR_RE.test(lines[i]) && !BULLET_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])
            && !/^ {4}/.test(lines[i]) && !(/^-+$/.test(lines[i + 1].trim()) && /\|/.test(lines[i]))) {
            raw = lines[i].trim();
        }
        if (!raw) continue;
        const { text, id } = stripHeadingAttributes(raw);
        if (id) {
            ctx.anchors.set(id, `#${id}`);
            continue;
        }
        const title = plainHeadingTitle(text, ctx);
        let slug = githubSlug(text);
        const n = seen.get(slug) ?? 0;
        seen.set(slug, n + 1);
        if (n > 0) slug = `${slug}-${n}`;
        if (!ctx.anchors.has(slug)) ctx.anchors.set(slug, `*${title}`);
    }
}

/** The heading title as org's [[*Title]] link matches it. */
function plainHeadingTitle(text: string, ctx: Ctx): string {
    const parts = splitTask(text, ctx.keywords);
    return convertInline(parts.title, ctx);
}

function stripHeadingAttributes(text: string): { text: string; id: string | null; classes: string[] } {
    const m = /\s*\{([^}]*)\}\s*$/.exec(text);
    if (!m || !/^\s*(?:[#.][\w-]+|[\w-]+=\S+)(?:\s+(?:[#.][\w-]+|[\w-]+=\S+))*\s*$/.test(m[1])) {
        return { text, id: null, classes: [] };
    }
    const id = /#([\w-]+)/.exec(m[1])?.[1] ?? null;
    const classes = [...m[1].matchAll(/\.([\w-]+)/g)].map(c => c[1]);
    return { text: text.slice(0, m.index), id, classes };
}

function normalizeLabel(label: string): string {
    return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

// ---------------------------------------------------------------------------
// Block conversion
// ---------------------------------------------------------------------------

interface SplitTaskTitle {
    todoState: string | null;
    priority: string | null;
    title: string;
    tags: string[];
}

/** Split `TODO [#A] Title #tag :a:b:` (see markdownTasks.ts). */
function splitTask(text: string, keywords: MarkdownTaskKeywords): SplitTaskTitle {
    let rest = text.trim();
    let todoState: string | null = null;
    const bracket = /^\[([A-Z][A-Z0-9_-]*)\](?:\s+|$)/.exec(rest);
    if (bracket && (keywords.active.has(bracket[1]) || keywords.done.has(bracket[1]))) {
        todoState = bracket[1];
        rest = rest.slice(bracket[0].length);
    } else {
        const sp = rest.search(/\s/);
        const first = sp === -1 ? rest : rest.slice(0, sp);
        if (keywords.active.has(first) || keywords.done.has(first)) {
            todoState = first;
            rest = sp === -1 ? '' : rest.slice(sp).trimStart();
        }
    }
    let priority: string | null = null;
    const pri = /^\[#([A-Z0-9])\](?:\s+|$)/.exec(rest);
    if (pri) {
        priority = pri[1];
        rest = rest.slice(pri[0].length);
    }
    const tags: string[] = [];
    const orgTags = /\s+:([\w@#%-]+(?::[\w@#%-]+){0,49}):\s*$/.exec(' ' + rest);
    if (orgTags) {
        tags.push(...orgTags[1].split(':'));
        rest = (' ' + rest).slice(0, orgTags.index).trim();
    }
    const hashTags = /(?:^|\s+)#([A-Za-z_][\w-]*(?:\s+#[A-Za-z_][\w-]*)*)\s*$/.exec(rest);
    if (hashTags && hashTags.index > 0) {
        tags.push(...hashTags[1].split(/\s+#/));
        rest = rest.slice(0, hashTags.index).trim();
    }
    return { todoState, priority, title: rest.trim(), tags };
}

function indentOf(line: string): number {
    let n = 0;
    for (const ch of line) {
        if (ch === ' ') n++;
        else if (ch === '\t') n += 4 - (n % 4);
        else break;
    }
    return n;
}

/** Remove up to `n` columns of leading indentation. */
function dedent(line: string, n: number): string {
    let col = 0;
    let i = 0;
    while (i < line.length && col < n) {
        if (line[i] === ' ') col++;
        else if (line[i] === '\t') col += 4 - (col % 4);
        else break;
        i++;
    }
    return (col > n ? ' '.repeat(col - n) : '') + line.slice(i);
}

function isBlank(line: string): boolean {
    return line.trim() === '';
}

function htmlBlockStart(line: string): boolean {
    if (HTML_COMMENT_RE.test(line)) return true;
    const m = /^ {0,3}<\/?([A-Za-z][\w-]*)(?:\s|\/?>|$)/.exec(line);
    return !!m && HTML_BLOCK_TAGS.has(m[1].toLowerCase());
}

/** True when `line` starts a block that interrupts a paragraph. */
function interruptsParagraph(lines: string[], i: number, top: boolean): boolean {
    const line = lines[i];
    if (ATX_RE.test(line) || HR_RE.test(line) || FENCE_RE.test(line) || QUOTE_RE.test(line)) return true;
    if (MATH_OPEN_RE.test(line) || htmlBlockStart(line)) return true;
    if (DIV_OPEN_RE.test(line) && /^ {0,3}:{3,}/.test(line)) return true;
    if (top && ORG_KEYWORD_RE.test(line)) return true;
    const b = BULLET_RE.exec(line);
    // An ordered list must start at 1 to interrupt a paragraph; an empty item can't.
    if (b && b[4].trim() !== '' && (!/\d/.test(b[2]) || /^1[.)]$/.test(b[2]))) return true;
    if (isTableStart(lines, i)) return true;
    return false;
}

function isTableStart(lines: string[], i: number): boolean {
    return i + 1 < lines.length && lines[i].includes('|') && TABLE_DELIM_RE.test(lines[i + 1])
        && lines[i + 1].includes('-') && (lines[i + 1].includes('|') || lines[i].trim().startsWith('|'));
}

/**
 * Convert a run of Markdown block lines. `top` is true at the document's top
 * level, where headings and footnote definitions are org syntax; inside a
 * list item or quote they are not.
 */
function convertBlocks(lines: string[], ctx: Ctx, top: boolean): string[] {
    const out: string[] = [];
    let i = 0;
    let lastWasHeading = false;

    while (i < lines.length) {
        const line = lines[i];
        const wasHeading = lastWasHeading;
        lastWasHeading = false;

        if (isBlank(line)) {
            out.push('');
            i++;
            continue;
        }

        // Fenced code
        const fence = FENCE_RE.exec(line);
        if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
            const indent = fence[1].length;
            const close = new RegExp(`^ {0,3}${fence[2][0] === '`' ? '`' : '~'}{${fence[2].length},}[ \\t]*$`);
            const body: string[] = [];
            let j = i + 1;
            while (j < lines.length && !close.test(lines[j])) {
                body.push(dedent(lines[j], indent));
                j++;
            }
            out.push(...codeBlock(fence[3], body));
            i = j + 1;
            continue;
        }

        // Indented code (not continuing a paragraph)
        if (indentOf(line) >= 4) {
            const body: string[] = [];
            let j = i;
            while (j < lines.length && (indentOf(lines[j]) >= 4 || isBlank(lines[j]))) {
                body.push(dedent(lines[j], 4));
                j++;
            }
            while (body.length && isBlank(body[body.length - 1])) { body.pop(); j--; }
            out.push('#+BEGIN_EXAMPLE', ...body.map(escapeBlockLine), '#+END_EXAMPLE');
            i = j;
            continue;
        }

        // ATX heading
        const atx = ATX_RE.exec(line);
        if (atx) {
            out.push(...heading(atx[1].length, atx[2] ?? '', ctx, top));
            i++;
            if (top && i < lines.length && PLANNING_RE.test(lines[i])) {
                out.push(lines[i].trim());
                i++;
            }
            lastWasHeading = top;
            continue;
        }

        // Org keyword lines (#+TODO: ..., #+STARTUP: ...) pass through
        if (top && ORG_KEYWORD_RE.test(line)) {
            out.push(line.trim());
            i++;
            continue;
        }

        // Thematic break
        if (HR_RE.test(line)) {
            out.push('-----');
            i++;
            continue;
        }

        // Display math
        if (MATH_OPEN_RE.test(line)) {
            const j = displayMath(lines, i, out);
            if (j > i) { i = j; continue; }
        }

        // LaTeX environment
        const env = LATEX_ENV_RE.exec(line);
        if (env) {
            const end = new RegExp(`\\\\end\\{${escapeRegExp(env[1])}\\}`);
            let j = i;
            while (j < lines.length && !end.test(lines[j])) j++;
            if (j < lines.length) {
                for (let k = i; k <= j; k++) out.push(lines[k].trimEnd());
                i = j + 1;
                continue;
            }
        }

        // Pandoc / Quarto / MyST fenced div
        const div = DIV_OPEN_RE.exec(line);
        if (div && !DIV_CLOSE_RE.test(line) && (div[2] || div[3])) {
            const j = fencedDiv(lines, i, ctx, out);
            if (j > i) { i = j; continue; }
        }

        // HTML comment
        if (HTML_COMMENT_RE.test(line)) {
            let j = i;
            const body: string[] = [];
            while (j < lines.length) {
                body.push(lines[j]);
                if (lines[j].includes('-->')) break;
                j++;
            }
            const inner = body.join('\n').replace(/^\s*<!--/, '').replace(/-->[\s\S]*$/, '');
            const after = (lines[Math.min(j, lines.length - 1)].split('-->')[1] ?? '').trim();
            const kw = /^\s*(#\+[A-Za-z_][\w-]*:.*?)\s*$/.exec(inner);
            if (kw && top) {
                out.push(kw[1]);
            } else {
                const ls = inner.split('\n').map(l => l.trim());
                while (ls.length && !ls[0]) ls.shift();
                while (ls.length && !ls[ls.length - 1]) ls.pop();
                out.push(...ls.map(l => (l ? `# ${l}` : '#')));
            }
            if (after) out.push(...paragraph([after], ctx, top));
            i = j + 1;
            continue;
        }

        // HTML block
        if (htmlBlockStart(line)) {
            let j = i;
            const body: string[] = [];
            while (j < lines.length && !isBlank(lines[j])) {
                body.push(lines[j]);
                j++;
            }
            const single = htmlSingleTag(body);
            if (single !== null) {
                out.push(...single);
            } else {
                out.push('#+BEGIN_EXPORT html', ...body, '#+END_EXPORT');
            }
            i = j;
            continue;
        }

        // Blockquote
        if (QUOTE_RE.test(line)) {
            const body: string[] = [];
            let j = i;
            while (j < lines.length) {
                if (QUOTE_RE.test(lines[j])) {
                    body.push(lines[j].replace(QUOTE_RE, ''));
                } else if (!isBlank(lines[j]) && body.length && !isBlank(body[body.length - 1])
                    && !interruptsParagraph(lines, j, false)) {
                    body.push(lines[j]); // lazy continuation
                } else {
                    break;
                }
                j++;
            }
            out.push(...blockquote(body, ctx));
            i = j;
            continue;
        }

        // Footnote definition
        const fn = FOOTNOTE_DEF_RE.exec(line);
        if (fn) {
            const body: string[] = [fn[2]];
            let j = i + 1;
            while (j < lines.length) {
                if (isBlank(lines[j])) {
                    let k = j;
                    while (k < lines.length && isBlank(lines[k])) k++;
                    if (k < lines.length && indentOf(lines[k]) >= 4) {
                        for (; j < k; j++) body.push('');
                        continue;
                    }
                    break;
                }
                if (indentOf(lines[j]) >= 4) body.push(dedent(lines[j], 4));
                else if (!interruptsParagraph(lines, j, top) && !FOOTNOTE_DEF_RE.test(lines[j])) body.push(lines[j]);
                else break;
                j++;
            }
            const converted = convertBlocks(body, ctx, false);
            while (converted.length && !converted[converted.length - 1]) converted.pop();
            const label = `[fn:${footnoteLabel(fn[1])}]`;
            if (converted.length && converted[0]) converted[0] = `${label} ${converted[0]}`;
            else converted.unshift(label);
            out.push(...converted);
            i = j;
            continue;
        }

        // Table
        if (isTableStart(lines, i)) {
            let j = i + 2;
            while (j < lines.length && !isBlank(lines[j]) && lines[j].includes('|')
                && !(top && ATX_RE.test(lines[j]))) {
                j++;
            }
            out.push(...table(lines[i], lines[i + 1], lines.slice(i + 2, j), ctx));
            i = j;
            continue;
        }

        // List
        if (BULLET_RE.test(line)) {
            const j = list(lines, i, ctx, out);
            i = j;
            continue;
        }

        // Paragraph (possibly a setext heading)
        const para: string[] = [line];
        let j = i + 1;
        let setext = 0;
        while (j < lines.length && !isBlank(lines[j])) {
            const s = SETEXT_RE.exec(lines[j]);
            if (s) {
                setext = s[1][0] === '=' ? 1 : 2;
                break;
            }
            if (interruptsParagraph(lines, j, top)) break;
            para.push(lines[j]);
            j++;
        }
        if (setext) {
            out.push(...heading(setext, para.map(l => l.trim()).join(' '), ctx, top));
            i = j + 1;
            lastWasHeading = top;
            continue;
        }
        // A planning line right after a heading
        if (wasHeading && PLANNING_RE.test(para[0])) {
            out.push(para[0].trim());
            para.shift();
            if (!para.length) { i = j; continue; }
        }
        out.push(...paragraph(para, ctx, top));
        i = j;
    }
    return out;
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Lines in org blocks that start with `*` or `#+` need a comma escape. */
function escapeBlockLine(line: string): string {
    return /^\s*,*(\*|#\+)/.test(line) ? line.replace(/^(\s*)/, '$1,') : line;
}

const LANGUAGE_ALIASES: Record<string, string> = {
    py: 'python', python3: 'python', ipython: 'python', sh: 'sh', bash: 'bash', zsh: 'shell', console: 'shell',
    shell: 'shell', shellsession: 'shell', js: 'js', javascript: 'js', ts: 'typescript', jl: 'julia',
    r: 'R', yml: 'yaml', 'c++': 'C++', cpp: 'C++', c: 'C', tex: 'latex', elisp: 'emacs-lisp',
    'emacs-lisp': 'emacs-lisp', el: 'emacs-lisp', md: 'markdown',
};

function codeBlock(info: string, body: string[]): string[] {
    // ```{python} (Quarto/RMarkdown) and ```python {.class} or ```python title="x"
    let lang = '';
    let rest = '';
    const braced = /^\{\s*([\w+#.-]+)\s*(.*?)\}\s*$/.exec(info);
    if (braced) {
        lang = braced[1].replace(/^\./, '');
        rest = braced[2];
    } else {
        const m = /^([^\s{]+)\s*(.*)$/.exec(info);
        if (m) { lang = m[1]; rest = m[2]; }
    }
    lang = lang.replace(/^\./, '');
    const name = /(?:title|filename|label)\s*=\s*"?([^"\s,}]+)"?/.exec(rest)?.[1];
    const escaped = body.map(escapeBlockLine);
    if (lang === 'math' || lang === 'latex-math') {
        return ['\\[', ...body, '\\]'];
    }
    if (!lang || lang === 'text' || lang === 'plain' || lang === 'plaintext' || lang === 'txt' || lang === 'output') {
        return ['#+BEGIN_EXAMPLE', ...escaped, '#+END_EXAMPLE'];
    }
    const orgLang = LANGUAGE_ALIASES[lang.toLowerCase()] ?? lang;
    const head = name ? [`#+NAME: ${name}`] : [];
    return [...head, `#+BEGIN_SRC ${orgLang}`, ...escaped, '#+END_SRC'];
}

function heading(level: number, raw: string, ctx: Ctx, top: boolean): string[] {
    const { text, id } = stripHeadingAttributes(raw.trim());
    if (!top) {
        // Org has no headings inside lists or quotes.
        const t = convertInline(text, ctx);
        return [t ? `*${t}*` : ''];
    }
    const parts = splitTask(text, ctx.keywords);
    const stars = '*'.repeat(Math.max(1, level - ctx.headingShift));
    const segs = [stars];
    if (parts.todoState) segs.push(parts.todoState);
    if (parts.priority) segs.push(`[#${parts.priority}]`);
    const title = convertInline(parts.title, ctx).replace(/\s*\n\s*/g, ' ');
    if (title) segs.push(title);
    if (parts.tags.length) segs.push(`:${parts.tags.join(':')}:`);
    const out = [segs.join(' ')];
    if (id) out.push(':PROPERTIES:', `:CUSTOM_ID: ${id}`, ':END:');
    return out;
}

function displayMath(lines: string[], i: number, out: string[]): number {
    const first = lines[i].trim();
    // $$ x $$ on one line
    const one = /^\$\$(.+)\$\$$/.exec(first);
    if (one) {
        out.push(`\\[ ${one[1].trim()} \\]`);
        return i + 1;
    }
    const body: string[] = [];
    const opening = first.slice(2).trim();
    if (opening) body.push(opening);
    let j = i + 1;
    while (j < lines.length) {
        const l = lines[j].trim();
        if (l.endsWith('$$')) {
            const last = l.slice(0, -2).trim();
            if (last) body.push(last);
            out.push('\\[', ...body, '\\]');
            return j + 1;
        }
        body.push(lines[j].trimEnd());
        j++;
    }
    return i; // unclosed: treat as text
}

function fencedDiv(lines: string[], i: number, ctx: Ctx, out: string[]): number {
    const m = DIV_OPEN_RE.exec(lines[i])!;
    let depth = 1;
    let j = i + 1;
    const body: string[] = [];
    while (j < lines.length) {
        const l = lines[j];
        if (DIV_CLOSE_RE.test(l) && /:+/.exec(l.trim())![0].length >= 3) {
            depth--;
            if (depth === 0) break;
        } else if (DIV_OPEN_RE.test(l) && !DIV_CLOSE_RE.test(l) && /^ {0,3}:{3,}[ \t]*\S/.test(l)) {
            depth++;
        }
        body.push(l);
        j++;
    }
    if (j >= lines.length) return i; // unclosed

    // Block type: {.callout-note}, {.note}, note, {#id .class}
    const spec = m[2] ?? '';
    let cls = '';
    let title = m[3] ?? '';
    if (spec.startsWith('{')) {
        cls = /\.([\w-]+)/.exec(spec)?.[1] ?? '';
        const t = /title\s*=\s*"([^"]*)"/.exec(spec)?.[1];
        if (t) title = t;
    } else {
        cls = spec;
    }
    cls = cls.replace(/^callout-/, '').toLowerCase();
    const name = ADMONITIONS.has(cls) ? cls.toUpperCase() : (cls ? cls.replace(/[^\w-]/g, '') : 'DIV');
    const inner = convertBlocks(body, ctx, false);
    trimBlank(inner);
    const head = title.trim() ? [`#+BEGIN_${name} ${convertInline(title.trim(), ctx)}`] : [`#+BEGIN_${name}`];
    out.push(...head, ...inner, `#+END_${name}`);
    return j + 1;
}

function trimBlank(lines: string[]): void {
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
}

/** <img ...> or <br> alone on a line become org; null for any other HTML. */
function htmlSingleTag(body: string[]): string[] | null {
    if (body.length !== 1) return null;
    const img = /^\s*<img\b([^>]*)\/?>\s*$/i.exec(body[0]);
    if (img) {
        const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(img[1])?.[1];
        if (!src) return null;
        const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(img[1])?.[1];
        const width = /\bwidth\s*=\s*["']?(\d+%?)/i.exec(img[1])?.[1];
        const out: string[] = [];
        if (alt) out.push(`#+CAPTION: ${alt}`);
        if (width) out.push(`#+ATTR_HTML: :width ${width}`, `#+ATTR_ORG: :width ${width}`);
        out.push(`[[${linkTarget(src, false)}]]`);
        return out;
    }
    return null;
}

function blockquote(body: string[], ctx: Ctx): string[] {
    // GitHub alerts: > [!NOTE]
    const alert = /^\s*\[!(\w+)\][ \t]*(.*)$/.exec(body[0] ?? '');
    let name = 'QUOTE';
    let title = '';
    if (alert && ADMONITIONS.has(alert[1].toLowerCase())) {
        name = alert[1].toUpperCase();
        title = alert[2];
        body = body.slice(1);
    }
    const inner = convertBlocks(body, ctx, false);
    trimBlank(inner);
    const head = title ? `#+BEGIN_${name} ${convertInline(title, ctx)}` : `#+BEGIN_${name}`;
    return [head, ...inner, `#+END_${name}`];
}

function footnoteLabel(label: string): string {
    return label.replace(/[^\w-]/g, '_');
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

function list(lines: string[], start: number, ctx: Ctx, out: string[]): number {
    let i = start;
    const first = BULLET_RE.exec(lines[i])!;
    const ordered = /\d/.test(first[2]);
    const delim = first[2].slice(-1);
    let itemNumber = ordered ? parseInt(first[2], 10) : 0;
    let firstItem = true;

    while (i < lines.length) {
        const b = BULLET_RE.exec(lines[i]);
        if (!b) break;
        const isOrdered = /\d/.test(b[2]);
        if (isOrdered !== ordered || (isOrdered ? b[2].slice(-1) !== delim : b[2] !== first[2])) break;

        // Content column: marker width + 1..4 spaces (5+ means indented code)
        const markerEnd = b[1].length + b[2].length;
        const spaces = b[3].replace(/\t/g, '    ').length;
        const contentIndent = b[4] === '' ? markerEnd + 1 : markerEnd + (spaces > 4 ? 1 : spaces);
        const itemLines: string[] = [];
        itemLines.push(spaces > 4 ? ' '.repeat(spaces - 1) + b[4] : b[4]);

        let j = i + 1;
        while (j < lines.length) {
            const l = lines[j];
            if (isBlank(l)) {
                // Blank lines belong to the item if indented content follows.
                let k = j;
                while (k < lines.length && isBlank(lines[k])) k++;
                if (k < lines.length && indentOf(lines[k]) >= contentIndent) {
                    for (; j < k; j++) itemLines.push('');
                    continue;
                }
                break;
            }
            if (indentOf(l) >= contentIndent) {
                itemLines.push(dedent(l, contentIndent));
            } else if (itemLines.length && !isBlank(itemLines[itemLines.length - 1])
                && !BULLET_RE.test(l) && !interruptsParagraph(lines, j, false)
                && !lastLineEndsBlock(itemLines)) {
                itemLines.push(l.trimStart()); // lazy continuation
            } else {
                break;
            }
            j++;
        }

        // Task checkbox
        let checkbox = '';
        const cb = /^\[([ xX-])\](?:[ \t]+|$)/.exec(itemLines[0]);
        if (cb) {
            checkbox = cb[1] === ' ' ? '[ ] ' : cb[1] === '-' ? '[-] ' : '[X] ';
            itemLines[0] = itemLines[0].slice(cb[0].length);
        }

        const converted = convertBlocks(itemLines, ctx, false);
        while (converted.length && !converted[converted.length - 1]) converted.pop();

        let marker: string;
        if (ordered) {
            marker = `${itemNumber}${delim}`;
            if (firstItem && itemNumber !== 1) marker += ` [@${itemNumber}]`;
            itemNumber++;
        } else {
            marker = '-';
        }
        const pad = ' '.repeat(marker.replace(/ \[@\d+\]$/, '').length + 1);
        const head = `${marker} ${checkbox}`;
        if (!converted.length) converted.push('');
        out.push((head + converted[0]).trimEnd());
        for (const l of converted.slice(1)) out.push(l ? pad + l : '');
        firstItem = false;

        // Blank lines between items
        let k = j;
        while (k < lines.length && isBlank(lines[k])) k++;
        const next = k < lines.length ? BULLET_RE.exec(lines[k]) : null;
        const sameList = !!next && /\d/.test(next[2]) === ordered
            && (ordered ? next[2].slice(-1) === delim : next[2] === first[2])
            && next[1].length <= 3;
        if (sameList && k > j) out.push('');
        i = sameList ? k : j;
        if (!sameList) break;
    }
    return i;
}

/** True when the item's last line closes a fence (no lazy continuation after it). */
function lastLineEndsBlock(itemLines: string[]): boolean {
    const last = itemLines[itemLines.length - 1];
    return /^ {0,3}(`{3,}|~{3,})\s*$/.test(last);
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

function splitTableRow(line: string): string[] {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells: string[] = [];
    let cur = '';
    let inCode = 0;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\\' && s[i + 1] === '|') {
            cur += '\\|';
            i++;
            continue;
        }
        if (ch === '`') {
            let n = 0;
            while (s[i + n] === '`') n++;
            if (!inCode) inCode = n;
            else if (n === inCode) inCode = 0;
            cur += '`'.repeat(n);
            i += n - 1;
            continue;
        }
        if (ch === '|' && !inCode) {
            cells.push(cur.trim());
            cur = '';
            continue;
        }
        cur += ch;
    }
    cells.push(cur.trim());
    return cells;
}

function table(headerLine: string, delimLine: string, rows: string[], ctx: Ctx): string[] {
    const header = splitTableRow(headerLine);
    const aligns = splitTableRow(delimLine).map(c => {
        const l = c.startsWith(':');
        const r = c.endsWith(':');
        return l && r ? 'c' : r ? 'r' : l ? 'l' : '';
    });
    const width = header.length;
    const cell = (c: string) => convertInline(c.replace(/\\\|/g, '\u0000'), ctx)
        // eslint-disable-next-line no-control-regex
        .replace(/\u0000/g, '\\vert{}')
        .replace(/\|/g, '\\vert{}')
        .replace(/\n/g, ' ');
    const fmt = (cells: string[]) => {
        const cs = cells.slice(0, width);
        while (cs.length < width) cs.push('');
        return '| ' + cs.map(cell).join(' | ') + ' |';
    };
    const out = [fmt(header), '|' + header.map(() => '---').join('+') + '|'];
    if (aligns.some(a => a === 'c' || a === 'r')) {
        out.push('| ' + header.map((_, k) => (aligns[k] ? `<${aligns[k]}>` : '')).join(' | ') + ' |');
    }
    for (const r of rows) out.push(fmt(splitTableRow(r)));
    return out;
}

// ---------------------------------------------------------------------------
// Paragraphs
// ---------------------------------------------------------------------------

function paragraph(rawLines: string[], ctx: Ctx, top: boolean): string[] {
    // Hard line breaks: two trailing spaces or a trailing backslash
    const marked = rawLines.map((l, k) => {
        const last = k === rawLines.length - 1;
        const t = l.replace(/^[ \t]+/, '');
        if (!last && / {2,}$/.test(t)) return t.trimEnd() + '\u0001';
        if (!last && /\\$/.test(t) && !/\\\\$/.test(t)) return t.slice(0, -1).trimEnd() + '\u0001';
        return t.trimEnd();
    });
    const joined = marked.join('\n');

    // A paragraph that is a lone image becomes a captioned figure.
    const img = /^!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?(?:\s+"([^"]*)")?\s*\)(\{[^}]*\})?$/.exec(joined.trim());
    if (img) {
        const out: string[] = [];
        const attrs = img[4] ?? '';
        const id = /#([\w:.-]+)/.exec(attrs)?.[1];
        const width = /width\s*=\s*"?([\w.%]+)"?/.exec(attrs)?.[1];
        if (img[1]) out.push(`#+CAPTION: ${convertInline(img[1], ctx)}`);
        if (id) out.push(`#+NAME: ${id}`);
        if (width) out.push(`#+ATTR_HTML: :width ${width}`, `#+ATTR_ORG: :width ${width}`);
        out.push(`[[${linkTarget(img[2], ctx.opts.rewriteMarkdownLinks)}]]`);
        return out;
    }

    // eslint-disable-next-line no-control-regex
    const converted = inline(joined, ctx, 0).replace(/[ \t]*\u0001[ \t]*\n?/g, ' \\\\\n').replace(/ \\\\\n$/, '');
    const lines = converted.split('\n');
    // Soft breaks are spaces, so a line that would read as org structure
    // (a heading, a keyword, a table row) joins the line before it.
    const out: string[] = [];
    for (const l of lines) {
        if (out.length && /^(?:\*+\s|#\+|\||:[\w-]+:\s*$|-{5,}\s*$)/.test(l)) {
            out[out.length - 1] += ' ' + l;
        } else {
            out.push(l);
        }
    }
    if (out.length && /^\*+\s/.test(out[0])) {
        // A paragraph starting with `* ` would be a heading.
        out[0] = out[0].replace(/^\*/, '\\ast{}');
    }
    if (out.length && /^#\+/.test(out[0]) && !top) {
        out[0] = '​' + out[0];
    }
    return out;
}

// ---------------------------------------------------------------------------
// Inline conversion
// ---------------------------------------------------------------------------

const PUNCT = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

const ENTITIES: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
    hellip: '…', copy: '©', reg: '®', trade: '™', larr: '←', rarr: '→', times: '×', deg: '°',
    laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•',
};

function isWordChar(ch: string | undefined): boolean {
    return !!ch && /[\p{L}\p{N}]/u.test(ch);
}

function isSpace(ch: string | undefined): boolean {
    return ch === undefined || /\s/.test(ch);
}

function isPunct(ch: string | undefined): boolean {
    return !!ch && (PUNCT.includes(ch) || /\p{P}/u.test(ch));
}

/** Find the end of a code span starting at `pos` (a backtick run). */
function codeSpanEnd(s: string, pos: number): { len: number; end: number } | null {
    let n = 0;
    while (s[pos + n] === '`') n++;
    let k = pos + n;
    while (k < s.length) {
        const next = s.indexOf('`', k);
        if (next < 0) return null;
        let m = 0;
        while (s[next + m] === '`') m++;
        if (m === n) return { len: n, end: next + m };
        k = next + m;
    }
    return null;
}

/** Find the `]` matching the `[` at pos, skipping code spans and escapes. */
function matchBracket(s: string, pos: number): number {
    let depth = 0;
    for (let k = pos; k < s.length; k++) {
        const ch = s[k];
        if (ch === '\\') { k++; continue; }
        if (ch === '`') {
            const c = codeSpanEnd(s, k);
            if (c) { k = c.end - 1; continue; }
        }
        if (ch === '[') depth++;
        else if (ch === ']') {
            depth--;
            if (depth === 0) return k;
        }
    }
    return -1;
}

/** Parse `(url "title")` at pos; returns url and end index. */
function parseLinkDest(s: string, pos: number): { url: string; title?: string; end: number } | null {
    if (s[pos] !== '(') return null;
    let k = pos + 1;
    while (k < s.length && /\s/.test(s[k])) k++;
    let url = '';
    if (s[k] === '<') {
        const close = s.indexOf('>', k);
        if (close < 0) return null;
        url = s.slice(k + 1, close);
        k = close + 1;
    } else {
        let depth = 0;
        const startUrl = k;
        while (k < s.length) {
            const ch = s[k];
            if (ch === '\\' && k + 1 < s.length) { k += 2; continue; }
            if (/\s/.test(ch)) break;
            if (ch === '(') depth++;
            if (ch === ')') {
                if (depth === 0) break;
                depth--;
            }
            k++;
        }
        url = s.slice(startUrl, k);
    }
    while (k < s.length && /\s/.test(s[k])) k++;
    let title: string | undefined;
    if (s[k] === '"' || s[k] === "'" || s[k] === '(') {
        const closeCh = s[k] === '(' ? ')' : s[k];
        const close = s.indexOf(closeCh, k + 1);
        if (close < 0) return null;
        title = s.slice(k + 1, close);
        k = close + 1;
        while (k < s.length && /\s/.test(s[k])) k++;
    }
    if (s[k] !== ')') return null;
    return { url: url.replace(/\\([^\w\s])/g, '$1'), title, end: k + 1 };
}

/** An org link target for a Markdown URL. */
function linkTarget(url: string, rewriteMd: boolean, ctx?: Ctx): string {
    let u = url.trim();
    try {
        if (/%[0-9A-Fa-f]{2}/.test(u) && !/^[a-z][\w+.-]*:/i.test(u)) u = decodeURI(u);
    } catch { /* keep as is */ }
    if (u.startsWith('#')) {
        const target = ctx?.anchors.get(u.slice(1)) ?? ctx?.anchors.get(u.slice(1).toLowerCase());
        return target ?? u;
    }
    if (/^[a-z][\w+.-]*:/i.test(u) && !/^[a-z]:[\\/]/i.test(u)) return u.replace(/\[/g, '%5B').replace(/\]/g, '%5D');
    // Local file
    const [base, anchor] = u.split('#', 2) as [string, string | undefined];
    let file = base;
    if (rewriteMd && /\.(md|markdown)$/i.test(file)) file = file.replace(/\.(md|markdown)$/i, '.org');
    const prefix = /^(\.{1,2}\/|\/|~\/)/.test(file) ? '' : './';
    const target = `file:${prefix}${file}`;
    return anchor ? `${target}::#${anchor}` : target;
}

function orgLink(target: string, desc: string): string {
    // An image as the description: org shows [[url][file:img.png]] as the image.
    const image = /^\[\[([^\][]+)\]\]$/.exec(desc.trim());
    if (image) return `[[${target}][${image[1]}]]`;
    const d = desc.replace(/\[/g, '{').replace(/\]/g, '}').replace(/\s*\n\s*/g, ' ');
    if (!d || d === target || `file:./${d}` === target) return `[[${target}]]`;
    return `[[${target}][${d}]]`;
}

/** Verbatim/code markup for a code span. */
function codeMarkup(content: string): string {
    const c = content.replace(/\n/g, ' ');
    if (!c.trim()) return c;
    if (!c.includes('~') && !/^\s|\s$/.test(c)) return `~${c}~`;
    if (!c.includes('=') && !/^\s|\s$/.test(c)) return `=${c}=`;
    return `@@html:<code>@@${c}@@html:</code>@@`;
}

/** Pandoc citation [see @key, p. 3; @other] -> org citation, or null. */
function citation(content: string, syntax: CitationSyntax): string | null {
    const parts = content.split(';').map(p => p.trim());
    const cites: { prefix: string; key: string; suffix: string; suppress: boolean }[] = [];
    for (const p of parts) {
        const m = /^(.*?)(-?)@([\w:.#$%&+?<>~/-]*[\w])(.*)$/s.exec(p);
        if (!m || /\S/.test(m[1]) && /[\w.]$/.test(m[1]) && !/\s$/.test(m[1])) return null;
        cites.push({ prefix: m[1].trim(), key: m[3], suffix: m[4].replace(/^\s*,\s*/, '').trim(), suppress: m[2] === '-' });
    }
    if (!cites.length) return null;
    const allSuppress = cites.every(c => c.suppress);
    if (syntax === 'org-cite') {
        const style = allSuppress ? '/na' : '';
        const body = cites.map(c => [c.prefix, `@${c.key}`, c.suffix].filter(Boolean).join(' ')).join(';');
        return `[cite${style}:${body}]`;
    }
    if (syntax === 'org-ref-v2') {
        return `${allSuppress ? 'citeyear' : 'cite'}:${cites.map(c => c.key).join(',')}`;
    }
    const cmd = allSuppress ? 'citeyear' : 'cite';
    const notes = cites.some(c => c.prefix || c.suffix);
    const body = cites.map(c => [c.prefix, `&${c.key}`, c.suffix].filter(Boolean).join(' ')).join(';');
    return notes ? `[[${cmd}:${body}]]` : `${cmd}:${body}`;
}

function inTextCitation(key: string, syntax: CitationSyntax): string {
    if (syntax === 'org-cite') return `[cite/t:@${key}]`;
    if (syntax === 'org-ref-v2') return `citet:${key}`;
    return `citet:&${key}`;
}

interface InlineHtml {
    end: number;
    /** Org text for the tag */
    org?: string;
    /** A paired tag whose content is converted: open + content + close */
    open?: string;
    inner?: string;
    close?: string;
    /** <a href> */
    href?: string;
}

/** Inline HTML tag at pos -> org, or null if it isn't a tag. */
function inlineHtml(s: string, pos: number): InlineHtml | null {
    if (s.startsWith('<!--', pos)) {
        const close = s.indexOf('-->', pos + 4);
        if (close < 0) return null;
        return { org: '', end: close + 3 };
    }
    const m = /^<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/.exec(s.slice(pos));
    if (!m) return null;
    const tag = m[2].toLowerCase();
    const closing = m[1] === '/';
    const end = pos + m[0].length;
    if (tag === 'br') return { org: '\u0001', end };
    if (tag === 'wbr') return { org: '', end };
    // Paired tags with an org equivalent: convert their content
    const pairs: Record<string, [string, string]> = {
        b: ['*', '*'], strong: ['*', '*'], i: ['/', '/'], em: ['/', '/'], u: ['_', '_'],
        s: ['+', '+'], del: ['+', '+'], strike: ['+', '+'], sub: ['_{', '}'], sup: ['^{', '}'],
        code: ['~', '~'], kbd: ['~', '~'], mark: ['@@html:<mark>@@', '@@html:</mark>@@'],
    };
    if (!closing && pairs[tag]) {
        const close = s.toLowerCase().indexOf(`</${tag}>`, end);
        if (close >= 0) {
            const inner = s.slice(end, close);
            if (tag === 'code' || tag === 'kbd') return { org: codeMarkup(inner), end: close + tag.length + 3 };
            return { open: pairs[tag][0], inner, close: pairs[tag][1], end: close + tag.length + 3 };
        }
    }
    if (tag === 'img' && !closing) {
        const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(m[3])?.[1];
        if (src) return { org: `[[${linkTarget(src, false)}]]`, end };
    }
    if (tag === 'a' && !closing) {
        const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(m[3])?.[1];
        const close = s.toLowerCase().indexOf('</a>', end);
        if (href && close >= 0) {
            return { href, inner: s.slice(end, close), end: close + 4 };
        }
    }
    return { org: `@@html:${m[0]}@@`, end };
}

/**
 * Convert Markdown inline syntax to org. Works on a whole paragraph so
 * emphasis spanning soft line breaks converts.
 */
export function convertInline(text: string, ctx?: Ctx): string {
    const c: Ctx = ctx ?? {
        opts: { citationSyntax: 'org-ref-v3', titleFromFirstHeading: false, rewriteMarkdownLinks: false, alignTables: true },
        linkDefs: new Map(),
        anchors: new Map(),
        keywords: markdownTodoKeywords(''),
        headingShift: 0,
        bareCitations: false,
    };
    // eslint-disable-next-line no-control-regex
    return inline(text, c, 0).replace(/[ \t]*\u0001[ \t]*/g, ' ');
}

function inline(s: string, ctx: Ctx, depth: number): string {
    if (depth > 20) return s;
    let out = '';
    let i = 0;
    while (i < s.length) {
        const ch = s[i];

        // Backslash escape
        if (ch === '\\' && i + 1 < s.length) {
            const next = s[i + 1];
            // \( \) \[ \] are LaTeX math in scimax; leave math alone
            if (next === '(' || next === '[') {
                const closeTok = next === '(' ? '\\)' : '\\]';
                const close = s.indexOf(closeTok, i + 2);
                if (close >= 0) {
                    out += s.slice(i, close + 2);
                    i = close + 2;
                    continue;
                }
            }
            if (PUNCT.includes(next)) {
                // An escaped * next to text could pair up as org bold.
                out += next === '*' && !(isSpace(s[i - 1]) && isSpace(s[i + 2])) ? '\\ast{}' : next;
                i += 2;
                continue;
            }
            out += ch;
            i++;
            continue;
        }

        // Code span
        if (ch === '`') {
            const c = codeSpanEnd(s, i);
            if (c) {
                let content = s.slice(i + c.len, c.end - c.len);
                if (/^ .*[^ ].* $/s.test(content)) content = content.slice(1, -1);
                out += codeMarkup(content);
                i = c.end;
                continue;
            }
            let n = 0;
            while (s[i + n] === '`') n++;
            out += s.slice(i, i + n);
            i += n;
            continue;
        }

        // Math: $$...$$ and $...$
        if (ch === '$') {
            if (s[i + 1] === '$') {
                const close = s.indexOf('$$', i + 2);
                if (close > i + 2) {
                    out += `\\[${s.slice(i + 2, close)}\\]`;
                    i = close + 2;
                    continue;
                }
            } else if (!isSpace(s[i + 1]) && s[i - 1] !== '\\') {
                let k = i + 1;
                while (k < s.length) {
                    if (s[k] === '\\') { k += 2; continue; }
                    if (s[k] === '$') break;
                    if (s[k] === '\n' && s[k + 1] === '\n') { k = s.length; break; }
                    k++;
                }
                if (k < s.length && !isSpace(s[k - 1]) && !/\d/.test(s[k + 1] ?? '')) {
                    out += `\\(${s.slice(i + 1, k)}\\)`;
                    i = k + 1;
                    continue;
                }
            }
            out += ch;
            i++;
            continue;
        }

        // Autolinks and inline HTML
        if (ch === '<') {
            const auto = /^<([a-zA-Z][\w+.-]{1,31}:[^\s<>]*)>/.exec(s.slice(i));
            if (auto) {
                out += `[[${auto[1]}]]`;
                i += auto[0].length;
                continue;
            }
            const mail = /^<([\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+)>/.exec(s.slice(i));
            if (mail) {
                out += `[[mailto:${mail[1]}][${mail[1]}]]`;
                i += mail[0].length;
                continue;
            }
            const html = inlineHtml(s, i);
            if (html) {
                if (html.href !== undefined) {
                    out += orgLink(linkTarget(html.href, ctx.opts.rewriteMarkdownLinks, ctx), inline(html.inner ?? '', ctx, depth + 1));
                } else if (html.open !== undefined) {
                    out += html.open + inline(html.inner ?? '', ctx, depth + 1) + html.close;
                } else {
                    out += html.org ?? '';
                }
                i = html.end;
                continue;
            }
        }

        // HTML entities
        if (ch === '&') {
            const m = /^&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/.exec(s.slice(i));
            if (m) {
                let rep: string | undefined;
                if (m[1].startsWith('#x')) rep = String.fromCodePoint(parseInt(m[1].slice(2), 16));
                else if (m[1].startsWith('#')) rep = String.fromCodePoint(parseInt(m[1].slice(1), 10));
                else rep = ENTITIES[m[1]];
                if (rep !== undefined) {
                    out += rep;
                    i += m[0].length;
                    continue;
                }
            }
        }

        // Images
        if (ch === '!' && s[i + 1] === '[') {
            const close = matchBracket(s, i + 1);
            if (close > 0) {
                const dest = parseLinkDest(s, close + 1);
                if (dest) {
                    let end = dest.end;
                    const attr = /^\{[^}]*\}/.exec(s.slice(end));
                    if (attr) end += attr[0].length;
                    out += `[[${linkTarget(dest.url, ctx.opts.rewriteMarkdownLinks)}]]`;
                    i = end;
                    continue;
                }
                const ref = refLink(s, i + 1, close, ctx);
                if (ref) {
                    out += `[[${linkTarget(ref.def.url, ctx.opts.rewriteMarkdownLinks)}]]`;
                    i = ref.end;
                    continue;
                }
            }
        }

        // Links, footnote refs, citations
        if (ch === '[') {
            // Footnote reference
            const fn = /^\[\^([^\]\s]+)\]/.exec(s.slice(i));
            if (fn) {
                out += `[fn:${footnoteLabel(fn[1])}]`;
                i += fn[0].length;
                continue;
            }
            // Obsidian/org wiki link [[target]] or [[target|alias]]: keep as org
            const wiki = /^\[\[([^\][\n|]+)(?:\|([^\][\n]+))?\]\]/.exec(s.slice(i));
            if (wiki) {
                out += wiki[2] ? `[[${wiki[1]}][${wiki[2]}]]` : wiki[0];
                i += wiki[0].length;
                continue;
            }
            const close = matchBracket(s, i);
            if (close > 0) {
                const inner = s.slice(i + 1, close);
                const dest = parseLinkDest(s, close + 1);
                if (dest) {
                    let end = dest.end;
                    const attr = /^\{[^}]*\}/.exec(s.slice(end));
                    if (attr) end += attr[0].length;
                    out += orgLink(linkTarget(dest.url, ctx.opts.rewriteMarkdownLinks, ctx), inline(inner, ctx, depth + 1));
                    i = end;
                    continue;
                }
                const ref = refLink(s, i, close, ctx);
                if (ref) {
                    out += orgLink(linkTarget(ref.def.url, ctx.opts.rewriteMarkdownLinks, ctx), inline(ref.text, ctx, depth + 1));
                    i = ref.end;
                    continue;
                }
                if (inner.includes('@')) {
                    const cite = citation(inner, ctx.opts.citationSyntax);
                    if (cite) {
                        out += cite;
                        i = close + 1;
                        continue;
                    }
                }
                // [TODO] style task cookie or other plain brackets: emit literally,
                // converting the inside.
                out += '[' + inline(inner, ctx, depth + 1) + ']';
                i = close + 1;
                continue;
            }
        }

        // Pandoc in-text citation @key (only after a space or line start)
        if (ch === '@' && (i === 0 || /[\s(]/.test(s[i - 1]))) {
            const m = /^@([A-Za-z_](?:[\w:.#$%&+?<>~/-]*\w)?)/.exec(s.slice(i));
            if (m && ctx.bareCitations) {
                out += inTextCitation(m[1], ctx.opts.citationSyntax);
                i += m[0].length;
                continue;
            }
        }

        // Emphasis
        if (ch === '*' || ch === '_' || (ch === '~' && s[i + 1] === '~') || (ch === '=' && s[i + 1] === '=')) {
            const em = emphasis(s, i, ctx, depth);
            if (em) {
                out += em.org;
                i = em.end;
                continue;
            }
            let n = 0;
            while (s[i + n] === ch) n++;
            out += s.slice(i, i + n);
            i += n;
            continue;
        }

        out += ch;
        i++;
    }
    return out;
}

function refLink(s: string, open: number, close: number, ctx: Ctx): { def: LinkDef; text: string; end: number } | null {
    const text = s.slice(open + 1, close);
    // [text][label]
    if (s[close + 1] === '[') {
        const close2 = s.indexOf(']', close + 2);
        if (close2 > 0) {
            const label = s.slice(close + 2, close2) || text;
            const def = ctx.linkDefs.get(normalizeLabel(label));
            if (def) return { def, text, end: close2 + 1 };
        }
    }
    // [label] shortcut
    const def = ctx.linkDefs.get(normalizeLabel(text));
    if (def) return { def, text, end: close + 1 };
    return null;
}

/** Try to convert emphasis starting at pos. */
function emphasis(s: string, pos: number, ctx: Ctx, depth: number): { org: string; end: number } | null {
    const ch = s[pos];
    let n = 0;
    while (s[pos + n] === ch) n++;
    const before = s[pos - 1];
    const after = s[pos + n];

    // Left-flanking: not followed by whitespace; not (followed by punct and preceded by alnum)
    if (isSpace(after)) return null;
    if (isPunct(after) && !isSpace(before) && !isPunct(before)) return null;
    if (ch === '_' && isWordChar(before)) return null;
    if ((ch === '~' || ch === '=') && n !== 2) return null;

    const want = Math.min(n, 3);
    // Search for a closing run
    let k = pos + n;
    while (k < s.length) {
        const c = s[k];
        if (c === '\\') { k += 2; continue; }
        if (c === '`') {
            const cs = codeSpanEnd(s, k);
            if (cs) { k = cs.end; continue; }
        }
        if (c === '\n' && s[k + 1] === '\n') return null;
        if (c === '[') {
            const close = matchBracket(s, k);
            if (close > 0) {
                const dest = parseLinkDest(s, close + 1);
                k = dest ? dest.end : close + 1;
                continue;
            }
        }
        if (c === ch) {
            let m = 0;
            while (s[k + m] === ch) m++;
            const pb = s[k - 1];
            const na = s[k + m];
            const rightFlanking = !isSpace(pb) && !(isPunct(pb) && !isSpace(na) && !isPunct(na));
            const leftFlanking = !isSpace(na) && !(isPunct(na) && !isSpace(pb) && !isPunct(pb));
            const canClose = rightFlanking && (ch !== '_' || !isWordChar(na))
                && ((ch !== '~' && ch !== '=') || m === 2);
            if (canClose) {
                const use = Math.min(want, m);
                const inner = s.slice(pos + use, k);
                if (inner.trim()) {
                    const innerOrg = inline(inner, ctx, depth + 1);
                    let org: string;
                    if (ch === '~') org = `+${innerOrg}+`;
                    else if (ch === '=') org = `@@html:<mark>@@${innerOrg}@@html:</mark>@@`;
                    else if (use >= 3) org = `*/${innerOrg}/*`;
                    else if (use === 2) org = `*${innerOrg}*`;
                    else org = `/${innerOrg}/`;
                    // Unmatched opening markers stay literal
                    return { org: s.slice(pos, pos + (n - use)) + org, end: k + use };
                }
            }
            if (leftFlanking) {
                // A nested emphasis of the same character: skip over it.
                const nested = emphasis(s, k, ctx, depth + 1);
                if (nested) { k = nested.end; continue; }
            }
            k += m;
            continue;
        }
        k++;
    }
    return null;
}

/** Collapse runs of blank lines to one. */
function collapseBlankLines(lines: string[]): string[] {
    const out: string[] = [];
    let inBlock = false;
    for (const l of lines) {
        if (/^#\+BEGIN_(SRC|EXAMPLE|EXPORT)/i.test(l)) inBlock = true;
        else if (/^#\+END_(SRC|EXAMPLE|EXPORT)/i.test(l)) inBlock = false;
        if (!inBlock && l.trim() === '' && out.length && out[out.length - 1].trim() === '') continue;
        out.push(inBlock ? l : l.trimEnd());
    }
    return out;
}
