/**
 * Every fixed word of the panel routes is known, so Sentry shows the real route
 * of a failing page and not a row of `:x` (HOS-3918).
 *
 * It reads the route files, which is where `routeTree.gen.ts` comes from: the
 * generated file does not exist before the first build.
 */

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KNOWN_SEGMENTS } from '../../../src/lib/sentry/route-segments';

const ROUTES = resolve(__dirname, '../../../src/routes');

/** Fixed words of the panel addresses, from the names of the route files. */
const fixedSegments = [
    ...new Set(
        readdirSync(ROUTES, { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
            .map((file) => file.replace(/(?:\.lazy)?\.tsx$/, ''))
            // A folder or a file that starts with `-` is not a route.
            .filter((file) => !/(?:^|[\\/])-/.test(file))
            .flatMap((file) => file.split(/[\\/.]/))
            .map((segment) => segment.replace(/_$/, ''))
            .filter((segment) => segment !== 'index' && /^[a-z]/i.test(segment))
    )
];

describe('KNOWN_SEGMENTS', () => {
    it('has every fixed word of the panel routes', () => {
        expect(fixedSegments.length).toBeGreaterThan(100);
        expect(fixedSegments.filter((segment) => !KNOWN_SEGMENTS.has(segment))).toEqual([]);
    });

    it('has the prefix of the API', () => {
        for (const segment of ['api', 'v1', 'admin', 'users']) {
            expect(KNOWN_SEGMENTS.has(segment)).toBe(true);
        }
    });
});
