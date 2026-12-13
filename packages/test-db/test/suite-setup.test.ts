import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeMigrationHash } from '../src/migration-hash';
import {
    CONNECT_ATTEMPTS,
    type SetupIntegrationSuiteInput,
    SUITE_ENV,
    setupIntegrationSuite,
    teardownIntegrationSuite
} from '../src/suite-setup';
import { FakeCluster, FakePgError, marker } from './support/fake-pg';
import { BASE_MIGRATIONS, makeMigrationsDir } from './support/migrations-dir';

const TEST_URL = 'postgresql://u:p@db.test:5436/whatever';
const ADMIN_URL = 'postgresql://u:p@db.test:5436/postgres';
const ROOT = '/work/hospeda-wt';
// sha1('/work/hospeda-wt') starts with these 6 hex chars; bytes 0..3 → "0123".
const zeroToThree = (size: number) => Uint8Array.from({ length: size }, (_, i) => i);

let migrations: ReturnType<typeof makeMigrationsDir>;
let tpl: string;
beforeEach(() => {
    migrations = makeMigrationsDir(BASE_MIGRATIONS);
    tpl = `hospeda_it_tpl_${computeMigrationHash({ migrationsDir: migrations.dir }).hash8}`;
});
afterEach(() => migrations.cleanup());

function setup(cluster: FakeCluster, overrides: Partial<SetupIntegrationSuiteInput> = {}) {
    const lines: string[] = [];
    const runMigrations = vi.fn(async (_url: string) => undefined);
    const result = setupIntegrationSuite({
        suite: 'vert',
        env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL },
        maxWorkers: 1,
        migrationsDir: migrations.dir,
        worktreeRoot: ROOT,
        log: (line) => lines.push(line),
        runMigrations,
        clientFactory: cluster.factory,
        sleep: async () => undefined,
        random: zeroToThree,
        ...overrides
    });
    return { result, lines, runMigrations };
}

