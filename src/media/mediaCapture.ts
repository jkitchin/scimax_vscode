/**
 * Bringing photos, recordings and other files into a notebook: from the
 * clipboard, by drag and drop, or from a phone "inbox" folder that an iOS
 * Shortcut saves into (via iCloud Drive or any synced folder).
 *
 * This file is the pure part (no VS Code): what kind a file is, how inbox
 * files group into captures, what a capture's sidecar JSON says, what a
 * copied file is named, and the org or Markdown text that links it.
 *
 * A capture is the files in the inbox that share a name stem: a photo or
 * recording (the primary file), optional `stem.json` metadata from the
 * "Lab photo" Shortcut (caption, scanned item IDs) and an optional
 * `stem.txt` (a transcript, or the caption). A `.txt` on its own is a note.
 */

import { extractItemId, isValidItemId, itemLink } from '../parser/itemIds';

export type MediaKind = 'image' | 'audio' | 'video' | 'document' | 'text' | 'other';

const KINDS: Record<string, MediaKind> = {};
for (const ext of ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'svg']) KINDS[ext] = 'image';
for (const ext of ['m4a', 'mp3', 'wav', 'aac', 'caf', 'aif', 'aiff', 'ogg', 'flac', 'opus']) KINDS[ext] = 'audio';
for (const ext of ['mov', 'mp4', 'm4v', 'webm', 'avi']) KINDS[ext] = 'video';
for (const ext of ['pdf', 'csv', 'tsv', 'xlsx', 'xls', 'docx', 'doc', 'pptx', 'json', 'xml', 'zip']) KINDS[ext] = 'document';
for (const ext of ['txt', 'md', 'org']) KINDS[ext] = 'text';

