/**
 * Labels a cross-reference (ref:, eqref:, ...) can point to, for
 * `scimax.ref.insertRef` (C-u C-c ]).
 *
 * A ref link resolves only within the document being exported: ref:fig-1
 * becomes \ref{fig-1}, which needs a \label{fig-1} in the same compiled
 * document. So the labels come from the current file and the files it pulls
 * in (#+INCLUDE: in org, \input and \include in LaTeX), not the workspace,
 * as org-ref does in Emacs. Pure (no vscode), so it is tested directly.
 */

import * as path from 'path';

export interface LabelInfo {
    name: string;
    type: string;
    file: string;
    /** 0-based line. */
    line: number;
    context?: string;
}

const PATTERNS: Array<{ regex: RegExp; type: string }> = [
    { regex: /label:([^\s<>[\](){}:,]+)/g, type: 'org-ref label' },
    { regex: /\\label\{([^}]+)\}/g, type: 'LaTeX label' },
    { regex: /^[ \t]*#\+NAME:\s*(.+?)\s*$/gim, type: 'Named element' },
    { regex: /^[ \t]*#\+LABEL:\s*(.+?)\s*$/gim, type: 'Figure/Table label' },
    { regex: /:CUSTOM_ID:\s*(.+?)\s*$/gm, type: 'Heading ID' },
];

/** The 0-based line of each offset, by binary search over the line starts. */
function lineIndex(text: string): (offset: number) => number {
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return offset => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
        }
        return lo;
    };
}

/** The labels defined in one file's text, in order, with a nearby heading or caption as context. */
export function labelsInText(text: string, file: string): LabelInfo[] {
    const lines = text.split('\n');
    const lineOf = lineIndex(text);
    const labels: LabelInfo[] = [];
    for (const { regex, type } of PATTERNS) {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(text)) !== null) {
            const name = match[1].trim();
            if (!name) continue;
            const line = lineOf(match.index);
            let context = '';
            if (type === 'Heading ID') {
                for (let i = line - 1; i >= 0 && i >= line - 5; i--) {
                    const heading = lines[i]?.match(/^(\*+)\s+(.+)/);
                    if (heading) {
                        context = heading[2].replace(/\s*:\w+:\s*$/, '').trim();
                        break;
                    }
                }
            } else {
                const nearby = lines.slice(Math.max(0, line - 3), line + 3).join('\n');
                const caption = nearby.match(/#\+CAPTION:\s*(.+)/i) || nearby.match(/\\caption\{([^}]+)\}/);
                if (caption) context = caption[1].slice(0, 50);
            }
            labels.push({ name, type, file, line, context });
        }
    }
    return labels;
}

/**
 * The files `text` pulls in, as absolute paths: `#+INCLUDE: "file"` (quoted
 * or not, with or without options) in org, and \input{file} and
 * \include{file} in LaTeX (.tex added when there is no extension). Commented
 * lines are skipped.
 */
export function includedFiles(text: string, file: string): string[] {
    const dir = path.dirname(file);
    const out: string[] = [];
    for (const line of text.split('\n')) {
        const org = line.match(/^[ \t]*#\+INCLUDE:\s*(?:"([^"]+)"|(\S+))/i);
        if (org) {
            // An org include may name a part: file.org::*Heading or ::#id.
            const target = (org[1] ?? org[2]).replace(/::.*$/, '');
            if (target) out.push(path.resolve(dir, target));
            continue;
        }
        if (/^\s*%/.test(line)) continue;
        for (const m of line.matchAll(/\\(?:input|include)\{([^}]+)\}/g)) {
            const target = m[1].trim();
            out.push(path.resolve(dir, path.extname(target) ? target : `${target}.tex`));
        }
    }
    return out;
}

/**
 * The labels in `file` and every file it includes, recursively (each file
 * once, at most `maxFiles` files), sorted by name; a label defined twice
 * keeps its first definition. `read` returns a file's text, or undefined when
 * it can not be read.
 */
export function collectDocumentLabels(
    file: string,
    text: string,
    read: (file: string) => string | undefined,
    maxFiles = 200,
): LabelInfo[] {
    const seenFiles = new Set<string>([path.resolve(file)]);
    const seenLabels = new Set<string>();
    const labels: LabelInfo[] = [];
    const queue: Array<{ file: string; text: string }> = [{ file, text }];
    while (queue.length) {
        const current = queue.shift()!;
        for (const label of labelsInText(current.text, current.file)) {
            if (seenLabels.has(label.name)) continue;
            seenLabels.add(label.name);
            labels.push(label);
        }
        for (const included of includedFiles(current.text, current.file)) {
            if (seenFiles.has(included) || seenFiles.size >= maxFiles) continue;
            seenFiles.add(included);
            const includedText = read(included);
            if (includedText !== undefined) queue.push({ file: included, text: includedText });
        }
    }
    return labels.sort((a, b) => a.name.localeCompare(b.name));
}
