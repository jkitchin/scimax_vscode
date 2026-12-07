/**
 * Export Menu - Hierarchical org export dispatcher
 *
 * Emacs org-mode style export menu with:
 * - First level: choose export format (h=HTML, l=LaTeX, m=Markdown)
 * - Second level: format-specific export options
 * - Body-only toggle: [b] to toggle body-only export mode
 */

import { HydraMenuDefinition, HydraMenuGroup, HydraMenuItem } from '../types';
import { ExporterRegistry } from '../../export/customExporter';

// =============================================================================
// Export State
// =============================================================================

/**
 * Body-only export mode toggle state
 * When true, exports produce only the document body without wrapper/preamble
 */
let bodyOnlyMode = false;

/**
 * Get the current body-only mode state
 */
export function isBodyOnlyMode(): boolean {
    return bodyOnlyMode;
}

/**
 * Set the body-only mode state
 */
export function setBodyOnlyMode(value: boolean): void {
    bodyOnlyMode = value;
}

/**
 * Toggle body-only mode and return the new state
 */
export function toggleBodyOnlyMode(): boolean {
    bodyOnlyMode = !bodyOnlyMode;
    return bodyOnlyMode;
}

// =============================================================================
// Custom Exporters
// =============================================================================

/**
 * The custom-exporter group. Its items are rebuilt every time the menu opens
 * (see refreshCustomExporterItems) so user-defined exporters are listed by
 * name, the way a derived backend appears in the Emacs dispatcher (#56).
 */
const customExporterGroup: HydraMenuGroup = {
    title: 'Custom Exporters',
    items: [],
};

/**
 * Rebuild the custom-exporter items from the registry.
 *
 * Exported for testing; called from the menu's onShow hook.
 */
export function refreshCustomExporterItems(): void {
    const registry = ExporterRegistry.getInstance();
    const exporters = registry.getAll();
    const errorCount = registry.getLoadErrors().length;

    // Digits 1-9 are free in this menu; the letter keys are taken by formats.
    const items: HydraMenuItem[] = exporters.slice(0, 9).map((exp, i) => ({
        key: String(i + 1),
        label: exp.name,
        description: exp.description || `${exp.parent} → ${exp.outputFormat}`,
        icon: 'file-text',
        exit: 'exit' as const,
        action: 'scimax.export.customById',
        args: [exp.id],
    }));

    items.push({
        key: 'c',
        label: 'Custom exports',
        description: exporters.length > 0
            ? 'Pick from the custom exporters'
            : 'User-defined export templates',
        icon: 'extensions',
        exit: 'exit',
        action: 'scimax.export.custom',
    });

    if (errorCount > 0) {
        items.push({
            key: '!',
            label: `${errorCount} exporter(s) failed to load`,
            description: 'Show why (usually an invalid manifest.json)',
            icon: 'error',
            exit: 'exit',
            action: 'scimax.export.showExporterProblems',
        });
    }

    customExporterGroup.items = items;
}

/**
 * Main export dispatcher - first level menu
 */
export const exportMenu: HydraMenuDefinition = {
    id: 'scimax.export',
    title: 'Org Export Dispatcher',
    hint: 'Select export format... [b] toggles body-only mode',
    groups: [
        {
            title: 'Options',
            items: [
                {
                    key: 'b',
                    label: 'Body only',
                    description: 'Export without document wrapper/preamble',
                    icon: 'symbol-namespace',
                    exit: 'stay',
                    action: () => {
                        toggleBodyOnlyMode();
                    },
                    isToggle: true,
                    getToggleState: () => bodyOnlyMode,
                },
            ],
        },
        {
            title: 'Export Formats',
            items: [
                {
                    key: 'h',
                    label: 'HTML exports',
                    description: 'Export to HTML format',
                    icon: 'file-code',
                    exit: 'submenu',
                    action: 'scimax.export.html',
                },
                {
                    key: 'l',
                    label: 'LaTeX exports',
                    description: 'Export to LaTeX/PDF',
                    icon: 'file-pdf',
                    exit: 'submenu',
                    action: 'scimax.export.latex',
                },
                {
                    key: 's',
                    label: 'Beamer slides',
                    description: 'Export to Beamer slides',
                    icon: 'preview',
                    exit: 'submenu',
                    action: 'scimax.export.beamer',
                },
                {
                    key: 'm',
                    label: 'Markdown exports',
                    description: 'Export to Markdown',
                    icon: 'markdown',
                    exit: 'submenu',
                    action: 'scimax.export.markdown',
                },
                {
                    key: 'd',
                    label: 'Word document',
                    description: 'Export to Microsoft Word (.docx)',
                    icon: 'file',
                    exit: 'submenu',
                    action: 'scimax.export.docx',
                },
                {
                    key: 'j',
                    label: 'Jupyter Notebook',
                    description: 'Export to .ipynb',
                    icon: 'notebook',
                    exit: 'submenu',
                    action: 'scimax.export.jupyter',
                },
                {
                    key: 'k',
                    label: 'Clipboard exports',
                    description: 'Copy to clipboard (ox-clip)',
                    icon: 'clippy',
                    exit: 'submenu',
                    action: 'scimax.export.clipboard',
                },
            ],
        },
        customExporterGroup,
    ],
    onShow: refreshCustomExporterItems,
};

