import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { collectDocumentLabels, includedFiles, labelsInText } from '../labels';

const MAIN = [
    '#+TITLE: Paper',
    '* Results',
    '  :PROPERTIES:',
    '  :CUSTOM_ID: results',
    '  :END:',
    '#+CAPTION: Rates of the catalysts',
    '#+NAME: fig-rates',
    '[[./rates.png]]',
    'See label:eq-rate and \\label{tab-1}.',
    '#+INCLUDE: "methods.org" :minlevel 2',
    '#+include: appendix.org::*Data',
    '#+INCLUDE: "missing.org"',
].join('\n');

describe('labels for ref links', () => {
    it('finds each kind of label, with its line and context', () => {
        const labels = labelsInText(MAIN, '/d/main.org');
        const by = (n: string) => labels.find(l => l.name === n)!;
        expect(labels.map(l => l.name).sort()).toEqual(['eq-rate', 'fig-rates', 'results', 'tab-1']);
        expect(by('results')).toMatchObject({ type: 'Heading ID', line: 3, context: 'Results' });
        expect(by('fig-rates')).toMatchObject({ type: 'Named element', line: 6, context: 'Rates of the catalysts' });
        expect(by('eq-rate').line).toBe(8);
    });

    it('lists included files: org #+INCLUDE (quoted or not, parts stripped) and LaTeX \\input/\\include', () => {
        expect(includedFiles(MAIN, '/d/main.org')).toEqual([
            path.resolve('/d/methods.org'), path.resolve('/d/appendix.org'), path.resolve('/d/missing.org'),
        ]);
        const tex = 'text\n\\input{sections/intro}\n% \\input{old}\n\\include{appendix.tex}';
        expect(includedFiles(tex, '/t/paper.tex')).toEqual([
            path.resolve('/t/sections/intro.tex'), path.resolve('/t/appendix.tex'),
        ]);
    });

    it('collects the document and its includes only, each file once, first definition kept', () => {
        const files: Record<string, string> = {
            [path.resolve('/d/methods.org')]: '#+NAME: tab-methods\n#+INCLUDE: "main.org"\n#+INCLUDE: "deep.org"',
            [path.resolve('/d/deep.org')]: 'label:deep-one and label:eq-rate',
            [path.resolve('/d/appendix.org')]: '\\label{app-a}',
            [path.resolve('/d/unrelated.org')]: 'label:never',
        };
        const read = (f: string) => files[f];
        const labels = collectDocumentLabels('/d/main.org', MAIN, read);
        expect(labels.map(l => l.name)).toEqual(['app-a', 'deep-one', 'eq-rate', 'fig-rates', 'results', 'tab-1', 'tab-methods']);
        expect(labels.find(l => l.name === 'eq-rate')!.file).toBe('/d/main.org');
    });

    it('is linear in the number of labels', () => {
        const big = Array.from({ length: 20000 }, (_, i) => `#+NAME: fig-${i}`).join('\n');
        const start = Date.now();
        expect(labelsInText(big, '/d/big.org')).toHaveLength(20000);
        expect(Date.now() - start).toBeLessThan(2000);
    });
});
