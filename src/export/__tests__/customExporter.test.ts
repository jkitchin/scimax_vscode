/**
 * Tests for Custom Exporter System
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

// Mock vscode module before importing customExporter (which imports pathResolver)
vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: vi.fn(() => ({
            get: vi.fn((key: string) => {
                if (key === 'directory') return '';
                return undefined;
            })
        }))
    }
}));

// Import the module under test
import {
    compileTemplate,
    renderTemplate,
    extractCustomKeywords,
    ExporterRegistry,
    getDefaultExporterPaths,
    initializeExporterRegistry,
    EXAMPLE_CMU_MEMO_MANIFEST,
    EXAMPLE_CMU_MEMO_TEMPLATE,
    TemplateContext,
    KeywordDefinition,
    ExporterManifest,
    resolveCustomExporterRoute,
    resolveCustomExporterRouteForContent,
    parseManifest,
    stripJsonExtras,
    buildExporterOrgTemplate,
    findMissingRequiredKeywords,
    EXAMPLE_CMU_MEMO_ORG_TEMPLATE,
    executeCustomExport,
    injectLatexHeaders,
    CustomExporter,
} from '../customExporter';

describe('Custom Exporter Template Engine', () => {
    describe('compileTemplate', () => {
        it('should compile a simple template', () => {
            const template = compileTemplate('Hello {{name}}!');
            expect(template).toBeDefined();
            expect(typeof template).toBe('function');
        });

        it('should compile template with conditionals', () => {
            const template = compileTemplate('{{#if show}}Visible{{/if}}');
            expect(template).toBeDefined();
        });

        it('should compile template with each loops', () => {
            const template = compileTemplate('{{#each items}}{{this}}{{/each}}');
            expect(template).toBeDefined();
        });
    });

    describe('renderTemplate', () => {
        it('should render simple variable substitution', () => {
            const template = compileTemplate('Hello {{name}}!');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
                name: 'World',
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('Hello World!');
        });

        it('should render multiple variables', () => {
            const template = compileTemplate('{{title}} by {{author}}');
            const context: TemplateContext = {
                title: 'My Document',
                author: 'John Doe',
                date: '2024-01-01',
                language: 'en',
                body: '',
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('My Document by John Doe');
        });

        it('should render conditionals with truthy values', () => {
            const template = compileTemplate('{{#if showIntro}}Introduction{{/if}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
                showIntro: true,
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('Introduction');
        });

        it('should not render conditionals with falsy values', () => {
            const template = compileTemplate('{{#if showIntro}}Introduction{{/if}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
                showIntro: false,
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('');
        });

        it('should render else branch when condition is falsy', () => {
            const template = compileTemplate('{{#if premium}}Pro{{else}}Free{{/if}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
                premium: false,
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('Free');
        });

        it('should render each loops', () => {
            const template = compileTemplate('{{#each items}}[{{this}}]{{/each}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
                items: ['a', 'b', 'c'],
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('[a][b][c]');
        });

        it('should render raw body content with triple braces', () => {
            const template = compileTemplate('{{{body}}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '<div>HTML content</div>',
            };
            const result = renderTemplate(template, context);
            expect(result).toBe('<div>HTML content</div>');
        });

        it('should handle missing variables gracefully', () => {
            const template = compileTemplate('Value: {{missing}}');
            const context: TemplateContext = {
                title: '',
                author: '',
                date: '',
                language: 'en',
                body: '',
            };
            const result = renderTemplate(template, context);
            // Handlebars returns empty string for missing variables by default
            expect(result).toBe('Value: ');
        });
    });

    describe('Handlebars Helpers', () => {
        describe('default helper', () => {
            it('should return value when present', () => {
                const template = compileTemplate('{{default name "Anonymous"}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    name: 'John',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('John');
            });

            it('should return default when value is missing', () => {
                const template = compileTemplate('{{default name "Anonymous"}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('Anonymous');
            });

            it('should return default when value is empty string', () => {
                const template = compileTemplate('{{default name "Anonymous"}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    name: '',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('Anonymous');
            });
        });

        describe('required helper', () => {
            it('should return value when present', () => {
                const template = compileTemplate('{{required name "name"}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    name: 'John',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('John');
            });

            it('should return NOT FOUND placeholder when missing', () => {
                const template = compileTemplate('{{required name "name"}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('[NOT FOUND: name]');
            });
        });

        describe('join helper', () => {
            it('should join array with separator', () => {
                const template = compileTemplate('{{join items ", "}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    items: ['apple', 'banana', 'cherry'],
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('apple, banana, cherry');
            });

            it('should return empty string for non-array', () => {
                const template = compileTemplate('{{join notArray ", "}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    notArray: 'string',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('');
            });
        });

        describe('ifeq helper', () => {
            it('should render content when values are equal', () => {
                const template = compileTemplate('{{#ifeq status "active"}}Active{{/ifeq}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    status: 'active',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('Active');
            });

            it('should not render content when values differ', () => {
                const template = compileTemplate('{{#ifeq status "active"}}Active{{/ifeq}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    status: 'inactive',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('');
            });
        });

        describe('upper/lower helpers', () => {
            it('should convert to uppercase', () => {
                const template = compileTemplate('{{upper name}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    name: 'hello',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('HELLO');
            });

            it('should convert to lowercase', () => {
                const template = compileTemplate('{{lower name}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    name: 'HELLO',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe('hello');
            });
        });

        describe('today/year helpers', () => {
            it('should return current date in ISO format', () => {
                const template = compileTemplate('{{today}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                };
                const result = renderTemplate(template, context);
                expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
            });

            it('should return current year', () => {
                const template = compileTemplate('{{year}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                };
                const result = renderTemplate(template, context);
                expect(result).toBe(String(new Date().getFullYear()));
            });
        });

        describe('latex helper', () => {
            it('should escape special LaTeX characters', () => {
                const template = compileTemplate('{{latex text}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    text: 'Price: $100 & 50%',
                };
                const result = renderTemplate(template, context);
                expect(result).toContain('\\$');
                expect(result).toContain('\\&');
                expect(result).toContain('\\%');
            });
        });

        describe('html helper', () => {
            it('should escape HTML special characters', () => {
                const template = compileTemplate('{{html text}}');
                const context: TemplateContext = {
                    title: '',
                    author: '',
                    date: '',
                    language: 'en',
                    body: '',
                    text: '<script>alert("xss")</script>',
                };
                const result = renderTemplate(template, context);
                expect(result).toContain('&lt;');
                expect(result).toContain('&gt;');
                expect(result).toContain('&quot;');
            });
        });
    });
});

describe('extractCustomKeywords', () => {
    // Create a minimal mock document
    function createMockDoc(keywords: Record<string, string> = {}): any {
        return {
            type: 'org-data',
            keywords,
            children: [],
        };
    }

    it('should extract keyword with value', () => {
        const doc = createMockDoc({ DEPARTMENT: 'Chemical Engineering' });
        const defs: Record<string, KeywordDefinition> = {
            department: { description: 'Department name' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.department).toBe('Chemical Engineering');
    });

    it('should use default value when keyword is missing', () => {
        const doc = createMockDoc({});
        const defs: Record<string, KeywordDefinition> = {
            department: { default: 'Default Department' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.department).toBe('Default Department');
    });

    it('should mark required missing fields with NOT FOUND', () => {
        const doc = createMockDoc({});
        const defs: Record<string, KeywordDefinition> = {
            recipient: { required: true },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.recipient).toBe('[NOT FOUND: recipient]');
    });

    it('should parse boolean type', () => {
        const doc = createMockDoc({ SIGNATURE: 'true' });
        const defs: Record<string, KeywordDefinition> = {
            signature: { type: 'boolean' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.signature).toBe(true);
    });

    it('should parse boolean type with "yes"', () => {
        const doc = createMockDoc({ SIGNATURE: 'yes' });
        const defs: Record<string, KeywordDefinition> = {
            signature: { type: 'boolean' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.signature).toBe(true);
    });

    it('should parse boolean type with "t"', () => {
        const doc = createMockDoc({ SIGNATURE: 't' });
        const defs: Record<string, KeywordDefinition> = {
            signature: { type: 'boolean' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.signature).toBe(true);
    });

    it('should parse number type', () => {
        const doc = createMockDoc({ COUNT: '42' });
        const defs: Record<string, KeywordDefinition> = {
            count: { type: 'number' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.count).toBe(42);
    });

    it('should return 0 for invalid number', () => {
        const doc = createMockDoc({ COUNT: 'not-a-number' });
        const defs: Record<string, KeywordDefinition> = {
            count: { type: 'number' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.count).toBe(0);
    });

    it('should handle case-insensitive keyword lookup', () => {
        const doc = createMockDoc({ MYKEY: 'value' });
        const defs: Record<string, KeywordDefinition> = {
            mykey: { description: 'Test' },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.mykey).toBe('value');
    });

    it('should extract multiple keywords', () => {
        const doc = createMockDoc({
            TO: 'Recipient',
            FROM: 'Sender',
            SUBJECT: 'Test Subject',
        });
        const defs: Record<string, KeywordDefinition> = {
            to: { required: true },
            from: { required: true },
            subject: { required: true },
        };
        const result = extractCustomKeywords(doc, defs);
        expect(result.to).toBe('Recipient');
        expect(result.from).toBe('Sender');
        expect(result.subject).toBe('Test Subject');
    });
});

describe('getDefaultExporterPaths', () => {
    const originalHome = process.env.HOME;
    const originalUserProfile = process.env.USERPROFILE;
    const originalXdgConfig = process.env.XDG_CONFIG_HOME;

    afterEach(() => {
        process.env.HOME = originalHome;
        process.env.USERPROFILE = originalUserProfile;
        process.env.XDG_CONFIG_HOME = originalXdgConfig;
    });

    it('should include ~/.scimax/exporters when HOME is set', () => {
        process.env.HOME = '/home/testuser';
        delete process.env.USERPROFILE;
        delete process.env.XDG_CONFIG_HOME;

        const paths = getDefaultExporterPaths();
        // Use path.join for cross-platform compatibility
        const expectedPath = path.join('/home/testuser', '.scimax', 'exporters');
        expect(paths).toContain(expectedPath);
    });

    it('should include XDG config path when set', () => {
        process.env.HOME = '/home/testuser';
        process.env.XDG_CONFIG_HOME = '/home/testuser/.config';

        const paths = getDefaultExporterPaths();
        // Use path.join for cross-platform compatibility
        const expectedPath = path.join('/home/testuser/.config', 'scimax', 'exporters');
        expect(paths).toContain(expectedPath);
    });

    it('should use USERPROFILE on Windows', () => {
        delete process.env.HOME;
        process.env.USERPROFILE = 'C:\\Users\\testuser';
        delete process.env.XDG_CONFIG_HOME;

        const paths = getDefaultExporterPaths();
        expect(paths.some(p => p.includes('testuser'))).toBe(true);
    });
});

describe('Manifest parsing (issue #56)', () => {
    const VALID = {
        id: 'elsarticle',
        name: 'elsarticle export',
        parent: 'latex',
        outputFormat: 'pdf',
        template: 'template.tex',
    };

    it('parses strict JSON', () => {
        const { manifest, warning } = parseManifest(JSON.stringify(VALID), 'manifest.json');
        expect(manifest.id).toBe('elsarticle');
        expect(warning).toBeUndefined();
    });

    it('tolerates a trailing comma, with a warning', () => {
        const text = `{
  "id": "elsarticle",
  "name": "elsarticle export",
  "parent": "latex",
  "outputFormat": "pdf",
  "template": "template.tex",
  "latexOptions": {
    "documentClass": "elsarticle",
  }
}`;
        const { manifest, warning } = parseManifest(text, '/x/manifest.json');
        expect(manifest.id).toBe('elsarticle');
        expect(manifest.latexOptions?.documentClass).toBe('elsarticle');
        expect(warning).toContain('/x/manifest.json');
        expect(warning).toContain('not valid JSON');
    });

    it('tolerates comments', () => {
        const text = `{
  // the id used by scimax.export.customById
  "id": "x", /* inline */
  "name": "X",
  "parent": "latex",
  "outputFormat": "tex",
  "template": "t.tex"
}`;
        const { manifest, warning } = parseManifest(text, 'm.json');
        expect(manifest.id).toBe('x');
        expect(warning).toBeDefined();
    });

    it('never edits inside strings', () => {
        const text = '{"a": "http://x.com/y", "b": "trailing, ]", "c": "quote \\" and , }"}';
        expect(JSON.parse(stripJsonExtras(text))).toEqual({
            a: 'http://x.com/y',
            b: 'trailing, ]',
            c: 'quote " and , }',
        });
    });

    it('throws a message naming the file for JSON it cannot rescue', () => {
        expect(() => parseManifest('{ "id": }', '/x/manifest.json'))
            .toThrow(/\/x\/manifest\.json is not valid JSON/);
    });
});

describe('Org skeletons for custom exporters', () => {
    const exporter = {
        ...EXAMPLE_CMU_MEMO_MANIFEST,
        basePath: '/x/cmu-memo',
        compiledTemplate: (() => '') as never,
    };

    it('uses the exporter own org template when it ships one', () => {
        const withOrg = { ...exporter, orgTemplateContent: '#+TITLE: mine\n' };
        expect(buildExporterOrgTemplate(withOrg)).toBe('#+TITLE: mine\n');
    });

    it('generates a header from the manifest keywords', () => {
        const header = buildExporterOrgTemplate(exporter);

        // Defaults are filled in
        expect(header).toContain('#+DEPARTMENT: Department of Chemical Engineering');
        // Required keywords with no default are obvious placeholders
        expect(header).toContain('#+TO: <<<TO>>>');
        expect(header).toContain('#+FROM: <<<FROM>>>');
        expect(header).toContain('#+SUBJECT: <<<SUBJECT>>>');
        // Optional ones are listed so they are discoverable
        expect(header).toContain('#+CC:');
        // Standard org metadata, using the template system variables
        expect(header).toContain('#+AUTHOR: {{author}}');
        expect(header).toContain('#+DATE: {{date}}');
    });

    it('routes with #+EXPORTER, never #+LATEX_CLASS', () => {
        // #+LATEX_CLASS: cmu-memo would send the built-in LaTeX export looking
        // for a cmu-memo.cls that does not exist; #+EXPORTER routes to the
        // exporter, whose template supplies \documentclass.
        const header = buildExporterOrgTemplate(exporter);
        expect(header).toContain('#+EXPORTER: cmu-memo');
        expect(header).not.toContain('#+LATEX_CLASS');
        expect(EXAMPLE_CMU_MEMO_ORG_TEMPLATE).toContain('#+EXPORTER: cmu-memo');
        expect(EXAMPLE_CMU_MEMO_ORG_TEMPLATE).not.toContain('#+LATEX_CLASS: cmu-memo\n');
    });

    it('ships an org skeleton with the memo example', () => {
        expect(EXAMPLE_CMU_MEMO_ORG_TEMPLATE).toContain('#+TO: <<<TO>>>');
        expect(EXAMPLE_CMU_MEMO_MANIFEST.orgTemplate).toBe('template.org');
    });

    it('lists required keywords a document is missing', () => {
        const missing = findMissingRequiredKeywords(
            exporter,
            '#+TITLE: T\n#+TO: Committee\n\n* Body\n'
        );
        expect(missing).toEqual(['FROM', 'SUBJECT']);
    });

    it('reports nothing when every required keyword is set', () => {
        const missing = findMissingRequiredKeywords(
            exporter,
            '#+TO: A\n#+FROM: B\n#+SUBJECT: C\n\n* Body\n'
        );
        expect(missing).toEqual([]);
    });
});

describe('ExporterRegistry', () => {
    let tempDir: string;

    beforeEach(async () => {
        // Create a temporary directory for test exporters
        tempDir = path.join(os.tmpdir(), `scimax-test-${Date.now()}`);
        await fs.promises.mkdir(tempDir, { recursive: true });
    });

    afterEach(async () => {
        // Clean up temporary directory
        try {
            await fs.promises.rm(tempDir, { recursive: true, force: true });
        } catch {
            // Ignore cleanup errors
        }
        // Clear the singleton
        ExporterRegistry.getInstance().clear();
    });

    it('should be a singleton', () => {
        const registry1 = ExporterRegistry.getInstance();
        const registry2 = ExporterRegistry.getInstance();
        expect(registry1).toBe(registry2);
    });

    it('should load exporter from directory', async () => {
        // Create a test exporter
        const exporterDir = path.join(tempDir, 'test-exporter');
        await fs.promises.mkdir(exporterDir);

        const manifest: ExporterManifest = {
            id: 'test-exporter',
            name: 'Test Exporter',
            parent: 'latex',
            outputFormat: 'tex',
            template: 'template.tex',
        };

        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            JSON.stringify(manifest)
        );
        await fs.promises.writeFile(
            path.join(exporterDir, 'template.tex'),
            '\\documentclass{article}\n{{body}}'
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        expect(registry.has('test-exporter')).toBe(true);
        const exporter = registry.get('test-exporter');
        expect(exporter?.name).toBe('Test Exporter');
    });

    it('should handle missing directory gracefully', async () => {
        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory('/nonexistent/path');
        // Should not throw
        expect(registry.getAll()).toHaveLength(0);
    });

    it('should skip invalid exporters without crashing', async () => {
        // Create an invalid exporter (missing template)
        const exporterDir = path.join(tempDir, 'invalid-exporter');
        await fs.promises.mkdir(exporterDir);

        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            JSON.stringify({
                id: 'invalid',
                name: 'Invalid',
                parent: 'latex',
                outputFormat: 'tex',
                template: 'missing.tex',
            })
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        // Should not have loaded the invalid exporter
        expect(registry.has('invalid')).toBe(false);
    });

    it('reports why an exporter failed to load (issue #56)', async () => {
        const exporterDir = path.join(tempDir, 'elsarticle');
        await fs.promises.mkdir(exporterDir);
        // Invalid JSON that cannot be rescued
        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            '{ "id": "elsarticle", '
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        expect(registry.has('elsarticle')).toBe(false);
        const errors = registry.getLoadErrors();
        expect(errors).toHaveLength(1);
        expect(errors[0].path).toBe(exporterDir);
        expect(errors[0].message).toContain('not valid JSON');
    });

    it('reports a missing template file by name', async () => {
        const exporterDir = path.join(tempDir, 'no-template');
        await fs.promises.mkdir(exporterDir);
        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            JSON.stringify({
                id: 'no-template',
                name: 'No template',
                parent: 'latex',
                outputFormat: 'tex',
                template: 'missing.tex',
            })
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        expect(registry.getLoadErrors()[0].message).toContain('Template file not found');
    });

    it('warns (not errors) about a directory with no manifest, and skips dotdirs', async () => {
        await fs.promises.mkdir(path.join(tempDir, 'not-an-exporter'));
        await fs.promises.mkdir(path.join(tempDir, '.git'));

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        const issues = registry.getLoadIssues();
        expect(issues).toHaveLength(1);
        expect(issues[0].severity).toBe('warning');
        expect(issues[0].message).toContain('No manifest.json');
    });

    it('loads an exporter whose manifest has a trailing comma, and warns', async () => {
        const exporterDir = path.join(tempDir, 'lenient');
        await fs.promises.mkdir(exporterDir);
        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            '{\n "id": "lenient",\n "name": "Lenient",\n "parent": "latex",\n' +
            ' "outputFormat": "tex",\n "template": "template.tex",\n}'
        );
        await fs.promises.writeFile(
            path.join(exporterDir, 'template.tex'),
            '{{{body}}}'
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        expect(registry.has('lenient')).toBe(true);
        expect(registry.getLoadErrors()).toHaveLength(0);
        expect(registry.getLoadIssues()[0].severity).toBe('warning');
    });

    it('clears issues along with the exporters', async () => {
        const exporterDir = path.join(tempDir, 'broken');
        await fs.promises.mkdir(exporterDir);
        await fs.promises.writeFile(path.join(exporterDir, 'manifest.json'), 'nope');

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);
        expect(registry.getLoadIssues().length).toBeGreaterThan(0);

        registry.clear();
        expect(registry.getLoadIssues()).toHaveLength(0);
    });

    it('should clear all exporters', async () => {
        const exporterDir = path.join(tempDir, 'test-exporter');
        await fs.promises.mkdir(exporterDir);

        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            JSON.stringify({
                id: 'test',
                name: 'Test',
                parent: 'latex',
                outputFormat: 'tex',
                template: 'template.tex',
            })
        );
        await fs.promises.writeFile(
            path.join(exporterDir, 'template.tex'),
            '{{body}}'
        );

        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);
        expect(registry.getAll().length).toBeGreaterThan(0);

        registry.clear();
        expect(registry.getAll()).toHaveLength(0);
    });
});

describe('Example Templates', () => {
    it('should have valid CMU Memo manifest', () => {
        expect(EXAMPLE_CMU_MEMO_MANIFEST.id).toBe('cmu-memo');
        expect(EXAMPLE_CMU_MEMO_MANIFEST.parent).toBe('latex');
        expect(EXAMPLE_CMU_MEMO_MANIFEST.outputFormat).toBe('pdf');
        expect(EXAMPLE_CMU_MEMO_MANIFEST.keywords).toBeDefined();
        expect(EXAMPLE_CMU_MEMO_MANIFEST.keywords?.to?.required).toBe(true);
        expect(EXAMPLE_CMU_MEMO_MANIFEST.keywords?.from?.required).toBe(true);
        expect(EXAMPLE_CMU_MEMO_MANIFEST.keywords?.department?.default).toBeDefined();
    });

    it('should have valid CMU Memo template', () => {
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('\\documentclass');
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('{{department}}');
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('{{to}}');
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('{{from}}');
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('{{{body}}}');
        expect(EXAMPLE_CMU_MEMO_TEMPLATE).toContain('{{#if signatureLines}}');
    });

    it('should compile CMU Memo template without errors', () => {
        const template = compileTemplate(EXAMPLE_CMU_MEMO_TEMPLATE);
        expect(template).toBeDefined();

        // Render with minimal context
        const context: TemplateContext = {
            title: 'Test',
            author: 'Test Author',
            date: '2024-01-01',
            language: 'en',
            body: 'Test body content',
            department: 'Test Department',
            to: 'Recipient',
            from: 'Sender',
            subject: 'Test Subject',
            signatureLines: true,
        };

        const result = renderTemplate(template, context);
        expect(result).toContain('\\documentclass');
        expect(result).toContain('Test Department');
        expect(result).toContain('Recipient');
        expect(result).toContain('Sender');
        expect(result).toContain('Test body content');
        expect(result).toContain('\\signaturelines');
    });
});

describe('Integration: Full Export Flow', () => {
    let tempDir: string;

    beforeEach(async () => {
        tempDir = path.join(os.tmpdir(), `scimax-test-${Date.now()}`);
        await fs.promises.mkdir(tempDir, { recursive: true });
    });

    afterEach(async () => {
        try {
            await fs.promises.rm(tempDir, { recursive: true, force: true });
        } catch {
            // Ignore cleanup errors
        }
        ExporterRegistry.getInstance().clear();
    });

    it('should load and execute a custom exporter', async () => {
        // Create a simple test exporter
        const exporterDir = path.join(tempDir, 'simple-letter');
        await fs.promises.mkdir(exporterDir);

        const manifest: ExporterManifest = {
            id: 'simple-letter',
            name: 'Simple Letter',
            parent: 'latex',
            outputFormat: 'tex',
            template: 'template.tex',
            keywords: {
                recipient: { required: true },
                greeting: { default: 'Dear' },
            },
        };

        const templateContent = `\\documentclass{letter}
