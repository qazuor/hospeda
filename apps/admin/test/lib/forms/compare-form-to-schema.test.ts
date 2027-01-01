import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
    FieldTypeEnum as Field,
    LayoutTypeEnum
} from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedFieldConfig } from '@/features/accommodations/types/consolidated-config.types';
import { compareFormToSchema } from '../../helpers/compare-form-to-schema';

const schema = z
    .object({
        name: z.string().nullable(),
        score: z.number().default(0),
        contact: z.object({ email: z.string() }).optional()
    })
    .superRefine(() => {});

function compare({
    fields,
    ...overrides
}: {
    fields: ConsolidatedFieldConfig[];
} & Partial<Parameters<typeof compareFormToSchema>[0]>) {
    return compareFormToSchema({
        entity: 'example',
        config: {
            sections: [
                {
                    id: 'first',
                    title: 'First',
                    layout: LayoutTypeEnum.GRID,
                    modes: ['create', 'edit'],
                    fields
                }
            ]
        },
        mode: 'create',
        schema,
        contract: { body: { object: { name: 'string', 'score?': 'number', 'contact?': {} } } },
        ...overrides
    }).differences;
}

describe('compareFormToSchema', () => {
    it('names an unknown field and a required input with no writable field', () => {
        expect(
            compare({
                fields: [
                    { id: 'typo', type: Field.TEXT },
                    { id: 'name', type: Field.TEXT, modeConfig: { create: { readonly: true } } }
                ]
            })
        ).toEqual([
            { entity: 'example', mode: 'create', field: 'typo', kind: 'unknown-field' },
            { entity: 'example', mode: 'create', field: 'name', kind: 'missing-required' }
        ]);
    });

    it('compares nested fields, refined objects, defaults and the active mode', () => {
        expect(
            compare({
                fields: [
                    { id: 'name', type: Field.TEXT },
                    { id: 'contact.email', type: Field.EMAIL },
                    { id: 'ignored', type: Field.TEXT, modes: ['edit'] }
                ]
            })
        ).toEqual([]);
    });

    it('detects a text field for a number and accepts a declared wire conversion', () => {
        const fields = [
            { id: 'name', type: Field.TEXT },
            { id: 'scoreText', type: Field.TEXT }
        ];
        expect(compare({ fields: [...fields, { id: 'score', type: Field.TEXT }] })).toContainEqual(
            expect.objectContaining({ field: 'score', kind: 'type-mismatch' })
        );
        expect(
            compare({ fields, transforms: { scoreText: [{ path: 'score', type: 'number' }] } })
        ).toEqual([]);
    });

    it('rejects a schema with different root keys from the published body', () => {
        expect(
            compare({
                fields: [{ id: 'name', type: Field.TEXT }],
                contract: { body: { keys: ['name', 'other'] } }
            })
        ).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ field: 'other', kind: 'contract-key-mismatch' }),
                expect.objectContaining({ field: 'score', kind: 'contract-key-mismatch' })
            ])
        );
    });

    it('rejects blank or expired exceptions without suppressing the difference', () => {
        for (const exception of [
            { reason: ' ' },
            { reason: 'Server supplies it', expiresOn: '2000-01-01' }
        ]) {
            expect(
                compare({
                    fields: [],
                    exceptions: [{ field: 'name', kind: 'missing-required', ...exception }]
                })
            ).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ field: 'name', kind: 'invalid-exception' }),
                    expect.objectContaining({ field: 'name', kind: 'missing-required' })
                ])
            );
        }
        expect(
            compare({
                fields: [],
                exceptions: [
                    { field: 'name', kind: 'missing-required', reason: 'Server supplies it' }
                ]
            })
        ).toEqual([]);
    });
});
