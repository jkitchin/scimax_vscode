/**
 * Which links point at files, and where those files are. Pure (no vscode),
 * for the M-o file link action menu (fileLinkActions.ts).
 */
import * as path from 'path';
import * as os from 'os';

/**
 * The file path a link target names, as written (not resolved), or undefined
 * when the link is not a file link.
 *
 * Org: file:x, file+sys:x, file+emacs:x (any ::search dropped), and a
 * scheme-less target that looks like a path: [[./x]], [[x.pdf]], [[x.org::*H]].
 * Markdown: a relative or absolute destination, or file:x (any #anchor
 * dropped, %-escapes decoded).
 */
export function fileLinkTarget(url: string, markdown = false): string | undefined {
    let target = url.trim();
    if (!target) return undefined;

    if (markdown) {
        if (target.startsWith('#')) return undefined;
        target = target.replace(/^file:(\/\/)?/i, '');
        if (hasScheme(target)) return undefined;
        const hash = target.indexOf('#');
        if (hash >= 0) target = target.slice(0, hash);
        try {
            target = decodeURIComponent(target);
        } catch {
            // Not valid %-encoding: use as written
        }
        return target || undefined;
    }

    const fileScheme = /^file(\+[a-z]+)?:/i.exec(target);
    if (fileScheme) {
        target = target.slice(fileScheme[0].length).split('::')[0];
        return target || undefined;
    }

    // Internal links: [[*Heading]], [[#custom-id]], [[<<target>>]]
    if (/^[*#<(]/.test(target)) return undefined;
    // Drop ::search first: "x.org::*H" would otherwise read as scheme "x.org:"
    target = target.split('::')[0];
    if (hasScheme(target)) return undefined;
    // A bare word like [[Some Target]] is a fuzzy internal link, not a file
    if (!looksLikePath(target)) return undefined;
    return target;
}

/** Absolute path of a link target, relative to the linking file's folder. */
export function resolveFileLinkPath(target: string, fromDir: string): string {
    let expanded = target;
    if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
        expanded = path.join(os.homedir(), expanded.slice(1));
    }
    return path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(fromDir, expanded);
}

/**
 * How to write newPath in a link that used to say oldTarget: keep its style
 * (absolute, ~/ or relative to the linking file's folder).
 */
export function relinkTarget(oldTarget: string, newPath: string, fromDir: string): string {
    const home = os.homedir();
    if (/^~[/\\]/.test(oldTarget) && newPath.startsWith(home + path.sep)) {
        return '~' + newPath.slice(home.length).split(path.sep).join('/');
    }
    if (path.isAbsolute(oldTarget) || /^~/.test(oldTarget)) return newPath;
    let rel = path.relative(fromDir, newPath).split(path.sep).join('/');
    if (oldTarget.startsWith('./') && !rel.startsWith('.')) rel = './' + rel;
    return rel;
}

/** A URL scheme like http:, mailto:, doi: (but not a Windows drive like C:\). */
function hasScheme(target: string): boolean {
    return /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target);
}

function looksLikePath(target: string): boolean {
    return /[/\\]/.test(target) || target.startsWith('~') || /\.[a-z0-9]+$/i.test(target);
}
