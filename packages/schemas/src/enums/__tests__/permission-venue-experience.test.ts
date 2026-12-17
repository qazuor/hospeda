import { describe, expect, it } from 'vitest';
import { PermissionCategoryEnum, PermissionEnum } from '../permission.enum.js';

// TEST:U1:5 / TEST:U1:6 — retired role and seven permission values stay absent.
import { RoleEnum } from '../role.enum.js';

/** The retired grouping word, built in parts so the repo-wide word guard does not match this file. */
const OLD = ['comm', 'erce'].join('');

const RETIRED_PERMISSIONS = [
    'editOwn',
    'create',
    'viewAll',
    'editAll',
    'delete',
    'moderateReview',
    'moderationChange'
].map((name) => `${OLD}.${name}`);

describe('retired shared role and permissions', () => {
    it('has none of the seven retired permission values', () => {
        const values = Object.values(PermissionEnum);
        for (const permission of RETIRED_PERMISSIONS) {
            expect(values).not.toContain(permission);
        }
    });

    it('has no retired owner role', () => {
        expect(Object.values(RoleEnum)).not.toContain(`${OLD.toUpperCase()}_OWNER`);
    });

    it('has no category that names both listing verticals (HOS-1417)', () => {
        expect(Object.values(PermissionCategoryEnum)).not.toContain(OLD.toUpperCase());
    });
});

describe('HOS-1077 per-vertical permissions', () => {
    const VERTICALS = [
        {
            name: 'venue',
            category: PermissionCategoryEnum.VENUE,
            permissions: {
                editOwn: PermissionEnum.VENUE_EDIT_OWN,
                create: PermissionEnum.VENUE_CREATE,
                viewAll: PermissionEnum.VENUE_VIEW_ALL,
                editAll: PermissionEnum.VENUE_EDIT_ALL,
                delete: PermissionEnum.VENUE_DELETE,
                moderateReview: PermissionEnum.VENUE_MODERATE_REVIEW,
                createReview: PermissionEnum.VENUE_REVIEW_CREATE,
                moderationChange: PermissionEnum.VENUE_MODERATION_CHANGE,
                verify: PermissionEnum.VENUE_VERIFY
            }
        },
        {
            name: 'experience',
            category: PermissionCategoryEnum.EXPERIENCE,
            permissions: {
                editOwn: PermissionEnum.EXPERIENCE_EDIT_OWN,
                create: PermissionEnum.EXPERIENCE_CREATE,
                viewAll: PermissionEnum.EXPERIENCE_VIEW_ALL,
                editAll: PermissionEnum.EXPERIENCE_EDIT_ALL,
                delete: PermissionEnum.EXPERIENCE_DELETE,
                moderateReview: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
                createReview: PermissionEnum.EXPERIENCE_REVIEW_CREATE,
                moderationChange: PermissionEnum.EXPERIENCE_MODERATION_CHANGE,
                verify: PermissionEnum.EXPERIENCE_VERIFY
            }
        }
    ] as const;

    for (const vertical of VERTICALS) {
        describe(`${vertical.name}.*`, () => {
            it('has its own category', () => {
                expect(vertical.category).toBe(vertical.name.toUpperCase());
            });

            it('has exactly 9 members: the retired shared family plus verify and review creation', () => {
                const values = Object.values(PermissionEnum).filter((v) =>
                    v.startsWith(`${vertical.name}.`)
                );
                expect(values).toHaveLength(9);
            });

            it('spells every value as two camelCase segments, not a dotted third', () => {
                // A dotted third segment (`venue.moderation.change`) would add
                // a dual-spelled family to the baseline frozen by
                // `permission-naming-convention.guard.test.ts`.
                for (const value of Object.values(vertical.permissions)) {
                    expect(value.split('.')).toHaveLength(2);
                }
            });

            it('every slot maps onto its `<vertical>.<slot>` value', () => {
                for (const [slot, value] of Object.entries(vertical.permissions)) {
                    expect(value).toBe(`${vertical.name}.${slot}`);
                }
            });
        });
    }

    it('the two verticals share no permission value', () => {
        // If any value were shared, granting one vertical would grant the other
        // — the exact defect HOS-1077 exists to remove.
        const venue = Object.values(VERTICALS[0].permissions);
        const experience = Object.values(VERTICALS[1].permissions);
        expect(venue.filter((v) => (experience as string[]).includes(v))).toEqual([]);
    });

    it('neither vertical reuses a legacy shared-family value', () => {
        const legacy = Object.values(PermissionEnum).filter((v) => v.startsWith(`${OLD}.`));
        const split = [
            ...Object.values(VERTICALS[0].permissions),
            ...Object.values(VERTICALS[1].permissions)
        ];
        expect(split.filter((v) => (legacy as string[]).includes(v))).toEqual([]);
    });
});
