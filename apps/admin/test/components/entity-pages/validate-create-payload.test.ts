import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { validateCreatePayload } from '@/components/entity-pages/utils/validate-create-payload';

const t = (key: string, params?: Record<string, unknown>) =>
    params?.field ? `${key}|${params.field}` : key;

function sections(...ids: readonly string[]) {
    return [
        {
            id: 'basic',
            title: 'Basic',
            layout: LayoutTypeEnum.GRID,
            fields: ids.map((id) => ({
                id,
                label: `Label ${id}`,
                type: FieldTypeEnum.TEXT,
                required: true
            }))
        }
    ];
}

describe('validateCreatePayload', () => {
    it('does not ask for a field the form marks as required but the schema accepts empty', () => {
        const errors = validateCreatePayload({
            payload: { name: 'Record' },
            values: { name: 'Record' },
            sections: sections('name', 'lifecycleState', 'contactInfo.mobilePhone'),
            schema: z.object({
                name: z.string(),
                lifecycleState: z.string().default('ACTIVE'),
                contactInfo: z.object({ mobilePhone: z.string() }).optional()
            }),
            t
        });
        expect(errors).toEqual({});
    });

    it('names the untouched field inside a missing group, at any depth', () => {
        const errors = validateCreatePayload({
            payload: {},
            values: {},
            sections: sections('date.start', 'date.end', 'place.geo.lat'),
            schema: z.object({
                date: z.object({ start: z.string(), end: z.string().optional() }),
                place: z.object({ geo: z.object({ lat: z.string() }) })
            }),
            t
        });
        expect(errors).toEqual({
            'date.start': 'error.field.required|Label date.start',
            'place.geo.lat': 'error.field.required|Label place.geo.lat'
        });
    });

    it("never shows Zod's own English text for an untouched field, but keeps the schema message", () => {
        const errors = validateCreatePayload({
            payload: {},
            values: {},
            sections: sections('name', 'slug'),
            schema: z.object({ name: z.string(), slug: z.string({ message: 'slug.missing' }) }),
            t
        });
        expect(errors).toEqual({ name: 'error.field.required|Label name', slug: 'slug.missing' });
    });

    it('keeps the refusal of a group that would only be valid as an empty object', () => {
        const errors = validateCreatePayload({
            payload: {},
            values: {},
            sections: sections('extra.note'),
            schema: z.object({
                extra: z.object({ note: z.string().optional() }, { message: 'extra.missing' })
            }),
            t
        });
        expect(errors).toEqual({ extra: 'extra.missing' });
    });

    it('checks the required fields of the form when the page has no schema', () => {
        const errors = validateCreatePayload({
            payload: {},
            values: { name: '  ', slug: 'ok', tags: [] },
            sections: sections('name', 'slug', 'tags'),
            t
        });
        expect(Object.keys(errors)).toEqual(['name', 'tags']);
    });
});