/**
 * HTML export submenu
 */
export const htmlExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.html',
    title: 'HTML Export',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'h',
                    label: 'HTML file',
                    description: 'Export to .html file',
                    icon: 'file-code',
                    exit: 'exit',
                    action: 'scimax.org.exportHtml',
                },
                {
                    key: 'o',
                    label: 'HTML and open',
                    description: 'Export and open in browser',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportHtmlOpen',
                },
                {
                    key: 'p',
                    label: 'HTML preview',
                    description: 'Preview in VS Code',
                    icon: 'preview',
                    exit: 'exit',
                    action: 'scimax.org.previewHtml',
                },
            ],
        },
    ],
};

/**
 * LaTeX export submenu
 */
export const latexExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.latex',
    title: 'LaTeX Export',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'l',
                    label: 'LaTeX file',
                    description: 'Export to .tex file',
                    icon: 'file',
                    exit: 'exit',
                    action: 'scimax.org.exportLatex',
                },
                {
                    key: 'p',
                    label: 'PDF file',
                    description: 'Export to PDF',
                    icon: 'file-pdf',
                    exit: 'exit',
                    action: 'scimax.org.exportPdf',
                },
                {
                    key: 'o',
                    label: 'PDF and open',
                    description: 'Export PDF and open',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportLatexOpen',
                },
                {
                    key: 'v',
                    label: 'Preview LaTeX',
                    description: 'Open in LaTeX Workshop',
                    icon: 'preview',
                    exit: 'exit',
                    action: 'scimax.latex.openPreview',
                },
                {
                    key: 's',
                    label: 'SyncTeX',
                    description: 'Forward sync to preview',
                    icon: 'sync',
                    exit: 'exit',
                    action: 'scimax.latex.forwardSync',
                },
            ],
        },
    ],
};

/**
 * Beamer export submenu
 */
export const beamerExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.beamer',
    title: 'Beamer Export',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'b',
                    label: 'Beamer (LaTeX)',
                    description: 'Export to Beamer .tex file',
                    icon: 'file-code',
                    exit: 'exit',
                    action: 'scimax.org.exportBeamer',
                },
                {
                    key: 'p',
                    label: 'Beamer PDF',
                    description: 'Compile Beamer to PDF',
                    icon: 'file-pdf',
                    exit: 'exit',
                    action: 'scimax.org.exportBeamerPdf',
                },
                {
                    key: 'o',
                    label: 'Beamer PDF and open',
                    description: 'Export Beamer PDF and open',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportBeamerOpen',
                },
            ],
        },
    ],
};

/**
 * Markdown export submenu
 */
