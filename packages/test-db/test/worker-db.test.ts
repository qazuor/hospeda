import { describe, expect, it, vi } from 'vitest';
import { CLONE_ATTEMPTS, cloneWorkerDb, sweepWorkerDbs } from '../src/worker-db';
import { FakeCluster, FakePgError, marker } from './support/fake-pg';

const ADMIN_URL = 'postgresql://u:p@localhost:5436/postgres';
const TPL = 'hospeda_it_tpl_0a1b2c3d';
const RUN = 'abc123_z9y8';
const NOW = new Date('2026-12-12T12:00:00.000Z');

const hoursAgo = (hours: number) =>
    marker(new Date(NOW.getTime() - hours * 3_600_000).toISOString());

function clone(cluster: FakeCluster, overrides: Partial<Parameters<typeof cloneWorkerDb>[0]> = {}) {
    return cloneWorkerDb({
        adminUrl: ADMIN_URL,
        templateName: TPL,
        suite: 'vert',
        runId: RUN,
        poolId: 2,
        clientFactory: cluster.factory,
        now: () => NOW,
        sleep: async () => undefined,
        ...overrides
    });
}

describe('cloneWorkerDb', () => {
    it('should clone the template into the worker DB, mark it, and return its URL', async () => {
        // Arrange
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true, allowConnections: false } });
        // Act
        const result = await clone(cluster);
        // Assert
        const dbName = 'hospeda_it_vert_abc123_z9y8_w2';
        expect(result).toEqual({ dbName, url: `postgresql://u:p@localhost:5436/${dbName}` });
        expect(cluster.statements).toEqual([
            'SELECT 1 FROM pg_database WHERE datname = $1',
            `CREATE DATABASE "${dbName}" TEMPLATE "${TPL}"`,
            `COMMENT ON DATABASE "${dbName}" IS '${marker(NOW.toISOString())}'`
        ]);
        expect(cluster.dbs.get(dbName)?.comment).toBe(marker(NOW.toISOString()));
        expect(cluster.open.size).toBe(0);
        // The template itself was never connected to: only the admin URL was used.
        expect(new Set(cluster.calls.map((c) => c.url))).toEqual(new Set([ADMIN_URL]));
    });

    it('should be idempotent: an existing worker DB is reused untouched', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const first = await clone(cluster);
        cluster.calls.length = 0;
        const second = await clone(cluster);
        expect(second).toEqual(first);
        expect(cluster.statements).toEqual(['SELECT 1 FROM pg_database WHERE datname = $1']);
    });

    it('should treat losing a concurrent create (42P04) as success', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        cluster.beforeStatement = (sql) =>
            sql.startsWith('CREATE DATABASE') ? new FakePgError('exists', '42P04') : undefined;
        await expect(clone(cluster)).resolves.toMatchObject({
            dbName: 'hospeda_it_vert_abc123_z9y8_w2'
        });
    });

    it('should retry while the template is in use, then succeed', async () => {
        // Arrange
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        let failures = 2;
        cluster.beforeStatement = (sql) => {
            if (sql.startsWith('CREATE DATABASE') && failures > 0) {
                failures--;
                return new FakePgError('source database is being accessed', '55006');
            }
            return undefined;
        };
        const sleep = vi.fn(async (_ms: number) => undefined);
        // Act
        await clone(cluster, { sleep });
        // Assert
        expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([250, 500]);
        expect(cluster.dbs.has('hospeda_it_vert_abc123_z9y8_w2')).toBe(true);
    });

    it(`should give up after ${CLONE_ATTEMPTS} attempts on a template still in use`, async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true, connections: 1 } });
        const sleep = vi.fn(async (_ms: number) => undefined);
        await expect(clone(cluster, { sleep })).rejects.toMatchObject({ code: '55006' });
        expect(sleep).toHaveBeenCalledTimes(CLONE_ATTEMPTS - 1);
        expect(cluster.open.size).toBe(0);
    });

    it('should explain a missing template', async () => {
        const cluster = new FakeCluster();
        await expect(clone(cluster)).rejects.toThrow(/does not exist; run ensureTemplate first/);
    });

    it('should rethrow any other error without retrying', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        cluster.beforeStatement = (sql) =>
            sql.startsWith('CREATE DATABASE') ? new FakePgError('disk full', '53100') : undefined;
        const sleep = vi.fn(async (_ms: number) => undefined);
        await expect(clone(cluster, { sleep })).rejects.toThrow('disk full');
        expect(sleep).not.toHaveBeenCalled();
    });

    it.each([
        ['a non-template name', { templateName: 'hospeda_dev' }],
        ['a building template', { templateName: `${TPL}__building` }],
        ['a malformed runId', { runId: 'ABC' }],
        ['poolId 0', { poolId: 0 }],
        ['poolId 100', { poolId: 100 }],
        ['an unknown suite', { suite: 'web' as 'api' }],
        ['a non-postgres admin URL', { adminUrl: 'http://localhost' }]
    ])('should reject %s before connecting', async (_label, overrides) => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        await expect(clone(cluster, overrides)).rejects.toThrow();
        expect(cluster.calls).toEqual([]);
    });
});

