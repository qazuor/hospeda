/**
 * @fileoverview Tests for the flake-hunt request validation (HOS-2803, T-2.9). The
 * dispatch inputs and the push request file are untrusted text, so every rejection
 * path is covered, plus the real workspace list, the real turbo task env, and the
 * matrix the validation emits.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    ALLOWED_TASKS,
    listWorkspaces,
    MAX_REPEAT,
    parseRequestFile,
    type RawFlakeHuntInputs,
    REQUEST_FILE,
    readTurboTaskEnv,
    type TurboTaskEnv,
    toOutputLines,
    validateFlakeHuntInputs,
    type Workspace
} from '../ci/flake-hunt-inputs.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
// biome-ignore lint/suspicious/noTemplateCurlyInString: a package.json script under test, not a template
const SCRIPT = 'vitest run ${VITEST_SHARD:+--shard=$VITEST_SHARD} $VITEST_ARGS';
const WORKSPACES: readonly Workspace[] = [
    {
        name: 'hospeda-api',
        dir: 'apps/api',
        scripts: {
            test: `${SCRIPT} --passWithNoTests`,
            'test:integration': `${SCRIPT} --config vitest.config.integration.ts`,
            'test:watch': 'vitest'
        }
    },
    { name: '@repo/no-args', dir: 'packages/no-args', scripts: { test: 'vitest run' } },
    { name: '@repo/no-env', dir: 'packages/no-env', scripts: { test: SCRIPT } }
];
const TURBO: TurboTaskEnv = {
    test: ['VITEST_SHARD', 'VITEST_ARGS'],
    'test:integration': ['HOSPEDA_TEST_DATABASE_URL', 'VITEST_ARGS'],
    '@repo/no-env#test': ['VITEST_SHARD']
};

/** Validates with the fake workspace list and turbo env. */
function validate(raw: RawFlakeHuntInputs) {
    return validateFlakeHuntInputs({
        raw: { package: 'hospeda-api', ...raw },
        workspaces: WORKSPACES,
        turboTaskEnv: TURBO
    });
}

/** Returns the errors of a rejected validation (fails the test when it was accepted). */
function errorsOf(raw: RawFlakeHuntInputs): string {
    const result = validate(raw);
    if (result.ok) throw new Error('expected the inputs to be rejected');
    return result.errors.join('\n');
}

describe('validateFlakeHuntInputs', () => {
    it('accepts the T-2.1 request and emits a 50-attempt matrix', () => {
        const result = validate({
            task: 'test:integration',
            files: '  purge-on-request-route   test/other.test.ts ',
            repeat: '50',
            retry: '0',
            shuffle: 'false',
            withPostgres: 'true'
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).toMatchObject({
            package: 'hospeda-api',
            packageDir: 'apps/api',
            task: 'test:integration',
            files: 'purge-on-request-route test/other.test.ts',
            repeat: 50,
            retry: 0,
            shuffle: false,
            withPostgres: true
        });
        const matrix = JSON.parse(result.value.matrix) as { attempt: number[] };
        expect(matrix.attempt).toHaveLength(50);
        expect(matrix.attempt[0]).toBe(1);
        expect(matrix.attempt[49]).toBe(50);
    });

    it.each([
        undefined,
        '',
        '  '
    ])('defaults task to test (given %j), repeat to 20, retry to 0, booleans to false', (task) => {
        const result = validate({ task });
        expect(result.ok && result.value).toMatchObject({
            task: 'test',
            repeat: 20,
            retry: 0,
            shuffle: false,
            withPostgres: false,
            files: ''
        });
    });

    it('rejects a package that is not a workspace, naming the known ones', () => {
        const errors = errorsOf({ package: 'hospeda-api; rm -rf /' });
        expect(errors).toContain('is not a workspace package');
        expect(errors).toContain('@repo/no-args, @repo/no-env, hospeda-api');
    });

    it('allows exactly the two CI test legs (widening it is a reviewed change)', () => {
        expect(ALLOWED_TASKS).toEqual(['test', 'test:integration']);
    });

    it.each([
        'test:watch',
        'test:coverage',
        'build',
        'lint',
        'test;id'
    ])('rejects a task outside the allowlist (%j)', (task) => {
        expect(errorsOf({ task })).toContain('must be one of test, test:integration');
    });

    it('rejects a task the package has no script for', () => {
        const raw = { package: '@repo/no-args', task: 'test:integration', withPostgres: 'true' };
        expect(errorsOf(raw)).toContain('has no "test:integration" script');
    });

    it('rejects a script that does not expand $VITEST_ARGS', () => {
        expect(errorsOf({ package: '@repo/no-args' })).toContain('does not expand $VITEST_ARGS');
    });

    it('rejects a task whose turbo env (package override first) lacks VITEST_ARGS', () => {
        expect(errorsOf({ package: '@repo/no-env' })).toContain(
            'does not list VITEST_ARGS in the env of @repo/no-env#test'
        );
    });

    it('rejects test:integration without Postgres', () => {
        expect(errorsOf({ task: 'test:integration' })).toContain('needs with_postgres: true');
    });

    it.each(['0', '51', '-1', '2.5', 'ten', '', ' '])('rejects repeat %j', (repeat) => {
        expect(errorsOf({ repeat })).toContain(`from 1 to ${MAX_REPEAT}`);
    });

    it.each(['1', '50'])('accepts repeat %s', (repeat) => {
        expect(validate({ repeat }).ok).toBe(true);
    });

    it.each(['-1', '1.5', 'one', '1; echo', ''])('rejects retry %j', (retry) => {
        expect(errorsOf({ retry })).toContain('retry');
    });

    it.each([
        ['a flag', '--reporter=dot'],
        ['a command substitution', '$(id)'],
        ['a backtick', '`id`'],
        ['a semicolon', 'a;b'],
        ['a glob star', 'test/*.ts'],
        ['a quote', "it's"]
    ])('rejects a file filter with %s', (_label, files) => {
        expect(errorsOf({ files })).toContain('file filter');
    });

    it('rejects more than 50 file filters', () => {
        const files = Array.from({ length: 51 }, (_, index) => `f${index}`).join(' ');
        expect(errorsOf({ files })).toContain('at most 50');
    });

    it.each([
        ['shuffle', { shuffle: 'yes' }],
        ['with_postgres', { withPostgres: '1' }]
    ])('rejects a non-boolean %s', (name, raw) => {
        expect(errorsOf(raw)).toContain(`${name} `);
    });

    it('reports every bad input at once', () => {
        const result = validate({ package: 'nope', repeat: '99', retry: 'x' });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.errors).toHaveLength(3);
    });
});

