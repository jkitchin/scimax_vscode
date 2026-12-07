import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { NotebookManager, Notebook, Collaborator } from './notebookManager';
import { createNotebookJournal } from './notebookJournal';
import { ProjectileManager, Project } from '../projectile/projectileManager';
import { getDatabase } from '../database/lazyDb';
import { notebookMapSpec } from '../excalidraw/notebookMap';
import { normalizeScene, renderSceneSvg, stampLinkFrom } from '../excalidraw/scene';

// =============================================================================
// Pending Navigation for Cross-Window Link Opening
// =============================================================================

/**
 * Pending navigation request stored when opening a notebook link in a new window
 */
interface PendingNavigation {
    projectPath: string;
    filePath: string;
    target?: string;
    timestamp: number;
}

const PENDING_NAVIGATION_KEY = 'scimax.notebook.pendingNavigation';
const PENDING_NAVIGATION_TIMEOUT_MS = 30000; // 30 seconds

/**
 * Store a pending navigation request in global state
 */
function storePendingNavigation(
    context: vscode.ExtensionContext,
    navigation: PendingNavigation
): void {
    // Get existing pending navigations
    const pending = context.globalState.get<PendingNavigation[]>(PENDING_NAVIGATION_KEY, []);

    // Add the new one
    pending.push(navigation);

    // Clean up old entries (older than timeout)
    const now = Date.now();
    const filtered = pending.filter(p => now - p.timestamp < PENDING_NAVIGATION_TIMEOUT_MS);

    context.globalState.update(PENDING_NAVIGATION_KEY, filtered);
}

/**
 * Check for and execute any pending navigation for the current workspace
 * Called during extension activation
 */
export async function checkPendingNavigation(
    context: vscode.ExtensionContext
): Promise<boolean> {
    const pending = context.globalState.get<PendingNavigation[]>(PENDING_NAVIGATION_KEY, []);
    if (pending.length === 0) return false;

    const now = Date.now();
    const currentWorkspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!currentWorkspace) return false;

    // Find a pending navigation for the current workspace
    const matchIndex = pending.findIndex(p =>
        p.projectPath === currentWorkspace &&
        now - p.timestamp < PENDING_NAVIGATION_TIMEOUT_MS
    );

    if (matchIndex === -1) return false;

    const navigation = pending[matchIndex];

    // Remove the matched navigation from pending list
    pending.splice(matchIndex, 1);
    await context.globalState.update(PENDING_NAVIGATION_KEY, pending);

    // Execute the navigation
    const fullPath = path.join(navigation.projectPath, navigation.filePath);

    if (!fs.existsSync(fullPath)) {
        vscode.window.showErrorMessage(`File not found: ${fullPath}`);
        return false;
    }

    // Open the file
    const doc = await vscode.workspace.openTextDocument(fullPath);
    const editor = await vscode.window.showTextDocument(doc);

    // Navigate to target if specified
    if (navigation.target) {
        await navigateToTarget(editor, doc, navigation.target);
    }

    return true;
}

// Extension context reference for storing pending navigations
let extensionContext: vscode.ExtensionContext | null = null;

