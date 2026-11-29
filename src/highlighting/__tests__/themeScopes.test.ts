/**
 * The bundled colour themes (themes/*.json) must name org scopes that exist.
 *
 * A theme rule for an org scope only takes effect if something produces that
 * scope: the org TextMate grammar, or a semanticTokenScopes mapping (which
 * VS Code uses to look a semantic token up in the theme's rules). A rule for
 * any other `.org` scope silently does nothing, which is how timestamps,
 * block delimiters and drawers lost their colours in every bundled theme.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

/** Every scope name the grammar can assign (name / contentName, anywhere in it). */
function grammarScopes(): Set<string> {
    const scopes = new Set<string>();
    const walk = (node: unknown): void => {
        if (!node || typeof node !== 'object') return;
        for (const [key, value] of Object.entries(node)) {
            if ((key === 'name' || key === 'contentName') && typeof value === 'string') {
                for (const s of value.split(/\s+/)) if (s) scopes.add(s);
            } else {
                walk(value);
            }
        }
    };
    walk(read('syntaxes/org.tmLanguage.json'));
    return scopes;
}

/** Scopes semantic tokens are looked up by (contributes.semanticTokenScopes). */
function semanticLookupScopes(): Set<string> {
    const scopes = new Set<string>();
    for (const entry of read('package.json').contributes.semanticTokenScopes ?? []) {
        for (const list of Object.values(entry.scopes as Record<string, string[]>)) {
            for (const s of list) scopes.add(s);
        }
    }
    return scopes;
}

const THEMES = fs.readdirSync(path.join(ROOT, 'themes')).filter(f => f.endsWith('.json'));

describe('bundled themes', () => {
    const produced = [...grammarScopes(), ...semanticLookupScopes()];
    // A selector matches a scope equal to it or extending it by whole segments.
    const exists = (selector: string) => produced.some(s => s === selector || s.startsWith(selector + '.'));

    it('finds the themes and the grammar', () => {
        expect(THEMES.length).toBeGreaterThanOrEqual(3);
        expect(produced.length).toBeGreaterThan(100);
    });

    for (const file of THEMES) {
        it(`${file} only names org scopes that something produces`, () => {
            const theme = read(path.join('themes', file));
            const missing = new Set<string>();
            for (const rule of theme.tokenColors ?? []) {
                const selectors: string[] = Array.isArray(rule.scope) ? rule.scope : String(rule.scope ?? '').split(',');
                for (const selector of selectors) {
                    for (const part of selector.trim().split(/\s+/)) {
                        if (part.endsWith('.org') && !exists(part)) missing.add(part);
                    }
                }
            }
            expect([...missing]).toEqual([]);
        });

        it(`${file} keeps the level-1 heading rule to level 1`, () => {
            // entity.name.section.org is on every heading title, so a level-1
            // rule naming it would colour all levels when semantic highlighting is off.
            const theme = read(path.join('themes', file));
            const level1 = (theme.tokenColors ?? []).find((r: { scope?: string | string[] }) =>
                ([] as string[]).concat(r.scope ?? []).includes('markup.heading.1.org'));
            expect(level1).toBeDefined();
            expect([].concat(level1.scope)).not.toContain('entity.name.section.org');
        });
    }
});
