import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_ADMIN_URL, main } from '../src/cli';
import { computeMigrationHash } from '../src/migration-hash';
import { FakeCluster, marker } from './support/fake-pg';
import { BASE_MIGRATIONS, makeMigrationsDir } from './support/migrations-dir';

let migrations: ReturnType<typeof makeMigrationsDir>;
beforeEach(() => {
    migrations = makeMigrationsDir(BASE_MIGRATIONS);
});
afterEach(() => migrations.cleanup());

function invoke(input: {
    readonly argv: readonly string[];
    readonly env?: Record<string, string | undefined>;
    readonly cluster: FakeCluster;
}) {
    const lines: string[] = [];
    const runMigrations = vi.fn(async (_url: string) => undefined);
    const result = main({
        argv: input.argv,
        env: input.env ?? {},
        print: (line) => lines.push(line),
        clientFactory: input.cluster.factory,
        runMigrations,
        migrationsDir: migrations.dir
    });
    return { result, lines, runMigrations };
}

describe('cli main', () => {
    it('ensure-template should build then report "template reused" on the second run', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const tpl = `hospeda_it_tpl_${computeMigrationHash({ migrationsDir: migrations.dir }).hash8}`;
        // Act
        const first = invoke({ argv: ['ensure-template'], cluster });
        const firstResult = await first.result;
        const second = invoke({ argv: ['ensure-template'], cluster });
        // Assert
        expect(firstResult).toEqual({ exitCode: 0 });
        expect(first.lines).toEqual([`template built: ${tpl}`]);
        await expect(second.result).resolves.toEqual({ exitCode: 0 });
        expect(second.lines).toEqual([`template reused: ${tpl}`]);
    });

    it('should default the admin URL to the local docker Postgres', async () => {
        const cluster = new FakeCluster();
        await invoke({ argv: ['sweep'], cluster }).result;
        expect(cluster.calls[0]?.url).toBe(LOCAL_ADMIN_URL);
    });

    it('should derive the admin URL from HOSPEDA_TEST_DATABASE_URL', async () => {
        const cluster = new FakeCluster();
        await invoke({
            argv: ['sweep'],
            env: { HOSPEDA_TEST_DATABASE_URL: 'postgresql://ci:ci@db:5432/hospeda_test' },
            cluster
        }).result;
        expect(cluster.calls[0]?.url).toBe('postgresql://ci:ci@db:5432/postgres');
    });

    it('--admin-url should win over the environment', async () => {
        const cluster = new FakeCluster();
        await invoke({
            argv: ['sweep', '--admin-url=postgresql://x:y@h:1/postgres'],
            env: { HOSPEDA_TEST_DATABASE_URL: 'postgresql://ci:ci@db:5432/hospeda_test' },
            cluster
        }).result;
        expect(cluster.calls[0]?.url).toBe('postgresql://x:y@h:1/postgres');
    });

    it('sweep should pass run id, stale hours and the prefix override', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const old = marker(new Date(cluster.serverNow.getTime() - 2 * 3_600_000).toISOString());
        cluster.addDb('mine_it_db_abc123_z9y8_w1');
        cluster.addDb('mine_it_db_ffffff_aaaa_w1', { comment: old });
        cluster.addDb('hospeda_it_db_ffffff_aaaa_w1', { comment: old });
        // Act
        const { result, lines } = invoke({
            argv: ['sweep', '--run-id=abc123_z9y8', '--stale-hours=1'],
            env: { HOSPEDA_TEST_DB_PREFIX: 'mine_it' },
            cluster
        });
        // Assert
        await expect(result).resolves.toEqual({ exitCode: 0 });
        expect(lines).toEqual([
            'worker databases dropped: mine_it_db_abc123_z9y8_w1, mine_it_db_ffffff_aaaa_w1'
        ]);
        expect(cluster.dbs.has('hospeda_it_db_ffffff_aaaa_w1')).toBe(true);
    });

    it('sweep --suite should narrow the own-run drop', async () => {
        const cluster = new FakeCluster({
            hospeda_it_db_abc123_z9y8_w1: {},
            hospeda_it_api_abc123_z9y8_w1: {}
        });
        const { result, lines } = invoke({
            argv: ['sweep', '--run-id=abc123_z9y8', '--suite=api'],
            cluster
        });
        await expect(result).resolves.toEqual({ exitCode: 0 });
        expect(lines).toEqual(['worker databases dropped: hospeda_it_api_abc123_z9y8_w1']);
        expect(cluster.dbs.has('hospeda_it_db_abc123_z9y8_w1')).toBe(true);
    });

    it('prune-templates should honour --keep', async () => {
        const at = (d: number) => marker(`2026-12-0${d}T00:00:00.000Z`);
        const cluster = new FakeCluster({
            hospeda_it_tpl_00000001: { isTemplate: true, comment: at(1) },
            hospeda_it_tpl_00000002: { isTemplate: true, comment: at(2) }
        });
        const { result, lines } = invoke({ argv: ['prune-templates', '--keep=1'], cluster });
        await expect(result).resolves.toEqual({ exitCode: 0 });
        expect(lines).toEqual([
            'templates kept: hospeda_it_tpl_00000002',
            'templates dropped: hospeda_it_tpl_00000001'
        ]);
    });

    it('prune-templates should print (none) when there is nothing to report', async () => {
        const { result, lines } = invoke({ argv: ['prune-templates'], cluster: new FakeCluster() });
        await expect(result).resolves.toEqual({ exitCode: 0 });
        expect(lines).toEqual(['templates kept: (none)', 'templates dropped: (none)']);
    });

    it.each([
        [['nope'], /^usage:/],
        [[], /^usage:/],
        [['sweep', '--bogus'], /unknown argument/],
        [['sweep', '--stale-hours=abc'], /must be a number/],
        [['sweep', '--run-id=BAD'], /failed/],
        [['sweep', '--suite=web'], /failed/],
        [['sweep', '--stale-hours=0.5'], /failed/]
    ])('should exit 1 for %j', async (argv, message) => {
        const { result, lines } = invoke({ argv, cluster: new FakeCluster() });
        await expect(result).resolves.toEqual({ exitCode: 1 });
        expect(lines.join('\n')).toMatch(message);
    });

    it('should print the cause of a failed template build', async () => {
        const lines: string[] = [];
        const result = await main({
            argv: ['ensure-template'],
            env: {},
            print: (line) => lines.push(line),
            clientFactory: new FakeCluster().factory,
            runMigrations: async () => {
                throw new Error('migration 0042 exploded');
            },
            migrationsDir: migrations.dir
        });
        expect(result).toEqual({ exitCode: 1 });
        expect(lines[0]).toMatch(
            /building template .* failed <- caused by: migration 0042 exploded/
        );
    });

    it('should exit 1 on an invalid HOSPEDA_TEST_DB_PREFIX', async () => {
        const { result, lines } = invoke({
            argv: ['sweep'],
            env: { HOSPEDA_TEST_DB_PREFIX: 'BAD' },
            cluster: new FakeCluster()
        });
        await expect(result).resolves.toEqual({ exitCode: 1 });
        expect(lines[0]).toMatch(/HOSPEDA_TEST_DB_PREFIX/);
    });
});
