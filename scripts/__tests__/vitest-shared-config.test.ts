/**
 * Tests for vitest.shared.config.ts: the `resolveTestWorkers` precedence,
 * validation and CI log line (HOS-2799 spec section 7.1), the deprecated
 * `resolveMaxForks` wrapper, and the pool settings of `sharedTestConfig` (SC-3).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    LOCAL_WORKER_CAP,
    resolveMaxForks,
    resolveTestWorkers,
    sharedTestConfig
} from '../../vitest.shared.config';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('resolveTestWorkers', () => {
    it('uses the ci value when CI is true and no override is set', () => {
        const result = resolveTestWorkers({ ci: 3, local: 2, env: { GITHUB_ACTIONS: 'true' } });
        expect(result).toEqual({ workers: 3, source: 'ci' });
    });

    it('uses min(local, cap) outside CI', () => {
        expect(resolveTestWorkers({ ci: 3, local: 2, env: {} })).toEqual({
            workers: 2,
            source: 'local'
        });
        expect(resolveTestWorkers({ ci: 9, local: 15, env: {} })).toEqual({
            workers: LOCAL_WORKER_CAP,
            source: 'local'
        });
    });

    it('does not take CI=true alone as CI: local commands are prefixed with it', () => {
        expect(resolveTestWorkers({ ci: 5, local: 3, env: { CI: 'true' } })).toEqual({
            workers: 3,
            source: 'local'
        });
    });

    it('does not take GITHUB_ACTIONS=1 or false as CI', () => {
        const one = { GITHUB_ACTIONS: '1' };
        const no = { GITHUB_ACTIONS: 'false' };
        expect(resolveTestWorkers({ ci: 5, local: 3, env: one }).source).toBe('local');
        expect(resolveTestWorkers({ ci: 5, local: 3, env: no }).source).toBe('local');
    });

    it('lets HOSPEDA_TEST_MAX_WORKERS win over everything', () => {
        const env = {
            GITHUB_ACTIONS: 'true',
            HOSPEDA_TEST_MAX_WORKERS: '7',
            VITEST_MAX_FORKS: '2'
        };
        expect(resolveTestWorkers({ ci: 3, local: 3, env })).toEqual({
            workers: 7,
            source: 'HOSPEDA_TEST_MAX_WORKERS'
        });
    });

    it('lets the override exceed the local cap (it is an explicit choice)', () => {
        const env = { HOSPEDA_TEST_MAX_WORKERS: '12' };
        expect(resolveTestWorkers({ ci: 3, local: 3, env }).workers).toBe(12);
    });

    it('treats VITEST_MAX_FORKS as an alias of the override and reports it as the source', () => {
        const env = { GITHUB_ACTIONS: 'true', VITEST_MAX_FORKS: '1' };
        expect(resolveTestWorkers({ ci: 3, local: 3, env })).toEqual({
            workers: 1,
            source: 'VITEST_MAX_FORKS'
        });
    });

    it('ignores blank override variables', () => {
        const env = { HOSPEDA_TEST_MAX_WORKERS: '  ', VITEST_MAX_FORKS: '' };
        expect(resolveTestWorkers({ ci: 3, local: 3, env }).source).toBe('local');
    });

    it.each(['0', '33', '-1', '2.5', 'abc'])('throws naming the variable for %s', (raw) => {
        expect(() =>
            resolveTestWorkers({ ci: 3, local: 3, env: { HOSPEDA_TEST_MAX_WORKERS: raw } })
        ).toThrow(/HOSPEDA_TEST_MAX_WORKERS/);
        expect(() =>
            resolveTestWorkers({ ci: 3, local: 3, env: { VITEST_MAX_FORKS: raw } })
        ).toThrow(/VITEST_MAX_FORKS/);
    });

    it('rejects ci and local values that are not positive integers', () => {
        expect(() => resolveTestWorkers({ ci: 0, local: 3, env: {} })).toThrow();
        expect(() => resolveTestWorkers({ ci: 3, local: 1.5, env: {} })).toThrow();
    });

    it('logs one [test-workers] line in CI, with the config path and source', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        resolveTestWorkers({
            ci: 3,
            local: 3,
            env: { GITHUB_ACTIONS: 'true', VITEST_MAX_FORKS: '1' },
            configPath: `${import.meta.dirname}/../../apps/admin/vitest.config.ts`
        });
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0]?.[0]).toMatch(
            /^\[test-workers\] .*apps\/admin\/vitest\.config\.ts: 1 \(VITEST_MAX_FORKS\)$/
        );
    });

    it('logs nothing outside GitHub Actions, even with CI=true', () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
        resolveTestWorkers({ ci: 3, local: 3, env: {} });
        resolveTestWorkers({ ci: 3, local: 3, env: { CI: 'true' } });
        expect(log).not.toHaveBeenCalled();
    });

    it('reads process.env when no env is injected', () => {
        vi.stubEnv('GITHUB_ACTIONS', '');
        vi.stubEnv('VITEST_MAX_FORKS', '');
        vi.stubEnv('HOSPEDA_TEST_MAX_WORKERS', '4');
        expect(resolveTestWorkers({ ci: 3, local: 3 }).workers).toBe(4);
    });
});

describe('resolveMaxForks (deprecated)', () => {
    it('returns 3 when VITEST_MAX_FORKS is not set', () => {
        vi.stubEnv('VITEST_MAX_FORKS', '');
        expect(resolveMaxForks()).toBe(3);
    });

    it('returns the parsed integer when VITEST_MAX_FORKS is valid', () => {
        vi.stubEnv('VITEST_MAX_FORKS', '4');
        expect(resolveMaxForks()).toBe(4);
    });

    it.each(['abc', '0', '-2'])('falls back to 3 for invalid value %s', (raw) => {
        vi.stubEnv('VITEST_MAX_FORKS', raw);
        expect(resolveMaxForks()).toBe(3);
    });
});

describe('sharedTestConfig', () => {
    it('uses the forks pool (threads segfault with better-auth native deps)', () => {
        expect(sharedTestConfig.test.pool).toBe('forks');
    });

    it('does not set maxWorkers itself: each config goes through resolveTestWorkers', () => {
        expect('maxWorkers' in sharedTestConfig.test).toBe(false);
    });

    it('raises the V8 heap for each worker', () => {
        expect(sharedTestConfig.test.execArgv).toContain('--max-old-space-size=4096');
    });
});
