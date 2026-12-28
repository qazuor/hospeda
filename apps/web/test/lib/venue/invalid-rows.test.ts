/**
 * @file invalid-rows.test.ts
 * @description A refused row is located in the drafts even when untitled rows were left out.
 */

import { VenueDailySpecialsReplacePayloadSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { findInvalidRows } from '@/lib/venue/invalid-rows';

const special = (title: string, validFrom: string, validUntil: string) => ({
    title,
    description: null,
    priceCents: null,
    validFrom,
    validUntil
});

describe('findInvalidRows', () => {
    it('maps the schema issue back to the draft, skipping rows that were not sent', () => {
        const drafts = [
            special('', '2026-12-01', '2026-12-01'),
            special('Locro', '2026-12-01', '2026-12-02'),
            special('Guiso', '2026-12-05', '2026-12-01')
        ];
        const isSent = (draft: { readonly title: string }) => draft.title.length > 0;

        const rows = findInvalidRows({
            schema: VenueDailySpecialsReplacePayloadSchema,
            payload: { specials: drafts.filter(isSent) },
            path: ['specials'],
            drafts,
            isSent
        });

        expect([...rows]).toEqual([2]);
    });
});
