/**
 * VenueBirthdayBenefitService (HOS-2278) against in-memory models: owner reads and
 * writes with the plan gate on every write, and the public projection.
 */
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    benefitRow,
    type Harness,
    makeHarness,
    no,
    owner,
    stranger,
    VENUE_ID,
    yes
} from './group-harness';

let h: Harness;

beforeEach(() => {
    h = makeHarness();
});

const body = (over: Record<string, unknown> = {}) => ({
    titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: '' },
    descriptionI18n: { es: 'Para el cumpleañero', en: '', pt: '' },
    minPartySize: 6,
    requiresId: true,
    validWeekdays: [5, 6],
    ...over
});

describe('getForOwner', () => {
    it('is null when the venue never set one', async () => {
        const result = await h.benefitService().getForOwner({ actor: owner, venueId: VENUE_ID });
        expect(result.data).toEqual({ benefit: null });
    });

    it('returns the owner view with explicit fields only', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow({ minPartySize: 4 }));
        const result = await h.benefitService().getForOwner({ actor: owner, venueId: VENUE_ID });
        expect(Object.keys(result.data!.benefit!).sort()).toEqual([
            'descriptionI18n',
            'isActive',
            'minPartySize',
            'requiresId',
            'titleI18n',
            'validWeekdays',
            'venueId'
        ]);
    });

    it('answers 404 to someone who does not own the venue', async () => {
        const result = await h.benefitService().getForOwner({ actor: stranger, venueId: VENUE_ID });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('upsert', () => {
    const upsert = (input: unknown, isOwnerEntitled = yes, actor = owner) =>
        h.benefitService().upsert({ actor, venueId: VENUE_ID, input, isOwnerEntitled });

    it('refuses without the key: 403 ENTITLEMENT_REQUIRED, nothing stored', async () => {
        const result = await upsert(body(), no);
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(h.benefits.rows.size).toBe(0);
    });

    it('answers 404 to a stranger before it reads the plan', async () => {
        const entitled = vi.fn(async () => true);
        const result = await upsert(body(), entitled, stranger);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(entitled).not.toHaveBeenCalled();
    });

    it('saves the benefit, active by default, and a second save replaces it (one per venue)', async () => {
        await upsert(body());
        const second = await upsert(body({ titleI18n: { es: 'Brindis', en: '', pt: '' } }));

        expect(second.data?.benefit).toMatchObject({ isActive: true, minPartySize: 6 });
        expect(h.benefits.rows.size).toBe(1);
        expect(h.benefits.rows.get(VENUE_ID)?.titleI18n.es).toBe('Brindis');
    });

    it.each([
        ['a minimum party of 1', { minPartySize: 1 }],
        ['a weekday of 7', { validWeekdays: [7] }],
        ['no weekdays at all', { validWeekdays: [] }],
        [
            'a 301 character description',
            { descriptionI18n: { es: 'x'.repeat(301), en: '', pt: '' } }
        ],
        ['no Spanish title', { titleI18n: { es: '', en: 'x', pt: '' } }],
        ['an unknown field', { dni: '1' }]
    ])('rejects %s (400)', async (_label, over) => {
        const result = await upsert(body(over));
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(h.benefits.rows.size).toBe(0);
    });
});

describe('deactivate', () => {
    const deactivate = (isOwnerEntitled = yes) =>
        h.benefitService().deactivate({ actor: owner, venueId: VENUE_ID, isOwnerEntitled });

    it('refuses without the key and leaves the benefit active', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow());
        const result = await deactivate(no);
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(h.benefits.rows.get(VENUE_ID)?.isActive).toBe(true);
    });

    it('turns it off', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow());
        const result = await deactivate();
        expect(result.data?.benefit.isActive).toBe(false);
    });

    it('is 404 when the venue has none', async () => {
        const result = await deactivate();
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('public projection', () => {
    it('shows only the sign: no venue id, audit or owner fields', () => {
        const shown = h
            .benefitService()
            .publicProjection({ benefit: benefitRow({ minPartySize: 4 }) });
        expect(Object.keys(shown!).sort()).toEqual([
            'description',
            'minPartySize',
            'requiresId',
            'title',
            'validWeekdays'
        ]);
    });

    it('is null for none, inactive or deleted', () => {
        const svc = h.benefitService();
        expect(svc.publicProjection({ benefit: null })).toBeNull();
        expect(svc.publicProjection({ benefit: benefitRow({ isActive: false }) })).toBeNull();
        expect(svc.publicProjection({ benefit: benefitRow({ deletedAt: new Date() }) })).toBeNull();
    });

    it('getPublicForVenue hides the benefit when the owner lacks the key (fail closed)', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow());
        const hidden = await h
            .benefitService()
            .getPublicForVenue({ venueId: VENUE_ID, isOwnerEntitled: no });
        const shown = await h
            .benefitService()
            .getPublicForVenue({ venueId: VENUE_ID, isOwnerEntitled: yes });
        expect(hidden.data).toEqual({ benefit: null });
        expect(shown.data?.benefit?.title.es).toBe('Postre gratis');
    });

    it('getPublicForVenue shows nothing for an unpublished venue', async () => {
        h.benefits.rows.set(VENUE_ID, benefitRow());
        h.venue.publicationStatus = PublicationStatusEnum.DRAFT;
        const result = await h
            .benefitService()
            .getPublicForVenue({ venueId: VENUE_ID, isOwnerEntitled: yes });
        expect(result.data).toEqual({ benefit: null });
    });
});
