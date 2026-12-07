/**
 * Guard: no web source fetches the API through a relative `/api/...` path (HOS-2769).
 *
 * The API runs on its own origin (`PUBLIC_API_URL`). A relative
 * `fetch('/api/v1/...')` goes to the web host instead, which answers 301 to a
 * POST, so the call silently does nothing. The anonymous guest request-access
 * form did exactly that in production: it showed "sent" and no access link was
 * ever emailed.
 *
 * Blind spot: it only sees a string literal passed straight to `fetch(`. A
 * relative path built into a variable first is not caught.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const SOURCE_EXTENSIONS = /\.(astro|ts|tsx)$/;
const RELATIVE_API_FETCH = /fetch\(\s*['"`]\/api\//;

function listSourceFiles(input: { readonly dir: string }): readonly string[] {
    return readdirSync(input.dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(input.dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles({ dir: full });
        return SOURCE_EXTENSIONS.test(entry.name) ? [full] : [];
    });
}

describe('no relative API fetch in apps/web/src', () => {
    it('every fetch to the API goes through the configured API origin', () => {
        // Arrange
        const files = listSourceFiles({ dir: SRC_DIR });

        // Act
        const offenders = files
            .filter((file) => RELATIVE_API_FETCH.test(readFileSync(file, 'utf8')))
            .map((file) => relative(SRC_DIR, file));

        // Assert
        expect(files.length).toBeGreaterThan(100);
        expect(offenders).toEqual([]);
    });

    it('the pattern catches the shape that broke request-access', () => {
        expect(
            RELATIVE_API_FETCH.test("await fetch('/api/v1/public/conversations/request-access', {")
        ).toBe(true);
        expect(RELATIVE_API_FETCH.test('await fetch(form.dataset.endpoint ?? "", {')).toBe(false);
    });
});
