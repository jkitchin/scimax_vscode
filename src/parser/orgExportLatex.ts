/**
 * LaTeX export backend for org-mode documents
 * Converts org AST to LaTeX for PDF generation
 */

import { exportItemLink } from './itemIds';
import type {
    OrgElement,
    OrgObject,
    OrgDocumentNode,
    HeadlineElement,
    SectionElement,
    ParagraphElement,
    SrcBlockElement,
    ExampleBlockElement,
    QuoteBlockElement,
    CenterBlockElement,
    SpecialBlockElement,
    VerseBlockElement,
    LatexEnvironmentElement,
    TableElement,
    TableRowElement,
    PlainListElement,
    ItemElement,
    DrawerElement,
    KeywordElement,
    HorizontalRuleElement,
    FixedWidthElement,
    FootnoteDefinitionElement,
    ExportBlockElement,
    BoldObject,
    ItalicObject,
    UnderlineObject,
    StrikeThroughObject,
    CodeObject,
    CommandObject,
    VerbatimObject,
    LinkObject,
    TimestampObject,
    EntityObject,
    LatexFragmentObject,
    SubscriptObject,
    SuperscriptObject,
    FootnoteReferenceObject,
    StatisticsCookieObject,
    TargetObject,
    RadioTargetObject,
    PlainTextObject,
    InlineSrcBlockObject,
    InlineBabelCallObject,
    ExportSnippetObject,
    MacroObject,
    TableCellObject,
    AffiliatedKeywords,
} from './orgElementTypes';

import type {
    ExportBackend,
    ExportState,
    ExportOptions,
} from './orgExport';
import { stripNoteFootnotes } from './orgNotes';

import {
    createExportState,
    escapeString,
    generateId,
    exportObjects,
    shouldExport,
    expandMacro,
    BUILTIN_MACROS,
    collectTargets,
    collectFootnotes,
    parseOptionsKeyword,
    settleLineBreaks,
    shouldRenderAsLiteral,
} from './orgExport';

import { blockExportRegistry } from '../adapters/blockExportAdapter';
import { exportHookRegistry } from '../adapters/exportHooksAdapter';
import { parseObjects } from './orgObjects';
import { getEntity } from './orgEntities';
import { LATEX_UNICODE_DECLARATIONS } from '../utils/nonAsciiMap';
import { sanitizeLatexLabel, escapeLatexUrl, findUnmappedNonAscii } from '../utils/escapeUtils';
import { parserLogger } from '../utils/logger';

// =============================================================================
// Helpers
// =============================================================================

/**
 * Build \DeclareUnicodeCharacter lines for any glyphs in LATEX_UNICODE_DECLARATIONS
 * that actually occur in the document body. These cover Unicode that survives
 * verbatim into the output (e.g. Lean/Agda source blocks), which inputenc+utf8
 * cannot otherwise typeset under pdflatex. Only present glyphs are declared, so
 * the preamble stays minimal for documents that don't use them.
 */
function buildUnicodeDeclarations(body: string): string[] {
    const lines: string[] = [];
    for (const [ch, mathBody] of Object.entries(LATEX_UNICODE_DECLARATIONS)) {
        if (body.includes(ch)) {
            const hex = ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
            lines.push(`\\DeclareUnicodeCharacter{${hex}}{\\ensuremath{${mathBody}}}`);
        }
    }
    return lines;
}

/**
 * Normalize org-ref citation keys for LaTeX output.
 * v2 format (key1,key2) passes through unchanged.
 * v3 format (&key1;&key2) strips & prefixes and converts ; to ,.
 */
function normalizeCiteKeys(path: string): string {
    if (path.includes('&')) {
        const matches = path.match(/&([a-zA-Z0-9_:.-]+)/g) || [];
        return matches.map(k => k.slice(1)).join(',');
    }
    return path;
}

/**
 * Normalize an org-cite base style to a canonical short form.
 * Accepts both the long and short org-cite spellings.
 */
function normalizeOrgCiteStyle(s: string): string {
    switch (s.toLowerCase()) {
        case '':
        case 'default':
        case 'p':
        case 'paren':            return 'default';
        case 't':
        case 'text':             return 'text';
        case 'a':
        case 'author':           return 'author';
        case 'na':
        case 'noauthor':         return 'noauthor';
        case 'n':
        case 'nocite':           return 'nocite';
        case 'y':
        case 'year':             return 'year';
        case 'ni':
        case 'noidx':            return 'noidx';
        case 'b':
        case 'bibentry':         return 'bibentry';
        case 'l':
        case 'locators':         return 'locators';
        default:                 return s.toLowerCase();
    }
}

/**
 * Expand an org-cite variant token into a set of atomic flags.
 *  - Short single chars: 'b' (bare), 'c' (caps), 'f' (full).
 *  - Compounds: 'bc', 'cf', 'bcf' decompose into their letters.
 *  - Long forms: 'bare', 'caps', 'full'.
 *  - Hyphenated combos: 'bare-caps', 'caps-full', 'bare-caps-full'.
 */
function normalizeOrgCiteVariant(v: string): string {
    const lower = v.toLowerCase();
    if (lower.includes('-')) {
        // Will be split by the caller via Set; return joined so caller can split.
        return lower;
    }
    return lower;
}

function expandVariantFlags(variants: string[]): Set<string> {
    const flags = new Set<string>();
    const map: Record<string, string> = {
        b: 'bare', bare: 'bare',
        c: 'caps', caps: 'caps',
        f: 'full', full: 'full',
    };
    for (const raw of variants) {
        // Split on '-' first (bare-caps), then handle short letter combos (bc, cf, bcf).
        const parts = raw.split('-').filter(Boolean);
        for (const part of parts) {
            if (map[part]) {
                flags.add(map[part]);
            } else if (/^[bcf]+$/i.test(part)) {
                for (const ch of part) flags.add(map[ch.toLowerCase()]);
            }
        }
    }
    return flags;
}

/**
 * Map (org-cite style, variants, backend) to a LaTeX citation command.
 * Returns the command string including the leading backslash, e.g. '\\citep'.
 */
function mapOrgCiteToLatex(
    style: string,
    rawVariants: Set<string>,
    backend: 'bibtex' | 'biblatex'
): string {
    const flags = expandVariantFlags([...rawVariants]);
    const bare = flags.has('bare');
    const caps = flags.has('caps');
    const full = flags.has('full');

    if (backend === 'biblatex') {
        switch (style) {
            case 'text':
                return caps ? '\\Textcite' : '\\textcite';
            case 'author':
                return (caps ? '\\Citeauthor' : '\\citeauthor') + (full ? '*' : '');
            case 'noauthor':
                // biblatex: \autocite* suppresses author; bare drops the parens via \cite*.
                if (bare) return caps ? '\\Cite*' : '\\cite*';
                return caps ? '\\Autocite*' : '\\autocite*';
            case 'year':
                return full ? '\\citeyear*' : '\\citeyear';
            case 'nocite':
                return '\\nocite';
            case 'noidx':
                return '\\notecite';
            case 'bibentry':
                return '\\fullcite';
            case 'locators':
                return '\\citeurl';
            case 'default':
            default:
                if (bare) return caps ? '\\Cite' : '\\cite';
                return caps ? '\\Autocite' : '\\autocite';
        }
    }

    // bibtex / natbib backend
    switch (style) {
        case 'text':
            if (bare && caps) return '\\Citealt';
            if (bare) return '\\citealt';
            if (caps) return '\\Citet';
            return full ? '\\citet*' : '\\citet';
        case 'author':
            if (caps) return full ? '\\Citeauthor*' : '\\Citeauthor';
            return full ? '\\citeauthor*' : '\\citeauthor';
        case 'noauthor':
            // natbib has no direct "suppress author" in the parenthetical form;
            // \citeyearpar gives "(2020)", \citeyear gives "2020". Use the latter
            // when bare, the former otherwise.
            return bare ? '\\citeyear' : '\\citeyearpar';
        case 'year':
            return bare ? '\\citeyear' : '\\citeyearpar';
        case 'nocite':
            return '\\nocite';
        case 'noidx':
            // natbib has no "no-index" variant; fall back to plain \cite.
            return '\\cite';
        case 'bibentry':
            // Provided by the bibentry package.
            return '\\bibentry';
        case 'locators':
            return '\\cite';
        case 'default':
        default:
            if (bare && caps) return '\\Citealp';
            if (bare) return '\\citealp';
            if (caps) return '\\Citep';
            return full ? '\\citep*' : '\\citep';
    }
}

/**
 * Escape a value for use inside \texttt{} and insert \allowbreak{} after common
 * identifier separators (`.` `/` `:` `-` `_`), so long inline code such as a
 * fully qualified dotted path (=difflow.flowsheet.Flowsheet.solve()=) can wrap
 * across lines instead of overflowing the right margin. \texttt does not
 * hyphenate, so without these break hints LaTeX emits overfull \hbox warnings
 * and the code runs off the page edge. See issue #53.
 */
