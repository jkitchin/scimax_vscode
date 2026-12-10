import * as vscode from 'vscode';
import { setContextKey, trackEditorContext } from './utils/contextKeys';
import * as path from 'path';
import * as fs from 'fs';
import { resolveExternalTerminal, launchExternalTerminal } from './utils/externalTerminal';
import { activeTabFile, fallbackFolder } from './utils/activeFile';
import { JournalManager } from './journal/journalManager';
import { JournalCalendarProvider } from './journal/calendarView';
import { JournalStatusBar } from './journal/statusBar';
import { registerJournalCommands } from './journal/commands';
// Database uses lazy loading to avoid blocking extension activation
import { setExtensionContext, closeDatabase, getDatabase } from './database/lazyDb';
import { registerDbCommands } from './database/commands';
import { registerDatabaseView } from './database/databaseViewProvider';
import { registerContextHelp } from './help/contextHelp';
import { ReferenceManager } from './references/referenceManager';
import { registerReferenceCommands } from './references/commands';
import { registerZoteroCommands } from './zotero/commands';
import {
    CitationHoverProvider,
    CitationCompletionProvider,
    CitationDefinitionProvider,
    CitationLinkProvider,
    BibliographyCodeLensProvider,
    BibliographyHoverProvider,
    BibliographyDiagnosticProvider,
    RefHoverProvider,
    DoiHoverProvider,
    registerCiteActionCommand
} from './references/providers';
import { NotebookManager } from './notebook/notebookManager';
import { notebookJournalDirectory } from './notebook/notebookJournal';
import { registerNotebookCommands, checkPendingNavigation } from './notebook/commands';
import { OrgLinkProvider, MarkdownHeadingLinkProvider, registerOrgLinkCommands } from './org/orgLinkProvider';
import { registerBuiltinFollowHandlers } from './adapters/linkFollowAdapter';
import { registerSemanticTokenProvider } from './highlighting/semanticTokenProvider';
import { registerKeywordColors } from './highlighting/keywordColors';
import { registerHashtagProvider } from './org/hashtagProvider';
import { registerItemProvider } from './org/itemProvider';
import { registerMediaProvider } from './media/mediaProvider';
import { registerFoldingProvider } from './highlighting/foldingProvider';
import { registerBlockDecorations } from './highlighting/blockDecorations';
import { registerCommandMarkupDecorations } from './highlighting/commandMarkupDecoration';
import { registerLinkDisplayDecorations } from './highlighting/linkDisplayDecoration';
import { registerLatexOverlays } from './org/latexOverlays';
import { registerCheckboxFeatures } from './markdown/checkboxProvider';
import { registerMarkdownExportCommands } from './markdown/markdownExportCommands';
import { registerTaskCommands } from './markdown/taskCommands';
import { registerMarpCommands } from './marp/marpCommands';
import { registerSlideThumbnailView } from './marp/slideThumbnailView';
import { registerMarpExportCommands } from './marp/marpExportCommands';
import { registerMarpPythonRunner } from './marp/pythonRunner';
import { marpPreviewPlugin } from './marp/marpPreviewPlugin';
import { marpPreviewRenderOptions } from './marp/marpSettings';
import { mystPreviewPlugin } from './markdown/mystPreview';
import { setFallbackCitationLookup } from './markdown/citationPreview';
import { registerTimestampCommands } from './org/timestampProvider';
import { registerTableCommands, isInTable } from './org/tableProvider';
import { registerHeadingCommands } from './org/headingProvider';
import { registerDocumentSymbolProvider } from './org/documentSymbolProvider';
import { registerOrgCompletionProvider } from './org/completionProvider';
import { registerOrgHoverProvider } from './org/hoverProvider';
import { registerMarkdownMathHover } from './markdown/markdownMathHover';
import { useSlideCitations } from './marp/slideCitations';
import { initLatexPreviewCache, clearLatexCache, checkLatexAvailable, getCacheStats } from './org/latexPreviewProvider';
import { registerLatexLivePreviewCommands } from './org/latexLivePreview';
import { registerBabelCommands, registerBabelCodeLens } from './org/babelProvider';
import { registerBabelAdvancedCommands } from './parser/orgBabelAdvanced';
import { registerExportCommands } from './org/exportProvider';
import { registerOrgPreview } from './org/orgPreview';
import { registerCustomExportCommands } from './export/commands';
import { registerBuildProfileCommands } from './latex/buildProfileService';
import { registerScimaxOrgCommands } from './org/scimaxOrg';
import { registerFileLinkActions } from './org/fileLinkActions';
import { registerTodoFastSelect } from './org/todoFastSelect';
import { registerMacLinkCommands } from './org/macLinks';
import { registerScreenshotCommands } from './org/screenshotProvider';
import { registerScimaxObCommands } from './org/scimaxOb';
import { registerRefileCommands } from './org/refileProvider';
import { registerSpeedCommands } from './org/speedCommands';
import { parseStartupOptions, applyStartupVisibility } from './org/speedCommands/visibility';
import { registerImageOverlayCommands } from './org/imageOverlayProvider';
import { registerAgendaCommands, type AgendaManager } from './org/agendaProvider';
import { registerAgendaView } from './org/agendaView';
import { registerSearchView } from './search/searchView';
import { registerDatabaseWebview } from './database/databaseView';
import { registerTaskActions } from './org/taskActions';
import { registerTableFormulaCommands } from './org/tableFormula';
import { registerCaptureCommands } from './org/captureProvider';
import { OrgLintProvider, registerOrgLintCommands } from './org/orgLintProvider';
import { registerOrphanLinkDiagnostics } from './org/orphanLinkDiagnostics';
import { registerNotesProvider } from './org/notesProvider';
import { registerCrucible } from './crucible/crucibleProvider';
import { registerBacklinksProvider } from './org/backlinksProvider';
import { registerDependencyCommands } from './org/dependencyCommands';
import { registerDependencyProviders } from './org/dependencyProviders';
import { registerDependencyDiagnostics } from './org/dependencyDiagnostics';
import { registerPeopleProviders } from './org/people';
import { registerProjectCommands } from './org/projectCommands';
import { registerTaskGraph } from './org/taskGraphProvider';
import { registerProjectView } from './org/projectView';
import { registerTeamView } from './org/teamView';
import { registerEntitySelector } from './org/entitySelector';
import { registerContactCommands } from './org/contacts';
import { MarkdownMailtoLinkProvider, mailtoPreviewPlugin, registerMailCommands } from './org/mail';
// Jupyter commands imported dynamically to handle zeromq errors gracefully
// import { registerJupyterCommands } from './jupyter/commands';
import { ProjectileManager, Project } from './projectile/projectileManager';
import { registerProjectileCommands, checkPendingFilePicker, checkPendingOpenFile } from './projectile/commands';
import { ProjectTreeProvider, ProjectItem } from './projectile/projectTreeProvider';
import { registerFuzzySearchCommands } from './fuzzySearch/commands';
import { registerJumpCommands } from './jump/commands';
import { registerMarkCommands } from './mark/markRing';
import { registerKillRingCommands } from './killRing/commands';
import { registerAutoCopy } from './killRing/autoCopy';
import { registerRecenterCommands } from './recenter/recenter';
import { registerCitationManipulationCommands, checkCitationContext } from './references/citationManipulation';
import { registerBibtexSpeedCommands } from './references/bibtexSpeedCommands';
import { registerEditmarkCommands } from './editmarks/editmarks';
import { registerRectangleCommands } from './rectangle';
import { HydraManager, registerHydraCommands, scimaxMenus } from './hydra';
import { registerPublishCommands } from './publishing';
import { registerHelpCommands } from './help';
import { activateLatexFeatures } from './latex/commands';
import { registerDiagnosticCommands } from './diagnostic';
import { registerAgentSkillCommands } from './agentSkills/commands';
import { TemplateManager, registerTemplateCommands } from './templates';
import { registerManuscriptCommands } from './manuscript';
import { initializeLogging, extensionLogger, getLoggingService } from './utils/logger';
import { registerCliInstallCommand, checkStaleCliLink } from './cli/installCommand';
import { recordActivationFailure, getActivationFailures } from './utils/activationStatus';
import { registerKeybindingConflictCheck } from './utils/keybindingConflicts';
import { registerScimaxUriHandler } from './utils/uriHandler';
import { registerBrowserCapture } from './capture/browserCapture';
import { registerExcalidrawCommands } from './excalidraw/commands';
import { registerViewableCommands } from './utils/openViewable';
import { registerExcalidrawEditor } from './excalidraw/editorProvider';
import { registerDiredCommands, DiredPanel } from './dired';
import { registerFileCommands } from './files/fileCommands';
import { registerFindFileCommands } from './findFile';
import { registerVcCommands } from './vc';
import { registerLinkGraphCommands } from './linkGraph';
import { isMarkdownLike } from './shared/markdownLike';

