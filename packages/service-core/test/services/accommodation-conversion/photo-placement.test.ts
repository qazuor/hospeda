/** HOS-55 U13.9 — where each photo of a conversion ends, and what does not fit. */
import { type ConversionPlan, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildConversionPreview,
    buildConversionProposal
} from '../../../src/services/accommodation-conversion';
import {
    type ConversionPhotoCaps,
    placeConversionPhotos
} from '../../../src/services/accommodation-conversion/photo-placement';
import { complex, countingIds, listing, photo, sourceOf, uuid } from './conversion.fixtures';

const source = sourceOf([
    listing(1),
    listing(2, {
        // Its cover is not its first photo.
        photos: [
            photo(uuid(201)),
            photo(uuid(202), { sortOrder: 1, isFeatured: true }),
            photo(uuid(203), { sortOrder: 2, state: 'archived' })
        ]
    }),
    listing(3)
]);

/** Every visible photo in the general gallery, or in the group of its listing. */
function planOf(destination: 'GENERAL' | 'GROUP'): ConversionPlan {
    const plan = buildConversionProposal({ source, family: 'COMPLEX', newId: countingIds() });
    return {
        ...plan,
        photos: source.listings.flatMap(({ id, photos }) =>
            photos.map((item) => {
                const photoId = item.id as never;
                const groupId = plan.groups.find((group) => group.sourceListingId === id)?.id;
                if (item.state === 'archived') return { destination: 'ARCHIVED' as const, photoId };
                return destination === 'GENERAL' || photoId === plan.coverPhotoId || !groupId
                    ? { destination: 'GENERAL' as const, photoId }
                    : { destination, photoId, groupId };
            })
        )
    };
}
const place = (plan: ConversionPlan, caps?: ConversionPhotoCaps) =>
    placeConversionPhotos({ source, plan, caps }).map(
        ({ photo: { id }, isArchived, sortOrder }) =>
            `${Number(id.slice(-3))}${isArchived ? ' archived' : ` ${sortOrder}`}`
    );

describe('order', () => {
    it('the listing that stays first, then each origin with its old cover first', () => {
        expect(place(planOf('GENERAL'))).toEqual([
            '101 0',
            '102 1',
            '202 2',
            '201 3',
            '203 archived',
            '301 4',
            '302 5'
        ]);
    });

    it('follows the units of the plan, whatever order the listings were read in', () => {
        const plan = planOf('GENERAL');
        const moved = { ...plan, units: [...plan.units].reverse() };
        expect(place(moved)).toEqual([
            '101 0',
            '102 1',
            '301 2',
            '302 3',
            '202 4',
            '201 5',
            '203 archived'
        ]);
        const reversed = { ...source, listings: [...source.listings].reverse() };
        expect(placeConversionPhotos({ source: reversed, plan })).toEqual(
            placeConversionPhotos({ source, plan })
        );
    });
});

describe('caps', () => {
    it('the gallery does not count the cover', () => {
        expect(place(planOf('GENERAL'), { gallery: 2, unitGroup: 1 })).toEqual([
            '101 0',
            '102 1',
            '202 2',
            '201 archived',
            '203 archived',
            '301 archived',
            '302 archived'
        ]);
    });

    it('nor the photo a complex sent to replace its cover', () => {
        const proposal = photo(uuid(104), { sortOrder: 8, isCoverProposal: true });
        const own = complex();
        const into = sourceOf([complex({ photos: [...own.photos, proposal] }), listing(2)]);
        const plan = buildConversionProposal({
            source: into,
            family: 'COMPLEX',
            newId: countingIds()
        });
        const general = {
            ...plan,
            photos: plan.photos.map(({ photoId }) => ({ destination: 'GENERAL' as const, photoId }))
        };
        const placed = placeConversionPhotos({
            source: into,
            plan: general,
            caps: { gallery: 2, unitGroup: 1 }
        });
        // One place is taken by the photo 102; the cover and the proposal take none.
        expect(placed.map(({ isArchived }) => isArchived)).toEqual([false, true]);
    });

    it('the cover never is archived, though it is the last one', () => {
        const plan = { ...planOf('GENERAL'), coverPhotoId: uuid(302) as never };
        expect(place(plan, { gallery: 1, unitGroup: 1 })).toEqual([
            '101 0',
            '102 archived',
            '202 archived',
            '201 archived',
            '203 archived',
            '301 archived',
            '302 1'
        ]);
    });

    it('each group has its own, and what is over it keeps its group', () => {
        const plan = planOf('GROUP');
        expect(place(plan, { gallery: 1, unitGroup: 1 })).toEqual([
            '101 0',
            '102 0',
            '202 0',
            '201 archived',
            '203 archived',
            '301 0',
            '302 archived'
        ]);
        const over = placeConversionPhotos({
            source,
            plan,
            caps: { gallery: 1, unitGroup: 1 }
        }).find((item) => item.photo.id === uuid(201));
        expect(over?.unitGroupId).toBe(plan.groups[1]?.id);
    });

    it.each([UNLIMITED_LIMIT_VALUE, 0, undefined])('%s archives nothing', (cap) => {
        const caps = cap === undefined ? undefined : { gallery: cap, unitGroup: cap };
        expect(place(planOf('GENERAL'), caps).filter((item) => item.includes('arch'))).toEqual([
            '203 archived'
        ]);
    });
});

describe('what cannot be placed, and what the owner is told', () => {
    it('a photo the plan does not name is an error, never lost in silence', () => {
        expect(() => place({ ...planOf('GENERAL'), photos: [] })).toThrow('no place for the photo');
    });

    it('the preview counts the same photos, without the one that already was archived', () => {
        const plan = planOf('GENERAL');
        const { notices } = buildConversionPreview({
            source,
            plan,
            maxUnits: 10,
            unitsInUse: 0,
            photoCaps: { gallery: 2, unitGroup: 1 }
        });
        expect(notices).toContainEqual({ code: 'PHOTOS_ARCHIVED', count: 3 });
    });

    it('without a plan for units, says how many photos each group has', () => {
        const noticesOf = (destination: 'GENERAL' | 'GROUP', unitGroup: number) =>
            buildConversionPreview({
                source,
                plan: planOf(destination),
                maxUnits: 0,
                unitsInUse: 0,
                photoCaps: { gallery: 50, unitGroup }
            }).notices.filter(({ code }) => code === 'GROUP_PHOTOS_DEPEND_ON_PLAN');
        const [target, second, third] = planOf('GROUP').groups.map(({ id }) => id);
        expect(noticesOf('GROUP', 0)).toEqual([
            {
                code: 'GROUP_PHOTOS_DEPEND_ON_PLAN',
                // Neither the cover nor the photo that already was archived.
                groups: [
                    { groupId: target, photos: 1 },
                    { groupId: second, photos: 2 },
                    { groupId: third, photos: 2 }
                ]
            }
        ]);
        expect(noticesOf('GROUP', 5)).toEqual([]);
        expect(noticesOf('GENERAL', 0)).toEqual([]);
    });
});