export function registerNotebookCommands(
    context: vscode.ExtensionContext,
    notebookManager: NotebookManager,
    projectileManager: ProjectileManager
): void {
    argManager = notebookManager;
    // Store context reference for pending navigation storage
    extensionContext = context;

    // Create new notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.new', async () => {
            const name = await vscode.window.showInputBox({
                prompt: 'Notebook name',
                placeHolder: 'my-research-project'
            });

            if (!name) return;

            const description = await vscode.window.showInputBox({
                prompt: 'Description (optional)',
                placeHolder: 'Brief description of the project'
            });

            // Select directory
            const defaultDir = vscode.workspace.getConfiguration('scimax.notebook')
                .get<string>('directory') ||
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                path.join(require('os').homedir(), 'notebooks');

            const directory = await vscode.window.showInputBox({
                prompt: 'Parent directory',
                value: defaultDir,
                placeHolder: 'Parent directory for the notebook'
            });

            if (!directory) return;

            // Select template
            const templates = [
                { label: '$(file) Empty', description: 'Basic project structure', value: 'empty' },
                { label: '$(beaker) Research', description: 'Scientific research project', value: 'research' },
                { label: '$(code) Software', description: 'Software development project', value: 'software' },
                { label: '$(note) Notes', description: 'Note-taking with journal', value: 'notes' }
            ];

            const template = await vscode.window.showQuickPick(templates, {
                placeHolder: 'Select project template'
            });

            if (!template) return;

            // Initialize git?
            const initGit = await vscode.window.showQuickPick(
                [
                    { label: 'Yes', value: true },
                    { label: 'No', value: false }
                ],
                { placeHolder: 'Initialize git repository?' }
            );

            try {
                const notebook = await notebookManager.createNotebook({
                    name,
                    directory,
                    description,
                    initGit: initGit?.value ?? true,
                    template: template.value as any
                });

                vscode.window.showInformationMessage(`Created notebook: ${notebook.name}`);
                await notebookManager.openNotebook(notebook);
            } catch (error) {
                vscode.window.showErrorMessage(`Failed to create notebook: ${error}`);
            }
        })
    );

    // Open notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.open', async (arg?: NotebookArg) => {
            const fromTree = notebookFromArg(arg);
            if (fromTree) {
                await notebookManager.openNotebook(fromTree);
                return;
            }

            const notebooks = notebookManager.getNotebooks();

            if (notebooks.length === 0) {
                vscode.window.showInformationMessage('No notebooks found. Create one with "Scimax: New Notebook"');
                return;
            }

            const items = notebooks.map(nb => ({
                label: `$(folder) ${nb.name}`,
                description: nb.description || '',
                detail: nb.path,
                notebook: nb
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: 'Select notebook to open',
                matchOnDescription: true,
                matchOnDetail: true
            });

            if (selected) {
                await notebookManager.openNotebook(selected.notebook);
            }
        })
    );

    // Open master file
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.openMasterFile', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            if (notebook.masterFile) {
                const doc = await vscode.workspace.openTextDocument(notebook.masterFile);
                await vscode.window.showTextDocument(doc);
            } else {
                vscode.window.showWarningMessage('No master file found for this notebook');
            }
        })
    );

    // Recent files in notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.recentFiles', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            const files = await notebookManager.getRecentFiles(notebook);

            if (files.length === 0) {
                vscode.window.showInformationMessage('No files found in notebook');
                return;
            }

            const items = files.map(f => ({
                label: `$(file) ${path.basename(f)}`,
                description: path.relative(notebook.path, path.dirname(f)),
                detail: f,
                filePath: f
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: `Recent files in ${notebook.name}`
            });

            if (selected) {
                const doc = await vscode.workspace.openTextDocument(selected.filePath);
                await vscode.window.showTextDocument(doc);
            }
        })
    );

    // Search in notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.search', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            const query = await vscode.window.showInputBox({
                prompt: `Search in ${notebook.name}`,
                placeHolder: 'Enter search term'
            });

            if (!query) return;

            // Get database lazily
            const scimaxDb = await getDatabase();
            if (!scimaxDb) {
                vscode.window.showWarningMessage('Database is not available');
                return;
            }

            // Set org-db scope to this notebook
            scimaxDb.setSearchScope({ type: 'directory', path: notebook.path });

            // Perform search
            const results = await scimaxDb.searchFullText(query, { limit: 100 });

            if (results.length === 0) {
                vscode.window.showInformationMessage(`No results found in ${notebook.name}`);
                scimaxDb.setSearchScope({ type: 'all' }); // Reset scope
                return;
            }

            const items = results.map((r: any) => ({
                label: `$(file) ${path.basename(r.file_path)}:${r.line_number}`,
                description: r.preview,
                detail: path.relative(notebook.path, r.file_path),
                result: r
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: `${results.length} results in ${notebook.name}`,
                matchOnDescription: true
            });

            scimaxDb.setSearchScope({ type: 'all' }); // Reset scope

            if (selected) {
                const result = (selected as any).result;
                const doc = await vscode.workspace.openTextDocument(result.file_path);
                const editor = await vscode.window.showTextDocument(doc);
                const position = new vscode.Position(result.line_number - 1, 0);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
            }
        })
    );

    // Notebook agenda
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.agenda', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            // Get database lazily
            const scimaxDb = await getDatabase();
            if (!scimaxDb) {
                vscode.window.showWarningMessage('Database is not available');
                return;
            }

            // Set scope
            scimaxDb.setSearchScope({ type: 'directory', path: notebook.path });

            const agendaItems = await scimaxDb.getAgenda({ before: '+2w', includeUnscheduled: true });

            if (agendaItems.length === 0) {
                vscode.window.showInformationMessage(`No agenda items in ${notebook.name}`);
                scimaxDb.setSearchScope({ type: 'all' });
                return;
            }

            const items = agendaItems.map((item: any) => ({
                label: `${getAgendaIcon(item)} ${item.heading.title}`,
                description: formatAgendaDescription(item),
                detail: path.relative(notebook.path, item.heading.file_path),
                item
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: `${agendaItems.length} items in ${notebook.name}`
            });

            scimaxDb.setSearchScope({ type: 'all' });

            if (selected) {
                const item = (selected as any).item;
                const doc = await vscode.workspace.openTextDocument(item.heading.file_path);
                const editor = await vscode.window.showTextDocument(doc);
                const position = new vscode.Position(item.heading.line_number - 1, 0);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
            }
        })
    );

    // Add collaborator
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.addCollaborator', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            const name = await vscode.window.showInputBox({
                prompt: 'Collaborator name',
                placeHolder: 'John Doe'
            });

            if (!name) return;

            const email = await vscode.window.showInputBox({
                prompt: 'Email address',
                placeHolder: 'john@example.com'
            });

            if (!email) return;

            const role = await vscode.window.showInputBox({
                prompt: 'Role (optional)',
                placeHolder: 'e.g., Lead researcher, Developer'
            });

            const collaborator: Collaborator = { name, email, role };
            await notebookManager.addCollaborator(notebook, collaborator);

            vscode.window.showInformationMessage(`Added collaborator: ${name}`);
        })
    );

    // Archive notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.archive', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            if (!notebook.hasGit) {
                vscode.window.showWarningMessage('Notebook must be a git repository to create an archive');
                return;
            }

            const confirm = await vscode.window.showWarningMessage(
                `Create archive of ${notebook.name}? Only committed files will be included.`,
                'Create Archive',
                'Cancel'
            );

            if (confirm === 'Create Archive') {
                await notebookManager.archiveNotebook(notebook);
            }
        })
    );

    // Notebook settings
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.settings', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            const configPath = path.join(notebook.path, '.scimax', 'config.json');

            // eslint-disable-next-line @typescript-eslint/no-var-requires
            if (!require('fs').existsSync(configPath)) {
                // Create default config
                await notebookManager.saveConfig(notebook.path, {
                    name: notebook.name,
                    description: notebook.description
                });
            }

            const doc = await vscode.workspace.openTextDocument(configPath);
            await vscode.window.showTextDocument(doc);
        })
    );

    // Create a project journal: journalDirectory in .scimax/config.json
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.createJournal', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            let journalDirectory = 'journal';
            if (!notebook.config?.journalDirectory) {
                const answer = await vscode.window.showInputBox({
                    prompt: `Journal directory for ${notebook.name} (relative to ${notebook.path})`,
                    value: 'journal',
                    validateInput: v => v.trim() ? undefined : 'Enter a directory name'
                });
                if (answer === undefined) return;
                journalDirectory = answer;
            }

            let result: { directory: string; created: boolean };
            try {
                result = createNotebookJournal(notebook.path, journalDirectory);
            } catch (error) {
                vscode.window.showErrorMessage(`Could not create the project journal: ${error instanceof Error ? error.message : error}`);
                return;
            }
            // Refreshes the notebook, which also points the journal commands at it
            notebookManager.reloadConfigs(notebook.path);

            const editor = vscode.window.activeTextEditor;
            const editingInside = editor?.document.uri.scheme === 'file' &&
                editor.document.uri.fsPath.startsWith(notebook.path + path.sep);
            const what = result.created ? 'Created project journal' : `${notebook.name} already has a journal`;
            if (editingInside) {
                vscode.window.showInformationMessage(`${what}: ${result.directory}`);
                await vscode.commands.executeCommand('scimax.journal.today');
            } else {
                vscode.window.showInformationMessage(
                    `${what}: ${result.directory}. The journal commands use it while you edit a file in ${notebook.name}.`
                );
            }
        })
    );

    // Index notebook
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.index', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            // Get database lazily
            const scimaxDb = await getDatabase();
            if (!scimaxDb) {
                vscode.window.showWarningMessage('Database is not available');
                return;
            }

            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Indexing ${notebook.name}...`,
                cancellable: false
            }, async (progress) => {
                const indexed = await scimaxDb.indexDirectory(notebook.path, progress);
                vscode.window.showInformationMessage(`Indexed ${indexed} files in ${notebook.name}`);
            });
        })
    );

    // Show notebook info
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.info', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;

            const files = await notebookManager.listNotebookFiles(notebook);
            const collaborators = notebook.config?.collaborators?.length || 0;

            const info = [
                `**${notebook.name}**`,
                notebook.description || '',
                '',
                `Path: ${notebook.path}`,
                `Files: ${files.length}`,
                `Collaborators: ${collaborators}`,
                `Git: ${notebook.hasGit ? 'Yes' : 'No'}`,
                `Created: ${new Date(notebook.created).toLocaleDateString()}`,
                `Last accessed: ${new Date(notebook.lastAccessed).toLocaleDateString()}`
            ].join('\n');

            vscode.window.showInformationMessage(info, { modal: true });
        })
    );

    // Remove notebook from tracking
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.remove', async (arg?: NotebookArg) => {
            let target = notebookFromArg(arg);

            if (!target) {
                const notebooks = notebookManager.getNotebooks();

                if (notebooks.length === 0) {
                    vscode.window.showInformationMessage('No notebooks to remove');
                    return;
                }

                const items = notebooks.map(nb => ({
                    label: `$(folder) ${nb.name}`,
                    description: nb.path,
                    notebook: nb
                }));

                const selected = await vscode.window.showQuickPick(items, {
                    placeHolder: 'Select notebook to remove from tracking'
                });
                target = selected?.notebook;
            }

            if (!target) return;

            const confirm = await vscode.window.showWarningMessage(
                `Remove "${target.name}" from tracking? Files will not be deleted.`,
                'Remove',
                'Cancel'
            );

            if (confirm === 'Remove') {
                await notebookManager.removeNotebook(target);
                vscode.window.showInformationMessage(`Removed ${target.name} from tracking`);
            }
        })
    );

    // Run a custom command from .scimax/config.json
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.runCommand', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;
            await runNotebookCustomCommand(notebook);
        })
    );

    // Notebook map: a linked Excalidraw drawing of the notebook's org files
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.map', async (arg?: NotebookArg) => {
            const notebook = await getCurrentOrSelectNotebook(notebookManager, arg);
            if (!notebook) return;
            await createNotebookMap(notebook, notebookManager);
        })
    );

    // Refresh the Notebooks tree view
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.refresh', () => {
            notebookManager.reloadConfigs();
        })
    );

    // Open notebook link (nb:project::file::target)
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.openLink', async (arg: string | { path: string }) => {
            // Handle both string and object argument formats
            const linkPath = typeof arg === 'string' ? arg : arg.path;
            await openNotebookLink(linkPath, projectileManager);
        })
    );

    // Insert notebook link
    context.subscriptions.push(
        vscode.commands.registerCommand('scimax.notebook.insertLink', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;

            // Select project
            const projects = projectileManager.getProjects();
            if (projects.length === 0) {
                vscode.window.showWarningMessage('No projects found. Add a project first.');
                return;
            }

            const projectItems = projects.map(proj => ({
                label: proj.name,
                description: proj.type,
                detail: proj.path,
                project: proj
            }));

            const selectedProject = await vscode.window.showQuickPick(projectItems, {
                placeHolder: 'Select project for notebook link'
            });

            if (!selectedProject) return;

            // Select file in project
            const files = await listProjectFiles(selectedProject.project.path);
            if (files.length === 0) {
                vscode.window.showWarningMessage('No org/md files found in project');
                return;
            }

            const fileItems = files.map(f => ({
                label: path.basename(f),
                description: path.relative(selectedProject.project.path, path.dirname(f)),
                detail: f,
                relativePath: path.relative(selectedProject.project.path, f).replace(/\\/g, '/')
            }));

            const selectedFile = await vscode.window.showQuickPick(fileItems, {
                placeHolder: 'Select file to link'
            });

            if (!selectedFile) return;

            // Optional: add target
            const target = await vscode.window.showInputBox({
                prompt: 'Target (optional): line number, c<offset>, *Heading, or #custom-id',
                placeHolder: 'e.g., 10, c453, *Methods, #intro'
            });

            // Build and insert the link
            let link = `nb:${selectedProject.project.name}::${selectedFile.relativePath}`;
            if (target) {
                link += `::${target}`;
            }

            const linkText = `[[${link}]]`;
            await editor.edit(editBuilder => {
                editBuilder.insert(editor.selection.active, linkText);
            });
        })
    );
}

/**
 * List org and markdown files in a project directory
 */
async function listProjectFiles(projectPath: string): Promise<string[]> {
    const files: string[] = [];
    const extensions = ['.org', '.md'];

    const walk = (dir: string) => {
        try {
            const items = fs.readdirSync(dir, { withFileTypes: true });
            for (const item of items) {
                const fullPath = path.join(dir, item.name);

                // Skip hidden directories
                if (item.isDirectory() && item.name.startsWith('.')) continue;
                // Skip common non-content directories
                if (item.isDirectory() && ['node_modules', 'dist', 'build', '.git'].includes(item.name)) continue;

                if (item.isDirectory()) {
                    walk(fullPath);
                } else if (item.isFile()) {
                    const ext = path.extname(item.name).toLowerCase();
                    if (extensions.includes(ext)) {
                        files.push(fullPath);
                    }
                }
            }
        } catch (error) {
            console.error(`Error walking ${dir}`, error);
        }
    };

    walk(projectPath);
    return files;
}

/**
 * Argument passed by tree-view context menus: a tree item carrying a notebook,
 * or a Notebook directly.
 */
type NotebookArg = { notebook?: Notebook } | Notebook;

/** The manager whose notebooks a Projects-view row (which carries a project) names. */
let argManager: NotebookManager | undefined;

function notebookFromArg(arg: unknown): Notebook | undefined {
    if (!arg || typeof arg !== 'object') return undefined;
    const a = arg as { notebook?: Notebook; project?: { path?: unknown }; path?: unknown; id?: unknown };
    if (a.notebook && typeof a.notebook.path === 'string') return a.notebook;
    // A Projects-view row: its project, as a notebook
    if (typeof a.project?.path === 'string') {
        return argManager?.getNotebook(a.project.path) ?? argManager?.registerNotebook(a.project.path);
    }
    if (typeof a.path === 'string' && typeof a.id === 'string') return arg as Notebook;
    return undefined;
}

async function getCurrentOrSelectNotebook(
    notebookManager: NotebookManager,
    arg?: unknown
): Promise<Notebook | undefined> {
    // Explicit notebook from a tree-view context menu
    const fromArg = notebookFromArg(arg);
    if (fromArg) return fromArg;

    // Check if we're in a notebook
    const activeEditor = vscode.window.activeTextEditor;
    if (activeEditor) {
        const notebook = notebookManager.getNotebookForFile(activeEditor.document.uri.fsPath);
        if (notebook) return notebook;
    }

    // Check current notebook
    const current = notebookManager.getCurrentNotebook();
    if (current) return current;

    // Ask user to select
    const notebooks = notebookManager.getNotebooks();
    if (notebooks.length === 0) {
        vscode.window.showInformationMessage('No notebooks found');
        return undefined;
    }

    const items = notebooks.map(nb => ({
        label: `$(folder) ${nb.name}`,
        description: nb.description || '',
        detail: nb.path,
        notebook: nb
    }));

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select a notebook'
    });

    return selected?.notebook;
}

function getAgendaIcon(item: { type: string; overdue?: boolean }): string {
    if (item.overdue) return '$(warning)';
    switch (item.type) {
        case 'deadline': return '$(bell)';
        case 'scheduled': return '$(calendar)';
        case 'todo': return '$(circle-outline)';
        default: return '$(list-tree)';
    }
}

function formatAgendaDescription(item: {
    type: string;
    date?: string;
    days_until?: number;
    heading: { priority?: string | null };
}): string {
    const parts: string[] = [];

    if (item.type === 'deadline') parts.push('DEADLINE');
    else if (item.type === 'scheduled') parts.push('SCHEDULED');

    if (item.date) parts.push(item.date.split(' ')[0]);

    if (item.days_until !== undefined) {
        if (item.days_until === 0) parts.push('(TODAY)');
        else if (item.days_until === 1) parts.push('(tomorrow)');
        else if (item.days_until < 0) parts.push(`(${Math.abs(item.days_until)} days ago)`);
        else parts.push(`(in ${item.days_until} days)`);
    }

    if (item.heading.priority) parts.push(`[#${item.heading.priority}]`);

    return parts.join(' ');
}

