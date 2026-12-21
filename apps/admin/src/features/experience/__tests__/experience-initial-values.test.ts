/**
 * @file experience-initial-values.test.ts
 * Unit tests for the additional-destinations id mapping (HOS-2640).
 */

import { describe, expect, it } from 'vitest';
import { withAdditionalDestinationIds } from '../config/experience-initial-values';

describe('withAdditionalDestinationIds', () => {
    it('returns undefined when there is no entity', () => {
        expect(withAdditionalDestinationIds({ entity: undefined })).toBeUndefined();
    });

    it('maps additionalDestinations to an id array', () => {
        const entity = {
            id: 'e1',
            destinationId: 'd0',
            additionalDestinations: [
                { id: 'd1', name: 'Colón', slug: 'colon' },
                { id: 'd2', name: 'Gualeguaychú', slug: 'gualeguaychu' }
            ]
        };

        const result = withAdditionalDestinationIds({ entity });

        expect(result?.additionalDestinationIds).toEqual(['d1', 'd2']);
        expect(result?.destinationId).toBe('d0');
    });

    it('seeds an empty array when the relation is absent', () => {
        const result = withAdditionalDestinationIds({ entity: { id: 'e1' } });
        expect(result?.additionalDestinationIds).toEqual([]);
    });

    it('keeps an already present additionalDestinationIds value', () => {
        const result = withAdditionalDestinationIds({
            entity: {
                additionalDestinationIds: ['kept'],
                additionalDestinations: [{ id: 'other' }]
            }
        });
        expect(result?.additionalDestinationIds).toEqual(['kept']);
    });
});