function breakableInlineCode(value: string): string {
    return escapeString(value, 'latex')
        // Escaped underscore is "\_"; allow a break right after it.
        .replace(/\\_/g, '\\_\\allowbreak{}')
        // Separators that survive escaping unchanged. \allowbreak{} contains
        // none of these characters, so a single pass is safe. (- is last in the
        // class so it is a literal hyphen, not a range.)
        .replace(/([./:-])/g, '$1\\allowbreak{}');
}

// =============================================================================
// LaTeX Export Options
// =============================================================================

export interface LatexExportOptions extends ExportOptions {
    /** Document class */
    documentClass?: string;
    /** Document class options */
    classOptions?: string[];
    /** Additional packages to include */
    packages?: string[];
    /** Custom preamble content (added after auto-generated packages) */
    preamble?: string;
    /** Complete custom header (replaces entire auto-generated preamble, should include documentclass through packages) */
    customHeader?: string;
    /** Use hyperref package */
    hyperref?: boolean;
    /** Hyperref options */
    hyperrefOptions?: Record<string, string>;
    /** Use listings package for code */
    listings?: boolean;
    /** Use minted package for code */
    minted?: boolean;
    /** Minted options (e.g., 'frame=lines,fontsize=\\scriptsize,linenos') */
    mintedOptions?: string;
    /** Default image width */
    imageWidth?: string;
    /** Float placement preference */
    floatPlacement?: string;
    /** Use booktabs for tables */
    booktabs?: boolean;
    /**
     * Shrink over-wide tables to fit the text width. When true (default), plain
     * `tabular` environments are wrapped in an adjustbox with `max width=\textwidth`,
     * so tables wider than the margins are scaled down to fit while narrower tables
     * are left unchanged. Tables with an explicit ATTR_LATEX :width / tabularx
     * environment are not wrapped (they already control their own width).
     */
    fitTablesToTextWidth?: boolean;
    /** Bibliography style */
    bibStyle?: string;
    /** Bibliography file */
    bibFile?: string;
    /** Citation backend for org-cite export: 'bibtex' (natbib) or 'biblatex'. Default 'bibtex'. */
    citeBackend?: 'bibtex' | 'biblatex';
    /** Section numbering depth */
    secNumDepth?: number;
    /** TOC depth */
    tocDepth?: number;
    /** Headline level to start with (1 = \section, 0 = \chapter) */
    headlineStartLevel?: number;
    /** Export only the body (no preamble/document environment) */
    bodyOnly?: boolean;
    /** Disable all default packages (user must provide all packages via LATEX_HEADER) */
    noDefaults?: boolean;
}

export const DEFAULT_LATEX_OPTIONS: LatexExportOptions = {
    documentClass: 'article',
    classOptions: ['11pt', 'a4paper'],
    packages: [],
    hyperref: true,
    hyperrefOptions: {
        linktocpage: '',
        pdfstartview: 'FitH',
        colorlinks: '',
        linkcolor: 'blue',
        anchorcolor: 'blue',
        citecolor: 'blue',
        filecolor: 'blue',
        menucolor: 'blue',
        urlcolor: 'blue',
    },
    listings: false,
    minted: true,
    mintedOptions: 'frame=lines,fontsize=\\scriptsize,linenos',
    imageWidth: '0.8\\textwidth',
    floatPlacement: 'htbp',
    booktabs: true,
    fitTablesToTextWidth: true,
    secNumDepth: 3,
    tocDepth: 3,
    headlineStartLevel: 1,
    citeBackend: 'bibtex',
};

// =============================================================================
// LaTeX Sectioning Commands
// =============================================================================

export const LATEX_SECTIONS = [
    '\\part',
    '\\chapter',
    '\\section',
    '\\subsection',
    '\\subsubsection',
    '\\paragraph',
    '\\subparagraph',
];

// =============================================================================
// LaTeX Export Backend
// =============================================================================

export class LatexExportBackend implements ExportBackend {
    public readonly name: string = 'latex';

    /**
     * Export a complete document to LaTeX
     *
     * Priority for options (highest to lowest):
     * 1. Document keywords (#+LATEX_CLASS:, #+LATEX_CLASS_OPTIONS:, #+LATEX_HEADER:)
     * 2. Options parameter (from VS Code settings or explicit call)
     * 3. DEFAULT_LATEX_OPTIONS (built-in defaults)
     */
    exportDocument(doc: OrgDocumentNode, options?: Partial<LatexExportOptions>): string {
        // Document keywords have highest priority, then options, then defaults
        const documentClass = doc.keywords['LATEX_CLASS'] || options?.documentClass || DEFAULT_LATEX_OPTIONS.documentClass;

        // Parse class options from #+LATEX_CLASS_OPTIONS: [12pt,twocolumn]
        // Document keyword has highest priority
        let classOptions = options?.classOptions || DEFAULT_LATEX_OPTIONS.classOptions;
        const classOptsKeyword = doc.keywords['LATEX_CLASS_OPTIONS'];
        if (classOptsKeyword) {
            // Parse [opt1,opt2,...] format - document keyword overrides options
            const match = classOptsKeyword.match(/^\[([^\]]*)\]$/);
            if (match) {
                classOptions = match[1].split(',').map(s => s.trim()).filter(s => s);
            }
        }

        // Parse #+OPTIONS: keyword if present (need to do this early to check noDefaults)
        const optionsKeyword = doc.keywords['OPTIONS'];
        const parsedOptions = optionsKeyword ? parseOptionsKeyword(optionsKeyword) : {};

        // Check for noDefaults from multiple sources (explicit option, OPTIONS keyword, or LATEX_NO_DEFAULTS keyword)
        const noDefaultsKeyword = doc.keywords['LATEX_NO_DEFAULTS'];
        const noDefaults = options?.noDefaults ||
            (parsedOptions as any).noDefaults ||
            (noDefaultsKeyword === 't' || noDefaultsKeyword === 'true');

        // Collect LATEX_HEADER lines from document
        const latexHeaders = doc.keywordLists?.['LATEX_HEADER'] || [];
        // When noDefaults is true, skip the settings-provided preamble but keep document headers
        const settingsPreamble = noDefaults ? '' : (options?.preamble || '');
        const preamble = latexHeaders.length > 0
            ? (settingsPreamble ? settingsPreamble + '\n' : '') + latexHeaders.join('\n')
            : settingsPreamble;

        // Per-document #+cite_export: bibtex|biblatex (org-cite convention).
        // The keyword may carry extra args (processor, bibstyle, citestyle); we only
        // care about the first token and only when it names a backend we support.
        let citeBackendOverride: 'bibtex' | 'biblatex' | undefined;
        const citeExportKeyword = doc.keywords['CITE_EXPORT'];
        if (citeExportKeyword) {
            const first = citeExportKeyword.trim().split(/\s+/)[0]?.toLowerCase();
            if (first === 'bibtex' || first === 'natbib') {
                citeBackendOverride = 'bibtex';
            } else if (first === 'biblatex') {
                citeBackendOverride = 'biblatex';
            }
        }

        let opts: LatexExportOptions = {
            ...DEFAULT_LATEX_OPTIONS,
            ...parsedOptions,  // OPTIONS keyword values
            ...options,        // Explicit options override OPTIONS
            documentClass,
            classOptions,
            preamble,
            noDefaults,
            backend: 'latex',
            ...(citeBackendOverride ? { citeBackend: citeBackendOverride } : {}),
        };

        // Run pre-export hooks (can modify options)
        opts = exportHookRegistry.runPreExportHooks({
            document: doc,
            options: opts,
            backend: 'latex',
        }) as LatexExportOptions;

        const state = createExportState(opts);

        // Pre-process document
        collectTargets(doc, state);
        collectFootnotes(doc, state);

        // Collect document-defined macros from #+MACRO: keywords
        if (doc.keywordLists?.['MACRO']) {
            const docMacros: Record<string, string> = {};
            for (const macroDef of doc.keywordLists['MACRO']) {
                // Format: "name replacement text" or "name(args) replacement text"
                const match = macroDef.match(/^(\S+)\s+(.*)$/);
                if (match) {
                    docMacros[match[1]] = match[2];
                }
            }
            // Document macros override options macros
            state.options.macros = { ...state.options.macros, ...docMacros };
        }

        // Extract document metadata
        const title = opts.title || doc.keywords['TITLE'] || '';
        const author = opts.author || doc.keywords['AUTHOR'] || '';
        const email = opts.email || doc.keywords['EMAIL'] || '';
        const date = opts.date || doc.keywords['DATE'] || '\\today';

