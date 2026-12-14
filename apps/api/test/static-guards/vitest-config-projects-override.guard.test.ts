/**
 * @file vitest-config-projects-override.guard.test.ts
 * @description A `vitest.config.*.ts` that builds on a sibling config declaring
 * `test.projects` must override `projects` itself.
 *
 * Vitest collects the projects and ignores the root `include`, so a derived config that
 * only replaces `include` silently collects every project. That is how the QR sweep job
 * ran the whole api suite (1332 files) after HOS-2808 T-7.6 moved `include` into projects.
 *
 * Scoped to this app's configs on purpose: reading other packages would need turbo test
 * inputs (`scripts/guards/turbo-test-inputs.json`), and no other config derives from one.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_ROOT = resolve(import.meta.dirname, '../..');

const configFilesIn = (dir: string): readonly string[] =>
    readdirSync(dir).filter((name) => /^vitest\.config(\..+)?\.ts$/.test(name));

const declaresProjects = (source: string): boolean => /^\s*projects\s*:/m.test(source);

describe('vitest configs derived from a config with test.projects', () => {
    const derived = [APP_ROOT].flatMap((dir) =>
        configFilesIn(dir).flatMap((name) => {
            const source = readFileSync(resolve(dir, name), 'utf8');
            const importsSibling = [...source.matchAll(/from\s+'\.\/(vitest\.config[^']*)'/g)].map(
                (match) => match[1] as string
            );
            const siblingWithProjects = importsSibling.some((sibling) => {
                const file = resolve(dir, `${sibling}.ts`);
                return existsSync(file) && declaresProjects(readFileSync(file, 'utf8'));
            });
            return siblingWithProjects ? [{ file: resolve(dir, name), source }] : [];
        })
    );

    it('finds the api QR sweep config (the guard is armed)', () => {
        expect(derived.map((d) => d.file.split('/').pop())).toContain('vitest.config.qr-sweep.ts');
    });

    it.each(
        derived.map((d) => [d.file.split('/').slice(-3).join('/'), d.source] as const)
    )('%s overrides projects', (_name, source) => {
        expect(declaresProjects(source)).toBe(true);
    });
});