let journalManager: JournalManager;
let hydraManager: HydraManager;
let journalStatusBar: JournalStatusBar;
let referenceManager: ReferenceManager;
let notebookManager: NotebookManager;
let projectileManager: ProjectileManager;
let templateManager: TemplateManager;

/**
 * Run one step of activation, keeping a failure from aborting the rest of it.
 *
 * activate() is a long linear sequence of registrations. Without this, an
 * exception anywhere in it silently drops every command registered after that
 * point, which users see as "command 'scimax.foo' not found" from an extension
 * that looks installed and enabled (see issue #57).
 */
function activationStep(name: string, fn: () => void): void {
    try {
        fn();
    } catch (error: any) {
        recordActivationFailure(name);
        extensionLogger.error(
            `Activation step failed: ${name}`,
            error instanceof Error ? error : new Error(String(error))
        );
    }
}

/** Async counterpart of activationStep(). */
async function activationStepAsync(name: string, fn: () => Promise<void>): Promise<void> {
    try {
        await fn();
    } catch (error: any) {
        recordActivationFailure(name);
        extensionLogger.error(
            `Activation step failed: ${name}`,
            error instanceof Error ? error : new Error(String(error))
        );
    }
}

export async function activate(context: vscode.ExtensionContext) {
    try {
        return await activateScimax(context);
    } catch (error: any) {
        // Anything reaching here left most of the ~600 commands unregistered.
        // Say so loudly instead of failing silently.
        const message = error?.message || String(error);
        try {
            extensionLogger.error(
                'Extension activation failed - most Scimax commands are unavailable',
                error instanceof Error ? error : new Error(message)
            );
        } catch {
            console.error('Scimax: activation failed:', error);
        }
        vscode.window.showErrorMessage(
            `Scimax activation failed: ${message}. Most Scimax commands will report ` +
            '"command not found" until this is fixed.',
            'Show Log'
        ).then(choice => {
            if (choice === 'Show Log') {
                getLoggingService().show();
            }
        });
        return undefined;
    }
}

