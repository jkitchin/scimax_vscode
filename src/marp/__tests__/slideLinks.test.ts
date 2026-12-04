import { describe, it, expect } from 'vitest';
import * as path from 'path';
import {
    absolutizeLinks, assetTargets, isInside, numberedName, planAssetCopies, relativizeLinks, resolveSlideLink,
} from '../slideLinks';

const lines = (...l: string[]) => l.join('\n');
/** A POSIX-style absolute path as this platform resolves it (`D:\d\a.png` on Windows). */
const abs = (p: string) => path.resolve(p);
/** The same path as written into slide Markdown, with forward slashes. */
const md = (p: string) => abs(p).split(path.sep).join('/');

describe('absolutizeLinks', () => {
    it('makes Markdown images and links absolute', () => {
        const text = lines('![bg left:40%](figs/a.png)', '[paper](../docs/p.pdf "Title")', '![](./b.png)');
        expect(absolutizeLinks(text, '/talks/one')).toBe(lines(
            `![bg left:40%](${md('/talks/one/figs/a.png')})`,
            `[paper](${md('/talks/docs/p.pdf')} "Title")`,
            `![](${md('/talks/one/b.png')})`,
        ));
    });

    it('handles HTML attributes, CSS url() and reference definitions', () => {
        const text = lines(
            '<img src="figs/a.png" width="200"><video poster=\'p.jpg\'></video>',
            '<!-- _backgroundImage: url(bg.png) -->',
            '<style scoped>section { background: url("x y.png"); }</style>',
            '[logo]: figs/logo.svg',
        );
        expect(absolutizeLinks(text, '/d')).toBe(lines(
            `<img src="${md('/d/figs/a.png')}" width="200"><video poster='${md('/d/p.jpg')}'></video>`,
            `<!-- _backgroundImage: url(${md('/d/bg.png')}) -->`,
            `<style scoped>section { background: url("${md('/d/x y.png')}"); }</style>`,
            `[logo]: ${md('/d/figs/logo.svg')}`,
        ));
    });

    it('keeps URLs, anchors, absolute paths and code', () => {
        const text = lines(
            '![](https://example.com/a.png) ![](data:image/png;base64,AA) [x](#top) ![](/abs/a.png)',
            'Use `![](a.png)` for images.',
            '```markdown',
            '![](a.png)',
            '```',
        );
        expect(absolutizeLinks(text, '/d')).toBe(text);
    });

    it('decodes and re-encodes spaces', () => {
        expect(absolutizeLinks('![](my%20fig.png) ![](<other fig.png>)', '/d'))
            .toBe(`![](${md('/d/my fig.png').replace(/ /g, '%20')}) ![](<${md('/d/other fig.png')}>)`);
    });

    it('keeps a fragment', () => {
        expect(absolutizeLinks('![](icons.svg#star)', '/d')).toBe(`![](${md('/d/icons.svg')}#star)`);
    });
});

describe('relativizeLinks', () => {
    it('round trips within the same folder', () => {
        const text = lines('![bg](figs/a.png)', '<img src="../shared/logo.png">', '![](my%20fig.png)');
        expect(relativizeLinks(absolutizeLinks(text, '/talks/one'), '/talks/one')).toBe(text);
    });

    it('rebases onto another folder', () => {
        const clip = absolutizeLinks('![bg](figs/a.png)', '/talks/one');
        expect(relativizeLinks(clip, '/talks/two')).toBe('![bg](../one/figs/a.png)');
    });

    it('points at copies', () => {
        const clip = absolutizeLinks('![bg](figs/a.png)', '/talks/one');
        const moved = new Map([[abs('/talks/one/figs/a.png'), abs('/talks/two/figs/a-1.png')]]);
        expect(relativizeLinks(clip, '/talks/two', moved)).toBe('![bg](figs/a-1.png)');
    });
});

describe('assets', () => {
    it('lists shown files, not links', () => {
        const clip = absolutizeLinks(lines('![](a.png) [pdf](p.pdf)', '<!-- _backgroundImage: url(a.png) -->'), '/d');
        expect(assetTargets(clip)).toEqual([abs('/d/a.png')]);
    });

    it('plans copies next to the target deck', () => {
        const plan = planAssetCopies(
            [abs('/one/figs/a.png'), abs('/shared/logo.png'), abs('/two/figs/b.png')], abs('/two'), abs('/one'));
        expect([...plan]).toEqual([
            [abs('/one/figs/a.png'), abs('/two/figs/a.png')],
            [abs('/shared/logo.png'), abs('/two/figs/logo.png')],
        ]);
    });

    it('names alternatives and tests containment', () => {
        expect(numberedName('/d/figs/a.png', 2)).toBe('/d/figs/a-2.png');
        expect(isInside('/d/figs/a.png', '/d')).toBe(true);
        expect(isInside('/dx/a.png', '/d')).toBe(false);
    });
});

describe('resolveSlideLink', () => {
    const dir = abs('/decks/talk');

    it('keeps web and mail links', () => {
        expect(resolveSlideLink('https://example.com/a?b=1#c', dir)).toEqual({ kind: 'external', uri: 'https://example.com/a?b=1#c' });
        expect(resolveSlideLink('HTTP://example.com', dir)).toEqual({ kind: 'external', uri: 'HTTP://example.com' });
        expect(resolveSlideLink('mailto:a@b.org', undefined)).toEqual({ kind: 'external', uri: 'mailto:a@b.org' });
    });

    it('resolves relative links against the deck folder, without query or fragment', () => {
        expect(resolveSlideLink('notes.md', dir)).toEqual({ kind: 'file', path: abs('/decks/talk/notes.md') });
        expect(resolveSlideLink('../data/my%20file.csv#L3', dir)).toEqual({ kind: 'file', path: abs('/decks/data/my file.csv') });
        expect(resolveSlideLink('report.pdf?x=1', dir)).toEqual({ kind: 'file', path: abs('/decks/talk/report.pdf') });
    });

    it('opens file: URIs as files', () => {
        expect(resolveSlideLink('file:///tmp/a%20b.org', dir)).toEqual({ kind: 'file', path: abs('/tmp/a b.org') });
    });

    it('opens vscode://file links as files, with an optional line and column', () => {
        expect(resolveSlideLink('vscode://file/Users/me/a%20b/plan.org', dir)).toEqual({ kind: 'file', path: abs('/Users/me/a b/plan.org') });
        expect(resolveSlideLink('vscode://file/Users/me/x.docx', undefined)).toEqual({ kind: 'file', path: abs('/Users/me/x.docx') });
        expect(resolveSlideLink('vscode-insiders://file/tmp/a.py:12:5', dir)).toEqual({ kind: 'file', path: abs('/tmp/a.py'), line: 12, column: 5 });
        expect(resolveSlideLink('vscode://file/tmp/a.py:7', dir)).toEqual({ kind: 'file', path: abs('/tmp/a.py'), line: 7 });
        expect(resolveSlideLink('vscode://ms-python.python/run', dir)).toBeUndefined();
    });

    it('ignores other schemes, fragments, and relative links of an unsaved deck', () => {
        expect(resolveSlideLink('command:workbench.action.quit', dir)).toBeUndefined();
        expect(resolveSlideLink('javascript:alert(1)', dir)).toBeUndefined();
        expect(resolveSlideLink('#3', dir)).toBeUndefined();
        expect(resolveSlideLink('', dir)).toBeUndefined();
        expect(resolveSlideLink('notes.md', undefined)).toBeUndefined();
    });
});
