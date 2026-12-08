/**
 * Tests for scripts/check-bare-cloudinary-img.sh.
 *
 * The GitHub runners have no ripgrep, so CI runs the script's fallback path.
 * HOS-2802 rewrote that fallback from a per-file `tr | grep -E` loop into one
 * perl pass. These tests run the script against fixture trees on BOTH paths and
 * pin the same verdicts: a multi-line bare <img> with a Cloudinary URL fails,
 * excluded paths and getMediaUrl() pass.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(__dirname, '..', 'check-bare-cloudinary-img.sh');
const BARE = '<img\n  alt="x"\n  src="https://res.cloudinary.com/demo/a.jpg"\n/>\n';
const WRAPPED = '<img src={getMediaUrl(url, { preset: "card" })} />\n';

const dirs: string[] = [];
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(join(tmpdir(), 'bare-img-'));
    dirs.push(root);
    mkdirSync(join(root, 'apps/admin/src'), { recursive: true });
    mkdirSync(join(root, 'apps/web/src'), { recursive: true });
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
    }
    return root;
}

/** A PATH holding only the tools the fallback needs, so `command -v rg` fails. */
function pathWithoutRipgrep(): string {
    const bin = mkdtempSync(join(tmpdir(), 'bare-img-bin-'));
    dirs.push(bin);
    for (const tool of ['find', 'xargs', 'perl']) {
        const which = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' });
        symlinkSync(which.stdout.trim(), join(bin, tool));
    }
    return bin;
}

function run({ cwd, fallback }: { readonly cwd: string; readonly fallback: boolean }) {
    const env = fallback ? { PATH: pathWithoutRipgrep() } : process.env;
    const result = spawnSync('/bin/bash', [SCRIPT], { cwd, env, encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const hasRipgrep = spawnSync('bash', ['-c', 'command -v rg']).status === 0;

describe.each([
    { label: 'fallback without ripgrep (the CI path)', fallback: true },
    { label: 'ripgrep path', fallback: false }
])('check-bare-cloudinary-img.sh: $label', ({ fallback }) => {
    const skip = !fallback && !hasRipgrep;

    it.skipIf(skip)('fails on a multi-line bare <img> with a Cloudinary URL', () => {
        // Arrange
        const cwd = tree({ files: { 'apps/web/src/components/Card.astro': BARE } });
        // Act
        const { status, output } = run({ cwd, fallback });
        // Assert
        expect(status).toBe(1);
        expect(output).toContain('apps/web/src/components/Card.astro');
    });

    it.skipIf(skip)('passes when the URL goes through getMediaUrl()', () => {
        const cwd = tree({ files: { 'apps/admin/src/routes/x.tsx': WRAPPED } });
        const { status, output } = run({ cwd, fallback });
        expect(status).toBe(0);
        expect(output).toContain('All checks passed.');
    });

    it.skipIf(skip)('ignores test files, test dirs and other extensions', () => {
        const cwd = tree({
            files: {
                'apps/web/src/a.test.tsx': BARE,
                'apps/web/src/test/b.tsx': BARE,
                'apps/admin/src/c.md': BARE
            }
        });
        const { status } = run({ cwd, fallback });
        expect(status).toBe(0);
    });

    it.skipIf(skip)('does not match an <img> closed before the Cloudinary URL', () => {
        const cwd = tree({
            files: {
                'apps/web/src/d.tsx': '<img src={x} />\nconst u = "https://res.cloudinary.com/a";\n'
            }
        });
        const { status } = run({ cwd, fallback });
        expect(status).toBe(0);
    });
});

describe('check-bare-cloudinary-img.sh fallback scope', () => {
    it('skips dist, .turbo, dependency dirs and spec files', () => {
        const cwd = tree({
            files: {
                'apps/web/src/dist/a.tsx': BARE,
                'apps/web/src/.turbo/b.tsx': BARE,
                'apps/web/src/node_modules/c.tsx': BARE,
                'apps/admin/src/d.spec.ts': BARE
            }
        });
        expect(run({ cwd, fallback: true }).status).toBe(0);
    });

    it.each(['ts', 'tsx', 'astro', 'jsx', 'mjs', 'cjs'])('scans .%s files', (ext) => {
        const cwd = tree({ files: { [`apps/web/src/x.${ext}`]: BARE } });
        expect(run({ cwd, fallback: true }).status).toBe(1);
    });

    it.skipIf(process.getuid?.() === 0)('fails when a file cannot be read', () => {
        const cwd = tree({ files: { 'apps/web/src/locked.tsx': BARE } });
        chmodSync(join(cwd, 'apps/web/src/locked.tsx'), 0o000);
        const { status } = run({ cwd, fallback: true });
        chmodSync(join(cwd, 'apps/web/src/locked.tsx'), 0o644);
        expect(status).not.toBe(0);
    });
});

describe('check-bare-cloudinary-img.sh fallback reporting', () => {
    it('names every offending file, one per line', () => {
        const cwd = tree({
            files: { 'apps/web/src/one.tsx': BARE, 'apps/admin/src/two.astro': BARE }
        });
        const { status, output } = run({ cwd, fallback: true });
        expect(status).toBe(1);
        expect(output).toContain('apps/web/src/one.tsx: bare <img> with Cloudinary URL detected');
        expect(output).toContain(
            'apps/admin/src/two.astro: bare <img> with Cloudinary URL detected'
        );
    });
});