describe('setupIntegrationSuite', () => {
    it('should build the template on first use and export the run variables', async () => {
        // Arrange
        const cluster = new FakeCluster();
        // Act
        const { result, lines, runMigrations } = setup(cluster);
        const out = await result;
        // Assert
        expect(out.templateName).toBe(tpl);
        expect(out.created).toBe(true);
        expect(out.adminUrl).toBe(ADMIN_URL);
        expect(out.runId).toMatch(/^[0-9a-f]{6}_0123$/);
        expect(out.pinnedDbName).toBeNull();
        expect(out.exports).toEqual({
            [SUITE_ENV.runId]: out.runId,
            [SUITE_ENV.suite]: 'vert',
            [SUITE_ENV.template]: tpl,
            [SUITE_ENV.adminUrl]: ADMIN_URL,
            [SUITE_ENV.pinnedName]: ''
        });
        expect(runMigrations).toHaveBeenCalledTimes(1);
        expect(lines.some((l) => l.startsWith(`[test-db] template built: ${tpl}`))).toBe(true);
        expect(cluster.open.size).toBe(0);
    });

    it('should report "template reused" and never migrate when the template exists', async () => {
        const cluster = new FakeCluster({ [tpl]: { isTemplate: true, allowConnections: false } });
        const { result, lines, runMigrations } = setup(cluster);
        const out = await result;
        expect(out.created).toBe(false);
        expect(runMigrations).not.toHaveBeenCalled();
        expect(lines.some((l) => l.startsWith(`[test-db] template reused: ${tpl}`))).toBe(true);
    });

    it('should mint a FRESH run id and ignore an inherited HOSPEDA_TEST_RUN_ID', async () => {
        const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
        const { result } = setup(cluster, {
            env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL, HOSPEDA_TEST_RUN_ID: 'aaaaaa_bbbb' },
            random: undefined
        });
        const out = await result;
        expect(out.runId).not.toBe('aaaaaa_bbbb');
        expect(out.exports[SUITE_ENV.runId]).toBe(out.runId);
    });

    it('should drop no fixed-name database, and sweep only stale worker DBs of other runs', async () => {
        const stale = 'hospeda_it_vert_aaaaaa_bbbb_w1';
        const fresh = 'hospeda_it_vert_cccccc_dddd_w1';
        const cluster = new FakeCluster({
            [tpl]: { isTemplate: true },
            hospeda_verticals_integration_test: {},
            [stale]: { comment: marker('2026-12-11T00:00:00.000Z', tpl) },
            [fresh]: { comment: marker('2026-12-12T11:00:00.000Z', tpl) }
        });
        const { result, lines } = setup(cluster);
        await result;
        expect([...cluster.dbs.keys()].sort()).toEqual(
            [tpl, 'hospeda_verticals_integration_test', fresh].sort()
        );
        expect(lines).toContain(`[test-db] stale worker databases dropped: ${stale}`);
    });

    it('should keep going when the stale sweep fails', async () => {
        const stale = 'hospeda_it_vert_aaaaaa_bbbb_w1';
        const cluster = new FakeCluster({
            [tpl]: { isTemplate: true },
            [stale]: { comment: marker('2026-12-11T00:00:00.000Z', tpl) }
        });
        cluster.beforeStatement = (sql) =>
            sql === `DROP DATABASE IF EXISTS "${stale}"`
                ? new FakePgError('boom', 'XX000')
                : undefined;
        const { result, lines } = setup(cluster);
        await expect(result).resolves.toMatchObject({ templateName: tpl });
        expect(lines.some((l) => l.startsWith('[test-db] stale sweep failed (continuing)'))).toBe(
            true
        );
    });

    it('should use the local docker default when HOSPEDA_TEST_DATABASE_URL is unset, never HOSPEDA_DATABASE_URL', async () => {
        const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
        const { result } = setup(cluster, {
            env: { HOSPEDA_DATABASE_URL: 'postgresql://u:p@prod.example:5432/hospeda' }
        });
        const out = await result;
        expect(out.adminUrl).toBe('postgresql://hospeda_user:hospeda_pass@localhost:5436/postgres');
        expect(cluster.calls.every((c) => !c.url.includes('prod.example'))).toBe(true);
    });

    it('should retry the connection and give up after CONNECT_ATTEMPTS', async () => {
        const cluster = new FakeCluster();
        cluster.beforeStatement = (sql) =>
            sql === 'SELECT 1' ? new FakePgError('ECONNREFUSED', '08006') : undefined;
        const { result, lines } = setup(cluster);
        await expect(result).rejects.toThrow(/cannot connect to PostgreSQL after 5 attempts/);
        expect(cluster.statements.filter((s) => s === 'SELECT 1')).toHaveLength(CONNECT_ATTEMPTS);
        expect(lines.filter((l) => l.includes('PostgreSQL not ready'))).toHaveLength(
            CONNECT_ATTEMPTS - 1
        );
    });

    it('should succeed once the cluster answers after a failed attempt', async () => {
        const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
        let failures = 1;
        cluster.beforeStatement = (sql) =>
            sql === 'SELECT 1' && failures-- > 0 ? new FakePgError('starting', '57P03') : undefined;
        const { result } = setup(cluster);
        await expect(result).resolves.toMatchObject({ created: false });
    });

    describe('legacy override variables', () => {
        it('should pin the name with 1 worker, drop it so it starts fresh, and export it', async () => {
            const pinned = 'hospeda_it_hos2939';
            const cluster = new FakeCluster({
                [tpl]: { isTemplate: true },
                [pinned]: { comment: marker('2026-12-12T11:00:00.000Z', tpl) }
            });
            const { result, lines } = setup(cluster, {
                suite: 'api',
                env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL, HOSPEDA_TEST_DATABASE_NAME: pinned }
            });
            const out = await result;
            expect(out.pinnedDbName).toBe(pinned);
            expect(out.exports[SUITE_ENV.pinnedName]).toBe(pinned);
            expect(cluster.dbs.has(pinned)).toBe(false);
            expect(lines.some((l) => l.includes('HOSPEDA_TEST_DATABASE_NAME is DEPRECATED'))).toBe(
                true
            );
        });

        it('should refuse to drop a pinned DB this package did not create', async () => {
            const pinned = 'hospeda_it_hos2939';
            const cluster = new FakeCluster({ [tpl]: { isTemplate: true }, [pinned]: {} });
            const { result } = setup(cluster, {
                suite: 'api',
                env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL, HOSPEDA_TEST_DATABASE_NAME: pinned }
            });
            await expect(result).rejects.toThrow(/refusing to drop "hospeda_it_hos2939"/);
            expect(cluster.dbs.has(pinned)).toBe(true);
        });

        it.each([
            ['api', 'HOSPEDA_TEST_DATABASE_NAME'],
            ['db', 'HOSPEDA_TEST_DATABASE_NAME'],
            ['sc', 'HOSPEDA_SERVICE_TEST_DB_NAME'],
            ['seed', 'HOSPEDA_SEED_INTEGRATION_DB_NAME']
        ] as const)('should throw for suite %s when %s is set with more than one worker', async (suite, variable) => {
            const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
            const { result } = setup(cluster, {
                suite,
                maxWorkers: 2,
                env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL, [variable]: 'hospeda_it_pinned' }
            });
            await expect(result).rejects.toThrow(
                new RegExp(`${variable}=hospeda_it_pinned pins ONE`)
            );
            expect(cluster.calls).toHaveLength(0);
        });

        it("should ignore another suite's variable (verticals has none)", async () => {
            const cluster = new FakeCluster({ [tpl]: { isTemplate: true } });
            const { result } = setup(cluster, {
                maxWorkers: 2,
                env: {
                    HOSPEDA_TEST_DATABASE_URL: TEST_URL,
                    HOSPEDA_TEST_DATABASE_NAME: 'hospeda_it_x',
                    HOSPEDA_SERVICE_TEST_DB_NAME: 'hospeda_it_y'
                }
            });
            await expect(result).resolves.toMatchObject({ pinnedDbName: null });
        });

        it.each([
            'hospeda_dev',
            'hospeda_integration_test',
            'hospeda_it_tpl_0a1b2c3d',
            'hospeda_it_vert_abc123_z9y8_w1',
            'hospeda_it_'
        ])('should refuse to pin "%s" (outside the namespace or a managed name)', async (name) => {
            const cluster = new FakeCluster({ [tpl]: { isTemplate: true }, [name]: {} });
            const { result } = setup(cluster, {
                suite: 'seed',
                env: { HOSPEDA_TEST_DATABASE_URL: TEST_URL, HOSPEDA_SEED_INTEGRATION_DB_NAME: name }
            });
            await expect(result).rejects.toThrow(/pinned database name|invalid database name/);
            expect(cluster.dbs.has(name)).toBe(true);
        });
    });
});

