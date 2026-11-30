import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import type { ProjectileManager, Project } from '../projectile/projectileManager';

/**
 * Project/Notebook configuration stored in .scimax/config.json
 */
export interface NotebookConfig {
    name: string;
    description?: string;
    keywords?: string[];
    collaborators?: Collaborator[];
    masterFile?: string;
    journalDirectory?: string;
    bibliographyFiles?: string[];
    customCommands?: Record<string, string>;
}

export interface Collaborator {
    name: string;
    email: string;
    role?: string;
}

/**
 * Project/Notebook metadata
 */
export interface Notebook {
    id: string;
    name: string;
    path: string;
    description?: string;
    masterFile?: string;
    hasGit: boolean;
    hasProjectile: boolean;
    created: number;
    lastAccessed: number;
    config?: NotebookConfig;
}

/**
 * Markers used to identify project roots
 */
const PROJECT_MARKERS = [
    '.projectile',
    '.git',
    '.scimax',
    'package.json',
    'pyproject.toml',
    'Cargo.toml',
    'go.mod',
    'pom.xml',
    'build.gradle',
    '.project'
];

/**
 * Find the nearest directory at or above startPath that holds a project marker.
 */
export function findProjectRoot(startPath: string): string | undefined {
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
}

/**
 * Notebook Manager - Project-based organization inspired by scimax-notebook
 *
 * A notebook is a known project (the projectile list, the one registry of
 * projects) seen with its optional .scimax/config.json: master file,
 * collaborators, keywords, journal and so on. This keeps no list of its own;
 * it rebuilds its notebooks from the projects whenever they change.
 */
export class NotebookManager {
    private notebooks: Map<string, Notebook> = new Map();
    private currentNotebook: Notebook | undefined;
    /** The old notebooks.json registry, read once to carry its projects over. */
    private legacyDataPath: string;
    private migrated = false;
    private context: vscode.ExtensionContext;
    private projectile: ProjectileManager;
    private _onNotebookChanged = new vscode.EventEmitter<Notebook | undefined>();
    public readonly onNotebookChanged = this._onNotebookChanged.event;

    /** Fires when the set of notebooks or any notebook's metadata changes. */
    private _onDidChangeNotebooks = new vscode.EventEmitter<void>();
    public readonly onDidChangeNotebooks = this._onDidChangeNotebooks.event;

    private disposables: vscode.Disposable[] = [];

    constructor(context: vscode.ExtensionContext, projectile: ProjectileManager) {
        this.context = context;
        this.projectile = projectile;
        this.legacyDataPath = path.join(context.globalStorageUri.fsPath, 'notebooks.json');
    }

    /**
     * Initialize the notebook manager
     */
    public async initialize(): Promise<void> {
        // Called from activate(), so nothing here may escape: a throw would abort
        // activation and leave the rest of the extension's commands unregistered.
        this.rebuild();
        this.disposables.push(this.projectile.onProjectsChanged(() => {
            this.rebuild();
            // The projects load after the database, so the old registry is
            // carried over on the first change rather than at construction.
            if (!this.migrated) {
                this.migrated = true;
                this.migrateLegacyRegistry().catch(error =>
                    console.error('NotebookManager: Failed to migrate notebooks.json', error));
            }
        }));

        // Pick up hand edits to .scimax/config.json (e.g. via Notebook Settings)
        this.disposables.push(
            vscode.workspace.onDidSaveTextDocument(doc => {
                const file = doc.uri.fsPath;
                if (path.basename(file) === 'config.json' &&
                    path.basename(path.dirname(file)) === '.scimax') {
                    this.reloadConfigs(path.dirname(path.dirname(file)));
                }
            })
        );
    }

    /**
     * Re-read .scimax/config.json, master file and git status from disk.
     * With no argument, refreshes every tracked notebook.
     */
    public reloadConfigs(projectPath?: string): void {
        const targets = projectPath
            ? [this.notebooks.get(projectPath)].filter((n): n is Notebook => !!n)
            : Array.from(this.notebooks.values());

        for (const notebook of targets) {
            const config = this.loadConfig(notebook.path);
            notebook.config = config;
            notebook.name = config?.name || path.basename(notebook.path);
            notebook.description = config?.description;
            notebook.masterFile = this.findMasterFile(notebook.path, config);
            notebook.hasGit = fs.existsSync(path.join(notebook.path, '.git'));
            notebook.hasProjectile = fs.existsSync(path.join(notebook.path, '.projectile'));
        }

        this._onDidChangeNotebooks.fire();
    }