\\begin{document}
{{greeting}} {{recipient}},

{{{body}}}

Sincerely,
{{author}}
\\end{document}`;

        await fs.promises.writeFile(
            path.join(exporterDir, 'manifest.json'),
            JSON.stringify(manifest, null, 2)
        );
        await fs.promises.writeFile(
            path.join(exporterDir, 'template.tex'),
            templateContent
        );

        // Load the exporter
        const registry = ExporterRegistry.getInstance();
        await registry.loadFromDirectory(tempDir);

        // Verify it loaded
        expect(registry.has('simple-letter')).toBe(true);

        // Get the exporter and render
        const exporter = registry.get('simple-letter')!;
        const context: TemplateContext = {
            title: 'Letter',
            author: 'John Doe',
            date: '2024-01-01',
            language: 'en',
            body: 'This is the letter body.',
            recipient: 'Jane Smith',
            greeting: 'Hello',
        };

        const result = renderTemplate(exporter.compiledTemplate, context);

        expect(result).toContain('\\documentclass{letter}');
        expect(result).toContain('Hello Jane Smith');
        expect(result).toContain('This is the letter body.');
        expect(result).toContain('John Doe');
    });
});

describe('Exporter Routing (#+LATEX_CLASS -> custom exporter)', () => {
    const installed = (ids: string[]) => (id: string) => ids.includes(id);

    describe('resolveCustomExporterRoute', () => {
        it('routes a mapped LATEX_CLASS to its exporter', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo' },
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
            expect(route.reason).toBe('latex-class');
            expect(route.latexClass).toBe('cmu-memo');
        });

        it('routes EXPORT_BACKEND, which the CMU templates wrote', () => {
            const route = resolveCustomExporterRouteForContent(
                '#+TITLE: Memo\n#+EXPORT_BACKEND: cmu-memo\n\nBody\n', {}, installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
            expect(route.reason).toBe('keyword');
        });

        it('prefers EXPORTER over EXPORT_BACKEND', () => {
            const route = resolveCustomExporterRoute(
                { EXPORTER: 'none', EXPORT_BACKEND: 'cmu-memo' }, {}, installed(['cmu-memo'])
            );
            expect(route.reason).toBe('opt-out');
        });

        it('maps a class to a differently named exporter', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'letter' },
                { letter: 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
        });

        it('matches the class name case-insensitively', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'CMU-Memo' },
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
        });

        it('does not route an unmapped class', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'article' },
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBeUndefined();
            expect(route.reason).toBe('none');
        });

        it('routes an unmapped class that names a loaded exporter', () => {
            // Without this, "#+LATEX_CLASS: cmu-memo" reaches the built-in
            // LaTeX export and fails with "File `cmu-memo.cls' not found".
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo' },
                {},
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
            expect(route.reason).toBe('latex-class');
        });

        it('leaves an unmapped class alone when no exporter has that id', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'report' },
                {},
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBeUndefined();
            expect(route.reason).toBe('none');
        });

        it('honors an explicit opt-out for a class that names an exporter', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo' },
                { 'cmu-memo': 'none' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBeUndefined();
            expect(route.reason).toBe('opt-out');
        });

        it('reports a mapped exporter that is not installed', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo' },
                { 'cmu-memo': 'cmu-memo' },
                installed([])
            );
            expect(route.exporterId).toBeUndefined();
            expect(route.reason).toBe('unknown-exporter');
            expect(route.requested).toBe('cmu-memo');
        });

        it('lets #+EXPORTER override the class mapping', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo', EXPORTER: 'cmu-ms-report' },
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo', 'cmu-ms-report'])
            );
            expect(route.exporterId).toBe('cmu-ms-report');
            expect(route.reason).toBe('keyword');
        });

        it('treats #+EXPORTER: none as an opt-out', () => {
            const route = resolveCustomExporterRoute(
                { LATEX_CLASS: 'cmu-memo', EXPORTER: 'none' },
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBeUndefined();
            expect(route.reason).toBe('opt-out');
        });

        it('treats an empty or "none" mapping value as an opt-out', () => {
            expect(
                resolveCustomExporterRoute({ LATEX_CLASS: 'cmu-memo' }, { 'cmu-memo': '' }, installed(['cmu-memo'])).reason
            ).toBe('opt-out');
            expect(
                resolveCustomExporterRoute({ LATEX_CLASS: 'cmu-memo' }, { 'cmu-memo': 'none' }, installed(['cmu-memo'])).reason
            ).toBe('opt-out');
        });

        it('does not route documents without a LATEX_CLASS', () => {
            const route = resolveCustomExporterRoute({}, { 'cmu-memo': 'cmu-memo' }, installed(['cmu-memo']));
            expect(route.reason).toBe('none');
        });
    });

    describe('resolveCustomExporterRouteForContent', () => {
        it('reads the keywords out of org content', () => {
            const content = [
                '#+LATEX_CLASS: cmu-memo',
                '#+TO: Selection Committee',
                '',
                'Dear committee,',
            ].join('\n');

            const route = resolveCustomExporterRouteForContent(
                content,
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBe('cmu-memo');
            expect(route.reason).toBe('latex-class');
        });

        it('honors #+EXPORTER: none in content', () => {
            const content = '#+LATEX_CLASS: cmu-memo\n#+EXPORTER: none\n\nBody\n';
            const route = resolveCustomExporterRouteForContent(
                content,
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.exporterId).toBeUndefined();
        });

        it('returns no route for plain content', () => {
            const route = resolveCustomExporterRouteForContent(
                '* A heading\n\nSome text.\n',
                { 'cmu-memo': 'cmu-memo' },
                installed(['cmu-memo'])
            );
            expect(route.reason).toBe('none');
        });
    });
});


