import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseValues, run } from '../check-catalog-sql.js';
import { projectCatalogAsOf0144 } from '../production-catalog/as-of-0144.js';
import {
    catalogId,
    PLACEHOLDER_CATALOG,
    PRODUCTION_PLAN_CATALOG
} from '../production-catalog/catalog.js';
import { buildPlanCatalogLoads, generatePlanCatalogSql } from '../production-catalog/loads.js';

const directories: string[] = [];
afterEach(() => {
    for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function migrationsDir(sql: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'g18-plan-'));
    directories.push(dir);
    writeFileSync(join(dir, '0141_catalog.sql'), sql);
    return dir;
}

/** The migration that adds `plan.family` and backfills it (HOS-4006). */
function familyBackfill(): string {
    return readFileSync(resolve('packages/db/src/migrations/0341_hos55_plan_family.sql'), 'utf8');
}

describe('GUARD:G18 — production catalog load', () => {
    it('parses integer and boolean literals and rejects unsupported expressions', () => {
        expect(parseValues({ text: "('id', 900000, TRUE, FALSE, NULL)" }).tuples).toEqual([
            ['id', 900000, true, false, null]
        ]);
        expect(parseValues({ text: "('id', now())" }).error).toContain('unsupported value');
    });

    it('regenerates and compares all four plan tables in a temporary migration', () => {
        const result = run({
            migrationsDir: migrationsDir(generatePlanCatalogSql(PLACEHOLDER_CATALOG)),
            loads: buildPlanCatalogLoads(PLACEHOLDER_CATALOG)
        });
        expect(result.exitCode).toBe(0);
        expect(result.output).toContain('plan_version_limit 1 row(s)');
    });

    it('mutation: a changed boolean and integer name their load and row key', () => {
        const sql = generatePlanCatalogSql(PLACEHOLDER_CATALOG).replace(
            '900000, TRUE, TRUE',
            '900001, FALSE, TRUE'
        );
        const result = run({
            migrationsDir: migrationsDir(sql),
            loads: buildPlanCatalogLoads(PLACEHOLDER_CATALOG)
        });
        const version = buildPlanCatalogLoads(PLACEHOLDER_CATALOG)[1]?.rows[3]?.[0];
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load production catalog plan_version');
        expect(result.output).toContain(`key '${version}'`);
        expect(result.output).toContain('rank is 900000 in code, 900001 in SQL');
        expect(result.output).toContain('sellable is true in code, false in SQL');
    });

    it('the real 0144 SQL is byte-identical to the generator after its header', () => {
        const sql = readFileSync(
            resolve('packages/db/src/migrations/0144_production_plan_catalog.sql'),
            'utf8'
        );
        // FAQ grants are additive in 0202; 0144 remains an immutable baseline.
        const originalCatalog = projectCatalogAsOf0144(PRODUCTION_PLAN_CATALOG);
        expect(sql.slice(sql.indexOf('\n') + 1)).toBe(generatePlanCatalogSql(originalCatalog));
        expect(PRODUCTION_PLAN_CATALOG).toHaveLength(27);
    });

    it('mutation: a row changed in a copied real migration names its load and key', () => {
        const sql = readFileSync(
            resolve('packages/db/src/migrations/0144_production_plan_catalog.sql'),
            'utf8'
        );
        const load = buildPlanCatalogLoads()[0]!;
        const id = load.rows[0]![0] as string;
        const changed = sql.replace("'owner-basico', 'Basic', 1", "'owner-basico', 'Basic', 7");
        expect(changed).not.toBe(sql);
        const result = run({
            migrationsDir: migrationsDir(changed),
            loads: buildPlanCatalogLoads()
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL load production catalog plan');
        expect(result.output).toContain(`key '${id}'`);
        expect(result.output).toContain('pricing_order is 1 in code, 7 in SQL');
    });

    it('HOS-2614: the plan name is cosmetic, so renamed code names do not turn G18 red', () => {
        const sql = readFileSync(
            resolve('packages/db/src/migrations/0144_production_plan_catalog.sql'),
            'utf8'
        );
        const result = run({
            migrationsDir: migrationsDir(`${sql}\n--> statement-breakpoint\n${familyBackfill()}`),
            loads: [buildPlanCatalogLoads()[0]!]
        });
        expect(result.output).toContain('OK');
        expect(result.exitCode).toBe(0);
        expect(buildPlanCatalogLoads()[0]!.rows[0]![3]).toBe('Alojamiento Básico');
    });

    it('HOS-4006: G18 compares plan.family and goes red when a backfill UPDATE is missing', () => {
        const sql = readFileSync(
            resolve('packages/db/src/migrations/0144_production_plan_catalog.sql'),
            'utf8'
        );
        const incomplete = familyBackfill().replace("'owner-pro'", "'owner-typo'");
        expect(incomplete).not.toBe(familyBackfill());
        const result = run({
            migrationsDir: migrationsDir(`${sql}\n--> statement-breakpoint\n${incomplete}`),
            loads: [buildPlanCatalogLoads()[0]!]
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('family is "SINGLE" in code, null in SQL');
        expect(result.output).toContain(`key '${catalogId('plan:accommodation:owner-pro')}'`);
        expect(result.output).not.toContain(
            `key '${catalogId('plan:accommodation:owner-basico')}'`
        );
    });

    it('HOS-4006: only the ordinary accommodation plans declare a family', () => {
        const declared = PRODUCTION_PLAN_CATALOG.filter((plan) => plan.family !== null);
        expect(declared.map((plan) => [plan.slug, plan.family])).toEqual([
            ['owner-basico', 'SINGLE'],
            ['owner-pro', 'SINGLE'],
            ['owner-premium', 'SINGLE']
        ]);
    });

    it('the definition accepts a declared trial limit without treating absence as an invariant', () => {
        const changed = PLACEHOLDER_CATALOG.map((plan) =>
            plan.role === 'trial'
                ? {
                      ...plan,
                      version: {
                          ...plan.version,
                          limits: [{ key: 'max_experiences' as const, value: 2 }]
                      }
                  }
                : plan
        );
        const loads = buildPlanCatalogLoads(changed);
        expect(loads[3]?.rows).toHaveLength(2);
        expect(
            run({ migrationsDir: migrationsDir(generatePlanCatalogSql(changed)), loads }).exitCode
        ).toBe(0);
    });
});
