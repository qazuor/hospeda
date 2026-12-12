import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeMigrationHash } from '../src/migration-hash';
import {
    ensureTemplate,
    pruneTemplates,
    TEMPLATE_LOCK_SQL,
    TEMPLATE_UNLOCK_SQL
} from '../src/template';
import { dbOfUrl, FakeCluster, FakePgError, marker } from './support/fake-pg';
import { BASE_MIGRATIONS, makeMigrationsDir } from './support/migrations-dir';

const ADMIN_URL = 'postgresql://u:p@localhost:5436/postgres';

let migrations: ReturnType<typeof makeMigrationsDir>;
let tpl: string;

beforeEach(() => {
    migrations = makeMigrationsDir(BASE_MIGRATIONS);
    tpl = `hospeda_it_tpl_${computeMigrationHash({ migrationsDir: migrations.dir }).hash8}`;
});
afterEach(() => migrations.cleanup());

function run(
    cluster: FakeCluster,
    runMigrations: (url: string) => Promise<void> = vi.fn(async (_url: string) => undefined),
    adminUrl = ADMIN_URL
) {
    return {
        runMigrations,
        result: ensureTemplate({
            adminUrl,
            migrationsDir: migrations.dir,
            runMigrations,
            clientFactory: cluster.factory
        })
    };
}

const slowMigrator = () =>
    vi.fn(async (_url: string) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
    });