describe('LATEX_HEADER passthrough', () => {
    const TEMPLATE_WITHOUT_PLACEHOLDER = `\\documentclass{letter}
\\usepackage{cmumemo}

\\begin{document}
{{{body}}}
\\end{document}
`;

    const TEMPLATE_WITH_PLACEHOLDER = `\\documentclass{letter}
% headers here
{{{latexHeaders}}}
\\begin{document}
{{{body}}}
\\end{document}
`;

    function registerTemplate(id: string, templateSource: string): void {
        const exporter: CustomExporter = {
            id,
            name: id,
            parent: 'latex',
            outputFormat: 'tex',
            template: 'template.tex',
            basePath: '/nonexistent',
            compiledTemplate: compileTemplate(templateSource),
            templateSource,
        };
        ExporterRegistry.getInstance().register(exporter);
    }

    afterEach(() => {
        ExporterRegistry.getInstance().clear();
    });

    it('injects LATEX_HEADER lines before \\begin{document}', async () => {
        registerTemplate('no-placeholder', TEMPLATE_WITHOUT_PLACEHOLDER);
        const content = [
            '#+LATEX_HEADER: \\usepackage{setspace}',
            '#+LATEX_HEADER: \\onehalfspacing',
            '',
            'Hello.',
            ''
        ].join('\n');

        const result = await executeCustomExport('no-placeholder', content);

        expect(result).toContain('\\usepackage{setspace}');
        expect(result).toContain('\\onehalfspacing');
        expect(result.indexOf('\\onehalfspacing')).toBeLessThan(
            result.indexOf('\\begin{document}')
        );
    });

    it('includes LATEX_HEADER_EXTRA lines too', async () => {
        registerTemplate('no-placeholder', TEMPLATE_WITHOUT_PLACEHOLDER);
        const content = '#+LATEX_HEADER_EXTRA: \\usepackage{lineno}\n\nHello.\n';

        const result = await executeCustomExport('no-placeholder', content);

        expect(result).toContain('\\usepackage{lineno}');
    });

    it('lets a template place the headers itself without double-inserting', async () => {
        registerTemplate('with-placeholder', TEMPLATE_WITH_PLACEHOLDER);
        const content = '#+LATEX_HEADER: \\usepackage{setspace}\n\nHello.\n';

        const result = await executeCustomExport('with-placeholder', content);

        expect(result.split('\\usepackage{setspace}').length - 1).toBe(1);
        expect(result).toContain('% headers here\n\\usepackage{setspace}');
    });

    it('leaves the document untouched when there are no headers', async () => {
        registerTemplate('no-placeholder', TEMPLATE_WITHOUT_PLACEHOLDER);
        const content = 'Hello.\n';

        const result = await executeCustomExport('no-placeholder', content);

        expect(result).toBe(
            TEMPLATE_WITHOUT_PLACEHOLDER.replace('{{{body}}}', 'Hello.\n')
        );
    });

    describe('injectLatexHeaders', () => {
        it('returns the input unchanged with empty headers', () => {
            const doc = '\\documentclass{letter}\n\\begin{document}\nx\n\\end{document}\n';
            expect(injectLatexHeaders(doc, '')).toBe(doc);
        });

        it('returns the input unchanged when there is no \\begin{document}', () => {
            const body = 'Just a body, no document environment.\n';
            expect(injectLatexHeaders(body, '\\usepackage{setspace}')).toBe(body);
        });

        it('inserts at the first \\begin{document}', () => {
            const doc = '\\documentclass{letter}\n\\begin{document}\n\\end{document}\n';
            const out = injectLatexHeaders(doc, '\\usepackage{setspace}');
            expect(out).toBe(
                '\\documentclass{letter}\n\\usepackage{setspace}\n\n\\begin{document}\n\\end{document}\n'
            );
        });
    });
});