    /** The notebook for one known project, its config read from disk. */
    private toNotebook(project: Project): Notebook {
        const config = this.loadConfig(project.path);
        return {
            id: this.generateId(project.path),
            name: config?.name || project.name || path.basename(project.path),
            path: project.path,
            description: config?.description,
            masterFile: this.findMasterFile(project.path, config),
            hasGit: fs.existsSync(path.join(project.path, '.git')),
            hasProjectile: fs.existsSync(path.join(project.path, '.projectile')),
            created: 0,
            lastAccessed: project.lastOpened ?? 0,
            config
        };
    }

    /** Rebuild the notebooks from the known projects. */
    private rebuild(): void {
        // Keep each notebook's object (callers hold them), refreshed in place.
        const previous = this.notebooks;
        this.notebooks = new Map();
        for (const project of this.projectile.getProjects()) {
            const fresh = this.toNotebook(project);
            const existing = previous.get(project.path);
            this.notebooks.set(project.path, existing ? Object.assign(existing, fresh) : fresh);
        }
        if (this.currentNotebook && !this.notebooks.has(this.currentNotebook.path)) {
            this.currentNotebook = undefined;
            this._onNotebookChanged.fire(undefined);
        }
        this._onDidChangeNotebooks.fire();
    }

    /**
     * Add the projects of the old notebooks.json registry to the project list
     * once. The file stays (the CLI's `db sync` reads it for scan roots); a
     * marker file records that it was carried over, so a project removed
     * later is not added back.
     */
    private async migrateLegacyRegistry(): Promise<void> {
        const marker = `${this.legacyDataPath}.migrated`;
        if (!fs.existsSync(this.legacyDataPath) || fs.existsSync(marker)) return;
        const data = JSON.parse(fs.readFileSync(this.legacyDataPath, 'utf8'));
        for (const nb of data.notebooks || []) {
            if (typeof nb?.path === 'string' && fs.existsSync(nb.path) && !this.notebooks.has(nb.path)) {
                await this.projectile.addProject(nb.path);
            }
        }
        fs.writeFileSync(marker, `notebooks.json carried over to the project list ${new Date().toISOString()}\n`);
    }

    /**
     * Register a notebook/project: add it to the project list.
     */
    public registerNotebook(projectPath: string): Notebook {
        projectPath = path.resolve(projectPath);
        const existing = this.notebooks.get(projectPath);
        if (existing) return existing;
        const notebook = this.toNotebook({ name: path.basename(projectPath), path: projectPath, type: 'manual' });
        this.notebooks.set(projectPath, notebook);
        this.projectile.addProject(projectPath).catch(error =>
            console.error(`NotebookManager: Failed to add project ${projectPath}`, error));
        this._onDidChangeNotebooks.fire();
        return notebook;
    }

    /** The notebook at a project path, if that project is known. */
    public getNotebook(projectPath: string): Notebook | undefined {
        return this.notebooks.get(path.resolve(projectPath));
    }

    /**
     * Load notebook configuration from .scimax/config.json
     */
    private loadConfig(projectPath: string): NotebookConfig | undefined {
        const configPath = path.join(projectPath, '.scimax', 'config.json');
        try {
            if (fs.existsSync(configPath)) {
                return JSON.parse(fs.readFileSync(configPath, 'utf8'));
            }
        } catch (error) {
            console.error(`Failed to load config for ${projectPath}`, error);
        }
        return undefined;
    }

    /**
     * Save notebook configuration
     */
    public async saveConfig(projectPath: string, config: NotebookConfig): Promise<void> {
        const scimaxDir = path.join(projectPath, '.scimax');
        if (!fs.existsSync(scimaxDir)) {
            fs.mkdirSync(scimaxDir, { recursive: true });
        }

        const configPath = path.join(scimaxDir, 'config.json');
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');

        const notebook = this.notebooks.get(projectPath);
        if (notebook) {
            notebook.config = config;
            notebook.name = config.name || notebook.name;
            notebook.description = config.description;
            notebook.masterFile = this.findMasterFile(projectPath, config);
        }
        this._onDidChangeNotebooks.fire();
    }

    /**
     * Find the master/entry file for a project
     */
    private findMasterFile(projectPath: string, config?: NotebookConfig): string | undefined {
        if (config?.masterFile) {
            const masterPath = path.join(projectPath, config.masterFile);
            if (fs.existsSync(masterPath)) {
                return masterPath;
            }
        }

        const candidates = [
            'README.org',
            'README.md',
            'index.org',
            'index.md',
            'main.org',
            'main.md'
        ];

        for (const candidate of candidates) {
            const candidatePath = path.join(projectPath, candidate);
            if (fs.existsSync(candidatePath)) {
                return candidatePath;
            }
        }

        return undefined;
    }

    /**
     * Generate unique ID for a notebook
     */
    private generateId(projectPath: string): string {
        const hash = Buffer.from(projectPath).toString('base64')
            .replace(/[^a-zA-Z0-9]/g, '')
            .slice(0, 12);
        return `nb-${hash}`;
    }

