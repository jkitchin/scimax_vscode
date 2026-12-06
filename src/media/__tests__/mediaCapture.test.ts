import { describe, it, expect } from 'vitest';
import {
    ageText,
    extOf,
    groupInbox,
    inboxEntry,
    InboxFile,
    insertText,
    linkPath,
    mediaFileName,
    mediaKind,
    needsImageConversion,
    parseCaptureMeta,
    safeStem,
    sizeText,
    timestampName,
    uniqueName,
    filePathsInText,
} from '../mediaCapture';

const f = (name: string, mtimeMs = 1000, size = 10): InboxFile => inboxEntry(name, size, mtimeMs)!;

describe('kinds', () => {
    it('classifies by extension, ignoring case', () => {
        expect(mediaKind('IMG_1.HEIC')).toBe('image');
        expect(mediaKind('memo.m4a')).toBe('audio');
        expect(mediaKind('clip.MOV')).toBe('video');
        expect(mediaKind('data.csv')).toBe('document');
        expect(mediaKind('note.txt')).toBe('text');
        expect(mediaKind('thing.xyz')).toBe('other');
        expect(mediaKind('noext')).toBe('other');
        expect(extOf('.hidden')).toBe('');
    });

    it('converts images browsers cannot show', () => {
        expect(needsImageConversion('a.heic')).toBe('jpg');
        expect(needsImageConversion('a.TIFF')).toBe('png');
        expect(needsImageConversion('a.jpg')).toBeUndefined();
    });
});

describe('inboxEntry', () => {
    it('maps iCloud placeholders to their real names', () => {
        expect(inboxEntry('.IMG_1.jpg.icloud', 200, 5)).toEqual({
            name: 'IMG_1.jpg', diskName: '.IMG_1.jpg.icloud', size: 200, mtimeMs: 5, placeholder: true,
        });
    });

    it('skips hidden, temporary and lock files', () => {
        for (const name of ['.DS_Store', '~$report.docx', 'desktop.ini', 'Thumbs.db', 'x.part', 'y.crdownload', 'z.tmp']) {
            expect(inboxEntry(name, 1, 1), name).toBeUndefined();
        }
        expect(inboxEntry('photo.jpg', 1, 1)?.placeholder).toBe(false);
    });
});

describe('groupInbox', () => {
    it('groups a photo with its sidecar and caption text, newest first', () => {
        const captures = groupInbox([
            f('lab-1.jpg', 100), f('lab-1.json', 101), f('memo.m4a', 300), f('memo.txt', 301),
            f('note-7.txt', 200), f('report.pdf', 50),
        ]);
        expect(captures.map(c => [c.stem, c.kind])).toEqual([
            ['memo', 'audio'], ['note-7', 'text'], ['lab-1', 'image'], ['report', 'document'],
        ]);
        const lab = captures[2];
        expect(lab.primary?.name).toBe('lab-1.jpg');
        expect(lab.metadata?.name).toBe('lab-1.json');
        expect(captures[0].text?.name).toBe('memo.txt');
        expect(captures[1].primary).toBeUndefined();
        expect(captures[1].text?.name).toBe('note-7.txt');
    });

    it('makes the image primary in a Live Photo pair, the video an attachment', () => {
        const [c] = groupInbox([f('IMG_5.MOV'), f('IMG_5.HEIC')]);
        expect(c.kind).toBe('image');
        expect(c.primary?.name).toBe('IMG_5.HEIC');
        expect(c.attachments.map(a => a.name)).toEqual(['IMG_5.MOV']);
    });

    it('treats a JSON file on its own as a document', () => {
        const [c] = groupInbox([f('export.json')]);
        expect(c.kind).toBe('document');
        expect(c.metadata).toBeUndefined();
    });
});

describe('parseCaptureMeta', () => {
    it('reads caption, items, text and time with any key case', () => {
        const meta = parseCaptureMeta(JSON.stringify({
            Caption: 'Wafer after anneal', Items: ['S-7K3QX9', 'item:R-E30Q97', 'S-7K3QX9'], Note: 'cracked edge', Created: '2026-12-06T14:30',
        }));
        expect(meta).toEqual({
            caption: 'Wafer after anneal', items: ['S-7K3QX9', 'R-E30Q97'], text: 'cracked edge', created: '2026-12-06T14:30', location: undefined,
        });
    });

    it('accepts items as a string of scanned labels, undoing the QR template', () => {
        const meta = parseCaptureMeta('{"items": "https://lab.example.org/i/S-1\\nhttps://lab.example.org/i/R-22, junk"}',
            'https://lab.example.org/i/{id}');
        expect(meta.items).toEqual(['S-1', 'R-22']);
    });

    it('survives bad JSON', () => {
        expect(parseCaptureMeta('not json')).toEqual({ caption: undefined, items: [], text: undefined, created: undefined, location: undefined });
        expect(parseCaptureMeta('[1,2]').items).toEqual([]);
    });
});

