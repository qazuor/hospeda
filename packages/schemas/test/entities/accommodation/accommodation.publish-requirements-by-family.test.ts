/**
 * HOS-55 U4.1 (HOS-4482): what each family needs before it can be published. The list of a common
 * listing is walked whole by the web, so it must stay exactly what it was.
 */
import { describe, expect, it } from 'vitest';
import {
    ACCOMMODATION_PUBLISH_REQUIREMENTS,
    buildPublishRequirementsReason,
    findPublishRequirement,
    parsePublishRequirementsReason,
    publishRequirementsForFamily,
    resolveMissingPublishRequirements
} from '../../../src/index.js';

const SINGLE_IDS = [
    'description',
    'capacity',
    'minNights',
    'bedrooms',
    'bathrooms',
    'mainImage'
] as const;
const EMPTY = { description: null, hasMainImage: false };
const ids = (list: readonly { readonly id: string }[]) => list.map(({ id }) => id);

describe('publish requirements by family', () => {
    it('keeps the list of a common listing as it was', () => {
        expect(ids(ACCOMMODATION_PUBLISH_REQUIREMENTS)).toEqual(SINGLE_IDS);
        expect(publishRequirementsForFamily({ family: 'SINGLE' })).toEqual(
            ACCOMMODATION_PUBLISH_REQUIREMENTS
        );
        expect(resolveMissingPublishRequirements({ input: EMPTY })).toEqual(SINGLE_IDS);
        expect(
            resolveMissingPublishRequirements({ input: { ...EMPTY, family: 'SINGLE' } })
        ).toEqual(SINGLE_IDS);
    });

    it.each(['COMPLEX', 'HOTEL'] as const)('asks a %s for a ready unit', (family) => {
        const own = ['description', 'minNights', 'mainImage', 'readyUnit'];
        const ready = { description: 'Seis cabañas', minNights: 2, hasMainImage: true, family };

        expect(ids(publishRequirementsForFamily({ family }))).toEqual(own);
        expect(resolveMissingPublishRequirements({ input: { ...EMPTY, family } })).toEqual(own);
        expect(resolveMissingPublishRequirements({ input: ready })).toEqual(['readyUnit']);
        expect(
            resolveMissingPublishRequirements({ input: { ...ready, hasReadyUnit: true } })
        ).toEqual([]);
    });

    it('carries readyUnit in the reason, both ways, with its label', () => {
        const reason = buildPublishRequirementsReason({ missing: ['mainImage', 'readyUnit'] });

        expect(parsePublishRequirementsReason({ reason })).toEqual(['mainImage', 'readyUnit']);
        expect(findPublishRequirement({ id: 'readyUnit' })?.labelKey).toBe(
            'host.properties.editor.publishRequirement.readyUnit'
        );
        expect(findPublishRequirement({ id: 'beds' })).toBeUndefined();
    });
});
