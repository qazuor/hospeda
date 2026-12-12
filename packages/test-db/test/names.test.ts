import { describe, expect, it } from 'vitest';
import {
    assertDbName,
    buildingTemplatePattern,
    createRunId,
    resolveDbPrefix,
    runScopedDbName,
    runScopedDbPattern,
    templateDbName,
    templatePattern,
    withDatabase,
    workerDbName,
    workerDbPattern
} from '../src/names';

describe('assertDbName', () => {
    it.each(['hospeda_it_tpl_0a1b2c3d', '_x', 'a'.repeat(63)])('should accept %s', (name) => {
        expect(assertDbName(name)).toBe(name);
    });

    it.each([
        ['empty', ''],
        ['uppercase', 'Hospeda_it'],
        ['leading digit', '1abc'],
        ['quote', 'a"; DROP DATABASE postgres; --'],
        ['hyphen', 'hospeda-it'],
        ['64 characters', 'a'.repeat(64)]
    ])('should reject %s', (_label, name) => {
        expect(() => assertDbName(name)).toThrow(/invalid database name/);
    });
});

describe('resolveDbPrefix', () => {
    it('should default to hospeda_it when unset or empty', () => {
        expect(resolveDbPrefix({ env: {} }).prefix).toBe('hospeda_it');
        expect(resolveDbPrefix({ env: { HOSPEDA_TEST_DB_PREFIX: '' } }).prefix).toBe('hospeda_it');
    });

    it('should honour a valid override', () => {
        expect(resolveDbPrefix({ env: { HOSPEDA_TEST_DB_PREFIX: 'mine_it' } }).prefix).toBe(
            'mine_it'
        );
        for (const prefix of ['hospeda_it_smoke', 'it', 'it_ci']) {
            expect(resolveDbPrefix({ env: { HOSPEDA_TEST_DB_PREFIX: prefix } }).prefix).toBe(
                prefix
            );
        }
    });

    it.each([
        'Bad',
        'x-y',
        'trailing_',
        'a'.repeat(21),
        '9abc',
        // Would put dev, template or worktree databases in the namespace.
        'hospeda',
        'hospeda_dev',
        'hospeda_template',
        'worktree',
        'hospeda_itx',
        'hospedait'
    ])('should throw naming the variable for %s', (value) => {
        expect(() => resolveDbPrefix({ env: { HOSPEDA_TEST_DB_PREFIX: value } })).toThrow(
            /HOSPEDA_TEST_DB_PREFIX/
        );
    });
});

describe('templateDbName', () => {
    it('should build <prefix>_tpl_<hash8>', () => {
        expect(templateDbName({ prefix: 'hospeda_it', hash8: '0a1b2c3d' })).toBe(
            'hospeda_it_tpl_0a1b2c3d'
        );
    });

    it('should reject a malformed hash', () => {
        expect(() => templateDbName({ prefix: 'hospeda_it', hash8: 'XYZ' })).toThrow(/hash/);
    });
});

describe('workerDbName', () => {
    it('should build <prefix>_<suite>_<runId>_w<poolId> within 40 characters', () => {
        const name = workerDbName({
            prefix: 'hospeda_it',
            suite: 'seed',
            runId: 'abc123_z9y8',
            poolId: 12
        });
        expect(name).toBe('hospeda_it_seed_abc123_z9y8_w12');
        expect(name.length).toBeLessThanOrEqual(40);
    });
});

describe('name patterns', () => {
    const worker = workerDbPattern('hospeda_it');

    it.each([
        'hospeda_it_api_abc123_z9y8_w1',
        'hospeda_it_db_abc123_z9y8_w2',
        'hospeda_it_sc_abc123_z9y8_w3',
        'hospeda_it_seed_abc123_z9y8_w10',
        'hospeda_it_vert_abc123_z9y8_w99'
    ])('worker pattern should match %s', (name) => {
        expect(worker.test(name)).toBe(true);
    });

    it.each([
        'hospeda_it_tpl_0a1b2c3d',
        'hospeda_it_tpl_0a1b2c3d__building',
        'hospeda_dev',
        'postgres',
        'hospeda_verticals_integration_test',
        'hospeda_it_api_abc123_z9y8_w0',
        'hospeda_it_api_abc123_z9y8_w100',
        'hospeda_it_xyz_abc123_z9y8_w1',
        'hospeda_it_api_abc123_z9y8_w1_extra',
        'x_hospeda_it_api_abc123_z9y8_w1',
        'other_it_api_abc123_z9y8_w1'
    ])('worker pattern should not match %s', (name) => {
        expect(worker.test(name)).toBe(false);
    });

    it('template patterns should separate finished from building templates', () => {
        expect(templatePattern('hospeda_it').test('hospeda_it_tpl_0a1b2c3d')).toBe(true);
        expect(templatePattern('hospeda_it').test('hospeda_it_tpl_0a1b2c3d__building')).toBe(false);
        expect(
            buildingTemplatePattern('hospeda_it').test('hospeda_it_tpl_0a1b2c3d__building')
        ).toBe(true);
        expect(buildingTemplatePattern('hospeda_it').test('hospeda_it_tpl_0a1b2c3d')).toBe(false);
    });
});

