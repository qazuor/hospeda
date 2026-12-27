/**
 * `opsTokenAuth` checks no path: its scope is where it is mounted (HOS-4504).
 * This guard fails when any file but the cron router uses it.
 *
 * It matches the identifier, so a re-export under another name is not seen.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

describe('ops token scope', () => {
    it('is mounted by the cron router and nobody else', () => {
        const users = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.ts'))
            .filter((file) => /\bopsTokenAuth\b/.test(readFileSync(join(SRC, file), 'utf8')))
            .map((file) => relative(SRC, join(SRC, file)))
            .sort();

        expect(users).toEqual([
            'middlewares/ops-token-auth.ts',
            'routes/cron-admin/index.ts',
            'types.ts'
        ]);
    });
});
