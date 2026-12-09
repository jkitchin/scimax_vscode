import { describe, it, expect } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import { fileLinkTarget, resolveFileLinkPath, relinkTarget } from '../fileLinkPath';

describe('fileLinkTarget (org)', () => {
    it('takes file: links, dropping ::search', () => {
        expect(fileLinkTarget('file:notes.org')).toBe('notes.org');
        expect(fileLinkTarget('file:notes.org::*Heading')).toBe('notes.org');
        expect(fileLinkTarget('file+sys:report.pdf')).toBe('report.pdf');
        expect(fileLinkTarget('file:~/data')).toBe('~/data');
    });
    it('takes scheme-less paths', () => {
        expect(fileLinkTarget('./figs/a.png')).toBe('./figs/a.png');
        expect(fileLinkTarget('a.pdf')).toBe('a.pdf');
        expect(fileLinkTarget('/abs/dir')).toBe('/abs/dir');
        expect(fileLinkTarget('x.org::#id')).toBe('x.org');
        expect(fileLinkTarget('C:\\data\\x.csv')).toBe('C:\\data\\x.csv');
    });
    it('rejects non-file links', () => {
        for (const url of ['https://x.org/a.pdf', 'id:123', '*Heading', '#custom', 'cite:key', 'Some Target', 'mailto:a@b.c', 'file:']) {
            expect(fileLinkTarget(url)).toBeUndefined();
        }
    });
});

describe('fileLinkTarget (markdown)', () => {
    it('takes paths, dropping #anchor and decoding', () => {
        expect(fileLinkTarget('docs/my%20file.md#intro', true)).toBe('docs/my file.md');
        expect(fileLinkTarget('file:///tmp/x.txt', true)).toBe('/tmp/x.txt');
        expect(fileLinkTarget('notes', true)).toBe('notes');
    });
    it('rejects URLs and in-page anchors', () => {
        expect(fileLinkTarget('https://example.com', true)).toBeUndefined();
        expect(fileLinkTarget('#section', true)).toBeUndefined();
    });
});

describe('resolveFileLinkPath / relinkTarget', () => {
    const dir = path.resolve('/proj/notes');
    it('resolves relative, absolute and ~ paths', () => {
        expect(resolveFileLinkPath('figs/a.png', dir)).toBe(path.join(dir, 'figs', 'a.png'));
        expect(resolveFileLinkPath('../b.org', dir)).toBe(path.resolve('/proj/b.org'));
        expect(resolveFileLinkPath('~/x', dir)).toBe(path.join(os.homedir(), 'x'));
    });
    it('keeps the old link style', () => {
        expect(relinkTarget('figs/a.png', path.join(dir, 'img', 'a.png'), dir)).toBe('img/a.png');
        expect(relinkTarget('./a.png', path.join(dir, 'b.png'), dir)).toBe('./b.png');
        expect(relinkTarget('/abs/a.png', path.resolve('/abs/b.png'), dir)).toBe(path.resolve('/abs/b.png'));
        expect(relinkTarget('~/a.png', path.join(os.homedir(), 'd', 'b.png'), dir)).toBe('~/d/b.png');
    });
});
