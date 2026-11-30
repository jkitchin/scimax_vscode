import * as vscode from 'vscode';
import * as path from 'path';
import { ProjectileManager, Project } from './projectileManager';
import type { NotebookManager } from '../notebook/notebookManager';
import { NotebookSectionItem, notebookSections, notebookSectionChildren } from '../notebook/notebookTreeProvider';

/**
 * Tree item representing a project
 */
export class ProjectItem extends vscode.TreeItem {
    constructor(
        public readonly project: Project,
        public readonly isCurrentProject: boolean,
        expandable = false,
        description?: string,
    ) {
        super(project.name, expandable ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);

        this.tooltip = description ? `${description}\n${project.path}` : project.path;
        // Stable across refreshes, so an expanded project stays expanded.
        this.id = project.path;
        this.description = this.getDescription();
        this.iconPath = this.getIcon();
        this.contextValue = 'project';

        // Click to switch project
        this.command = {
            command: 'scimax.projectile.openProject',
            title: 'Open Project',
            arguments: [project]
        };
    }

    private getDescription(): string {
        if (this.isCurrentProject) {
            return '● current';
        }
        if (this.project.lastOpened) {
            return this.formatRelativeTime(this.project.lastOpened);
        }
        return '';
    }

    private getIcon(): vscode.ThemeIcon {
        if (this.isCurrentProject) {
            return new vscode.ThemeIcon('folder-opened', new vscode.ThemeColor('charts.green'));
        }
        switch (this.project.type) {
            case 'git':
                return new vscode.ThemeIcon('git-branch');
            case 'projectile':
                return new vscode.ThemeIcon('file');
            default:
                return new vscode.ThemeIcon('folder');
        }
    }

    private formatRelativeTime(timestamp: number): string {
        const diff = Date.now() - timestamp;
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'just now';
        if (minutes < 60) return `${minutes}m ago`;
        if (hours < 24) return `${hours}h ago`;
        if (days < 30) return `${days}d ago`;
        return new Date(timestamp).toLocaleDateString();
    }
}

export type ProjectSortBy = 'recent' | 'name' | 'name-desc';

/**
 * Tree data provider for projects sidebar
 */
export class ProjectTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
    private _onDidChangeTreeData = new vscode.EventEmitter<vscode.TreeItem | undefined | null | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    private filterText: string = '';
    private sortBy: ProjectSortBy = 'recent';
    private treeView: vscode.TreeView<vscode.TreeItem> | null = null;

    /**
     * With `notebooks`, each project expands into its notebook sections
     * (recent files, drawings, collaborators, info).
     */
    constructor(private manager: ProjectileManager, private notebooks?: NotebookManager) {
        // Refresh when projects change, and when a notebook config changes
        manager.onProjectsChanged(() => this.refresh());
        notebooks?.onDidChangeNotebooks(() => this.refresh());
    }

    /**
     * Set the tree view reference for updating description
     */
    setTreeView(treeView: vscode.TreeView<vscode.TreeItem>): void {
        this.treeView = treeView;
        this.updateDescription();
    }

    private updateDescription(): void {
        if (this.treeView) {
            const count = this.manager.getProjects().length;
            this.treeView.description = `${count} projects`;
        }
    }

    refresh(showMessage: boolean = false): void {
        this.updateDescription();
        this._onDidChangeTreeData.fire();
        if (showMessage) {
            const count = this.manager.getProjects().length;
            vscode.window.showInformationMessage(`Projects: ${count} projects`);
        }
    }

    /**
     * Set the filter text for project search
     */
    setFilter(text: string): void {
        this.filterText = text.toLowerCase();
        this.refresh();
    }

    /**
     * Get the current filter text
     */
    getFilter(): string {
        return this.filterText;
    }

    /**
     * Set the sort order for projects
     */
    setSortBy(sort: ProjectSortBy): void {
        this.sortBy = sort;
        this.refresh();
    }

    /**
     * Get the current sort order
     */
    getSortBy(): ProjectSortBy {
        return this.sortBy;
    }

    getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
        return element;
    }

    async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
        if (element instanceof ProjectItem) {
            const notebook = this.notebooks?.getNotebook(element.project.path);
            return notebook ? notebookSections(notebook) : [];
        }
        if (element instanceof NotebookSectionItem) {
            return this.notebooks ? notebookSectionChildren(this.notebooks, element) : [];
        }
        if (element) return [];

        let projects = this.manager.getProjects();
        const currentFolders = vscode.workspace.workspaceFolders || [];
        const currentPaths = new Set(currentFolders.map(f => f.uri.fsPath));

        // Apply filter
        if (this.filterText) {
            projects = projects.filter(project =>
                project.name.toLowerCase().includes(this.filterText) ||
                project.path.toLowerCase().includes(this.filterText)
            );
        }

        // Apply sort
        projects = [...projects].sort((a, b) => {
            switch (this.sortBy) {
                case 'name':
                    return a.name.localeCompare(b.name);
                case 'name-desc':
                    return b.name.localeCompare(a.name);
                case 'recent':
                default:
                    // Sort by lastOpened descending (most recent first)
                    return (b.lastOpened || 0) - (a.lastOpened || 0);
            }
        });

        return projects.map(project => new ProjectItem(
            project,
            currentPaths.has(project.path),
            !!this.notebooks,
            this.notebooks?.getNotebook(project.path)?.description,
        ));
    }
}
