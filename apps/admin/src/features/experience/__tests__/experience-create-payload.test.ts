import { ExperienceAdminCreateInputCheckedSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { toExperienceCreatePayload } from '../utils/to-experience-create-payload';

/** Form values of a create with every non-pricing required field filled in. */
const baseValues = {
    name: 'Kayak por el río',
    summary: 'Una salida guiada en kayak por el río Uruguay.',
    description: 'Una salida guiada en kayak por el río Uruguay, apta para principiantes.',
    type: 'EXCURSION',
    ownerId: '11111111-1111-4111-8111-111111111111',
    destinationId: '22222222-2222-4222-8222-222222222222'
};

/** Parses the payload as the API does: after a JSON round trip. */
const parseAsApi = (values: Record<string, unknown>) =>
    ExperienceAdminCreateInputCheckedSchema.safeParse(
        JSON.parse(JSON.stringify(toExperienceCreatePayload({ values }).payload))
    );

const issuePaths = (values: Record<string, unknown>): string[] => {
    const result = parseAsApi(values);
    return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('toExperienceCreatePayload (HOS-3241)', () => {
    it.each([
        ['never touched', {}],
        ['typed and then cleared', { priceFrom: '', priceUnit: '' }]
    ])('creates a price-on-request experience with the price %s', (_label, pricing) => {
        const result = parseAsApi({ ...baseValues, ...pricing, isPriceOnRequest: true });

        expect(result.error?.issues).toBeUndefined();
        expect(result.data).toMatchObject({ priceFrom: null, priceUnit: null });
    });

    it('drops a price typed before switching to price on request', () => {
        const { payload } = toExperienceCreatePayload({
            values: {
                ...baseValues,
                priceFrom: 150000,
                priceUnit: 'per_person',
                isPriceOnRequest: true
            }
        });

        expect(payload).toMatchObject({ priceFrom: null, priceUnit: null });
    });

    it('keeps the price and unit of a priced experience', () => {
        const result = parseAsApi({ ...baseValues, priceFrom: 0, priceUnit: 'per_person' });

        expect(result.error?.issues).toBeUndefined();
        expect(result.data).toMatchObject({ priceFrom: 0, priceUnit: 'per_person' });
    });

    it('reports both missing pricing fields on the first submit', () => {
        expect(issuePaths(baseValues).sort()).toEqual(['priceFrom', 'priceUnit']);
    });
});
