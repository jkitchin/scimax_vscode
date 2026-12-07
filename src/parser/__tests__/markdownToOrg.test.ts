import { describe, it, expect } from 'vitest';
import { markdownToOrg, convertInline, githubSlug, orgPathForMarkdown } from '../markdownToOrg';

const md = (s: string, opts = {}) => markdownToOrg(s, opts).trimEnd();

describe('markdownToOrg inline', () => {
    it('converts emphasis', () => {
        expect(convertInline('**b** *i* ***bi*** __b__ _i_ ~~s~~')).toBe('*b* /i/ */bi/* *b* /i/ +s+');
    });

    it('handles nested emphasis of the same marker', () => {
        expect(convertInline('*a **b** c*')).toBe('/a *b* c/');
    });

    it('leaves intraword underscores and lone markers alone', () => {
        expect(convertInline('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4');
    });

    it('converts code spans, choosing a marker the content allows', () => {
        expect(convertInline('`x = 1`')).toBe('~x = 1~');
        expect(convertInline('`a~b`')).toBe('=a~b=');
        expect(convertInline('``a `b` c``')).toBe('~a `b` c~');
    });

    it('does not convert markup inside code spans', () => {
        expect(convertInline('`**not bold**`')).toBe('~**not bold**~');
    });

    it('converts links, autolinks and images', () => {
        expect(convertInline('[text](https://x.org "T")')).toBe('[[https://x.org][text]]');
        expect(convertInline('[https://x.org](https://x.org)')).toBe('[[https://x.org]]');
        expect(convertInline('<https://x.org/a>')).toBe('[[https://x.org/a]]');
        expect(convertInline('<me@x.org>')).toBe('[[mailto:me@x.org][me@x.org]]');
        expect(convertInline('![alt](fig.png)')).toBe('[[file:./fig.png]]');
        expect(convertInline('[notes](../notes.md#sec)')).toBe('[[file:../notes.md::#sec][notes]]');
    });

    it('converts markup inside link text', () => {
        expect(convertInline('[**bold** link](http://a.b)')).toBe('[[http://a.b][*bold* link]]');
    });

    it('converts math', () => {
        expect(convertInline('$x^2$ and $$y$$')).toBe('\\(x^2\\) and \\[y\\]');
        expect(convertInline('costs $5 and $10')).toBe('costs $5 and $10');
        expect(convertInline('$a*b*c$')).toBe('\\(a*b*c\\)');
    });

    it('converts footnote references', () => {
        expect(convertInline('text[^note-1]')).toBe('text[fn:note-1]');
    });

    it('converts Pandoc citations', () => {
        expect(convertInline('[@a; @b]')).toBe('cite:&a;&b');
        expect(convertInline('[see @a, p. 3]')).toBe('[[cite:see &a p. 3]]');
        expect(convertInline('[-@a]')).toBe('citeyear:&a');
    });

    it('keeps plain brackets and e-mail-like text', () => {
        expect(convertInline('[draft] by user@example.com')).toBe('[draft] by user@example.com');
    });

    it('converts backslash escapes and entities', () => {
        expect(convertInline('\\*not em\\* &amp; &copy; &#169;')).toBe('\\ast{}not em\\ast{} & © ©');
        expect(convertInline('5 \\* 3 \\_ \\# \\[x')).toBe('5 * 3 _ # [x');
        // \( \) and \[ \] are LaTeX math, as in scientific and LLM-written Markdown
        expect(convertInline('\\(a_b\\) and \\[c*d*\\]')).toBe('\\(a_b\\) and \\[c*d*\\]');
    });

    it('converts inline HTML', () => {
        expect(convertInline('H<sub>2</sub>O x<sup>2</sup> <kbd>C-c</kbd> <b>b</b>')).toBe('H_{2}O x^{2} ~C-c~ *b*');
        expect(convertInline('<a href="http://a.b">A</a>')).toBe('[[http://a.b][A]]');
        expect(convertInline('<span class="x">y</span>')).toBe('@@html:<span class="x">@@y@@html:</span>@@');
    });

    it('keeps wiki links', () => {
        expect(convertInline('[[Page]] and [[Page|alias]]')).toBe('[[Page]] and [[Page][alias]]');
    });
});

describe('markdownToOrg blocks', () => {
    it('converts ATX and setext headings', () => {
        expect(md('# One\n\n## Two\n\nThree\n=====\n\nFour\n----')).toBe('* One\n\n** Two\n\n* Three\n\n** Four');
    });

    it('converts task headings with planning lines', () => {
        expect(md('## [TODO] [#A] Write #paper\nSCHEDULED: <2026-12-08 Tue>\n\nBody'))
            .toBe('** TODO [#A] Write :paper:\nSCHEDULED: <2026-12-08 Tue>\n\nBody');
    });

    it('adds a CUSTOM_ID for {#id} headings and resolves anchor links', () => {
        const org = md('# Intro {#intro}\n\n## Data and Methods\n\nSee [i](#intro) and [d](#data-and-methods).');
        expect(org).toContain(':CUSTOM_ID: intro');
        expect(org).toContain('[[#intro][i]]');
        expect(org).toContain('[[*Data and Methods][d]]');
    });

    it('makes a lone first H1 the title when asked', () => {
        expect(md('# Title\n\n## A\n\ntext', { titleFromFirstHeading: true })).toBe('#+TITLE: Title\n\n* A\n\ntext');
        // Two H1s: no promotion
        expect(md('# T\n\n# U', { titleFromFirstHeading: true })).toBe('* T\n\n* U');
    });

    it('converts YAML front matter', () => {
        const org = md('---\ntitle: A *Title*\nauthor:\n  - Ada\n  - Alan\ndate: 2026-12-07\ntags: [x, y]\n---\n\nBody');
        expect(org).toBe('#+TITLE: A /Title/\n#+AUTHOR: Ada, Alan\n#+DATE: 2026-12-07\n#+FILETAGS: :x:y:\n\nBody');
    });

    it('adds a bibliography link and converts bare citations when there is a bibliography', () => {
        const org = md('---\nbibliography: refs.bib\n---\n\nAs @knuth says.');
        expect(org).toBe('As citet:&knuth says.\n\nbibliography:refs.bib');
        expect(md('Mail @someone now')).toBe('Mail @someone now');
    });

    it('uses org-cite syntax when asked', () => {
        const org = md('---\nbibliography: refs.bib\n---\n\n[@a; @b] and @c.', { citationSyntax: 'org-cite' });
        expect(org).toBe('#+BIBLIOGRAPHY: refs.bib\n\n[cite:@a;@b] and [cite/t:@c].\n\n#+PRINT_BIBLIOGRAPHY:');
    });

    it('converts fenced code and escapes org syntax inside', () => {
        expect(md('```py\n* x\n#+y\n```')).toBe('#+BEGIN_SRC python\n,* x\n,#+y\n#+END_SRC');
        expect(md('```\nplain\n```')).toBe('#+BEGIN_EXAMPLE\nplain\n#+END_EXAMPLE');
        expect(md('```{r}\n1 + 1\n```')).toBe('#+BEGIN_SRC R\n1 + 1\n#+END_SRC');
        expect(md('~~~math\nx\n~~~')).toBe('\\[\nx\n\\]');
    });

    it('does not convert markup inside code blocks', () => {
        expect(md('```\n**a** [b](c)\n```')).toBe('#+BEGIN_EXAMPLE\n,**a** [b](c)\n#+END_EXAMPLE');
    });

    it('converts indented code', () => {
        expect(md('Text\n\n    code\n    more\n\nAfter')).toBe('Text\n\n#+BEGIN_EXAMPLE\ncode\nmore\n#+END_EXAMPLE\n\nAfter');
    });

    it('converts lists with nesting, checkboxes and continuation', () => {
        const org = md('1. One\n2. Two\n   - [x] done\n   - [ ] open\n\n   More text.\n3. Three');
        expect(org).toBe('1. One\n2. Two\n   - [X] done\n   - [ ] open\n\n   More text.\n3. Three');
    });

    it('converts * and + bullets to - and keeps a start number', () => {
        expect(md('* a\n* b')).toBe('- a\n- b');
        expect(md('3. c\n4. d')).toBe('3. [@3] c\n4. d');
    });

    it('converts lazy continuation lines in list items', () => {
        expect(md('- item\ncontinued')).toBe('- item\n  continued');
    });

    it('converts code blocks inside list items', () => {
        expect(md('- item\n\n  ```sh\n  ls\n  ```')).toBe('- item\n\n  #+BEGIN_SRC sh\n  ls\n  #+END_SRC');
    });

    it('converts blockquotes, GitHub alerts and fenced divs', () => {
        expect(md('> quote **b**\nlazy')).toBe('#+BEGIN_QUOTE\nquote *b*\nlazy\n#+END_QUOTE');
        expect(md('> [!NOTE]\n> Hi')).toBe('#+BEGIN_NOTE\nHi\n#+END_NOTE');
        expect(md('::: {.callout-warning}\nCareful\n:::')).toBe('#+BEGIN_WARNING\nCareful\n#+END_WARNING');
        expect(md('::: tip\nHint\n:::')).toBe('#+BEGIN_TIP\nHint\n#+END_TIP');
    });

    it('turns a heading inside a quote into bold text', () => {
        expect(md('> # Title\n> body')).toBe('#+BEGIN_QUOTE\n*Title*\nbody\n#+END_QUOTE');
    });

    it('converts tables', () => {
        expect(md('| a | b |\n|---|---|\n| 1 | **2** |')).toBe('| a | b   |\n|---+-----|\n| 1 | *2* |');
    });

    it('writes alignment cookies for right/center columns', () => {
        const org = md('| a | b |\n|:-:|--:|\n| 1 | 2 |', { alignTables: false });
        expect(org).toBe('| a | b |\n|---+---|\n| <c> | <r> |\n| 1 | 2 |');
    });

    it('escapes pipes in table cells', () => {
        expect(md('| a |\n|---|\n| x \\| y |', { alignTables: false })).toBe('| a |\n|---|\n| x \\vert{} y |');
    });

    it('converts display math and LaTeX environments', () => {
        expect(md('$$\nx = 1\n$$')).toBe('\\[\nx = 1\n\\]');
        expect(md('$$ x = 1 $$')).toBe('\\[ x = 1 \\]');
        expect(md('\\begin{equation}\nx\n\\end{equation}')).toBe('\\begin{equation}\nx\n\\end{equation}');
    });

    it('converts thematic breaks', () => {
        expect(md('a\n\n***\n\nb')).toBe('a\n\n-----\n\nb');
    });

    it('converts footnote definitions', () => {
        expect(md('x[^1]\n\n[^1]: The *note*.\n    More.')).toBe('x[fn:1]\n\n[fn:1] The /note/.\nMore.');
    });

    it('converts reference links and drops their definitions', () => {
        expect(md('[a][r] and [r]\n\n[r]: http://r.org "T"')).toBe('[[http://r.org][a]] and [[http://r.org][r]]');
    });

    it('converts HTML blocks and comments', () => {
        expect(md('<div>\n<p>x</p>\n</div>')).toBe('#+BEGIN_EXPORT html\n<div>\n<p>x</p>\n</div>\n#+END_EXPORT');
        expect(md('<!-- note\nhere -->')).toBe('# note\n# here');
        expect(md('<!-- #+TODO: A B | C -->')).toBe('#+TODO: A B | C');
    });

    it('converts a lone image paragraph to a captioned figure', () => {
        expect(md('![A plot](plot.png){#fig:1 width=50%}')).toBe('#+CAPTION: A plot\n#+NAME: fig:1\n#+ATTR_HTML: :width 50%\n#+ATTR_ORG: :width 50%\n[[file:./plot.png]]');
    });

    it('converts hard line breaks', () => {
        expect(md('one  \ntwo\\\nthree')).toBe('one \\\\\ntwo \\\\\nthree');
        expect(md('a<br>b')).toBe('a \\\\\nb');
    });

    it('never leaves paragraph text that reads as an org heading or keyword', () => {
        const org = md('a\n\\* b\n#+c: d');
        for (const line of org.split('\n')) {
            expect(line).not.toMatch(/^\*+\s/);
        }
    });

    it('rewrites .md links to .org when asked', () => {
        expect(md('[n](notes.md)', { rewriteMarkdownLinks: true })).toBe('[[file:./notes.org][n]]');
    });

    it('handles CRLF input and an empty document', () => {
        expect(md('# a\r\n\r\nb\r\n')).toBe('* a\n\nb');
        expect(markdownToOrg('')).toBe('\n');
    });
});

describe('markdownToOrg helpers', () => {
    it('makes GitHub slugs', () => {
        expect(githubSlug('Hello, World! 2')).toBe('hello-world-2');
        expect(githubSlug('`code` *and* more')).toBe('code-and-more');
    });

    it('names the org file', () => {
        expect(orgPathForMarkdown('/a/b.md')).toBe('/a/b.org');
        expect(orgPathForMarkdown('/a/b.qmd')).toBe('/a/b.org');
        expect(orgPathForMarkdown('/a/b.txt')).toBe('/a/b.txt.org');
    });
});
