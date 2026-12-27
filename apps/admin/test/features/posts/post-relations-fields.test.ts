/**
 * HOS-3891: the post form offered a sponsorship picker whose API route does not
 * exist, so opening it answered 404 and nothing could be picked.
 */
import { describe, expect, it } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createPostConsolidatedConfig } from '@/features/posts/config/post-consolidated.config';

const t = ((key: string) => key) as Parameters<typeof createPostConsolidatedConfig>[0];

describe('post form relations', () => {
    it('keeps the other relations and offers no sponsorship picker', () => {
        const fields = createPostConsolidatedConfig(t).sections.flatMap(({ fields }) => fields);
        const ids = fields.map(({ id }) => id);

        expect(ids).toEqual(
            expect.arrayContaining([
                'authorId',
                'relatedDestinationId',
                'relatedAccommodationId',
                'relatedEventId'
            ])
        );
        expect(ids).not.toContain('sponsorshipId');
        // HOS-3903: the field type itself is gone from the enum — a typo'd or
        // resurrected selector can no longer reference it.
        expect(
            (FieldTypeEnum as Record<string, string | undefined>).POST_SPONSORSHIP_SELECT
        ).toBeUndefined();
    });
});
