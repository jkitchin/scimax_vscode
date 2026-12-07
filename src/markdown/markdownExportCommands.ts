/**
 * VS Code commands for markdown export: via pandoc, and to org with
 * scimax's own converter (src/parser/markdownToOrg.ts)
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { markdownToOrg, orgPathForMarkdown, CitationSyntax } from '../parser/markdownToOrg';
import { exportMarkdown, MarkdownExportFormat, PdfEngine, PdfExportOptions } from './markdownExport';
import { isMarpText } from '../marp/slideRenderer';
import { previewedMarkdownDocument } from './previewSource';

/**
 * Get the content and file path of the active markdown editor, or of the file
 * shown in the active Markdown preview. Returns undefined if there is neither.
 */
async function getActiveMarkdown(): Promise<{ content: string; filePath: string } | undefined> {
    const document = vscode.window.activeTextEditor?.document ?? await previewedMarkdownDocument();
    if (!document) {
        vscode.window.showWarningMessage('No active editor');
        return undefined;
    }
    if (document.languageId !== 'markdown') {
        vscode.window.showWarningMessage('Active file is not a Markdown document');
        return undefined;
    }
    if (document.isUntitled) {
        vscode.window.showWarningMessage('Please save the file before exporting');
        return undefined;
    }
    return {
        content: document.getText(),
        filePath: document.uri.fsPath,
    };
}

/**
 * Read the PDF engine and body font from the scimax.markdown.export settings.
 */
function loadPdfOptions(): PdfExportOptions {
    const config = vscode.workspace.getConfiguration('scimax.markdown.export');
    return {
        engine: config.get<PdfEngine>('pdfEngine', 'xelatex'),
        mainFont: config.get<string>('mainFont', ''),
    };
}

/**
 * Export the active markdown file to the given format and optionally open the result.
 */
async function doExport(format: MarkdownExportFormat, open: boolean): Promise<void> {
    const md = await getActiveMarkdown();
    if (!md) {
        return;
    }

    try {
        const { outPath, missingCharacters } = await exportMarkdown(
            md.content, md.filePath, format, undefined, loadPdfOptions());
        const basename = path.basename(outPath);
        if (missingCharacters.length > 0) {
            vscode.window.showWarningMessage(
                `Exported to ${basename}, but the font has no ${missingCharacters.join(' ')}, ` +
                'so they are missing from the PDF. Choose a font that has them in scimax.markdown.export.mainFont.');
        } else {
            vscode.window.showInformationMessage(`Exported to ${basename}`);
        }

        if (open) {
            const uri = vscode.Uri.file(outPath);
            if (format === 'html') {
                await vscode.env.openExternal(uri);
            } else if (format === 'pdf' || format === 'docx') {
                await vscode.env.openExternal(uri);
            } else {
                // LaTeX - open in editor
                await vscode.window.showTextDocument(uri);
            }
        }
    } catch (err: any) {
        vscode.window.showErrorMessage(`Markdown export failed: ${err.message}`);
    }
}

/**
 * Export the active markdown file to an org file beside it (notes.md ->
 * notes.org) with scimax's own converter (no pandoc needed).
 */
async function exportToOrg(open: boolean): Promise<void> {
    const md = await getActiveMarkdown();
    if (!md) {
        return;
    }
    const outPath = orgPathForMarkdown(md.filePath);
    if (fs.existsSync(outPath)) {
        const choice = await vscode.window.showWarningMessage(
            `${path.basename(outPath)} already exists. Overwrite it?`, { modal: true }, 'Overwrite');
        if (choice !== 'Overwrite') {
            return;
        }
    }
    try {
        const syntax = vscode.workspace.getConfiguration('scimax.ref').get<string>('citationSyntax', 'org-ref-v3');
        const org = markdownToOrg(md.content, {
            citationSyntax: (['org-ref-v3', 'org-ref-v2', 'org-cite'].includes(syntax) ? syntax : 'org-ref-v3') as CitationSyntax,
        });
        await fs.promises.writeFile(outPath, org, 'utf-8');
        if (open) {
            await vscode.window.showTextDocument(vscode.Uri.file(outPath));
        } else {
            vscode.window.showInformationMessage(`Exported to ${path.basename(outPath)}`);
        }
    } catch (err: any) {
        vscode.window.showErrorMessage(`Markdown to org export failed: ${err.message}`);
    }
}

/**
 * Register all markdown export commands
 */
export function registerMarkdownExportCommands(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.markdown.exportHtml', () => doExport('html', false)),
        vscode.commands.registerCommand('scimax.markdown.exportHtmlOpen', () => doExport('html', true)),
        vscode.commands.registerCommand('scimax.markdown.exportPdf', () => doExport('pdf', false)),
        vscode.commands.registerCommand('scimax.markdown.exportPdfOpen', () => doExport('pdf', true)),
        vscode.commands.registerCommand('scimax.markdown.exportDocx', () => doExport('docx', false)),
        vscode.commands.registerCommand('scimax.markdown.exportDocxOpen', () => doExport('docx', true)),
        vscode.commands.registerCommand('scimax.markdown.exportLatex', () => doExport('latex', false)),
        vscode.commands.registerCommand('scimax.markdown.exportLatexOpen', () => doExport('latex', true)),
        vscode.commands.registerCommand('scimax.markdown.exportOrg', () => exportToOrg(false)),
        vscode.commands.registerCommand('scimax.markdown.exportOrgOpen', () => exportToOrg(true)),
        // The PDF button on the Markdown preview: a Marp deck exports its slides.
        vscode.commands.registerCommand('scimax.markdown.preview.exportPdf', async () => {
            const document = await previewedMarkdownDocument() ?? vscode.window.activeTextEditor?.document;
            if (document && isMarpText(document.getText())) {
                return vscode.commands.executeCommand('scimax.marp.exportPdf');
            }
            return doExport('pdf', true);
        }),
        vscode.commands.registerCommand('scimax.markdown.exportMenu', async () => {
            // Marp decks get the slide export menu, which links back to this one.
            const document = vscode.window.activeTextEditor?.document ?? await previewedMarkdownDocument();
            const menu = document && isMarpText(document.getText()) ? 'scimax.marp.export' : 'scimax.markdown.export';
            return vscode.commands.executeCommand('scimax.hydra.show', menu);
        }),
    );
}
