import { describe, it, expect, vi } from 'vitest';

vi.mock('vscode', () => ({}));

import { blockBeginName, findBlockEnd } from '../blockDecorations';

describe('blockBeginName', () => {
    it('takes the whole block name, lower-cased', () => {
        expect(blockBeginName('#+begin_notes')).toBe('notes');
        expect(blockBeginName('#+BEGIN_CENTER')).toBe('center');
        expect(blockBeginName('  #+begin_my-block :opt 1')).toBe('my-block');
    });

    it('does not match dynamic blocks or other keywords', () => {
        expect(blockBeginName('#+BEGIN: clocktable :scope file')).toBeNull();
        expect(blockBeginName('#+TITLE: begin_notes')).toBeNull();
        expect(blockBeginName('text #+begin_center')).toBeNull();
    });
});

describe('findBlockEnd', () => {
    const lines = ['#+begin_notes', 'body', '#+end_note', '#+END_NOTES', 'after'];

    it('finds the end with the same name, any case', () => {
        expect(findBlockEnd(lines, 0, 'notes')).toBe(3);
    });

    it('does not stop at an end whose name is only a prefix', () => {
        expect(findBlockEnd(['#+begin_note', '#+end_notes', '#+end_note'], 0, 'note')).toBe(2);
    });

    it('returns -1 for an unclosed block', () => {
        expect(findBlockEnd(['#+begin_center', 'text'], 0, 'center')).toBe(-1);
    });
});
