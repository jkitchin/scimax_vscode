import { describe, it, expect } from 'vitest';
import {
    bookmarklet, doiFromUrl, encodePayload, formatCapture, inactiveTimestamp,
    normalizeDoi, orgPageLink, parseCaptureQuery, quoteBody, safeHttpUrl, LIMITS,
} from '../browserCaptureFormat';

/** Run a bookmarklet against a fake page; return the URI it navigates to. */
function runBookmarklet(source: string, page: { href: string; title: string; selection: string; meta?: string }): string {
    const location = { href: page.href };
    const document = {
        title: page.title,
        querySelector: () => (page.meta ? { content: page.meta } : null),
    };
    const getSelection = () => page.selection;
    const code = decodeURIComponent(source.replace(/^javascript:/, ''));
    new Function('location', 'document', 'getSelection', 'TextEncoder', 'btoa', code)(
        location, document, getSelection, TextEncoder,
        (s: string) => Buffer.from(s, 'binary').toString('base64'));
    return location.href;
}

describe('parseCaptureQuery', () => {
    it('round-trips a data payload with characters a query would break on', () => {
        const payload = { url: 'https://example.com/a?b=1&c=2', title: 'A & B 100%', text: 'x = 50% & y\nλ → ∞ 🎉' };
        expect(parseCaptureQuery(`data=${encodePayload(payload)}`)).toEqual({ ...payload, doi: undefined });
    });

    it('accepts plain parameters', () => {
        expect(parseCaptureQuery('url=https://example.com&title=Hello&body=quoted')).toEqual({
            url: 'https://example.com', title: 'Hello', text: 'quoted', doi: undefined,
        });
    });

    it('drops non-http urls and rejects empty captures', () => {
        expect(parseCaptureQuery(`data=${encodePayload({ url: 'javascript:alert(1)', title: 't' })}`)?.url).toBeUndefined();
        expect(parseCaptureQuery(`data=${encodePayload({ url: 'file:///etc/passwd' })}`)).toBeUndefined();
        expect(parseCaptureQuery('')).toBeUndefined();
        expect(parseCaptureQuery('data=!!!')).toBeUndefined();
        expect(parseCaptureQuery(`data=${Buffer.from('[1,2]').toString('base64url')}`)).toBeUndefined();
    });

    it('caps sizes', () => {
        const p = parseCaptureQuery(`data=${encodePayload({ title: 't'.repeat(2000), text: 'x'.repeat(50_000) })}`);
        expect(p?.title?.length).toBe(LIMITS.title);
        expect(p?.text?.length).toBe(LIMITS.text);
        expect(parseCaptureQuery(`data=${'A'.repeat(LIMITS.data + 1)}`)).toBeUndefined();
    });
});

describe('DOIs', () => {
    it('normalizes DOI forms', () => {
        expect(normalizeDoi('https://doi.org/10.1021/jacs.5b01234')).toBe('10.1021/jacs.5b01234');
        expect(normalizeDoi('doi:10.1038/nature12373.')).toBe('10.1038/nature12373');
        expect(normalizeDoi('ISBN 123')).toBeUndefined();
    });

    it('finds DOIs in page addresses', () => {
        expect(doiFromUrl('https://doi.org/10.1021/acs.jpcc.0c01234')).toBe('10.1021/acs.jpcc.0c01234');
        expect(doiFromUrl('https://pubs.acs.org/doi/10.1021/acscatal.1c00001')).toBe('10.1021/acscatal.1c00001');
        expect(doiFromUrl('https://onlinelibrary.wiley.com/doi/full/10.1002/anie.202100001?af=R')).toBe('10.1002/anie.202100001');
        expect(doiFromUrl('https://arxiv.org/abs/2401.01234v2')).toBe('10.48550/arXiv.2401.01234');
        expect(doiFromUrl('https://example.com/page')).toBeUndefined();
    });
});

describe('formatting', () => {
    const date = new Date(2026, 11, 6, 9, 5);

    it('makes an inactive timestamp', () => {
        expect(inactiveTimestamp(date)).toBe('[2026-12-06 Sun 09:05]');
    });

    it('escapes brackets in links', () => {
        expect(orgPageLink({ url: 'https://x.org/a[1]', title: 'Title [draft]' })).toBe('[[https://x.org/a%5B1%5D][Title {draft}]]');
        expect(safeHttpUrl('ftp://x')).toBeUndefined();
    });

    it('keeps quoted text from closing the block or making headings', () => {
        expect(quoteBody('* not a heading\n#+end_quote\nplain')).toBe(' * not a heading\n,#+end_quote\nplain');
    });

    it('formats an org capture', () => {
        expect(formatCapture({ url: 'https://x.org', title: 'Page', text: 'Quoted' }, date, { heading: true })).toBe(
            '* [[https://x.org][Page]]\n[2026-12-06 Sun 09:05]\n\n#+begin_quote\nQuoted\n#+end_quote\n');
        expect(formatCapture({ url: 'https://x.org', title: 'Page' }, date, { heading: false, extra: 'cite:&k' })).toBe(
            '[[https://x.org][Page]] cite:&k\n[2026-12-06 Sun 09:05]\n');
    });

    it('formats a markdown capture', () => {
        expect(formatCapture({ url: 'https://x.org/(a)', title: 'Page', text: 'one\n\ntwo' }, date, { heading: true, markdown: true })).toBe(
            '## [Page](https://x.org/%28a%29)\n\n*2026-12-06 Sun 09:05*\n\n> one\n>\n> two\n');
    });
});

describe('bookmarklets', () => {
    it('contain no percent signs, which browsers decode in bookmark URLs', () => {
        for (const route of ['capture', 'cite', 'store-link'] as const) {
            expect(bookmarklet(route)).not.toContain('%');
        }
    });

    it('send what the handler reads back', () => {
        const href = runBookmarklet(bookmarklet('capture'), {
            href: 'https://example.com/?q=a&b=%20', title: 'Ünïcode & more', selection: '50% & λ 🎉',
        });
        expect(href.startsWith('vscode://jkitchin.scimax-vscode/capture?data=')).toBe(true);
        const query = href.slice(href.indexOf('?') + 1);
        expect(parseCaptureQuery(query)).toEqual({
            url: 'https://example.com/?q=a&b=%20', title: 'Ünïcode & more', text: '50% & λ 🎉', doi: undefined,
        });
    });

    it('cite bookmarklet reads the DOI meta tag', () => {
        const href = runBookmarklet(bookmarklet('cite'), {
            href: 'https://pubs.example.org/article', title: 'Paper', selection: '', meta: 'doi:10.1021/abc.123',
        });
        expect(href).toContain('/cite?data=');
        expect(parseCaptureQuery(href.slice(href.indexOf('?') + 1))?.doi).toBe('10.1021/abc.123');
    });
});