    /**
     * Create a new notebook/project
     */
    public async createNotebook(options: {
        name: string;
        directory: string;
        description?: string;
        initGit?: boolean;
        template?: 'empty' | 'research' | 'software' | 'notes';
    }): Promise<Notebook> {
        const projectPath = path.join(options.directory, options.name);

        // Create directory structure
        fs.mkdirSync(projectPath, { recursive: true });
        fs.mkdirSync(path.join(projectPath, '.scimax'), { recursive: true });

        // Create .projectile marker
        fs.writeFileSync(path.join(projectPath, '.projectile'), '');

        // Create config
        const config: NotebookConfig = {
            name: options.name,
            description: options.description,
            keywords: [],
            collaborators: []
        };

        // Apply template
        await this.applyTemplate(projectPath, options.template || 'empty', config);

        // Save config
        await this.saveConfig(projectPath, config);

        // Initialize git if requested
        if (options.initGit) {
            try {
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                const { exec } = require('child_process');
                await new Promise<void>((resolve, reject) => {
                    exec('git init', { cwd: projectPath }, (error: any) => {
                        if (error) reject(error);
                        else resolve();
                    });
                });
            } catch (error) {
                console.error('Failed to initialize git', error);
            }
        }

        // Register and return
        await this.projectile.addProject(projectPath);
        return this.registerNotebook(projectPath);
    }

    /**
     * Apply a project template
     */
    private async applyTemplate(
        projectPath: string,
        template: string,
        config: NotebookConfig
    ): Promise<void> {
        const now = new Date();
        const dateStr = now.toISOString().split('T')[0];

        switch (template) {
            case 'research':
                config.masterFile = 'README.org';
                fs.writeFileSync(
                    path.join(projectPath, 'README.org'),
                    `#+TITLE: ${config.name}
#+AUTHOR:
#+DATE: ${dateStr}
#+DESCRIPTION: ${config.description || ''}

* Overview

* Literature Review

* Methods

* Results

* Discussion

* References
`
                );
                fs.mkdirSync(path.join(projectPath, 'data'), { recursive: true });
                fs.mkdirSync(path.join(projectPath, 'figures'), { recursive: true });
                fs.mkdirSync(path.join(projectPath, 'scripts'), { recursive: true });
                fs.writeFileSync(path.join(projectPath, 'references.bib'), '');
                break;

            case 'software':
                config.masterFile = 'README.md';
                fs.writeFileSync(
                    path.join(projectPath, 'README.md'),
                    `# ${config.name}

${config.description || ''}

## Installation

## Usage

## Development

## License
`
                );
                fs.mkdirSync(path.join(projectPath, 'src'), { recursive: true });
                fs.mkdirSync(path.join(projectPath, 'tests'), { recursive: true });
                fs.mkdirSync(path.join(projectPath, 'docs'), { recursive: true });
                break;

            case 'notes':
                config.masterFile = 'index.org';
                config.journalDirectory = 'journal';
                fs.writeFileSync(
                    path.join(projectPath, 'index.org'),
                    `#+TITLE: ${config.name} Notes
#+DATE: ${dateStr}

* Topics

* Journal
See [[file:journal/][journal entries]].

* References
`
                );
                fs.mkdirSync(path.join(projectPath, 'journal'), { recursive: true });
                break;

            case 'empty':
            default:
                config.masterFile = 'README.org';
                fs.writeFileSync(
                    path.join(projectPath, 'README.org'),
                    `#+TITLE: ${config.name}
#+DATE: ${dateStr}

* ${config.name}

${config.description || ''}
`
                );
                break;
        }
    }

    /**
     * Open/switch to a notebook
     */
    public async openNotebook(notebook: Notebook): Promise<void> {
        notebook.lastAccessed = Date.now();
        this.currentNotebook = notebook;
        this._onNotebookChanged.fire(notebook);
        await this.projectile.touchProject(notebook.path);

        // Open master file if available
        if (notebook.masterFile && fs.existsSync(notebook.masterFile)) {
            const doc = await vscode.workspace.openTextDocument(notebook.masterFile);
            await vscode.window.showTextDocument(doc);
        }
    }

    /**
     * Get current notebook
     */
    public getCurrentNotebook(): Notebook | undefined {
        return this.currentNotebook;
    }

    /**
     * Get all notebooks
     */
    public getNotebooks(): Notebook[] {
        return Array.from(this.notebooks.values())
            .sort((a, b) => b.lastAccessed - a.lastAccessed);
    }

    /**
     * Get recent notebooks
     */
    public getRecentNotebooks(limit: number = 10): Notebook[] {
        return this.getNotebooks().slice(0, limit);
    }

