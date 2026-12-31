import { RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createAccommodationMinimalCreateConfig } from '@/features/accommodations/config/accommodation-minimal-create.config';
import { createBasicInfoConsolidatedSection } from '@/features/accommodations/config/sections/basic-info.consolidated';
import { createListingIdentitySection } from '@/features/listing/config/listingIdentitySection';

const t = (key: string) => key;

describe('owner selector configurations', () => {
    it.each([
        [
            'accommodation create',
            RoleEnum.HOST,
            () =>
                createAccommodationMinimalCreateConfig(t, [], {
                    includeOwner: true
                }).sections.flatMap(({ fields }) => fields)
        ],
        [
            'accommodation edit',
            RoleEnum.HOST,
            () => createBasicInfoConsolidatedSection(t, []).fields
        ],
        ['venue', RoleEnum.VENUE_OWNER, () => createListingIdentitySection('venue', t).fields],
        [
            'experience',
            RoleEnum.EXPERIENCE_OWNER,
            () => createListingIdentitySection('experience', t).fields
        ]
    ] as const)('filters %s to its owners with an opt-out', (_vertical, role, fields) => {
        expect(fields().find(({ id }) => id === 'ownerId')?.typeConfig).toMatchObject({
            roleFilter: [role],
            allowShowAll: true
        });
    });
});
