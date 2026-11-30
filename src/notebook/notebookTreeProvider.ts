import * as vscode from 'vscode';
import * as path from 'path';
import { NotebookManager, Notebook } from './notebookManager';

/*
 * The notebook part of the Projects view: under each project, its recent
 * files, drawings, collaborators (from .scimax/config.json) and info.
 */

export class NotebookSectionItem extends vscode.TreeItem {
    constructor(
        public readonly label: string,
        public readonly notebook: Notebook,
        public readonly sectionType: 'files' | 'drawings' | 'collaborators' | 'info'
    ) {
        super(label, vscode.TreeItemCollapsibleState.Collapsed);
        this.contextValue = `notebook-section-${sectionType}`;

        switch (sectionType) {
            case 'files':
                this.iconPath = new vscode.ThemeIcon('files');
                break;
            case 'drawings':
                this.iconPath = new vscode.ThemeIcon('symbol-misc');
                break;
            case 'collaborators':
                this.iconPath = new vscode.ThemeIcon('organization');
                break;
            case 'info':
                this.iconPath = new vscode.ThemeIcon('info');
                break;
        }
    }
}

export class NotebookFileItem extends vscode.TreeItem {
    constructor(
        public readonly filePath: string,
        public readonly notebook: Notebook
    ) {
        super(path.basename(filePath), vscode.TreeItemCollapsibleState.None);
        this.description = path.relative(notebook.path, path.dirname(filePath));
        this.tooltip = filePath;
        this.resourceUri = vscode.Uri.file(filePath);
        this.contextValue = 'notebook-file';

        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.org') {
            this.iconPath = new vscode.ThemeIcon('file-text');
        } else if (ext === '.md') {
            this.iconPath = new vscode.ThemeIcon('markdown');
        } else {
            this.iconPath = new vscode.ThemeIcon('file');
        }

        this.command = {
            command: 'vscode.open',
            title: 'Open File',
            arguments: [vscode.Uri.file(filePath)]
        };
    }
}

export class CollaboratorItem extends vscode.TreeItem {
    constructor(
        public readonly name: string,
        public readonly email: string,
        public readonly role?: string
    ) {
        super(name, vscode.TreeItemCollapsibleState.None);
        this.description = role || email;
        this.tooltip = `${name} <${email}>${role ? ` - ${role}` : ''}`;
        this.iconPath = new vscode.ThemeIcon('person');
        this.contextValue = 'notebook-collaborator';
    }
}

export class InfoItem extends vscode.TreeItem {
    constructor(
        public readonly label: string,
        public readonly value: string
    ) {
        super(label, vscode.TreeItemCollapsibleState.None);
        this.description = value;
        this.contextValue = 'notebook-info';
    }
}

/** The sections under a project: files and drawings always, collaborators when it has some, info. */
export function notebookSections(notebook: Notebook): NotebookSectionItem[] {
    const sections = [
        new NotebookSectionItem('Recent Files', notebook, 'files'),
        new NotebookSectionItem('Drawings', notebook, 'drawings'),
    ];
    if (notebook.config) sections.push(new NotebookSectionItem('Collaborators', notebook, 'collaborators'));
    sections.push(new NotebookSectionItem('Info', notebook, 'info'));
    return sections;
}

/** The items in one section. */
export async function notebookSectionChildren(
    manager: NotebookManager,
    section: NotebookSectionItem,
): Promise<vscode.TreeItem[]> {
    const notebook = section.notebook;
    switch (section.sectionType) {
        case 'files':
            return (await manager.getRecentFiles(notebook, 20)).map(f => new NotebookFileItem(f, notebook));
        case 'drawings':
            return (await manager.listDrawings(notebook)).map(f => {
                const item = new NotebookFileItem(f, notebook);
                item.iconPath = new vscode.ThemeIcon('symbol-misc');
                item.contextValue = 'notebook-drawing';
                // vscode.open uses the drawing's editor (Scimax Excalidraw)
                item.command = { command: 'vscode.open', title: 'Open Drawing', arguments: [vscode.Uri.file(f)] };
                return item;
            });
        case 'collaborators':
            return (notebook.config?.collaborators || []).map(c => new CollaboratorItem(c.name, c.email, c.role));
        case 'info':
            return infoItems(notebook);
    }
}

function infoItems(notebook: Notebook): InfoItem[] {
    const items: InfoItem[] = [new InfoItem('Path', notebook.path)];
    if (notebook.description) items.push(new InfoItem('Description', notebook.description));
    if (notebook.masterFile) items.push(new InfoItem('Master File', path.basename(notebook.masterFile)));
    items.push(new InfoItem('Git', notebook.hasGit ? 'Yes' : 'No'));
    if (notebook.lastAccessed) items.push(new InfoItem('Last Opened', new Date(notebook.lastAccessed).toLocaleDateString()));
    if (notebook.config?.keywords?.length) items.push(new InfoItem('Keywords', notebook.config.keywords.join(', ')));
    if (notebook.config?.journalDirectory) items.push(new InfoItem('Journal', notebook.config.journalDirectory));
    return items;
}
