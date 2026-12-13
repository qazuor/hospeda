import { describe, expect, it } from 'vitest';
import { LISTING_VERTICAL_FORM_CONFIG } from '@/lib/listing/listing-vertical-form-config';

describe('create form type field (HOS-2917)', () => {
    it.each([
        'venue',
        'experience'
    ] as const)('reports a missing %s type as required, not invalid', (vertical) => {
        const result = LISTING_VERTICAL_FORM_CONFIG[vertical].formSchema.safeParse({
            name: 'Bodegón Don Tito',
            type: undefined,
            summary: 'Un resumen de prueba',
            destinationId: '11111111-1111-4111-8111-111111111111'
        });

        expect(result.success).toBe(false);
        const typeIssue = result.success
            ? undefined
            : result.error.issues.find((i) => i.path[0] === 'type');
        expect(typeIssue?.message).toMatch(/\.required$/);
    });
});
