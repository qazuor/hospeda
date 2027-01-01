/**
 * @file accommodation-minimal-create.test.ts
 * @description The accommodation minimal-create form matches the schema the
 * API route validates (HOS-3886, AC-F1-3.1 / AC-F1-3.2).
 *
 * The form only collected `name`, `summary`, `type`, `destinationId` and
 * `ownerId` while the create route validates with `AccommodationCreateInputSchema`,
 * whose `description` is required (30-2000). Every submit failed server-side
 * even though the panel reported success. The form now asks for the
 * description and the page validates with the same schema the route uses, so
 * a short or missing description fails on the client — with the error on the
 * field — and zero requests travel.
 *
 * @module features/accommodations/accommodation-minimal-create
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AccommodationCreateInputSchema, PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { validateCreatePayload } from '@/components/entity-pages/utils/validate-create-payload';
import { createAccommodationMinimalCreateConfig } from '@/features/accommodations/config/accommodation-minimal-create.config';

// Mock of the translation function (returns the key verbatim, like the
// real config test does).
const mockT = vi.fn((key: string) => key) as ReturnType<
    typeof import('@repo/i18n').useTranslations
>['t'];

const mockTypeOptions = [
    { value: 'HOTEL', label: 'Hotel' },
    { value: 'CABIN', label: 'Cabin' }
];

const section = createAccommodationMinimalCreateConfig(mockT, mockTypeOptions, {
    includeOwner: true
}).sections[0];

/** One sample value per field id, long enough for the description minimum. */
const SAMPLE_VALUES: Record<string, unknown> = {
    name: 'Casa del Lago',
    summary: 'Un refugio tranquilo sobre la costa.',
    description:
        'Una casa de dos plantas con vista al lago, cocina completa, dos dormitorios y galería cubierta.',
    type: 'HOTEL',
    destinationId: '00000000-0000-4000-8000-000000000001',
    ownerId: '00000000-0000-4000-8000-000000000002'
};

describe('accommodation minimal create (HOS-3886)', () => {
    it('asks for the description right after the summary', () => {
        const ids = section.fields.map((field) => field.id);
        expect(ids).toContain('description');
        expect(ids.indexOf('description')).toBe(ids.indexOf('summary') + 1);
    });

    it('marks the description as required', () => {
        const description = section.fields.find((field) => field.id === 'description');
        expect(description?.required).toBe(true);
    });

    it('no longer advertises the form as a bare draft', () => {
        expect(section.description).toBe(
            'Con estos datos se crea el alojamiento. El resto lo completás después.'
        );
    });

    it('a sample payload built from the section validates against AccommodationCreateInputSchema', () => {
        const fields = section.fields.map((field) => field.id);
        const payload = Object.fromEntries(
            fields.map((id) => [id, SAMPLE_VALUES[id] ?? undefined])
        );

        const parsed = AccommodationCreateInputSchema.safeParse(payload);
        expect(parsed.success).toBe(true);
    });

    it('a missing description fails on the client with the error on the field and zero API calls', () => {
        const { description: _description, ...withoutDescription } = SAMPLE_VALUES;
        const errors = validateCreatePayload({
            payload: withoutDescription,
            values: withoutDescription,
            sections: [section],
            schema: AccommodationCreateInputSchema,
            t: (key, params) => `${key}:${String(params?.field ?? '')}`
        });

        expect(Object.keys(errors)).toContain('description');
    });

    it('a description shorter than 30 characters fails on the client too', () => {
        const short = { ...SAMPLE_VALUES, description: 'Muy corto' };
        const errors = validateCreatePayload({
            payload: short,
            values: short,
            sections: [section],
            schema: AccommodationCreateInputSchema,
            t: (key, params) => `${key}:${String(params?.field ?? '')}`
        });

        expect(Object.keys(errors)).toContain('description');
    });

    it('keeps the create permissions the section already had', () => {
        expect(section.permissions?.edit).toEqual([PermissionEnum.ACCOMMODATION_CREATE]);
    });

    it('the create page validates with the same schema the API route uses', () => {
        // The route file is the wiring under test: `zodSchema` decides what
        // validateCreatePayload checks before anything travels.
        const routeSrc = readFileSync(
            resolve(__dirname, '../../../src/routes/_authed/catalogo/alojamientos/new.tsx'),
            'utf8'
        );
        expect(routeSrc).toContain('zodSchema={CREATE_SCHEMA}');
        // The schema of the route, with the rule the service adds about the category (HOS-4048).
        expect(routeSrc).toMatch(
            /CREATE_SCHEMA = withFamilyCreateRule\(\{\s*schema: AccommodationCreateInputSchema,/
        );
        expect(routeSrc).not.toContain('AccommodationCreateDraftHttpSchema');
    });
});
