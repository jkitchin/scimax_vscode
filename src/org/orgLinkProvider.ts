import * as vscode from 'vscode';
import { isViewable, openViewable, opensExternally, openExternally } from '../utils/openViewable';
import * as path from 'path';
import * as fs from 'fs';
import { getDatabase } from '../database/lazyDb';
import { slugifyAnchor } from '../parser/orgAnchors';
import { extractCiteKeysFromPath } from '../references/citationParser';
import { findBareRefs, REF_LINK_PATH_RE } from '../references/refLinks';
import { marpLinkArgs } from '../marp/marpExport';
import * as os from 'os';
import { expandTilde } from '../utils/pathResolver';
import { mailtoCommandUri } from './mail';

/**
 * Path of a citation written as an org link, e.g. `cite:&key` in [[cite:&key]].
 * Not global: it is used with .exec() on a whole link path.
 */
const CITE_LINK_PATH_RE = /^(cite[pt]?|citeauthor|citeyear|Citep|Citet|citealp|citealt|citenum):(.+)$/;

/**
 * command: URI that jumps to the definition of a ref label
 */
function refLabelUri(file: string, label: string): vscode.Uri {
    return vscode.Uri.parse(
        `command:scimax.ref.gotoLabel?${encodeURIComponent(JSON.stringify({ file, label }))}`
    );
}

// Excalidraw file extensions
const EXCALIDRAW_EXTENSIONS = ['.excalidraw', '.excalidraw.json', '.excalidraw.svg', '.excalidraw.png'];

/**
 * Check if a file path is an Excalidraw file
 */
function isExcalidrawFile(filePath: string): boolean {
    const lowerPath = filePath.toLowerCase();
    return EXCALIDRAW_EXTENSIONS.some(ext => lowerPath.endsWith(ext));
}

/**
 * Document link provider for markdown heading markers
 * Makes # symbols clickable to toggle fold
 */