describe('ensureTemplate', () => {
    it('should build, close, seal and publish the template under the lock, in order', async () => {
        // Arrange
        const cluster = new FakeCluster();
        // Act
        const { result, runMigrations } = run(cluster);
        // Assert
        await expect(result).resolves.toEqual({ templateName: tpl, created: true });
        const building = `${tpl}__building`;
        expect(cluster.statements).toEqual([
            'SELECT 1 FROM pg_database WHERE datname = $1',
            TEMPLATE_LOCK_SQL,
            'SELECT 1 FROM pg_database WHERE datname = $1',
            expect.stringMatching(/^SELECT d\.datname,/),
            `CREATE DATABASE "${building}"`,
            `ALTER DATABASE "${building}" WITH ALLOW_CONNECTIONS false`,
            expect.stringMatching(/^SELECT pg_terminate_backend/),
            'SELECT now() AS now',
            `COMMENT ON DATABASE "${building}" IS '${marker(cluster.serverNow.toISOString())}'`,
            `ALTER DATABASE "${building}" WITH IS_TEMPLATE true`,
            `ALTER DATABASE "${building}" RENAME TO "${tpl}"`,
            TEMPLATE_UNLOCK_SQL
        ]);
        expect(runMigrations).toHaveBeenCalledWith(`postgresql://u:p@localhost:5436/${building}`);
        expect(cluster.dbs.get(tpl)).toMatchObject({ isTemplate: true, allowConnections: false });
        expect(cluster.dbs.has(building)).toBe(false);
    });

    it('should lock on the postgres maintenance DB even when adminUrl names another DB', async () => {
        // Arrange
        const cluster = new FakeCluster();
        // Act
        await run(cluster, undefined, 'postgresql://u:p@localhost:5436/hospeda_dev?sslmode=disable')
            .result;
        // Assert
        const lockCall = cluster.calls.find((c) => c.sql === TEMPLATE_LOCK_SQL);
        expect(lockCall && dbOfUrl(lockCall.url)).toBe('postgres');
        expect(new Set(cluster.calls.map((c) => dbOfUrl(c.url)))).toEqual(new Set(['postgres']));
    });

    it('should run the migrations only while holding the lock', async () => {
        const cluster = new FakeCluster();
        let heldDuringMigrations: number | null = null;
        const { result } = run(
            cluster,
            vi.fn(async () => {
                heldDuringMigrations = cluster.lockHolder;
            })
        );
        await result;
        expect(heldDuringMigrations).not.toBeNull();
        expect(cluster.lockHolder).toBeNull();
    });

    it('should close its admin client before returning', async () => {
        const cluster = new FakeCluster();
        await run(cluster).result;
        expect(cluster.open.size).toBe(0);
        expect(cluster.calls.at(-1)?.sql).toBe('<end>');
    });

    it('should reuse an existing template without locking or migrating', async () => {
        // Arrange
        const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
        // Act
        const { result, runMigrations } = run(cluster);
        // Assert
        await expect(result).resolves.toEqual({ templateName: tpl, created: false });
        expect(cluster.statements).toEqual(['SELECT 1 FROM pg_database WHERE datname = $1']);
        expect(runMigrations).not.toHaveBeenCalled();
        expect(cluster.open.size).toBe(0);
    });

    it('should re-check under the lock and reuse a template built while it waited', async () => {
        // Arrange: another process publishes the template while this one waits for the lock.
        const cluster = new FakeCluster();
        cluster.beforeStatement = (sql) => {
            if (sql === TEMPLATE_LOCK_SQL) cluster.addDb(tpl, { isTemplate: true });
            return undefined;
        };
        // Act
        const { result, runMigrations } = run(cluster);
        // Assert
        await expect(result).resolves.toEqual({ templateName: tpl, created: false });
        expect(runMigrations).not.toHaveBeenCalled();
        expect(cluster.statements.filter((s) => s.startsWith('CREATE'))).toEqual([]);
        expect(cluster.statements.at(-1)).toBe(TEMPLATE_UNLOCK_SQL);
    });

    it('two concurrent calls: exactly one builds, the other waits and reuses', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const migrate = slowMigrator();
        // Act
        const results = await Promise.all([
            run(cluster, migrate).result,
            run(cluster, migrate).result
        ]);
        // Assert
        expect(results.map((r) => r.created).sort()).toEqual([false, true]);
        expect(migrate).toHaveBeenCalledTimes(1);
        expect(cluster.statements.filter((s) => s === TEMPLATE_LOCK_SQL)).toHaveLength(2);
        expect(cluster.lockHolder).toBeNull();
        expect(cluster.open.size).toBe(0);
    });

    it('two concurrent calls through URLs naming different DBs still serialise', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const migrate = slowMigrator();
        // Act
        const results = await Promise.all([
            run(cluster, migrate, ADMIN_URL).result,
            run(cluster, migrate, 'postgresql://u:p@localhost:5436/hospeda_dev').result
        ]);
        // Assert
        expect(results.map((r) => r.created).sort()).toEqual([false, true]);
        expect(migrate).toHaveBeenCalledTimes(1);
    });

    it('should drop leftover __building databases (even sealed ones) before building', async () => {
        // Arrange
        const ownLeftover = `${tpl}__building`;
        const otherLeftover = 'hospeda_it_tpl_ffffffff__building';
        const cluster = new FakeCluster({
            [ownLeftover]: { connections: 1 },
            [otherLeftover]: { isTemplate: true, allowConnections: false },
            hospeda_it_tpl_eeeeeeee: { isTemplate: true },
            hospeda_dev: {}
        });
        // Act
        await run(cluster).result;
        // Assert
        const dropOwn = `DROP DATABASE IF EXISTS "${ownLeftover}" WITH (FORCE)`;
        expect(cluster.statements).toContain(dropOwn);
        expect(cluster.statements).toContain(
            `DROP DATABASE IF EXISTS "${otherLeftover}" WITH (FORCE)`
        );
        expect(cluster.dbs.has(otherLeftover)).toBe(false);
        expect(cluster.dbs.has('hospeda_it_tpl_eeeeeeee')).toBe(true);
        expect(cluster.dbs.has('hospeda_dev')).toBe(true);
        expect(cluster.dbs.has(tpl)).toBe(true);
        const dropIndex = cluster.statements.indexOf(dropOwn);
        expect(dropIndex).toBeGreaterThan(cluster.statements.indexOf(TEMPLATE_LOCK_SQL));
        expect(dropIndex).toBeLessThan(
            cluster.statements.indexOf(`CREATE DATABASE "${ownLeftover}"`)
        );
    });

    it('should shut out a leaked, reconnecting pool before renaming', async () => {
        // Arrange: the migrator leaves a pool behind that reconnects whenever it may.
        const cluster = new FakeCluster();
        const { result } = run(
            cluster,
            vi.fn(async () => {
                const building = cluster.dbs.get(`${tpl}__building`);
                if (building) {
                    building.connections = 2;
                    building.reconnecting = true;
                }
            })
        );
        // Act / Assert
        await expect(result).resolves.toMatchObject({ created: true });
        expect(cluster.dbs.get(tpl)?.connections).toBe(0);
    });

    it('should drop the half-built database, unlock and rethrow when migrations fail', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const boom = new Error('migration 0042 failed');
        // Act
        const { result } = run(
            cluster,
            vi.fn(async () => {
                throw boom;
            })
        );
        // Assert
        await expect(result).rejects.toMatchObject({ cause: boom });
        expect(cluster.dbs.has(`${tpl}__building`)).toBe(false);
        expect(cluster.dbs.has(tpl)).toBe(false);
        expect(cluster.lockHolder).toBeNull();
        expect(cluster.statements.at(-1)).toBe(TEMPLATE_UNLOCK_SQL);
        expect(cluster.open.size).toBe(0);
    });

    it('a failing unlock must not mask the build error', async () => {
        // Arrange
        const cluster = new FakeCluster();
        cluster.beforeStatement = (sql) =>
            sql === TEMPLATE_UNLOCK_SQL ? new Error('connection lost on unlock') : undefined;
        const boom = new Error('migration 0042 failed');
        // Act
        const { result } = run(
            cluster,
            vi.fn(async () => {
                throw boom;
            })
        );
        // Assert
        await expect(result).rejects.toMatchObject({ cause: boom });
        expect(cluster.open.size).toBe(0);
    });

    it('a failing unlock after a successful build is still reported', async () => {
        const cluster = new FakeCluster();
        cluster.beforeStatement = (sql) =>
            sql === TEMPLATE_UNLOCK_SQL ? new Error('connection lost on unlock') : undefined;
        await expect(run(cluster).result).rejects.toThrow('connection lost on unlock');
        expect(cluster.open.size).toBe(0);
    });

    it('should drop a sealed half-built database when the rename fails', async () => {
        const cluster = new FakeCluster();
        cluster.beforeStatement = (sql) =>
            sql.includes('RENAME TO') ? new FakePgError('rename failed', 'XX000') : undefined;
        await expect(run(cluster).result).rejects.toThrow(/building template/);
        expect(cluster.dbs.has(`${tpl}__building`)).toBe(false);
        expect(cluster.lockHolder).toBeNull();
    });

    it('should reject invalid input before connecting', async () => {
        const cluster = new FakeCluster();
        await expect(
            ensureTemplate({
                adminUrl: 'mysql://localhost/x',
                migrationsDir: migrations.dir,
                runMigrations: async () => undefined,
                clientFactory: cluster.factory
            })
        ).rejects.toThrow(/postgres/);
        await expect(
            ensureTemplate({
                adminUrl: ADMIN_URL,
                migrationsDir: migrations.dir,
                runMigrations: async () => undefined,
                prefix: 'Bad-Prefix',
                clientFactory: cluster.factory
            })
        ).rejects.toThrow();
        expect(cluster.calls).toEqual([]);
    });

    it('should honour a prefix override', async () => {
        const cluster = new FakeCluster();
        await expect(
            ensureTemplate({
                adminUrl: ADMIN_URL,
                migrationsDir: migrations.dir,
                runMigrations: async () => undefined,
                prefix: 'mine_it',
                clientFactory: cluster.factory
            })
        ).resolves.toMatchObject({ templateName: tpl.replace('hospeda_it', 'mine_it') });
    });
});

