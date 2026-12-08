/**
 * Tests for the fast export parser (orgExportParser.ts)
 * Tests parsing of org documents for export purposes
 */

import { describe, it, expect } from 'vitest';
import { parseOrgFast, parseObjectsFast } from '../orgExportParser';

// Helper to safely access properties on parsed elements
const getProps = (obj: any) => obj?.properties || {};

describe('Fast Export Parser', () => {
    describe('Basic Document Parsing', () => {
        it('parses empty document', () => {
            const doc = parseOrgFast('');
            expect(doc.type).toBe('org-data');
            expect(doc.children).toHaveLength(0);
        });

        it('parses document with single headline', () => {
            const doc = parseOrgFast('* Hello World');
            expect(doc.children).toHaveLength(1);
            expect(doc.children[0].properties.rawValue).toBe('Hello World');
            expect(doc.children[0].properties.level).toBe(1);
        });

        it('parses document with multiple headlines', () => {
            const content = `* First
* Second
* Third`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(3);
            expect(doc.children[0].properties.rawValue).toBe('First');
            expect(doc.children[1].properties.rawValue).toBe('Second');
            expect(doc.children[2].properties.rawValue).toBe('Third');
        });

        it('parses nested headlines', () => {
            const content = `* Level 1
** Level 2
*** Level 3
** Another Level 2
* Another Level 1`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(2);
            expect(doc.children[0].children).toHaveLength(2);
            expect(doc.children[0].children[0].children).toHaveLength(1);
        });

        it('parses TODO keywords', () => {
            const content = `* TODO Task one
* DONE Task two
* NEXT Task three`;
            const doc = parseOrgFast(content);
            expect(doc.children[0].properties.todoKeyword).toBe('TODO');
            expect(doc.children[1].properties.todoKeyword).toBe('DONE');
            expect(doc.children[2].properties.todoKeyword).toBe('NEXT');
        });

        it('parses tags', () => {
            const doc = parseOrgFast('* Headline :tag1:tag2:');
            expect(doc.children[0].properties.tags).toEqual(['tag1', 'tag2']);
        });

        it('parses priority', () => {
            const doc = parseOrgFast('* [#A] High priority task');
            expect(doc.children[0].properties.priority).toBe('A');
        });
    });

    describe('Keywords', () => {
        it('parses TITLE keyword', () => {
            const doc = parseOrgFast('#+TITLE: My Document\n* Headline');
            expect(doc.keywords.TITLE).toBe('My Document');
        });

        it('parses multiple keywords', () => {
            const content = `#+TITLE: Test
#+AUTHOR: John Doe
#+DATE: 2024-01-01
* Content`;
            const doc = parseOrgFast(content);
            expect(doc.keywords.TITLE).toBe('Test');
            expect(doc.keywords.AUTHOR).toBe('John Doe');
            expect(doc.keywords.DATE).toBe('2024-01-01');
        });
    });

    describe('Drawers', () => {
        it('parses property drawer', () => {
            const content = `* Headline
:PROPERTIES:
:CUSTOM_ID: my-id
:END:`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(1);
        });

        it('parses regular drawer', () => {
            const content = `* Headline
:LOGBOOK:
Some log content
:END:`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(1);
        });

        it('does NOT treat orphan :END: as drawer start', () => {
            // This is the critical bug fix test
            const content = `* First headline
#+BEGIN_SRC python :results drawer
print("hello")
#+END_SRC

#+RESULTS:
:RESULTS:
hello
:END:

* Second headline
This content should be in second headline`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(2);
            expect(doc.children[0].properties.rawValue).toBe('First headline');
            expect(doc.children[1].properties.rawValue).toBe('Second headline');
        });

        it('handles bare :END: without consuming following headlines', () => {
            // Another variation of the :END: bug
            const content = `* Headline 1
Some content
:END:
* Headline 2
* Headline 3`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(3);
        });
    });

    describe('Source Blocks', () => {
        it('parses source block', () => {
            const content = `* Code
#+BEGIN_SRC python
print("hello")
#+END_SRC`;
            const doc = parseOrgFast(content);
            const section = doc.children[0].section;
            expect(section).toBeDefined();
            const srcBlock = section?.children.find(c => c.type === 'src-block') as any;
            expect(srcBlock).toBeDefined();
            expect(srcBlock?.properties?.language).toBe('python');
        });

        it('parses source block with parameters', () => {
            const content = `#+BEGIN_SRC python :results output :session main
x = 1
#+END_SRC`;
            const doc = parseOrgFast(content);
            const srcBlock = doc.section?.children.find(c => c.type === 'src-block') as any;
            expect(srcBlock?.properties?.parameters).toContain(':results output');
        });

        it('parses multiple source blocks', () => {
            const content = `* Code examples
#+BEGIN_SRC python
print("python")
#+END_SRC

#+BEGIN_SRC javascript
console.log("js");
#+END_SRC`;
            const doc = parseOrgFast(content);
            const srcBlocks = doc.children[0].section?.children.filter(c => c.type === 'src-block');
            expect(srcBlocks).toHaveLength(2);
        });
    });

    describe('Lists', () => {
        it('parses unordered list', () => {
            const content = `* Items
- Item 1
- Item 2
- Item 3`;
            const doc = parseOrgFast(content);
            const list = doc.children[0].section?.children.find(c => c.type === 'plain-list');
            expect(list).toBeDefined();
            expect(list?.children).toHaveLength(3);
        });

        it('parses ordered list', () => {
            const content = `* Steps
1. First
2. Second
3. Third`;
            const doc = parseOrgFast(content);
            const list = doc.children[0].section?.children.find(c => c.type === 'plain-list') as any;
            expect(list).toBeDefined();
            expect(list?.properties?.listType).toBe('ordered');
        });

        it('parses checkbox list', () => {
            const content = `* Tasks
- [ ] Unchecked
- [X] Checked
- [-] Partial`;
            const doc = parseOrgFast(content);
            const list = doc.children[0].section?.children.find(c => c.type === 'plain-list');
            expect(list).toBeDefined();
        });

        it('parses a table nested inside a list item', () => {
            // Indented table rows under a list item must become a real table
            // child, not leak into the item paragraph as literal | text.
            const content = `1. Surrogate results:

   | Output | R2     |
   |--------+--------|
   | a      | 0.9992 |
   | b      | 0.9987 |

   Aggregate is good.`;
            const doc = parseOrgFast(content);
            const list = doc.section?.children.find(c => c.type === 'plain-list') as any;
            expect(list).toBeDefined();
            const item = list.children[0];
            const table = item.children.find((c: any) => c.type === 'table');
            expect(table).toBeDefined();
            // Header + separator + 2 data rows
            expect(table.children).toHaveLength(4);
            // Surrounding prose is preserved as paragraphs, not merged with the table.
            const paragraphs = item.children.filter((c: any) => c.type === 'paragraph');
            expect(paragraphs.length).toBeGreaterThanOrEqual(2);
        });

        it('parses a descriptive list with tags and wrapped descriptions', () => {
            const content = `- John Kitchin (PI, ChemE) :: structure-property models, autonomous
  and model-based experiment design.
- *Chemical disorder* :: a superposition of spectra
- Empty ::`;
            const doc = parseOrgFast(content);
            const list = doc.section?.children.find(c => c.type === 'plain-list') as any;
            expect(list.properties.listType).toBe('descriptive');
            expect(list.children).toHaveLength(3);
            const [first, second, third] = list.children;
            expect(first.properties.tag.map((o: any) => o.properties?.value ?? '').join('')).toBe('John Kitchin (PI, ChemE)');
            const firstText = first.children[0].children.map((o: any) => o.properties?.value ?? '').join('');
            expect(firstText).toBe('structure-property models, autonomous\nand model-based experiment design.');
            expect(firstText).not.toContain('::');
            expect(second.properties.tag[0].type).toBe('bold');
            expect(third.properties.tag).toBeDefined();
        });

        it('does not treat ordered items with :: as descriptive', () => {
            const doc = parseOrgFast('1. a :: b');
            const list = doc.section?.children.find(c => c.type === 'plain-list') as any;
            expect(list.properties.listType).toBe('ordered');
        });
    });

    describe('Tables', () => {
        it('parses simple table', () => {
            const content = `| A | B |
| 1 | 2 |`;
            const doc = parseOrgFast(content);
            const table = doc.section?.children.find(c => c.type === 'table');
            expect(table).toBeDefined();
        });

        it('parses table with header separator', () => {
            const content = `| Header 1 | Header 2 |
|----------+----------|
| Data 1   | Data 2   |`;
            const doc = parseOrgFast(content);
            const table = doc.section?.children.find(c => c.type === 'table');
            expect(table).toBeDefined();
        });
    });

    describe('Blocks', () => {
        it('parses example block', () => {
            const content = `#+BEGIN_EXAMPLE
Some example text
#+END_EXAMPLE`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'example-block');
            expect(block).toBeDefined();
        });

        it('parses quote block', () => {
            const content = `#+BEGIN_QUOTE
A famous quote
#+END_QUOTE`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'quote-block');
            expect(block).toBeDefined();
        });

        it('parses verse block', () => {
            const content = `#+BEGIN_VERSE
Poetry here
#+END_VERSE`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'verse-block');
            expect(block).toBeDefined();
        });

        it('keeps the raw text of a verse block for the exporters', () => {
            const content = `#+BEGIN_VERSE
Roses are red,
  Violets are blue
#+END_VERSE`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'verse-block');
            expect(getProps(block).value).toBe('Roses are red,\n  Violets are blue');
        });

        it('parses center block', () => {
            const content = `#+BEGIN_CENTER
Centered text
#+END_CENTER`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'center-block');
            expect(block).toBeDefined();
        });

        it('parses a verbatim block as a literal (example) block', () => {
            // #+begin_verbatim is not standard org, but is expected to be literal.
            const content = `#+begin_verbatim
maximize    f(x)   [keep   spacing]
subject to  g(x) <= 0
#+end_verbatim`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'example-block') as any;
            expect(block).toBeDefined();
            // Content kept raw, including interior spacing.
            expect(block.properties.value).toBe(
                'maximize    f(x)   [keep   spacing]\nsubject to  g(x) <= 0'
            );
        });

        it('parses an unknown block as a special-block instead of a paragraph', () => {
            const content = `#+begin_theorem
The theorem statement.
#+end_theorem`;
            const doc = parseOrgFast(content);
            const block = doc.section?.children.find(c => c.type === 'special-block') as any;
            expect(block).toBeDefined();
            expect(block.properties.blockType).toBe('theorem');
            // Delimiters must not leak into a paragraph.
            const para = doc.section?.children.find(c => c.type === 'paragraph');
            expect(para).toBeUndefined();
        });
    });

    describe('Links', () => {
        it('parses URL link', () => {
            const content = '[[https://example.com][Example]]';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link).toBeDefined();
            expect(link?.properties?.path).toBe('https://example.com');
        });

        it('parses file link', () => {
            const content = '[[file:./image.png]]';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link).toBeDefined();
            expect(link?.properties?.linkType).toBe('file');
        });

        it('parses citation link', () => {
            const content = 'cite:smith-2020-paper';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link).toBeDefined();
            expect(link?.properties?.linkType).toBe('cite');
            expect(link?.properties?.path).toBe('smith-2020-paper');
        });

        it('parses multiple citation keys', () => {
            const content = 'cite:key1,key2,key3';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.path).toBe('key1,key2,key3');
        });

        it('parses citep link', () => {
            const content = 'citep:author-2021';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.linkType).toBe('citep');
        });

        it('parses citet link', () => {
            const content = 'citet:author-2021';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.linkType).toBe('citet');
        });

        it('parses ref link', () => {
            const content = 'ref:fig-results';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.linkType).toBe('ref');
            expect(link?.properties?.path).toBe('fig-results');
        });

        it('parses eqref link', () => {
            const content = 'eqref:eq-energy';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.linkType).toBe('eqref');
        });

        it('parses bibliography link', () => {
            const content = 'bibliography:refs.bib';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.linkType).toBe('bibliography');
            expect(link?.properties?.path).toBe('refs.bib');
        });

        it('parses bibliography link with multiple files', () => {
            const content = 'bibliography:refs1.bib,refs2.bib';
            const objects = parseObjectsFast(content);
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.path).toBe('refs1.bib,refs2.bib');
        });

        it('parses plain web links without italicizing the slashes', () => {
            const objects = parseObjectsFast('See https://example.com/a/b, and /italic/.');
            const links = objects.filter(o => o.type === 'link') as any[];
            expect(links).toHaveLength(1);
            expect(links[0].properties.linkType).toBe('http');
            expect(links[0].properties.path).toBe('https://example.com/a/b');
            expect(objects.filter(o => o.type === 'italic')).toHaveLength(1);
        });

        it('keeps balanced parentheses but not trailing punctuation in plain links', () => {
            const objects = parseObjectsFast('(https://en.wikipedia.org/wiki/Foo_(bar)).');
            const link = objects.find(o => o.type === 'link') as any;
            expect(link?.properties?.path).toBe('https://en.wikipedia.org/wiki/Foo_(bar)');
        });

        it('parses angle and mailto links', () => {
            const objects = parseObjectsFast('<https://y.org/x> or mailto:me@x.org');
            const links = objects.filter(o => o.type === 'link') as any[];
            expect(links.map(l => l.properties.linkType)).toEqual(['http', 'mailto']);
            expect(links.map(l => l.properties.path)).toEqual(['https://y.org/x', 'me@x.org']);
        });

        it('leaves URLs inside verbatim and bracket links alone', () => {
            const objects = parseObjectsFast('=https://code.org= [[https://a.org][A]]');
            expect(objects[0].type).toBe('verbatim');
            const links = objects.filter(o => o.type === 'link') as any[];
            expect(links).toHaveLength(1);
            expect(links[0].properties.format).toBe('bracket');
        });
    });

    describe('Text Markup', () => {
        it('parses bold text', () => {
            const objects = parseObjectsFast('This is *bold* text');
            const bold = objects.find(o => o.type === 'bold');
            expect(bold).toBeDefined();
        });

        it('parses italic text', () => {
            const objects = parseObjectsFast('This is /italic/ text');
            const italic = objects.find(o => o.type === 'italic');
            expect(italic).toBeDefined();
        });

        it('parses italic text containing an interior slash', () => {
            // The slash after "A" is followed by a letter, so it is not a valid
            // closing marker; the final slash closes the emphasis.
            const objects = parseObjectsFast('See /J. Phys. Chem. A/C/, 2024.');
            const italic = objects.find(o => o.type === 'italic') as any;
            expect(italic).toBeDefined();
            const text = italic.children.map((c: any) => c.properties?.value ?? '').join('');
            expect(text).toBe('J. Phys. Chem. A/C');
        });

        it('parses subsequent italics after one containing a slash', () => {
            // Regression: an italic whose content contains a special char (the
            // interior slash here) recurses into parseObjectsFast; that recursion
            // must not corrupt the stateful regex iteration and drop later spans.
            const objects = parseObjectsFast(
                '/Combustion and Flame/, /J. Phys. Chem. A/C/, /J. Chem. Theory and Computation/, /ACS Catalysis/'
            );
            const italics = objects
                .filter(o => o.type === 'italic')
                .map((o: any) => o.children.map((c: any) => c.properties?.value ?? '').join(''));
            expect(italics).toEqual([
                'Combustion and Flame',
                'J. Phys. Chem. A/C',
                'J. Chem. Theory and Computation',
                'ACS Catalysis',
            ]);
        });

        it('parses an italic that follows a bracketed link containing slashes', () => {
            // Regression: the slashes inside the link URL/description previously let
            // the italic regex open inside the link and run to the real closing "/",
            // forming one giant match that overlapped the link, was discarded, and
            // swallowed the real italic. The link's interior markers are now masked.
            const objects = parseObjectsFast(
                'see ([[https://github.com/IDAES/idaes-pse][IDAES/idaes-pse]]) the /Open items requiring SATC input/ table'
            );
            const link = objects.find(o => o.type === 'link') as any;
            expect(link).toBeDefined();
            expect(link.properties.path).toBe('https://github.com/IDAES/idaes-pse');
            const italic = objects.find(o => o.type === 'italic') as any;
            expect(italic).toBeDefined();
            const text = italic.children.map((c: any) => c.properties?.value ?? '').join('');
            expect(text).toBe('Open items requiring SATC input');
        });

        it('recovers a link nested inside bold even when its URL has slashes', () => {
            // Emphasis content is re-parsed from the original text, so a link inside
            // the span is recovered rather than corrupted by the marker masking.
            const objects = parseObjectsFast('*with [[http://x/y/z][t]]* after');
            const bold = objects.find(o => o.type === 'bold') as any;
            expect(bold).toBeDefined();
            const link = bold.children.find((c: any) => c.type === 'link');
            expect(link).toBeDefined();
            expect(link.properties.path).toBe('http://x/y/z');
        });

        it('does not parse fractions as italic', () => {
            const objects = parseObjectsFast('38/117 problems and more on 57/117');
            const italic = objects.find(o => o.type === 'italic');
            expect(italic).toBeUndefined();
        });

        it('does not parse file paths as italic', () => {
            const objects = parseObjectsFast('the path /usr/bin/env is common');
            const italic = objects.find(o => o.type === 'italic');
            expect(italic).toBeUndefined();
        });

        it('parses underline text', () => {
            const objects = parseObjectsFast('This is _underlined_ text');
            const underline = objects.find(o => o.type === 'underline');
            expect(underline).toBeDefined();
        });

        it('parses strikethrough text', () => {
            const objects = parseObjectsFast('This is +deleted+ text');
            const strike = objects.find(o => o.type === 'strike-through');
            expect(strike).toBeDefined();
        });

        it('parses inline code', () => {
            const objects = parseObjectsFast('This is ~code~ text');
            const code = objects.find(o => o.type === 'code');
            expect(code).toBeDefined();
        });

        it('parses verbatim text', () => {
            const objects = parseObjectsFast('This is =verbatim= text');
            const verbatim = objects.find(o => o.type === 'verbatim');
            expect(verbatim).toBeDefined();
        });

        it('parses bold that wraps a verbatim span', () => {
            // Regression: `*=Euler.lean=*` (bold of a code identifier) must stay
            // bold-of-verbatim. The verbatim-priority cleanup used to strip the
            // surrounding bold, leaking literal asterisks into the output.
            const objects = parseObjectsFast('*=Euler.lean=*');
            expect(objects).toHaveLength(1);
            const bold = objects[0] as any;
            expect(bold.type).toBe('bold');
            expect(bold.children).toHaveLength(1);
            expect(bold.children[0].type).toBe('verbatim');
            expect(bold.children[0].properties.value).toBe('Euler.lean');
        });

        it('parses bold-wrapped verbatim surrounded by spaces', () => {
            const objects = parseObjectsFast('a *=code=* b');
            const bold = objects.find(o => o.type === 'bold') as any;
            expect(bold).toBeDefined();
            expect(bold.children[0].type).toBe('verbatim');
            // No stray asterisks leaked as plain text.
            const stray = objects.filter(
                o => o.type === 'plain-text' && (o as any).properties?.value?.includes('*')
            );
            expect(stray).toHaveLength(0);
        });

        it('does not read chained verbatim spans as emphasis', () => {
            // Regression guard for the verbatim-priority rule: the interior
            // slashes here are flanked by `=`, so the spurious italic must be
            // dropped — `=foo=/=bar=/=baz=` is three verbatim spans with literal
            // slashes between them, not an italic `/=bar=/`.
            const objects = parseObjectsFast('=foo=/=bar=/=baz=');
            expect(objects.some(o => o.type === 'italic')).toBe(false);
            const verbatims = objects
                .filter(o => o.type === 'verbatim')
                .map((o: any) => o.properties.value);
            expect(verbatims).toEqual(['foo', 'bar', 'baz']);
        });

        it('keeps a marker inside code that cannot close it', () => {
            // An interior `=` followed by a letter is not a closing marker.
            const values = (text: string) => parseObjectsFast(text)
                .filter(o => o.type === 'verbatim' || o.type === 'code')
                .map((o: any) => o.properties.value);
            expect(values('use =feral_ordering=metis= here')).toEqual(['feral_ordering=metis']);
            expect(values('then =x=1= end')).toEqual(['x=1']);
            expect(values('and ~a~b~ too')).toEqual(['a~b']);
            // A marker followed by a closing character still ends the span.
            expect(values('=a= =b= and =a=, done')).toEqual(['a', 'b', 'a']);
            expect(values('a = b = c, and x=y=z')).toEqual([]);
        });

        it('finds a code span after a verbatim span holding its marker', () => {
            const spans = (text: string) => parseObjectsFast(text)
                .filter(o => o.type === 'verbatim' || o.type === 'code')
                .map((o: any) => [o.type, o.properties.value]);
            // The = inside ~=~ must not start a span that swallows =u=
            expect(spans('x ~=~ y =u= z')).toEqual([['code', '='], ['verbatim', 'u']]);
            expect(spans('x =~= y ~u~ z')).toEqual([['verbatim', '~'], ['code', 'u']]);
            expect(spans('keys ~=~, ~u~ and =v=.')).toEqual([['code', '='], ['code', 'u'], ['verbatim', 'v']]);
        });
    });

    describe('Complex Documents', () => {
        it('parses document with mixed content', () => {
            const content = `#+TITLE: Complex Document
#+AUTHOR: Test

* Introduction
Some introductory text with *bold* and /italic/.

** Background
- Point 1
- Point 2

* Methods
#+BEGIN_SRC python
def method():
    pass
#+END_SRC

| Parameter | Value |
|-----------+-------|
| alpha     | 0.1   |

* Results
See ref:fig-1 for details.

cite:smith-2020,jones-2021

* Conclusion
Final thoughts.

bibliography:refs.bib`;
            const doc = parseOrgFast(content);
            expect(doc.keywords.TITLE).toBe('Complex Document');
            expect(doc.children).toHaveLength(4);
            expect(doc.children[0].children).toHaveLength(1); // Background subsection
        });

        it('handles real-world document structure', () => {
            // Simulates tasks.org structure that exposed the :END: bug
            const content = `* TODO First task

* TODO Second task with code
- [ ] checkbox item

#+BEGIN_SRC python :results drawer
print("test")
#+END_SRC

#+RESULTS:
:RESULTS:
test
:END:

* DONE Third task
** Subtask A
** Subtask B

* TODO Fourth task

bibliography:refs.bib`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(4);
            expect(doc.children[0].properties.rawValue).toBe('First task');
            expect(doc.children[1].properties.rawValue).toBe('Second task with code');
            expect(doc.children[2].properties.rawValue).toBe('Third task');
            expect(doc.children[2].children).toHaveLength(2);
            expect(doc.children[3].properties.rawValue).toBe('Fourth task');
        });
    });

    describe('LaTeX Fragments', () => {
        it('parses LaTeX command with braces', () => {
            const objects = parseObjectsFast('See \\ref{fig-1} for details');
            const latex = objects.find(o => o.type === 'latex-fragment') as any;
            expect(latex).toBeDefined();
            expect(latex?.properties?.value).toBe('\\ref{fig-1}');
            expect(latex?.properties?.fragmentType).toBe('command');
        });

        it('parses standalone LaTeX command without braces', () => {
            const objects = parseObjectsFast('\\noindent This is text');
            const latex = objects.find(o => o.type === 'latex-fragment') as any;
            expect(latex).toBeDefined();
            expect(latex?.properties?.value).toBe('\\noindent');
            expect(latex?.properties?.fragmentType).toBe('command');
        });

        it('parses multiple standalone LaTeX commands', () => {
            const objects = parseObjectsFast('\\noindent First line\\newpage Second');
            const latexFragments = objects.filter(o => o.type === 'latex-fragment');
            expect(latexFragments).toHaveLength(2);
            expect((latexFragments[0] as any).properties?.value).toBe('\\noindent');
            expect((latexFragments[1] as any).properties?.value).toBe('\\newpage');
        });

        it('parses inline math with $', () => {
            const objects = parseObjectsFast('The equation $E=mc^2$ is famous');
            const latex = objects.find(o => o.type === 'latex-fragment') as any;
            expect(latex).toBeDefined();
            expect(latex?.properties?.fragmentType).toBe('inline-math');
        });

        it('parses display math with $$', () => {
            const objects = parseObjectsFast('$$\\sum_{i=1}^n x_i$$');
            const latex = objects.find(o => o.type === 'latex-fragment') as any;
            expect(latex).toBeDefined();
            expect(latex?.properties?.fragmentType).toBe('display-math');
        });

        it('parses \\noindent in CENTER block', () => {
            const content = `#+BEGIN_CENTER
\\noindent
*Bold text*
#+END_CENTER`;
            const doc = parseOrgFast(content);
            const centerBlock = doc.section?.children?.[0] as any;
            expect(centerBlock?.type).toBe('center-block');

            // First child should be a paragraph with latex-fragment
            const firstPara = centerBlock?.children?.[0] as any;
            expect(firstPara?.type).toBe('paragraph');
            const latex = firstPara?.children?.find((o: any) => o.type === 'latex-fragment');
            expect(latex).toBeDefined();
            expect(latex?.properties?.value).toBe('\\noindent');
        });
    });

    describe('Edge Cases', () => {
        it('handles headline with asterisks in title', () => {
            const doc = parseOrgFast('* Title with * asterisk');
            expect(doc.children[0].properties.rawValue).toBe('Title with * asterisk');
        });

        it('handles empty headlines', () => {
            // Headlines need at least one char after the asterisks
            const content = `*
* Valid headline`;
            const doc = parseOrgFast(content);
            // Empty headline might not parse, but shouldn't crash
            expect(doc.children.length).toBeGreaterThanOrEqual(1);
        });

        it('handles very deep nesting', () => {
            const content = `* Level 1
** Level 2
*** Level 3
**** Level 4
***** Level 5
****** Level 6`;
            const doc = parseOrgFast(content);
            expect(doc.children).toHaveLength(1);
            let current = doc.children[0];
            for (let i = 2; i <= 6; i++) {
                expect(current.children).toHaveLength(1);
                current = current.children[0];
            }
        });

        it('handles content before first headline', () => {
            const content = `#+TITLE: Test
Some preamble text.

* First headline`;
            const doc = parseOrgFast(content);
            expect(doc.section).toBeDefined();
            expect(doc.children).toHaveLength(1);
        });
    });
});