export const markdownExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.markdown',
    title: 'Markdown Export',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'm',
                    label: 'Markdown file',
                    description: 'Export to .md file',
                    icon: 'markdown',
                    exit: 'exit',
                    action: 'scimax.org.exportMarkdown',
                },
                {
                    key: 'o',
                    label: 'Markdown and open',
                    description: 'Export and open',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportMarkdownOpen',
                },
            ],
        },
        {
            title: 'Marp slides',
            items: [
                {
                    key: 's',
                    label: 'Marp slides',
                    description: 'Export to a Marp deck (.md)',
                    icon: 'preview',
                    exit: 'exit',
                    action: 'scimax.org.exportMarp',
                },
                {
                    key: 'S',
                    label: 'Marp slides and open',
                    description: 'Export the deck and open the .md',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportMarpOpen',
                },
                {
                    key: 'p',
                    label: 'Marp slides and present',
                    description: 'Export the deck and start the slideshow',
                    icon: 'play',
                    exit: 'exit',
                    action: 'scimax.org.exportMarpPresent',
                },
            ],
        },
    ],
};

/**
 * DOCX export submenu
 * Export to Microsoft Word (.docx) format
 */
export const docxExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.docx',
    title: 'Word Document Export',
    hint: 'Export to Microsoft Word format with syntax highlighting',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'd',
                    label: 'Word document',
                    description: 'Export to .docx file',
                    icon: 'file',
                    exit: 'exit',
                    action: 'scimax.org.exportDocx',
                },
                {
                    key: 'o',
                    label: 'Word and open',
                    description: 'Export and open in Word',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportDocxOpen',
                },
            ],
        },
    ],
};

/**
 * Jupyter Notebook export submenu
 * Export to Jupyter Notebook (.ipynb) format
 */
export const jupyterExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.jupyter',
    title: 'Jupyter Notebook Export',
    hint: 'Export to Jupyter Notebook format (ox-ipynb compatible)',
    parent: 'scimax.export',
    groups: [
        {
            items: [
                {
                    key: 'j',
                    label: 'Jupyter Notebook',
                    description: 'Export to .ipynb file',
                    icon: 'notebook',
                    exit: 'exit',
                    action: 'scimax.org.exportIpynb',
                },
                {
                    key: 'o',
                    label: 'Notebook and open',
                    description: 'Export and open in notebook viewer',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.org.exportIpynbOpen',
                },
                {
                    key: 'p',
                    label: 'Participant notebook',
                    description: 'Export with solutions stripped (for teaching)',
                    icon: 'mortar-board',
                    exit: 'exit',
                    action: 'scimax.org.exportIpynbParticipant',
                },
            ],
        },
    ],
};

/**
 * Clipboard export submenu (ox-clip style)
 * Copy formatted content to clipboard for pasting into email, Word, etc.
 */
export const clipboardExportMenu: HydraMenuDefinition = {
    id: 'scimax.export.clipboard',
    title: 'Clipboard Export',
    hint: 'Copy to clipboard for pasting into other apps',
    parent: 'scimax.export',
    groups: [
        {
            title: 'HTML',
            items: [
                {
                    key: 'h',
                    label: 'HTML (rich)',
                    description: 'Copy as formatted rich text',
                    icon: 'file-code',
                    exit: 'exit',
                    action: 'scimax.org.clipboardHtmlRich',
                },
                {
                    key: 'H',
                    label: 'HTML (source)',
                    description: 'Copy HTML source code',
                    icon: 'code',
                    exit: 'exit',
                    action: 'scimax.org.clipboardHtmlSource',
                },
            ],
        },
        {
            title: 'Other Formats',
            items: [
                {
                    key: 'l',
                    label: 'LaTeX',
                    description: 'Copy LaTeX source',
                    icon: 'file',
                    exit: 'exit',
                    action: 'scimax.org.clipboardLatex',
                },
                {
                    key: 'm',
                    label: 'Markdown',
                    description: 'Copy Markdown source',
                    icon: 'markdown',
                    exit: 'exit',
                    action: 'scimax.org.clipboardMarkdown',
                },
            ],
        },
    ],
};

// =============================================================================
// Markdown File Export Menus (for .md files, using pandoc)
// =============================================================================

/**
 * Main markdown file export dispatcher
 * Shown when C-c C-e is pressed in a markdown file
 */