export class MarkdownHeadingLinkProvider implements vscode.DocumentLinkProvider {
    provideDocumentLinks(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.DocumentLink[] {
        const links: vscode.DocumentLink[] = [];
        const text = document.getText();

        // Match markdown headings: # Heading, ## Subheading, etc.
        const headingRegex = /^(#{1,6})\s/gm;
        let match;

        while ((match = headingRegex.exec(text)) !== null) {
            const hashes = match[1];
            const startPos = document.positionAt(match.index);
            const endPos = document.positionAt(match.index + hashes.length);
            const range = new vscode.Range(startPos, endPos);

            const link = new vscode.DocumentLink(range);
            link.target = vscode.Uri.parse(
                `command:scimax.org.toggleFoldAtLine?${encodeURIComponent(JSON.stringify({
                    line: startPos.line
                }))}`
            );
            link.tooltip = 'Click to toggle fold';
            links.push(link);
        }

        return links;
    }
}

/**
 * Document link provider for org-mode links
 * Makes [[link][description]] clickable
 */
export class OrgLinkProvider implements vscode.DocumentLinkProvider {
    provideDocumentLinks(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.DocumentLink[] {
        const links: vscode.DocumentLink[] = [];
        const text = document.getText();

        // Match [[target][description]] or [[target]]
        const regex = /\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g;

        let match;
        while ((match = regex.exec(text)) !== null) {
            const target = match[1];
            const startPos = document.positionAt(match.index);
            const endPos = document.positionAt(match.index + match[0].length);
            const range = new vscode.Range(startPos, endPos);

            const link = new vscode.DocumentLink(range);
            const resolvedTarget = this.resolveTarget(target, document.uri.fsPath);

            if (resolvedTarget) {
                link.target = resolvedTarget;
            }

            link.tooltip = this.getTooltip(target);
            links.push(link);
        }

        // Find radio targets <<<target>>> and make all occurrences of target text clickable
        const radioTargetRegex = /<<<([^>]+)>>>/g;
        const radioTargets: { text: string; position: number }[] = [];

        while ((match = radioTargetRegex.exec(text)) !== null) {
            radioTargets.push({
                text: match[1],
                position: match.index
            });
        }

        // For each radio target, find all occurrences of its text and make them links
        for (const radioTarget of radioTargets) {
            const targetText = radioTarget.text;
            const targetLower = targetText.toLowerCase();
            const lowerText = text.toLowerCase();
            let searchStart = 0;

            // eslint-disable-next-line no-constant-condition
            while (true) {
                const index = lowerText.indexOf(targetLower, searchStart);
                if (index === -1) break;

                // Skip if this is the radio target definition itself (<<<...>>>)
                const prefixStart = Math.max(0, index - 3);
                const prefix = text.substring(prefixStart, index);
                const suffix = text.substring(index + targetText.length, index + targetText.length + 3);
                const isDefinition = prefix.endsWith('<<<') && suffix.startsWith('>>>');

                if (!isDefinition) {
                    const startPos = document.positionAt(index);
                    const endPos = document.positionAt(index + targetText.length);
                    const range = new vscode.Range(startPos, endPos);

                    const link = new vscode.DocumentLink(range);
                    link.target = vscode.Uri.parse(
                        `command:scimax.org.gotoRadioTarget?${encodeURIComponent(JSON.stringify({
                            file: document.uri.fsPath,
                            target: targetText
                        }))}`
                    );
                    link.tooltip = `Go to radio target: <<<${targetText}>>>`;
                    links.push(link);
                }

                searchStart = index + targetText.length;
            }
        }

        // Find bare citation links: cite:key, citet:&key1;&key2, etc.
        // Supports both v2 (cite:key1,key2) and v3 (cite:&key1;&key2) syntax
        const citationRegex = /(?<![[\w])(cite[pt]?|citeauthor|citeyear|Citep|Citet|citealp|citealt|citenum):([\w:,&;-]+)/g;
        while ((match = citationRegex.exec(text)) !== null) {
            const startPos = document.positionAt(match.index);
            const endPos = document.positionAt(match.index + match[0].length);
            const range = new vscode.Range(startPos, endPos);

            const citePath = match[2];

            // Extract keys for tooltip / link target.
            const keys = extractCiteKeysFromPath(citePath);

            const link = new vscode.DocumentLink(range);
            link.target = vscode.Uri.parse(
                `command:scimax.ref.gotoCitation?${encodeURIComponent(JSON.stringify({
                    key: keys[0],
                    keys: keys
                }))}`
            );
            link.tooltip = `Citation: ${keys.join(', ')}`;
            links.push(link);
        }

        // Find bare reference links: ref:label, eqref:label, etc. (also in tables)
        const textLines = text.split('\n');
        for (let lineNum = 0; lineNum < textLines.length; lineNum++) {
            if (!textLines[lineNum].includes('ref:')) continue;
            for (const ref of findBareRefs(textLines[lineNum])) {
                const link = new vscode.DocumentLink(new vscode.Range(lineNum, ref.start, lineNum, ref.end));
                link.target = refLabelUri(document.uri.fsPath, ref.label);
                link.tooltip = `Go to ${ref.type}: ${ref.label}`;
                links.push(link);
            }
        }

        // Find footnote references: [fn:label] or [fn:label:definition] or [fn::definition]
        // Make them clickable to jump to their definitions
        const footnoteRegex = /\[fn:([^:\]]*)?(?::([^\]]*))?\]/g;
        while ((match = footnoteRegex.exec(text)) !== null) {
            const label = match[1] || '';
            const inlineDefinition = match[2];

            const startPos = document.positionAt(match.index);
            const endPos = document.positionAt(match.index + match[0].length);
            const range = new vscode.Range(startPos, endPos);

            // Check if this is a definition at the start of a line (not a reference)
            const isDefinition = startPos.character === 0;

            const link = new vscode.DocumentLink(range);

            if (isDefinition) {
                // This is a footnote definition - don't make it clickable to itself
                // But we could make it find all references (future enhancement)
                continue;
            }

            if (inlineDefinition !== undefined) {
                // Inline footnote - no navigation needed, just show tooltip
                link.tooltip = `Inline footnote: ${inlineDefinition}`;
            } else if (label) {
                // Standard footnote reference - navigate to definition
                link.target = vscode.Uri.parse(
                    `command:scimax.org.gotoFootnote?${encodeURIComponent(JSON.stringify({
                        file: document.uri.fsPath,
                        label: label
                    }))}`
                );
                link.tooltip = `Go to footnote definition: [fn:${label}]`;
            } else {
                // Anonymous footnote without definition
                link.tooltip = 'Anonymous footnote';
            }

            links.push(link);
        }

        // Make heading stars clickable to toggle fold
        // Match org headings: * Heading, ** Subheading, etc.
        const headingRegex = /^(\*+)\s/gm;
        while ((match = headingRegex.exec(text)) !== null) {
            const stars = match[1];
            const startPos = document.positionAt(match.index);
            const endPos = document.positionAt(match.index + stars.length);
            const range = new vscode.Range(startPos, endPos);

            const link = new vscode.DocumentLink(range);
            link.target = vscode.Uri.parse(
                `command:scimax.org.toggleFoldAtLine?${encodeURIComponent(JSON.stringify({
                    line: startPos.line
                }))}`
            );
            link.tooltip = 'Click to toggle fold';
            links.push(link);
        }

        return links;
    }

    /**
     * Resolve link target to a URI
     */
    resolveTarget(target: string, docPath: string): vscode.Uri | undefined {
        const docDir = path.dirname(docPath);

        // Email links compose in the configured client (scimax.mail.client)
        if (/^mailto:/i.test(target)) {
            return mailtoCommandUri(target);
        }

        // HTTP/HTTPS links
        if (target.startsWith('http://') || target.startsWith('https://')) {
            return vscode.Uri.parse(target);
        }

        // Citations written as org links, [[cite:&key]] - the form Emacs
        // org-ref/scimax inserts. Same target as the bare cite: links below.
        const citeMatch = CITE_LINK_PATH_RE.exec(target);
        if (citeMatch) {
            const keys = extractCiteKeysFromPath(citeMatch[2]);
            if (keys.length > 0) {
                return vscode.Uri.parse(
                    `command:scimax.ref.gotoCitation?${encodeURIComponent(JSON.stringify({
                        key: keys[0],
                        keys: keys
                    }))}`
                );
            }
        }

        // References written as org links, [[ref:label]]
        const refMatch = REF_LINK_PATH_RE.exec(target);
        if (refMatch) {
            return refLabelUri(docPath, refMatch[2]);
        }

        // DOI links
        if (target.startsWith('doi:')) {
            return vscode.Uri.parse(`https://doi.org/${target.slice(4)}`);
        }

        // Marp slideshow links: marp:deck.md or marp:deck.md::3 (start at slide 3)
        if (target.startsWith('marp:')) {
            const args = marpLinkArgs(target.slice(5), docPath, os.homedir());
            return vscode.Uri.parse(`command:scimax.marp.present?${encodeURIComponent(JSON.stringify(args))}`);
        }

        // Command links: cmd:command.name or cmd:command.name?args - execute VS Code commands
        // Supports: cmd:command (no args), cmd:command?stringArg, cmd:command?{"json":"args"}
        if (target.startsWith('cmd:')) {
            const cmdPart = target.slice(4);
            const questionIdx = cmdPart.indexOf('?');

            if (questionIdx === -1) {
                // No arguments
                return vscode.Uri.parse(`command:${cmdPart}`);
            }

            const command = cmdPart.slice(0, questionIdx);
            const argsStr = cmdPart.slice(questionIdx + 1);

            // Parse arguments - try JSON first, otherwise treat as string
            let args: unknown;
            try {
                args = JSON.parse(argsStr);
            } catch {
                // Not JSON - use as plain string argument
                args = argsStr;
            }

            // VS Code command URIs expect args as JSON-encoded array or single value
            return vscode.Uri.parse(
                `command:${command}?${encodeURIComponent(JSON.stringify(args))}`
            );
        }

        // File links: file:path or file:path::search
        if (target.startsWith('file:')) {
            const filePart = target.slice(5);
            return this.resolveFileLink(filePart, docDir);
        }

        // Internal heading link: *Heading
        if (target.startsWith('*')) {
            const heading = target.slice(1);
            return vscode.Uri.parse(
                `command:scimax.org.gotoHeading?${encodeURIComponent(JSON.stringify({
                    file: docPath,
                    heading: heading
                }))}`
            );
        }

        // Internal custom ID link: #custom-id
        if (target.startsWith('#')) {
            const customId = target.slice(1);
            return vscode.Uri.parse(
                `command:scimax.org.gotoCustomId?${encodeURIComponent(JSON.stringify({
                    file: docPath,
                    customId: customId
                }))}`
            );
        }

        // Lab item link: item:S-7K3QX9 - its :ITEM_ID: record heading
        if (target.startsWith('item:')) {
            return vscode.Uri.parse(
                `command:scimax.item.goto?${encodeURIComponent(JSON.stringify([target.slice(5)]))}`
            );
        }

        // ID link: id:uuid - searches for :ID: property across files
        if (target.startsWith('id:')) {
            const id = target.slice(3);
            return vscode.Uri.parse(
                `command:scimax.org.gotoId?${encodeURIComponent(JSON.stringify({
                    id: id
                }))}`
            );
        }

        // Notebook link: nb:project::file.org or nb:project::file.org::target
        if (target.startsWith('nb:')) {
            const nbPath = target.slice(3); // Remove 'nb:' prefix
            return vscode.Uri.parse(
                `command:scimax.notebook.openLink?${encodeURIComponent(JSON.stringify({
                    path: nbPath
                }))}`
            );
        }

        // Bare file path (no file: prefix) - common in org-mode
        if (target.includes('/') || target.includes('\\') ||
            target.endsWith('.org') || target.endsWith('.md') ||
            target.endsWith('.pdf') || target.endsWith('.png') ||
            target.endsWith('.jpg') || target.endsWith('.txt')) {
            return this.resolveFileLink(target, docDir);
        }

        // File with search: path::*heading or path::search
        if (target.includes('::')) {
            return this.resolveFileLink(target, docDir);
        }

        // Internal target link: [[target-name]] - searches for <<target-name>>, #+NAME:, or text
        return vscode.Uri.parse(
            `command:scimax.org.gotoTarget?${encodeURIComponent(JSON.stringify({
                file: docPath,
                target: target
            }))}`
        );
    }

    /**
     * Resolve a file link, possibly with search component
     */
    private resolveFileLink(filePart: string, docDir: string): vscode.Uri | undefined {
        let filePath: string;
        let search: string | undefined;

        // Split on :: for search component
        if (filePart.includes('::')) {
            const parts = filePart.split('::');
            filePath = parts[0];
            search = parts[1];
        } else {
            filePath = filePart;
        }

        // Expand ~ first: resolving against docDir would bury it in the path
        filePath = expandTilde(filePath);

        // Resolve relative paths
        if (!path.isAbsolute(filePath)) {
            filePath = path.resolve(docDir, filePath);
        }

        // If there's a heading search, use command
        if (search && search.startsWith('*')) {
            return vscode.Uri.parse(
                `command:scimax.org.gotoHeading?${encodeURIComponent(JSON.stringify({
                    file: filePath,
                    heading: search.slice(1)
                }))}`
            );
        }

        // If there's a custom ID search
        if (search && search.startsWith('#')) {
            return vscode.Uri.parse(
                `command:scimax.org.gotoCustomId?${encodeURIComponent(JSON.stringify({
                    file: filePath,
                    customId: search.slice(1)
                }))}`
            );
        }

        // If there's a character offset search (::c1234)
        if (search && search.startsWith('c') && /^c\d+$/.test(search)) {
            const charOffset = parseInt(search.slice(1));
            return vscode.Uri.parse(
                `command:scimax.org.gotoCharOffset?${encodeURIComponent(JSON.stringify({
                    file: filePath,
                    charOffset: charOffset
                }))}`
            );
        }

        // If there's a line number search, use our command so we can unfold
        if (search && /^\d+$/.test(search)) {
            const lineNum = parseInt(search);
            return vscode.Uri.parse(
                `command:scimax.org.gotoLine?${encodeURIComponent(JSON.stringify({
                    file: filePath,
                    line: lineNum
                }))}`
            );
        }

        // If there's a text search
        if (search) {
            return vscode.Uri.parse(
                `command:scimax.org.gotoSearch?${encodeURIComponent(JSON.stringify({
                    file: filePath,
                    search: search
                }))}`
            );
        }

        // Excalidraw files - open with Excalidraw editor
        if (isExcalidrawFile(filePath)) {
            return vscode.Uri.parse(
                `command:scimax.org.openExcalidraw?${encodeURIComponent(JSON.stringify({
                    file: filePath
                }))}`
            );
        }

        // Plain file - open through our command so we can unfold
        return vscode.Uri.parse(
            `command:scimax.org.openFile?${encodeURIComponent(JSON.stringify({
                file: filePath
            }))}`
        );
    }

    /**
     * Get tooltip for link
     */
    private getTooltip(target: string): string {
        if (target.startsWith('http://') || target.startsWith('https://')) {
            return `Open URL: ${target}`;
        }
        const citeMatch = CITE_LINK_PATH_RE.exec(target);
        if (citeMatch) {
            const keys = extractCiteKeysFromPath(citeMatch[2]);
            if (keys.length > 0) {
                return `Citation: ${keys.join(', ')}`;
            }
        }
        const refMatch = REF_LINK_PATH_RE.exec(target);
        if (refMatch) {
            return `Go to ${refMatch[1]}: ${refMatch[2]}`;
        }
        if (target.startsWith('doi:')) {
            return `Open DOI: ${target.slice(4)}`;
        }
        if (target.startsWith('marp:')) {
            return `Present Marp slides: ${target.slice(5)}`;
        }
        // Excalidraw files
        if (isExcalidrawFile(target)) {
            return `Open Excalidraw drawing: ${target}`;
        }
        if (target.startsWith('cmd:')) {
            const cmdPart = target.slice(4);
            const questionIdx = cmdPart.indexOf('?');
            if (questionIdx === -1) {
                return `Run command: ${cmdPart}`;
            }
            const command = cmdPart.slice(0, questionIdx);
            const args = cmdPart.slice(questionIdx + 1);
            return `Run command: ${command} with args: ${args}`;
        }
        if (target.startsWith('file:')) {
            return `Open file: ${target.slice(5)}`;
        }
        if (target.startsWith('*')) {
            return `Go to heading: ${target.slice(1)}`;
        }
        if (target.includes('::')) {
            const [file, search] = target.split('::');
            return `Open ${file} at ${search}`;
        }
        return `Open: ${target}`;
    }
}

/**
 * Unfold at the given line to ensure content is visible after navigation.
 * This is needed when navigating to a location in a file with folded headings.
 * We unfold both ancestors (so the line becomes visible) and children (so content is shown).
 *
 * @param editor - The text editor containing the document
 * @param line - The line number to unfold at
 * @param isNewlyOpened - Whether the file was just opened (requires delay for VS Code to restore folds)
 */
async function unfoldAtLine(editor: vscode.TextEditor, line: number, isNewlyOpened: boolean = false): Promise<void> {
    // The caller has put the caret on the target. Folding while we wait (the
    // #+STARTUP visibility of a newly opened file) moves it to the start of the
    // folded region, so it is put back at the end.
    const target = editor.selection;

    // When a file is newly opened, VS Code restores the previous fold state asynchronously.
    // We need to wait for that restoration to complete before unfolding, otherwise our
    // unfold gets overwritten by the restored state.
    if (isNewlyOpened) {
        // Wait longer to ensure fold state is fully restored
        await new Promise(resolve => setTimeout(resolve, 300));
    }

    // Find all parent headings and unfold them
    // This ensures the target line becomes visible even if nested in folded parents
    const document = editor.document;
    const text = document.getText();
    const lines = text.split('\n');

    // Collect all heading lines from the start to our target that could be parents
    const headingLinesToUnfold: number[] = [];
    let currentLevel = Infinity;

    // Scan backwards from target line to find parent headings
    for (let i = line; i >= 0; i--) {
        const lineText = lines[i];
        const headingMatch = lineText.match(/^(\*+)\s/);
        if (headingMatch) {
            const level = headingMatch[1].length;
            if (level < currentLevel) {
                headingLinesToUnfold.push(i);
                currentLevel = level;
                if (level === 1) break; // Found top-level, stop
            }
        }
    }

    // Unfold all parent headings (from top to bottom for proper expansion)
    headingLinesToUnfold.reverse();
    for (const headingLine of headingLinesToUnfold) {
        await vscode.commands.executeCommand('editor.unfold', {
            selectionLines: [headingLine],
            levels: 1
        });
    }

    // Finally unfold at the target position to show children
    await vscode.commands.executeCommand('editor.unfold', {
        selectionLines: [line],
        levels: 100
    });

    // Restore the caret and re-reveal the target in case folding moved them
    editor.selection = target;
    editor.revealRange(
        new vscode.Range(target.active, target.active),
        vscode.TextEditorRevealType.InCenter
    );
}

/**
 * Check if a file is already open in the active editor.
 * Used to determine if we need to wait for VS Code to restore fold state.
 */
function isFileAlreadyOpen(filePath: string): boolean {
    const activeEditor = vscode.window.activeTextEditor;
    if (!activeEditor) {
        return false;
    }
    // Normalize paths for comparison
    const normalizedFilePath = filePath.replace(/\\/g, '/').toLowerCase();
    const normalizedActivePath = activeEditor.document.uri.fsPath.replace(/\\/g, '/').toLowerCase();
    return normalizedFilePath === normalizedActivePath;
}

/**
 * Resolve an org link written in `fromFile` (relative paths, *Heading and
 * #custom-id are taken relative to it) to the URI a click would open.
 */
export function resolveOrgLink(target: string, fromFile: string): vscode.Uri | undefined {
    return new OrgLinkProvider().resolveTarget(target, fromFile);
}

/**
 * Register org-link commands for navigation
 */
export function registerOrgLinkCommands(context: vscode.ExtensionContext): void {
    // Go to heading in file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoHeading', async (args: { file: string; heading: string }) => {
            const { file, heading } = args;

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                // Search for the heading
                const text = doc.getText();
                const lines = text.split('\n');
                const headingLower = heading.toLowerCase();

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    // Match org heading: * Heading or ** Heading etc
                    const match = line.match(/^(\*+)\s+(.*)$/);
                    if (match) {
                        // Extract title without TODO state, priority, tags
                        let title = match[2];
                        // Remove TODO state
                        title = title.replace(/^(TODO|DONE|NEXT|WAIT|CANCELLED|IN-PROGRESS|WAITING)\s+/, '');
                        // Remove priority
                        title = title.replace(/^\[#[A-Z]\]\s+/, '');
                        // Remove tags
                        title = title.replace(/\s+:[^:]+:$/, '');
                        title = title.trim();

                        if (title.toLowerCase() === headingLower ||
                            title.toLowerCase().includes(headingLower)) {
                            const position = new vscode.Position(i, 0);
                            editor.selection = new vscode.Selection(position, position);
                            editor.revealRange(
                                new vscode.Range(position, position),
                                vscode.TextEditorRevealType.InCenter
                            );
                            await unfoldAtLine(editor, i, isNewlyOpened);
                            return;
                        }
                    }
                }

                vscode.window.showWarningMessage(`Heading not found: ${heading}`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to line in file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoLine', async (args: { file: string; line: number }) => {
            const { file, line } = args;

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                const lineNum = line - 1;
                const position = new vscode.Position(lineNum, 0);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(
                    new vscode.Range(position, position),
                    vscode.TextEditorRevealType.InCenter
                );
                await unfoldAtLine(editor, lineNum, isNewlyOpened);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to search match in file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoSearch', async (args: { file: string; search: string }) => {
            const { file, search } = args;

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                const text = doc.getText();
                const searchLower = search.toLowerCase();
                const index = text.toLowerCase().indexOf(searchLower);

                if (index !== -1) {
                    const position = doc.positionAt(index);
                    editor.selection = new vscode.Selection(position, position);
                    editor.revealRange(
                        new vscode.Range(position, position),
                        vscode.TextEditorRevealType.InCenter
                    );
                    await unfoldAtLine(editor, position.line, isNewlyOpened);
                } else {
                    vscode.window.showWarningMessage(`Search text not found: ${search}`);
                }
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to custom ID in file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoCustomId', async (args: { file: string; customId: string }) => {
            const { file, customId } = args;

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                const text = doc.getText();
                const lines = text.split('\n');
                const customIdLower = customId.toLowerCase();

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const match = line.match(/:CUSTOM_ID:\s*(.+)/i);
                    if (match && match[1].trim().toLowerCase() === customIdLower) {
                        const position = new vscode.Position(i, 0);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, i, isNewlyOpened);
                        return;
                    }
                }

                vscode.window.showWarningMessage(`Custom ID not found: #${customId}`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to character offset in file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoCharOffset', async (args: { file: string; charOffset: number }) => {
            const { file, charOffset } = args;

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                const position = doc.positionAt(charOffset);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(
                    new vscode.Range(position, position),
                    vscode.TextEditorRevealType.InCenter
                );
                await unfoldAtLine(editor, position.line, isNewlyOpened);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to ID (search for :ID: property across files)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoId', async (args?: { id: string }) => {
            // From the command palette there are no args: ask for the ID
            // (e.g. the org-id footer of an email sent with scimax.org.emailHeading)
            let id = args?.id;
            if (!id) {
                const input = await vscode.window.showInputBox({
                    prompt: 'Heading ID to go to',
                    placeHolder: 'e.g. 3f2a9c1e-... (an id: prefix is fine)',
                });
                id = input?.trim().replace(/^(org-id:\s*)?(id:)?/i, '');
                if (!id) return;
            }
            const idLower = id.toLowerCase();

            // Helper function to find ID in a document and navigate to it
            async function findAndNavigateToId(doc: vscode.TextDocument, isNewlyOpened: boolean): Promise<boolean> {
                const text = doc.getText();
                const lines = text.split('\n');

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const match = line.match(/:ID:\s*(.+)/i);
                    if (match && match[1].trim().toLowerCase() === idLower) {
                        const editor = await vscode.window.showTextDocument(doc);
                        // Navigate to the heading above this property
                        // Search backwards for a heading
                        let headingLine = i;
                        for (let j = i - 1; j >= 0; j--) {
                            if (lines[j].match(/^\*+\s/)) {
                                headingLine = j;
                                break;
                            }
                        }
                        const position = new vscode.Position(headingLine, 0);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, headingLine, isNewlyOpened);
                        return true;
                    }
                }
                return false;
            }

            try {
                // First, search in the active document
                const activeEditor = vscode.window.activeTextEditor;
                if (activeEditor) {
                    // Active document is already open, no delay needed
                    const found = await findAndNavigateToId(activeEditor.document, false);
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
                        // These files are newly opened, need delay
                        const found = await findAndNavigateToId(doc, true);
                        if (found) {
                            return;
                        }
                    } catch {
                        // Skip files that can't be opened
                        continue;
                    }
                }

                vscode.window.showWarningMessage(`ID not found: ${id}`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to search for ID: ${id}`);
            }
        })
    );

    // Go to target (<<target>>, #+NAME:, or text search)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoTarget', async (args: { file: string; target: string }) => {
            const { file, target } = args;
            const targetLower = target.toLowerCase();

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);
                const text = doc.getText();
                const lines = text.split('\n');

                // First, search for #+NAME:
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const nameMatch = line.match(/^#\+NAME:\s*(.+)$/i);
                    if (nameMatch && nameMatch[1].trim().toLowerCase() === targetLower) {
                        const position = new vscode.Position(i, 0);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, i, isNewlyOpened);
                        return;
                    }
                }

                // Search for <<target>>
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const targetMatch = line.match(/<<([^>]+)>>/);
                    if (targetMatch && targetMatch[1].trim().toLowerCase() === targetLower) {
                        const col = line.indexOf('<<');
                        const position = new vscode.Position(i, col);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, i, isNewlyOpened);
                        return;
                    }
                }

                // Fallback: plain text search
                const index = text.toLowerCase().indexOf(targetLower);
                if (index !== -1) {
                    const position = doc.positionAt(index);
                    editor.selection = new vscode.Selection(position, position);
                    editor.revealRange(
                        new vscode.Range(position, position),
                        vscode.TextEditorRevealType.InCenter
                    );
                    await unfoldAtLine(editor, position.line, isNewlyOpened);
                    return;
                }

                // Cross-file fallback: ask the database for an anchor with this
                // text anywhere in the workspace (granular addressing index).
                try {
                    const db = await getDatabase();
                    if (db) {
                        const hit = await db.resolveAnchor(target, file);
                        if (hit && (hit.file_path !== file || hit.line_number - 1 !== editor.selection.active.line)) {
                            const targetDoc = await vscode.workspace.openTextDocument(hit.file_path);
                            const targetEditor = await vscode.window.showTextDocument(targetDoc);
                            const position = new vscode.Position(Math.max(0, hit.line_number - 1), 0);
                            targetEditor.selection = new vscode.Selection(position, position);
                            targetEditor.revealRange(
                                new vscode.Range(position, position),
                                vscode.TextEditorRevealType.InCenter
                            );
                            return;
                        }
                    }
                } catch {
                    // fall through to the not-found warning
                }

                vscode.window.showWarningMessage(`Target not found: ${target}`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to radio target (<<<target>>>)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoRadioTarget', async (args: { file: string; target: string }) => {
            const { file, target } = args;
            const targetLower = target.toLowerCase();

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);
                const text = doc.getText();

                // Search for <<<target>>>
                const regex = /<<<([^>]+)>>>/g;
                let match;
                while ((match = regex.exec(text)) !== null) {
                    if (match[1].toLowerCase() === targetLower) {
                        const position = doc.positionAt(match.index);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, position.line, isNewlyOpened);
                        return;
                    }
                }

                vscode.window.showWarningMessage(`Radio target not found: <<<${target}>>>`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Go to footnote definition
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.gotoFootnote', async (args: { file: string; label: string }) => {
            const { file, label } = args;
            const labelLower = label.toLowerCase();

            try {
                const isNewlyOpened = !isFileAlreadyOpen(file);
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);
                const text = doc.getText();
                const lines = text.split('\n');

                // Search for footnote definition: [fn:label] at start of line
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const defMatch = line.match(/^\[fn:([^\]]+)\]/);
                    if (defMatch && defMatch[1].toLowerCase() === labelLower) {
                        const position = new vscode.Position(i, 0);
                        editor.selection = new vscode.Selection(position, position);
                        editor.revealRange(
                            new vscode.Range(position, position),
                            vscode.TextEditorRevealType.InCenter
                        );
                        await unfoldAtLine(editor, i, isNewlyOpened);
                        return;
                    }
                }

                vscode.window.showWarningMessage(`Footnote definition not found: [fn:${label}]`);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open file: ${file}`);
            }
        })
    );

    // Open a file and unfold everything so content is visible
    // If the file doesn't exist, create it (and parent directories if needed)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.openFile', async (args: { file: string }) => {
            const { file } = args;

            try {
                const uri = vscode.Uri.file(file);
                const ext = path.extname(file).toLowerCase();

                // A link to a directory opens it in dired, as in Emacs. VS
                // Code itself can only show a "this is a directory" page.
                if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
                    await vscode.commands.executeCommand('scimax.dired.open', file);
                    return;
                }

                // Images open as pictures (SVG included), not as text
                if (isViewable(file)) {
                    if (!fs.existsSync(file)) {
                        vscode.window.showWarningMessage(`File not found: ${file}`);
                        return;
                    }
                    await openViewable(uri);
                    return;
                }

                // Office documents and the like open in the system's default app
                if (opensExternally(file)) {
                    await openExternally(uri);
                    return;
                }

                // Create the file if it doesn't exist
                if (!fs.existsSync(file)) {
                    const dir = path.dirname(file);
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }
                    fs.writeFileSync(file, '');
                }

                // Text files that benefit from unfold-all behavior after opening
                // For these, we use openTextDocument to control fold state
                const textExtensionsWithFolding = [
                    '.org', '.md', '.markdown', '.txt', '.rst',
                    '.ts', '.js', '.tsx', '.jsx', '.py', '.rb', '.go', '.rs',
                    '.java', '.c', '.cpp', '.h', '.hpp', '.cs',
                    '.json', '.yaml', '.yml', '.toml', '.xml', '.html', '.css',
                    '.sh', '.bash', '.zsh', '.el', '.lisp', '.scm'
                ];

                if (!textExtensionsWithFolding.includes(ext)) {
                    // Let VS Code decide how to open this file
                    // (notebooks as notebooks, images in viewer, office docs with appropriate handler, etc.)
                    await vscode.commands.executeCommand('vscode.open', uri);
                    return;
                }

                // Text files with folding - open in editor and unfold
                const doc = await vscode.workspace.openTextDocument(file);
                const editor = await vscode.window.showTextDocument(doc);

                // Wait for VS Code to restore fold state
                await new Promise(resolve => setTimeout(resolve, 300));

                // Unfold all to ensure content is visible
                await vscode.commands.executeCommand('editor.unfoldAll');
            } catch (error: any) {
                vscode.window.showErrorMessage(`Failed to open file: ${file} - ${error.message}`);
            }
        })
    );

    // Open Excalidraw file with the Excalidraw editor
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.openExcalidraw', async (args: { file: string }) => {
            const { file } = args;

            try {
                const uri = vscode.Uri.file(file);

                // Check if file exists; if not, create an empty Excalidraw file
                if (!fs.existsSync(file)) {
                    // Create directory if needed
                    const dir = path.dirname(file);
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }

                    // Create empty Excalidraw JSON structure
                    const emptyExcalidraw = {
                        type: 'excalidraw',
                        version: 2,
                        source: 'scimax-vscode',
                        elements: [],
                        appState: {
                            viewBackgroundColor: '#ffffff'
                        },
                        files: {}
                    };

                    // An .excalidraw.svg starts empty: the editor saves it as an SVG
                    // with the scene embedded. JSON in a .svg could not be opened.
                    fs.writeFileSync(file, /\.svg$/i.test(file) ? '' : JSON.stringify(emptyExcalidraw, null, 2));
                }

                // Scimax's own editor for the formats it edits (scimax.excalidraw.editor);
                // .excalidraw.png and the 'pomdtr' choice go to the Excalidraw extension.
                await openViewable(uri);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to open Excalidraw file: ${file}`);
            }
        })
    );

    // Toggle fold at a specific line (for clickable heading markers)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.toggleFoldAtLine', async (args: { line: number }) => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;

            const { line } = args;

            // Toggle fold at the specified line
            await vscode.commands.executeCommand('editor.toggleFold', {
                selectionLines: [line]
            });
        })
    );

    // Granular addressing: drop a human-readable dedicated target at point and
    // copy a [[link]] to it. The anchor lives in the text, so it travels with
    // its content under edits; no UUIDs, no sidecar.
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.linkToHere', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const doc = editor.document;
            const pos = editor.selection.active;

            // Build a legible slug from the nearest heading + words on this line.
            let headingText = '';
            for (let i = pos.line; i >= 0; i--) {
                const hm = doc.lineAt(i).text.match(/^\*+\s+(.*)$/);
                if (hm) { headingText = hm[1].replace(/\s+:[^:]+:\s*$/, ''); break; }
            }
            const lineWords = doc.lineAt(pos.line).text.trim().split(/\s+/).slice(0, 4).join(' ');
            const base = slugifyAnchor(headingText, lineWords);

            // Disambiguate against existing anchors of the same text.
            let slug = base;
            try {
                const db = await getDatabase();
                if (db) {
                    let n = 2;
                    while (await db.resolveAnchor(slug)) { slug = `${base}-${n++}`; }
                }
            } catch { /* best-effort uniqueness */ }

            // Let the user adjust the proposed name.
            const chosen = await vscode.window.showInputBox({
                prompt: 'Anchor name (a dedicated target inserted at point)',
                value: slug
            });
            if (!chosen) return;
            const finalSlug = chosen.trim();

            await editor.edit(eb => eb.insert(pos, `<<${finalSlug}>>`));
            await vscode.env.clipboard.writeText(`[[${finalSlug}]]`);
            vscode.window.showInformationMessage(`Inserted <<${finalSlug}>> and copied [[${finalSlug}]] to clipboard.`);
        })
    );

    // Granular addressing: show object-level back-links to the anchor at point.
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.org.showBacklinks', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;
            const lineText = editor.document.lineAt(editor.selection.active.line).text;

            // Detect an anchor on the current line: radio, dedicated, or #+NAME.
            let anchorText: string | undefined;
            const radio = lineText.match(/<<<([^<>]+)>>>/);
            const target = lineText.match(/<<([^<>]+)>>/);
            const name = lineText.match(/^[ \t]*#\+NAME:[ \t]*(.+?)[ \t]*$/i);
            if (radio) anchorText = radio[1].trim();
            else if (target) anchorText = target[1].trim();
            else if (name) anchorText = name[1].trim();

            if (!anchorText) {
                anchorText = await vscode.window.showInputBox({ prompt: 'Anchor name to find back-links for' });
                if (!anchorText) return;
            }

            const db = await getDatabase();
            if (!db) {
                vscode.window.showWarningMessage('Database not available.');
                return;
            }
            const backlinks = await db.getAnchorBacklinks(anchorText, editor.document.uri.fsPath);
            if (backlinks.length === 0) {
                vscode.window.showInformationMessage(`No back-links to "${anchorText}".`);
                return;
            }

            const items = backlinks.map(b => ({
                label: `$(references) ${path.basename(b.file_path)}:${b.line_number}`,
                description: b.heading_title || '',
                detail: b.description || '',
                file: b.file_path,
                line: b.line_number
            }));
            const pick = await vscode.window.showQuickPick(items, {
                placeHolder: `${backlinks.length} back-link(s) to "${anchorText}"`
            });
            if (!pick) return;
            const targetDoc = await vscode.workspace.openTextDocument(pick.file);
            const targetEditor = await vscode.window.showTextDocument(targetDoc);
            const position = new vscode.Position(Math.max(0, pick.line - 1), 0);
            targetEditor.selection = new vscode.Selection(position, position);
            targetEditor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
        })
    );
}