describe('names', () => {
    const date = new Date(2026, 11, 6, 14, 30, 12);

    it('prefixes the capture time and cleans the name', () => {
        expect(timestampName(date)).toBe('2026-12-06-143012');
        expect(mediaFileName('IMG_4021.HEIC', date, 'jpg')).toBe('2026-12-06-143012-IMG_4021.jpg');
        expect(mediaFileName('Café photo (1).PNG', date)).toBe('2026-12-06-143012-Cafe-photo-1.png');
        expect(mediaFileName('2026-12-06 lab.jpg', date)).toBe('2026-12-06-lab.jpg');
        expect(mediaFileName('lab-2026-12-06-143012.jpg', date)).toBe('lab-2026-12-06-143012.jpg');
        expect(mediaFileName('IMG_20261206.jpg', date)).toBe('IMG_20261206.jpg');
        expect(mediaFileName('IMG_4021.jpg', date)).toBe('2026-12-06-143012-IMG_4021.jpg');
        expect(mediaFileName('###.jpg', date)).toBe('2026-12-06-143012.jpg');
        expect(safeStem('a'.repeat(100))).toHaveLength(60);
    });

    it('avoids names that are taken', () => {
        const taken = new Set(['a.jpg', 'a-2.jpg']);
        expect(uniqueName('a.jpg', n => taken.has(n))).toBe('a-3.jpg');
        expect(uniqueName('b.jpg', n => taken.has(n))).toBe('b.jpg');
    });

    it('makes relative link paths', () => {
        expect(linkPath('media\\x.jpg')).toBe('./media/x.jpg');
        expect(linkPath('../shared/x.jpg')).toBe('../shared/x.jpg');
    });
});

describe('insertText', () => {
    const date = new Date(2026, 11, 6, 14, 30, 12);

    it('writes an org image with caption, width and item links', () => {
        expect(insertText({
            format: 'org', kind: 'image', path: './media/a.jpg', caption: 'Wafer\nafter anneal', items: ['S-1'], imageWidth: 600,
        })).toBe('#+CAPTION: Wafer after anneal\n#+attr_org: :width 600\n[[./media/a.jpg]]\nItems: [[item:S-1]]\n');
    });

    it('writes a recording with its transcript in a quote', () => {
        expect(insertText({ format: 'org', kind: 'audio', path: './media/m.m4a', date, text: 'line one\nline two' }))
            .toBe('[[./media/m.m4a][Recording 2026-12-06 14:30]]\n#+begin_quote\nline one\nline two\n#+end_quote\n');
    });

    it('writes documents, notes and attachments', () => {
        expect(insertText({ format: 'org', kind: 'document', path: './media/r.pdf', name: 'r.pdf', caption: 'spectra' }))
            .toBe('[[./media/r.pdf][r.pdf]] spectra\n');
        expect(insertText({ format: 'org', kind: 'text', text: 'Balance reads 1.0023 g', items: ['R-2'] }))
            .toBe('Items: [[item:R-2]]\nBalance reads 1.0023 g\n');
        expect(insertText({ format: 'org', kind: 'image', path: './media/i.jpg', attachments: ['./media/i.mov'] }))
            .toBe('[[./media/i.jpg]]\n[[./media/i.mov][i.mov]]\n');
    });

    it('writes Markdown', () => {
        expect(insertText({ format: 'markdown', kind: 'image', path: './media/a b.jpg', caption: 'Wafer [1]', items: ['S-1'] }))
            .toBe('![Wafer 1](media/a%20b.jpg)\nItems: item:S-1\n');
        expect(insertText({ format: 'markdown', kind: 'audio', path: './media/m.m4a', date, text: 'hi' }))
            .toBe('[Recording 2026-12-06 14:30](media/m.m4a)\n> hi\n');
    });
});

describe('display helpers', () => {
    it('formats ages and sizes', () => {
        expect(ageText(0, 30_000)).toBe('just now');
        expect(ageText(0, 5 * 60_000)).toBe('5 min ago');
        expect(ageText(0, 3 * 3600_000)).toBe('3 h ago');
        expect(ageText(0, 72 * 3600_000)).toBe('3 days ago');
        expect(sizeText(500)).toBe('500 B');
        expect(sizeText(840_000)).toBe('820 KB');
        expect(sizeText(3.4 * 1024 * 1024)).toBe('3.4 MB');
    });
});

describe('filePathsInText', () => {
    const files = new Set([
        '/Users/me/Library/Group Containers/group.com.apple.coreservices.useractivityd/shared-pasteboard/items/2E5B/IMG_0652.jpeg',
        '/tmp/a b.png',
        'C:\\Users\\me\\shot.png',
    ]);
    const isFile = (p: string) => files.has(p);

    it('recognizes a Universal Clipboard photo path', () => {
        const p = '/Users/me/Library/Group Containers/group.com.apple.coreservices.useractivityd/shared-pasteboard/items/2E5B/IMG_0652.jpeg';
        expect(filePathsInText(p + '\n', isFile)).toEqual([p]);
    });

    it('accepts file:// URLs, Windows paths and several lines', () => {
        expect(filePathsInText('file:///tmp/a%20b.png\r\nC:\\Users\\me\\shot.png', isFile)).toEqual(['/tmp/a b.png', 'C:\\Users\\me\\shot.png']);
    });

    it('rejects ordinary text, relative paths and missing files', () => {
        expect(filePathsInText('see /tmp/a b.png', isFile)).toBeUndefined();
        expect(filePathsInText('IMG_0652.jpeg', isFile)).toBeUndefined();
        expect(filePathsInText('/tmp/missing.png', isFile)).toBeUndefined();
        expect(filePathsInText('/tmp/a b.png\nnot a path', isFile)).toBeUndefined();
        expect(filePathsInText('   ', isFile)).toBeUndefined();
    });
});
