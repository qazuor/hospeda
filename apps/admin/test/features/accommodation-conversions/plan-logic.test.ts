import {
    type ConversionPlan,
    ConversionPlanSchema,
    UNIT_GROUP_MAX_PRICE_MINOR
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    changeFamily,
    placeAmenity,
    placePhoto,
    setForListing
} from '@/features/accommodation-conversions/utils/plan-edits';
import {
    isSamePlan,
    openPlan,
    refitPlan
} from '@/features/accommodation-conversions/utils/plan-fit';
import {
    addUnit,
    type ConversionDraft,
    changeGroupSource,
    moveListing,
    removeUnit
} from '@/features/accommodation-conversions/utils/plan-groups';
import {
    readConversionCurrency,
    readPriceMinor,
    writePriceMinor
} from '@/features/accommodation-conversions/utils/plan-money';
import {
    EXISTING_GROUP,
    factsOf,
    GRILL,
    groupId,
    POOL,
    photoId,
    proposal,
    proposalToExisting,
    SECOND,
    TARGET,
    THIRD,
    unitId,
    uuid,
    WIFI
} from './conversion.fixtures';

const open = (plan: ConversionPlan): ConversionDraft => ({ plan, remembered: {} });
const groupsOf = (plan: ConversionPlan, amenityId: string) => {
    const amenity = plan.amenities.find((one) => one.amenityId === amenityId);
    return amenity?.scope === 'UNIT' ? amenity.groupIds : amenity?.scope;
};
const placeOf = (plan: ConversionPlan, id: string) => {
    const photo = plan.photos.find((one) => one.photoId === id);
    return photo?.destination === 'GROUP' ? photo.groupId : photo?.destination;
};

/** Every listing, photo and amenity of the proposal is still named once, and the API takes it. */
function expectComplete(plan: ConversionPlan, of = proposal()) {
    expect(ConversionPlanSchema.safeParse(plan).error?.issues).toBeUndefined();
    const ids = (one: ConversionPlan) => ({
        listings: one.units.flatMap(({ sourceListingId }) => sourceListingId ?? []).sort(),
        photos: one.photos.map((photo) => photo.photoId).sort(),
        amenities: one.amenities.map(({ amenityId }) => amenityId).sort()
    });
    expect(ids(plan)).toEqual(ids(of));
}

