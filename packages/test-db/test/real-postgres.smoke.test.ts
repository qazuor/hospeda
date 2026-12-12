/**
 * Opt-in smoke test against a REAL Postgres cluster.
 *
 * Skipped unless `HOSPEDA_TEST_DB_SMOKE_ADMIN_URL` points at a maintenance DB
 * (e.g. `postgresql://hospeda_user:hospeda_pass@localhost:5436/postgres`).
 * It only ever creates and drops databases named `hospeda_it_smoke_*` (its own
 * prefix, which no real suite uses), and its cleanup refuses any other name.
 */
import { Client } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { computeMigrationHash } from '../src/migration-hash';
import { createRunId, withDatabase } from '../src/names';
import { ensureTemplate, pruneTemplates } from '../src/template';
import { cloneWorkerDb, sweepWorkerDbs } from '../src/worker-db';
import { makeMigrationsDir } from './support/migrations-dir';

const ADMIN_URL = process.env.HOSPEDA_TEST_DB_SMOKE_ADMIN_URL ?? '';
const PREFIX = 'hospeda_it_smoke';
const OWNED = /^hospeda_it_smoke_[a-z0-9_]+$/;

async function query(url: string, sql: string, values: unknown[] = []) {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
        return await client.query(sql, values);
    } finally {
        await client.end();
    }
}

describe.skipIf(ADMIN_URL === '')('real Postgres smoke', () => {
    const migrations = makeMigrationsDir({
        '0000_smoke.sql': 'CREATE TABLE smoke_item (id int PRIMARY KEY, label text NOT NULL);',
        'meta/_journal.json': '{}'
    });

    afterAll(async () => {
        migrations.cleanup();
        const { rows } = await query(
            ADMIN_URL,
            'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
            [`${PREFIX}_`]
        );
        for (const { datname } of rows as { datname: string }[]) {
            if (!OWNED.test(datname)) continue;
            await query(ADMIN_URL, `ALTER DATABASE "${datname}" WITH IS_TEMPLATE false`);
            await query(ADMIN_URL, `DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
        }
    });

    it('should build, reuse, seal, clone, sweep and prune', async () => {
        // Arrange
        const { hash8 } = computeMigrationHash({ migrationsDir: migrations.dir });
        // The migrator LEAKS its connection: the build must evict it and still publish.
        const leaked: Client[] = [];
        const runMigrations = async (dbUrl: string) => {
            const client = new Client({ connectionString: dbUrl });
            client.on('error', () => undefined);
            await client.connect();
            await client.query('CREATE TABLE smoke_item (id int PRIMARY KEY, label text NOT NULL)');
            leaked.push(client);
        };
        const { runId } = createRunId({ worktreeRoot: migrations.dir });
        // Any database of the cluster works as adminUrl: the lock always goes through postgres.
        const otherDbUrl = withDatabase({ url: ADMIN_URL, dbName: 'template1' });

        // Act + Assert: two concurrent builds, one builds, one waits and reuses.
        const both = await Promise.all([
            ensureTemplate({
                adminUrl: ADMIN_URL,
                migrationsDir: migrations.dir,
                runMigrations,
                prefix: PREFIX
            }),
            ensureTemplate({
                adminUrl: otherDbUrl,
                migrationsDir: migrations.dir,
                runMigrations,
                prefix: PREFIX
            })
        ]);
        expect(both.map((r) => r.created).sort()).toEqual([false, true]);
        expect(leaked).toHaveLength(1);
        await Promise.all(leaked.map((client) => client.end().catch(() => undefined)));
        const built = { templateName: `${PREFIX}_tpl_${hash8}` };
        expect(both[0]?.templateName).toBe(built.templateName);
        const reused = await ensureTemplate({
            adminUrl: ADMIN_URL,
            migrationsDir: migrations.dir,
            runMigrations,
            prefix: PREFIX
        });
        expect(reused.created).toBe(false);

        // The template refuses connections.
        await expect(
            query(withDatabase({ url: ADMIN_URL, dbName: built.templateName }), 'SELECT 1')
        ).rejects.toThrow(/not currently accepting connections/);

        // Two workers clone concurrently, and each sees the migrated schema.
        const [w1, w2] = await Promise.all(
            [1, 2].map((poolId) =>
                cloneWorkerDb({
                    adminUrl: ADMIN_URL,
                    templateName: built.templateName,
                    suite: 'vert',
                    runId,
                    poolId,
                    prefix: PREFIX
                })
            )
        );
        if (!w1 || !w2) throw new Error('clone failed');
        await query(w1.url, "INSERT INTO smoke_item VALUES (1, 'only in w1')");
        expect((await query(w2.url, 'SELECT count(*)::int AS n FROM smoke_item')).rows[0]).toEqual({
            n: 0
        });
        // Idempotent.
        await expect(
            cloneWorkerDb({
                adminUrl: ADMIN_URL,
                templateName: built.templateName,
                suite: 'vert',
                runId,
                poolId: 1,
                prefix: PREFIX
            })
        ).resolves.toEqual(w1);

        // Sweep drops exactly this run's DBs and never the template.
        const swept = await sweepWorkerDbs({ adminUrl: ADMIN_URL, runId, prefix: PREFIX });
        expect(swept.dropped).toEqual([w1.dbName, w2.dbName].sort());

        // Prune with keep=1 keeps the only template.
        const pruned = await pruneTemplates({ adminUrl: ADMIN_URL, keep: 1, prefix: PREFIX });
        expect(pruned).toEqual({ kept: [built.templateName], dropped: [] });
    });
});