/**
 * Parse notebook link path into components
 * Format: project-name::file-path::target
 */
function parseNotebookLinkPath(linkPath: string): {
    projectName: string;
    filePath: string;
    target?: string;
} | null {
    const firstSep = linkPath.indexOf('::');
    if (firstSep === -1) {
        return null;
    }

    const projectName = linkPath.slice(0, firstSep);
    const rest = linkPath.slice(firstSep + 2);

    if (!projectName || !rest) {
        return null;
    }

    const secondSep = rest.indexOf('::');
    if (secondSep === -1) {
        return { projectName, filePath: rest };
    }

    const filePath = rest.slice(0, secondSep);
    const target = rest.slice(secondSep + 2);

    if (!filePath) {
        return null;
    }

    return { projectName, filePath, target: target || undefined };
}

/**
 * Open a notebook link
 * Format: project-name::file-path::target
 *
 * Examples:
 *   my-project::README.org
 *   my-project::data/notes.org::10
 *   my-project::paper.org::*Methods
 */
async function openNotebookLink(
    linkPath: string,
    projectileManager: ProjectileManager
): Promise<void> {
    const parsed = parseNotebookLinkPath(linkPath);
    if (!parsed) {
        vscode.window.showErrorMessage(`Invalid notebook link format: ${linkPath}`);
        return;
    }

    const { projectName, filePath, target } = parsed;

    // Find matching projects
    const projects = projectileManager.getProjects();
    const matchingProjects = projects.filter(proj =>
        proj.name === projectName ||
        proj.name.toLowerCase() === projectName.toLowerCase() ||
        proj.path.endsWith(`/${projectName}`) ||
        proj.path.endsWith(`\\${projectName}`)
    );

    if (matchingProjects.length === 0) {
        vscode.window.showErrorMessage(`Project not found: ${projectName}`);
        return;
    }

    let project: Project;
    if (matchingProjects.length > 1) {
        // Show picker for ambiguous matches
        const items = matchingProjects.map(proj => ({
            label: proj.name,
            description: proj.path,
            project: proj
        }));

        const selected = await vscode.window.showQuickPick(items, {
            placeHolder: `Multiple projects match "${projectName}". Select one:`
        });

        if (!selected) return;
        project = selected.project;
    } else {
        project = matchingProjects[0];
    }

    // Build full path
    const fullPath = path.join(project.path, filePath);

    // Check if file exists
    if (!fs.existsSync(fullPath)) {
        vscode.window.showErrorMessage(`File not found: ${fullPath}`);
        return;
    }

    // Check if project is already the current workspace
    const currentWorkspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const isCurrentWorkspace = currentWorkspace === project.path;

    // Get setting for opening in new window
    const config = vscode.workspace.getConfiguration('scimax.notebook');
    const openInNewWindow = config.get<boolean>('openLinksInNewWindow', true);

    if (!isCurrentWorkspace && openInNewWindow) {
        // Project differs from current workspace - open in new window
        if (!extensionContext) {
            vscode.window.showErrorMessage('Extension context not available');
            return;
        }

        // Store pending navigation for the new window to pick up
        storePendingNavigation(extensionContext, {
            projectPath: project.path,
            filePath: filePath,
            target: target,
            timestamp: Date.now()
        });

        // Open the project folder in a new window
        const projectUri = vscode.Uri.file(project.path);
        await vscode.commands.executeCommand('vscode.openFolder', projectUri, { forceNewWindow: true });

        // Note: The new window will handle the navigation via checkPendingNavigation
        return;
    }

    // Same workspace or new window disabled - open directly
    const doc = await vscode.workspace.openTextDocument(fullPath);
    const editor = await vscode.window.showTextDocument(doc);

    // Navigate to target if specified
    if (target) {
        await navigateToTarget(editor, doc, target);
    }
}