describe('parseRequestFile', () => {
    it('reads a request with JSON numbers and booleans', () => {
        const result = parseRequestFile({
            text: JSON.stringify({
                package: 'hospeda-web',
                files: 'AiChatWidget',
                repeat: 50,
                retry: 0,
                shuffle: true,
                with_postgres: false
            })
        });
        expect(result).toEqual({
            ok: true,
            value: {
                package: 'hospeda-web',
                task: undefined,
                files: 'AiChatWidget',
                repeat: '50',
                retry: '0',
                shuffle: 'true',
                withPostgres: 'false'
            }
        });
    });

    it('fails clearly when the file is missing', () => {
        const result = parseRequestFile({ text: undefined });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.errors[0]).toContain(`needs ${REQUEST_FILE}`);
        expect(result.errors[0]).toContain('start-flake-hunt.sh');
    });

    it('fails on invalid JSON', () => {
        const result = parseRequestFile({ text: '{"package": ' });
        expect(!result.ok && result.errors[0]).toContain('is not valid JSON');
    });

    it.each([
        ['an unknown key (a typo)', { package: 'x', reapet: 3 }],
        ['a missing package', { repeat: 3 }],
        ['a wrong type', { package: 'x', files: ['a', 'b'] }],
        ['a non-object', ['x']]
    ])('rejects %s', (_label, body) => {
        const result = parseRequestFile({ text: JSON.stringify(body) });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.errors.join('\n')).toContain(REQUEST_FILE);
    });

    it('feeds the same validation as a dispatch (same limits)', () => {
        const request = parseRequestFile({
            text: JSON.stringify({ package: 'hospeda-api', repeat: 51 })
        });
        if (!request.ok) throw new Error('expected a readable request');
        expect(errorsOf(request.value)).toContain(`from 1 to ${MAX_REPEAT}`);
    });
});

describe('toOutputLines', () => {
    it('writes one single-line key=value per output', () => {
        const result = validate({ files: 'a b', repeat: '2' });
        if (!result.ok) throw new Error('expected valid inputs');
        const lines = toOutputLines({ plan: result.value });
        expect(lines).toContain('files=a b');
        expect(lines).toContain('task=test');
        expect(lines).toContain('matrix={"attempt":[1,2]}');
        for (const line of lines) expect(line).not.toMatch(/[\r\n]/);
    });
});

describe('the real repository', () => {
    const workspaces = listWorkspaces({ root: repoRoot });
    const turboTaskEnv = readTurboTaskEnv({ root: repoRoot });

    it('lists the workspace packages with their scripts, without the root', () => {
        const names = workspaces.map((item) => item.name);
        expect(names).toContain('hospeda-api');
        expect(names).not.toContain('hospeda');
        const api = workspaces.find((item) => item.name === 'hospeda-api');
        expect(api?.dir).toBe('apps/api');
        expect(api?.scripts['test:integration']).toContain('$VITEST_ARGS');
    });

    it.each([
        ['hospeda-api', 'test'],
        ['hospeda-api', 'test:integration'],
        ['hospeda-web', 'test'],
        ['@repo/service-core', 'test'],
        ['@repo/service-core', 'test:integration'],
        ['@repo/test-clock', 'test']
    ])('accepts %s %s (the script and turbo both carry VITEST_ARGS)', (pkg, task) => {
        const result = validateFlakeHuntInputs({
            raw: {
                package: pkg,
                task,
                withPostgres: task === 'test:integration' ? 'true' : 'false'
            },
            workspaces,
            turboTaskEnv
        });
        expect(result).toMatchObject({ ok: true });
    });
});