describe('pruneTemplates', () => {
    const at = (day: number) => marker(`2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`);

    it('should keep the 3 newest marked templates and drop the rest, under the lock', async () => {
        // Arrange
        const cluster = new FakeCluster({
            hospeda_it_tpl_00000001: { isTemplate: true, comment: at(1) },
            hospeda_it_tpl_00000002: { isTemplate: true, comment: at(2) },
            hospeda_it_tpl_00000003: { isTemplate: true, comment: at(3) },
            hospeda_it_tpl_00000004: { isTemplate: true, comment: at(4) },
            hospeda_it_tpl_00000005: { isTemplate: true, comment: at(5) },
            hospeda_it_tpl_0000000a: { isTemplate: true, comment: null },
            hospeda_it_tpl_0000000b__building: { comment: at(1) },
            hospeda_it_api_abc123_z9y8_w1: { comment: at(1) }
        });
        // Act
        const result = await pruneTemplates({
            adminUrl: 'postgresql://u:p@localhost:5436/hospeda_dev',
            clientFactory: cluster.factory
        });
        // Assert
        expect(result).toEqual({
            kept: ['hospeda_it_tpl_00000005', 'hospeda_it_tpl_00000004', 'hospeda_it_tpl_00000003'],
            dropped: ['hospeda_it_tpl_00000001', 'hospeda_it_tpl_00000002']
        });
        expect([...cluster.dbs.keys()].sort()).toEqual([
            'hospeda_it_api_abc123_z9y8_w1',
            'hospeda_it_tpl_00000003',
            'hospeda_it_tpl_00000004',
            'hospeda_it_tpl_00000005',
            'hospeda_it_tpl_0000000a',
            'hospeda_it_tpl_0000000b__building'
        ]);
        expect(cluster.statements[0]).toBe(TEMPLATE_LOCK_SQL);
        expect(cluster.statements.at(-1)).toBe(TEMPLATE_UNLOCK_SQL);
        expect(new Set(cluster.calls.map((c) => dbOfUrl(c.url)))).toEqual(new Set(['postgres']));
        expect(cluster.open.size).toBe(0);
    });

    it('should honour keep', async () => {
        const cluster = new FakeCluster({
            hospeda_it_tpl_00000001: { isTemplate: true, comment: at(1) },
            hospeda_it_tpl_00000002: { isTemplate: true, comment: at(2) },
            hospeda_it_tpl_00000003: { isTemplate: true, comment: at(3) }
        });
        const result = await pruneTemplates({
            adminUrl: ADMIN_URL,
            keep: 1,
            clientFactory: cluster.factory
        });
        expect(result).toEqual({
            kept: ['hospeda_it_tpl_00000003'],
            dropped: ['hospeda_it_tpl_00000001', 'hospeda_it_tpl_00000002']
        });
    });

    it('should reject keep outside 1..50', async () => {
        const cluster = new FakeCluster();
        await expect(
            pruneTemplates({ adminUrl: ADMIN_URL, keep: 0, clientFactory: cluster.factory })
        ).rejects.toThrow();
        expect(cluster.calls).toEqual([]);
    });
});