/**
 * Navigate to a target within a document
 * Supports: line numbers, character offsets (c123), headings (*Heading), custom IDs (#id)
 */
async function navigateToTarget(
    editor: vscode.TextEditor,
    doc: vscode.TextDocument,
    target: string
): Promise<void> {
    let position: vscode.Position | undefined;

    if (/^c\d+$/.test(target)) {
        // Character offset: c1234
        const charOffset = parseInt(target.slice(1), 10);
        position = doc.positionAt(charOffset);
    } else if (/^\d+$/.test(target)) {
        // Line number: 123
        const lineNum = parseInt(target, 10) - 1; // 1-indexed to 0-indexed
        if (lineNum >= 0 && lineNum < doc.lineCount) {
            position = new vscode.Position(lineNum, 0);
        }
    } else if (target.startsWith('*')) {
        // Heading search: *Heading Title
        const headingTitle = target.slice(1).toLowerCase();
        for (let i = 0; i < doc.lineCount; i++) {
            const line = doc.lineAt(i).text;
            const match = line.match(/^(\*+|#{1,6})\s+(.+?)(?:\s+:[\w:]+:\s*)?$/);
            if (match) {
                let title = match[2].trim();
                // Strip TODO keyword and priority
                title = title.replace(/^[A-Z]+\s+/, '').replace(/^\[#[A-Z]\]\s*/, '').trim().toLowerCase();
                if (title === headingTitle || title.includes(headingTitle)) {
                    position = new vscode.Position(i, 0);
                    break;
                }
            }
        }
    } else if (target.startsWith('#')) {
        // Custom ID: #custom-id
        const customId = target.slice(1);
        for (let i = 0; i < doc.lineCount; i++) {
            const line = doc.lineAt(i).text;
            if (line.match(new RegExp(`^\\s*:CUSTOM_ID:\\s*${customId}\\s*$`, 'i'))) {
                // Find the heading above this property
                for (let j = i - 1; j >= 0; j--) {
                    if (/^(\*+|#{1,6})\s/.test(doc.lineAt(j).text)) {
                        position = new vscode.Position(j, 0);
                        break;
                    }
                }
                if (!position) {
                    position = new vscode.Position(i, 0);
                }
                break;
            }
        }
    }

    if (position) {
        editor.selection = new vscode.Selection(position, position);
        // Wait for VS Code to restore fold state before unfolding
        // This is needed because VS Code restores folds asynchronously after opening a file
        await new Promise(resolve => setTimeout(resolve, 300));

        // Find all parent headings and unfold them
        const text = doc.getText();
        const lines = text.split('\n');
        const headingLinesToUnfold: number[] = [];
        let currentLevel = Infinity;

        // Scan backwards from target line to find parent headings
        for (let i = position.line; i >= 0; i--) {
            const lineText = lines[i];
            const headingMatch = lineText.match(/^(\*+|#{1,6})\s/);
            if (headingMatch) {
                const level = headingMatch[1].startsWith('#') ? headingMatch[1].length : headingMatch[1].length;
                if (level < currentLevel) {
                    headingLinesToUnfold.push(i);
                    currentLevel = level;
                    if (level === 1) break;
                }
            }
        }

        // Unfold all parent headings (from top to bottom)
        headingLinesToUnfold.reverse();
        for (const headingLine of headingLinesToUnfold) {
            await vscode.commands.executeCommand('editor.unfold', {
                selectionLines: [headingLine],
                levels: 1
            });
        }

        // Unfold at target to show children
        await vscode.commands.executeCommand('editor.unfold', {
            selectionLines: [position.line],
            levels: 100
        });

        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    } else {
        vscode.window.showWarningMessage(`Target not found: ${target}`);
    }
}

/**
 * Pick one of a notebook's `customCommands` (from .scimax/config.json) and run
 * it as a VS Code task in the notebook root, so output lands in a terminal and
 * the task can be re-run from "Tasks: Rerun Last Task".
 *
 * The command string runs in a shell by design (it is user-authored shell, like
 * a Makefile target). Because config.json may arrive with a cloned repository,
 * the command is shown in full before it runs and is refused in untrusted
 * workspaces.
 */
async function runNotebookCustomCommand(notebook: Notebook): Promise<void> {
    const commands = notebook.config?.customCommands ?? {};
    const entries = Object.entries(commands).filter(
        ([name, cmd]) => name && typeof cmd === 'string' && cmd.trim() !== ''
    );

    if (entries.length === 0) {
        const choice = await vscode.window.showInformationMessage(
            `${notebook.name} has no customCommands in .scimax/config.json`,
            'Open Notebook Settings'
        );
        if (choice) {
            await vscode.commands.executeCommand('scimax.notebook.settings', notebook);
        }
        return;
    }

    if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage(
            'Notebook custom commands are disabled in untrusted workspaces.'
        );
        return;
    }

    const selected = await vscode.window.showQuickPick(
        entries.map(([name, cmd]) => ({
            label: `$(terminal) ${name}`,
            detail: cmd,
            name,
            cmd
        })),
        { placeHolder: `Run a command in ${notebook.name}`, matchOnDetail: true }
    );
    if (!selected) return;

    // Tasks need an open workspace; with a bare window, use a terminal instead.
    if (!vscode.workspace.workspaceFolders?.length) {
        const terminal = vscode.window.createTerminal({
            name: `${notebook.name}: ${selected.name}`,
            cwd: notebook.path
        });
        terminal.show();
        terminal.sendText(selected.cmd);
        return;
    }

    const task = new vscode.Task(
        { type: 'shell', notebook: notebook.path, command: selected.name },
        vscode.TaskScope.Workspace,
        selected.name,
        `notebook: ${notebook.name}`,
        new vscode.ShellExecution(selected.cmd, { cwd: notebook.path })
    );
    task.presentationOptions = {
        reveal: vscode.TaskRevealKind.Always,
        panel: vscode.TaskPanelKind.Dedicated,
        clear: true
    };

    try {
        await vscode.tasks.executeTask(task);
    } catch (error) {
        vscode.window.showErrorMessage(`Failed to run "${selected.name}": ${error}`);
    }
}

/**
 * Draw the notebook's org files and their top-level headings, linked, as
 * diagrams/notebook-map.excalidraw.svg in the notebook, and open it.
 */
async function createNotebookMap(notebook: Notebook, notebookManager: NotebookManager): Promise<void> {
    const out = path.join(notebook.path, 'diagrams', 'notebook-map.excalidraw.svg');
    if (fs.existsSync(out)) {
        const choice = await vscode.window.showWarningMessage(
            `${path.relative(notebook.path, out)} exists. Replace it with a new map? Edits made to the drawing would be lost.`,
            { modal: true },
            'Replace',
            'Open Existing'
        );
        if (choice === 'Open Existing') {
            await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(out));
            return;
        }
        if (choice !== 'Replace') return;
    }

    const orgFiles = (await notebookManager.listNotebookFiles(notebook, undefined, name => name.toLowerCase().endsWith('.org')));
    if (orgFiles.length === 0) {
        vscode.window.showInformationMessage(`${notebook.name} has no org files to map.`);
        return;
    }
    // Unsaved editors count, as everywhere else in scimax
    const open = new Map(vscode.workspace.textDocuments.map(d => [d.uri.fsPath, d.getText()]));
    const files = orgFiles.map(f => ({ path: f, content: open.get(f) ?? fs.readFileSync(f, 'utf8') }));

    const spec = notebookMapSpec(files, {
        title: notebook.name,
        drawingDir: path.dirname(out),
        masterFile: notebook.masterFile,
    });
    const svg = renderSceneSvg(normalizeScene(spec), { embedScene: true });
    if (!svg) {
        vscode.window.showErrorMessage('Could not draw the notebook map.');
        return;
    }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, stampLinkFrom(svg, out), 'utf8');
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(out));
    vscode.window.setStatusBarMessage(`Scimax: mapped ${Math.min(files.length, 12)} of ${files.length} org files of ${notebook.name}`, 5000);
}