describe('joining and separating listings', () => {
    const facts = factsOf(proposal());

    it('joins two listings keeping the unit, the name, the photo and the amenities', () => {
        const { plan } = moveListing({
            draft: open(proposal()),
            facts,
            listingId: THIRD,
            to: groupId(2)
        });

        expectComplete(plan);
        expect(plan.groups.map(({ id }) => id)).toEqual([groupId(1), groupId(2)]);
        expect(plan.units.find(({ id }) => id === unitId(3))).toMatchObject({
            groupId: groupId(2),
            name: 'Cabaña Sauce'
        });
        expect(placeOf(plan, photoId(3, 1))).toBe(groupId(2));
        expect(groupsOf(plan, POOL)).toEqual([groupId(2)]);
        expect(groupsOf(plan, GRILL)).toEqual([groupId(1), groupId(2)]);
        expect(groupsOf(plan, WIFI)).toBe('ALL');
    });

    it('gives back to a separated listing the data it had, edits included', () => {
        const edited = proposal();
        const own = edited.groups[2];
        if (!own) throw new Error('Missing group');
        const start = {
            ...edited,
            groups: [...edited.groups.slice(0, 2), { ...own, capacity: 9 }]
        };
        const joined = moveListing({
            draft: open(start),
            facts,
            listingId: THIRD,
            to: groupId(2)
        });
        const { plan } = moveListing({
            draft: joined,
            facts,
            listingId: THIRD,
            to: null,
            newId: () => uuid(77)
        });

        expectComplete(plan);
        expect(plan.groups.at(-1)).toMatchObject({
            id: uuid(77),
            sourceListingId: THIRD,
            name: 'Cabaña Sauce',
            capacity: 9
        });
        expect(placeOf(plan, photoId(3, 1))).toBe(uuid(77));
        expect(groupsOf(plan, POOL)).toEqual([uuid(77)]);
        expect(placeOf(plan, photoId(2, 1))).toBe(groupId(2));
    });

    it('leaves the group with data of one of its own when its source goes away', () => {
        const joined = moveListing({
            draft: open(proposal()),
            facts,
            listingId: THIRD,
            to: groupId(2)
        });
        const { plan } = moveListing({ draft: joined, facts, listingId: SECOND, to: groupId(1) });

        expectComplete(plan);
        expect(plan.groups.find(({ id }) => id === groupId(2))).toMatchObject({
            sourceListingId: THIRD,
            name: 'Cabaña Sauce'
        });
        expect(placeOf(plan, photoId(2, 1))).toBe(groupId(1));
        expect(groupsOf(plan, GRILL)).toEqual([groupId(1)]);
    });

    it('takes the added units along when the last listing of a group leaves', () => {
        const withAdded = addUnit({
            plan: proposal(),
            groupId: groupId(3),
            newId: () => uuid(88)
        });
        const { plan } = moveListing({
            draft: open(withAdded),
            facts,
            listingId: THIRD,
            to: groupId(1)
        });
        expectComplete(plan);
        expect(plan.units.find(({ id }) => id === uuid(88))?.groupId).toBe(groupId(1));
    });

    it('changes where the data comes from and remembers the one it had', () => {
        const joined = moveListing({
            draft: open(proposal()),
            facts,
            listingId: THIRD,
            to: groupId(2)
        });
        const change = (draft: ConversionDraft, listingId: string) =>
            changeGroupSource({ draft, facts, groupId: groupId(2), listingId });
        const other = change(joined, THIRD);
        expect(other.plan.groups[1]).toMatchObject({
            id: groupId(2),
            sourceListingId: THIRD,
            capacity: 4
        });
        expect(change(other, SECOND).plan).toEqual(joined.plan);
        expect(change(joined, TARGET)).toBe(joined);
    });

    it('does not repeat a name for an added unit and never removes the one of a listing', () => {
        const first = addUnit({ plan: proposal(), groupId: groupId(1) });
        const second = addUnit({ plan: first, groupId: groupId(1) });
        expect(second.units.slice(3).map(({ name }) => name)).toEqual([
            'Cabaña Ceibo 2',
            'Cabaña Ceibo 3'
        ]);
        expect(ConversionPlanSchema.safeParse(second).success).toBe(true);
        expect(removeUnit({ plan: second, unitId: unitId(1) }).units).toHaveLength(5);
        const added = second.units[3];
        expect(removeUnit({ plan: second, unitId: added?.id ?? '' }).units).toHaveLength(4);
    });
});

describe('a target that already has units', () => {
    const facts = factsOf(proposalToExisting(), true);

    it('joins an origin to a group of the target: its photos go general, its amenities leave', () => {
        const { plan } = moveListing({
            draft: open(proposalToExisting()),
            facts,
            listingId: THIRD,
            to: EXISTING_GROUP
        });
        expect(ConversionPlanSchema.safeParse(plan).success).toBe(true);
        expect(plan.existingGroupIds).toEqual([EXISTING_GROUP]);
        expect(plan.groups.map(({ id }) => id)).toEqual([groupId(2)]);
        expect(placeOf(plan, photoId(3, 1))).toBe('GENERAL');
        expect(plan.amenities.map(({ amenityId }) => amenityId)).toEqual([GRILL]);
    });

    it('brings everything back when it leaves that group', () => {
        const joined = moveListing({
            draft: open(proposalToExisting()),
            facts,
            listingId: THIRD,
            to: EXISTING_GROUP
        });
        const { plan } = moveListing({
            draft: joined,
            facts,
            listingId: THIRD,
            to: null,
            newId: () => groupId(3)
        });
        expect(plan).toEqual(proposalToExisting());
        expect('existingGroupIds' in plan).toBe(false);
    });
});