    /**
     * Search notebooks by name or description
     */
    public searchNotebooks(query: string): Notebook[] {
        const queryLower = query.toLowerCase();
        return this.getNotebooks().filter(nb =>
            nb.name.toLowerCase().includes(queryLower) ||
            nb.description?.toLowerCase().includes(queryLower) ||
            nb.config?.keywords?.some(k => k.toLowerCase().includes(queryLower))
        );
    }

    /**
     * Get notebook for a file path
     */
    public getNotebookForFile(filePath: string): Notebook | undefined {
        // The deepest known project holding the file (a nested project wins).
        let best: Notebook | undefined;
        for (const notebook of this.notebooks.values()) {
            const inside = filePath === notebook.path || filePath.startsWith(notebook.path + path.sep);
            if (inside && (!best || notebook.path.length > best.path.length)) best = notebook;
        }
        if (best) return best;

        // Try to find project root
        const projectRoot = findProjectRoot(path.dirname(filePath));
        if (projectRoot) {
            return this.registerNotebook(projectRoot);
        }

        return undefined;
    }

    /**
     * List files in a notebook
     */
    public async listNotebookFiles(
        notebook: Notebook,
        pattern?: string,
        accept: (name: string) => boolean = name => ['.org', '.md'].includes(path.extname(name).toLowerCase())
    ): Promise<string[]> {
        const files: string[] = [];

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
                    } else if (item.isFile() && accept(item.name)) {
                        if (!pattern || item.name.includes(pattern)) {
                            files.push(fullPath);
                        }
                    }
                }
            } catch (error) {
                console.error(`Error walking ${dir}`, error);
            }
        };

        walk(notebook.path);
        return files;
    }

    /** Excalidraw drawings in a notebook, by path. */
    public async listDrawings(notebook: Notebook): Promise<string[]> {
        const files = await this.listNotebookFiles(notebook, undefined,
            name => /\.excalidraw(\.json|\.svg|\.png)?$/i.test(name));
        return files.sort();
    }

    /**
     * Get recent files in a notebook
     */
    public async getRecentFiles(notebook: Notebook, limit: number = 20): Promise<string[]> {
        const files = await this.listNotebookFiles(notebook);

        // Sort by modification time
        const filesWithStats = files.map(f => ({
            path: f,
            mtime: fs.statSync(f).mtimeMs
        }));

        filesWithStats.sort((a, b) => b.mtime - a.mtime);

        return filesWithStats.slice(0, limit).map(f => f.path);
    }

    /**
     * Add collaborator to notebook
     */
    public async addCollaborator(notebook: Notebook, collaborator: Collaborator): Promise<void> {
        if (!notebook.config) {
            notebook.config = { name: notebook.name };
        }
        if (!notebook.config.collaborators) {
            notebook.config.collaborators = [];
        }

        notebook.config.collaborators.push(collaborator);
        await this.saveConfig(notebook.path, notebook.config);
    }

    /**
     * Archive a notebook (create zip of committed files)
     */
    public async archiveNotebook(notebook: Notebook): Promise<string | undefined> {
        if (!notebook.hasGit) {
            vscode.window.showWarningMessage('Notebook must be a git repository to archive');
            return undefined;
        }

        // Keep the name a plain file name even if config.json's name has slashes
        const safeName = notebook.name.replace(/[\\/:*?"<>|]/g, '-');
        const archiveName = `${safeName}-${new Date().toISOString().split('T')[0]}.zip`;
        const archivePath = path.join(path.dirname(notebook.path), archiveName);

        try {
            // execFile (no shell): the archive name comes from config.json,
            // so it must never be interpolated into a shell command line.
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const { execFile } = require('child_process');
            await new Promise<void>((resolve, reject) => {
                execFile(
                    'git',
                    ['archive', '--format=zip', `--output=${archivePath}`, 'HEAD'],
                    { cwd: notebook.path },
                    (error: any) => {
                        if (error) reject(error);
                        else resolve();
                    }
                );
            });

            vscode.window.showInformationMessage(`Archive created: ${archivePath}`);
            return archivePath;
        } catch (error) {
            vscode.window.showErrorMessage(`Failed to create archive: ${error}`);
            return undefined;
        }
    }

    /**
     * Remove a notebook from tracking (doesn't delete files)
     */
    public async removeNotebook(notebook: Notebook): Promise<void> {
        // The project list's change event rebuilds the notebooks.
        await this.projectile.removeProject(notebook.path);
    }

    /**
     * Dispose
     */
    public dispose(): void {
        this._onNotebookChanged.dispose();
        this._onDidChangeNotebooks.dispose();
        this.disposables.forEach(d => d.dispose());
    }
}