async function activateScimax(context: vscode.ExtensionContext) {
    const activationStart = Date.now();

    // Initialize logging first - errors will be visible in status bar
    initializeLogging(context);
    extensionLogger.info('Extension activating...');

    // The directories below come from settings, which VS Code's Settings Sync shares
    // between machines. A path that only exists on one machine is a common source of
    // activation trouble, so record what we resolved before anything tries to use it.
    activationStep('logActivationEnvironment', () => {
        const scimaxConfig = vscode.workspace.getConfiguration('scimax');
        extensionLogger.info('Activation environment', {
            platform: process.platform,
            vscode: vscode.version,
            extension: vscode.extensions.getExtension('jkitchin.scimax-vscode')?.packageJSON?.version,
            scimaxDirectory: scimaxConfig.get<string>('directory') || '(default)',
            journalDirectory:
                vscode.workspace.getConfiguration('scimax.journal').get<string>('directory') || '(default)',
            globalStorage: context.globalStorageUri.fsPath
        });
    });

    // Register link follow handlers (VS Code-specific link actions)
    activationStep('registerBuiltinFollowHandlers', () => {
        context.subscriptions.push(...registerBuiltinFollowHandlers());
    });

    // Register block export and highlight handlers
    await activationStepAsync('registerBuiltinBlockHandlers', async () => {
        const { registerBuiltinBlockHandlers, registerBuiltinBlockHighlights } = await import('./adapters');
        context.subscriptions.push(...registerBuiltinBlockHandlers());
        context.subscriptions.push(...registerBuiltinBlockHighlights());
    });

    // Register log level command
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.setLogLevel', async () => {
            const config = vscode.workspace.getConfiguration('scimax');
            const currentLevel = config.get<string>('logLevel', 'info');

            const levels = [
                { label: 'debug', description: 'Verbose output for troubleshooting' },
                { label: 'info', description: 'Normal operation messages (default)' },
                { label: 'warn', description: 'Warnings and errors only' },
                { label: 'error', description: 'Errors only' }
            ];

            // Mark current level
            const items = levels.map(l => ({
                ...l,
                label: l.label === currentLevel ? `$(check) ${l.label}` : `     ${l.label}`
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: `Current log level: ${currentLevel}`
            });

            if (selected) {
                const newLevel = selected.label.replace(/^\$\(check\) |^ +/, '');
                await config.update('logLevel', newLevel, vscode.ConfigurationTarget.Global);
                vscode.window.showInformationMessage(`Log level set to: ${newLevel}`);
            }
        })
    );

    // Open Terminal Here - opens integrated terminal in file's directory
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.openTerminalHere', (uri?: vscode.Uri) => {
            const diredDir = uri ? undefined : DiredPanel.activeDirectory();
            if (diredDir) {
                vscode.window.createTerminal({ cwd: diredDir }).show();
                return;
            }
            if (!uri) {
                uri = vscode.window.activeTextEditor?.document.uri;
            }
            if (!uri || uri.scheme !== 'file') {
                vscode.window.showWarningMessage('No file to open terminal for');
                return;
            }
            const dir = path.dirname(uri.fsPath);
            const terminal = vscode.window.createTerminal({ cwd: dir });
            terminal.show();
        })
    );

    // Reveal in Finder / File Manager - like revealFileInOS, but in dired it
    // reveals the entry at point (dired is a webview, so revealFileInOS alone
    // has no file to show there).
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.revealInFileManager', async (uri?: vscode.Uri) => {
            if (!uri) {
                const diredPath = DiredPanel.activePath();
                if (diredPath) uri = vscode.Uri.file(diredPath);
            }
            // The active tab's file, also for tabs that are not text editors
            // (a .docx, an image, a notebook).
            uri = uri ?? activeTabFile();
            // No file open: the workspace folder, else the home folder.
            await vscode.commands.executeCommand('revealFileInOS', uri ?? fallbackFolder());
        })
    );

    // Open External Terminal Here - opens the OS terminal app (iTerm, Terminal.app,
    // gnome-terminal, Windows Terminal, ...) in the file's directory.
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.openExternalTerminalHere', async (uri?: vscode.Uri) => {
            if (!uri) {
                const diredDir = DiredPanel.activeDirectory();
                // The active tab's file, also for tabs that are not text
                // editors (a .docx, an image, a notebook); with no file open,
                // the workspace folder, else the home folder.
                uri = diredDir ? vscode.Uri.file(diredDir) : activeTabFile() ?? fallbackFolder();
            }
            if (uri.scheme !== 'file') {
                uri = fallbackFolder();
            }

            // A folder (from the explorer) is used as-is; a file uses its parent.
            let dir = uri.fsPath;
            try {
                if (!fs.statSync(dir).isDirectory()) {
                    dir = path.dirname(dir);
                }
            } catch {
                dir = path.dirname(dir);
            }

            const config = vscode.workspace.getConfiguration('scimax.externalTerminal');
            const launch = resolveExternalTerminal(dir, {
                command: config.get<string>('command'),
                args: config.get<string[]>('args'),
                app: config.get<string>('app')
            });

            if (!launch) {
                vscode.window.showErrorMessage(
                    'No external terminal found. Set scimax.externalTerminal.command to your terminal executable.'
                );
                return;
            }

            try {
                await launchExternalTerminal(launch);
            } catch (err) {
                vscode.window.showErrorMessage(
                    `Could not open ${launch.command}: ${(err as Error).message}`
                );
            }
        })
    );

    // Open in New Window - opens a file or folder as workspace in a new window.
    // For a file, walks up to find a project root (.git, .projectile, package.json, etc.)
    // and opens that as the workspace, then opens the file inside the new window.
    const PROJECT_MARKERS = [
        '.projectile', '.git', '.scimax', 'package.json',
        'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml',
        'build.gradle', '.project'
    ];
    const findProjectRoot = (startPath: string): string | undefined => {
        let current = startPath;
        const root = path.parse(current).root;
        while (current !== root) {
            for (const marker of PROJECT_MARKERS) {
                if (fs.existsSync(path.join(current, marker))) {
                    return current;
                }
            }
            current = path.dirname(current);
        }
        return undefined;
    };
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.openInNewWindow', async (uri?: vscode.Uri) => {
            if (!uri) {
                uri = vscode.window.activeTextEditor?.document.uri;
            }
            if (!uri || uri.scheme !== 'file') {
                vscode.window.showWarningMessage('No file or folder to open');
                return;
            }

            let stat: fs.Stats;
            try {
                stat = fs.statSync(uri.fsPath);
            } catch (err) {
                vscode.window.showErrorMessage(`Cannot open: ${(err as Error).message}`);
                return;
            }

            if (stat.isDirectory()) {
                await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
                return;
            }

            // It's a file: find project root (fallback to parent dir) and open as workspace.
            const parent = path.dirname(uri.fsPath);
            const projectRoot = findProjectRoot(parent) ?? parent;
            const folderUri = vscode.Uri.file(projectRoot);
            await vscode.commands.executeCommand('vscode.openFolder', folderUri, { forceNewWindow: true });
        })
    );

    // Google search command - uses selected text or prompts for query
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.googleSearch', async () => {
            const editor = vscode.window.activeTextEditor;
            let query = '';

            // Use selected text if available
            if (editor && !editor.selection.isEmpty) {
                query = editor.document.getText(editor.selection).trim();
            }

            // If no selection, prompt for query
            if (!query) {
                const input = await vscode.window.showInputBox({
                    prompt: 'Enter search query',
                    placeHolder: 'Search Google...'
                });
                if (!input) return;
                query = input;
            }

            const encodedQuery = encodeURIComponent(query);
            await vscode.env.openExternal(
                vscode.Uri.parse(`https://www.google.com/search?q=${encodedQuery}`)
            );
        })
    );

    // Set Leuven as default theme on first activation
    await activationStepAsync('defaultTheme', async () => {
        const hasSetDefaultTheme = context.globalState.get<boolean>('scimax.hasSetDefaultTheme');
        if (!hasSetDefaultTheme) {
            const config = vscode.workspace.getConfiguration('workbench');
            const currentTheme = config.get<string>('colorTheme');
            // Only set if user hasn't explicitly chosen another theme or is using a default
            if (!currentTheme || currentTheme === 'Default Dark+' || currentTheme === 'Default Light+' ||
                currentTheme === 'Visual Studio Dark' || currentTheme === 'Visual Studio Light') {
                await config.update('colorTheme', 'Leuven', vscode.ConfigurationTarget.Global);
            }
            await context.globalState.update('scimax.hasSetDefaultTheme', true);
        }
    });

    // Warn when another extension's chord swallows a scimax key (e.g. Magit's
    // `alt+x g` makes alt+x a chord prefix, which breaks M-x)
    activationStep('keybindingConflicts', () => registerKeybindingConflictCheck(context));
    activationStep('uriHandler', () => registerScimaxUriHandler(context));
    activationStep('excalidraw', () => registerExcalidrawCommands(context));
    activationStep('viewableFiles', () => registerViewableCommands(context));

    // Initialize Journal Manager
    activationStep('JournalManager', () => {
        journalManager = new JournalManager(context);
    });

    // Set up lazy database loading - database initializes on first use
    setExtensionContext(context);

    // Register Journal Calendar WebView
    activationStep('JournalCalendarProvider', () => {
        const calendarProvider = new JournalCalendarProvider(journalManager, context.extensionUri);
        context.subscriptions.push(
            vscode.window.registerWebviewViewProvider(
                JournalCalendarProvider.viewType,
                calendarProvider
            ),
            vscode.commands.registerCommand('scimax.journal.refresh', () => {
                calendarProvider.refresh();
            })
        );
    });

    // Register Journal Commands
    activationStep('registerJournalCommands', () => registerJournalCommands(context, journalManager));

    // Register Database Commands (uses lazy loading - db initializes on first command use)
    activationStep('registerDbCommands', () => registerDbCommands(context));

    // Register Link Graph Commands (uses lazy loading)
    context.subscriptions.push(...registerLinkGraphCommands(context));

    // Register Database View
    activationStep('registerDatabaseView', () => registerDatabaseView(context));

    // Register Context Help
    activationStep('registerContextHelp', () => registerContextHelp(context));

    // Inside a notebook that has its own journal (journalDirectory in
    // .scimax/config.json), the journal commands use that journal.
    activationStep('notebookJournal', () => {
        const follow = (editor: vscode.TextEditor | undefined) => {
            // Keep the current journal while no file editor is active (panels, output).
            if (!editor || editor.document.uri.scheme !== 'file') return;
            journalManager.setNotebookDirectory(notebookJournalDirectory(editor.document.uri.fsPath));
        };
        follow(vscode.window.activeTextEditor);
        context.subscriptions.push(
            vscode.window.onDidChangeActiveTextEditor(follow),
            vscode.workspace.onDidSaveTextDocument(doc => {
                if (doc.uri.fsPath.endsWith(path.join('.scimax', 'config.json'))) follow(vscode.window.activeTextEditor);
            }),
        );
    });

    // Watch for configuration changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            // Reload journal manager when journal or root directory changes
            if (e.affectsConfiguration('scimax.journal') || e.affectsConfiguration('scimax.directory')) {
                journalManager.reloadConfig();
            }
            // Reload template manager when templates or root directory changes
            if (e.affectsConfiguration('scimax.templates') || e.affectsConfiguration('scimax.directory')) {
                templateManager?.reloadConfig();
            }
        })
    );

    // Journal status bar (uses async caching for performance)
    activationStep('JournalStatusBar', () => {
        journalStatusBar = new JournalStatusBar(journalManager);
        context.subscriptions.push({ dispose: () => journalStatusBar.dispose() });
    });

    // Initialize Reference Manager (deferred to avoid blocking extension host)
    try {
        referenceManager = new ReferenceManager(context);
        context.subscriptions.push({ dispose: () => referenceManager.dispose() });
        // Citations in the Markdown and slide previews also find keys in the
        // bibliographies Scimax has loaded, as the editor's citation hover does.
        const refs = referenceManager;
        setFallbackCitationLookup(key => refs.getEntry(key));
        context.subscriptions.push({ dispose: () => setFallbackCitationLookup(undefined) });
        // Defer bibliography loading to avoid blocking extension activation
        // Use setImmediate to yield to the event loop
        setImmediate(async () => {
            try {
                await referenceManager.initialize();
            } catch (error: any) {
                console.error('Scimax: Failed to load bibliographies:', error?.message || error);
            }
        });

        // Register Reference Commands (commands work even before bib files are loaded)
        registerReferenceCommands(context, referenceManager);

        // Register Zotero Commands (for inserting citations from Zotero)
        registerZoteroCommands(context, referenceManager);

        // Register cite action command (for clickable cite links)
        registerCiteActionCommand(context, referenceManager);

        // Register citation manipulation commands (transpose, sort)
        registerCitationManipulationCommands(context, (key) => referenceManager.getEntry(key));
        checkCitationContext(context);
    } catch (error: any) {
        const errorMsg = error?.message || String(error);
        console.error('Scimax: Failed to initialize ReferenceManager:', errorMsg, error?.stack);
        vscode.window.showErrorMessage(`Scimax reference initialization failed: ${errorMsg}`);
    }

    // Capture from the browser (bookmarklets -> vscode:// URIs)
    activationStep('browserCapture', () => {
        if (journalManager) registerBrowserCapture(context, journalManager, () => referenceManager);
    });

    // Crucible knowledge bases: panel, search, article graph, bibliographies.
    activationStep('registerCrucible', () => registerCrucible(context, referenceManager));


    // Register Citation Hover Provider (for org, markdown, quarto and latex)
    const documentSelector = [
        { language: 'org', scheme: 'file' },
        { language: 'markdown', scheme: 'file' },
        { language: 'quarto', scheme: 'file' },
        { language: 'latex', scheme: 'file' }
    ];

    context.subscriptions.push(
        vscode.languages.registerHoverProvider(
            documentSelector,
            new CitationHoverProvider(referenceManager)
        )
    );

    // Register Bibliography Hover Provider (for #+BIBLIOGRAPHY: links)
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(
            documentSelector,
            new BibliographyHoverProvider(referenceManager)
        )
    );

    // Register Ref Hover Provider (for ref:, eqref:, etc. links)
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(
            documentSelector,
            new RefHoverProvider()
        )
    );

    // Register DOI Hover Provider (fetches metadata from CrossRef)
    context.subscriptions.push(
        vscode.languages.registerHoverProvider(
            documentSelector,
            new DoiHoverProvider(referenceManager)
        )
    );

    // Register Citation Completion Provider
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(
            documentSelector,
            new CitationCompletionProvider(referenceManager),
            ':', '@', '{' // Trigger characters
        )
    );

    // Register Citation Definition Provider (go to definition)
    context.subscriptions.push(
        vscode.languages.registerDefinitionProvider(
            documentSelector,
            new CitationDefinitionProvider(referenceManager)
        )
    );

    // Register Citation Link Provider
    context.subscriptions.push(
        vscode.languages.registerDocumentLinkProvider(
            documentSelector,
            new CitationLinkProvider(referenceManager)
        )
    );

    // Register Org Link Provider (for [[link]] syntax and clickable heading stars)
    context.subscriptions.push(
        vscode.languages.registerDocumentLinkProvider(
            { language: 'org', scheme: 'file' },
            new OrgLinkProvider()
        )
    );

    // mailto: links in Markdown compose in the configured mail client
    context.subscriptions.push(
        vscode.languages.registerDocumentLinkProvider(
            [{ language: 'markdown', scheme: 'file' }, { language: 'quarto', scheme: 'file' }],
            new MarkdownMailtoLinkProvider()
        )
    );

    // Register Markdown Heading Link Provider (for clickable # symbols to toggle fold)
    context.subscriptions.push(
        vscode.languages.registerDocumentLinkProvider(
            [{ language: 'markdown', scheme: 'file' }, { language: 'quarto', scheme: 'file' }],
            new MarkdownHeadingLinkProvider()
        )
    );

    // Register Bibliography Diagnostic Provider (shows errors for missing bib files)
    activationStep('BibliographyDiagnosticProvider', () => {
        const bibDiagnosticProvider = new BibliographyDiagnosticProvider(referenceManager);
        bibDiagnosticProvider.initialize();
        context.subscriptions.push({ dispose: () => bibDiagnosticProvider.dispose() });
    });

    // Register Org Link navigation commands
    activationStep('registerOrgLinkCommands', () => registerOrgLinkCommands(context));

    // Register Semantic Token Provider for org-mode
    activationStep('registerSemanticTokenProvider', () => registerSemanticTokenProvider(context));
    activationStep('registerKeywordColors', () => registerKeywordColors(context));
    activationStep('registerHashtagProvider', () => registerHashtagProvider(context));
    activationStep('registerItemProvider', () => registerItemProvider(context));
    activationStep('registerMediaProvider', () => registerMediaProvider(context));

    // Register Folding Provider for org-mode
    activationStep('registerFoldingProvider', () => registerFoldingProvider(context));

    // Track documents that have had #+STARTUP: folding applied
    const startupAppliedDocs = new Set<string>();
    const crlfWarnedDocs = new Set<string>();

    // Apply #+STARTUP: visibility options when opening org files
    // Also check for CRLF line endings and offer to convert
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(async (editor) => {
            if (!editor) return;

            const document = editor.document;
            // Only process org files
            if (document.languageId !== 'org') return;

            const docKey = document.uri.toString();

            // Check for CRLF line endings (only warn once per document per session)
            if (!crlfWarnedDocs.has(docKey)) {
                const text = document.getText();
                if (text.includes('\r\n')) {
                    crlfWarnedDocs.add(docKey);
                    const choice = await vscode.window.showWarningMessage(
                        'This file has Windows (CRLF) line endings which may cause parsing issues. Convert to Unix (LF) line endings?',
                        'Convert to LF',
                        'Ignore'
                    );
                    if (choice === 'Convert to LF') {
                        // Change the EOL setting for this document
                        const edit = new vscode.WorkspaceEdit();
                        // VS Code handles EOL conversion when we set the document's EOL
                        await vscode.commands.executeCommand('workbench.action.editor.changeEOL', 'LF');
                    }
                }
            }

            // Only apply startup options once per document (per session)
            if (startupAppliedDocs.has(docKey)) return;
            startupAppliedDocs.add(docKey);

            // Parse and apply startup options
            const options = parseStartupOptions(document);
            if (options.length > 0) {
                // Small delay to ensure folding provider is ready
                setTimeout(async () => {
                    const active = vscode.window.activeTextEditor;
                    // The fold commands act on whatever editor is active when
                    // the timer fires, so bail if the user has moved on.
                    if (active?.document.uri.toString() !== docKey) return;
                    // Startup folding must not hide the caret: when the file
                    // was opened at a specific position (file:line links, go
                    // to definition, search results), unfold around it and
                    // bring it back into view. Read it before folding, which
                    // moves a caret inside a folded region to its first line.
                    const selection = active.selection;
                    const pos = selection.active;
                    const applied = await applyStartupVisibility(options);
                    if (!applied || (pos.line === 0 && pos.character === 0)) return;
                    active.selection = selection;
                    await vscode.commands.executeCommand('editor.unfold', {
                        levels: 10,
                        direction: 'up',
                        selectionLines: [pos.line],
                    });
                    active.revealRange(
                        new vscode.Range(pos, pos),
                        vscode.TextEditorRevealType.InCenter
                    );
                }, 100);
            }
        })
    );

    // Clean up tracking when documents are closed
    context.subscriptions.push(
        vscode.workspace.onDidCloseTextDocument((document) => {
            const docKey = document.uri.toString();
            startupAppliedDocs.delete(docKey);
            crlfWarnedDocs.delete(docKey);
        })
    );

    // Register Block Decorations (background colors for src blocks, etc.)
    activationStep('registerBlockDecorations', () => registerBlockDecorations(context));

    // Register Emacs-style `command' markup decorations (theme-independent)
    activationStep('registerCommandMarkupDecorations', () => registerCommandMarkupDecorations(context));
    activationStep('registerLinkDisplayDecorations', () => registerLinkDisplayDecorations(context));

    // Register Markdown Checkbox Features
    activationStep('registerCheckboxFeatures', () => registerCheckboxFeatures(context));

    // Register Markdown Task Commands
    activationStep('registerTaskCommands', () => registerTaskCommands(context));

    // Register Marp slide navigation (source -> preview)
    activationStep('registerMarpCommands', () => registerMarpCommands(context));

    // Register the Marp slide thumbnail sidebar
    activationStep('registerSlideThumbnailView', () => registerSlideThumbnailView(context));

    // Register Marp slide export (Marp CLI and Pandoc)
    activationStep('registerMarpExportCommands', () => registerMarpExportCommands(context));

    // Run a Marp deck's live Python cells in a panel (C-c C-c)
    activationStep('registerMarpPythonRunner', () => registerMarpPythonRunner(context));

    // Register Timestamp Commands (shift-arrow to adjust dates)
    activationStep('registerTimestampCommands', () => registerTimestampCommands(context));

    // Register Table Commands (row/column manipulation)
    activationStep('registerTableCommands', () => registerTableCommands(context));

    // Register Heading Commands (promote/demote/move)
    activationStep('registerHeadingCommands', () => registerHeadingCommands(context));

    // Register Document Symbol Provider (for outline view)
    activationStep('registerDocumentSymbolProvider', () => registerDocumentSymbolProvider(context));

    // Register Org Completion Provider (for intelligent completions)
    activationStep('registerOrgCompletionProvider', () => registerOrgCompletionProvider(context));

    // Register Org Hover Provider (for entities, timestamps, blocks, etc.)
    activationStep('registerOrgHoverProvider', () => registerOrgHoverProvider(context));
    activationStep('registerMarkdownMathHover', () => registerMarkdownMathHover(context));


    // Initialize LaTeX preview cache for equation rendering
    activationStep('initLatexPreviewCache', () => initLatexPreviewCache(context));
    // After the cache: #+STARTUP: latexpreview renders as soon as it registers
    activationStep('registerLatexOverlays', () => registerLatexOverlays(context));

    // Register LaTeX preview commands
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.clearLatexCache', async () => {
            clearLatexCache();
            vscode.window.showInformationMessage('LaTeX preview cache cleared');
        }),
        vscode.commands.registerCommand('scimax.checkLatexTools', async () => {
            const result = await checkLatexAvailable();
            if (result.available) {
                vscode.window.showInformationMessage(`LaTeX tools: ${result.message}`);
            } else {
                vscode.window.showWarningMessage(`LaTeX tools: ${result.message}`);
            }
        }),
        vscode.commands.registerCommand('scimax.latexCacheStats', () => {
            const stats = getCacheStats();
            const sizeKB = (stats.totalSize / 1024).toFixed(1);
            vscode.window.showInformationMessage(
                `LaTeX cache: ${stats.entryCount} entries, ${sizeKB} KB total`
            );
        })
    );

    // Register LaTeX Live Preview commands (PDF preview with SyncTeX)
    activationStep('registerLatexLivePreviewCommands', () => registerLatexLivePreviewCommands(context));

    // Register Babel commands and Code Lens (for source block execution)
    activationStep('registerBabelCommands', () => registerBabelCommands(context));
    activationStep('registerBabelCodeLens', () => registerBabelCodeLens(context));

    // Register advanced Babel features (tangling, noweb, caching, async queue)
    activationStep('registerBabelAdvancedCommands', () => registerBabelAdvancedCommands(context));

    // Register Export commands (for exporting to HTML, LaTeX, PDF, Markdown)
    activationStep('registerExportCommands', () => registerExportCommands(context));
    activationStep('registerOrgPreview', () => registerOrgPreview(context));

    // Register Custom Export commands (user-defined export templates)
    activationStep('registerCustomExportCommands', () => registerCustomExportCommands(context));

    // Register LaTeX build profile commands (named compile sequences)
    activationStep('registerBuildProfileCommands', () => registerBuildProfileCommands(context));

    // Register Markdown Export commands (pandoc-based export for .md files)
    activationStep('registerMarkdownExportCommands', () => registerMarkdownExportCommands(context));

    // Register Manuscript commands (flatten LaTeX for journal submission)
    activationStep('registerManuscriptCommands', () => registerManuscriptCommands(context));

    // Register Publishing commands (for multi-file project publishing)
    activationStep('registerPublishCommands', () => registerPublishCommands(context));

    // Jupyter kernel support - uses dynamic import for lazy loading
    // Only loads zeromq when first jupyter block is executed
    try {
        const { registerJupyterCommands } = await import('./jupyter/commands');
        registerJupyterCommands(context);
    } catch (error) {
        console.warn('Scimax: Jupyter kernel support unavailable (zeromq not loaded)');
    }

    // Register Scimax-org commands (text markup, DWIM return, navigation)
    activationStep('registerScimaxOrgCommands', () => registerScimaxOrgCommands(context));
    activationStep('registerFileLinkActions', () => registerFileLinkActions(context));
    activationStep('registerTodoFastSelect', () => registerTodoFastSelect(context));

    // Register macOS Finder/Chrome link commands
    activationStep('registerMacLinkCommands', () => registerMacLinkCommands(context));

    // Register Screenshot commands
    activationStep('registerScreenshotCommands', () => registerScreenshotCommands(context));

    // Register Scimax-ob commands (source block manipulation)
    activationStep('registerScimaxObCommands', () => registerScimaxObCommands(context));

    // Register Refile commands (move/copy subtrees to target headings)
    activationStep('registerRefileCommands', () => registerRefileCommands(context));

    // Register Speed Commands (single-key shortcuts at heading start)
    activationStep('registerSpeedCommands', () => registerSpeedCommands(context));

    // Register Help Commands (C-h k describe-key, C-h b list keybindings, C-h f describe command)
    activationStep('registerHelpCommands', () => registerHelpCommands(context));

    // Register Diagnostic Commands (show debug/system info)
    activationStep('registerDiagnosticCommands', () => registerDiagnosticCommands(context));

    // Register Agent Skill Commands (install the scimax skills for Claude Code, Copilot, ...)
    activationStep('registerAgentSkillCommands', () => registerAgentSkillCommands(context));

    // Register Dired Commands (C-x d, Emacs-style directory editor)
    activationStep('registerDiredCommands', () => registerDiredCommands(context));
    activationStep('registerFileCommands', () => registerFileCommands(context));

    // Register Find File Commands (C-x C-f, Emacs-style file navigation)
    activationStep('registerFindFileCommands', () => registerFindFileCommands(context));

    // Register Version Control Commands (C-x v, Emacs-style vc-next-action)
    activationStep('registerVcCommands', () => registerVcCommands(context));

    // Register Image Overlay Commands (inline image thumbnails)
    activationStep('registerImageOverlayCommands', () => registerImageOverlayCommands(context));

    // Register Native Agenda Commands (file-scanning based agenda)
    let agendaManager: AgendaManager | undefined;
    activationStep('registerAgendaCommands', () => { agendaManager = registerAgendaCommands(context); });

    // Register Table Formula Commands (spreadsheet-like calculations)
    activationStep('registerTableFormulaCommands', () => registerTableFormulaCommands(context));

    // Register Capture Commands (org-capture quick note system)
    activationStep('registerCaptureCommands', () => registerCaptureCommands(context));

    // Register Org-Lint Commands (syntax checking for org files)
    activationStep('OrgLintProvider', () => {
        const orgLintProvider = new OrgLintProvider();
        registerOrgLintCommands(context, orgLintProvider);
        context.subscriptions.push(orgLintProvider);
    });

    // Orphan link diagnostics (granular addressing): flag [[name]] links whose
    // anchor/heading/text target no longer resolves.
    activationStep('registerOrphanLinkDiagnostics', () => registerOrphanLinkDiagnostics(context));

    // Dialog notes: capture, gutter decoration, and the Notes panel.
    activationStep('registerNotesProvider', () => registerNotesProvider(context));

    // Object-level back-links via Find All References + a "N references" CodeLens.
    activationStep('registerBacklinksProvider', () => registerBacklinksProvider(context));

    // TODO task dependencies (org-depend style): authoring commands, the
    // blocked/ready CodeLens, and the dependency tree view.
    activationStep('registerDependencyCommands', () => registerDependencyCommands(context));
    activationStep('registerDependencyProviders', () => registerDependencyProviders(context));
    activationStep('registerDependencyDiagnostics', () => registerDependencyDiagnostics(context));

    // People database: :ASSIGNEE: completion/hover from :person: headings + capture.
    activationStep('registerPeopleProviders', () => registerPeopleProviders(context));

    // Project-management dynamic blocks (task table, Gantt) insert commands.
    activationStep('registerProjectCommands', () => registerProjectCommands(context));

    // Task dependency graph webview.
    activationStep('registerTaskGraph', () => registerTaskGraph(context));
    activationStep('registerTaskActions', () => registerTaskActions(context));
    activationStep('registerProjectView', () => registerProjectView(context));
    activationStep('registerTeamView', () => registerTeamView(context));

    // Entity selector: fuzzy-pick a tagged/propertied heading (contacts,
    // locations, reagents…) and act on it (insert link/field, mailto, maps).
    activationStep('registerEntitySelector', () => registerEntitySelector(context));
    activationStep('registerContactCommands', () => registerContactCommands(context));
    activationStep('registerMailCommands', () => registerMailCommands(context));

    // Track cursor position to set context for keybinding differentiation
    // This enables different keybindings when cursor is in a table vs on a heading
    trackEditorContext(context, editor => {
        const document = editor?.document;
        if (!editor || !document || (document.languageId !== 'org' && !isMarkdownLike(document.languageId))) {
            setContextKey('scimax.inTable', false);
            setContextKey('scimax.onTblfmLine', false);
            return;
        }
        const position = editor.selection.active;
        setContextKey('scimax.inTable', isInTable(document, position));

        // Check if on a #+TBLFM line
        const lineText = document.lineAt(position.line).text;
        setContextKey('scimax.onTblfmLine', /^\s*#\+TBLFM:/i.test(lineText));
    });

    // Register Bibliography Code Lens Provider
    context.subscriptions.push(
        vscode.languages.registerCodeLensProvider(
            { language: 'bibtex', scheme: 'file' },
            new BibliographyCodeLensProvider(referenceManager)
        )
    );

    // Register BibTeX Speed Commands (single-key shortcuts at entry start)
    activationStep('registerBibtexSpeedCommands', () => registerBibtexSpeedCommands(context));

    // Additional reference commands for code lens
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.ref.findCitationsForKey', (key: string) =>
            vscode.commands.executeCommand('scimax.ref.findCitations', key)),
        vscode.commands.registerCommand('scimax.ref.copyKey', async (key: string) => {
            await vscode.env.clipboard.writeText(key);
            vscode.window.showInformationMessage(`Copied: ${key}`);
        })
    );

    // Register Database Menu Command (Hyper-V)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.showDbMenu', async () => {
            const items: (vscode.QuickPickItem & { command: string })[] = [
                { label: '$(search) Search All Files', description: 'Full-text search across indexed files', command: 'scimax.db.search' },
                { label: '$(symbol-class) Search Headings', description: 'Search by heading text', command: 'scimax.db.searchHeadings' },
                { label: '$(code) Search Code Blocks', description: 'Search source code blocks', command: 'scimax.db.searchBlocks' },
                { label: '$(calendar) Show Agenda', description: 'View tasks by date', command: 'scimax.markdown.showAgenda' },
                { label: '$(checklist) Today\'s Tasks', description: 'Tasks due or scheduled today', command: 'scimax.markdown.showTodaysTasks' },
                { label: '$(tag) Search by Tag', description: 'Filter tasks by #tag', command: 'scimax.markdown.showTasksByTag' },
                { label: '$(project) Search by Project', description: 'Filter tasks by @project', command: 'scimax.markdown.showTasksByProject' },
                { label: '$(check) Show TODOs', description: 'All TODO items from org files', command: 'scimax.db.showTodos' },
                { label: '$(clock) Deadlines', description: 'Upcoming deadlines', command: 'scimax.db.deadlines' },
                { label: '$(book) Search References', description: 'Search bibliography entries', command: 'scimax.ref.searchReferences' },
                { label: '$(notebook) Open Notebook', description: 'Open a scimax notebook', command: 'scimax.notebook.open' },
                { label: '$(sync) Sync Files', description: 'Reconcile the search index with the filesystem', command: 'scimax.db.reindex' },
            ];

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: 'Scimax Database (Ctrl+Cmd+V)',
                matchOnDescription: true
            });

            if (selected) {
                await vscode.commands.executeCommand(selected.command);
            }
        })
    );

    // Initialize Projectile Manager first (needed by notebook commands for nb: links)
    activationStep('ProjectileManager', () => {
        projectileManager = new ProjectileManager(context);
        context.subscriptions.push({ dispose: () => projectileManager.dispose() });
    });

    // Register Projectile Commands
    activationStep('registerProjectileCommands', () => registerProjectileCommands(context, projectileManager));

    // Scimax's Excalidraw editor: links shapes to org headings (needs projectile for nb: links).
    activationStep('ExcalidrawEditor', () => registerExcalidrawEditor(context, projectileManager));

    // Agenda view: needs projectile's project list for its Project filter.
    activationStep('registerAgendaView', () => {
        if (agendaManager) registerAgendaView(context, agendaManager, projectileManager);
    });

    // Search and database views (webviews over the Scimax database).
    activationStep('registerSearchView', () => registerSearchView(context));
    activationStep('registerDatabaseWebview', () => registerDatabaseWebview(context));

    // Initialize Notebook Manager
    await activationStepAsync('NotebookManager', async () => {
        notebookManager = new NotebookManager(context, projectileManager);
        await notebookManager.initialize();
        context.subscriptions.push({ dispose: () => notebookManager.dispose() });
    });

    // Register Notebook Commands (uses projectileManager for nb: link resolution)
    activationStep('registerNotebookCommands', () => registerNotebookCommands(context, notebookManager, projectileManager));

    // A notebook config that changes (e.g. Create Project Journal) can give the
    // active file's notebook a journal: point the journal commands at it.
    activationStep('notebookJournalRefresh', () => {
        context.subscriptions.push(notebookManager.onDidChangeNotebooks(() => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.document.uri.scheme !== 'file') return;
            journalManager.setNotebookDirectory(notebookJournalDirectory(editor.document.uri.fsPath));
        }));
    });

    // Check for pending navigation from notebook links opened in new window
    checkPendingNavigation(context).catch(err => {
        console.error('Failed to check pending navigation:', err);
    });

    // Initialize Template Manager
    activationStep('TemplateManager', () => {
        templateManager = new TemplateManager(context);
        context.subscriptions.push({ dispose: () => templateManager.dispose() });
    });

    // Register Template Commands
    activationStep('registerTemplateCommands', () => registerTemplateCommands(context, templateManager));

    // Register Project Tree View with createTreeView for better control
    let projectTreeProvider!: ProjectTreeProvider;
    let projectTreeView!: vscode.TreeView<vscode.TreeItem>;
    activationStep('ProjectTreeProvider', () => {
        // Projects expand into their notebook sections (one registry, one view).
        projectTreeProvider = new ProjectTreeProvider(projectileManager, notebookManager);
        projectTreeView = vscode.window.createTreeView<vscode.TreeItem>('scimax.projects', {
            treeDataProvider: projectTreeProvider,
            showCollapseAll: false
        });
        projectTreeProvider.setTreeView(projectTreeView);
        context.subscriptions.push(projectTreeView);
    });

    // Command to open project from tree view
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.projectile.openProject', async (project) => {
            const uri = vscode.Uri.file(project.path);
            await projectileManager.touchProject(project.path);

            const currentFolders = vscode.workspace.workspaceFolders || [];
            if (currentFolders.some(f => f.uri.fsPath === project.path)) {
                vscode.window.showInformationMessage(`Project ${project.name} is already open`);
                return;
            }

            const openIn = await vscode.window.showQuickPick([
                { label: '$(window) New Window', value: 'new' },
                { label: '$(folder-opened) Current Window', value: 'current' },
                { label: '$(add) Add to Workspace', value: 'add' }
            ], { placeHolder: `Open ${project.name}` });

            if (!openIn) return;

            switch (openIn.value) {
                case 'new':
                    await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
                    break;
                case 'current':
                    await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: false });
                    break;
                case 'add':
                    vscode.workspace.updateWorkspaceFolders(
                        vscode.workspace.workspaceFolders?.length || 0, 0, { uri }
                    );
                    break;
            }
        }),
        vscode.commands.registerCommand('scimax.projectile.refreshTree', () => projectTreeProvider.refresh(true)),
        // Filter and sort commands for Projects view
        vscode.commands.registerCommand('scimax.projectile.filterProjects', async () => {
            const projects = projectileManager.getProjects();
            const currentFolders = vscode.workspace.workspaceFolders || [];
            const currentPaths = new Set(currentFolders.map(f => f.uri.fsPath));

            interface ProjectQuickPickItem extends vscode.QuickPickItem {
                project?: Project;
                action?: 'filter' | 'clear';
            }

            const quickPick = vscode.window.createQuickPick<ProjectQuickPickItem>();
            quickPick.placeholder = 'Search projects (Enter to open, Esc to filter tree)';
            quickPick.matchOnDescription = true;
            quickPick.matchOnDetail = true;

            const updateItems = () => {
                const filterText = quickPick.value.toLowerCase();
                let filteredProjects = projects;

                if (filterText) {
                    filteredProjects = projects.filter(p =>
                        p.name.toLowerCase().includes(filterText) ||
                        p.path.toLowerCase().includes(filterText)
                    );
                }

                // Sort by recent first
                filteredProjects = [...filteredProjects].sort((a, b) =>
                    (b.lastOpened || 0) - (a.lastOpened || 0)
                );

                const items: ProjectQuickPickItem[] = filteredProjects.map(p => {
                    const isCurrent = currentPaths.has(p.path);
                    const typeIcon = p.type === 'git' ? '$(git-branch)' :
                                     p.type === 'projectile' ? '$(file)' : '$(folder)';
                    return {
                        label: `${isCurrent ? '$(folder-opened) ' : ''}${p.name}`,
                        description: p.path,
                        detail: `${typeIcon} ${p.type}${p.lastOpened ? ' - ' + formatProjectTime(p.lastOpened) : ''}`,
                        project: p
                    };
                });

                // Add action items at the end
                if (quickPick.value) {
                    items.push({
                        label: '$(filter) Apply filter to tree view',
                        description: `Filter: "${quickPick.value}"`,
                        action: 'filter'
                    });
                }
                if (projectTreeProvider.getFilter()) {
                    items.push({
                        label: '$(close) Clear current filter',
                        description: `Current: "${projectTreeProvider.getFilter()}"`,
                        action: 'clear'
                    });
                }

                quickPick.items = items;
            };

            const formatProjectTime = (timestamp: number): string => {
                const diff = Date.now() - timestamp;
                const minutes = Math.floor(diff / 60000);
                const hours = Math.floor(diff / 3600000);
                const days = Math.floor(diff / 86400000);
                if (minutes < 1) return 'just now';
                if (minutes < 60) return `${minutes}m ago`;
                if (hours < 24) return `${hours}h ago`;
                if (days < 30) return `${days}d ago`;
                return new Date(timestamp).toLocaleDateString();
            };

            updateItems();
            quickPick.onDidChangeValue(() => updateItems());

            quickPick.onDidAccept(async () => {
                const selected = quickPick.selectedItems[0];
                if (!selected) {
                    quickPick.hide();
                    return;
                }

                if (selected.action === 'filter') {
                    projectTreeProvider.setFilter(quickPick.value);
                    projectTreeView.message = `Filter: "${quickPick.value}"`;
                    quickPick.hide();
                } else if (selected.action === 'clear') {
                    projectTreeProvider.setFilter('');
                    projectTreeView.message = undefined;
                    quickPick.hide();
                } else if (selected.project) {
                    quickPick.hide();
                    // Open the project
                    await projectileManager.touchProject(selected.project.path);
                    const openIn = await vscode.window.showQuickPick([
                        { label: '$(window) New Window', value: 'new' },
                        { label: '$(folder-opened) Current Window', value: 'current' },
                        { label: '$(add) Add to Workspace', value: 'add' }
                    ], {
                        placeHolder: `Open ${selected.project.name}`
                    });

                    if (openIn) {
                        const uri = vscode.Uri.file(selected.project.path);
                        switch (openIn.value) {
                            case 'new':
                                await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
                                break;
                            case 'current':
                                await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: false });
                                break;
                            case 'add':
                                vscode.workspace.updateWorkspaceFolders(
                                    vscode.workspace.workspaceFolders?.length || 0,
                                    0,
                                    { uri }
                                );
                                break;
                        }
                    }
                }
            });

            quickPick.onDidHide(() => quickPick.dispose());
            quickPick.show();
        }),
        vscode.commands.registerCommand('scimax.projectile.clearFilter', () => {
            projectTreeProvider.setFilter('');
            projectTreeView.message = undefined;
        }),
        vscode.commands.registerCommand('scimax.projectile.sortByRecent', () => {
            projectTreeProvider.setSortBy('recent');
            vscode.window.showInformationMessage('Projects sorted by recent');
        }),
        vscode.commands.registerCommand('scimax.projectile.sortByName', () => {
            projectTreeProvider.setSortBy('name');
            vscode.window.showInformationMessage('Projects sorted A-Z');
        }),
        vscode.commands.registerCommand('scimax.projectile.sortByNameDesc', () => {
            projectTreeProvider.setSortBy('name-desc');
            vscode.window.showInformationMessage('Projects sorted Z-A');
        })
    );

    // Defer projectile initialization to avoid blocking
    setImmediate(async () => {
        try {
            // Connect ProjectileManager to database for persistence
            const db = await getDatabase();
            if (db) {
                projectileManager.setDatabase(db);
            }
            await projectileManager.initialize();

            // Check if we were opened with a pending file picker request
            // (from project switch [f] action in another window)
            await checkPendingFilePicker(context);
            await checkPendingOpenFile(context);
        } catch (error) {
            console.error('Scimax: Failed to initialize Projectile manager:', error);
        }
    });

    // Register Fuzzy Search Commands (search current/all open files)
    activationStep('registerFuzzySearchCommands', () => registerFuzzySearchCommands(context));

    // Register Jump Commands (avy-style jump to visible locations)
    activationStep('registerJumpCommands', () => registerJumpCommands(context));

    // Register Mark Ring Commands (Emacs-style mark ring)
    activationStep('registerMarkCommands', () => registerMarkCommands(context));
    activationStep('registerKillRingCommands', () => registerKillRingCommands(context));
    activationStep('registerAutoCopy', () => registerAutoCopy(context));

    // Register Recenter Command (Emacs-style C-l recenter-top-bottom)
    activationStep('registerRecenterCommands', () => registerRecenterCommands(context));

    // Register Editmark Commands (track changes)
    activationStep('registerEditmarkCommands', () => registerEditmarkCommands(context));

    // Register Rectangle Commands (Emacs-style rectangle editing)
    activationStep('registerRectangleCommands', () => registerRectangleCommands(context));

    // `scimax` on PATH that follows extension updates (issue #97).
    activationStep('registerCliInstallCommand', () => registerCliInstallCommand(context));
    setTimeout(() => {
        checkStaleCliLink(context).catch(error => extensionLogger.debug('CLI link check failed', { error: String(error) }));
    }, 5000);

    // Activate LaTeX navigation and structure features
    activationStep('activateLatexFeatures', () => activateLatexFeatures(context));

    // Initialize Hydra Menu Framework
    activationStep('HydraManager', () => {
        hydraManager = new HydraManager(context);
        hydraManager.registerMenus(scimaxMenus);
        registerHydraCommands(context, hydraManager);
        context.subscriptions.push({ dispose: () => hydraManager.dispose() });
    });

    // A single line that answers "did activation finish, and did anything break?"
    // If this is missing from the log, activation died partway through and most
    // commands will report "command not found".
    const activationMs = Date.now() - activationStart;
    const failures = getActivationFailures();
    if (failures.length > 0) {
        extensionLogger.warn(
            `Extension activated in ${activationMs}ms with ${failures.length} failed step(s): ` +
            `${failures.join(', ')}. Features from those steps are unavailable.`
        );
    } else {
        extensionLogger.info(`Extension activated in ${activationMs}ms (all steps OK)`);
    }

    // ==========================================================================
    // Extension API
    // ==========================================================================
    // Return API for other extensions to use
    // Access via: vscode.extensions.getExtension('scimax.scimax-vscode')?.exports

    const {
        registerBabelExecutor,
        createSimpleExecutor,
        createSessionExecutor,
        isLanguageSupported,
        getRegisteredLanguages,
        linkFollowRegistry,
        registerBlockExport,
        registerBlockHighlight,
        blockExportRegistry,
        blockHighlightRegistry,
        registerExportHook,
        exportHookRegistry,
        createWrapperHook,
        createElementReplacerHook,
    } = await import('./adapters');

    const { linkTypeRegistry } = await import('./parser/orgLinkTypes');

    return {
        /**
         * Called by VS Code's Markdown preview (markdown.markdownItPlugins)
         * to render MyST directives and roles.
         */
        extendMarkdownIt(md: any) {
            const myst = {
                isEnabled: () => vscode.workspace.getConfiguration('scimax.markdown').get<boolean>('myst.enabled', true),
            };
            return md
                .use(mystPreviewPlugin, myst)
                .use(mailtoPreviewPlugin)
                // Marp decks render as slides, without the Marp for VS Code
                // extension; citations and MyST roles render in them too.
                .use(marpPreviewPlugin, {
                    renderOptions: marpPreviewRenderOptions,
                    extend: (marpMd: any) => useSlideCitations(marpMd, myst),
                });
        },

        /**
         * Register a custom Babel language executor
         * @example
         * const disposable = api.registerBabelExecutor({
         *     languages: ['ruby', 'rb'],
         *     execute: async (code, ctx) => ({ success: true, stdout: result, stderr: '', executionTime: 100 }),
         *     isAvailable: async () => true,
         * });
         */
        registerBabelExecutor,

        /**
         * Create a simple command-based executor
         * @example
         * const rubyExec = api.createSimpleExecutor({
         *     languages: ['ruby'],
         *     command: 'ruby',
         *     extension: '.rb',
         * });
         * api.registerBabelExecutor(rubyExec);
         */
        createSimpleExecutor,

        /**
         * Create a session-based executor with persistent state
         */
        createSessionExecutor,

        /**
         * Check if a language is supported
         */
        isLanguageSupported,

        /**
         * Get all registered language names
         */
        getRegisteredLanguages,

        /**
         * Register a custom link type handler
         * @example
         * const disposable = api.registerLinkType({
         *     type: 'jira',
         *     description: 'Jira issues',
         *     resolve: (path) => ({ displayText: path, url: `https://jira.example.com/${path}` }),
         * });
         */
        registerLinkType: (handler: import('./parser/orgLinkTypes').LinkTypeHandler) => {
            linkTypeRegistry.register(handler);
            return new vscode.Disposable(() => linkTypeRegistry.unregister(handler.type));
        },

        /**
         * Register a custom link follow handler (VS Code action when clicking)
         * @example
         * const disposable = api.registerLinkFollowHandler({
         *     type: 'jira',
         *     follow: async (path) => {
         *         await vscode.env.openExternal(vscode.Uri.parse(`https://jira.example.com/${path}`));
         *     },
         * });
         */
        registerLinkFollowHandler: (handler: import('./adapters/linkFollowAdapter').LinkFollowHandler) => {
            return linkFollowRegistry.register(handler);
        },

        /**
         * Register a custom block export handler
         * Allows external extensions to define how custom #+BEGIN_X blocks render in exports
         * @example
         * const disposable = api.registerBlockExport({
         *     blockType: 'callout',
         *     export: (content, backend, ctx) => {
         *         if (backend === 'html') return `<div class="callout">${content}</div>`;
         *         if (backend === 'latex') return `\\begin{tcolorbox}${content}\\end{tcolorbox}`;
         *         return content;
         *     },
         * });
         */
        registerBlockExport,

        /**
         * Register a custom block highlight configuration
         * Allows external extensions to define visual highlighting for custom blocks
         * @example
         * const disposable = api.registerBlockHighlight({
         *     blockType: 'callout',
         *     backgroundColor: 'rgba(100, 149, 237, 0.1)',
         *     borderColor: 'rgba(100, 149, 237, 0.5)',
         *     headerColor: 'cornflowerblue',
         * });
         */
        registerBlockHighlight,

        /**
         * Register an export hook for customizing exports
         * Hooks can modify options (preExport), transform output (postExport),
         * or filter individual elements (elementFilter)
         * @example
         * const disposable = api.registerExportHook({
         *     id: 'my-hook',
         *     postExport: (output, ctx) => {
         *         if (ctx.backend === 'html') {
         *             return `<!-- Custom Header -->\n${output}`;
         *         }
         *         return undefined;
         *     },
         * });
         */
        registerExportHook,

        /**
         * Create a simple wrapper hook that adds content before/after export output
         * @example
         * const hook = api.createWrapperHook('my-wrapper', {
         *     backend: 'html',
         *     before: '<!-- Start -->',
         *     after: '<!-- End -->',
         * });
         * api.registerExportHook(hook);
         */
        createWrapperHook,

        /**
         * Create a hook that replaces specific element types
         * @example
         * const hook = api.createElementReplacerHook('para-wrapper', {
         *     elementType: 'paragraph',
         *     backend: 'html',
         *     replace: (rendered) => `<div class="para">${rendered}</div>`,
         * });
         * api.registerExportHook(hook);
         */
        createElementReplacerHook,

        /**
         * Direct access to registries for advanced use cases
         */
        registries: {
            blockExport: blockExportRegistry,
            blockHighlight: blockHighlightRegistry,
            linkFollow: linkFollowRegistry,
            linkType: linkTypeRegistry,
            exportHook: exportHookRegistry,
        },
    };
}

export async function deactivate() {
    // Dispose journal manager
    if (journalManager) {
        journalManager.dispose();
    }

    // Close database connection if it was initialized
    await closeDatabase();
}
