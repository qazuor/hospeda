import { vi } from 'vitest';

// The package setup replaces fs/path reads with locale-loading stubs.
vi.unmock('node:fs');
vi.unmock('node:path');

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const locales = ['es', 'en', 'pt'] as const;
const parts = ['title', 'label', 'description', 'placeholder'] as const;

/**
 * HOS-1385: the owner field of the venue and experience admin create form is
 * localized through `fields.listingOwnerId.*`, and its wording must not name a
 * single vertical (it serves both).
 */
describe('listing owner field copy (HOS-1385)', () => {
    for (const locale of locales) {
        it(`${locale}: has a non-empty vertical-neutral title, label, description and placeholder`, () => {
            const path = resolve(import.meta.dirname, `../src/locales/${locale}/fields.json`);
            const fields = JSON.parse(readFileSync(path, 'utf8')) as Record<
                string,
                Record<string, string>
            >;
            const entry = fields.listingOwnerId;
            expect(entry).toBeDefined();
            for (const part of parts) {
                const text = entry?.[part];
                expect(typeof text).toBe('string');
                expect((text as string).trim().length).toBeGreaterThan(0);
                expect(text as string).not.toMatch(
                    /alojamiento|accommodation|acomoda|local\b|venue|experiencia|experience|experi[eê]ncia/i
                );
            }
        });
    }
});
