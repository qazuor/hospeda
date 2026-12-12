import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureTemplate } from '../src/template';
import { FakeCluster } from './support/fake-pg';
import { BASE_MIGRATIONS, makeMigrationsDir } from './support/migrations-dir';

const recipe = vi.hoisted(() => ({
    runMigrations: vi.fn(async (_url: string) => undefined),
    inputs: [] as unknown[]
}));

// Partial mock: only the recipe factory is replaced; every other export stays real.
vi.mock('../src/db-package-migrator', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/db-package-migrator')>()),
    createDbPackageMigrator: (input: unknown) => {
        recipe.inputs.push(input);
        return { runMigrations: recipe.runMigrations };
    }
}));

const migrations = makeMigrationsDir(BASE_MIGRATIONS);
afterEach(() => {
    recipe.inputs.length = 0;
    recipe.runMigrations.mockClear();
});

describe('ensureTemplate default recipe', () => {
    it('should use createDbPackageMigrator for the packages/db that owns migrationsDir', async () => {
        // Arrange
        const cluster = new FakeCluster();
        const env = { PATH: '/bin' };
        // Act
        const result = await ensureTemplate({
            adminUrl: 'postgresql://u:p@localhost:5436/postgres',
            migrationsDir: migrations.dir,
            env,
            clientFactory: cluster.factory
        });
        // Assert
        expect(result.created).toBe(true);
        expect(recipe.inputs).toEqual([{ dbPackageDir: migrations.root, env }]);
        expect(recipe.runMigrations).toHaveBeenCalledTimes(1);
        migrations.cleanup();
    });
});