describe('teardownIntegrationSuite', () => {
    const RUN = 'abc123_z9y8';
    const base = {
        suite: 'vert' as const,
        runId: RUN,
        prefix: 'hospeda_it',
        adminUrl: ADMIN_URL,
        pinnedDbName: null
    };

    it("should drop this run's worker DBs of this suite only, and never a template", async () => {
        const mine = ['hospeda_it_vert_abc123_z9y8_w1', 'hospeda_it_vert_abc123_z9y8_w2'];
        const otherSuite = 'hospeda_it_api_abc123_z9y8_w1';
        const otherRun = 'hospeda_it_vert_ffffff_0000_w1';
        const cluster = new FakeCluster({
            hospeda_it_tpl_0a1b2c3d: { isTemplate: true },
            [mine[0] as string]: { connections: 1 },
            [mine[1] as string]: {},
            [otherSuite]: {},
            [otherRun]: {}
        });
        const out = await teardownIntegrationSuite({ setup: base, clientFactory: cluster.factory });
        expect(out.dropped).toEqual(mine);
        expect([...cluster.dbs.keys()].sort()).toEqual(
            ['hospeda_it_tpl_0a1b2c3d', otherSuite, otherRun].sort()
        );
    });

    it("should drop this run's run-scoped DBs a crashed test left, and no other run's", async () => {
        const scratch = `hospeda_it_hos2037_pub_${RUN}`;
        const otherRunScratch = 'hospeda_it_hos2037_pub_ffffff_0000';
        const cluster = new FakeCluster({
            hospeda_it_tpl_0a1b2c3d: { isTemplate: true },
            [scratch]: { connections: 1 },
            [otherRunScratch]: {}
        });
        const out = await teardownIntegrationSuite({ setup: base, clientFactory: cluster.factory });
        expect(out.dropped).toEqual([scratch]);
        expect([...cluster.dbs.keys()].sort()).toEqual(
            ['hospeda_it_tpl_0a1b2c3d', otherRunScratch].sort()
        );
    });

    it('should also drop the legacy pinned DB', async () => {
        const cluster = new FakeCluster({
            hospeda_it_pin: { connections: 2, comment: marker('2026-12-12T11:00:00.000Z') }
        });
        const out = await teardownIntegrationSuite({
            setup: { ...base, pinnedDbName: 'hospeda_it_pin' },
            clientFactory: cluster.factory
        });
        expect(out.dropped).toEqual(['hospeda_it_pin']);
        expect(cluster.dbs.size).toBe(0);
    });

    it('should report nothing for a pinned DB that is already gone', async () => {
        const cluster = new FakeCluster();
        const out = await teardownIntegrationSuite({
            setup: { ...base, pinnedDbName: 'hospeda_it_pin' },
            clientFactory: cluster.factory
        });
        expect(out.dropped).toEqual([]);
    });
});
