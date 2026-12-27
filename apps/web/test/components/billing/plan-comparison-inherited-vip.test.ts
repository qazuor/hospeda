/**
 * @file plan-comparison-inherited-vip.test.ts
 * @description P-024: venue and experience comparisons carry the Tourist VIP group, and it
 * renders only when the catalog's `inherits_tourist_vip` says a plan inherits it.
 */

import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_GROUPS,
    OWNER_GROUPS,
    type PlanCellSource,
    VENUE_GROUPS
} from '@/components/billing/plan-comparison-rows';
import { isGroupRendered } from '@/components/billing/plan-comparison-table.helpers';

const VIP: PlanCellSource = { slug: 'tourist-vip', entitlements: [], limits: {} };
const INHERITING: PlanCellSource = { ...VIP, slug: 'a', inheritsTouristVip: true };
const PLAIN: PlanCellSource = { ...VIP, slug: 'b', inheritsTouristVip: false };

describe.each([
    ['owner', OWNER_GROUPS],
    ['venue', VENUE_GROUPS],
    ['experience', EXPERIENCE_GROUPS]
] as const)('%s inherited Tourist VIP group', (_audience, groups) => {
    const group = groups.find((candidate) => candidate.id === 'asTourist');

    it('renders when a plan inherits Tourist VIP', () => {
        expect(group).toBeDefined();
        expect(
            isGroupRendered({ group: group ?? {}, plans: [PLAIN, INHERITING], touristVipPlan: VIP })
        ).toBe(true);
    });

    it('is omitted when no plan inherits it, or the VIP plan could not be read', () => {
        expect(isGroupRendered({ group: group ?? {}, plans: [PLAIN], touristVipPlan: VIP })).toBe(
            false
        );
        expect(
            isGroupRendered({ group: group ?? {}, plans: [INHERITING], touristVipPlan: null })
        ).toBe(false);
    });
});
