import { describe, expect, it } from 'vitest';
import { SUITE_ENV } from '../src/suite-setup';
import { setupWorkerDb } from '../src/worker-setup';
import { FakeCluster, marker } from './support/fake-pg';

const ADMIN_URL = 'postgresql://u:p@db.test:5436/postgres';
const TPL = 'hospeda_it_tpl_0a1b2c3d';
const RUN = 'abc123_z9y8';

const exported = (overrides: Record<string, string | undefined> = {}) => ({
    [SUITE_ENV.runId]: RUN,
    [SUITE_ENV.suite]: 'vert',
    [SUITE_ENV.template]: TPL,
    [SUITE_ENV.adminUrl]: ADMIN_URL,
    [SUITE_ENV.pinnedName]: '',
    VITEST_POOL_ID: '2',
    // What the workflow or the shell left there: must be overwritten.
    HOSPEDA_DATABASE_URL: 'postgresql://u:p@prod.example:5432/hospeda',
    HOSPEDA_TEST_DATABASE_URL: 'postgresql://u:p@db.test:5436/postgres',
    ...overrides
});

describe('setupWorkerDb', () => {
    it('should clone the worker DB and point both database URLs at it', async () => {
        // Arrange
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        // Act
        const out = await setupWorkerDb({ env: exported(), clientFactory: cluster.factory });
        // Assert
        const url = `postgresql://u:p@db.test:5436/hospeda_it_vert_${RUN}_w2`;
        expect(out).toEqual({
            dbName: `hospeda_it_vert_${RUN}_w2`,
            url,
            exports: { HOSPEDA_DATABASE_URL: url, HOSPEDA_TEST_DATABASE_URL: url }
        });
        expect(cluster.dbs.get(out.dbName)?.comment).toBe(
            marker(cluster.serverNow.toISOString(), TPL)
        );
    });

    it('should default to pool 1 when VITEST_POOL_ID is absent', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const out = await setupWorkerDb({
            env: exported({ VITEST_POOL_ID: undefined }),
            clientFactory: cluster.factory
        });
        expect(out.dbName).toBe(`hospeda_it_vert_${RUN}_w1`);
    });

    it('should be idempotent across test files of the same worker', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const first = await setupWorkerDb({ env: exported(), clientFactory: cluster.factory });
        const second = await setupWorkerDb({
            env: { ...exported(), ...first.exports },
            clientFactory: cluster.factory
        });
        expect(second).toEqual(first);
        expect(cluster.statements.filter((s) => s.startsWith('CREATE DATABASE'))).toHaveLength(1);
    });

    it('should set the extras flag for the db suite only', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const db = await setupWorkerDb({
            env: exported({ [SUITE_ENV.suite]: 'db' }),
            clientFactory: cluster.factory
        });
        expect(db.exports.HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED).toBe('1');
        for (const suite of ['api', 'sc', 'seed', 'vert']) {
            const other = await setupWorkerDb({
                env: exported({ [SUITE_ENV.suite]: suite }),
                clientFactory: cluster.factory
            });
            expect(other.exports.HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED).toBeUndefined();
        }
    });

    it('should rewrite the Redis URL to the worker logical DB for the api suite only', async () => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        const api = await setupWorkerDb({
            env: exported({ [SUITE_ENV.suite]: 'api', HOSPEDA_TEST_REDIS_URL: 'redis://r:6380' }),
            clientFactory: cluster.factory
        });
        expect(api.exports.HOSPEDA_TEST_REDIS_URL).toBe('redis://r:6380/2');
        const vert = await setupWorkerDb({
            env: exported({ HOSPEDA_TEST_REDIS_URL: 'redis://r:6380' }),
            clientFactory: cluster.factory
        });
        expect(vert.exports.HOSPEDA_TEST_REDIS_URL).toBeUndefined();
        const noRedis = await setupWorkerDb({
            env: exported({ [SUITE_ENV.suite]: 'api' }),
            clientFactory: cluster.factory
        });
        expect(noRedis.exports.HOSPEDA_TEST_REDIS_URL).toBeUndefined();
    });

    it.each([
        SUITE_ENV.runId,
        SUITE_ENV.suite,
        SUITE_ENV.template,
        SUITE_ENV.adminUrl
    ])('should throw, touching no database, when the globalSetup did not export %s', async (name) => {
        const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
        await expect(
            setupWorkerDb({ env: exported({ [name]: undefined }), clientFactory: cluster.factory })
        ).rejects.toThrow(new RegExp(`${name} is not set`));
        expect(cluster.calls).toHaveLength(0);
    });

    describe('legacy pinned name', () => {
        it('should clone into the pinned name for worker 1', async () => {
            const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
            const out = await setupWorkerDb({
                env: exported({ [SUITE_ENV.pinnedName]: 'hospeda_it_pin', VITEST_POOL_ID: '1' }),
                clientFactory: cluster.factory
            });
            expect(out.dbName).toBe('hospeda_it_pin');
            expect(out.exports.HOSPEDA_DATABASE_URL).toBe(
                'postgresql://u:p@db.test:5436/hospeda_it_pin'
            );
        });

        it('should throw for any worker other than the first', async () => {
            const cluster = new FakeCluster({ [TPL]: { isTemplate: true } });
            await expect(
                setupWorkerDb({
                    env: exported({ [SUITE_ENV.pinnedName]: 'hospeda_it_pin' }),
                    clientFactory: cluster.factory
                })
            ).rejects.toThrow(/only valid with 1 worker; worker 2/);
            expect(cluster.calls).toHaveLength(0);
        });

        it('should refuse a pinned name outside the namespace', async () => {
            const cluster = new FakeCluster({ [TPL]: { isTemplate: true }, hospeda_dev: {} });
            await expect(
                setupWorkerDb({
                    env: exported({ [SUITE_ENV.pinnedName]: 'hospeda_dev', VITEST_POOL_ID: '1' }),
                    clientFactory: cluster.factory
                })
            ).rejects.toThrow(/pinned database name/);
            expect(cluster.dbs.get('hospeda_dev')).toBeDefined();
        });
    });
});
