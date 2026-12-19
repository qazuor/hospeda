/**
 * Unit tests for `src/lib/build-heap.ts` and the build spawn of db-migrate.
 */

import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { BUILD_HEAP_MB, withBuildHeap } from '../src/lib/build-heap.ts';
import { buildDbDependencies } from '../src/lib/migrate-core.ts';
import { runner } from '../src/lib/runner.ts';

const FLAG = `--max-old-space-size=${BUILD_HEAP_MB}`;

describe('withBuildHeap', () => {
    it('sets the default heap when NODE_OPTIONS is absent', () => {
        expect(withBuildHeap({ env: {} })).toEqual({ NODE_OPTIONS: FLAG });
    });

    it('treats a blank NODE_OPTIONS as absent', () => {
        expect(withBuildHeap({ env: { NODE_OPTIONS: '  ' } })).toEqual({ NODE_OPTIONS: FLAG });
    });

    it('appends to an unrelated NODE_OPTIONS instead of clobbering it', () => {
        expect(withBuildHeap({ env: { NODE_OPTIONS: '--enable-source-maps' } })).toEqual({
            NODE_OPTIONS: `--enable-source-maps ${FLAG}`
        });
    });

    it('respects a caller-provided --max-old-space-size', () => {
        const env = { NODE_OPTIONS: '--max-old-space-size=4096 --enable-source-maps' };
        expect(withBuildHeap({ env })).toEqual({ NODE_OPTIONS: env.NODE_OPTIONS });
    });

    it('respects the underscore spelling of the flag', () => {
        const env = { NODE_OPTIONS: '--max_old_space_size=2048' };
        expect(withBuildHeap({ env })).toEqual({ NODE_OPTIONS: env.NODE_OPTIONS });
    });
});

describe('buildDbDependencies', () => {
    afterEach(() => {
        spyOn(runner, 'run').mockRestore();
    });

    it('spawns the turbo build with the build heap in its env', async () => {
        const spy = spyOn(runner, 'run').mockResolvedValue({
            exitCode: 0,
            stdout: '',
            stderr: '',
            failed: false
        });

        await buildDbDependencies('/repo');

        expect(spy).toHaveBeenCalledTimes(1);
        const [argv, options] = spy.mock.calls[0] ?? [];
        expect(argv).toEqual(['pnpm', 'turbo', 'run', 'build', '--filter=@repo/db']);
        expect(options?.env?.NODE_OPTIONS).toContain('--max-old-space-size=');
    });
});
