import { describe, expect, it, vi } from 'vitest';
import { sqlStateOf } from '../src/sql-client';
import {
    CLONE_ATTEMPTS,
    cloneWorkerDb,
    dropPinnedDb,
    sweepRunScopedDbs,
    sweepWorkerDbs
} from '../src/worker-db';
import { dbOfUrl, FakeCluster, FakePgError, marker } from './support/fake-pg';

const ADMIN_URL = 'postgresql://u:p@localhost:5436/postgres';
const TPL = 'hospeda_it_tpl_0a1b2c3d';
const OTHER_TPL = 'hospeda_it_tpl_ffffffff';
const RUN = 'abc123_z9y8';
const W2 = 'hospeda_it_vert_abc123_z9y8_w2';
const NOW = new Date('2026-12-12T12:00:00.000Z');

const hoursAgo = (hours: number, template?: string) =>
    marker(new Date(NOW.getTime() - hours * 3_600_000).toISOString(), template);

function clone(cluster: FakeCluster, overrides: Partial<Parameters<typeof cloneWorkerDb>[0]> = {}) {
    return cloneWorkerDb({
        adminUrl: ADMIN_URL,
        templateName: TPL,
        suite: 'vert',
        runId: RUN,
        poolId: 2,
        clientFactory: cluster.factory,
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
        expect(result).toEqual({ dbName: W2, url: `postgresql://u:p@localhost:5436/${W2}` });
        expect(cluster.statements).toEqual([
            expect.stringMatching(/^SELECT d\.datname,/),
            `CREATE DATABASE "${W2}" TEMPLATE "${TPL}"`,
            'SELECT now() AS now',
            `COMMENT ON DATABASE "${W2}" IS '${marker(cluster.serverNow.toISOString(), TPL)}'`
        ]);
        expect(cluster.open.size).toBe(0);
        // The template itself was never connected to: only the maintenance DB was used.
        expect(new Set(cluster.calls.map((c) => c.url))).toEqual(new Set([ADMIN_URL]));
    });

    it('should go through postgres even when adminUrl names another DB, and keep its URL shape', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const result = await clone(cluster, {
            adminUrl: 'postgresql://u:p@localhost:5436/hospeda_dev?sslmode=disable'
        });
        expect(new Set(cluster.calls.map((c) => dbOfUrl(c.url)))).toEqual(new Set(['postgres']));
        expect(result.url).toBe(`postgresql://u:p@localhost:5436/${W2}?sslmode=disable`);
    });

    it('should be idempotent: an existing worker DB from the same template is reused untouched', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const first = await clone(cluster);
        cluster.calls.length = 0;
        const second = await clone(cluster);
        expect(second).toEqual(first);
        expect(cluster.statements).toEqual([expect.stringMatching(/^SELECT d\.datname,/)]);
    });

    it('should throw when the existing worker DB came from another template (reused run id)', async () => {
        // Arrange
        const cluster = new FakeCluster({
            [TPL]: { isTemplate: true },
            [W2]: { comment: hoursAgo(1, OTHER_TPL) }
        });
        // Act / Assert
        await expect(clone(cluster)).rejects.toThrow(
            new RegExp(`cloned from ${OTHER_TPL} instead of ${TPL}.*run id`)
        );
        expect(cluster.dbs.get(W2)?.comment).toBe(hoursAgo(1, OTHER_TPL));
        expect(cluster.statements.some((s) => s.startsWith('DROP'))).toBe(false);
    });

    it('should throw for an existing worker DB marked as a template (no template recorded)', async () => {
        const cluster = new FakeCluster({
            [TPL]: { isTemplate: true },
            [W2]: { comment: hoursAgo(1) }
        });
        await expect(clone(cluster)).rejects.toThrow(/cloned from \(none\)/);
    });

    it('should drop and re-clone an existing worker DB without a marker (crashed clone)', async () => {
        // Arrange
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true }, [W2]: { connections: 1 } });
        // Act
        await clone(cluster);
        // Assert
        expect(cluster.statements.slice(1, 3)).toEqual([
            `DROP DATABASE IF EXISTS "${W2}" WITH (FORCE)`,
            `CREATE DATABASE "${W2}" TEMPLATE "${TPL}"`
        ]);
        expect(cluster.dbs.get(W2)?.comment).toBe(marker(cluster.serverNow.toISOString(), TPL));
    });

    it('should treat losing a concurrent create (42P04) as success', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        cluster.beforeStatement = (sql) =>
            sql.startsWith('CREATE DATABASE') ? new FakePgError('exists', '42P04') : undefined;
        await expect(clone(cluster)).resolves.toMatchObject({ dbName: W2 });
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
        expect(cluster.dbs.has(W2)).toBe(true);
    });

    it(`should give up after ${CLONE_ATTEMPTS} attempts on a template still in use`, async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true, connections: 1 } });
        const sleep = vi.fn(async (_ms: number) => undefined);
        await expect(clone(cluster, { sleep })).rejects.toMatchObject({ code: '55006' });
        expect(sleep).toHaveBeenCalledTimes(CLONE_ATTEMPTS - 1);
        expect(cluster.open.size).toBe(0);
    });

    it('should explain a missing (possibly pruned) template', async () => {
        const cluster = new FakeCluster();
        await expect(clone(cluster)).rejects.toThrow(
            /does not exist \(never built, or pruned by test:db:prune-templates\)/
        );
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
        const c = new FakeCluster({
            // this run's DBs (fresh, one still connected)
            hospeda_it_api_abc123_z9y8_w1: { comment: hoursAgo(0, TPL), connections: 1 },
            hospeda_it_vert_abc123_z9y8_w2: { comment: hoursAgo(0, TPL) },
            hospeda_it_seed_abc123_z9y8_w3: { comment: null },
            // other runs
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7, TPL) }, // stale
            hospeda_it_sc_ffffff_bbbb_w1: { comment: hoursAgo(1, TPL) }, // fresh
            hospeda_it_sc_ffffff_cccc_w1: { comment: hoursAgo(9, TPL), connections: 2 }, // busy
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
        c.serverNow = NOW;
        return c;
    }

    const attemptedDrops = (c: FakeCluster) =>
        c.statements
            .filter((s) => s.startsWith('DROP'))
            .map((s) => /"([^"]+)"/.exec(s)?.[1])
            .sort();

    it("should drop this run's DBs and other runs' stale idle marked DBs only", async () => {
        // Arrange
        const c = cluster();
        // Act
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            runId: RUN,
            clientFactory: c.factory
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
        expect(attemptedDrops(c)).toEqual(result.dropped);
        expect(c.open.size).toBe(0);
    });

    it("with a suite, should drop only that suite's DBs of this run", async () => {
        const c = cluster();
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            runId: RUN,
            suite: 'vert',
            clientFactory: c.factory
        });
        expect(result.dropped).toEqual([
            'hospeda_it_db_ffffff_aaaa_w1',
            'hospeda_it_vert_abc123_z9y8_w2'
        ]);
        expect(c.dbs.has('hospeda_it_api_abc123_z9y8_w1')).toBe(true);
        expect(c.dbs.has('hospeda_it_seed_abc123_z9y8_w3')).toBe(true);
        expect(attemptedDrops(c)).toEqual(result.dropped);
    });

    it('should list only names under the prefix, through the postgres maintenance DB', async () => {
        const c = cluster();
        await sweepWorkerDbs({
            adminUrl: 'postgresql://u:p@localhost:5436/hospeda_dev',
            clientFactory: c.factory
        });
        expect(c.calls.find((call) => call.sql.startsWith('SELECT d.datname'))?.values).toEqual([
            'hospeda_it_'
        ]);
        expect(new Set(c.calls.map((call) => dbOfUrl(call.url)))).toEqual(new Set(['postgres']));
    });

    it('without a runId should only drop stale DBs, never a fresh one of any run', async () => {
        const c = cluster();
        const result = await sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory });
        expect(result.dropped).toEqual(['hospeda_it_db_ffffff_aaaa_w1']);
        expect(c.dbs.has('hospeda_it_vert_abc123_z9y8_w2')).toBe(true);
    });

    it('should judge age by the server clock', async () => {
        // Arrange: same DBs, the server clock is 10 days earlier, so nothing is stale.
        const c = cluster();
        c.serverNow = new Date(NOW.getTime() - 10 * 24 * 3_600_000);
        // Act
        const result = await sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory });
        // Assert
        expect(result.dropped).toEqual([]);
    });

    it('should honour staleHours', async () => {
        const c = cluster();
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            staleHours: 1,
            clientFactory: c.factory
        });
        expect(result.dropped).toEqual(['hospeda_it_db_ffffff_aaaa_w1']);
        c.serverNow = new Date(NOW.getTime() + 60_000);
        const later = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            staleHours: 1,
            clientFactory: c.factory
        });
        expect(later.dropped).toEqual(['hospeda_it_sc_ffffff_bbbb_w1']);
    });

    it('should not treat a DB exactly staleHours old as stale', async () => {
        const c = new FakeCluster({ hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(6) } });
        c.serverNow = NOW;
        const result = await sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory });
        expect(result.dropped).toEqual([]);
    });

    it('should skip a stale DB that gained a connection before the drop (55006)', async () => {
        const c = new FakeCluster({
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) },
            hospeda_it_db_ffffff_bbbb_w1: { comment: hoursAgo(7) }
        });
        c.serverNow = NOW;
        c.beforeStatement = (sql) =>
            sql.includes('aaaa') && sql.startsWith('DROP')
                ? new FakePgError('being accessed', '55006')
                : undefined;
        const result = await sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory });
        expect(result.dropped).toEqual(['hospeda_it_db_ffffff_bbbb_w1']);
    });

    it('should attempt every DB and throw one aggregated error at the end', async () => {
        // Arrange: the first own-run drop and one stale drop fail; the rest must still go.
        const c = cluster();
        c.beforeStatement = (sql) => {
            if (sql.startsWith('DROP') && sql.includes('api_abc123')) {
                return new FakePgError('cannot drop a template database', '42809');
            }
            if (sql.startsWith('DROP') && sql.includes('ffffff_aaaa')) {
                return new FakePgError('permission denied', '42501');
            }
            return undefined;
        };
        // Act
        const error = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            runId: RUN,
            clientFactory: c.factory
        }).catch((caught: unknown) => caught);
        // Assert
        if (!(error instanceof AggregateError)) throw new Error('expected an AggregateError');
        expect(error.errors.map((e) => sqlStateOf(e))).toEqual(['42809', '42501']);
        expect(error.message).toMatch(
            /could not drop hospeda_it_api_abc123_z9y8_w1, hospeda_it_db_ffffff_aaaa_w1/
        );
        expect(c.dbs.has('hospeda_it_vert_abc123_z9y8_w2')).toBe(false);
        expect(c.dbs.has('hospeda_it_seed_abc123_z9y8_w3')).toBe(false);
        expect(c.open.size).toBe(0);
    });

    it('should respect a prefix override and ignore the default namespace', async () => {
        const c = new FakeCluster({
            mine_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) },
            hospeda_it_db_ffffff_aaaa_w1: { comment: hoursAgo(7) }
        });
        c.serverNow = NOW;
        const result = await sweepWorkerDbs({
            adminUrl: ADMIN_URL,
            prefix: 'mine_it',
            clientFactory: c.factory
        });
        expect(result.dropped).toEqual(['mine_it_db_ffffff_aaaa_w1']);
        expect(c.dbs.has('hospeda_it_db_ffffff_aaaa_w1')).toBe(true);
    });

    it.each([
        ['a malformed runId', { runId: 'nope' }],
        ['an unknown suite', { suite: 'web' as 'api' }],
        ['staleHours below 1', { staleHours: 0.5 }],
        ['a non-positive staleHours', { staleHours: 0 }]
    ])('should reject %s before connecting', async (_label, overrides) => {
        const c = cluster();
        await expect(
            sweepWorkerDbs({ adminUrl: ADMIN_URL, clientFactory: c.factory, ...overrides })
        ).rejects.toThrow();
        expect(c.calls).toEqual([]);
    });
});

