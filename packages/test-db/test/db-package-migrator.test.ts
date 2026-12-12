import { describe, expect, it, vi } from 'vitest';
import {
    createDbPackageMigrator,
    type ExecCommand,
    REQUIRED_EXTENSIONS
} from '../src/db-package-migrator';
import { FakeCluster } from './support/fake-pg';

const DB_URL = 'postgresql://u:p@localhost:5436/hospeda_it_tpl_0a1b2c3d__building';

describe('createDbPackageMigrator', () => {
    it('should install extensions, run drizzle-kit migrate, then the extras, in order', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const order: string[] = [];
        const exec = vi.fn<ExecCommand>(async (input) => {
            order.push(`${input.file} ${input.args.join(' ')}`);
        });
        cluster.beforeStatement = (sql) => {
            order.push(sql);
            return undefined;
        };
        const { runMigrations } = createDbPackageMigrator({
            dbPackageDir: '/repo/packages/db',
            env: { PATH: '/bin', HOSPEDA_DATABASE_URL: 'postgresql://wrong/db' },
            exec,
            clientFactory: cluster.factory
        });
        // Act
        await runMigrations(DB_URL);
        // Assert
        expect(order).toEqual([
            ...REQUIRED_EXTENSIONS.map((ext) => `CREATE EXTENSION IF NOT EXISTS "${ext}"`),
            'pnpm run drizzle-kit migrate --config drizzle.config.ts',
            `node /repo/packages/db/scripts/apply-postgres-extras.mjs ${DB_URL}`
        ]);
        expect(exec.mock.calls[0]?.[0]).toMatchObject({
            cwd: '/repo/packages/db',
            env: { PATH: '/bin', HOSPEDA_DATABASE_URL: DB_URL }
        });
        expect(cluster.calls[0]?.url).toBe(DB_URL);
        expect(cluster.open.size).toBe(0);
    });

    it('should stop at the first failing command', async () => {
        const cluster = new FakeCluster();
        const exec = vi.fn<ExecCommand>(async () => {
            throw new Error('drizzle-kit exited 1');
        });
        const { runMigrations } = createDbPackageMigrator({
            dbPackageDir: '/repo/packages/db',
            env: {},
            exec,
            clientFactory: cluster.factory
        });
        await expect(runMigrations(DB_URL)).rejects.toThrow('drizzle-kit exited 1');
        expect(exec).toHaveBeenCalledTimes(1);
    });

    it('should accept the real process environment object (regression: zod rejected it)', async () => {
        // Arrange: the CLI passes the live environment, which is not a plain object.
        const exec = vi.fn<ExecCommand>(async () => undefined);
        // Act
        const { runMigrations } = createDbPackageMigrator({
            dbPackageDir: '/repo/packages/db',
            env: process.env,
            exec,
            clientFactory: new FakeCluster().factory
        });
        await runMigrations(DB_URL);
        // Assert
        expect(exec.mock.calls[0]?.[0].env.HOSPEDA_DATABASE_URL).toBe(DB_URL);
    });

    it('should reject a non-postgres URL', async () => {
        const { runMigrations } = createDbPackageMigrator({
            dbPackageDir: '/repo/packages/db',
            env: {},
            exec: async () => undefined,
            clientFactory: new FakeCluster().factory
        });
        await expect(runMigrations('mysql://x/y')).rejects.toThrow(/postgres/);
    });
});