export const mdFileExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export',
    title: 'Markdown Export Dispatcher',
    hint: 'Export markdown (org without pandoc; the rest via pandoc)',
    groups: [
        {
            title: 'Export Formats',
            items: [
                {
                    key: 'o',
                    label: 'Org file',
                    description: 'Convert to org-mode (.org)',
                    icon: 'file-text',
                    exit: 'submenu',
                    action: 'scimax.markdown.export.org',
                },
                {
                    key: 'h',
                    label: 'HTML exports',
                    description: 'Export to HTML format',
                    icon: 'file-code',
                    exit: 'submenu',
                    action: 'scimax.markdown.export.html',
                },
                {
                    key: 'p',
                    label: 'PDF exports',
                    description: 'Export to PDF (requires LaTeX)',
                    icon: 'file-pdf',
                    exit: 'submenu',
                    action: 'scimax.markdown.export.pdf',
                },
                {
                    key: 'd',
                    label: 'Word document',
                    description: 'Export to Microsoft Word (.docx)',
                    icon: 'file',
                    exit: 'submenu',
                    action: 'scimax.markdown.export.docx',
                },
                {
                    key: 'l',
                    label: 'LaTeX exports',
                    description: 'Export to LaTeX',
                    icon: 'file-pdf',
                    exit: 'submenu',
                    action: 'scimax.markdown.export.latex',
                },
            ],
        },
    ],
};

export const mdOrgExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export.org',
    title: 'Markdown → Org',
    parent: 'scimax.markdown.export',
    groups: [
        {
            items: [
                {
                    key: 'f',
                    label: 'Org file',
                    description: 'Export to .org file',
                    icon: 'file-text',
                    exit: 'exit',
                    action: 'scimax.markdown.exportOrg',
                },
                {
                    key: 'o',
                    label: 'Org and open',
                    description: 'Export and open in the editor',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.markdown.exportOrgOpen',
                },
            ],
        },
    ],
};

export const mdHtmlExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export.html',
    title: 'Markdown → HTML',
    parent: 'scimax.markdown.export',
    groups: [
        {
            items: [
                {
                    key: 'h',
                    label: 'HTML file',
                    description: 'Export to .html file',
                    icon: 'file-code',
                    exit: 'exit',
                    action: 'scimax.markdown.exportHtml',
                },
                {
                    key: 'o',
                    label: 'HTML and open',
                    description: 'Export and open in browser',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.markdown.exportHtmlOpen',
                },
            ],
        },
    ],
};

export const mdPdfExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export.pdf',
    title: 'Markdown → PDF',
    parent: 'scimax.markdown.export',
    groups: [
        {
            items: [
                {
                    key: 'p',
                    label: 'PDF file',
                    description: 'Export to .pdf file',
                    icon: 'file-pdf',
                    exit: 'exit',
                    action: 'scimax.markdown.exportPdf',
                },
                {
                    key: 'o',
                    label: 'PDF and open',
                    description: 'Export and open',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.markdown.exportPdfOpen',
                },
            ],
        },
    ],
};

export const mdDocxExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export.docx',
    title: 'Markdown → Word',
    parent: 'scimax.markdown.export',
    groups: [
        {
            items: [
                {
                    key: 'd',
                    label: 'Word document',
                    description: 'Export to .docx file',
                    icon: 'file',
                    exit: 'exit',
                    action: 'scimax.markdown.exportDocx',
                },
                {
                    key: 'o',
                    label: 'Word and open',
                    description: 'Export and open in Word',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.markdown.exportDocxOpen',
                },
            ],
        },
    ],
};

export const mdLatexExportMenu: HydraMenuDefinition = {
    id: 'scimax.markdown.export.latex',
    title: 'Markdown → LaTeX',
    parent: 'scimax.markdown.export',
    groups: [
        {
            items: [
                {
                    key: 'l',
                    label: 'LaTeX file',
                    description: 'Export to .tex file',
                    icon: 'file',
                    exit: 'exit',
                    action: 'scimax.markdown.exportLatex',
                },
                {
                    key: 'o',
                    label: 'LaTeX and open',
                    description: 'Export and open',
                    icon: 'link-external',
                    exit: 'exit',
                    action: 'scimax.markdown.exportLatexOpen',
                },
            ],
        },
    ],
};

/**
 * All markdown file export menus
 */
// =============================================================================
// Marp Slide Export Menu (for Marp decks, using Marp CLI or Pandoc)
// =============================================================================

/**
 * Marp deck export dispatcher.
 * Shown instead of the Markdown one when C-c C-e is pressed in a Marp deck.
 */
