import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planFromWorkflow } from '../src/commands/verify/ci-steps.ts';
import { dependencyGaps, jobsFor } from '../src/commands/verify/verify.ts';

describe('verify and the two parallel Guards jobs (HOS-2802)', () => {
    const ci = readFileSync(join(import.meta.dir, '../../../.github/workflows/ci.yml'), 'utf8');

    it('plans the steps of both Guards jobs from the real workflow', () => {
        const plan = planFromWorkflow({ yaml: ci, jobs: [...jobsFor({ only: undefined })] });
        const perJob = (job: string) => plan.steps.filter((step) => step.job === job).length;

        expect(perJob('guards-1')).toBeGreaterThan(20);
        expect(perJob('guards-2')).toBeGreaterThan(20);
        expect(perJob('guards')).toBe(0);
    });

    it('keeps `--only guards` meaning every guard', () => {
        expect(jobsFor({ only: 'guards' })).toEqual(['guards-1', 'guards-2']);
        expect(jobsFor({ only: 'guards-2' })).toEqual(['guards-2']);
        expect(jobsFor({ only: 'lint' })).toEqual(['lint']);
        expect(jobsFor({ only: 'nope' })).toEqual([]);
    });
});

describe('verify workflow planning', () => {
    it('preserves a step working-directory from GitHub Actions', () => {
        const plan = planFromWorkflow({
            yaml: `
jobs:
  guards:
    steps:
      - name: Test server tools
        working-directory: scripts/server-tools
        run: bun test
`,
            jobs: ['guards']
        });

        expect(plan.steps).toEqual([
            {
                job: 'guards',
                name: 'Test server tools',
                run: 'bun test',
                workingDirectory: 'scripts/server-tools'
            }
        ]);
    });

    it('reports missing tool dependencies without installing them', async () => {
        const root = await mkdtemp(join('/tmp', 'qz-verify-test-'));
        try {
            const tools = join(root, 'scripts', 'server-tools');
            await mkdir(tools, { recursive: true });
            await writeFile(join(tools, 'package.json'), '{}');
            await writeFile(join(tools, 'bun.lock'), '');
            expect(
                dependencyGaps({
                    repoRoot: root,
                    steps: [{ workingDirectory: 'scripts/server-tools' }]
                })
            ).toEqual([
                { directory: 'scripts/server-tools', install: 'bun install --frozen-lockfile' }
            ]);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it('does not report a package whose node_modules already exists', async () => {
        const root = await mkdtemp(join('/tmp', 'qz-verify-test-'));
        try {
            const tools = join(root, 'scripts', 'client-tools');
            await mkdir(join(tools, 'node_modules'), { recursive: true });
            await writeFile(join(tools, 'package.json'), '{}');
            expect(
                dependencyGaps({
                    repoRoot: root,
                    steps: [{ workingDirectory: 'scripts/client-tools' }]
                })
            ).toEqual([]);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});
