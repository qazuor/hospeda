import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanBusinessLineDecisionsInParallel } from '../business-line-decisions-parallel';
import { assignScanOwnership, scanBusinessLineDecisions } from '../business-line-decisions-scan';
import { run, runInParallel } from '../check-business-line-decisions';

const roots: string[] = [];
afterEach(() => {
    roots.splice(0).forEach((root) => {
        rmSync(root, { recursive: true, force: true });
    });
});
function fixture(source: string): string {
    const root = mkdtempSync(path.join(tmpdir(), 'g-fac-03-'));
    roots.push(root);
    mkdirSync(path.join(root, 'apps/web/src'), { recursive: true });
    writeFileSync(
        path.join(root, 'apps/web/tsconfig.json'),
        JSON.stringify({
            compilerOptions: {
                strict: true,
                target: 'ES2022',
                baseUrl: '.',
                paths: { '@repo/schemas': ['src/business-line.ts'] }
            },
            include: ['src/**/*.ts', 'src/**/*.tsx']
        })
    );
    writeFileSync(
        path.join(root, 'apps/web/src/business-line.ts'),
        "export type BusinessLineValue = 'food' | 'nightlife'; export type BusinessLine = BusinessLineValue;\n"
    );
    writeFileSync(path.join(root, 'apps/web/src/example.tsx'), source);
    return root;
}

describe('TEST:3.12:5 GUARD:G-FAC-03', () => {
    it('rejects a literal comparison through a BusinessLine[] receiver', () => {
        const root = fixture(
            "import type { BusinessLine } from '@repo/schemas'; const listing: { businessLines: BusinessLine[] } = { businessLines: ['food'] }; listing.businessLines.includes('nightlife');"
        );
        const result = scanBusinessLineDecisions(root);
        expect(result.decisions).toHaveLength(1);
        expect(result.decisions[0]?.reason).toContain('includes');
    });

    it('rejects callback comparisons where the callback parameter is BusinessLine', () => {
        const root = fixture(
            "import type { BusinessLine } from '@repo/schemas'; declare const nightlifeValue: BusinessLine; declare const lines: BusinessLine[]; lines.some((l) => l === nightlifeValue);"
        );
        expect(scanBusinessLineDecisions(root).decisions).toHaveLength(2);
    });

    it('inventories and rejects snake_case business_lines reads outside the inventory', () => {
        const root = fixture(
            "import type { BusinessLine } from '@repo/schemas'; declare const sql: { (parts: TemplateStringsArray): unknown }; const query = sql`select business_lines from venues`; const column = 'business_lines'; declare const lines: BusinessLine[]; void lines;"
        );
        const scan = scanBusinessLineDecisions(root);
        expect(scan.readers).toHaveLength(2);
        expect(scan.readers.every((hit) => hit.file === 'apps/web/src/example.tsx')).toBe(true);

        const inventoryPath = path.join(root, 'inventory.json');
        writeFileSync(inventoryPath, JSON.stringify({ readers: [], imports: [] }));
        const guard = run({ root, inventoryPath, minScannedFiles: 0 });
        expect(guard.exitCode).toBe(1);
        expect(guard.output).toContain('reader outside inventory');
    });

    it('terminates on a recursive array type alias and still flags a BusinessLine comparison beside it', () => {
        const root = fixture(
            "import type { BusinessLine } from '@repo/schemas'; type Json = string | number | null | Json[] | { [k: string]: Json }; declare const a: Json; declare const b: Json; a === b; declare const line: BusinessLine; line === 'food';"
        );
        const result = scanBusinessLineDecisions(root);
        expect(result.decisions).toHaveLength(1);
    });

    it('keeps string style comparisons and rating object keys green', () => {
        const root = fixture(
            "const style = 'standard'; style === 'standard'; const rating = { food: { average: 5 } };"
        );
        expect(scanBusinessLineDecisions(root).decisions).toHaveLength(0);
    });

    it('fails closed when the inventory row count is stale and when the scan floor is missed', () => {
        const root = fixture(
            "import type { BusinessLine } from '@repo/schemas'; const listing: { businessLines: BusinessLine[] } = { businessLines: ['food'] }; listing.businessLines.includes('nightlife');"
        );
        const inventoryPath = path.join(root, 'inventory.json');
        const hit = scanBusinessLineDecisions(root).readers[0]!;
        writeFileSync(
            inventoryPath,
            JSON.stringify({
                readers: [{ ...hit, count: 2, category: 'facts', spec: 'docs/06-guards.md:176' }],
                imports: []
            })
        );
        const extra = run({ root, inventoryPath, minScannedFiles: 0 });
        expect(extra.exitCode).toBe(1);
        expect(extra.output).toContain('count mismatch');
        writeFileSync(
            inventoryPath,
            JSON.stringify({
                readers: [{ ...hit, count: 0, category: 'facts', spec: 'docs/06-guards.md:176' }],
                imports: []
            })
        );
        const missing = run({ root, inventoryPath, minScannedFiles: 0 });
        expect(missing.output).toContain('count mismatch');
        const floor = run({ root, inventoryPath, minScannedFiles: 100 });
        expect(floor.output).toContain('expected at least 100');
    });
});