export const marpExportMenu: HydraMenuDefinition = {
    id: 'scimax.marp.export',
    title: 'Marp Slides Export',
    hint: 'Export slides via Marp CLI',
    groups: [
        {
            title: 'Present',
            items: [
                {
                    key: 'x',
                    label: 'Slideshow',
                    description: 'Present in the browser (F full screen, P presenter view)',
                    icon: 'play',
                    exit: 'exit',
                    action: 'scimax.marp.present',
                },
                {
                    key: 'c',
                    label: 'Slideshow from current slide',
                    description: 'Start at the slide under the cursor',
                    icon: 'debug-continue',
                    exit: 'exit',
                    action: 'scimax.marp.presentFromCurrent',
                },
            ],
        },
        {
            title: 'Documents',
            items: [
                {
                    key: 'p',
                    label: 'PDF',
                    description: 'Slides as a PDF, with bookmarks',
                    icon: 'file-pdf',
                    exit: 'exit',
                    action: 'scimax.marp.exportPdf',
                },
                {
                    key: 'n',
                    label: 'PDF with notes',
                    description: 'PDF with presenter notes as annotations',
                    icon: 'file-pdf',
                    exit: 'exit',
                    action: 'scimax.marp.exportPdfNotes',
                },
                {
                    key: 'h',
                    label: 'HTML',
                    description: 'Self-contained HTML slideshow',
                    icon: 'file-code',
                    exit: 'exit',
                    action: 'scimax.marp.exportHtml',
                },
            ],
        },
        {
            title: 'PowerPoint',
            items: [
                {
                    key: 's',
                    label: 'PowerPoint',
                    description: 'Exact look, slides are pictures (keeps notes)',
                    icon: 'preview',
                    exit: 'exit',
                    action: 'scimax.marp.exportPptx',
                },
                {
                    key: 'e',
                    label: 'Editable PowerPoint',
                    description: 'Editable text, Marp theme (experimental, needs LibreOffice)',
                    icon: 'edit',
                    exit: 'exit',
                    action: 'scimax.marp.exportPptxEditable',
                },
                {
                    key: 'd',
                    label: 'Editable PowerPoint (Pandoc)',
                    description: 'Editable text and notes, plain or template styling',
                    icon: 'edit',
                    exit: 'exit',
                    action: 'scimax.marp.exportPptxPandoc',
                },
                {
                    key: 'g',
                    label: 'Google Slides',
                    description: 'Editable PowerPoint to upload to Google Drive',
                    icon: 'cloud-upload',
                    exit: 'exit',
                    action: 'scimax.marp.exportGoogleSlides',
                },
            ],
        },
        {
            title: 'Other',
            items: [
                {
                    key: 'i',
                    label: 'PNG images',
                    description: 'One image per slide',
                    icon: 'file-media',
                    exit: 'exit',
                    action: 'scimax.marp.exportImages',
                },
                {
                    key: 't',
                    label: 'Presenter notes',
                    description: 'Notes as a text file',
                    icon: 'note',
                    exit: 'exit',
                    action: 'scimax.marp.exportNotes',
                },
                {
                    key: '?',
                    label: 'Marp help',
                    description: 'Online Marp documentation and the Scimax Marp guide',
                    icon: 'question',
                    exit: 'exit',
                    action: 'scimax.marp.help',
                },
                {
                    key: 'm',
                    label: 'Markdown exports',
                    description: 'Pandoc HTML, PDF, Word and LaTeX',
                    icon: 'markdown',
                    exit: 'submenu',
                    action: 'scimax.markdown.export',
                },
            ],
        },
    ],
};

export const mdExportMenus: HydraMenuDefinition[] = [
    mdFileExportMenu,
    mdHtmlExportMenu,
    mdPdfExportMenu,
    mdDocxExportMenu,
    mdLatexExportMenu,
    mdOrgExportMenu,
    marpExportMenu,
];

/**
 * All export menus for registration (org + markdown)
 */
export const exportMenus: HydraMenuDefinition[] = [
    exportMenu,
    htmlExportMenu,
    latexExportMenu,
    beamerExportMenu,
    markdownExportMenu,
    docxExportMenu,
    jupyterExportMenu,
    clipboardExportMenu,
    ...mdExportMenus,
];
