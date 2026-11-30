/**
 * ScimaxDbCore - Pure SQLite database logic with zero VS Code dependencies.
 *
 * This module contains all database read/write logic that can be used by both
 * the VS Code extension (via ScimaxDb wrapper) and the CLI directly.
 *
 * Constraints:
 * - ZERO imports from 'vscode'
 * - ZERO transitive imports that import 'vscode'
 * - Uses console.* for logging (not the vscode-coupled Logger)
 */

import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import type { Client } from '@libsql/client';
import { loadLibsqlClient } from './libsqlLoader';
import { parseLocalYmd } from '../utils/dateParser';
import {
    parseMarkdownCodeBlocks,
    extractHashtags,
} from '../parser/orgParser';
import {
    UnifiedParserAdapter,
    LegacyDocument,
    LegacyHeading,
} from '../parser/orgParserAdapter';
import { extractAnchors, normalizeAnchorText } from '../parser/orgAnchors';
import { isExcludedPath } from '../shared/ignorePatterns';
import { normalizeExtensions } from '../shared/indexableFiles';
import { parseWarning, warningStart } from '../parser/deadlineWarning';
import { parseMarkdownHeadings } from '../parser/markdownTasks';
import { indexDrawing, isDrawingPath } from '../excalidraw/indexing';
import { normalizeFtsQuery, literalFtsQuery } from './ftsQuery';
// Migration data - inlined here to avoid importing migrations.ts which pulls in vscode via logger.
// Keep in sync with src/database/migrations.ts.

interface CoreMigration {
    version: number;
    description: string;
    up: string[];
}

const coreMigrations: CoreMigration[] = [
    {
        version: 1,
        description: 'Initial schema with FTS5 and vector support',
        up: [
            `CREATE TABLE IF NOT EXISTS files (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                file_type TEXT NOT NULL DEFAULT 'org',
                mtime REAL NOT NULL,
                hash TEXT NOT NULL,
                size INTEGER NOT NULL,
                indexed_at INTEGER NOT NULL,
                keywords TEXT DEFAULT '{}'
            )`,
            `CREATE TABLE IF NOT EXISTS headings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                level INTEGER NOT NULL,
                title TEXT NOT NULL,
                line_number INTEGER NOT NULL,
                begin_pos INTEGER NOT NULL,
                todo_state TEXT,
                priority TEXT,
                tags TEXT DEFAULT '[]',
                inherited_tags TEXT DEFAULT '[]',
                properties TEXT DEFAULT '{}',
                scheduled TEXT,
                deadline TEXT,
                closed TEXT,
                cell_index INTEGER,
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )`,
            `CREATE TABLE IF NOT EXISTS source_blocks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                language TEXT NOT NULL,
                content TEXT NOT NULL,
                line_number INTEGER NOT NULL,
                headers TEXT DEFAULT '{}',
                cell_index INTEGER,
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )`,
            `CREATE TABLE IF NOT EXISTS links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                link_type TEXT NOT NULL,
                target TEXT NOT NULL,
                description TEXT,
                line_number INTEGER NOT NULL,
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )`,
            `CREATE TABLE IF NOT EXISTS hashtags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tag TEXT NOT NULL,
                file_path TEXT NOT NULL,
                UNIQUE(tag, file_path)
            )`,
            `CREATE VIRTUAL TABLE IF NOT EXISTS fts_content USING fts5(
                file_path,
                title,
                content,
                tokenize='porter unicode61'
            )`,
            `CREATE INDEX IF NOT EXISTS idx_headings_file ON headings(file_id)`,
            `CREATE INDEX IF NOT EXISTS idx_headings_todo ON headings(todo_state)`,
            `CREATE INDEX IF NOT EXISTS idx_headings_deadline ON headings(deadline)`,
            `CREATE INDEX IF NOT EXISTS idx_headings_scheduled ON headings(scheduled)`,
            `CREATE INDEX IF NOT EXISTS idx_blocks_file ON source_blocks(file_id)`,
            `CREATE INDEX IF NOT EXISTS idx_blocks_language ON source_blocks(language)`,
            `CREATE INDEX IF NOT EXISTS idx_links_file ON links(file_id)`,
            `CREATE INDEX IF NOT EXISTS idx_hashtags_tag ON hashtags(tag)`,
            `CREATE INDEX IF NOT EXISTS idx_files_type ON files(file_type)`
        ]
    },
    {
        version: 2,
        description: 'Add projects table and project_id foreign key',
        up: [
            `CREATE TABLE IF NOT EXISTS projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT 'manual',
                last_opened INTEGER,
                created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
            )`,
            `ALTER TABLE files ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL`,
            `CREATE INDEX IF NOT EXISTS idx_projects_path ON projects(path)`,
            `CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id)`
        ]
    },
    {
        version: 3,
        description: 'Add db_metadata table for storing configuration like embedding dimensions',
        up: [
            `CREATE TABLE IF NOT EXISTS db_metadata (
                key TEXT PRIMARY KEY NOT NULL,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000)
            )`
        ]
    },
    {
        version: 4,
        description: 'Add heading_id to links table for contextual filtering and graph queries',
        up: [
            `ALTER TABLE links ADD COLUMN heading_id INTEGER REFERENCES headings(id) ON DELETE SET NULL`,
            `CREATE INDEX IF NOT EXISTS idx_links_heading ON links(heading_id)`,
            `CREATE INDEX IF NOT EXISTS idx_links_target ON links(target)`,
            `CREATE INDEX IF NOT EXISTS idx_links_file_type ON links(file_path, link_type)`
        ]
    },
    {
        version: 5,
        description: 'Add anchors table for granular addressing (targets, radio targets, NAME) and raw_target on links',
        up: [
            `CREATE TABLE IF NOT EXISTS anchors (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                anchor_text TEXT NOT NULL,
                anchor_text_lower TEXT NOT NULL,
                kind TEXT NOT NULL,
                line_number INTEGER NOT NULL,
                char_offset INTEGER NOT NULL,
                heading_id INTEGER REFERENCES headings(id) ON DELETE SET NULL,
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )`,
            `CREATE INDEX IF NOT EXISTS idx_anchors_text ON anchors(anchor_text_lower)`,
            `CREATE INDEX IF NOT EXISTS idx_anchors_file ON anchors(file_id)`,
            `CREATE INDEX IF NOT EXISTS idx_anchors_heading ON anchors(heading_id)`,
            // Raw (unresolved) link target so internal [[target]] links can be
            // matched back to anchors; the existing `target` column stays
            // path-resolved for the file-level graph.
            `ALTER TABLE links ADD COLUMN raw_target TEXT`,
            `CREATE INDEX IF NOT EXISTS idx_links_raw_target ON links(raw_target)`
        ]
    },
    {
        version: 6,
        description: 'Add dependencies edge table for TODO task dependencies (org-depend style)',
        up: [
            `CREATE TABLE IF NOT EXISTS dependencies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                from_heading_id INTEGER REFERENCES headings(id) ON DELETE SET NULL,
                from_id TEXT NOT NULL,
                to_id TEXT NOT NULL,
                line_number INTEGER NOT NULL,
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )`,
            `CREATE INDEX IF NOT EXISTS idx_dependencies_to ON dependencies(to_id)`,
            `CREATE INDEX IF NOT EXISTS idx_dependencies_from ON dependencies(from_id)`,
            `CREATE INDEX IF NOT EXISTS idx_dependencies_file ON dependencies(file_id)`
        ]
    },
    {
        version: 7,
        description: 'Add todo_type to headings so done-ness follows each file\'s #+TODO line',
        up: [
            `ALTER TABLE headings ADD COLUMN todo_type TEXT`,
            `CREATE INDEX IF NOT EXISTS idx_headings_todo_type ON headings(todo_type)`,
            `UPDATE headings SET todo_type = CASE
                WHEN todo_state IS NULL THEN NULL
                WHEN todo_state IN ('DONE', 'CANCELLED', 'CANCELED') THEN 'done'
                ELSE 'todo' END`,
            `UPDATE files SET mtime = 0 WHERE file_type = 'org'`
        ]
    },
    {
        version: 8,
        description: 'Index link targets for back-link lookups',
        up: [
            `CREATE INDEX IF NOT EXISTS idx_links_target_key ON links(lower(trim(raw_target)))`,
            `CREATE INDEX IF NOT EXISTS idx_links_target_suffix ON links(lower(trim(substr(raw_target, instr(raw_target, '::') + 2)))) WHERE instr(raw_target, '::') > 0`
        ]
    },
    {
        version: 9,
        description: 'Index file_path for deleting a file\'s rows when it is reindexed',
        up: [
            `CREATE INDEX IF NOT EXISTS idx_headings_file_path ON headings(file_path)`,
            `CREATE INDEX IF NOT EXISTS idx_blocks_file_path ON source_blocks(file_path)`,
            `CREATE INDEX IF NOT EXISTS idx_anchors_file_path ON anchors(file_path)`,
            `CREATE INDEX IF NOT EXISTS idx_dependencies_file_path ON dependencies(file_path)`,
            `CREATE INDEX IF NOT EXISTS idx_hashtags_file_path ON hashtags(file_path)`
        ]
    },
    {
        version: 10,
        description: 'Reindex Markdown files for TODO keywords, priorities and planning lines',
        up: [
            `UPDATE files SET mtime = 0 WHERE file_type = 'md'`
        ]
    }
];

function coreGetLatestVersion(): number {
    return coreMigrations.length > 0 ? coreMigrations[coreMigrations.length - 1].version : 0;
}

/** A link that points at an anchor or heading, as the back-link queries return it. */
export interface BacklinkRow {
    file_path: string;
    line_number: number;
    description: string | null;
    heading_title: string | null;
}

/**
 * What a back-link points at: an anchor's text, or a heading's title, CUSTOM_ID
 * or ID. A heading's filePath scopes title and CUSTOM_ID matches to links that
 * resolve to that file: [[*Title]] and [[#id]] only ever reach a heading in the
 * file they are written in, so a same-named heading elsewhere is not a target.
 */
export type BacklinkTarget =
    | { kind: 'anchor'; text: string; filePath?: string }
    | { kind: 'heading'; title?: string; customId?: string; id?: string; filePath?: string };

/** Indexed expressions (migration 8); queries must repeat them exactly. */
const LINK_TARGET_KEY = 'lower(trim(l.raw_target))';
const LINK_SUFFIX_KEY = `lower(trim(substr(l.raw_target, instr(l.raw_target, '::') + 2)))`;

/** Keys per IN (...) list, well under SQLite's bound-parameter limit. */
const BACKLINK_KEYS_PER_QUERY = 500;

const INTERNAL_TYPES = new Set(['internal', 'fuzzy']);
const ANCHOR_TYPES = new Set(['internal', 'file', 'fuzzy']);
const FILE_LINK_TYPES = new Set(['file', 'internal']);

/** A links row as the back-link matcher sees it. */
interface BacklinkCandidate {
    link_type: string;
    file_path: string;
    /** Resolved target (absolute path, plus any ::search, for file links). */
    target: string;
    /** lower(trim(raw_target)). */
    k: string;
    /** For links with a ::, the lower-cased text after it. */
    sk: string | null;
}

/** The file a resolved file link (path::search) points at. */
function linkTargetFile(target: string): string {
    const i = target.indexOf('::');
    return path.resolve(i >= 0 ? target.slice(0, i) : target);
}

/**
 * The lower-cased raw targets (exact, and ::suffix) a back-link target
 * matches, and the test a candidate link must pass.
 */
function backlinkMatcher(target: BacklinkTarget): {
    exact: string[];
    suffix: string[];
    matches: (c: BacklinkCandidate) => boolean;
} {
    if (target.kind === 'anchor') {
        const key = normalizeAnchorText(target.text);
        if (!key) return { exact: [], suffix: [], matches: () => false };
        // A bare [[text]] falls back to a workspace-wide anchor lookup, so it
        // matches from any file; with a filePath, [[x.org::text]] counts only
        // when x.org is the anchor's file.
        const file = target.filePath ? path.resolve(target.filePath) : undefined;
        return {
            exact: [key],
            suffix: [key],
            matches: c => ANCHOR_TYPES.has(c.link_type) && (c.k === key ||
                (c.sk === key && (file === undefined ||
                    (FILE_LINK_TYPES.has(c.link_type) && linkTargetFile(c.target) === file)))),
        };
    }
    // CUSTOM_ID links ([[#id]]) are internal links whose raw_target keeps the
    // leading '#'; ID links ([[id:uuid]]) have type 'id' and the bare uuid;
    // fuzzy title links ([[Title]] / [[*Title]]) are internal links whose
    // raw_target is the title, optionally prefixed with '*'. With a filePath,
    // those internal links count only from the heading's own file, and
    // [[file:x.org::*Title]] / [[file:x.org::#id]] count when x.org is it.
    const customId = target.customId ? '#' + target.customId.trim().toLowerCase() : undefined;
    const id = target.id ? target.id.trim().toLowerCase() : undefined;
    const title = target.title ? target.title.trim().toLowerCase() : undefined;
    const starTitle = title !== undefined ? '*' + title : undefined;
    const file = target.filePath ? path.resolve(target.filePath) : undefined;
    const exact = [customId, id, title, starTitle].filter((k): k is string => k !== undefined);
    const suffix = file ? [customId, starTitle].filter((k): k is string => k !== undefined) : [];
    const local = (c: BacklinkCandidate) => file === undefined || path.resolve(c.file_path) === file;
    return {
        exact,
        suffix,
        matches: c =>
            (id !== undefined && c.link_type === 'id' && c.k === id) ||
            (INTERNAL_TYPES.has(c.link_type) && local(c) &&
                ((customId !== undefined && c.k === customId) ||
                 (title !== undefined && (c.k === title || c.k === starTitle)))) ||
            (file !== undefined && c.sk !== null && FILE_LINK_TYPES.has(c.link_type) &&
                (c.sk === customId || c.sk === starTitle) &&
                linkTargetFile(c.target) === file),
    };
}

/**
 * Read a heading property case-insensitively. Property drawer keys are stored
 * as written (e.g. `:ID:` vs `:id:`), so dependency code must not assume case.
 */
export function getPropCaseInsensitive(
    props: Record<string, string>,
    key: string
): string | undefined {
    const direct = props[key];
    if (direct !== undefined) return direct;
    const lower = key.toLowerCase();
    for (const k of Object.keys(props)) {
        if (k.toLowerCase() === lower) return props[k];
    }
    return undefined;
}

/**
 * Parse a `:DEPENDS:` property value into normalized target ids. Accepts
 * whitespace- or comma-separated entries and strips a leading `id:` prefix so
 * that `id:abc` and `abc` resolve to the same heading id.
 */