/**
 * Two schema-importing projects that share files: `apps/admin` reaches
 * `apps/web/src` through `paths`, so the shared files sit in both programs and
 * only the first one in config order (admin) may scan them.
 */
function overlappingFixture(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'g-fac-03-par-'));
    roots.push(root);
    const project = (name: string, paths: Record<string, string[]>) => {
        mkdirSync(path.join(root, `apps/${name}/src`), { recursive: true });
        writeFileSync(
            path.join(root, `apps/${name}/tsconfig.json`),
            JSON.stringify({
                compilerOptions: { strict: true, target: 'ES2022', baseUrl: '.', paths },
                include: ['src/**/*.ts']
            })
        );
    };
    project('web', { '@repo/schemas': ['src/business-line.ts'] });
    project('admin', {
        '@repo/schemas': ['../web/src/business-line.ts'],
        '@web/*': ['../web/src/*']
    });
    writeFileSync(
        path.join(root, 'apps/web/src/business-line.ts'),
        "export type BusinessLineValue = 'food' | 'nightlife'; export type BusinessLine = BusinessLineValue;\n"
    );
    writeFileSync(
        path.join(root, 'apps/web/src/shared.ts'),
        "import type { BusinessLine } from '@repo/schemas'; export declare const line: BusinessLine; export const isFood = line === 'food'; export const read = (r: { businessLines: BusinessLine[] }) => r.businessLines;\n"
    );
    writeFileSync(
        path.join(root, 'apps/web/src/own.ts'),
        "import type { BusinessLine } from '@repo/schemas'; declare const lines: BusinessLine[]; export const n = lines.includes('food');\n"
    );
    writeFileSync(
        path.join(root, 'apps/admin/src/admin.ts'),
        "import type { BusinessLine } from '@repo/schemas'; import { line } from '@web/shared'; export const s = (l: BusinessLine) => { switch (l) { default: return line; } };\n"
    );
    return root;
}

describe('parallel G-FAC-03 scan (HOS-2808)', () => {
    it('assigns a file shared by several programs to the first one only', () => {
        // Arrange
        const candidates = [
            ['a.ts', 'shared.ts'],
            ['shared.ts', 'b.ts'],
            ['a.ts', 'c.ts']
        ];

        // Act
        const { owned } = assignScanOwnership({ candidates });

        // Assert
        expect(owned).toEqual([['a.ts', 'shared.ts'], ['b.ts'], ['c.ts']]);
    });

    it.each([1, 2])('returns exactly the sequential result with %i worker(s)', async (workers) => {
        // Arrange
        const root = overlappingFixture();
        const sequential = scanBusinessLineDecisions(root);

        // Act
        const parallel = await scanBusinessLineDecisionsInParallel({ root, workers });

        // Assert
        expect(parallel).toEqual(sequential);
        expect(sequential.decisions.map((hit) => hit.file)).toEqual(
            expect.arrayContaining([
                'apps/admin/src/admin.ts',
                'apps/web/src/shared.ts',
                'apps/web/src/own.ts'
            ])
        );
        expect(sequential.readers).toHaveLength(1);
        expect(sequential.scannedFiles).toBe(4);
    });

    it('gives the guard the same verdict and output as the sequential run', async () => {
        const root = overlappingFixture();
        const inventoryPath = path.join(root, 'inventory.json');
        writeFileSync(inventoryPath, JSON.stringify({ readers: [], imports: [] }));

        const sequential = run({ root, inventoryPath, minScannedFiles: 0 });
        const parallel = await runInParallel({
            root,
            inventoryPath,
            minScannedFiles: 0,
            workers: 2
        });

        expect(parallel).toEqual(sequential);
        expect(parallel.exitCode).toBe(1);
    });
});