describe('withDatabase', () => {
    it('should replace only the database path', () => {
        expect(
            withDatabase({
                url: 'postgresql://u:p@localhost:5436/postgres?sslmode=disable',
                dbName: 'hospeda_it_db_abc123_z9y8_w1'
            })
        ).toBe('postgresql://u:p@localhost:5436/hospeda_it_db_abc123_z9y8_w1?sslmode=disable');
    });
});

describe('createRunId', () => {
    it('should derive wt6 from the worktree root and run4 from the random source', () => {
        // Arrange
        const random = () => Uint8Array.from([0, 35, 36, 71]);
        // Act
        const a = createRunId({ worktreeRoot: '/repo/a', random }).runId;
        const b = createRunId({ worktreeRoot: '/repo/b', random }).runId;
        // Assert
        expect(a).toMatch(/^[0-9a-f]{6}_0z0z$/);
        expect(a.slice(0, 6)).not.toBe(b.slice(0, 6));
        expect(createRunId({ worktreeRoot: '/repo/a', random }).runId).toBe(a);
    });

    it('should produce a valid id with the default random source', () => {
        expect(createRunId({ worktreeRoot: '/repo' }).runId).toMatch(/^[0-9a-f]{6}_[0-9a-z]{4}$/);
    });
});

describe('runScopedDbName', () => {
    const env = { HOSPEDA_TEST_RUN_ID: 'abc123_z9y8' };

    it('should namespace the base with the prefix and the run id', () => {
        expect(runScopedDbName({ base: 'hos2037_pub', env })).toBe(
            'hospeda_it_hos2037_pub_abc123_z9y8'
        );
        expect(
            runScopedDbName({ base: 'x', env: { ...env, HOSPEDA_TEST_DB_PREFIX: 'mine_it' } })
        ).toBe('mine_it_x_abc123_z9y8');
    });

    it('should never produce a worker or template name', () => {
        const name = runScopedDbName({ base: 'vert', env });
        expect(workerDbPattern('hospeda_it').test(name)).toBe(false);
        expect(templatePattern('hospeda_it').test(name)).toBe(false);
    });

    it.each([
        undefined,
        '',
        'not-a-run-id'
    ])('should throw when HOSPEDA_TEST_RUN_ID is %s', (runId) => {
        expect(() => runScopedDbName({ base: 'x', env: { HOSPEDA_TEST_RUN_ID: runId } })).toThrow(
            /HOSPEDA_TEST_RUN_ID/
        );
    });

    it.each(['', 'Upper', 'a-b', 'a'.repeat(28)])('should reject the base "%s"', (base) => {
        expect(() => runScopedDbName({ base, env })).toThrow();
    });
});

describe('runScopedDbPattern', () => {
    const pattern = runScopedDbPattern({ prefix: 'hospeda_it', runId: 'abc123_z9y8' });

    it("should match this run's run-scoped names", () => {
        expect(pattern.test('hospeda_it_hos2037_pub_abc123_z9y8')).toBe(true);
        expect(
            pattern.test(
                runScopedDbName({ base: 'x', env: { HOSPEDA_TEST_RUN_ID: 'abc123_z9y8' } })
            )
        ).toBe(true);
    });

    it.each([
        ['another run id', 'hospeda_it_hos2037_pub_ffffff_0000'],
        ['a template', 'hospeda_it_tpl_0a1b2c3d'],
        ['a template-looking scoped name', 'hospeda_it_tpl_x_abc123_z9y8'],
        ['a building template', 'hospeda_it_tpl_0a1b2c3d__building'],
        ['a worker of another run', 'hospeda_it_vert_ffffff_0000_w1'],
        ['a worker of this run', 'hospeda_it_vert_abc123_z9y8_w1'],
        ['another namespace', 'hospeda_dev_abc123_z9y8'],
        ['a bare prefix + run id', 'hospeda_it_abc123_z9y8'],
        ['a suffix after the run id', 'hospeda_it_x_abc123_z9y8_more'],
        ['a name with the namespace inside it', 'mine_hospeda_it_x_abc123_z9y8']
    ])('should not match %s', (_label, name) => {
        expect(pattern.test(name)).toBe(false);
    });
});