export function parseDependsIds(value: string): string[] {
    if (!value) return [];
    return value
        .split(/[\s,]+/)
        .map(s => s.trim())
        .filter(Boolean)
        .map(s => s.replace(/^id:/i, ''))
        .filter(Boolean);
}

// ============================================================
// Type definitions (all exported for external use)
// ============================================================

/** Keywords treated as done when a file declares no #+TODO line of its own */
export const DEFAULT_DONE_STATES = ['DONE', 'CANCELLED', 'CANCELED'];

export interface FileRecord {
    id: number;
    path: string;
    file_type: string;  // 'org' | 'md'
    mtime: number;
    hash: string;
    size: number;
    indexed_at: number;
}

export interface HeadingRecord {
    id: number;
    file_id: number;
    file_path: string;
    level: number;
    title: string;
    line_number: number;
    begin_pos: number;
    todo_state: string | null;
    /** 'done' when todo_state is a done keyword for its file (per #+TODO), else 'todo'; null without a keyword */
    todo_type?: 'todo' | 'done' | null;
    priority: string | null;
    tags: string;
    inherited_tags: string;
    properties: string;
    scheduled: string | null;
    deadline: string | null;
    closed: string | null;
    cell_index: number | null;
}

/**
 * A single TODO dependency edge: heading `from_id` depends on (is blocked by)
 * heading `to_id`. `from_heading_id` links back to the depending heading row.
 */
export interface DependencyRecord {
    id: number;
    file_id: number;
    file_path: string;
    from_heading_id: number | null;
    from_id: string;
    to_id: string;
    line_number: number;
}

export interface SourceBlockRecord {
    id: number;
    file_id: number;
    file_path: string;
    language: string;
    content: string;
    line_number: number;
    headers: string;
    cell_index: number | null;
}

export interface LinkRecord {
    id: number;
    file_id: number;
    file_path: string;
    link_type: string;
    target: string;
    description: string | null;
    line_number: number;
}

export interface SearchResult {
    type: 'heading' | 'block' | 'link' | 'content' | 'semantic';
    file_path: string;
    line_number: number;
    title?: string;
    preview: string;
    score: number;
    distance?: number;
}

export interface AgendaItem {
    type: 'deadline' | 'scheduled' | 'todo';
    heading: HeadingRecord;
    date?: string;
    days_until?: number;
    overdue?: boolean;
}

export interface SearchScope {
    type: 'all' | 'directory' | 'project';
    path?: string;
    keyword?: string;
}

export interface OptimizeResult {
    /** Indexed files that no longer exist on disk */
    removedFiles: number;
    sizeBefore?: number;
    sizeAfter?: number;
}

/**
 * SQL restricting a path column to the given files and/or directories, so
 * the restriction applies before a query's LIMIT. Empty lists add nothing.
 */
function pathRestriction(column: string, files?: string[], directories?: string[]): { sql: string; args: string[] } {
    let sql = '';
    const args: string[] = [];
    if (files?.length) {
        sql += ` AND ${column} IN (${files.map(() => '?').join(', ')})`;
        args.push(...files);
    }
    if (directories?.length) {
        // The trailing separator keeps /a/b from matching /a/bc
        const like = (dir: string) => (dir.replace(/[\\/]+$/, '') + path.sep).replace(/[\\%_]/g, c => '\\' + c) + '%';
        sql += ` AND (${directories.map(() => `${column} LIKE ? ESCAPE '\\'`).join(' OR ')})`;
        args.push(...directories.map(like));
    }
    return { sql, args };
}