describe('dropPinnedDb', () => {
    it('should drop a pinned DB in the namespace WITH (FORCE)', async () => {
        const cluster = new FakeCluster({
            hospeda_it_pin: { connections: 3, comment: hoursAgo(1, TPL) }
        });
        const out = await dropPinnedDb({
            adminUrl: ADMIN_URL,
            dbName: 'hospeda_it_pin',
            clientFactory: cluster.factory
        });
        expect(out).toEqual({ dropped: true });
        expect(cluster.statements).toContain(
            'DROP DATABASE IF EXISTS "hospeda_it_pin" WITH (FORCE)'
        );
    });

    it.each([
        'hospeda_dev',
        'hospeda_it_tpl_0a1b2c3d',
        W2
    ])('should refuse "%s" without connecting', async (name) => {
        const cluster = new FakeCluster({ [name]: {} });
        await expect(
            dropPinnedDb({ adminUrl: ADMIN_URL, dbName: name, clientFactory: cluster.factory })
        ).rejects.toThrow(/pinned database name/);
        expect(cluster.calls).toHaveLength(0);
    });
});

describe('dropPinnedDb on a database this package did not create', () => {
    it('should refuse to drop an unmarked pinned DB, touching nothing', async () => {
        const cluster = new FakeCluster({ hospeda_it_pin: {} });
        await expect(
            dropPinnedDb({
                adminUrl: ADMIN_URL,
                dbName: 'hospeda_it_pin',
                clientFactory: cluster.factory
            })
        ).rejects.toThrow(/refusing to drop "hospeda_it_pin".*no @repo\/test-db creation marker/);
        expect(cluster.dbs.has('hospeda_it_pin')).toBe(true);
        expect(cluster.statements.some((sql) => sql.startsWith('DROP'))).toBe(false);
    });

    it('should report nothing when the pinned DB does not exist', async () => {
        const cluster = new FakeCluster();
        await expect(
            dropPinnedDb({
                adminUrl: ADMIN_URL,
                dbName: 'hospeda_it_pin',
                clientFactory: cluster.factory
            })
        ).resolves.toEqual({ dropped: false });
    });
});

