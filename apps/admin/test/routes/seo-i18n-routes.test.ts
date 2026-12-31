/**
 * @file seo-i18n-routes.test.ts
 * @description The three entities with translated SEO (HOS-3170) wire the
 * per-locale editor: ES keeps saving `seo`, EN/PT save `seoI18n`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROUTES = [
    { folder: 'catalogo/destinos', entity: 'destination', mutation: 'updateDestination' },
    { folder: 'contenido/eventos', entity: 'event', mutation: 'updateEvent' },
    { folder: 'contenido/blog', entity: 'post', mutation: 'updatePost' }
] as const;

describe.each(ROUTES)('$folder/$id_.seo route', ({ folder, entity, mutation }) => {
    const source = readFileSync(
        resolve(__dirname, `../../src/routes/_authed/${folder}/$id_.seo.tsx`),
        'utf8'
    );

    it('should keep saving the Spanish override into `seo`', () => {
        expect(source).toContain(`onSave={(seo) => ${mutation}.mutateAsync({ seo })}`);
    });

    it('should edit and save the translated overrides into `seoI18n`', () => {
        expect(source).toContain(`seoI18n: ${entity}?.seoI18n`);
        expect(source).toContain(`onSave: (seoI18n) => ${mutation}.mutateAsync({ seoI18n })`);
        expect(source).toContain('buildSeoLocaleFallbacks(');
    });
});
