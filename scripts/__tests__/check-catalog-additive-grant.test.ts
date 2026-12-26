/** TEST:catalog-additive-grant — guard scope, signal lifetime, and SQL syntax. */
import { describe, expect, it } from 'vitest';
import { inspectCatalogAdditiveGrant } from '../check-catalog-additive-grant';

const canonical = `CREATE OR REPLACE FUNCTION reject_catalog_child_insert_into_published_version()
RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;`;
const inspect = (files: Readonly<Record<string, string>>) =>
    inspectCatalogAdditiveGrant({ files, canonicalFunction: canonical });
const sqlFile = 'packages/db/src/migrations/0203_fixture.sql';
const tsFile = 'packages/seed/src/data-migrations/0203-fixture.ts';
const child = "INSERT INTO plan_version_limit (plan_version_id, key, value) VALUES ('id', 'k', 2);";
const grant = "SELECT set_config('hospeda.catalog_additive_grant', 'HOS-2105', true);";
const reset = "SELECT set_config('hospeda.catalog_additive_grant', '', true);";

describe('GUARD:catalog-additive-grant', () => {
    it('rejects writing the created-version setting in SQL and seed TypeScript', () => {
        for (const file of [sqlFile, tsFile]) {
            expect(
                inspect({
                    [file]: "SELECT set_config('hospeda.catalog_versions_created_in_xact', 'id', true);"
                })
            ).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        detail: expect.stringContaining('outside the trigger function')
                    })
                ])
            );
        }
    });

    it('allows reading the created-version setting but not writing it next to a read', () => {
        const read = "current_setting('hospeda.catalog_versions_created_in_xact', true)";
        expect(inspect({ [sqlFile]: `SELECT ${read};` })).toEqual([]);
        for (const write of [
            `SELECT set_config('hospeda.catalog_versions_created_in_xact', ${read} || ',id', true);`,
            "SET LOCAL hospeda.catalog_versions_created_in_xact = 'id';"
        ]) {
            expect(
                inspect({ [sqlFile]: write }).some((v) =>
                    v.detail.includes('outside the trigger function')
                )
            ).toBe(true);
        }
    });

    it('refuses a read next to dynamic SQL, but not next to a trigger binding', () => {
        const read = "current_setting('hospeda.catalog_versions_created_in_xact', true)";
        const refused = (sql: string) =>
            inspect({ [sqlFile]: sql }).some((v) =>
                v.detail.includes('outside the trigger function')
            );

        expect(
            refused(`DO $$ BEGIN EXECUTE replace($q$SELECT ${read}$q$, 'a', 'b'); END $$;`)
        ).toBe(true);
        expect(
            refused(`SELECT ${read}; CREATE TRIGGER t BEFORE INSERT ON x EXECUTE FUNCTION f();`)
        ).toBe(false);
    });

    it('ignores a created-version setting mentioned only in comments', () => {
        expect(
            inspect({
                [sqlFile]:
                    "-- set_config('hospeda.catalog_versions_created_in_xact', 'id', true);\nSELECT 1;"
            })
        ).toEqual([]);
    });

    it('requires a signal reset after the last child insert in SQL and seed TypeScript', () => {
        for (const file of [sqlFile, tsFile]) {
            expect(
                inspect({ [file]: `${grant}\n${child}` }).some((v) =>
                    v.detail.includes('not reset')
                )
            ).toBe(true);
            expect(inspect({ [file]: `${grant}\n${child}\n${reset}` })).toEqual([]);
        }
    });

    it('does not accept comments as a grant signal', () => {
        expect(
            inspect({ [sqlFile]: `-- ${grant}\n${child}` }).some((v) =>
                v.detail.includes('neither same-file')
            )
        ).toBe(true);
    });

    it('checks child SQL strings in seed TypeScript', () => {
        expect(
            inspect({ [tsFile]: `const sql = \`${child}\`;` }).some((v) =>
                v.detail.includes('neither same-file')
            )
        ).toBe(true);
        expect(inspect({ [tsFile]: `const sql = \`${grant}\n${child}\n${reset}\`;` })).toEqual([]);
    });

    it('recognizes schema-qualified and quoted child table names', () => {
        const forms = [
            "INSERT INTO public.plan_version_limit (key) VALUES ('k');",
            'INSERT INTO "public"."plan_version_limit" (key) VALUES (\'k\');'
        ];
        for (const statement of forms) {
            expect(
                inspect({ [sqlFile]: statement }).some((v) =>
                    v.detail.includes('neither same-file')
                )
            ).toBe(true);
            expect(inspect({ [sqlFile]: `${grant}\n${statement}\n${reset}` })).toEqual([]);
        }
    });

    it('recognizes INSERT INTO table SELECT syntax', () => {
        const statement =
            'INSERT INTO plan_version_limit SELECT plan_version_id, key, value FROM staging_limits;';
        expect(
            inspect({ [sqlFile]: statement }).some((v) => v.detail.includes('neither same-file'))
        ).toBe(true);
        expect(inspect({ [sqlFile]: `${grant}\n${statement}\n${reset}` })).toEqual([]);
    });

    it('recognizes WITH queries followed by INSERT INTO child table', () => {
        const statement =
            "WITH grants AS (SELECT 1) INSERT INTO addon_version_limit (addon_version_id, key, value) SELECT id, 'k', 1 FROM grants;";
        expect(
            inspect({ [sqlFile]: statement }).some((v) => v.detail.includes('neither same-file'))
        ).toBe(true);
        expect(inspect({ [sqlFile]: `${grant}\n${statement}\n${reset}` })).toEqual([]);
    });

    it('keeps the same-file version INSERT exception', () => {
        expect(
            inspect({ [sqlFile]: `INSERT INTO plan_version (id) VALUES ('id');\n${child}` })
        ).toEqual([]);
    });

    it('exempts historical migrations through 0144', () => {
        expect(inspect({ 'packages/db/src/migrations/0144_catalog.sql': child })).toEqual([]);
    });

    it('rejects a migration copy whose function body differs from extras 041', () => {
        expect(
            inspect({ [sqlFile]: canonical.replace('RETURN NEW', 'RETURN OLD') }).some((v) =>
                v.detail.includes('body differs')
            )
        ).toBe(true);
    });

    it('strips SQL comments before comparing copied function bodies', () => {
        expect(
            inspect({
                [sqlFile]: canonical.replace('BEGIN RETURN NEW;', 'BEGIN -- comment\n RETURN NEW;')
            })
        ).toEqual([]);
    });

    describe('raises on PRIVATE plan versions (HOS-3489)', () => {
        const forms = [
            "UPDATE plan_version_limit SET value = 20 WHERE key = 'k';",
            'UPDATE ONLY "public"."plan_version_limit" AS l SET value = 20;',
            'UPDATE plan_version_entitlement e SET plan_quota = 5;'
        ];

        it.each(forms)('needs the signal and its reset around: %s', (statement) => {
            for (const file of [sqlFile, tsFile]) {
                const details = (sql: string) => inspect({ [file]: sql }).map((v) => v.detail);
                expect(details(statement)).toEqual(['child UPDATE has no additive-grant signal']);
                expect(details(`${grant}\n${reset}\n${statement}`)).toEqual([
                    expect.stringContaining('not reset')
                ]);
                expect(details(`${grant}\n${statement}`)).toEqual([
                    expect.stringContaining('not reset')
                ]);
                expect(details(`${grant}\n${statement}\n${reset}`)).toEqual([]);
            }
        });

        it('is not excused by a same-file version INSERT', () => {
            expect(
                inspect({
                    [sqlFile]: `INSERT INTO plan_version (id) VALUES ('id');\n${forms[0]}`
                }).map((v) => v.detail)
            ).toEqual(['child UPDATE has no additive-grant signal']);
        });

        it('rejects a copy of the raise rule that differs from extras 041', () => {
            const rule = canonical.replace(
                'reject_catalog_child_insert_into_published_version',
                'reject_plan_version_grant_change'
            );
            const check = (sql: string) =>
                inspectCatalogAdditiveGrant({
                    files: { [sqlFile]: sql },
                    canonicalFunction: `${canonical}\n${rule}`
                }).map((v) => v.detail);
            expect(check(rule)).toEqual([]);
            expect(check(rule.replace('RETURN NEW', 'RETURN OLD'))).toEqual([
                'reject_plan_version_grant_change body differs from extras 041'
            ]);
        });
    });

    it('rejects a session-wide signal, which outlives its transaction', () => {
        for (const leak of [
            "SELECT set_config('hospeda.catalog_additive_grant', 'HOS-2105', false);",
            "SET hospeda.catalog_additive_grant = 'HOS-2105';",
            "SET SESSION hospeda.catalog_additive_grant TO 'HOS-2105';"
        ]) {
            expect(
                inspect({ [sqlFile]: `${leak}\n${child}\n${reset}` }).map((v) => v.detail)
            ).toContain('additive-grant signal is session-wide: it must be transaction-local');
        }
        expect(inspect({ [sqlFile]: `${grant}\n${child}\n${reset}` })).toEqual([]);
    });

    it('prefixes diagnostics with this guard name', () => {
        expect(inspect({ [sqlFile]: child })[0]?.detail).toContain('neither same-file');
    });
});