describe('the rest of the plan', () => {
    it('changes the category with a class, a word and a way to sell it allows', () => {
        const hotel = changeFamily({ plan: proposal(), family: 'HOTEL' });
        expect(hotel).toMatchObject({ family: 'HOTEL', type: 'HOTEL', unitNoun: 'ROOM' });
        const byBed = {
            ...hotel,
            groups: hotel.groups.map((one) => ({ ...one, saleMode: 'BED' as const }))
        };
        const back = changeFamily({ plan: byBed, family: 'COMPLEX' });
        expect(back.groups.map(({ saleMode }) => saleMode)).toEqual(['UNIT', 'UNIT', 'UNIT']);
        expectComplete(back);
    });

    it('never leaves an amenity without a place', () => {
        const plan = proposal();
        expect(placeAmenity({ plan, amenityId: POOL, groupIds: [] })).toBe(plan);
        expect(groupsOf(placeAmenity({ plan, amenityId: POOL, groupIds: null }), POOL)).toBe('ALL');
    });

    it('takes the cover away from a photo that is not general any more', () => {
        const plan = proposal();
        const moved = placePhoto({ plan, photoId: photoId(1, 1), place: groupId(2) });
        expect(moved.coverPhotoId).toBeNull();
        expect(placeOf(moved, photoId(1, 1))).toBe(groupId(2));
        expectComplete(moved);
        const other = placePhoto({ plan, photoId: photoId(1, 2), place: 'ARCHIVED' });
        expect(other.coverPhotoId).toBe(photoId(1, 1));
    });

    it('adds, replaces and removes what is written about a listing', () => {
        const a = { listingId: 'a', value: 1 };
        const b = { listingId: 'b', value: 2 };
        const both = setForListing({ entries: [a], listingId: 'b', entry: b });
        expect(both).toEqual([a, b]);
        expect(setForListing({ entries: both, listingId: 'a', entry: { ...a, value: 3 } })).toEqual(
            [{ ...a, value: 3 }, b]
        );
        expect(setForListing({ entries: both, listingId: 'a', entry: null })).toEqual([b]);
    });
});

describe('opening a saved plan', () => {
    const facts = factsOf(proposal());
    const input = {
        facts,
        existingGroupIds: new Set<string>(),
        featureIds: new Set<string>(),
        approvedPhotoIds: new Set([photoId(1, 1), photoId(1, 2)])
    };

    it('starts from the proposal, or from the saved plan untouched', () => {
        expect(openPlan({ ...input, saved: null }).origin).toBe('proposal');
        const saved = moveListing({
            draft: open(proposal()),
            facts,
            listingId: THIRD,
            to: groupId(2)
        }).plan;
        const opened = openPlan({ ...input, saved });
        expect(opened.origin).toBe('saved');
        expect(opened.draft.plan).toEqual(saved);
    });

    it('works when the proposal has other ids for the same listings', () => {
        const text = JSON.stringify(proposal())
            .replaceAll(groupId(1), uuid(501))
            .replaceAll(groupId(2), uuid(502))
            .replaceAll(groupId(3), uuid(503));
        const opened = openPlan({
            ...input,
            facts: factsOf(ConversionPlanSchema.parse(JSON.parse(text))),
            saved: proposal()
        });
        expect(opened.origin).toBe('saved');
    });

    it('adds the photos and amenities that are new and drops the ones that are gone', () => {
        const before = proposal();
        const saved = {
            ...before,
            photos: [
                ...before.photos.filter((photo) => photo.photoId !== photoId(3, 1)),
                { destination: 'GENERAL', photoId: uuid(999) }
            ],
            amenities: before.amenities.filter(({ amenityId }) => amenityId !== POOL),
            addedFeatureIds: [uuid(998)]
        };
        const { draft, origin } = openPlan({ ...input, saved });
        expect(origin).toBe('adjusted');
        expectComplete(draft.plan);
        expect(placeOf(draft.plan, photoId(3, 1))).toBe(groupId(3));
        expect(groupsOf(draft.plan, POOL)).toEqual([groupId(3)]);
        expect(draft.plan.addedFeatureIds).toEqual([]);
    });

    it('drops a cover that is not approved', () => {
        const { draft } = openPlan({
            ...input,
            approvedPhotoIds: new Set(),
            saved: proposal()
        });
        expect(draft.plan.coverPhotoId).toBeNull();
    });

    it('takes a unit out of a group the target no longer has', () => {
        const existing = factsOf(proposalToExisting(), true);
        const saved = moveListing({
            draft: open(proposalToExisting()),
            facts: existing,
            listingId: THIRD,
            to: EXISTING_GROUP
        }).plan;
        const base = { ...input, facts: existing, saved };
        expect(openPlan({ ...base, existingGroupIds: new Set([EXISTING_GROUP]) }).origin).toBe(
            'saved'
        );
        const { draft } = openPlan(base);
        expectComplete(draft.plan, proposalToExisting());
        expect(draft.plan.existingGroupIds).toBeUndefined();
    });

    it('starts again when the saved plan cannot be read', () => {
        expect(openPlan({ ...input, saved: { family: 'COMPLEX' } }).origin).toBe('discarded');
    });

    it('gives a listing back what was written for it when its group is gone', () => {
        const now = factsOf(proposalToExisting(), true);
        const [first, ...others] = proposalToExisting().groups;
        const own = first?.sourceListingId as string;
        const written = {
            ...proposalToExisting(),
            groups: [{ ...first, priceMinor: 4_000_000 }, ...others]
        };
        const base = { ...input, facts: now, existingGroupIds: new Set<string>() };
        const draft = moveListing({
            draft: open(written as ConversionPlan),
            facts: now,
            listingId: own,
            to: EXISTING_GROUP
        });
        const refitted = refitPlan({ ...base, before: now, draft });
        const group = refitted?.draft.plan.groups.find((one) => one.sourceListingId === own);
        expect(group?.priceMinor).toBe(4_000_000);
    });

    it('does not adjust a plan on the screen to other listings', () => {
        const draft = open(proposal());
        const refit = (now: ConversionPlan) =>
            refitPlan({ ...input, draft, before: facts, facts: factsOf(now) });
        const fewer = { ...proposal(), groups: proposal().groups.slice(0, 2) };
        expect(refit(fewer)).toBeNull();
        expect(refit(proposal())).toMatchObject({ isChanged: false, newIds: new Set() });
    });

    it('compares plans without looking at the order of the keys', () => {
        const reversed = Object.fromEntries(Object.entries(proposal()).reverse());
        expect(isSamePlan(reversed, proposal())).toBe(true);
        expect(isSamePlan({ ...reversed, unitNoun: 'HOUSE' }, proposal())).toBe(false);
        expect(isSamePlan(null, null)).toBe(false);
    });
});

