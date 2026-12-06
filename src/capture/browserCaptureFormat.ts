/**
 * Browser capture: the data a bookmarklet sends through a
 * `vscode://jkitchin.scimax-vscode/<route>?data=...` URI, and the org text
 * made from it. No VS Code imports, so it can be unit tested.
 *
 * VS Code decodes a URI's query once before the handler sees it, so a value
 * containing `&` or `%` would arrive broken. The bookmarklets therefore send
 * every field in one `data` parameter: UTF-8 JSON in base64url, whose
 * alphabet (A-Z a-z 0-9 - _) survives that decoding unchanged.
 */

export const URI_PREFIX = 'vscode://jkitchin.scimax-vscode';

/** Limits on what a capture may carry (a link click is untrusted input). */
export const LIMITS = {
    data: 100_000,   // the encoded data parameter
    url: 2048,
    title: 500,
    text: 20_000,
    doi: 200,
};

export interface CapturePayload {
    /** Page address; only http(s) is kept. */
    url?: string;
    /** Page title. */
    title?: string;
    /** Selected text. */
    text?: string;
    /** DOI read from the page, without a doi.org prefix. */
    doi?: string;
}

function clip(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.replace(/\r\n?/g, '\n').trim();
    if (!trimmed) return undefined;
    return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** The URL if it is an http(s) address, else undefined. */
export function safeHttpUrl(value: unknown): string | undefined {
    const url = clip(value, LIMITS.url);
    if (!url) return undefined;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : undefined;
    } catch {
        return undefined;
    }
}

/** A DOI (10.xxxx/...) from a bare DOI, `doi:` form or doi.org URL. */
export function normalizeDoi(value: unknown): string | undefined {
    const raw = clip(value, LIMITS.doi + 40);
    if (!raw) return undefined;
    let doi = raw.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
    try { doi = decodeURIComponent(doi); } catch { /* keep as is */ }
    doi = doi.trim().replace(/[.,;]+$/, '');
    if (!/^10\.\d{4,9}\/\S+$/.test(doi) || doi.length > LIMITS.doi) return undefined;
    return doi;
}

/**
 * The DOI a page address carries: a doi.org link, a publisher path with
 * `/doi/10....`, or an arXiv abstract (arXiv DOIs are 10.48550/arXiv.<id>).
 */