function formatDbBytes(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
    return `${bytes.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** One line for the optimize result, e.g. "Database optimized: 54.6 GB -> 3.1 GB; ..." */
export function describeOptimize(result: OptimizeResult): string {
    const parts: string[] = [];
    if (result.sizeBefore !== undefined && result.sizeAfter !== undefined) {
        parts.push(`${formatDbBytes(result.sizeBefore)} -> ${formatDbBytes(result.sizeAfter)}`);
    }
    if (result.removedFiles) parts.push(`removed ${result.removedFiles} missing file(s)`);
    return parts.length ? `Database optimized: ${parts.join('; ')}` : 'Database optimized';
}

export interface DbStats {
    files: number;
    headings: number;
    blocks: number;
    chunks: number;
    has_embeddings: boolean;
    vector_search_supported: boolean;
    vector_search_error: string | null;
    last_indexed?: number;
    by_type: { org: number; md: number };
    database_size?: number;
}

export interface ProjectRecord {
    id: number;
    path: string;
    name: string;
    type: 'git' | 'projectile' | 'manual';
    last_opened: number | null;
    created_at: number;
}

// ============================================================
// Core configuration
// ============================================================

/** What indexFile did with a file. */
export interface IndexResult {
    indexed: boolean;
    /** Why the file was not indexed (a size limit, excluded, a failure). */
    reason?: string;
    /** True when indexing threw, as opposed to a deliberate skip. */
    failed?: boolean;
}

export interface ScimaxDbCoreOptions {
    /** Database file, or ':memory:' for a private in-memory database (tests). */
    dbPath: string;
    ignorePatterns?: string[];
    /** scimax.db.fileExtensions; default DEFAULT_FILE_EXTENSIONS (org, md) */
    fileExtensions?: string[];
    maxFileSizeMB?: number;       // default 10
    maxParseSizeKB?: number;      // default 500
    maxFileLines?: number;        // default 5000
    queryTimeoutMs?: number;      // default 30000
    maxRetryAttempts?: number;    // default 3
    embeddingDimensions?: number; // default 384
    /** Called after a file is indexed (for VS Code adapter hooks) */
    onFileIndexed?: (filePath: string, fileId: number, fileType: string, mtime: number, db: Client) => Promise<void>;
}

// ============================================================
// Embedding service interface (no vscode)
// ============================================================

export interface CoreEmbeddingService {
    embed(text: string): Promise<number[]>;
    embedBatch(texts: string[]): Promise<number[][]>;
    dimensions: number;
}

// ============================================================
// Inline resilience helpers (no logger/vscode dependency)
// ============================================================

function coreIsTransientError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    const message = error.message.toLowerCase();
    return (
        message.includes('database is locked') ||
        message.includes('database is busy') ||
        message.includes('sqlite_busy') ||
        message.includes('cannot commit transaction') ||
        message.includes('disk i/o error') ||
        message.includes('unable to open database') ||
        message.includes('econnreset') ||
        message.includes('ebusy') ||
        message.includes('eagain')
    );
}

async function coreWithRetry<T>(
    fn: () => Promise<T>,
    options: {
        maxAttempts?: number;
        baseDelayMs?: number;
        maxDelayMs?: number;
        operationName?: string;
        isRetryable?: (e: unknown) => boolean;
    } = {}
): Promise<T> {
    const {
        maxAttempts = 3,
        baseDelayMs = 100,
        maxDelayMs = 5000,
        operationName = 'operation',
        isRetryable = coreIsTransientError
    } = options;

    let lastError: Error = new Error('No attempts made');

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await fn();
        } catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));
            if (attempt < maxAttempts && isRetryable(error)) {
                const exp = baseDelayMs * Math.pow(2, attempt - 1);
                const jitter = Math.random() * exp * 0.5;
                const delay = Math.min(exp + jitter, maxDelayMs);
                console.warn(`[ScimaxDbCore] ${operationName} failed (attempt ${attempt}/${maxAttempts}), retrying in ${Math.round(delay)}ms: ${lastError.message}`);
                await new Promise(r => setTimeout(r, delay));
            } else if (attempt < maxAttempts) {
                throw lastError;
            }
        }
    }

    throw lastError;
}

async function coreWithTimeout<T>(
    fn: () => Promise<T>,
    timeoutMs: number,
    operationName: string
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        let settled = false;
        const id = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new Error(`Operation '${operationName}' timed out after ${timeoutMs}ms`));
            }
        }, timeoutMs);
        fn().then(r => {
            if (!settled) { settled = true; clearTimeout(id); resolve(r); }
        }).catch(e => {
            if (!settled) { settled = true; clearTimeout(id); reject(e); }
        });
    });
}

// ============================================================
// Inline migration runner (same logic as MigrationRunner but
// uses console.* instead of logger which would pull in vscode)
// ============================================================

async function runCoreMigrations(db: Client): Promise<{ applied: number; currentVersion: number }> {
    // Initialize version table
    await db.execute(`
        CREATE TABLE IF NOT EXISTS schema_version (
            version INTEGER PRIMARY KEY,
            applied_at INTEGER NOT NULL,
            description TEXT
        )
    `);

    // Get current version
    let currentVersion = 0;
    try {
        const r = await db.execute('SELECT MAX(version) as version FROM schema_version');
        currentVersion = (r.rows[0]?.version as number) || 0;
    } catch {
        currentVersion = 0;
    }

    // Detect legacy schema if no version recorded
    if (currentVersion === 0) {
        let hasTables = false;
        try {
            const r = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
            hasTables = r.rows.length > 0;
        } catch { /* empty */ }

        if (hasTables) {
            // Check for projects table (v2), files (v1)
            let legacy = 0;
            try { await db.execute('SELECT 1 FROM projects LIMIT 1'); legacy = 2; } catch { /* empty */ }
            if (legacy === 0) {
                try { await db.execute('SELECT 1 FROM files LIMIT 1'); legacy = 1; } catch { /* empty */ }
            }
            if (legacy > 0) {
                console.error(`[ScimaxDbCore] Detected legacy schema version ${legacy}`);
                currentVersion = legacy;
                for (const m of coreMigrations.filter(m2 => m2.version <= legacy)) {
                    try {
                        await db.execute({
                            sql: 'INSERT OR IGNORE INTO schema_version (version, applied_at, description) VALUES (?, ?, ?)',
                            args: [m.version, Date.now(), m.description]
                        });
                    } catch { /* empty */ }
                }
            }
        }
    }

    const pending = coreMigrations.filter(m => m.version > currentVersion);
    if (pending.length === 0) {
        return { applied: 0, currentVersion };
    }

    console.error(`[ScimaxDbCore] Applying ${pending.length} migration(s) from v${currentVersion}`);

    for (const migration of pending) {
        console.error(`[ScimaxDbCore] Applying migration v${migration.version}: ${migration.description}`);
        try {
            for (const sql of migration.up) {
                try {
                    await db.execute(sql);
                } catch (e: any) {
                    if (e.message?.includes('duplicate column name') || e.message?.includes('already exists')) {
                        continue;
                    }
                    throw e;
                }
            }
            await db.execute({
                sql: 'INSERT INTO schema_version (version, applied_at, description) VALUES (?, ?, ?)',
                args: [migration.version, Date.now(), migration.description]
            });
            currentVersion = migration.version;
            console.error(`[ScimaxDbCore] Migration v${migration.version} complete`);
        } catch (e) {
            console.error(`[ScimaxDbCore] Migration v${migration.version} failed:`, e);
            throw new Error(`Migration v${migration.version} failed: ${e}`);
        }
    }

    return { applied: pending.length, currentVersion };
}

// ============================================================
// ScimaxDbCore class
// ============================================================

export class ScimaxDbCore {
    protected db: Client | null = null;
    private parser: UnifiedParserAdapter;
    protected options: ScimaxDbCoreOptions;

    private searchScope: SearchScope = { type: 'all' };
    private embeddingService: CoreEmbeddingService | null = null;

    // Vector search support
    private vectorSearchSupported: boolean = false;
    private vectorSearchError: string | null = null;

    // Embedding dimensions
    private embeddingDimensions: number;
    /** Whether Excalidraw drawings are indexed */
    private indexDrawings = true;
    /** Normalized scimax.db.fileExtensions, e.g. ['.org', '.md'] */
    private indexableExtensions: string[];

    // Async embedding queue
    private embeddingQueue: string[] = [];
    private isProcessingEmbeddings: boolean = false;
    private embeddingCancelled: boolean = false;
    private embeddingQueuePromise: Promise<void> | null = null;

    // Embedding failures since the last resetEmbeddingFailures() call.
    // createChunks() swallows errors so indexing still succeeds; this is how
    // callers find out that embeddings silently failed (e.g. dimension mismatch).
    private embeddingFailures: number = 0;
    private lastEmbeddingError: string | null = null;

    // Resilience config
    private queryTimeoutMs: number;
    private maxRetryAttempts: number;

    // Write mutex
    private writeLock: Promise<void> = Promise.resolve();

    constructor(options: ScimaxDbCoreOptions) {
        this.options = options;
        this.parser = new UnifiedParserAdapter();
        this.embeddingDimensions = options.embeddingDimensions ?? 384;
        this.indexableExtensions = normalizeExtensions(options.fileExtensions);
        this.queryTimeoutMs = options.queryTimeoutMs ?? 30000;
        this.maxRetryAttempts = options.maxRetryAttempts ?? 3;
    }

    // ----------------------------------------------------------
    // Initialization
    // ----------------------------------------------------------

    public async initialize(): Promise<void> {
        const inMemory = this.options.dbPath === ':memory:';
        if (!inMemory) {
            const dir = path.dirname(this.options.dbPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
        }

        const { createClient } = await loadLibsqlClient();
        this.db = createClient({ url: inMemory ? ':memory:' : `file:${this.options.dbPath}` });

        // WAL is a file journal; an in-memory database has none
        if (!inMemory) await this.db.execute('PRAGMA journal_mode = WAL');
        await this.db.execute('PRAGMA busy_timeout = 30000');

        await this.createSchema();

        console.error('[ScimaxDbCore] Initialized');
    }

    private async createSchema(): Promise<void> {
        if (!this.db) return;

        const result = await runCoreMigrations(this.db);
        if (result.applied > 0) {
            console.error(`[ScimaxDbCore] Applied ${result.applied} migration(s), now at v${result.currentVersion}`);
        }

        await this.ensureChunksTable();
    }

    /** Declared dimension of chunks.embedding, or null if the table doesn't exist. */
    private async getChunksTableDimensions(): Promise<number | null> {
        if (!this.db) return null;
        const result = await this.db.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chunks'"
        );
        if (result.rows.length === 0) return null;
        const match = String((result.rows[0] as any).sql).match(/F32_BLOB\s*\(\s*(\d+)\s*\)/i);
        return match ? Number(match[1]) : null;
    }

    /**
     * Create the chunks table sized for the current embedding dimensions.
     *
     * The table is created during initialize(), usually before an embedding
     * service is set, so it may have been sized for the wrong model. When an
     * embedding service is configured and the declared size differs, the table
     * is rebuilt: chunks are derived data and every insert into a mis-sized
     * vector index fails ("dimensions are different: 768 != 384").
     */
    private async ensureChunksTable(): Promise<void> {
        if (!this.db) return;

        const existing = await this.getChunksTableDimensions();
        if (existing !== null && this.embeddingService && existing !== this.embeddingDimensions) {
            console.error(
                `[ScimaxDbCore] Rebuilding chunks table: ${existing} -> ${this.embeddingDimensions} dimensions`
            );
            await this.db.execute('DROP TABLE chunks');
        }

        // Create chunks table with dynamic embedding dimensions
        await this.db.execute(`
            CREATE TABLE IF NOT EXISTS chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_id INTEGER NOT NULL,
                file_path TEXT NOT NULL,
                content TEXT NOT NULL,
                line_start INTEGER NOT NULL,
                line_end INTEGER NOT NULL,
                embedding F32_BLOB(${this.embeddingDimensions}),
                FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE
            )
        `);
        await this.db.execute('CREATE INDEX IF NOT EXISTS idx_chunks_file ON chunks(file_id)');
        await this.db.execute('CREATE INDEX IF NOT EXISTS idx_chunks_file_path ON chunks(file_path)');

        // Earlier versions kept a libsql vector index on chunks.embedding.
        // searchSemantic() never used it (it ranks every chunk by
        // vector_distance_cos), but every write updated it, and it grew to
        // 30x the size of the chunks themselves (seen: 47 GB for 296k
        // chunks), which made the full scan crawl. Drop it; run optimize()
        // (VACUUM) afterwards to give the space back. A one-time cost on
        // databases that still have it.
        await this.db.execute('DROP INDEX IF EXISTS idx_chunks_embedding');

        await this.testVectorSupport();
    }

    /** Check that this libsql build has the vector functions semantic search uses. */
    private async testVectorSupport(): Promise<void> {
        if (!this.db) return;
        try {
            await this.db.execute("SELECT vector_distance_cos(vector32('[1,0]'), vector32('[0,1]'))");
            this.vectorSearchSupported = true;
            console.error('[ScimaxDbCore] Vector search is supported');
        } catch (e: any) {
            this.vectorSearchSupported = false;
            this.vectorSearchError = e?.message || 'Vector search not available';
            console.error('[ScimaxDbCore] Vector search not available - using FTS5 only');
        }
    }

    public async close(): Promise<void> {
        this.cancelEmbeddingQueue();
        this.embeddingQueue = [];
        this.isProcessingEmbeddings = false;
        if (this.db) {
            this.db.close();
            this.db = null;
        }
    }

    // ----------------------------------------------------------
    // Embedding service
    // ----------------------------------------------------------

    public async setEmbeddingService(service: CoreEmbeddingService): Promise<void> {
        this.embeddingService = service;
        this.embeddingDimensions = service.dimensions;
        // No-op before initialize(); initialize() then sizes the table itself.
        await this.ensureChunksTable();
    }

    public isVectorSearchAvailable(): boolean {
        return this.vectorSearchSupported && this.embeddingService !== null;
    }

    public getVectorSearchStatus(): { supported: boolean; error: string | null; hasEmbeddings: boolean } {
        return {
            supported: this.vectorSearchSupported,
            error: this.vectorSearchError,
            hasEmbeddings: this.embeddingService !== null
        };
    }

    public setSearchScope(scope: SearchScope): void {
        this.searchScope = scope;
    }

    public getSearchScope(): SearchScope {
        return this.searchScope;
    }

    /** The SQLite file the index is kept in. */
    public getDatabasePath(): string {
        return this.options.dbPath;
    }

    /**
     * How many indexed files each folder holds, most first: the folders that
     * make up the index, to see what is in it and what could be excluded.
     */
    public async getFileCountsByFolder(limit = 15): Promise<Array<{ folder: string; files: number }>> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT path FROM files');
        const counts = new Map<string, number>();
        for (const row of result.rows) {
            const folder = path.dirname(row.path as string);
            counts.set(folder, (counts.get(folder) ?? 0) + 1);
        }
        return [...counts.entries()]
            .map(([folder, files]) => ({ folder, files }))
            .sort((a, b) => b.files - a.files || a.folder.localeCompare(b.folder))
            .slice(0, limit);
    }

    public setIgnorePatterns(patterns: string[]): void {
        this.options.ignorePatterns = patterns;
    }

    /** Files forced in by their exact path (scimax.db.include): an exclude pattern does not keep them out. */
    private forced: ReadonlySet<string> = new Set();
    public setForcedFiles(files: string[]): void {
        this.forced = new Set(files.map(f => path.resolve(f)));
    }

    /** Is this file in the database? */
    public async isIndexed(filePath: string): Promise<boolean> {
        return !!(await this.getFileByPath(filePath));
    }

    /** Set scimax.db.fileExtensions (e.g. ['org', 'md']); empty means the default. */
    public setFileExtensions(extensions: string[] | undefined): void {
        this.indexableExtensions = normalizeExtensions(extensions);
    }

    /**
     * True when the file's type is one the database indexes: scimax.db.fileExtensions,
     * plus Excalidraw drawings (their shapes' text and links) unless indexDrawings is off.
     */
    public isIndexable(filePath: string): boolean {
        return this.indexableExtensions.includes(path.extname(filePath).toLowerCase())
            || (this.indexDrawings && isDrawingPath(filePath));
    }

    /** Index Excalidraw drawings (scimax.db.indexDrawings). */
    public setIndexDrawings(on: boolean): void {
        this.indexDrawings = on;
    }

    public setResilienceConfig(config: { queryTimeoutMs?: number; maxRetryAttempts?: number }): void {
        if (config.queryTimeoutMs !== undefined) this.queryTimeoutMs = config.queryTimeoutMs;
        if (config.maxRetryAttempts !== undefined) this.maxRetryAttempts = config.maxRetryAttempts;
    }

    public setSizeLimits(limits: { maxFileSizeMB?: number; maxParseSizeKB?: number; maxFileLines?: number }): void {
        if (limits.maxFileSizeMB !== undefined) this.options.maxFileSizeMB = limits.maxFileSizeMB;
        if (limits.maxParseSizeKB !== undefined) this.options.maxParseSizeKB = limits.maxParseSizeKB;
        if (limits.maxFileLines !== undefined) this.options.maxFileLines = limits.maxFileLines;
    }

    /**
     * Get the underlying database client
     */
    public getClient(): Client | null {
        return this.db;
    }

    // ----------------------------------------------------------
    // Write lock
    // ----------------------------------------------------------

    protected async withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
        const previousLock = this.writeLock;
        let releaseLock!: () => void;
        this.writeLock = new Promise<void>(resolve => { releaseLock = resolve; });
        try {
            await previousLock;
            return await fn();
        } finally {
            releaseLock();
        }
    }

    // ----------------------------------------------------------
    // Resilience helpers
    // ----------------------------------------------------------

    protected async executeResilient<T>(
        queryFn: () => Promise<T>,
        operationName: string
    ): Promise<T> {
        if (!this.db) throw new Error('Database not initialized');
        return coreWithRetry(
            () => coreWithTimeout(queryFn, this.queryTimeoutMs, operationName),
            { maxAttempts: this.maxRetryAttempts, operationName, isRetryable: coreIsTransientError }
        );
    }

    protected async queryResilient(sql: string, args: any[] = [], operationName?: string): Promise<any> {
        return this.executeResilient(
            () => this.db!.execute({ sql, args }),
            operationName || sql.slice(0, 50)
        );
    }

    // ----------------------------------------------------------
    // Ignore patterns / file filtering
    // ----------------------------------------------------------

    /** True when the exclude patterns (baseline plus configured) rule the file out of the index. */
    public isExcluded(filePath: string): boolean {
        // The baseline is unconditional: a configured exclude list adds to it,
        // it never replaces it. See BASELINE_DB_EXCLUDE for why.
        return isExcludedPath(filePath, this.options.ignorePatterns, this.forced);
    }

    // ----------------------------------------------------------
    // File discovery
    // ----------------------------------------------------------

    public async *findFilesGenerator(directory: string): AsyncGenerator<string, void, undefined> {
        const stack: string[] = [directory];
        let directoriesProcessed = 0;
        let itemsProcessed = 0;

        while (stack.length > 0) {
            const dir = stack.pop()!;
            try {
                const items = await fs.promises.readdir(dir, { withFileTypes: true });
                for (const item of items) {
                    const fullPath = path.join(dir, item.name);
                    itemsProcessed++;
                    if (itemsProcessed % 50 === 0) {
                        await new Promise(r => setTimeout(r, 0));
                    }
                    if (this.isExcluded(fullPath)) continue;
                    if (item.isDirectory() && !item.name.startsWith('.')) {
                        stack.push(fullPath);
                    } else if (item.isFile() && this.isIndexable(item.name)) {
                        yield fullPath;
                    }
                }
                directoriesProcessed++;
                if (directoriesProcessed % 5 === 0) {
                    await new Promise(r => setTimeout(r, 0));
                }
            } catch (error: any) {
                if (error?.code === 'ENOTDIR') {
                    // Entry is a single file (e.g. added to scimax.db.include
                    // via "Add file to agenda"), not a directory.
                    if (this.isIndexable(dir) && !this.isExcluded(dir)) {
                        yield dir;
                    }
                } else if (error?.code !== 'EACCES' && error?.code !== 'ENOENT') {
                    console.error(`[ScimaxDbCore] Error walking directory ${dir}:`, error?.message);
                }
            }
        }
    }

    public async collectFilePaths(
        directory: string,
        onProgress?: (count: number) => void
    ): Promise<string[]> {
        const filePaths: string[] = [];
        let count = 0;
        for await (const filePath of this.findFilesGenerator(directory)) {
            filePaths.push(filePath);
            count++;
            if (count % 100 === 0) {
                onProgress?.(count);
                await new Promise(r => setTimeout(r, 0));
            }
        }
        return filePaths;
    }

    // ----------------------------------------------------------
    // Reindex checks
    // ----------------------------------------------------------

    public async needsReindex(filePath: string): Promise<boolean> {
        if (!this.db) return true;
        const result = await this.db.execute({
            sql: 'SELECT mtime FROM files WHERE path = ?',
            args: [filePath]
        });
        if (result.rows.length === 0) return true;
        try {
            const stats = await fs.promises.stat(filePath);
            return stats.mtimeMs > (result.rows[0].mtime as number);
        } catch {
            return true;
        }
    }

    // ----------------------------------------------------------
    // Content detection
    // ----------------------------------------------------------

    private isBinaryContent(content: string): boolean {
        const sample = content.slice(0, 8192);
        if (sample.includes('\0')) return true;
        let nonPrintable = 0;
        for (let i = 0; i < sample.length; i++) {
            const code = sample.charCodeAt(i);
            if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
                nonPrintable++;
            }
        }
        return nonPrintable / sample.length > 0.1;
    }

    private getFileType(filePath: string): 'org' | 'md' | 'excalidraw' {
        if (isDrawingPath(filePath)) return 'excalidraw';
        // Org files get the org parser; every other configured type
        // (md, and e.g. markdown if added to scimax.db.fileExtensions) is Markdown.
        return path.extname(filePath).toLowerCase() === '.org' ? 'org' : 'md';
    }

    // ----------------------------------------------------------
    // Index file
    // ----------------------------------------------------------

    public async indexFile(filePath: string, options?: { queueEmbeddings?: boolean }): Promise<IndexResult> {
        if (!this.db) return { indexed: false, reason: 'database not open' };
        // Saves and file-watcher events arrive here directly, not through the
        // directory walk, so check the excludes here too (VS Code's local
        // history, for one, is a folder of `.org` copies of every edit).
        if (this.isExcluded(filePath)) {
            await this.removeFileData(filePath);
            return { indexed: false, reason: 'excluded' };
        }

        // Same for file types: only scimax.db.fileExtensions are indexed, by
        // every route. Dropping the old entry lets removing a type from the
        // setting clear its files as they are next touched.
        if (!this.isIndexable(filePath)) {
            await this.removeFileData(filePath);
            return { indexed: false, reason: 'not an indexed file type' };
        }

        // A file over a size limit is dropped from the index, not left as it
        // was. Its old row would otherwise stay stale (older than the file,
        // or mtime 0 after migration 7) forever, so every staleness check
        // (e.g. the agenda's, every few seconds) re-reads and skips it again.
        const skip = async (reason: string): Promise<IndexResult> => {
            console.warn(`[ScimaxDbCore] Skipping ${reason}: ${filePath}`);
            await this.removeFileData(filePath);
            return { indexed: false, reason };
        };

        try {
            console.error(`[ScimaxDbCore] INDEX_START ${filePath}`);

            const stats = await fs.promises.stat(filePath);

            const maxSizeBytes = (this.options.maxFileSizeMB ?? 10) * 1024 * 1024;
            if (stats.size > maxSizeBytes) {
                return skip(`large file (${(stats.size / 1024 / 1024).toFixed(2)} MB, over scimax.db.maxFileSizeMB = ${this.options.maxFileSizeMB ?? 10})`);
            }

            const maxParseSizeKB = this.options.maxParseSizeKB ?? 500;
            if (stats.size > maxParseSizeKB * 1024) {
                return skip(`file too large to parse (${Math.round(stats.size / 1024)} KB, over scimax.db.maxParseSizeKB = ${maxParseSizeKB})`);
            }

            const maxLines = this.options.maxFileLines ?? 5000;
            const estimatedLines = Math.ceil(stats.size / 80);
            if (estimatedLines > maxLines * 1.1) {
                return skip(`file with too many lines (about ${estimatedLines}, over scimax.db.maxFileLines = ${maxLines})`);
            }

            const content = await fs.promises.readFile(filePath, 'utf8');
            const lineCount = content.split('\n').length;
            if (lineCount > maxLines) {
                return skip(`file with too many lines (${lineCount}, over scimax.db.maxFileLines = ${maxLines})`);
            }

            // Catches a binary file with an indexed extension. Only control
            // characters count, so non-ASCII text is never mistaken for binary.
            if (this.isBinaryContent(content)) {
                return skip('binary file');
            }

            const fileType = this.getFileType(filePath);
            const hash = crypto.createHash('md5').update(content).digest('hex');

            let parsedDoc: LegacyDocument | null = null;
            if (fileType === 'org') {
                parsedDoc = this.parser.parse(content);
            }

            // A drawing is indexed by its shapes' text and links, not its JSON/SVG.
            const drawing = fileType === 'excalidraw' ? indexDrawing(content, filePath) : null;
            if (fileType === 'excalidraw' && !drawing) return skip('drawing without a readable scene');

            let contentForDb: string | null = drawing ? drawing.text : content;
            const hashtags = extractHashtags(contentForDb, { markdown: fileType === 'md' });

            await this.withWriteLock(async () => {
                // Remove old data
                await coreWithRetry(
                    () => this.db!.batch([
                        { sql: 'DELETE FROM headings WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM source_blocks WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM links WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM anchors WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM dependencies WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM hashtags WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM chunks WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM fts_content WHERE file_path = ?', args: [filePath] },
                        { sql: 'DELETE FROM files WHERE path = ?', args: [filePath] }
                    ]),
                    { maxAttempts: 5, baseDelayMs: 100, operationName: 'indexFile-removeOld', isRetryable: coreIsTransientError }
                );

                // Insert file record
                const fileResult = await this.db!.execute({
                    sql: `INSERT INTO files (path, file_type, mtime, hash, size, indexed_at, keywords)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    args: [filePath, fileType, stats.mtimeMs, hash, stats.size, Date.now(), '{}']
                });

                const fileId = Number(fileResult.lastInsertRowid);

                if (fileType === 'org' && parsedDoc) {
                    await this.indexOrgDocument(fileId, filePath, parsedDoc, contentForDb!);
                    parsedDoc = null;
                } else if (fileType === 'md') {
                    await this.indexMarkdownDocument(fileId, filePath, contentForDb!);
                } else if (drawing) {
                    await this.indexLinks(fileId, filePath, drawing.links);
                }

                // Index hashtags and FTS5
                const finalStatements: { sql: string; args: (string | number | null)[] }[] = [];
                for (const tag of hashtags) {
                    finalStatements.push({
                        sql: 'INSERT OR IGNORE INTO hashtags (tag, file_path) VALUES (?, ?)',
                        args: [tag.toLowerCase(), filePath]
                    });
                }
                const ftsContent = contentForDb!.length > 100000
                    ? contentForDb!.slice(0, 100000) + '\n[content truncated for FTS]'
                    : contentForDb!;
                finalStatements.push({
                    sql: 'INSERT INTO fts_content (file_path, title, content) VALUES (?, ?, ?)',
                    args: [filePath, path.basename(filePath), ftsContent]
                });
                if (finalStatements.length > 0) {
                    await this.db!.batch(finalStatements);
                }

                // Handle embeddings
                if (this.embeddingService) {
                    if (options?.queueEmbeddings) {
                        this.queueEmbeddings(filePath);
                    } else {
                        await this.createChunks(fileId, filePath, contentForDb!);
                    }
                }

                // Call optional adapter hook (VS Code extension uses this for indexerRegistry)
                if (this.options.onFileIndexed) {
                    try {
                        await this.options.onFileIndexed(filePath, fileId, fileType, stats.mtimeMs, this.db!);
                    } catch (adapterError) {
                        console.warn(`[ScimaxDbCore] onFileIndexed hook failed for ${filePath}:`, (adapterError as Error).message);
                    }
                }
            });

            contentForDb = null;
            console.error(`[ScimaxDbCore] INDEX_COMPLETE ${filePath}`);
            return { indexed: true };
        } catch (error) {
            console.error(`[ScimaxDbCore] Failed to index file: ${filePath}`, error);
            return { indexed: false, reason: `failed: ${error instanceof Error ? error.message : String(error)}`, failed: true };
        }
    }

    // ----------------------------------------------------------
    // Internal indexing helpers
    // ----------------------------------------------------------

    private async indexOrgDocument(
        fileId: number,
        filePath: string,
        doc: LegacyDocument,
        content: string
    ): Promise<void> {
        if (!this.db) return;

        const lines = content.split('\n');
        let charPos = 0;
        const linePositions: number[] = [];
        for (const line of lines) {
            linePositions.push(charPos);
            charPos += line.length + 1;
        }

        const statements: { sql: string; args: (string | number | null)[] }[] = [];

        const flatHeadings = this.parser.flattenHeadings(doc);
        const tagStack: string[][] = [];
        // #+FILETAGS (":a:b:" or "a b") are inherited by every heading in the file
        const fileTagsKey = Object.keys(doc.keywords || {}).find(k => k.toUpperCase() === 'FILETAGS');
        const fileTags = fileTagsKey ? doc.keywords[fileTagsKey].split(/[:\s]+/).filter(Boolean) : [];

        for (const heading of flatHeadings) {
            while (tagStack.length >= heading.level) tagStack.pop();
            const inheritedTags = [...fileTags, ...tagStack.flat()];
            tagStack.push(heading.tags);

            const headingLine = heading.lineNumber - 1;
            let scheduled: string | null = null;
            let deadline: string | null = null;
            let closed: string | null = null;

            for (let i = headingLine + 1; i < Math.min(headingLine + 5, lines.length); i++) {
                const line = lines[i];
                if (line.match(/^\*+\s/)) break;
                const schedMatch = line.match(/SCHEDULED:\s*<(\d{4}-\d{2}-\d{2}[^>]*)>/);
                if (schedMatch) scheduled = schedMatch[1];
                const deadMatch = line.match(/DEADLINE:\s*<(\d{4}-\d{2}-\d{2}[^>]*)>/);
                if (deadMatch) deadline = deadMatch[1];
                const closedMatch = line.match(/CLOSED:\s*\[(\d{4}-\d{2}-\d{2}[^\]]*)\]/);
                if (closedMatch) closed = closedMatch[1];
            }

            statements.push({
                sql: `INSERT INTO headings
                      (file_id, file_path, level, title, line_number, begin_pos,
                       todo_state, todo_type, priority, tags, inherited_tags, properties,
                       scheduled, deadline, closed, cell_index)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
                args: [
                    fileId, filePath, heading.level, heading.title,
                    heading.lineNumber, linePositions[headingLine] || 0,
                    heading.todoState || null,
                    heading.todoState ? (heading.todoType ?? 'todo') : null,
                    heading.priority || null,
                    JSON.stringify(heading.tags), JSON.stringify(inheritedTags),
                    JSON.stringify(heading.properties),
                    scheduled, deadline, closed
                ]
            });
        }

        for (const block of doc.sourceBlocks) {
            statements.push({
                sql: `INSERT INTO source_blocks
                      (file_id, file_path, language, content, line_number, headers, cell_index)
                      VALUES (?, ?, ?, ?, ?, ?, NULL)`,
                args: [fileId, filePath, block.language, block.content, block.lineNumber, JSON.stringify(block.headers)]
            });
        }

        const BATCH_SIZE = 50;
        for (let i = 0; i < statements.length; i += BATCH_SIZE) {
            await this.db.batch(statements.slice(i, i + BATCH_SIZE));
        }
        statements.length = 0;

        if (doc.links.length > 0) {
            await this.indexLinks(fileId, filePath, doc.links);
        }

        await this.indexAnchors(fileId, filePath, content, linePositions);
        await this.indexDependencies(fileId, filePath, flatHeadings);
    }

    /**
     * Index TODO task dependencies (org-depend style). Each heading's
     * `:DEPENDS:` property holds whitespace-separated id links; we store one
     * normalized edge per dependency so blocking, triggering, the tree view,
     * and cycle detection can query the graph in both directions.
     */
    private async indexDependencies(
        fileId: number,
        filePath: string,
        flatHeadings: LegacyHeading[]
    ): Promise<void> {
        if (!this.db) return;

        // Map heading line -> heading row id (reuse the anchors lookup pattern).
        const headingsResult = await this.db.execute({
            sql: 'SELECT id, line_number FROM headings WHERE file_path = ? ORDER BY line_number',
            args: [filePath]
        });
        const lineToId = new Map<number, number>();
        for (const row of headingsResult.rows) {
            lineToId.set(row.line_number as number, row.id as number);
        }

        const statements: { sql: string; args: (string | number | null)[] }[] = [];
        for (const heading of flatHeadings) {
            const props = heading.properties || {};
            const dependsRaw = getPropCaseInsensitive(props, 'DEPENDS');
            if (!dependsRaw) continue;
            const fromId = getPropCaseInsensitive(props, 'ID') || '';
            const headingId = lineToId.get(heading.lineNumber) ?? null;
            for (const toId of parseDependsIds(dependsRaw)) {
                statements.push({
                    sql: `INSERT INTO dependencies
                          (file_id, file_path, from_heading_id, from_id, to_id, line_number)
                          VALUES (?, ?, ?, ?, ?, ?)`,
                    args: [fileId, filePath, headingId, fromId, toId, heading.lineNumber]
                });
            }
        }

        if (statements.length === 0) return;
        const BATCH_SIZE = 50;
        for (let i = 0; i < statements.length; i += BATCH_SIZE) {
            await this.db.batch(statements.slice(i, i + BATCH_SIZE));
        }
    }

    /**
     * Index org anchors (<<target>>, <<<radio>>>, #+NAME:) for granular
     * addressing. Each anchor is associated with its containing heading and an
     * absolute char offset so links can resolve to a location finer than a
     * heading and back-links can be computed at the object level.
     */
    private async indexAnchors(
        fileId: number,
        filePath: string,
        content: string,
        linePositions: number[]
    ): Promise<void> {
        if (!this.db) return;

        const anchors = extractAnchors(content);
        if (anchors.length === 0) return;

        const headingsResult = await this.db.execute({
            sql: 'SELECT id, line_number FROM headings WHERE file_path = ? ORDER BY line_number',
            args: [filePath]
        });
        const headings = headingsResult.rows.map(row => ({
            id: row.id as number,
            lineNumber: row.line_number as number
        }));

        const statements: { sql: string; args: (string | number | null)[] }[] = [];
        for (const anchor of anchors) {
            const headingId = this.findContainingHeadingId(anchor.lineNumber, headings);
            const charOffset = (linePositions[anchor.lineNumber - 1] || 0) + anchor.column;
            statements.push({
                sql: `INSERT INTO anchors
                      (file_id, file_path, anchor_text, anchor_text_lower, kind,
                       line_number, char_offset, heading_id)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                args: [
                    fileId, filePath, anchor.text, normalizeAnchorText(anchor.text),
                    anchor.kind, anchor.lineNumber, charOffset, headingId
                ]
            });
        }

        const BATCH_SIZE = 50;
        for (let i = 0; i < statements.length; i += BATCH_SIZE) {
            await this.db.batch(statements.slice(i, i + BATCH_SIZE));
        }
    }

    /**
     * Resolve an anchor name to a location. Prefers an anchor in `scopeFilePath`
     * (same-file resolution), then falls back to anywhere in the workspace.
     * Returns null when no anchor with that text is indexed.
     */
    public async resolveAnchor(
        text: string,
        scopeFilePath?: string
    ): Promise<{ file_path: string; line_number: number; char_offset: number; kind: string } | null> {
        if (!this.db) return null;
        const key = normalizeAnchorText(text);
        if (!key) return null;

        if (scopeFilePath) {
            const local = await this.db.execute({
                sql: `SELECT file_path, line_number, char_offset, kind FROM anchors
                      WHERE anchor_text_lower = ? AND file_path = ?
                      ORDER BY line_number LIMIT 1`,
                args: [key, scopeFilePath]
            });
            if (local.rows.length > 0) {
                const r = local.rows[0];
                return {
                    file_path: r.file_path as string,
                    line_number: r.line_number as number,
                    char_offset: r.char_offset as number,
                    kind: r.kind as string
                };
            }
        }

        const any = await this.db.execute({
            sql: `SELECT file_path, line_number, char_offset, kind FROM anchors
                  WHERE anchor_text_lower = ?
                  ORDER BY file_path, line_number LIMIT 1`,
            args: [key]
        });
        if (any.rows.length === 0) return null;
        const r = any.rows[0];
        return {
            file_path: r.file_path as string,
            line_number: r.line_number as number,
            char_offset: r.char_offset as number,
            kind: r.kind as string
        };
    }

    /**
     * Object-level back-links: links that point at an anchor with the given
     * text. Matches bare internal links ([[text]]) and ::-suffixed links
     * ([[file::text]]) via the raw (unresolved) link target. Each result names
     * the source file, line, and the heading that contains the link.
     *
     * Pass the anchor's filePath to count [[file::text]] links only when they
     * name that file. Bare [[text]] links match from any file (they fall back
     * to a workspace-wide anchor lookup), so a same-named anchor in another
     * file can still share them.
     */
    public async getAnchorBacklinks(text: string, filePath?: string): Promise<BacklinkRow[]> {
        return (await this.getBacklinksBatch([{ kind: 'anchor', text, filePath }]))[0];
    }

    /**
     * Object-level back-links to a heading: links that target it by CUSTOM_ID
     * ([[#id]]), ID ([[id:uuid]]), or fuzzy title ([[Title]] / [[*Title]]).
     * Pass filePath, the heading's file, so that title and CUSTOM_ID links
     * count only where they resolve to that file; without it a same-named
     * heading elsewhere picks up the same links.
     */
    public async getHeadingBacklinks(
        target: { title?: string; customId?: string; id?: string; filePath?: string }
    ): Promise<BacklinkRow[]> {
        return (await this.getBacklinksBatch([{ kind: 'heading', ...target }]))[0];
    }

    /**
     * Back-links for many anchors and headings at once (one result list per
     * target, in order), as getAnchorBacklinks / getHeadingBacklinks would
     * return them. A file's CodeLenses need every heading's count, and one
     * query per heading made opening a long file stall the extension host.
     *
     * The WHERE clauses repeat the expressions of the indexes from migration 8
     * verbatim: SQLite only uses an expression index for the same expression,
     * and without one each lookup scans the whole links table.
     */
    public async getBacklinksBatch(targets: BacklinkTarget[]): Promise<BacklinkRow[][]> {
        const results: BacklinkRow[][] = targets.map(() => []);
        if (!this.db || targets.length === 0) return results;

        // The lower-cased raw_target values (and ::suffixes) each target matches.
        const exactKeys = new Set<string>();
        const suffixKeys = new Set<string>();
        const matchers = targets.map(t => backlinkMatcher(t));
        for (const m of matchers) {
            for (const k of m.exact) exactKeys.add(k);
            for (const k of m.suffix) suffixKeys.add(k);
        }

        type Row = BacklinkRow & BacklinkCandidate & { id: number };
        const rows = new Map<number, Row>();
        const select = `SELECT l.id, l.file_path, l.line_number, l.description, l.link_type, l.target,
                               h.title AS heading_title,
                               ${LINK_TARGET_KEY} AS k,
                               CASE WHEN instr(l.raw_target, '::') > 0 THEN ${LINK_SUFFIX_KEY} END AS sk
                        FROM links l
                        LEFT JOIN headings h ON l.heading_id = h.id`;
        const run = async (keys: Set<string>, where: (placeholders: string) => string) => {
            const all = [...keys];
            for (let i = 0; i < all.length; i += BACKLINK_KEYS_PER_QUERY) {
                const chunk = all.slice(i, i + BACKLINK_KEYS_PER_QUERY);
                const result = await this.db!.execute({
                    sql: `${select} WHERE ${where(chunk.map(() => '?').join(', '))}`,
                    args: chunk
                });
                for (const r of result.rows) {
                    rows.set(r.id as number, {
                        id: r.id as number,
                        file_path: r.file_path as string,
                        line_number: r.line_number as number,
                        description: (r.description as string) ?? null,
                        heading_title: (r.heading_title as string) ?? null,
                        link_type: r.link_type as string,
                        target: (r.target as string) ?? '',
                        k: r.k as string,
                        sk: (r.sk as string) ?? null,
                    });
                }
            }
        };
        await run(exactKeys, ph => `${LINK_TARGET_KEY} IN (${ph})`);
        await run(suffixKeys, ph => `instr(l.raw_target, '::') > 0 AND ${LINK_SUFFIX_KEY} IN (${ph})`);
        if (rows.size === 0) return results;

        const sorted = [...rows.values()].sort((a, b) =>
            a.file_path < b.file_path ? -1 : a.file_path > b.file_path ? 1 : a.line_number - b.line_number);
        matchers.forEach((m, i) => {
            results[i] = sorted
                .filter(r => m.matches(r))
                .map(({ file_path, line_number, description, heading_title }) =>
                    ({ file_path, line_number, description, heading_title }));
        });
        return results;
    }

    private async indexLinks(
        fileId: number,
        filePath: string,
        links: { type: string; target: string; description?: string; lineNumber: number }[]
    ): Promise<void> {
        if (!this.db || links.length === 0) return;

        const headingsResult = await this.db.execute({
            sql: 'SELECT id, line_number FROM headings WHERE file_path = ? ORDER BY line_number',
            args: [filePath]
        });
        const headings = headingsResult.rows.map(row => ({
            id: row.id as number,
            lineNumber: row.line_number as number
        }));

        const linkStatements: { sql: string; args: (string | number | null)[] }[] = [];
        const fileDir = path.dirname(filePath);

        for (const link of links) {
            const headingId = this.findContainingHeadingId(link.lineNumber, headings);
            let resolvedTarget = link.target;
            if (link.type === 'internal' || link.type === 'file') {
                let targetPath = link.target;
                if (targetPath.startsWith('file:')) targetPath = targetPath.slice(5);
                const searchIdx = targetPath.indexOf('::');
                const searchSuffix = searchIdx >= 0 ? targetPath.slice(searchIdx) : '';
                if (searchIdx >= 0) targetPath = targetPath.slice(0, searchIdx);
                if (!path.isAbsolute(targetPath)) {
                    resolvedTarget = path.resolve(fileDir, targetPath) + searchSuffix;
                } else {
                    resolvedTarget = targetPath + searchSuffix;
                }
            }

            linkStatements.push({
                sql: `INSERT INTO links
                      (file_id, file_path, link_type, target, description, line_number, heading_id, raw_target)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                args: [fileId, filePath, link.type, resolvedTarget, link.description || null, link.lineNumber, headingId, link.target]
            });
        }

        const BATCH_SIZE = 50;
        for (let i = 0; i < linkStatements.length; i += BATCH_SIZE) {
            await this.db.batch(linkStatements.slice(i, i + BATCH_SIZE));
        }
    }

    private findContainingHeadingId(
        targetLine: number,
        headings: { id: number; lineNumber: number }[]
    ): number | null {
        if (headings.length === 0) return null;
        let left = 0, right = headings.length - 1, result: number | null = null;
        while (left <= right) {
            const mid = Math.floor((left + right) / 2);
            if (headings[mid].lineNumber <= targetLine) {
                result = headings[mid].id;
                left = mid + 1;
            } else {
                right = mid - 1;
            }
        }
        return result;
    }

    private async indexMarkdownDocument(
        fileId: number,
        filePath: string,
        content: string
    ): Promise<void> {
        if (!this.db) return;

        const statements: { sql: string; args: (string | number | null)[] }[] = [];
        // Headings with org-style TODO keywords, priorities, tags and
        // SCHEDULED / DEADLINE / CLOSED lines (src/parser/markdownTasks.ts).
        const tagStack: string[][] = [];
        for (const h of parseMarkdownHeadings(content)) {
            while (tagStack.length >= h.level) tagStack.pop();
            const inheritedTags = tagStack.flat();
            while (tagStack.length < h.level - 1) tagStack.push([]);
            tagStack.push(h.tags);
            statements.push({
                sql: `INSERT INTO headings
                      (file_id, file_path, level, title, line_number, begin_pos,
                       todo_state, todo_type, priority, tags, inherited_tags, properties,
                       scheduled, deadline, closed, cell_index)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, NULL)`,
                args: [
                    fileId, filePath, h.level, h.title, h.lineNumber, h.beginPos,
                    h.todoState, h.todoType, h.priority,
                    JSON.stringify(h.tags), JSON.stringify(inheritedTags),
                    h.scheduled, h.deadline, h.closed
                ]
            });
        }

        const blocks = parseMarkdownCodeBlocks(content);
        for (const block of blocks) {
            statements.push({
                sql: `INSERT INTO source_blocks
                      (file_id, file_path, language, content, line_number, headers, cell_index)
                      VALUES (?, ?, ?, ?, ?, ?, NULL)`,
                args: [fileId, filePath, block.language, block.content, block.lineNumber, JSON.stringify(block.headers)]
            });
        }

        if (statements.length > 0) {
            await this.db.batch(statements);
        }
    }

    // ----------------------------------------------------------
    // Embeddings / chunks
    // ----------------------------------------------------------

    private async createChunks(fileId: number, filePath: string, content: string): Promise<void> {
        if (!this.db || !this.embeddingService || !this.vectorSearchSupported) return;

        const lines = content.split('\n');
        const chunkSize = 1000;
        const chunks: { text: string; lineStart: number; lineEnd: number }[] = [];
        let currentChunk = '';
        let currentLineStart = 1;
        let charCount = 0;

        for (let i = 0; i < lines.length; i++) {
            currentChunk += lines[i] + '\n';
            charCount += lines[i].length + 1;
            if (charCount >= chunkSize) {
                chunks.push({ text: currentChunk.trim(), lineStart: currentLineStart, lineEnd: i + 1 });
                const overlapLines = currentChunk.split('\n').slice(-3);
                currentChunk = overlapLines.join('\n');
                currentLineStart = Math.max(1, i - 2);
                charCount = currentChunk.length;
            }
        }
        if (currentChunk.trim()) {
            chunks.push({ text: currentChunk.trim(), lineStart: currentLineStart, lineEnd: lines.length });
        }

        try {
            const embeddings = await this.embeddingService.embedBatch(chunks.map(c => c.text));
            // Embedding can take seconds, and saving the file meanwhile re-indexes
            // it under a new id (queueing it to be embedded again). Each statement
            // only writes while fileId is still the file's id, so chunks for an
            // old version are dropped instead of failing the foreign key, and the
            // batch replaces the old chunks in one transaction.
            const current = 'EXISTS (SELECT 1 FROM files WHERE id = ?)';
            const statements: { sql: string; args: (string | number)[] }[] = [
                { sql: `DELETE FROM chunks WHERE file_path = ? AND ${current}`, args: [filePath, fileId] }
            ];
            for (let i = 0; i < chunks.length; i++) {
                const vectorStr = `[${embeddings[i].join(',')}]`;
                statements.push({
                    sql: `INSERT INTO chunks
                          (file_id, file_path, content, line_start, line_end, embedding)
                          SELECT ?, ?, ?, ?, ?, vector32(?) WHERE ${current}`,
                    args: [fileId, filePath, chunks[i].text, chunks[i].lineStart, chunks[i].lineEnd, vectorStr, fileId]
                });
            }
            await this.db.batch(statements);
        } catch (error: any) {
            this.embeddingFailures++;
            this.lastEmbeddingError = error?.message || String(error);
            console.error(`[ScimaxDbCore] Failed to create embeddings for ${filePath}:`, error);
        }
    }

    /** Number of files whose embeddings failed, and the most recent error. */
    public getEmbeddingFailures(): { count: number; lastError: string | null } {
        return { count: this.embeddingFailures, lastError: this.lastEmbeddingError };
    }

    public resetEmbeddingFailures(): void {
        this.embeddingFailures = 0;
        this.lastEmbeddingError = null;
    }

    /**
     * Queue embeddings for indexed files that have no chunks yet.
     *
     * Sync only re-indexes files whose mtime changed, so files indexed before
     * an embedding provider was configured would otherwise never get embedded.
     */
    public async queueMissingEmbeddings(): Promise<number> {
        if (!this.db || !this.embeddingService || !this.vectorSearchSupported) return 0;
        const result = await this.db.execute(`
            SELECT f.path FROM files f
            WHERE NOT EXISTS (SELECT 1 FROM chunks c WHERE c.file_id = f.id)
        `);
        for (const row of result.rows) {
            this.queueEmbeddings(String((row as any).path));
        }
        return result.rows.length;
    }

    /** Resolve once the embedding queue has been fully processed. */
    public async waitForEmbeddings(): Promise<void> {
        while (this.embeddingQueuePromise) {
            await this.embeddingQueuePromise;
        }
    }

    public queueEmbeddings(filePath: string): void {
        if (!this.embeddingService || !this.vectorSearchSupported) return;
        if (!this.embeddingQueue.includes(filePath)) {
            this.embeddingQueue.push(filePath);
        }
        if (!this.isProcessingEmbeddings && !this.embeddingQueuePromise) {
            this.embeddingQueuePromise = this.processEmbeddingQueueCore()
                .catch(error => {
                    console.error('[ScimaxDbCore] Embedding queue processing failed:', error);
                })
                .finally(() => {
                    this.embeddingQueuePromise = null;
                });
        }
    }

    /** Core embedding queue processor - no status bar (VS Code wrapper overrides for UI) */
    protected async processEmbeddingQueueCore(): Promise<void> {
        if (this.isProcessingEmbeddings || !this.embeddingService || !this.db) return;
        if (this.embeddingQueue.length === 0) return;

        this.isProcessingEmbeddings = true;
        this.embeddingCancelled = false;

        let done = 0;
        try {
            while (this.embeddingQueue.length > 0 && !this.embeddingCancelled) {
                this.onEmbeddingProgress(done, done + this.embeddingQueue.length);
                const filePath = this.embeddingQueue.shift()!;
                try {
                    if (!fs.existsSync(filePath)) continue;
                    const fileRecord = await this.getFileByPath(filePath);
                    if (!fileRecord) continue;
                    const content = fs.readFileSync(filePath, 'utf8');
                    // createChunks replaces the old chunks itself
                    await this.createChunks(fileRecord.id, filePath, content);
                } catch (error) {
                    console.error(`[ScimaxDbCore] Failed to generate embeddings for ${filePath}:`, error);
                }
                done++;
                // A short yield lets GC and other work run between files. Each
                // file's text and vectors are released here, so a longer wait
                // only slows large queues (500 ms/file added ~20 min per 2500 files).
                await new Promise(r => setTimeout(r, 50));
            }
        } finally {
            this.isProcessingEmbeddings = false;
        }
    }

    /** Called before each file is embedded; `total` grows if files are queued meanwhile. */
    protected onEmbeddingProgress(_done: number, _total: number): void {
        // No UI in the core; the VS Code wrapper shows it in the status bar.
    }

    public getEmbeddingQueueLength(): number {
        return this.embeddingQueue.length;
    }

    public cancelEmbeddingQueue(): void {
        this.embeddingCancelled = true;
        this.embeddingQueue = [];
    }

    private async getFileByPath(filePath: string): Promise<FileRecord | null> {
        if (!this.db) return null;
        const result = await this.db.execute({ sql: 'SELECT * FROM files WHERE path = ?', args: [filePath] });
        return result.rows[0] as unknown as FileRecord | null;
    }

    // ----------------------------------------------------------
    // Remove / cleanup
    // ----------------------------------------------------------

    public async removeFile(filePath: string): Promise<void> {
        await this.removeFileData(filePath);
    }

    /**
     * Remove many files by exact path.
     *
     * Calling removeFile() in a loop is correct but pathologically slow once the
     * vector index is large: every file costs its own write lock and its own
     * nine-statement transaction. Deleting in chunks amortizes both, which turns
     * a multi-hour prune into a couple of minutes.
     */
    public async removeFiles(
        filePaths: string[],
        onProgress?: (done: number) => void
    ): Promise<number> {
        if (!this.db || filePaths.length === 0) return 0;

        // Well under SQLite's variable limit, and small enough that a retry
        // after a transient failure does not redo much work.
        const CHUNK = 250;
        let done = 0;

        for (let i = 0; i < filePaths.length; i += CHUNK) {
            const chunk = filePaths.slice(i, i + CHUNK);
            const placeholders = chunk.map(() => '?').join(',');
            await this.withWriteLock(async () => {
                await coreWithRetry(
                    () => this.db!.batch([
                        { sql: `DELETE FROM headings WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM source_blocks WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM links WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM anchors WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM dependencies WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM hashtags WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM chunks WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM fts_content WHERE file_path IN (${placeholders})`, args: chunk },
                        { sql: `DELETE FROM files WHERE path IN (${placeholders})`, args: chunk }
                    ]),
                    { maxAttempts: 5, baseDelayMs: 100, operationName: 'removeFiles', isRetryable: coreIsTransientError }
                );
            });
            done += chunk.length;
            onProgress?.(done);
        }

        return done;
    }

    public async removeFilesByPattern(pattern: string): Promise<number> {
        if (!this.db) return 0;
        const result = await this.db.execute({
            sql: 'SELECT COUNT(*) as cnt FROM files WHERE path LIKE ?',
            args: [pattern]
        });
        const count = Number(result.rows[0]?.cnt ?? 0);
        if (count === 0) return 0;
        await this.withWriteLock(async () => {
            await coreWithRetry(
                () => this.db!.batch([
                    { sql: 'DELETE FROM headings WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM source_blocks WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM links WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM anchors WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM dependencies WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM hashtags WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM chunks WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM fts_content WHERE file_path LIKE ?', args: [pattern] },
                    { sql: 'DELETE FROM files WHERE path LIKE ?', args: [pattern] }
                ]),
                { maxAttempts: 5, baseDelayMs: 100, operationName: 'removeFilesByPattern', isRetryable: coreIsTransientError }
            );
        });
        return count;
    }

    protected async removeFileData(filePath: string): Promise<void> {
        if (!this.db) return;
        await this.withWriteLock(async () => {
            await coreWithRetry(
                () => this.db!.batch([
                    { sql: 'DELETE FROM headings WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM source_blocks WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM links WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM anchors WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM dependencies WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM hashtags WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM chunks WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM fts_content WHERE file_path = ?', args: [filePath] },
                    { sql: 'DELETE FROM files WHERE path = ?', args: [filePath] }
                ]),
                { maxAttempts: 5, baseDelayMs: 100, operationName: 'removeFileData', isRetryable: coreIsTransientError }
            );
        });
    }

    public async removeDeletedFiles(
        onProgress?: (status: { checked: number; total: number; deleted: number }) => void
    ): Promise<{ checked: number; deleted: number }> {
        const result = { checked: 0, deleted: 0 };
        if (!this.db) return result;

        const countResult = await this.db.execute('SELECT COUNT(*) as count FROM files');
        const total = Number((countResult.rows[0] as any).count);
        if (total === 0) return result;

        const pageSize = 100;
        let offset = 0;
        while (offset < total) {
            const pageResult = await this.db.execute({
                sql: 'SELECT path FROM files ORDER BY path LIMIT ? OFFSET ?',
                args: [pageSize, offset]
            });
            const files = pageResult.rows as unknown as { path: string }[];
            if (files.length === 0) break;
            for (const file of files) {
                result.checked++;
                if (!fs.existsSync(file.path)) {
                    await this.removeFileData(file.path);
                    result.deleted++;
                }
            }
            onProgress?.({ checked: result.checked, total, deleted: result.deleted });
            offset += pageSize;
            await new Promise(r => setTimeout(r, 10));
        }
        return result;
    }

    // ----------------------------------------------------------
    // Freshness checks
    // ----------------------------------------------------------

    public async validateFreshness(filePaths: string[]): Promise<string[]> {
        if (!this.db || filePaths.length === 0) return [];
        const stale: string[] = [];
        const placeholders = filePaths.map(() => '?').join(',');
        const result = await this.db.execute({
            sql: `SELECT path, mtime FROM files WHERE path IN (${placeholders})`,
            args: filePaths
        });
        const dbMtimes = new Map<string, number>();
        for (const row of result.rows) {
            dbMtimes.set(row.path as string, row.mtime as number);
        }
        for (const filePath of filePaths) {
            try {
                if (!fs.existsSync(filePath)) { stale.push(filePath); continue; }
                const stat = fs.statSync(filePath);
                const dbMtime = dbMtimes.get(filePath);
                if (dbMtime === undefined || stat.mtimeMs > dbMtime) stale.push(filePath);
            } catch {
                stale.push(filePath);
            }
        }
        return stale;
    }

    /**
     * Bring indexed org and markdown files up to date with the disk: re-index
     * the ones changed since they were indexed (e.g. synced from another
     * machine) and drop the ones deleted. Stats every indexed file in parallel, which
     * takes well under a second for tens of thousands of files.
     *
     * A file is dropped only when its directory still exists, so an unmounted
     * or not-yet-synced folder does not empty the index.
     */
    public async updateChangedOrgFiles(options?: {
        onProgress?: (current: number, total: number) => void;
    }): Promise<{ checked: number; reindexed: number; removed: number }> {
        const result = { checked: 0, reindexed: 0, removed: 0 };
        if (!this.db) return result;
        const rows = await this.db.execute(`SELECT path, mtime FROM files WHERE file_type IN ('org', 'md', 'excalidraw')`);
        const changed: string[] = [];
        const removed: string[] = [];
        const batchSize = 1000;
        for (let i = 0; i < rows.rows.length; i += batchSize) {
            await Promise.all(rows.rows.slice(i, i + batchSize).map(async row => {
                const filePath = row.path as string;
                try {
                    const stats = await fs.promises.stat(filePath);
                    if (stats.mtimeMs > (row.mtime as number)) changed.push(filePath);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT'
                        && fs.existsSync(path.dirname(filePath))) {
                        removed.push(filePath);
                    }
                }
            }));
        }
        result.checked = rows.rows.length;
        const total = changed.length + removed.length;
        let done = 0;
        for (const filePath of removed) {
            try {
                await this.removeFileData(filePath);
                result.removed++;
            } catch (error) {
                console.error(`[ScimaxDbCore] Error removing deleted file ${filePath}:`, error);
            }
            options?.onProgress?.(++done, total);
        }
        for (const filePath of changed) {
            try {
                await this.indexFile(filePath, { queueEmbeddings: true });
                result.reindexed++;
            } catch (error) {
                console.error(`[ScimaxDbCore] Error reindexing file ${filePath}:`, error);
            }
            options?.onProgress?.(++done, total);
        }
        return result;
    }

    public async reindexFiles(filePaths: string[], options?: {
        onProgress?: (current: number, total: number) => void;
    }): Promise<number> {
        let indexed = 0;
        for (let i = 0; i < filePaths.length; i++) {
            const filePath = filePaths[i];
            try {
                if (fs.existsSync(filePath)) {
                    await this.indexFile(filePath, { queueEmbeddings: true });
                    indexed++;
                } else {
                    await this.removeFileData(filePath);
                }
            } catch (error) {
                console.error(`[ScimaxDbCore] Error reindexing file ${filePath}:`, error);
            }
            options?.onProgress?.(i + 1, filePaths.length);
        }
        return indexed;
    }

    public async checkStaleFiles(options: {
        batchSize?: number;
        yieldMs?: number;
        maxReindex?: number;
        onProgress?: (status: { checked: number; total: number; reindexed: number }) => void;
        cancellationToken?: { cancelled: boolean };
    } = {}): Promise<{ checked: number; stale: number; deleted: number; reindexed: number }> {
        const {
            batchSize = 50,
            yieldMs = 50,
            maxReindex = 0,
            onProgress,
            cancellationToken
        } = options;
        const result = { checked: 0, stale: 0, deleted: 0, reindexed: 0 };
        if (!this.db) return result;

        const countResult = await this.db.execute('SELECT COUNT(*) as count FROM files');
        const total = Number((countResult.rows[0] as any).count);
        if (total === 0) return result;

        const pageSize = 100;
        let offset = 0;
        while (offset < total) {
            if (cancellationToken?.cancelled) break;
            if (maxReindex > 0 && result.reindexed >= maxReindex) break;

            const pageResult = await this.db.execute({
                sql: 'SELECT * FROM files ORDER BY path LIMIT ? OFFSET ?',
                args: [pageSize, offset]
            });
            const files = pageResult.rows as unknown as FileRecord[];
            if (files.length === 0) break;

            for (let i = 0; i < files.length; i++) {
                if (cancellationToken?.cancelled) break;
                if (maxReindex > 0 && result.reindexed >= maxReindex) break;
                const file = files[i];
                result.checked++;
                try {
                    if (!fs.existsSync(file.path)) {
                        await this.removeFileData(file.path);
                        result.deleted++;
                        continue;
                    }
                    const stats = fs.statSync(file.path);
                    if (stats.mtimeMs > file.mtime) {
                        result.stale++;
                        await this.indexFile(file.path, { queueEmbeddings: true });
                        result.reindexed++;
                        await new Promise(r => setTimeout(r, 100));
                    }
                } catch (error) {
                    console.error(`[ScimaxDbCore] Error checking file staleness: ${file.path}`, error);
                }
                if (i > 0 && i % batchSize === 0) {
                    await new Promise(r => setTimeout(r, yieldMs));
                }
            }
            onProgress?.({ checked: result.checked, total, reindexed: result.reindexed });
            offset += pageSize;
            await new Promise(r => setTimeout(r, yieldMs));
        }
        return result;
    }

    // ----------------------------------------------------------
    // Scope clause
    // ----------------------------------------------------------

    private getScopeClause(pathColumn: string = 'file_path'): { sql: string; args: any[] } {
        if (this.searchScope.type === 'directory' && this.searchScope.path) {
            return { sql: ` AND ${pathColumn} LIKE ?`, args: [`${this.searchScope.path}%`] };
        }
        return { sql: '', args: [] };
    }

    // ----------------------------------------------------------
    // Search / query methods
    // ----------------------------------------------------------

    public async searchFullText(query: string, options?: { limit?: number }): Promise<SearchResult[]> {
        if (!this.db) return [];
        const limit = options?.limit || 100;
        const scope = this.getScopeClause('file_path');
        const run = (match: string) => this.db!.execute({
            sql: `SELECT file_path, title,
                         snippet(fts_content, 2, '<mark>', '</mark>', '...', 32) as snippet,
                         bm25(fts_content) as score
                  FROM fts_content
                  WHERE fts_content MATCH ?${scope.sql}
                  ORDER BY score
                  LIMIT ?`,
            args: [match, ...scope.args, limit]
        });
        const normalized = normalizeFtsQuery(query);
        if (!normalized) return [];
        let result;
        try {
            result = await run(normalized);
        } catch (error) {
            // Still not valid FTS5 (e.g. half-typed NEAR): search the words as text.
            if (!/fts5|no such column/i.test(String(error))) throw error;
            const literal = literalFtsQuery(query);
            if (!literal) return [];
            result = await run(literal);
        }
        return result.rows.map(row => ({
            type: 'content' as const,
            file_path: row.file_path as string,
            line_number: 1,
            preview: row.snippet as string,
            score: Math.abs(row.score as number)
        }));
    }

    public async searchSemantic(query: string, options?: { limit?: number }): Promise<SearchResult[]> {
        if (!this.db || !this.embeddingService || !this.vectorSearchSupported) return [];
        try {
            const limit = options?.limit || 20;
            const queryEmbedding = await this.embeddingService.embed(query);
            const scope = this.getScopeClause('c.file_path');
            const vectorStr = `[${queryEmbedding.join(',')}]`;
            const result = await this.db.execute({
                sql: `SELECT c.file_path, c.content, c.line_start, c.line_end,
                             vector_distance_cos(c.embedding, vector32(?)) as distance
                      FROM chunks c
                      WHERE c.embedding IS NOT NULL${scope.sql}
                      ORDER BY distance ASC
                      LIMIT ?`,
                args: [vectorStr, ...scope.args, limit]
            });
            return result.rows.map(row => ({
                type: 'semantic' as const,
                file_path: row.file_path as string,
                line_number: row.line_start as number,
                preview: (row.content as string).slice(0, 200),
                score: 1 - (row.distance as number),
                distance: row.distance as number
            }));
        } catch (error: any) {
            console.error('[ScimaxDbCore] Semantic search failed:', error);
            return [];
        }
    }

    public async searchHybrid(query: string, options?: {
        limit?: number;
        ftsWeight?: number;
        vectorWeight?: number;
    }): Promise<SearchResult[]> {
        const limit = options?.limit || 20;
        const ftsWeight = options?.ftsWeight || 0.5;
        const vectorWeight = options?.vectorWeight || 0.5;
        const [ftsResults, vectorResults] = await Promise.all([
            this.searchFullText(query, { limit: limit * 2 }),
            this.embeddingService ? this.searchSemantic(query, { limit: limit * 2 }) : []
        ]);
        const scoreMap = new Map<string, { result: SearchResult; rrf: number }>();
        ftsResults.forEach((result, idx) => {
            const key = `${result.file_path}:${result.line_number}`;
            scoreMap.set(key, { result, rrf: ftsWeight / (idx + 1) });
        });
        vectorResults.forEach((result, idx) => {
            const key = `${result.file_path}:${result.line_number}`;
            const rrf = vectorWeight / (idx + 1);
            const existing = scoreMap.get(key);
            if (existing) { existing.rrf += rrf; } else { scoreMap.set(key, { result, rrf }); }
        });
        return Array.from(scoreMap.values())
            .sort((a, b) => b.rrf - a.rrf)
            .slice(0, limit)
            .map(item => ({ ...item.result, score: item.rrf }));
    }

    public async searchHeadings(query: string, options?: {
        todoState?: string;
        tag?: string;
        limit?: number;
    }): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const limit = options?.limit || 100;
        const scope = this.getScopeClause();
        let sql = `SELECT * FROM headings WHERE 1=1${scope.sql}`;
        const args: any[] = [...scope.args];
        if (query) { sql += ' AND title LIKE ?'; args.push(`%${query}%`); }
        if (options?.todoState) { sql += ' AND todo_state = ?'; args.push(options.todoState); }
        if (options?.tag) { sql += ' AND (tags LIKE ? OR inherited_tags LIKE ?)'; args.push(`%"${options.tag}"%`, `%"${options.tag}"%`); }
        sql += ' ORDER BY file_path, line_number LIMIT ?';
        args.push(limit);
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Ivy-style heading search for interactive pickers: the query is split on
     * whitespace and every term must appear (case-insensitive substring) in the
     * heading's title, TODO state, tags, or file path. Runs in SQL so the whole
     * index is searched rather than a preloaded slice. Results come from the
     * most recently modified files first; an empty query returns those files'
     * headings.
     */
    public async searchHeadingsByTerms(query: string, options?: { limit?: number }): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const limit = options?.limit || 200;
        const scope = this.getScopeClause('h.file_path');
        const terms = query.split(/\s+/).filter(t => t.length > 0);
        const haystack = `(h.title || ' ' || COALESCE(h.todo_state, '') || ' ' || COALESCE(h.tags, '') || ' ' || h.file_path)`;
        let sql = `SELECT h.* FROM headings h JOIN files f ON f.id = h.file_id WHERE 1=1${scope.sql}`;
        const args: any[] = [...scope.args];
        for (const term of terms) {
            sql += ` AND ${haystack} LIKE ? ESCAPE '\\'`;
            args.push(`%${term.replace(/[\\%_]/g, c => '\\' + c)}%`);
        }
        sql += ' ORDER BY f.mtime DESC, h.file_path, h.line_number LIMIT ?';
        args.push(limit);
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Headings for the search view: every whitespace-separated term must be
     * in the title (case-insensitive), the heading must carry each required
     * tag and none of the excluded ones (own or inherited), and have each
     * property filter: `{ key }` for the property being set, `{ key, value }`
     * for its value containing `value` (both case-insensitive). With no terms
     * and no filters it returns nothing, rather than the whole index.
     */
    public async searchHeadingsFiltered(filter: {
        terms?: string[];
        requiredTags?: string[];
        excludedTags?: string[];
        properties?: Array<{ key: string; value?: string }>;
        /** One of these states; '@open' and '@done' stand for any open or done state */
        todoStates?: string[];
        /** None of these states ('@open' and '@done' work here too) */
        excludedTodoStates?: string[];
        /** States that count as done besides those a file's #+TODO line marks done */
        doneStates?: string[];
        limit?: number;
    }): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const terms = (filter.terms ?? []).filter(t => t.length > 0);
        const required = filter.requiredTags ?? [];
        const excluded = filter.excludedTags ?? [];
        const props = filter.properties ?? [];
        const todoIn = filter.todoStates ?? [];
        const todoOut = filter.excludedTodoStates ?? [];
        if (!terms.length && !required.length && !props.length && !todoIn.length) return [];
        const doneStates = filter.doneStates ?? DEFAULT_DONE_STATES;
        const esc = (s: string) => s.replace(/[\\%_]/g, c => '\\' + c);
        const scope = this.getScopeClause('h.file_path');
        let sql = `SELECT h.* FROM headings h JOIN files f ON f.id = h.file_id WHERE 1=1${scope.sql}`;
        const args: any[] = [...scope.args];
        for (const term of terms) {
            sql += ` AND h.title LIKE ? ESCAPE '\\'`;
            args.push(`%${esc(term)}%`);
        }
        const tagClause = `(h.tags LIKE ? ESCAPE '\\' OR h.inherited_tags LIKE ? ESCAPE '\\')`;
        for (const tag of required) {
            sql += ` AND ${tagClause}`;
            args.push(`%"${esc(tag)}"%`, `%"${esc(tag)}"%`);
        }
        for (const tag of excluded) {
            sql += ` AND NOT ${tagClause}`;
            args.push(`%"${esc(tag)}"%`, `%"${esc(tag)}"%`);
        }
        for (const p of props) {
            sql += ` AND json_valid(h.properties) AND EXISTS (SELECT 1 FROM json_each(h.properties) p
                     WHERE upper(p.key) = upper(?)${p.value ? ` AND lower(p.value) LIKE ? ESCAPE '\\'` : ''})`;
            args.push(p.key);
            if (p.value) args.push(`%${esc(p.value.toLowerCase())}%`);
        }
        // COALESCE so a heading with no state is "not X" rather than unknown.
        const doneList = doneStates.length ? doneStates.map(() => '?').join(', ') : `''`;
        const isDone = `(h.todo_type = 'done' OR h.todo_state IN (${doneList}))`;
        const stateClause = (state: string): string => {
            if (state === '@done') { args.push(...doneStates); return `COALESCE(${isDone}, 0)`; }
            if (state === '@open') { args.push(...doneStates); return `COALESCE(h.todo_state IS NOT NULL AND NOT ${isDone}, 0)`; }
            args.push(state);
            return `COALESCE(h.todo_state = ?, 0)`;
        };
        if (todoIn.length) sql += ` AND (${todoIn.map(stateClause).join(' OR ')})`;
        for (const state of todoOut) sql += ` AND NOT ${stateClause(state)}`;
        sql += ' ORDER BY f.mtime DESC, h.file_path, h.line_number LIMIT ?';
        args.push(filter.limit ?? 500);
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Every heading in one file, in document order. Task tooling needs the
     * full outline (not just matches) to reconstruct parent/child structure,
     * which is how `:ORDERED:` sequencing is derived.
     */
    public async getHeadingsInFile(filePath: string): Promise<HeadingRecord[]> {
        if (!this.db || !filePath) return [];
        const result = await this.db.execute({
            sql: 'SELECT * FROM headings WHERE file_path = ? ORDER BY line_number',
            args: [filePath],
        });
        return result.rows as unknown as HeadingRecord[];
    }

    public async searchByProperty(propertyName: string, value?: string): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause();
        const sql = `SELECT * FROM headings WHERE properties LIKE ?${scope.sql}`;
        const args: any[] = value
            ? [`%"${propertyName}":"${value}%`, ...scope.args]
            : [`%"${propertyName}"%`, ...scope.args];
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Resolve a heading by its `:ID:` property. IDs live inside the
     * `properties` JSON blob; the value-anchored LIKE pattern is correct here
     * because a heading has exactly one ID. Returns the first match (IDs are
     * expected to be unique across the workspace).
     */
    public async getHeadingById(id: string): Promise<HeadingRecord | null> {
        if (!this.db || !id) return null;
        const scope = this.getScopeClause();
        // ID stored as either "ID" (uppercase, the org convention) or "id".
        const sql = `SELECT * FROM headings
                     WHERE (properties LIKE ? OR properties LIKE ?)${scope.sql}
                     ORDER BY file_path, line_number LIMIT 1`;
        const args: any[] = [`%"ID":"${id}"%`, `%"id":"${id}"%`, ...scope.args];
        const result = await this.db.execute({ sql, args });
        return (result.rows[0] as unknown as HeadingRecord) ?? null;
    }

    /**
     * Edges pointing AT this id — i.e. headings that depend on (are blocked by)
     * the heading with this id. Powers the trigger ("what's next") logic and the
     * "blocks →" side of the dependency tree.
     */
    public async getDependents(toId: string): Promise<DependencyRecord[]> {
        if (!this.db || !toId) return [];
        const scope = this.getScopeClause();
        const sql = `SELECT * FROM dependencies WHERE to_id = ?${scope.sql}`;
        const result = await this.db.execute({ sql, args: [toId, ...scope.args] });
        return result.rows as unknown as DependencyRecord[];
    }

    /**
     * Edges originating FROM this id — i.e. the ids this heading depends on.
     * Powers the "depends on →" side of the dependency tree and cycle detection.
     */
    public async getDependencies(fromId: string): Promise<DependencyRecord[]> {
        if (!this.db || !fromId) return [];
        const scope = this.getScopeClause();
        const sql = `SELECT * FROM dependencies WHERE from_id = ?${scope.sql}`;
        const result = await this.db.execute({ sql, args: [fromId, ...scope.args] });
        return result.rows as unknown as DependencyRecord[];
    }

    /** All dependency edges in scope (used for workspace-wide cycle detection). */
    public async getAllDependencies(): Promise<DependencyRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause();
        const sql = `SELECT * FROM dependencies WHERE 1=1${scope.sql}`;
        const result = await this.db.execute({ sql, args: [...scope.args] });
        return result.rows as unknown as DependencyRecord[];
    }

    public async searchSourceBlocks(language?: string, query?: string): Promise<SourceBlockRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause();
        let sql = `SELECT * FROM source_blocks WHERE 1=1${scope.sql}`;
        const args: any[] = [...scope.args];
        if (language) { sql += ' AND language = ?'; args.push(language.toLowerCase()); }
        if (query) { sql += ' AND content LIKE ?'; args.push(`%${query}%`); }
        sql += ' LIMIT 100';
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as SourceBlockRecord[];
    }

    public async getAgenda(options?: {
        before?: string;
        includeUnscheduled?: boolean;
        requireTodoState?: boolean;
        doneStates?: string[];
    }): Promise<AgendaItem[]> {
        if (!this.db) return [];

        const items: AgendaItem[] = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let beforeDate: Date | undefined;
        if (options?.before) {
            beforeDate = this.parseRelativeDate(options.before);
        }

        const scope = this.getScopeClause();
        const requireTodo = options?.requireTodoState ?? true;
        // A heading is done if the indexer classified its keyword as done using
        // the file's own #+TODO line, or if the keyword is in doneStates.
        const doneStates = options?.doneStates ?? DEFAULT_DONE_STATES;
        const doneList = doneStates.map(s => `'${s.replace(/'/g, "''")}'`).join(', ');
        const notDone = `todo_type IS NOT 'done' AND (todo_state IS NULL OR todo_state NOT IN (${doneList}))`;
        const todoStateCondition = requireTodo
            ? `AND todo_state IS NOT NULL AND ${notDone}`
            : `AND ${notDone}`;

        const deadlines = await this.db.execute({
            sql: `SELECT * FROM headings WHERE deadline IS NOT NULL ${todoStateCondition} ${scope.sql}`,
            args: scope.args
        });
        for (const row of deadlines.rows) {
            const heading = row as unknown as HeadingRecord;
            const deadlineDate = parseLocalYmd(heading.deadline!.split(' ')[0]);
            const daysUntil = Math.floor((deadlineDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            // A warning period (`-2w`) brings a later deadline into the window.
            const showFrom = warningStart(deadlineDate, parseWarning(heading.deadline!));
            if (!beforeDate || showFrom <= beforeDate) {
                items.push({ type: 'deadline', heading, date: heading.deadline!, days_until: daysUntil, overdue: daysUntil < 0 });
            }
        }

        const scheduled = await this.db.execute({
            sql: `SELECT * FROM headings WHERE scheduled IS NOT NULL ${todoStateCondition} ${scope.sql}`,
            args: scope.args
        });
        for (const row of scheduled.rows) {
            const heading = row as unknown as HeadingRecord;
            const scheduledDate = parseLocalYmd(heading.scheduled!.split(' ')[0]);
            const daysUntil = Math.floor((scheduledDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            if (!beforeDate || scheduledDate <= beforeDate) {
                items.push({ type: 'scheduled', heading, date: heading.scheduled!, days_until: daysUntil, overdue: daysUntil < 0 });
            }
        }

        if (options?.includeUnscheduled) {
            const todos = await this.db.execute({
                sql: `SELECT * FROM headings WHERE todo_state IS NOT NULL AND ${notDone} AND deadline IS NULL AND scheduled IS NULL ${scope.sql}`,
                args: scope.args
            });
            for (const row of todos.rows) {
                items.push({ type: 'todo', heading: row as unknown as HeadingRecord });
            }
        }

        items.sort((a, b) => {
            if (a.overdue && !b.overdue) return -1;
            if (!a.overdue && b.overdue) return 1;
            if (a.days_until !== undefined && b.days_until !== undefined) return a.days_until - b.days_until;
            return 0;
        });

        return items;
    }

    private parseRelativeDate(dateStr: string): Date {
        const date = new Date();
        if (dateStr.startsWith('+')) {
            const match = dateStr.match(/\+(\d+)([dwmy])/);
            if (match) {
                const amount = parseInt(match[1]);
                const unit = match[2];
                switch (unit) {
                    case 'd': date.setDate(date.getDate() + amount); break;
                    case 'w': date.setDate(date.getDate() + amount * 7); break;
                    case 'm': date.setMonth(date.getMonth() + amount); break;
                    case 'y': date.setFullYear(date.getFullYear() + amount); break;
                }
            }
        } else {
            return new Date(dateStr);
        }
        return date;
    }

    public async getTodos(state?: string): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause();
        let sql = `SELECT * FROM headings WHERE todo_state IS NOT NULL${scope.sql}`;
        const args: any[] = [...scope.args];
        if (state) { sql += ' AND todo_state = ?'; args.push(state); }
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Candidate headings for an agenda match string. The filter is only a
     * prefilter: the caller still evaluates the full match on each row.
     * Required tags count inherited tags unless inheritTags is false.
     */
    public async getHeadingsMatching(filter: {
        requiredTags?: string[];
        todoStates?: string[];
        requireTodo?: boolean;
        excludeDone?: boolean;
        level?: number;
        inheritTags?: boolean;
        doneStates?: string[];
        /** Only these files */
        files?: string[];
        /** Only files under these directories */
        directories?: string[];
        limit?: number;
    } = {}): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause();
        const within = pathRestriction('file_path', filter.files, filter.directories);
        let sql = `SELECT * FROM headings WHERE 1=1${scope.sql}${within.sql}`;
        const args: any[] = [...scope.args, ...within.args];
        for (const tag of filter.requiredTags ?? []) {
            const pattern = `%"${tag.replace(/[\\%_]/g, c => '\\' + c)}"%`;
            if (filter.inheritTags === false) {
                sql += ` AND tags LIKE ? ESCAPE '\\'`;
                args.push(pattern);
            } else {
                sql += ` AND (tags LIKE ? ESCAPE '\\' OR inherited_tags LIKE ? ESCAPE '\\')`;
                args.push(pattern, pattern);
            }
        }
        if (filter.todoStates?.length) {
            sql += ` AND todo_state IN (${filter.todoStates.map(() => '?').join(', ')})`;
            args.push(...filter.todoStates);
        } else if (filter.requireTodo) {
            sql += ' AND todo_state IS NOT NULL';
        }
        if (filter.excludeDone) {
            const doneStates = filter.doneStates ?? DEFAULT_DONE_STATES;
            sql += ` AND todo_type IS NOT 'done' AND (todo_state IS NULL OR todo_state NOT IN (${doneStates.map(() => '?').join(', ')}))`;
            args.push(...doneStates);
        }
        if (filter.level !== undefined) {
            sql += ' AND level = ?';
            args.push(filter.level);
        }
        sql += ' ORDER BY file_path, line_number LIMIT ?';
        args.push(filter.limit ?? 5000);
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Headings of files whose text contains every word (case-insensitive):
     * the candidate set for an agenda search block, which then checks each
     * entry's own text.
     */
    public async getHeadingsInFilesContaining(
        words: string[],
        options?: { files?: string[]; directories?: string[]; limit?: number }
    ): Promise<HeadingRecord[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause('h.file_path');
        const within = pathRestriction('h.file_path', options?.files, options?.directories);
        let sql = `SELECT h.* FROM headings h WHERE h.file_path IN (SELECT file_path FROM fts_content WHERE 1=1`;
        const args: any[] = [];
        for (const word of words) {
            sql += ` AND lower(content) LIKE ? ESCAPE '\\'`;
            args.push(`%${word.toLowerCase().replace(/[\\%_]/g, c => '\\' + c)}%`);
        }
        sql += `)${scope.sql}${within.sql} ORDER BY h.file_path, h.line_number LIMIT ?`;
        args.push(...scope.args, ...within.args, options?.limit ?? 5000);
        const result = await this.db.execute({ sql, args });
        return result.rows as unknown as HeadingRecord[];
    }

    /**
     * Every heading tag (the `:tag:` kind, not #hashtags) in scope, with how
     * many headings carry it. Sorted by tag, case-insensitively, so spelling
     * variants like groupmeeting/groupmeetings sit next to each other.
     */
    public async getAllTags(): Promise<{ tag: string; count: number }[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause('h.file_path');
        const result = await this.db.execute({
            sql: `SELECT t.value AS tag, COUNT(*) AS count
                  FROM headings h, json_each(h.tags) t
                  WHERE h.tags IS NOT NULL AND h.tags != '[]'${scope.sql}
                  GROUP BY t.value
                  ORDER BY t.value COLLATE NOCASE`,
            args: scope.args
        });
        return result.rows.map(r => ({ tag: r.tag as string, count: Number(r.count) }));
    }

    /** Distinct heading property names (the keys of each `properties` drawer) across the index. */
    public async getAllPropertyNames(): Promise<string[]> {
        if (!this.db) return [];
        const scope = this.getScopeClause('h.file_path');
        const result = await this.db.execute({
            sql: `SELECT DISTINCT p.key AS name
                  FROM headings h, json_each(h.properties) p
                  WHERE h.properties IS NOT NULL AND h.properties != '{}'
                    AND json_valid(h.properties)${scope.sql}
                  ORDER BY p.key COLLATE NOCASE`,
            args: scope.args
        });
        return result.rows.map(r => r.name as string);
    }

    /** Each TODO state in the index, how many headings have it, and whether it is done there. */
    public async getTodoStateCounts(): Promise<Array<{ state: string; count: number; done: boolean }>> {
        if (!this.db) return [];
        const result = await this.db.execute(`SELECT todo_state AS state, COUNT(*) AS count,
            MAX(todo_type = 'done') AS done FROM headings WHERE todo_state IS NOT NULL
            GROUP BY todo_state ORDER BY count DESC`);
        return result.rows.map(r => ({ state: String(r.state), count: Number(r.count), done: Number(r.done) === 1 }));
    }

    public async getAllTodoStates(): Promise<string[]> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT DISTINCT todo_state FROM headings WHERE todo_state IS NOT NULL ORDER BY todo_state');
        return result.rows.map(r => r.todo_state as string);
    }

    public async getAllLanguages(): Promise<string[]> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT DISTINCT language FROM source_blocks ORDER BY language');
        return result.rows.map(r => r.language as string);
    }

    public async getAllHashtags(): Promise<string[]> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT DISTINCT tag FROM hashtags ORDER BY tag');
        return result.rows.map(r => r.tag as string);
    }

    public async findByHashtag(tag: string): Promise<string[]> {
        if (!this.db) return [];
        const result = await this.db.execute({
            sql: 'SELECT DISTINCT file_path FROM hashtags WHERE tag = ?',
            args: [tag.toLowerCase()]
        });
        return result.rows.map(r => r.file_path as string);
    }

    /**
     * Indexed files whose stored text contains `text` (ignoring case), plus
     * every file whose stored text was truncated (over 100,000 characters),
     * since those may contain it past the cut. A plain substring test, so
     * keys with `-` and `:` match exactly, unlike an FTS MATCH.
     */
    public async findFilesContaining(text: string): Promise<string[]> {
        if (!this.db || !text) return [];
        const result = await this.db.execute({
            sql: `SELECT file_path FROM fts_content
                  WHERE instr(lower(content), lower(?)) > 0 OR length(content) > 100000`,
            args: [text]
        });
        return result.rows.map(r => r.file_path as string);
    }

    public async getFiles(): Promise<FileRecord[]> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT * FROM files ORDER BY indexed_at DESC');
        return result.rows as unknown as FileRecord[];
    }

    /**
     * Return files sorted by mtime (most recently modified first).
     */
    public async getRecentFiles(limit = 50): Promise<FileRecord[]> {
        if (!this.db) return [];
        const result = await this.db.execute({
            sql: `SELECT * FROM files
                  ORDER BY mtime DESC
                  LIMIT ?`,
            args: [limit]
        });
        return result.rows as unknown as FileRecord[];
    }

    public async getStats(): Promise<DbStats> {
        if (!this.db) return {
            files: 0, headings: 0, blocks: 0, chunks: 0,
            has_embeddings: false, vector_search_supported: false,
            vector_search_error: null, by_type: { org: 0, md: 0 }
        };

        const [files, headings, blocks, chunks, embeddings, orgFiles, mdFiles] = await this.executeResilient(
            () => Promise.all([
                this.db!.execute('SELECT COUNT(*) as count FROM files'),
                this.db!.execute('SELECT COUNT(*) as count FROM headings'),
                this.db!.execute('SELECT COUNT(*) as count FROM source_blocks'),
                this.db!.execute('SELECT COUNT(*) as count FROM chunks'),
                // EXISTS stops at the first embedding; COUNT read every vector (~10 s on a large DB).
                this.db!.execute('SELECT EXISTS(SELECT 1 FROM chunks WHERE embedding IS NOT NULL) as count'),
                this.db!.execute("SELECT COUNT(*) as count FROM files WHERE file_type = 'org'"),
                this.db!.execute("SELECT COUNT(*) as count FROM files WHERE file_type = 'md'")
            ]),
            'getStats'
        );

        const lastFile = await this.queryResilient('SELECT MAX(indexed_at) as last FROM files', [], 'getStats:lastFile');

        let databaseSize: number | undefined;
        try {
            const stat = await fs.promises.stat(this.options.dbPath);
            databaseSize = stat.size;
        } catch {
            databaseSize = undefined;
        }

        return {
            files: files.rows[0].count as number,
            headings: headings.rows[0].count as number,
            blocks: blocks.rows[0].count as number,
            chunks: chunks.rows[0].count as number,
            has_embeddings: (embeddings.rows[0].count as number) > 0,
            vector_search_supported: this.vectorSearchSupported,
            vector_search_error: this.vectorSearchError,
            last_indexed: lastFile.rows[0].last as number | undefined,
            by_type: {
                org: orgFiles.rows[0].count as number,
                md: mdFiles.rows[0].count as number
            },
            database_size: databaseSize
        };
    }

    public async getSchemaInfo(): Promise<{
        currentVersion: number;
        latestVersion: number;
        history: Array<{ version: number; applied_at: number; description: string }>;
    }> {
        if (!this.db) {
            return { currentVersion: 0, latestVersion: coreGetLatestVersion(), history: [] };
        }
        // Use inline migration runner for reading
        let currentVersion = 0;
        let history: Array<{ version: number; applied_at: number; description: string }> = [];
        try {
            const r = await this.db.execute('SELECT MAX(version) as version FROM schema_version');
            currentVersion = (r.rows[0]?.version as number) || 0;
        } catch { /* empty */ }
        try {
            const r = await this.db.execute('SELECT version, applied_at, description FROM schema_version ORDER BY version');
            history = r.rows.map(row => ({
                version: row.version as number,
                applied_at: row.applied_at as number,
                description: row.description as string
            }));
        } catch { /* empty */ }
        return { currentVersion, latestVersion: coreGetLatestVersion(), history };
    }

    public async clear(): Promise<void> {
        if (!this.db) return;
        await this.withWriteLock(async () => {
            await this.db!.batch([
                'DELETE FROM chunks',
                'DELETE FROM fts_content',
                'DELETE FROM hashtags',
                'DELETE FROM anchors',
                'DELETE FROM links',
                'DELETE FROM source_blocks',
                'DELETE FROM headings',
                'DELETE FROM files'
            ]);
        });
    }

    /**
     * Remove files that no longer exist and VACUUM. Returns what was done and the file size before and after.
     */
    public async optimize(): Promise<OptimizeResult> {
        const result: OptimizeResult = { removedFiles: 0 };
        if (!this.db) return result;
        result.sizeBefore = await this.fileSize();
        const files = await this.getFiles();
        for (const file of files) {
            if (!fs.existsSync(file.path)) {
                await this.removeFileData(file.path);
                result.removedFiles++;
            }
        }
        await this.db.execute('VACUUM');
        result.sizeAfter = await this.fileSize();
        return result;
    }

    private async fileSize(): Promise<number | undefined> {
        try {
            return (await fs.promises.stat(this.options.dbPath)).size;
        } catch {
            return undefined;
        }
    }

    public async verify(): Promise<{
        ok: boolean;
        issues: string[];
        stats: { files: number; missingFiles: number; staleFiles: number; orphanedHeadings: number; orphanedBlocks: number };
    }> {
        if (!this.db) throw new Error('Database not initialized');
        const issues: string[] = [];
        const stats = { files: 0, missingFiles: 0, staleFiles: 0, orphanedHeadings: 0, orphanedBlocks: 0 };

        const filesResult = await this.db.execute('SELECT * FROM files');
        stats.files = filesResult.rows.length;
        for (const row of filesResult.rows) {
            const filePath = row.path as string;
            const mtime = row.mtime as number;
            if (!fs.existsSync(filePath)) {
                stats.missingFiles++;
                issues.push(`Missing file: ${filePath}`);
            } else {
                try {
                    const stat = fs.statSync(filePath);
                    if (stat.mtimeMs > mtime) { stats.staleFiles++; issues.push(`Stale file (needs reindex): ${filePath}`); }
                } catch (e) {
                    issues.push(`Cannot stat file: ${filePath}`);
                }
            }
        }

        const orphanedHeadingsResult = await this.db.execute(`SELECT COUNT(*) as count FROM headings h LEFT JOIN files f ON h.file_id = f.id WHERE f.id IS NULL`);
        stats.orphanedHeadings = orphanedHeadingsResult.rows[0].count as number;
        if (stats.orphanedHeadings > 0) issues.push(`${stats.orphanedHeadings} orphaned heading records`);

        const orphanedBlocksResult = await this.db.execute(`SELECT COUNT(*) as count FROM source_blocks sb LEFT JOIN files f ON sb.file_id = f.id WHERE f.id IS NULL`);
        stats.orphanedBlocks = orphanedBlocksResult.rows[0].count as number;
        if (stats.orphanedBlocks > 0) issues.push(`${stats.orphanedBlocks} orphaned source block records`);

        return { ok: issues.length === 0, issues, stats };
    }

    // ----------------------------------------------------------
    // Project management
    // ----------------------------------------------------------

    public async addProject(
        projectPath: string,
        name?: string,
        type: 'git' | 'projectile' | 'manual' = 'manual'
    ): Promise<ProjectRecord | null> {
        if (!this.db) return null;
        const normalizedPath = path.resolve(projectPath);
        const projectName = name || path.basename(normalizedPath);
        let projectType = type;
        if (type === 'manual') {
            if (fs.existsSync(path.join(normalizedPath, '.git'))) projectType = 'git';
            else if (fs.existsSync(path.join(normalizedPath, '.projectile'))) projectType = 'projectile';
        }
        try {
            await this.db.execute({
                sql: `INSERT OR REPLACE INTO projects (path, name, type, last_opened, created_at)
                      VALUES (?, ?, ?, ?, COALESCE(
                          (SELECT created_at FROM projects WHERE path = ?),
                          strftime('%s', 'now') * 1000
                      ))`,
                args: [normalizedPath, projectName, projectType, Date.now(), normalizedPath]
            });
            return await this.getProjectByPath(normalizedPath);
        } catch (error) {
            console.error(`[ScimaxDbCore] Failed to add project: ${projectPath}`, error);
            return null;
        }
    }

    public async getProjects(): Promise<ProjectRecord[]> {
        if (!this.db) return [];
        const result = await this.db.execute('SELECT * FROM projects ORDER BY last_opened DESC NULLS LAST, created_at DESC');
        return result.rows as unknown as ProjectRecord[];
    }

    public async getProjectByPath(projectPath: string): Promise<ProjectRecord | null> {
        if (!this.db) return null;
        const normalizedPath = path.resolve(projectPath);
        const result = await this.db.execute({ sql: 'SELECT * FROM projects WHERE path = ?', args: [normalizedPath] });
        return result.rows[0] as unknown as ProjectRecord | null;
    }

    public async removeProject(projectPath: string): Promise<void> {
        if (!this.db) return;
        const normalizedPath = path.resolve(projectPath);
        await this.withWriteLock(async () => {
            await this.db!.batch([
                { sql: 'UPDATE files SET project_id = NULL WHERE project_id = (SELECT id FROM projects WHERE path = ?)', args: [normalizedPath] },
                { sql: 'DELETE FROM projects WHERE path = ?', args: [normalizedPath] }
            ]);
        });
    }

    public async touchProject(projectPath: string): Promise<void> {
        if (!this.db) return;
        const normalizedPath = path.resolve(projectPath);
        await this.db.execute({ sql: 'UPDATE projects SET last_opened = ? WHERE path = ?', args: [Date.now(), normalizedPath] });
    }

    public async getProjectForFile(filePath: string): Promise<ProjectRecord | null> {
        if (!this.db) return null;
        const normalizedFilePath = path.resolve(filePath);
        const projects = await this.getProjects();
        let bestMatch: ProjectRecord | null = null;
        let bestMatchLength = 0;
        for (const project of projects) {
            if (normalizedFilePath.startsWith(project.path + path.sep)) {
                if (project.path.length > bestMatchLength) {
                    bestMatch = project;
                    bestMatchLength = project.path.length;
                }
            }
        }
        return bestMatch;
    }

    public async getFilesInProject(projectId: number): Promise<FileRecord[]> {
        if (!this.db) return [];
        const result = await this.db.execute({ sql: 'SELECT * FROM files WHERE project_id = ? ORDER BY path', args: [projectId] });
        return result.rows as unknown as FileRecord[];
    }

    public async setFileProject(filePath: string, projectId: number | null): Promise<void> {
        if (!this.db) return;
        await this.db.execute({ sql: 'UPDATE files SET project_id = ? WHERE path = ?', args: [projectId, filePath] });
    }

    public async autoAssociateFilesWithProjects(): Promise<number> {
        if (!this.db) return 0;
        const files = await this.getFiles();
        const projects = await this.getProjects();
        let updated = 0;
        for (const file of files) {
            let bestMatch: ProjectRecord | null = null;
            let bestMatchLength = 0;
            for (const project of projects) {
                if (file.path.startsWith(project.path + path.sep) && project.path.length > bestMatchLength) {
                    bestMatch = project;
                    bestMatchLength = project.path.length;
                }
            }
            if (bestMatch) {
                await this.setFileProject(file.path, bestMatch.id);
                updated++;
            }
        }
        return updated;
    }

    public async scanForProjects(directory: string, maxDepth: number = 2): Promise<number> {
        if (!this.db) return 0;
        let found = 0;
        const scannedDirs = new Set<string>();
        const scan = async (dir: string, depth: number): Promise<void> => {
            if (depth > maxDepth || scannedDirs.has(dir)) return;
            scannedDirs.add(dir);
            try {
                const entries = fs.readdirSync(dir, { withFileTypes: true });
                const hasGit = entries.some(e => e.isDirectory() && e.name === '.git');
                const hasProjectile = entries.some(e => e.isFile() && e.name === '.projectile');
                if (hasGit || hasProjectile) {
                    const t = hasGit ? 'git' : 'projectile';
                    const project = await this.addProject(dir, undefined, t);
                    if (project) { found++; return; }
                }
                for (const entry of entries) {
                    if (!entry.isDirectory()) continue;
                    if (entry.name.startsWith('.')) continue;
                    if (['node_modules', 'dist', 'build', 'out', '__pycache__'].includes(entry.name)) continue;
                    await scan(path.join(dir, entry.name), depth + 1);
                }
            } catch { /* permission errors */ }
        };
        await scan(directory, 0);
        return found;
    }

    public async cleanupProjects(): Promise<number> {
        if (!this.db) return 0;
        const projects = await this.getProjects();
        let removed = 0;
        for (const project of projects) {
            if (!fs.existsSync(project.path)) {
                await this.removeProject(project.path);
                removed++;
            }
        }
        return removed;
    }
}