describe('prices', () => {
    it.each([
        ['15000', 1_500_000],
        ['15.000', 1_500_000],
        ['15.000,50', 1_500_050],
        ['15000,5', 1_500_050],
        ['15000.50', 1_500_050],
        ['1,15', 115],
        ['8,29', 829],
        ['1136,10', 113_610],
        ['0,01', 1],
        [' 100 ', 10_000]
    ])('reads «%s» as %i centavos', (text, priceMinor) => {
        expect(readPriceMinor(text)).toEqual({ ok: true, priceMinor });
        const again = readPriceMinor(writePriceMinor(priceMinor));
        expect(again).toEqual({ ok: true, priceMinor });
    });

    it.each([
        ['', 'required'],
        ['   ', 'required'],
        ['0', 'notPositive'],
        ['0,00', 'notPositive'],
        ['0,0001', 'unclear'],
        ['-5', 'notPositive'],
        ['mil', 'invalid'],
        ['15,000', 'unclear'],
        ['1,234', 'unclear'],
        ['99999999999999999999', 'tooHigh'],
        [String(UNIT_GROUP_MAX_PRICE_MINOR / 100 + 1), 'tooHigh']
    ])('refuses «%s»: %s', (text, problem) => {
        expect(readPriceMinor(text)).toEqual({ ok: false, problem });
    });

    it('asks for a correction only to the listing in another currency', () => {
        const plan = proposal({ currency: 'USD', priceMinor: 9000 });
        const read = (one: ConversionPlan) =>
            readConversionCurrency({ plan: one, facts: factsOf(plan), existingCurrency: null });
        expect(read(plan)).toEqual({ currency: 'ARS', mismatchedIds: [THIRD] });
        const correct = (currency: string) =>
            ({
                ...plan,
                priceCorrections: [{ listingId: THIRD, priceMinor: 100, currency, reason: 'x' }]
            }) as ConversionPlan;
        expect(read(correct('ARS')).mismatchedIds).toEqual([]);
        expect(read(correct('BRL')).mismatchedIds).toEqual([THIRD]);
    });

    it('takes the currency of a target that already has units', () => {
        const plan = proposalToExisting();
        const { currency, mismatchedIds } = readConversionCurrency({
            plan,
            facts: factsOf(plan, true),
            existingCurrency: 'USD' as never
        });
        expect(currency).toBe('USD');
        expect(mismatchedIds).toEqual([SECOND, THIRD]);
    });
});