export function doiFromUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;
    let parsed: URL;
    try { parsed = new URL(url); } catch { return undefined; }
    const host = parsed.hostname.toLowerCase();
    if (host === 'doi.org' || host === 'dx.doi.org') {
        return normalizeDoi(parsed.pathname.slice(1));
    }
    if (host.endsWith('arxiv.org')) {
        const m = parsed.pathname.match(/^\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/);
        if (m) return `10.48550/arXiv.${m[1]}`;
    }
    const m = parsed.pathname.match(/\/doi\/(?:abs\/|full\/|pdf\/|epdf\/)?(10\.\d{4,9}\/[^?#]+)/i);
    return m ? normalizeDoi(m[1]) : undefined;
}

/** Encode a payload the way the bookmarklets do (used by tests). */
export function encodePayload(payload: CapturePayload): string {
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Read a capture from a URI query. Takes the `data=` form the bookmarklets
 * send, and also plain `url=`, `title=`, `text=`, `doi=` parameters for
 * hand-written links (safe only for values without `&` or `%`).
 * Returns undefined when nothing usable is present.
 */
export function parseCaptureQuery(query: string): CapturePayload | undefined {
    let raw: Record<string, unknown> = {};
    const dataMatch = query.match(/(?:^|&)data=([A-Za-z0-9_-]+)/);
    if (dataMatch) {
        if (dataMatch[1].length > LIMITS.data) return undefined;
        try {
            const parsed = JSON.parse(Buffer.from(dataMatch[1], 'base64url').toString('utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
        } catch {
            return undefined;
        }
    } else {
        const params = new URLSearchParams(query);
        for (const key of ['url', 'title', 'text', 'body', 'doi']) {
            const value = params.get(key);
            if (value !== null) raw[key === 'body' ? 'text' : key] = value;
        }
    }
    const payload: CapturePayload = {
        url: safeHttpUrl(raw.url),
        title: clip(raw.title, LIMITS.title)?.replace(/\s+/g, ' '),
        text: clip(raw.text, LIMITS.text),
        doi: normalizeDoi(raw.doi),
    };
    if (!payload.url && !payload.title && !payload.text && !payload.doi) return undefined;
    return payload;
}

/** URL made safe inside an org bracket link. */
export function orgLinkTarget(url: string): string {
    return url.replace(/\[/g, '%5B').replace(/\]/g, '%5D').replace(/ /g, '%20');
}

/** Text made safe as an org bracket-link description. */
export function orgLinkDescription(text: string): string {
    return text.replace(/\[/g, '{').replace(/\]/g, '}').replace(/\s+/g, ' ').trim();
}

/** `[[url][title]]`, or the title alone, or the URL alone. */
export function orgPageLink(payload: CapturePayload): string {
    const title = payload.title ? orgLinkDescription(payload.title) : '';
    if (payload.url) {
        const target = orgLinkTarget(payload.url);
        return title ? `[[${target}][${title}]]` : `[[${target}]]`;
    }
    return title || 'Captured from the web';
}

/** Inactive org timestamp, e.g. `[2026-12-06 Sun 14:30]`. */
export function inactiveTimestamp(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
    return `[${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${day} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}]`;
}

/**
 * Selected text as the body of a quote block: a line that would start a
 * heading gets a leading space, and a `#+` line (which could close the block)
 * is comma-escaped as org does inside blocks.
 */
export function quoteBody(text: string): string {
    return text.split('\n').map(line => {
        if (/^\*+(\s|$)/.test(line)) return ' ' + line;
        if (/^\s*,*#\+/.test(line)) return ',' + line;
        return line;
    }).join('\n');
}

/** `[title](url)`, or the title alone, or `<url>`. */
export function markdownPageLink(payload: CapturePayload): string {
    const title = payload.title ? payload.title.replace(/[[\]]/g, '\\$&').replace(/\s+/g, ' ') : '';
    if (payload.url) {
        const target = payload.url.replace(/[()<> ]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
        return title ? `[${title}](${target})` : `<${target}>`;
    }
    return title || 'Captured from the web';
}

/**
 * Text for a capture, in org or markdown. With `heading`, the source link
 * becomes a heading (for appending to the journal); without it, a plain line
 * (for inserting at the cursor). `extra` follows the link, e.g. a citation.
 */
export function formatCapture(
    payload: CapturePayload,
    date: Date,
    options: { heading: boolean; extra?: string; markdown?: boolean }
): string {
    const link = options.markdown ? markdownPageLink(payload) : orgPageLink(payload);
    const first = link + (options.extra ? ` ${options.extra}` : '');
    const stamp = inactiveTimestamp(date);
    if (options.markdown) {
        const lines = [options.heading ? `## ${first}` : first, '', `*${stamp.slice(1, -1)}*`];
        if (payload.text) {
            lines.push('', ...payload.text.split('\n').map(line => (line ? `> ${line}` : '>')));
        }
        return lines.join('\n') + '\n';
    }
    const lines = [options.heading ? `* ${first}` : first, stamp];
    if (payload.text) {
        lines.push('', '#+begin_quote', quoteBody(payload.text), '#+end_quote');
    }
    return lines.join('\n') + '\n';
}

/**
 * Bookmarklet that sends the page to `route`. `withDoi` also reads the DOI
 * from the page's citation meta tags. The source has no `%`, which browsers
 * would decode in a bookmark URL.
 */
export function bookmarklet(route: 'capture' | 'store-link' | 'cite'): string {
    const doi = route === 'cite'
        ? "const m=document.querySelector('meta[name=\"citation_doi\" i],meta[name=\"dc.identifier\" i],"
          + "meta[name=\"prism.doi\" i],meta[property=\"citation_doi\" i]');"
          + "d.doi=m?m.content:'';"
        : '';
    return 'javascript:(()=>{'
        + "const d={url:location.href,title:document.title,text:String(getSelection()).slice(0,20000)};"
        + doi
        + 'const b=new TextEncoder().encode(JSON.stringify(d));'
        + "let s='';b.forEach(c=>{s+=String.fromCharCode(c)});"
        + `location.href='${URI_PREFIX}/${route}?data='`
        + "+btoa(s).replace(/[+]/g,'-').replace(/[/]/g,'_').replace(/=+$/,'');"
        + '})()';
}