/** Extension without the dot, lower case. */
export function extOf(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function stemOf(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
}

export function mediaKind(name: string): MediaKind {
    return KINDS[extOf(name)] ?? 'other';
}

/** Images a browser (and VS Code) cannot show, to convert to JPEG/PNG. */
export function needsImageConversion(name: string): 'jpg' | 'png' | undefined {
    const ext = extOf(name);
    if (ext === 'heic' || ext === 'heif') return 'jpg';
    if (ext === 'tif' || ext === 'tiff' || ext === 'bmp') return 'png';
    return undefined;
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export interface InboxFile {
    /** File name as it will be when downloaded (an iCloud placeholder's real name) */
    name: string;
    /** Name in the folder (differs for an iCloud placeholder) */
    diskName: string;
    size: number;
    mtimeMs: number;
    /** An iCloud placeholder: the file is not downloaded yet */
    placeholder: boolean;
}

/**
 * A directory entry as an inbox file, or undefined for files to leave
 * alone (hidden files, partial downloads, Office lock files). macOS iCloud
 * shows a file that is not downloaded as `.name.ext.icloud`.
 */
export function inboxEntry(diskName: string, size: number, mtimeMs: number): InboxFile | undefined {
    const icloud = diskName.match(/^\.(.+)\.icloud$/);
    if (icloud) return { name: icloud[1], diskName, size, mtimeMs, placeholder: true };
    if (diskName.startsWith('.') || diskName.startsWith('~$')) return undefined;
    if (/^(desktop\.ini|thumbs\.db|icon\r?)$/i.test(diskName)) return undefined;
    if (/\.(tmp|part|crdownload|download|partial)$/i.test(diskName)) return undefined;
    return { name: diskName, diskName, size, mtimeMs, placeholder: false };
}

export interface Capture {
    /** Shared name stem */
    stem: string;
    kind: MediaKind;
    /** The photo, recording or document; undefined for a text note */
    primary?: InboxFile;
    /** Other media with the same stem (e.g. a Live Photo's video) */
    attachments: InboxFile[];
    /** `stem.json` written by a Shortcut */
    metadata?: InboxFile;
    /** `stem.txt`: transcript or caption, or the note itself */
    text?: InboxFile;
    /** Newest modification time of its files */
    mtimeMs: number;
    /** Every file of the capture */
    files: InboxFile[];
}

const KIND_RANK: Record<MediaKind, number> = { image: 0, video: 1, audio: 2, document: 3, other: 4, text: 5 };

/** Inbox files grouped into captures, newest first. */
export function groupInbox(files: InboxFile[]): Capture[] {
    const byStem = new Map<string, InboxFile[]>();
    for (const f of files) {
        const key = stemOf(f.name).toLowerCase();
        if (!byStem.has(key)) byStem.set(key, []);
        byStem.get(key)!.push(f);
    }
    const captures: Capture[] = [];
    for (const group of byStem.values()) {
        const json = group.find(f => extOf(f.name) === 'json');
        const text = group.find(f => extOf(f.name) === 'txt' || extOf(f.name) === 'md');
        const media = group
            .filter(f => f !== json && f !== text)
            .sort((a, b) => KIND_RANK[mediaKind(a.name)] - KIND_RANK[mediaKind(b.name)]);
        // A JSON file on its own is a document, not metadata.
        const p = media[0] ?? (json && !text ? json : undefined);
        captures.push({
            stem: stemOf((p ?? text ?? json ?? group[0]).name),
            kind: p ? mediaKind(p.name) : 'text',
            primary: p,
            attachments: media.filter(f => f !== p),
            metadata: p === json ? undefined : json,
            text,
            mtimeMs: Math.max(...group.map(f => f.mtimeMs)),
            files: group,
        });
    }
    return captures.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export interface CaptureMeta {
    caption?: string;
    /** Item IDs (from scanned labels) */
    items: string[];
    /** A note or transcript */
    text?: string;
    /** When it was captured, as the Shortcut wrote it */
    created?: string;
    location?: string;
}

function str(value: unknown): string | undefined {
    if (typeof value === 'string') return value.trim() || undefined;
    if (typeof value === 'number') return String(value);
    return undefined;
}

/**
 * A capture's sidecar JSON. Lenient, since it is written by a Shortcut:
 * keys in any case, `items` (or `item`) as a list or a comma/space/newline
 * separated string of IDs or scanned label text.
 */
export function parseCaptureMeta(json: string, qrTemplate?: string): CaptureMeta {
    let obj: Record<string, unknown> = {};
    try {
        const parsed = JSON.parse(json);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [k, v] of Object.entries(parsed)) obj[k.toLowerCase()] = v;
        }
    } catch {
        obj = {};
    }
    const rawItems = obj.items ?? obj.item ?? obj.ids ?? obj.id;
    const parts: string[] = Array.isArray(rawItems)
        ? rawItems.map(x => str(x) ?? '')
        : (str(rawItems) ?? '').split(/[\n,;]+|\s+(?=\S)/);
    const items: string[] = [];
    for (const part of parts) {
        const id = part.trim() ? extractItemId(part, qrTemplate) : undefined;
        // Labels scimax printed are PREFIX-XXXX; anything else is noise from the scan.
        if (id && isValidItemId(id) && /^[A-Za-z][A-Za-z0-9]*-[0-9A-Za-z]/.test(id)
            && !items.some(i => i.toUpperCase() === id.toUpperCase())) items.push(id);
    }
    return {
        caption: str(obj.caption) ?? str(obj.title) ?? str(obj.description),
        items,
        text: str(obj.text) ?? str(obj.note) ?? str(obj.transcript),
        created: str(obj.created) ?? str(obj.date) ?? str(obj.time),
        location: str(obj.location),
    };
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

function pad(n: number): string {
    return String(n).padStart(2, '0');
}

/** `2026-12-06-143012` in local time. */
export function timestampName(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-`
        + `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** A safe file name stem: letters, digits, `.`, `_` and `-`, at most 60 characters. */
export function safeStem(stem: string): string {
    const s = stem.normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '');
    return s.slice(0, 60).replace(/[-.]+$/, '');
}

/**
 * The name a file gets in the notebook's media folder: its capture time,
 * then its own name, e.g. `2026-12-06-143012-IMG_4021.jpg`. Names that
 * already hold a date (e.g. from a Shortcut) are kept as they are.
 */
export function mediaFileName(original: string, date: Date, ext = extOf(original)): string {
    const stem = safeStem(stemOf(original));
    const time = timestampName(date);
    const base = !stem ? time : /(^|\D)\d{4}-?\d{2}-?\d{2}(\D|$)/.test(stem) ? stem : `${time}-${stem}`;
    return ext ? `${base}.${ext}` : base;
}

/** `name`, or `name-2`, `name-3`, ... so it is not one of `taken`. */
export function uniqueName(name: string, taken: (candidate: string) => boolean): string {
    if (!taken(name)) return name;
    const ext = extOf(name);
    const stem = stemOf(name);
    for (let i = 2; i < 10000; i++) {
        const candidate = ext ? `${stem}-${i}.${ext}` : `${stem}-${i}`;
        if (!taken(candidate)) return candidate;
    }
    return name;
}

/**
 * The files named by clipboard text that is nothing but absolute paths or
 * `file://` URLs, one per line, each of an existing file; otherwise
 * undefined. macOS also gives a copied file, such as an iPhone photo
 * arriving by Universal Clipboard, to text readers as its path, so text like
 * this may stand for files on the clipboard.
 */
export function filePathsInText(text: string, isFile: (p: string) => boolean): string[] | undefined {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0 || lines.length > 100) return undefined;
    const paths: string[] = [];
    for (const line of lines) {
        let p = line;
        if (/^file:\/\//i.test(p)) {
            try {
                p = decodeURIComponent(p.replace(/^file:\/\/(localhost)?/i, ''));
            } catch {
                return undefined;
            }
            if (/^\/[a-zA-Z]:[\\/]/.test(p)) p = p.slice(1);
        }
        const absolute = p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');
        if (!absolute || !isFile(p)) return undefined;
        paths.push(p);
    }
    return paths;
}

/** A path relative to the document, with forward slashes and a leading `./`. */
export function linkPath(relative: string): string {
    const p = relative.split(/[\\/]+/).join('/');
    return p.startsWith('.') || p.startsWith('/') ? p : `./${p}`;
}

// ---------------------------------------------------------------------------
// Text to insert
// ---------------------------------------------------------------------------

export interface InsertOptions {
    format: 'org' | 'markdown';
    kind: MediaKind;
    /** The file's link path (see linkPath); omit for a text note */
    path?: string;
    /** File name to show for documents */
    name?: string;
    caption?: string;
    items?: string[];
    /** Transcript (audio, video) or note text */
    text?: string;
    /** When it was captured, for recording labels */
    date?: Date;
    /** Display width for images in org (`#+attr_org: :width`); 0 for none */
    imageWidth?: number;
    /** Other files of the capture, as link paths */
    attachments?: string[];
}

function orgDesc(text: string): string {
    return text.replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

function mdDesc(text: string): string {
    return text.replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Org or Markdown text for one file or note, as a block of lines ending in a newline. */
export function insertText(o: InsertOptions): string {
    const org = o.format === 'org';
    const lines: string[] = [];
    const caption = o.caption?.trim();
    const when = o.date ? `${o.date.getFullYear()}-${pad(o.date.getMonth() + 1)}-${pad(o.date.getDate())} ${pad(o.date.getHours())}:${pad(o.date.getMinutes())}` : '';
    const link = (path: string, desc?: string) => org
        ? (desc ? `[[${path}][${orgDesc(desc)}]]` : `[[${path}]]`)
        : `[${mdDesc(desc || path)}](${encodeURI(path.replace(/^\.\//, ''))})`;

    if (o.kind === 'image' && o.path) {
        if (org) {
            if (caption) lines.push(`#+CAPTION: ${caption.replace(/\s*\n\s*/g, ' ')}`);
            if (o.imageWidth) lines.push(`#+attr_org: :width ${o.imageWidth}`);
            lines.push(`[[${o.path}]]`);
        } else {
            lines.push(`![${mdDesc(caption ?? '')}](${encodeURI(o.path.replace(/^\.\//, ''))})`);
        }
    } else if ((o.kind === 'audio' || o.kind === 'video') && o.path) {
        const label = `${o.kind === 'audio' ? 'Recording' : 'Video'}${when ? ` ${when}` : ''}`;
        lines.push(`${link(o.path, label)}${caption ? ` ${caption}` : ''}`);
    } else if (o.path) {
        lines.push(`${link(o.path, o.name)}${caption ? ` ${caption}` : ''}`);
    } else if (caption) {
        lines.push(caption);
    }

    for (const a of o.attachments ?? []) lines.push(link(a, a.split('/').pop()));

    if (o.items?.length) {
        const ids = o.items.map(id => org ? itemLink(id) : `item:${id}`).join(', ');
        lines.push(`Items: ${ids}`);
    }

    const text = o.text?.trim();
    if (text) {
        if (o.path) {
            // A transcript or long caption goes in a quote under the link.
            if (org) lines.push('#+begin_quote', ...text.split(/\r?\n/), '#+end_quote');
            else lines.push(...text.split(/\r?\n/).map(l => `> ${l}`.trimEnd()));
        } else {
            lines.push(...text.split(/\r?\n/));
        }
    }
    return lines.join('\n') + '\n';
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ageText(mtimeMs: number, now = Date.now()): string {
    const s = Math.max(0, Math.round((now - mtimeMs) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `${h} h ago`;
    return `${Math.round(h / 24)} days ago`;
}

/** Bytes as "820 KB", "3.4 MB". */
export function sizeText(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
