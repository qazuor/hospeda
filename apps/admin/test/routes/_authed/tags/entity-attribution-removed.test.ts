/**
 * HOS-4171 (AC-F2-5.2): the tag attribution screen is gone, and nothing names it.
 *
 * It read `{ assignments }` from an endpoint that answers `{ tags }`, so it was always
 * empty, and no screen linked to it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../../../src');
/** Generated from the route files by the router plugin; it is not committed. */
const GENERATED = 'routeTree.gen.ts';
const ENTITY_ATTRIBUTION = /entity[-_ ]?attribution/i;

const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== GENERATED)
    .map((entry) => relative(SRC, join(entry.parentPath, entry.name)));

describe('tag attribution screen removal (HOS-4171)', () => {
    it('really walks the panel sources', () => {
        expect(files).toContain('routes/__root.tsx');
        expect(files.length).toBeGreaterThan(500);
    });

    it('no route, component or hook file is named after it', () => {
        expect(files.filter((file) => ENTITY_ATTRIBUTION.test(file))).toEqual([]);
    });

    it('no source names or imports it', () => {
        const offenders = files
            .filter((file) => /\.(ts|tsx)$/.test(file))
            .filter((file) => ENTITY_ATTRIBUTION.test(readFileSync(join(SRC, file), 'utf8')));

        expect(offenders).toEqual([]);
    });
});