        // Build content
        const content = this.exportDocumentContent(doc, state, opts);

        // Only include minted in preamble if there are actual minted code blocks in the content
        if (opts.minted && !content.includes('\\begin{minted}')) {
            opts = { ...opts, minted: false };
        }

        let output: string;
        // If bodyOnly is requested, return just the content without preamble/document wrapper
        if (opts.bodyOnly) {
            output = content;
        } else {
            output = this.wrapInLatexDocument(content, {
                title,
                author,
                email,
                date,
                ...opts,
            }, state);
        }

        // Run post-export hooks (can transform output)
        output = exportHookRegistry.runPostExportHooks(output, {
            backend: 'latex',
            options: opts,
        });

        // Warn about characters that survive into the output untranslated and
        // undeclared: these render only on Unicode-aware engines and error under
        // a stock pdflatex run, so surface them rather than failing silently.
        const unmapped = findUnmappedNonAscii(output);
        if (unmapped.length > 0) {
            const shown = unmapped.slice(0, 20)
                .map(c => `${c} (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`)
                .join(', ');
            const more = unmapped.length > 20 ? `, … (+${unmapped.length - 20} more)` : '';
            parserLogger.warn(
                `LaTeX export contains ${unmapped.length} Unicode character(s) with no ` +
                `LaTeX mapping: ${shown}${more}. These need a Unicode-aware engine ` +
                `(lualatex/xelatex) or will fail under pdflatex.`
            );
        }

