import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { removeBuildArtifacts } from '../buildArtifacts';

describe('removeBuildArtifacts', () => {
    let dir: string;

    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scimax-artifacts-'));
    });

    afterEach(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const touch = (...names: string[]) => names.forEach(n => fs.writeFileSync(path.join(dir, n), ''));

    it('removes the .tex, SyncTeX and auxiliary files but keeps the source and PDF', async () => {
        touch('report.org', 'report.tex', 'report.pdf', 'report.synctex.gz',
            'report.aux', 'report.log', 'report.bbl', 'report.run.xml', 'report.3.vrb');

        await removeBuildArtifacts(dir, 'report');

        expect(fs.readdirSync(dir).sort()).toEqual(['report.org', 'report.pdf']);
    });

    it('leaves files belonging to other documents alone', async () => {
        const others = ['refs.bib', 'report-2.synctex.gz', 'report-2.tex', 'report.v2.tex', 'reportx.1.vrb'];
        touch(...others, 'report.tex', 'report.pdf');

        await removeBuildArtifacts(dir, 'report');

        expect(fs.readdirSync(dir).sort()).toEqual([...others, 'report.pdf'].sort());
    });

    it('keeps everything when the build produced no PDF', async () => {
        touch('report.tex', 'report.log');
        await removeBuildArtifacts(dir, 'report');
        expect(fs.readdirSync(dir).sort()).toEqual(['report.log', 'report.tex']);
    });

    it('keeps everything when the PDF is left over from an earlier export', async () => {
        touch('report.tex', 'report.log', 'report.pdf');
        const old = new Date(Date.now() - 60000);
        fs.utimesSync(path.join(dir, 'report.pdf'), old, old);
        await removeBuildArtifacts(dir, 'report');
        expect(fs.readdirSync(dir).sort()).toEqual(['report.log', 'report.pdf', 'report.tex']);
    });

    it('does not throw when there is nothing to remove', async () => {
        await expect(removeBuildArtifacts(path.join(dir, 'missing'), 'report')).resolves.toBeUndefined();
    });
});
