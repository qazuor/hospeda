/**
 * HOS-3293: issuing and previewing/downloading a proposal render a PDF, so both
 * admin routes carry their own 20-per-minute cap. The rate limit is consumed by
 * the route factory at registration and is not exposed on the mounted route, so
 * this guard pins the declaration on the source: removing `customRateLimit`
 * from either file fails here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string): string =>
    readFileSync(
        resolve(import.meta.dirname, `../../src/routes/commercial-proposals/admin/${file}`),
        'utf8'
    );

describe('commercial proposal PDF routes are rate limited (HOS-3293)', () => {
    it.each(['issue.ts', 'pdf.ts'] as const)('caps %s at 20 requests per minute', (file) => {
        expect(read(file)).toContain('customRateLimit: { requests: 20, windowMs: 60_000 }');
    });
});