describe('cloneWorkerDb with a pinned name', () => {
    it('should refuse an unmarked DB under the pinned name instead of dropping it', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true }, hospeda_it_pin: {} });
        await expect(clone(cluster, { dbName: 'hospeda_it_pin', poolId: 1 })).rejects.toThrow(
            /refusing to drop "hospeda_it_pin"/
        );
        expect(cluster.dbs.has('hospeda_it_pin')).toBe(true);
        expect(cluster.statements.some((sql) => sql.startsWith('DROP'))).toBe(false);
    });

    it('should still re-clone an unmarked DB under a DERIVED worker name (a crashed clone)', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true }, [W2]: {} });
        await clone(cluster);
        expect(cluster.statements).toContain(`DROP DATABASE IF EXISTS "${W2}" WITH (FORCE)`);
    });
});

describe('sweepRunScopedDbs', () => {
    const mine = [`hospeda_it_hos2037_pub_${RUN}`, `hospeda_it_seed_cli_unknown_flag_${RUN}`];
    const untouched = [
        TPL,
        `${TPL}__building`,
        `hospeda_it_hos2037_pub_ffffff_0000`,
        W2,
        'hospeda_it_vert_ffffff_0000_w1',
        `hospeda_dev_${RUN}`,
        `hospeda_it_tpl_x_${RUN}`
    ];

    it("should drop this run's run-scoped DBs WITH (FORCE), and nothing else", async () => {
        const cluster = new FakeCluster({
            [mine[0] as string]: { connections: 2 },
            [mine[1] as string]: {},
            ...Object.fromEntries(untouched.map((name) => [name, { isTemplate: name === TPL }]))
        });
        const out = await sweepRunScopedDbs({
            adminUrl: ADMIN_URL,
            runId: RUN,
            clientFactory: cluster.factory
        });
        expect(out.dropped).toEqual([...mine].sort());
        expect([...cluster.dbs.keys()].sort()).toEqual([...untouched].sort());
        for (const name of mine) {
            expect(cluster.statements).toContain(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        }
    });

    it('should attempt every DB and throw one AggregateError', async () => {
        const cluster = new FakeCluster(Object.fromEntries(mine.map((name) => [name, {}])));
        cluster.beforeStatement = (sql) =>
            sql.includes(mine[0] as string) && sql.startsWith('DROP')
                ? new FakePgError('boom', 'XX000')
                : undefined;
        await expect(
            sweepRunScopedDbs({ adminUrl: ADMIN_URL, runId: RUN, clientFactory: cluster.factory })
        ).rejects.toBeInstanceOf(AggregateError);
        expect(cluster.dbs.has(mine[1] as string)).toBe(false);
    });
});
