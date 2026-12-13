/**
 * HOS-2780 AC-11b tripwire (D-4): `payment.credited` is translated from
 * `covered_period` INSERTs, and its `sequence` (spec 7.5) assumes that a covered
 * period is born only where real money was credited. Spec 7.5 lists the four sites
 * that write one. A fifth writer (a courtesy, a grant, a backfill...) would make the
 * integration emit `payment.credited` for something nobody paid, so this test fails
 * the moment one appears, anywhere in production source.
 *
 * It looks for every syntax the repo could use: a Drizzle `insert(coveredPeriods`
 * (any spacing, newlines, a `schema.` prefix, or an alias of the import), raw SQL
 * `INSERT INTO covered_period` / `COPY covered_period` (any case, optional schema
 * and quotes), and a model `create` / `insert` / `createMany`. Tests and migrations
 * are out of scope: neither runs in production.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../../../../..');

/** The four insert sites of spec 7.5, one each. */
const ALLOWED_SITES: Readonly<Record<string, number>> = {
    'packages/service-core/src/services/billing/payment/credit-payment.service.ts': 1,
    'packages/service-core/src/services/billing/subscription/register-manual-payment.service.ts': 1,
    'packages/service-core/src/services/billing/subscription/manual-payment-reimputation.ts': 1,
    'packages/service-core/src/services/billing/subscription/register-unallocated-manual-payment.service.ts': 1
};

const SKIPPED_DIRS = new Set([
    'node_modules',
    'dist',
    'build',
    '.turbo',
    'test',
    'migrations',
    'coverage'
]);
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|mjs|sql)$/;

/** Every production source file under the scanned roots. */
function sourceFiles(dir: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir)) {
        if (SKIPPED_DIRS.has(entry) || entry.startsWith('.')) continue;
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
        else if (SOURCE_FILE.test(entry) && !/\.(test|spec)\.\w+$/.test(entry)) files.push(path);
    }
    return files;
}

function scannedRoots(): string[] {
    const roots: string[] = [join(REPO_ROOT, 'scripts')];
    for (const group of ['packages', 'apps']) {
        for (const name of readdirSync(join(REPO_ROOT, group))) {
            const src = join(REPO_ROOT, group, name, 'src');
            try {
                if (statSync(src).isDirectory()) roots.push(src);
            } catch {
                // a workspace without src
            }
        }
    }
    return roots;
}

/** The identifiers a file binds to the `coveredPeriods` table (the name plus any alias). */
function tableIdentifiers(source: string): string[] {
    const aliases = [...source.matchAll(/\bcoveredPeriods\s+as\s+(\w+)/g)].map(
        (match) => match[1] ?? ''
    );
    return ['coveredPeriods', ...aliases.filter(Boolean)];
}

/** Counts the covered_period insert sites in one file's source. */
function countInsertSites(source: string): number {
    let count = 0;
    for (const identifier of tableIdentifiers(source)) {
        const drizzle = new RegExp(`\\.insert\\(\\s*(?:\\w+\\.)?${identifier}\\b`, 'g');
        count += [...source.matchAll(drizzle)].length;
    }
    count += [
        ...source.matchAll(
            /\b(?:INSERT\s+INTO|COPY)\s+(?:"?public"?\.)?"?covered_period"?(?![\w])/gi
        )
    ].length;
    count += [...source.matchAll(/\bcoveredPeriodModel\s*\.\s*(?:create|createMany|insert)\b/g)]
        .length;
    return count;
}

describe('AC-11b: covered_period is inserted only at the four spec 7.5 sites (D-4)', () => {
    it('recognises every syntax it claims to (self-check)', () => {
        expect(countInsertSites('await tx.insert(coveredPeriods).values({})')).toBe(1);
        expect(countInsertSites('await tx\n  .insert(\n    coveredPeriods\n  )')).toBe(1);
        expect(countInsertSites('db.insert(schema.coveredPeriods)')).toBe(1);
        expect(
            countInsertSites("import { coveredPeriods as cp } from '@repo/db'; tx.insert(cp)")
        ).toBe(1);
        expect(countInsertSites('sql`insert into public.covered_period (id) values (1)`')).toBe(1);
        expect(countInsertSites('INSERT INTO "covered_period" (id)')).toBe(1);
        expect(countInsertSites('COPY covered_period FROM STDIN')).toBe(1);
        expect(countInsertSites('coveredPeriodModel.create({})')).toBe(1);
        expect(countInsertSites('tx.update(coveredPeriods).set({})')).toBe(0);
        expect(countInsertSites('INSERT INTO covered_period_note (id)')).toBe(0);
    });

    it('finds exactly the four sites and no other writer in production source', () => {
        // Arrange
        const found: Record<string, number> = {};
        for (const root of scannedRoots()) {
            for (const file of sourceFiles(root)) {
                const sites = countInsertSites(readFileSync(file, 'utf8'));
                if (sites > 0) found[relative(REPO_ROOT, file)] = sites;
            }
        }

        // Assert
        expect(
            found,
            'A new covered_period insert site appeared. HOS-2780 D-4: every covered_period ' +
                'INSERT becomes payment.credited and advances the credit sequence, so only real ' +
                'money may create one (spec 7.5 lists the four sites). If this site is real money, ' +
                'add it to spec 7.5 and to ALLOWED_SITES; if it is not (courtesy, grant, promo, ' +
                'backfill), it must not write covered_period.'
        ).toEqual(ALLOWED_SITES);
    });
});
