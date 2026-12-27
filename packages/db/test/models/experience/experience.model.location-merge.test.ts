/**
 * @file experience.model.location-merge.test.ts
 * @description HOS-806 — a PATCH that sends only one address member must keep
 * the others: `location` is a mergeable JSONB column. Asserted on the emitted
 * SQL, so no database is needed.
 */

import { describe, expect, it } from 'vitest';
import { ExperienceModel } from '../../../src/models/experience/experience.model';
import { experiences } from '../../../src/schemas/experience/experiences.dbschema';
import { buildMergeSetClause } from '../../../src/utils/jsonb-merge';

const mergeableColumns = (
    new ExperienceModel() as unknown as { mergeableJsonbColumns: readonly string[] }
).mergeableJsonbColumns;

describe('ExperienceModel — `location` is a mergeable JSONB column', () => {
    it('declares `location` as mergeable', () => {
        expect([...mergeableColumns]).toContain('location');
    });

    it('merges a number-only patch over the stored column instead of replacing it', () => {
        const result = buildMergeSetClause(
            { location: { number: '99' } },
            experiences,
            mergeableColumns
        );

        const chunks = (result.location as { queryChunks?: unknown[] }).queryChunks ?? [];
        const text = chunks
            .map((chunk) =>
                typeof chunk === 'string'
                    ? chunk
                    : ((chunk as { value?: string[] }).value?.join('') ?? '<column>')
            )
            .join('');

        expect(text).toBe('COALESCE(<column>, \'{}\'::jsonb) || {"number":"99"}::jsonb');
    });
});