        return output;
    }

    /**
     * Export document content (without preamble)
     */
    protected exportDocumentContent(
        doc: OrgDocumentNode,
        state: ExportState,
        opts: LatexExportOptions
    ): string {
        const parts: string[] = [];

        // Export preamble section if present
        if (doc.section) {
            const sectionContent = this.exportSection(doc.section, state);
            if (sectionContent.trim()) {
                parts.push(sectionContent);
            }
        }

        // Export headlines
        for (const headline of doc.children) {
            if (shouldExport(headline, state.options)) {
                parts.push(this.exportHeadline(headline, state, opts));
            }
        }

        return parts.join('\n\n');
    }

    /**
     * Export a single element
     */
    exportElement(element: OrgElement, state: ExportState): string {
        // Handle affiliated keywords
        let prefix = '';
        if (element.affiliated) {
            prefix = this.exportAffiliatedKeywords(element.affiliated, state);
        }

        const content = this.exportElementContent(element, state);
        let result = prefix + content;

        // Run element filter hooks
        result = exportHookRegistry.runElementFilters(result, {
            element,
            backend: 'latex',
            options: state.options,
        });

        return result;
    }

    /**
     * Export element content (without affiliated keywords)
     */
    protected exportElementContent(element: OrgElement, state: ExportState): string {
        const opts = state.options as LatexExportOptions;

        switch (element.type) {
            case 'headline':
                return this.exportHeadline(element as HeadlineElement, state, opts);
            case 'section':
                return this.exportSection(element as SectionElement, state);
            case 'paragraph':
                return this.exportParagraph(element as ParagraphElement, state);
            case 'src-block':
                return this.exportSrcBlock(element as SrcBlockElement, state, opts);
            case 'example-block':
                return this.exportExampleBlock(element as ExampleBlockElement, state);
            case 'quote-block':
                return this.exportQuoteBlock(element as QuoteBlockElement, state);
            case 'center-block':
                return this.exportCenterBlock(element as CenterBlockElement, state);
            case 'special-block':
                return this.exportSpecialBlock(element as SpecialBlockElement, state);
            case 'verse-block':
                return this.exportVerseBlock(element as VerseBlockElement, state);
            case 'latex-environment':
                return this.exportLatexEnvironment(element as LatexEnvironmentElement, state);
            case 'table':
                return this.exportTable(element as TableElement, state, opts);
            case 'plain-list':
                return this.exportPlainList(element as PlainListElement, state);
            case 'drawer':
                return this.exportDrawer(element as DrawerElement, state);
            case 'property-drawer':
                return ''; // Property drawers are metadata, never exported
            case 'keyword':
                return this.exportKeyword(element as KeywordElement, state);
            case 'horizontal-rule':
                return '\\noindent\\rule{\\textwidth}{0.4pt}\n';
            case 'comment-block': {
                const block = element as OrgElement & { properties?: { value?: string } };
                const value = block.properties?.value ?? '';
                if (!value.trim()) return '';
                return value.split('\n').map(l => `% ${l}`).join('\n') + '\n';
            }
            case 'comment': {
                const c = element as OrgElement & { properties?: { value?: string } };
                return `% ${c.properties?.value ?? ''}\n`;
            }
            case 'fixed-width':
                return this.exportFixedWidth(element as FixedWidthElement, state);
            case 'footnote-definition':
                return ''; // Handled via \footnote commands
            case 'export-block':
                return this.exportExportBlock(element as ExportBlockElement, state);
            default:
                return `% Unknown element type: ${element.type}\n`;
        }
    }

    /**
     * Export a single object (inline element)
     */
    exportObject(object: OrgObject, state: ExportState): string {
        switch (object.type) {
            case 'bold':
                return this.exportBold(object as BoldObject, state);
            case 'italic':
                return this.exportItalic(object as ItalicObject, state);
            case 'underline':
                return this.exportUnderline(object as UnderlineObject, state);
            case 'strike-through':
                return this.exportStrikeThrough(object as StrikeThroughObject, state);
            case 'code':
                return this.exportCode(object as CodeObject, state);
            case 'command':
                return this.exportCommand(object as CommandObject, state);
            case 'verbatim':
                return this.exportVerbatim(object as VerbatimObject, state);
            case 'link':
                return this.exportLink(object as LinkObject, state);
            case 'timestamp':
                return this.exportTimestamp(object as TimestampObject, state);
            case 'entity':
                return this.exportEntity(object as EntityObject, state);
            case 'latex-fragment':
                return this.exportLatexFragment(object as LatexFragmentObject, state);
            case 'subscript':
                return this.exportSubscript(object as SubscriptObject, state);
            case 'superscript':
                return this.exportSuperscript(object as SuperscriptObject, state);
            case 'footnote-reference':
                return this.exportFootnoteReference(object as FootnoteReferenceObject, state);
            case 'statistics-cookie':
                return this.exportStatisticsCookie(object as StatisticsCookieObject, state);
            case 'target':
                return this.exportTarget(object as TargetObject, state);
            case 'radio-target':
                return this.exportRadioTarget(object as RadioTargetObject, state);
            case 'line-break':
                return '\\\\\n';
            case 'plain-text':
                return escapeString((object as PlainTextObject).properties.value, 'latex');
            case 'inline-src-block':
                return this.exportInlineSrcBlock(object as InlineSrcBlockObject, state);
            case 'inline-babel-call':
                return this.exportInlineBabelCall(object as InlineBabelCallObject, state);
            case 'export-snippet':
                return this.exportExportSnippet(object as ExportSnippetObject, state);
            case 'macro':
                return this.exportMacro(object as MacroObject, state);
            case 'table-cell':
                return this.exportTableCell(object as TableCellObject, state);
            case 'citation':
                return this.exportCitation(object as any, state);
            default:
                return `% Unknown object type: ${object.type}`;
        }
    }

    /**
     * Export affiliated keywords for LaTeX
     */
    exportAffiliatedKeywords(affiliated: AffiliatedKeywords, state: ExportState): string {
        // Most affiliated keywords are handled inline with the element
        // Return empty - specific elements handle their own affiliated keywords
        return '';
    }

    // =========================================================================
    // Element Exporters
    // =========================================================================

    protected exportHeadline(
        headline: HeadlineElement,
        state: ExportState,
        opts: LatexExportOptions,
        inheritedUnnumbered?: string
    ): string {
        const level = headline.properties.level;
        const startLevel = opts.headlineStartLevel || 1;
        const sectionIndex = Math.min(level + startLevel, LATEX_SECTIONS.length - 1);
        const sectionCmd = LATEX_SECTIONS[sectionIndex];

        // Build title content
        let title = headline.properties.title
            ? exportObjects(headline.properties.title, this, state)
            : escapeString(headline.properties.rawValue, 'latex');

        // Add TODO keyword if present (controlled by includeTodo option)
        if (headline.properties.todoKeyword && state.options.includeTodo !== false) {
            title = `\\textbf{${headline.properties.todoKeyword}} ${title}`;
        }

        // Add priority cookie if present (controlled by includePriority option)
        if (headline.properties.priority && state.options.includePriority === true) {
            title = `[\\#${headline.properties.priority}] ${title}`;
        }

        // Add tags if present (controlled by includeTags option)
        const tags = headline.properties.tags;
        if (tags.length > 0 && state.options.includeTags !== false) {
            const tagsStr = tags.map(t => escapeString(t, 'latex')).join(':');
            title = `${title} \\hfill :${tagsStr}:`;
        }

        const parts: string[] = [];

        // Section command. :UNNUMBERED: is inherited by subheadings (Emacs org behavior).
        const ownUnnumbered = headline.propertiesDrawer?.UNNUMBERED?.trim().toLowerCase();
        const effectiveUnnumbered = ownUnnumbered ?? inheritedUnnumbered;
        const isUnnumbered = !!effectiveUnnumbered && effectiveUnnumbered !== 'nil';
        const starred = (state.options.sectionNumbers === false || tags.includes('nonum') || isUnnumbered) ? '*' : '';
        parts.push(`${sectionCmd}${starred}{${title}}`);
        if (isUnnumbered && effectiveUnnumbered !== 'notoc' && sectionIndex < LATEX_SECTIONS.length - 1) {
            const tocLevel = sectionCmd.slice(1);
            parts.push(`\\addcontentsline{toc}{${tocLevel}}{${title}}`);
        }

        // Add label for cross-references
        // Must match collectTargets() ID generation for [[*Headline]] links to work
        const label = headline.properties.customId ||
            headline.properties.id ||
            generateId(headline.properties.rawValue);
        parts.push(`\\label{${label}}`);

        // Section content
        if (headline.section) {
            parts.push(this.exportSection(headline.section, state));
        }

        // Child headlines (propagate UNNUMBERED to descendants)
        const childInherited = isUnnumbered ? effectiveUnnumbered : inheritedUnnumbered;
        for (const child of headline.children) {
            if (shouldExport(child, state.options)) {
                parts.push(this.exportHeadline(child, state, opts, childInherited));
            }
        }

        return parts.join('\n');
    }

    protected exportSection(section: SectionElement, state: ExportState): string {
        const parts: string[] = [];
        for (const child of section.children) {
            parts.push(this.exportElement(child, state));
        }
        return parts.join('\n\n');
    }

    protected exportParagraph(paragraph: ParagraphElement, state: ExportState): string {
        // Pass affiliated keywords to child objects (for image captions)
        const previousAffiliated = state.currentAffiliated;
        state.currentAffiliated = paragraph.affiliated;

        const children = settleLineBreaks(paragraph.children, !!state.options.preserveBreaks);
        const content = exportObjects(children, this, state);

        // Restore previous state
        state.currentAffiliated = previousAffiliated;

        return content + '\n';
    }

    protected exportSrcBlock(
        block: SrcBlockElement,
        state: ExportState,
        opts: LatexExportOptions
    ): string {
        const lang = block.properties.language || 'text';
        const code = block.properties.value;

        // Parse :exports header argument
        const params = block.properties.parameters || '';
        const exportsMatch = params.match(/:exports\s+(\w+)/i);
        const exports = exportsMatch ? exportsMatch[1].toLowerCase() : 'both';

        // Handle :exports none - skip both code and results
        if (exports === 'none') {
            state.skipNextResults = true;
            return '';
        }

        // Handle :exports results - skip code, include results
        if (exports === 'results') {
            state.skipNextResults = false; // Don't skip results
            return '';
        }

        // Handle :exports code - include code, skip results
        if (exports === 'code') {
            state.skipNextResults = true;
        } else {
            // :exports both (default) - include both
            state.skipNextResults = false;
        }

        // Check for affiliated keywords (caption/name)
        const hasCaption = block.affiliated?.caption || block.affiliated?.name;

        // Build minted options string
        const mintedOpts = opts.mintedOptions || '';

        // Use minted or listings
        let codeBlock: string;
        if (opts.minted) {
            const mintedLang = this.mapLanguageForMinted(lang);
            const mintedOptsStr = mintedOpts ? `[${mintedOpts}]` : '';
            codeBlock = `\\begin{minted}${mintedOptsStr}{${mintedLang}}\n${code}\n\\end{minted}`;
        } else if (opts.listings) {
            codeBlock = `\\begin{lstlisting}[language=${this.mapLanguage(lang)}]\n${code}\n\\end{lstlisting}`;
        } else {
            // Fallback to verbatim
            codeBlock = `\\begin{verbatim}\n${code}\n\\end{verbatim}`;
        }

        // Wrap in listing environment if there's a caption or name
        if (hasCaption) {
            const placement = opts.floatPlacement || 'htbp';
            let result = `\\begin{listing}[${placement}]\n${codeBlock}\n`;

            // Build caption with label from #+name:
            if (block.affiliated?.caption) {
                const caption = Array.isArray(block.affiliated.caption)
                    ? block.affiliated.caption[1]
                    : block.affiliated.caption;
                // Parse caption for inline objects (citations, links, markup, labels, etc.)
                const captionObjects = parseObjects(caption);
                const captionLatex = exportObjects(captionObjects, this, state);

                // Add #+name: as label inside caption
                const nameLabel = block.affiliated.name ? `\\label{${sanitizeLatexLabel(block.affiliated.name)}}` : '';
                result += `\\caption{${nameLabel}${captionLatex}}\n`;
            } else if (block.affiliated?.name) {
                // Just name, no caption
                result += `\\label{${sanitizeLatexLabel(block.affiliated.name)}}\n`;
            }

            result += '\\end{listing}';
            return result;
        }

        return codeBlock;
    }

    private exportExampleBlock(block: ExampleBlockElement, state: ExportState): string {
        return `\\begin{verbatim}\n${block.properties.value}\n\\end{verbatim}\n`;
    }

    private exportQuoteBlock(block: QuoteBlockElement, state: ExportState): string {
        const content = block.children
            .map(child => this.exportElement(child, state))
            .join('\n');
        return `\\begin{quote}\n${content}\\end{quote}\n`;
    }

    private exportCenterBlock(block: CenterBlockElement, state: ExportState): string {
        const content = block.children
            .map(child => this.exportElement(child, state))
            .join('\n');
        return `\\begin{center}\n${content}\\end{center}\n`;
    }

    protected exportSpecialBlock(block: SpecialBlockElement, state: ExportState): string {
        const blockType = block.properties.blockType.toLowerCase();
        const content = block.children
            .map(child => this.exportElement(child, state))
            .join('\n');

        // Check registry for custom handler first
        const customResult = blockExportRegistry.export(blockType, content, 'latex', {});
        if (customResult !== undefined) {
            return customResult;
        }

        // Handle common LaTeX environments
        switch (blockType) {
            case 'abstract':
                return `\\begin{abstract}\n${content}\\end{abstract}\n`;
            case 'proof':
                return `\\begin{proof}\n${content}\\end{proof}\n`;
            case 'theorem':
            case 'lemma':
            case 'corollary':
            case 'definition':
            case 'example':
            case 'remark':
                return `\\begin{${blockType}}\n${content}\\end{${blockType}}\n`;
            default:
                // Try to use as environment name
                return `\\begin{${blockType}}\n${content}\\end{${blockType}}\n`;
        }
    }

    private exportVerseBlock(block: VerseBlockElement, state: ExportState): string {
        const lines = block.properties.value.split('\n');
        const content = lines
            .map(line => escapeString(line, 'latex'))
            .join(' \\\\\n');
        return `\\begin{verse}\n${content}\n\\end{verse}\n`;
    }

    private exportLatexEnvironment(env: LatexEnvironmentElement, state: ExportState): string {
        // Already valid LaTeX, pass through
        return env.properties.value + '\n';
    }

    private exportTable(
        table: TableElement,
        state: ExportState,
        opts: LatexExportOptions
    ): string {
        // Skip tables if includeTables is false
        if (state.options.includeTables === false) {
            return '';
        }

        if (table.properties.tableType === 'table.el') {
            return `\\begin{verbatim}\n${table.properties.value || ''}\n\\end{verbatim}\n`;
        }

        // Determine column count
        const firstDataRow = table.children.find(r => r.properties.rowType === 'standard');
        const colCount = firstDataRow?.children.length || 1;
        const colSpec = 'l'.repeat(colCount);

        // Apply ATTR_LATEX options (parsed up front so the environment can drive
        // the float-wrapper decision below — longtable is page-breaking and must
        // NOT be nested inside a table float).
        let actualColSpec = colSpec;
        let width = '';
        let environment = 'tabular';
        if (table.affiliated?.attr?.latex) {
            const latexAttr = table.affiliated.attr.latex;
            if (latexAttr.align) {
                // Strip outer braces if present — we wrap in {} when emitting
                let align = latexAttr.align;
                if (align.startsWith('{') && align.endsWith('}')) {
                    align = align.slice(1, -1);
                }
                actualColSpec = align;
            }
            if (latexAttr.width) {
                width = latexAttr.width;
            }
            if (latexAttr.environment) {
                environment = latexAttr.environment;
            }
        }

        const isLongtable = environment === 'longtable';

        // Resolve caption/label once; both the float path and the longtable path
        // need them, but they place them differently.
        let captionLatex = '';
        if (table.affiliated?.caption) {
            const caption = Array.isArray(table.affiliated.caption)
                ? table.affiliated.caption[1]
                : table.affiliated.caption;
            // Parse caption for inline objects (citations, links, markup, etc.)
            const captionObjects = parseObjects(caption);
            captionLatex = exportObjects(captionObjects, this, state);
        }
        // Sanitized so the emitted \label matches the \ref a fuzzy link produces
        // for the same #+NAME (both run through sanitizeLatexLabel).
        const labelName = table.affiliated?.name ? sanitizeLatexLabel(table.affiliated.name) : undefined;

        // Check for affiliated keywords
        let wrapper = '';
        let endWrapper = '';

        if (isLongtable) {
            // longtable is its own page-breaking float: it manages caption,
            // label, and cross-page header repetition internally. Wrapping it in
            // a table float would pin it to a single page and break pagination.
            wrapper = '';
            endWrapper = '';
        } else if (table.affiliated?.caption || table.affiliated?.name) {
            wrapper = '\\begin{table}[' + (opts.floatPlacement || 'htbp') + ']\n\\centering\n';
            endWrapper = '';

            if (captionLatex) {
                endWrapper += `\\caption{${captionLatex}}\n`;
            }

            if (labelName) {
                endWrapper += `\\label{${labelName}}\n`;
            }

            endWrapper += '\\end{table}\n';
        } else {
            // No caption/name: not a float. Wrap in a center environment like
            // org-mode's LaTeX exporter does, which centers the table and adds
            // vertical space before and after it (otherwise the tabular sits
            // flush against the surrounding paragraphs).
            wrapper = '\\begin{center}\n';
            endWrapper = '\\end{center}\n';
        }

        // Booktabs rules (\toprule, \midrule, \bottomrule) are incompatible with
        // vertical lines (|) in column specs — they produce gaps at intersections.
        // Fall back to \hline when the column spec contains vertical separators.
        const hasVerticalLines = actualColSpec.includes('|');
        const useBooktabs = opts.booktabs && !hasVerticalLines;

        const topRule = useBooktabs ? '\\toprule\n' : '\\hline\n';
        const midRule = useBooktabs ? '\\midrule\n' : '\\hline\n';
        const bottomRule = useBooktabs ? '\\bottomrule\n' : '\\hline\n';

        const renderRow = (row: typeof table.children[number]): string => {
            const cells = row.children.map(cell => {
                if (cell.children) {
                    return exportObjects(cell.children, this, state);
                }
                return escapeString(cell.properties.value, 'latex');
            });
            return cells.join(' & ') + ' \\\\\n';
        };

        let tabular = '';

        if (isLongtable) {
            // longtable manages its own page breaking and header repetition.
            // Split the rows into a header block (everything before the first
            // rule) and the body, then emit the \endfirsthead / \endhead /
            // \endfoot / \endlastfoot scaffolding so the header repeats on every
            // page and the table breaks cleanly across pages.
            const firstRuleIdx = table.children.findIndex(r => r.properties.rowType === 'rule');
            const headerRows = firstRuleIdx > 0
                ? table.children.slice(0, firstRuleIdx).filter(r => r.properties.rowType === 'standard')
                : [];
            const bodyStart = firstRuleIdx >= 0 ? firstRuleIdx + 1 : 0;
            const bodyRows = table.children
                .slice(bodyStart)
                .filter(r => r.properties.rowType === 'standard');

            const headerLatex = headerRows.map(renderRow).join('');

            tabular = `\\begin{longtable}{${actualColSpec}}\n`;

            // Caption and label live inside the longtable, on the first line,
            // terminated by \\ so they participate in page breaking.
            if (captionLatex) {
                tabular += `\\caption{${captionLatex}}`;
                if (labelName) {
                    tabular += `\\label{${labelName}}`;
                }
                tabular += '\\\\\n';
            } else if (labelName) {
                tabular += `\\label{${labelName}}\\\\\n`;
            }

            // First-page head.
            tabular += topRule + headerLatex + midRule + '\\endfirsthead\n';
            // Subsequent-page head.
            tabular += `\\multicolumn{${colCount}}{l}{\\textit{(Continued from previous page)}}\\\\\n`;
            tabular += topRule + headerLatex + midRule + '\\endhead\n';
            // Foot on every page but the last.
            tabular += midRule;
            tabular += `\\multicolumn{${colCount}}{r}{\\textit{(Continued on next page)}}\\\\\n`;
            tabular += '\\endfoot\n';
            // Foot on the last page.
            tabular += bottomRule + '\\endlastfoot\n';

            tabular += bodyRows.map(renderRow).join('');
            tabular += '\\end{longtable}\n';

            return wrapper + tabular + endWrapper;
        }

        // Build table environment opening
        // tabularx uses: \begin{tabularx}{width}{colspec}
        // tabular uses:  \begin{tabular}{colspec}
        if (environment === 'tabularx' && width) {
            tabular = `\\begin{tabularx}{${width}}{${actualColSpec}}\n`;
        } else {
            tabular = `\\begin{${environment}}{${actualColSpec}}\n`;
        }

        tabular += topRule;

        for (const row of table.children) {
            if (row.properties.rowType === 'rule') {
                tabular += midRule;
                continue;
            }
            tabular += renderRow(row);
        }

        tabular += bottomRule;

        tabular += `\\end{${environment}}\n`;

        // Shrink over-wide tables to fit the text width. A plain tabular with
        // l/c/r columns does not wrap or scale, so long cell content runs past
        // the right margin. Wrapping it in adjustbox with max width=\textwidth
        // scales oversized tables down to fit while leaving narrower tables
        // untouched. Skip this for tabularx/longtable (which manage their own
        // width) and when the user set an explicit ATTR_LATEX :width.
        if (opts.fitTablesToTextWidth && environment === 'tabular' && !width) {
            tabular = `\\begin{adjustbox}{max width=\\textwidth}\n${tabular}\\end{adjustbox}\n`;
        }

        return wrapper + tabular + endWrapper;
    }

    protected exportPlainList(list: PlainListElement, state: ExportState): string {
        const listType = list.properties.listType;
        let envName: string;

        switch (listType) {
            case 'ordered':
                envName = 'enumerate';
                break;
            case 'descriptive':
                envName = 'description';
                break;
            default:
                envName = 'itemize';
        }

        let latex = `\\begin{${envName}}\n`;

        for (const item of list.children) {
            latex += this.exportListItem(item, state, listType);
        }

        latex += `\\end{${envName}}\n`;
        return latex;
    }

    protected exportListItem(item: ItemElement, state: ExportState, listType: string): string {
        let latex = '';

        if (listType === 'descriptive' && item.properties.tag) {
            const tag = exportObjects(item.properties.tag, this, state);
            latex = `\\item[${tag}] `;
        } else {
            latex = '\\item ';
            if (item.properties.checkbox) {
                const box = item.properties.checkbox === 'on' ? '$\\boxtimes$' :
                    item.properties.checkbox === 'trans' ? '$\\boxminus$' :
                        '$\\square$';
                latex += box + ' ';
            }
        }

        // Export item content
        for (const child of item.children) {
            latex += this.exportElement(child, state);
        }

        return latex + '\n';
    }

    private exportDrawer(drawer: DrawerElement, state: ExportState): string {
        const drawerName = drawer.properties.name.toUpperCase();

        // Check includeDrawers option
        const includeDrawers = state.options.includeDrawers;

        // Skip all drawers if includeDrawers is false
        if (includeDrawers === false) {
            return '';
        }

        // If includeDrawers is an array, only include listed drawers
        if (Array.isArray(includeDrawers)) {
            if (!includeDrawers.some(d => d.toUpperCase() === drawerName)) {
                return '';
            }
        }

        // Skip PROPERTIES drawer always (it's metadata)
        if (drawerName === 'PROPERTIES') {
            return '';
        }

        // Export drawer contents
        let content = '';
        for (const child of drawer.children) {
            content += this.exportElement(child, state);
        }

        // Wrap in a comment block or environment based on drawer type
        if (drawerName === 'LOGBOOK') {
            // LOGBOOK contains clock entries
            if (state.options.includeClocks === false) {
                return '';
            }
            return `% LOGBOOK\n${content}`;
        }

        return content;
    }

    private exportKeyword(keyword: KeywordElement, state: ExportState): string {
        const key = keyword.properties.key.toUpperCase();
        if (key === 'TOC') {
            return '\\tableofcontents\n';
        }
        // Pass raw LaTeX through for #+LATEX: ...
        if (key === 'LATEX') {
            return keyword.properties.value + '\n';
        }
        return '';
    }

    private exportFixedWidth(element: FixedWidthElement, state: ExportState): string {
        // Check if we should skip this results block (based on :exports header)
        if (state.skipNextResults) {
            state.skipNextResults = false; // Reset the flag
            return '';
        }

        return `\\begin{verbatim}\n${element.properties.value}\n\\end{verbatim}\n`;
    }

    private exportExportBlock(block: ExportBlockElement, state: ExportState): string {
        if (block.properties.backend.toLowerCase() === 'latex') {
            return block.properties.value + '\n';
        }
        return '';
    }

    // =========================================================================
    // Object Exporters
    // =========================================================================

    protected exportBold(obj: BoldObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        return `\\textbf{${content}}`;
    }

    private exportItalic(obj: ItalicObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        return `\\textit{${content}}`;
    }

    private exportUnderline(obj: UnderlineObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        return `\\underline{${content}}`;
    }

    private exportStrikeThrough(obj: StrikeThroughObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        return `\\sout{${content}}`;
    }

    private exportCode(obj: CodeObject, state: ExportState): string {
        // Use verb for inline code, handling special characters
        const value = obj.properties.value;
        // Find a delimiter not in the content
        const delimiters = '|!@#$%^&*()_+-=[]{}:;<>,.?/';
        let delimiter = '|';
        for (const d of delimiters) {
            if (!value.includes(d)) {
                delimiter = d;
                break;
            }
        }
        return `\\verb${delimiter}${value}${delimiter}`;
    }

    private exportCommand(obj: CommandObject, state: ExportState): string {
        // Emacs-style command markup `command' - export as breakable \texttt{}
        return `\\texttt{${breakableInlineCode(obj.properties.value)}}`;
    }

    private exportVerbatim(obj: VerbatimObject, state: ExportState): string {
        // Breakable so long dotted identifiers wrap instead of overflowing (#53).
        return `\\texttt{${breakableInlineCode(obj.properties.value)}}`;
    }

    private exportLink(link: LinkObject, state: ExportState): string {
        const { linkType, path, rawLink } = link.properties;

        const description = link.children
            ? exportObjects(link.children, this, state)
            : escapeString(rawLink || path, 'latex');

        // Lab item IDs ([[item:S-7K3QX9]]) export as the ID, not a link
        if (linkType === 'item') {
            return link.children ? description : exportItemLink(path, undefined, 'latex');
        }

        // Handle different link types
        switch (linkType) {
            case 'http':
            case 'https':
                // \url is fully verbatim (raw URL); \href needs only %/#/\ escaped
                // — general LaTeX escaping would corrupt _ & ~ in the target.
                const rawUrl = rawLink || path;
                if (link.children) {
                    return `\\href{${escapeLatexUrl(rawUrl)}}{${description}}`;
                }
                return `\\url{${rawUrl}}`;

            case 'file':
                // Check if it's an image
                if (/\.(png|jpg|jpeg|gif|pdf|eps|svg)$/i.test(path)) {
                    return this.exportImage(path, link, state);
                }
                return `\\href{file:${escapeLatexUrl(path)}}{${description}}`;

            case 'id':
            case 'internal':
                return `\\hyperref[${path}]{${description}}`;

            case 'headline':
                // Link to headline: [[*Headline Text]] -> \hyperref[label]{description}
                // Remove leading * to get headline text
                const headlineText = path.startsWith('*') ? path.slice(1) : path;
                // Look up the headline's label from state.targets (populated by collectTargets)
                const headlineId = state.targets.get(headlineText) || generateId(headlineText);
                // Use headline text as description if no explicit description
                const headlineDesc = link.children
                    ? exportObjects(link.children, this, state)
                    : escapeString(headlineText, 'latex');
                return `\\hyperref[${headlineId}]{${headlineDesc}}`;

            case 'custom-id':
                // Link to custom ID: [[#custom-id]] -> \hyperref[custom-id]{description}
                const customId = path.startsWith('#') ? path.slice(1) : path;
                return `\\hyperref[${customId}]{${description}}`;

            case 'fuzzy':
                // Fuzzy link - could be to a target, headline, or named element.
                // A #+NAME:-labeled element (table/figure/equation) is emitted
                // with \label{<name>}, so resolve to that raw name: a bare link
                // becomes a numbered \ref (e.g. "Table 1") and a described link
                // points its text at the label. Checked before the headline
                // fallback so the generated org-… id is never used for these.
                if (state.namedElements?.has(path)) {
                    // Sanitize to match the \label emitted for the element, so
                    // names with %, spaces, parens, … resolve and don't inject a
                    // comment into \ref.
                    const namedKey = sanitizeLatexLabel(path);
                    if (link.children) {
                        const namedDesc = exportObjects(link.children, this, state);
                        return `\\hyperref[${namedKey}]{${namedDesc}}`;
                    }
                    return `\\ref{${namedKey}}`;
                }
                // Use path as description if no explicit description
                const fuzzyDesc = link.children
                    ? exportObjects(link.children, this, state)
                    : escapeString(path, 'latex');
                // Try to find in targets first, then customIds
                if (state.targets.has(path)) {
                    return `\\hyperref[${state.targets.get(path)}]{${fuzzyDesc}}`;
                }
                if (state.customIds.has(path)) {
                    return `\\hyperref[${state.customIds.get(path)}]{${fuzzyDesc}}`;
                }
                // Generate an ID from the path and hope it matches
                const fuzzyId = generateId(path);
                return `\\hyperref[${fuzzyId}]{${fuzzyDesc}}`;

            case 'mailto':
                return `\\href{mailto:${path}}{${description}}`;

            case 'doi':
                // DOI links - use href to doi.org
                return `\\href{https://doi.org/${path}}{${description}}`;

            // Citation types - org-ref style
            // Normalize keys: v3 format (&key1;&key2) → key1,key2
            case 'cite':
                return `\\cite{${normalizeCiteKeys(path)}}`;
            case 'citenum':
                return `\\citenum{${normalizeCiteKeys(path)}}`;
            case 'citep':
            case 'Citep':
                return `\\citep{${normalizeCiteKeys(path)}}`;
            case 'citet':
            case 'Citet':
                return `\\citet{${normalizeCiteKeys(path)}}`;
            case 'citeauthor':
                return `\\citeauthor{${normalizeCiteKeys(path)}}`;
            case 'citeyear':
                return `\\citeyear{${normalizeCiteKeys(path)}}`;
            case 'citealp':
                return `\\citealp{${normalizeCiteKeys(path)}}`;
            case 'citealt':
                return `\\citealt{${normalizeCiteKeys(path)}}`;

            // Cross-reference types - org-ref style
            case 'ref':
                return `\\ref{${path}}`;
            case 'eqref':
                return `\\eqref{${path}}`;
            case 'pageref':
                return `\\pageref{${path}}`;
            case 'nameref':
                return `\\nameref{${path}}`;
            case 'autoref':
                return `\\autoref{${path}}`;
            case 'cref':
                return `\\cref{${path}}`;
            case 'Cref':
                return `\\Cref{${path}}`;
            case 'label':
                return `\\label{${path}}`;

            case 'bibliography':
                // bibliography:file1.bib,file2.bib -> \bibliography{file1,file2}
                // Expand ~ to home directory and remove .bib extensions
                const homeDir = process.env.HOME || process.env.USERPROFILE || '';
                const bibFiles = path.split(',').map(f => {
                    let bibPath = f.trim();
                    if (bibPath.startsWith('~')) {
                        bibPath = bibPath.replace('~', homeDir);
                    }
                    return bibPath.replace(/\.bib$/i, '');
                });
                return `\\bibliography{${bibFiles.join(',')}}`;

            case 'bibstyle':
            case 'bibliographystyle':
                // bibliographystyle:unsrtnat -> \bibliographystyle{unsrtnat}
                return `\\bibliographystyle{${path}}`;

            default:
                // Check for cross-reference
                if (state.customIds.has(path)) {
                    return `\\ref{${path}}`;
                }
                return description;
        }
    }

    private exportImage(path: string, link: LinkObject, state: ExportState): string {
        const opts = state.options as LatexExportOptions;
        let width: string | undefined = opts.imageWidth || '0.8\\textwidth';
        let height: string | undefined;
        let placement = opts.floatPlacement || 'htbp';
        let caption = '';
        let label = '';

        // Extract from affiliated keywords if available
        const affiliated = state.currentAffiliated;
        if (affiliated) {
            // Get caption - can be string or [short, long] array
            if (affiliated.caption) {
                caption = Array.isArray(affiliated.caption)
                    ? affiliated.caption[1]  // Use long caption
                    : affiliated.caption;
            }
            // Get label from #+NAME:
            if (affiliated.name) {
                label = affiliated.name;
            }
            // Check for #+ATTR_LATEX options
            if (affiliated.attr.latex) {
                if (affiliated.attr.latex.width) {
                    width = affiliated.attr.latex.width;
                }
                if (affiliated.attr.latex.height) {
                    height = affiliated.attr.latex.height;
                    // When only height is specified, don't force a default width
                    if (!affiliated.attr.latex.width) {
                        width = undefined;
                    }
                }
                if (affiliated.attr.latex.placement) {
                    // Strip brackets if already present (user may write [H] or H)
                    placement = affiliated.attr.latex.placement.replace(/^\[|\]$/g, '');
                }
            }
        }

        // Build \includegraphics options
        const graphicsOpts: string[] = [];
        if (width) {
            graphicsOpts.push(`width=${width}`);
        }
        if (height) {
            graphicsOpts.push(`height=${height}`);
        }
        const graphicsOptsStr = graphicsOpts.length > 0 ? `[${graphicsOpts.join(',')}]` : '';

        let latex = `\\begin{figure}[${placement}]\n`;
        latex += '\\centering\n';
        // A file path is not LaTeX text: escaping it (e.g. _ -> \_) changes the
        // filename and breaks the include. graphicx reads the path literally;
        // modern LaTeX handles spaces and extra dots in braces.
        latex += `\\includegraphics${graphicsOptsStr}{${path}}\n`;

        if (caption) {
            // Parse caption text for inline objects (citations, links, markup, etc.)
            const captionObjects = parseObjects(caption);
            const captionLatex = exportObjects(captionObjects, this, state);
            latex += `\\caption{${captionLatex}}\n`;
        }
        if (label) {
            latex += `\\label{${sanitizeLatexLabel(label)}}\n`;
        }

        latex += '\\end{figure}';
        return latex;
    }

    private exportTimestamp(ts: TimestampObject, state: ExportState): string {
        if (!state.options.timestamps) {
            return '';
        }
        return `\\texttt{${escapeString(ts.properties.rawValue, 'latex')}}`;
    }

    private exportEntity(entity: EntityObject, state: ExportState): string {
        const latex = entity.properties.latex;
        // Check if entity requires math mode (like Emacs math-p flag)
        const entityDef = getEntity(entity.properties.name);
        if (entityDef?.mathp) {
            return `$${latex}$`;
        }
        return latex;
    }

    private exportLatexFragment(fragment: LatexFragmentObject, state: ExportState): string {
        const value = fragment.properties.value;
        // Convert TeX-primitive display math $$...$$ to the LaTeX form \[...\],
        // which amsmath prefers (better spacing, error checking). Inline $...$
        // and existing \[...\] / \(...\) pass through unchanged.
        const display = value.match(/^\$\$([\s\S]*)\$\$$/);
        if (display) {
            return `\\[${display[1]}\\]`;
        }
        return value;
    }

    private exportSubscript(obj: SubscriptObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        if (shouldRenderAsLiteral(obj, state.options)) {
            return `\\_${content}`;
        }
        return `\\textsubscript{${content}}`;
    }

    private exportSuperscript(obj: SuperscriptObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        if (shouldRenderAsLiteral(obj, state.options)) {
            return `\\^{}${content}`;
        }
        return `\\textsuperscript{${content}}`;
    }

    private exportFootnoteReference(ref: FootnoteReferenceObject, state: ExportState): string {
        const label = ref.properties.label || String(++state.footnoteCounter);

        // Get the footnote definition
        const footnote = state.footnotes.get(label);
        if (footnote?.definition) {
            const content = footnote.definition
                .map(el => this.exportElement(el as OrgElement, state))
                .join('');
            return `\\footnote{${content.trim()}}`;
        }

        // Inline footnote
        if (ref.children) {
            const content = exportObjects(ref.children, this, state);
            return `\\footnote{${content}}`;
        }

        return `\\footnotemark[${label}]`;
    }

    private exportStatisticsCookie(obj: StatisticsCookieObject, state: ExportState): string {
        // Statistics cookies are tied to planning info - hide when p:nil
        if (state.options.includePlanning === false) {
            return '';
        }
        return `\\texttt{${escapeString(obj.properties.value, 'latex')}}`;
    }

    private exportTarget(obj: TargetObject, state: ExportState): string {
        const id = generateId(obj.properties.value);
        state.targets.set(obj.properties.value, id);
        return `\\label{${id}}`;
    }

    private exportRadioTarget(obj: RadioTargetObject, state: ExportState): string {
        const content = exportObjects(obj.children, this, state);
        const id = generateId(content);
        state.radioTargets.set(content, id);
        return `\\label{${id}}${content}`;
    }

    private exportInlineSrcBlock(obj: InlineSrcBlockObject, state: ExportState): string {
        // Breakable so long inline source wraps instead of overflowing (#53).
        return `\\texttt{${breakableInlineCode(obj.properties.value)}}`;
    }

    private exportInlineBabelCall(obj: InlineBabelCallObject, state: ExportState): string {
        // Inline babel calls like call_name(args) - render as code
        let result = `call\\_${escapeString(obj.properties.call, 'latex')}`;
        if (obj.properties.insideHeader) {
            result += `[${escapeString(obj.properties.insideHeader, 'latex')}]`;
        }
        result += `(${escapeString(obj.properties.arguments || '', 'latex')})`;
        if (obj.properties.endHeader) {
            result += `[${escapeString(obj.properties.endHeader, 'latex')}]`;
        }
        return `\\texttt{${result}}`;
    }

    protected exportExportSnippet(obj: ExportSnippetObject, state: ExportState): string {
        if (obj.properties.backend.toLowerCase() === 'latex') {
            return obj.properties.value;
        }
        return '';
    }

    private exportMacro(obj: MacroObject, state: ExportState): string {
        if (!state.options.expandMacros) {
            return `\\{\\{\\{${obj.properties.key}(${obj.properties.args.join(',')})\\}\\}\\}`;
        }

        const macros = { ...BUILTIN_MACROS, ...state.options.macros };
        const expanded = expandMacro(obj.properties.key, obj.properties.args, macros);
        return escapeString(expanded, 'latex');
    }

    private exportTableCell(cell: TableCellObject, state: ExportState): string {
        if (cell.children) {
            return exportObjects(cell.children, this, state);
        }
        return escapeString(cell.properties.value, 'latex');
    }

    /**
     * Export org-cite citation to LaTeX. Handles the full
     * [cite/STYLE/VARIANTS:common-prefix; pre @key post; ...; common-suffix]
     * grammar, dispatching to natbib (bibtex backend) or biblatex commands.
     *
     * References:
     *  - org manual: https://orgmode.org/manual/Citation-handling.html
     *  - https://blog.tecosaur.com/tmio/2021-07-31-citations.html
     */
    private exportCitation(citation: any, state: ExportState): string {
        const props = citation.properties || {};
        const keys: string[] = props.keys || [];
        if (keys.length === 0) {
            return props.rawValue || '';
        }

        const opts = state.options as LatexExportOptions;
        const backend: 'bibtex' | 'biblatex' = opts.citeBackend === 'biblatex' ? 'biblatex' : 'bibtex';

        const rawStyle: string = props.style || 'default';
        const baseStyle = normalizeOrgCiteStyle(rawStyle);
        const variants: string[] = (props.variants || []).map(normalizeOrgCiteVariant);
        const variantSet = new Set(variants);

        const command = mapOrgCiteToLatex(baseStyle, variantSet, backend);

        const keyStr = keys.join(',');

        // natbib supports \cmd[pre][post]{keys}; biblatex's parametric forms
        // (\cite, \autocite, ...) also support \cmd[pre][post]{key}. We only
        // emit a [pre][post] when there is a single key (mirrors what Emacs
        // exporters do — multi-key per-reference notes have no clean LaTeX
        // analogue).
        if (keys.length === 1) {
            const ref = (props.references && props.references[0]) || {};
            const pre = (ref.prefix || props.prefix || '').trim();
            const post = (ref.suffix || props.suffix || '').trim();
            if (pre && post) {
                return `${command}[${escapeString(pre, 'latex')}][${escapeString(post, 'latex')}]{${keyStr}}`;
            }
            if (post) {
                return `${command}[${escapeString(post, 'latex')}]{${keyStr}}`;
            }
            // pre-only with no post is not expressible in natbib (single
            // bracket means post-note), so fall through and drop the prenote.
        }

        return `${command}{${keyStr}}`;
    }

    // =========================================================================
    // Document Structure
    // =========================================================================

    protected wrapInLatexDocument(
        content: string,
        meta: {
            title: string;
            author: string;
            date: string;
            email?: string;
        } & LatexExportOptions,
        _state: ExportState
    ): string {
        const parts: string[] = [];

        // If custom header is provided, use it instead of auto-generated preamble
        if (meta.customHeader) {
            parts.push(meta.customHeader);
            // Inject minted package if enabled but missing from custom header
            if (meta.minted !== false && !meta.customHeader.includes('minted')) {
                parts.push('\\usepackage[newfloat]{minted}');
            }
            parts.push('');
        } else if (meta.noDefaults) {
            // No defaults mode: only include documentclass and user preamble
            const classOpts = meta.classOptions?.length
                ? `[${meta.classOptions.join(',')}]`
                : '';
            parts.push(`\\documentclass${classOpts}{${meta.documentClass}}`);
            parts.push('');

            // Inject minted package if enabled
            if (meta.minted !== false) {
                parts.push('\\usepackage[newfloat]{minted}');
            }

            // Only user-provided preamble
            if (meta.preamble) {
                parts.push('% User preamble');
                parts.push(meta.preamble);
                parts.push('');
            }
        } else {
            // Normal mode: use document class with user-configured packages
            const classOpts = meta.classOptions?.length
                ? `[${meta.classOptions.join(',')}]`
                : '';
            parts.push(`\\documentclass${classOpts}{${meta.documentClass}}`);
            parts.push('');

            // Default packages (matching Emacs org-mode LaTeX export defaults)
            const preambleStr = meta.preamble || '';
            // Non-ASCII characters in body text are translated to LaTeX macros at
            // export time (see escapeLatex/NON_ASCII_MAP), so the output is
            // engine-agnostic. inputenc/fontenc remain to cover any incidental
            // raw UTF-8 (e.g. characters outside NON_ASCII_MAP) under pdflatex.
            parts.push('\\usepackage[utf8]{inputenc}');
            parts.push('\\usepackage[T1]{fontenc}');
            // Teach inputenc how to typeset any Unicode that reaches the output
            // verbatim (e.g. Lean/Agda source blocks), which the body-text
            // NON_ASCII_MAP translation cannot touch. amsmath/amssymb (loaded
            // below) provide the \mathbb and operator macros these expand to.
            const unicodeDecls = buildUnicodeDeclarations(content);
            if (unicodeDecls.length > 0) {
                parts.push(...unicodeDecls);
            }
            if (!preambleStr.includes('geometry')) {
                parts.push('\\usepackage[margin=1in]{geometry}');
            }
            if (!preambleStr.includes('graphicx')) {
                parts.push('\\usepackage{graphicx}');
            }
            if (!preambleStr.includes('longtable')) {
                parts.push('\\usepackage{longtable}');
            }
            if (!preambleStr.includes('wrapfig')) {
                parts.push('\\usepackage{wrapfig}');
            }
            if (!preambleStr.includes('rotating')) {
                parts.push('\\usepackage{rotating}');
            }
            if (!preambleStr.includes('ulem') && !preambleStr.includes('normalem')) {
                parts.push('\\usepackage[normalem]{ulem}');
            }
            if (!preambleStr.includes('amsmath')) {
                parts.push('\\usepackage{amsmath}');
            }
            if (!preambleStr.includes('amssymb')) {
                parts.push('\\usepackage{amssymb}');
            }
            if (!preambleStr.includes('capt-of')) {
                parts.push('\\usepackage{capt-of}');
            }

            // Hyperref (should be loaded near last)
            if (meta.hyperref !== false && !preambleStr.includes('hyperref')) {
                const hyperOpts = meta.hyperrefOptions;
                if (hyperOpts && Object.keys(hyperOpts).length > 0) {
                    const optsStr = Object.entries(hyperOpts)
                        .map(([k, v]) => v ? `${k}=${v}` : k)
                        .join(',\n            ');
                    parts.push(`\\usepackage[${optsStr}]{hyperref}`);
                } else {
                    parts.push('\\usepackage{hyperref}');
                }
            }

            // Booktabs for nicer tables
            if (meta.booktabs !== false && !preambleStr.includes('booktabs')) {
                parts.push('\\usepackage{booktabs}');
            }

            // adjustbox lets over-wide tables be scaled down to fit the margins
            // (see fitTablesToTextWidth in exportTable).
            if (meta.fitTablesToTextWidth !== false && !preambleStr.includes('adjustbox')) {
                parts.push('\\usepackage{adjustbox}');
            }

            // Inject minted package if enabled and not already in user preamble
            if (meta.minted !== false && !preambleStr.includes('minted')) {
                parts.push('\\usepackage[newfloat]{minted}');
            }
            parts.push('');

            // User preamble from defaultPreamble setting and #+LATEX_HEADER: lines
            if (meta.preamble) {
                parts.push(meta.preamble);
                parts.push('');
            }
        }

        // Title, author, date (controlled by OPTIONS)
        // Parse title for inline objects (subscripts, superscripts, entities, etc.)
        if (meta.title) {
            const titleObjects = parseObjects(meta.title);
            const titleLatex = exportObjects(titleObjects, this, _state);
            parts.push(`\\title{${titleLatex}}`);
        }

        // Include author if includeAuthor is not false
        // Parse author for inline objects (e.g., superscript affiliations)
        if (meta.author && meta.includeAuthor !== false) {
            const authorObjects = parseObjects(meta.author);
            let authorStr = exportObjects(authorObjects, this, _state);
            // Include email if includeEmail is true
            if (meta.email && meta.includeEmail === true) {
                authorStr += `\\\\\\texttt{${escapeString(meta.email, 'latex')}}`;
            }
            parts.push(`\\author{${authorStr}}`);
        }

        // Include date if includeDate is not false
        if (meta.includeDate !== false) {
            parts.push(`\\date{${meta.date}}`);
        } else {
            parts.push('\\date{}');
        }
        parts.push('');

        // Begin document
        parts.push('\\begin{document}');
        parts.push('');

        // Maketitle (only if we have title and author/date to show)
        if (meta.title) {
            parts.push('\\maketitle');
            parts.push('');
        }

        // Table of contents
        if (meta.toc) {
            parts.push('\\tableofcontents');
            parts.push('\\newpage');
            parts.push('');
        }

        // Document content
        parts.push(content);
        parts.push('');

        // Bibliography
        if (meta.bibFile) {
            parts.push('\\bibliographystyle{' + (meta.bibStyle || 'plain') + '}');
            parts.push(`\\bibliography{${meta.bibFile}}`);
            parts.push('');
        }

        // End document
        parts.push('\\end{document}');

        return parts.join('\n');
    }

    /**
     * Map org-mode language names to Pygments/minted language names
     */
    private mapLanguageForMinted(lang: string): string {
        const mapping: Record<string, string> = {
            'jupyter-python': 'python',
            'jupyter-julia': 'julia',
            'jupyter-R': 'r',
            'jupyter-r': 'r',
            'sh': 'bash',
            'shell': 'bash',
            'elisp': 'common-lisp',
            'emacs-lisp': 'common-lisp',
            'js': 'javascript',
            'ts': 'typescript',
            'py': 'python',
        };
        return mapping[lang] || lang.toLowerCase();
    }

    /**
     * Map org-mode language names to listings language names
     */
    private mapLanguage(lang: string): string {
        const mapping: Record<string, string> = {
            'python': 'Python',
            'py': 'Python',
            'jupyter-python': 'Python',
            'javascript': 'JavaScript',
            'js': 'JavaScript',
            'typescript': 'JavaScript',
            'ts': 'JavaScript',
            'java': 'Java',
            'c': 'C',
            'cpp': 'C++',
            'c++': 'C++',
            'csharp': 'C',
            'ruby': 'Ruby',
            'perl': 'Perl',
            'php': 'PHP',
            'sh': 'bash',
            'bash': 'bash',
            'shell': 'bash',
            'sql': 'SQL',
            'html': 'HTML',
            'xml': 'XML',
            'css': 'HTML',
            'latex': 'TeX',
            'tex': 'TeX',
            'lisp': 'Lisp',
            'elisp': 'Lisp',
            'scheme': 'Lisp',
            'haskell': 'Haskell',
            'ocaml': 'ML',
            'r': 'R',
            'jupyter-R': 'R',
            'matlab': 'Matlab',
            'fortran': 'Fortran',
            'go': 'Go',
            'rust': 'Rust',
            'julia': 'Python',  // Julia not in listings, use Python as fallback
            'jupyter-julia': 'Python',
        };

        return mapping[lang.toLowerCase()] || lang;
    }
}

// =============================================================================
// Export Function
// =============================================================================

/**
 * Export an org document to LaTeX
 */
export function exportToLatex(
    doc: OrgDocumentNode,
    options?: Partial<LatexExportOptions>
): string {
    if (options?.excludeNoteFootnotes !== false) {
        stripNoteFootnotes(doc);
    }
    const backend = new LatexExportBackend();
    return backend.exportDocument(doc, options);
}