describe('sweepWorkerDbs', () => {
    function cluster() {
        return new FakeCluster({
            // this run's DBs (fresh, one still connected)
            hospeda_it_api_abc123_z9y8_w1: { comment: hoursAgo(0), connections: 1 },
            hospeda_it_vert_abc123_z9y8_w2: { comment: hoursAgo(0) },
            hospeda_it_seed_abc123_z9y8_w3: { comment: null },
            // other runs
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) }, // stale
            hospeda_it_sc_ffffff_bbbb_w1: { comment: hoursAgo(1) }, // fresh
            hospeda_it_sc_ffffff_cccc_w1: { comment: hoursAgo(9), connections: 2 }, // stale but busy
            hospeda_it_sc_ffffff_dddd_w1: { comment: null }, // unmarked: age unknown
            hospeda_it_sc_ffffff_eeee_w1: { comment: 'some other comment' },
            // never sweepable
            hospeda_it_tpl_0a1b2c3d: { isTemplate: true, comment: hoursAgo(100) },
            hospeda_it_tpl_0a1b2c3d__building: { comment: hoursAgo(100) },
            hospeda_it_api_abc123_z9y8_w1_copy: { comment: hoursAgo(100) },
            hospeda_dev: { comment: hoursAgo(100) },
            hospeda_verticals_integration_test: { comment: hoursAgo(100) },
            postgres: {}
        });
    }

    it("should drop this run's DBs and other runs' stale idle marked DBs only", async () => {
        // Arrange
        const c = cluster();
        // Act
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            runId: RUN,
            clientFactory: c.factory,
            now: () => NOW
        });
        // Assert
        expect(result.dropped).toEqual([
            'hospeda_it_api_abc123_z9y8_w1',
            'hospeda_it_db_ffffff_aaaa_w1',
            'hospeda_it_seed_abc123_z9y8_w3',
            'hospeda_it_vert_abc123_z9y8_w2'
        ]);
        expect(c.statements).toContain(
            'DROP DATABASE IF EXISTS "hospeda_it_api_abc123_z9y8_w1" WITH (FORCE)'
        );
        expect(c.statements).toContain('DROP DATABASE IF EXISTS "hospeda_it_db_ffffff_aaaa_w1"');
        // No DROP is even attempted outside the selection (Postgres refusing is not the guard).
        const attempted = c.statements
            .filter((s) => s.startsWith('DROP'))
            .map((s) => /"([^"]+)"/.exec(s)?.[1])
            .sort();
        expect(attempted).toEqual(result.dropped);
        expect(c.open.size).toBe(0);
    });

    it('should list only names under the prefix', async () => {
        const c = cluster();
        await sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory, now: () => NOW });
        expect(c.calls.find((call) => call.sql.startsWith('SELECT d.datname'))?.values).toEqual([
            'hospeda_it_'
        ]);
    });

    it('without a runId should only drop stale DBs, never a fresh one of any run', async () => {
        const c = cluster();
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            clientFactory: c.factory,
            now: () => NOW
        });
        expect(result.dropped).toEqual(['hospeda_it_db_ffffff_aaaa_w1']);
        expect(c.dbs.has('hospeda_it_vert_abc123_z9y8_w2')).toBe(true);
    });

    it('should honour staleHours', async () => {
        const c = cluster();
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            staleHours: 0.5,
            clientFactory: c.factory,
            now: () => NOW
        });
        expect(result.dropped).toEqual([
            'hospeda_it_db_ffffff_aaaa_w1',
            'hospeda_it_sc_ffffff_bbbb_w1'
        ]);
    });

    it('should not treat a DB exactly staleHours old as stale', async () => {
        const c = new FakeCluster({ hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(6) } });
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            clientFactory: c.factory,
            now: () => NOW
        });
        expect(result.dropped).toEqual([]);
    });

    it('should skip a stale DB that gained a connection before the drop (55006)', async () => {
        const c = new FakeCluster({
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) },
            hospeda_it_db_ffffff_bbbb_w1: { comment: hoursAgo(7) }
        });
        c.beforeStatement = (sql) =>
            sql.includes('aaaa') && sql.startsWith('DROP')
                ? new FakePgError('being accessed', '55006')
                : undefined;
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            clientFactory: c.factory,
            now: () => NOW
        });
        expect(result.dropped).toEqual(['hospeda_it_db_ffffff_bbbb_w1']);
    });

    it('should rethrow an unexpected drop error and still close the client', async () => {
        const c = new FakeCluster({ hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) } });
        c.beforeStatement = (sql) =>
            sql.startsWith('DROP') ? new FakePgError('permission denied', '42501') : undefined;
        await expect(
            sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory, now: () => NOW })
        ).rejects.toThrow('permission denied');
        expect(c.open.size).toBe(0);
    });

    it('should respect a prefix override and ignore the default namespace', async () => {
        const c = new FakeCluster({
            mine_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) },
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) }
        });
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            prefix: 'mine_it',
            clientFactory: c.factory,
            now: () => NOW
        });
        expect(result.dropped).toEqual(['mine_it_db_ffffff_aaaa_w1']);
        expect(c.dbs.has('hospeda_it_db_ffffff_aaaa_w1')).toBe(true);
    });

    it.each([
        ['a malformed runId', { runId: 'nope' }],
        ['a non-positive staleHours', { staleHours: 0 }]
    ])('should reject %s before connecting', async (_label, overrides) => {
        const c = cluster();
        await expect(
            sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory, ...overrides })
        ).rejects.toThrow();
        expect(c.calls).toEqual([]);
    });
});
