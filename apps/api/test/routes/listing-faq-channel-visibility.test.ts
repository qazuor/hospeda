/**
 * Regression suite for H-119 / H-59 and HOS-400: the FAQ channel-visibility flags
 * (`isVisibleOnListing`, `isUsableByAi`) must reach the service on
 * `POST`/`PUT /protected/{accommodations,venues,experiences}/:id/faqs`, table-driven
 * over the three listing entities that carry them.
 *
 * HOS-2807 T-6.5 merged three twins into this file:
 * `accommodation-faq-channel-visibility.test.ts`, `venue-faq-channel-visibility.test.ts`
 * and `experience-faq-channel-visibility.test.ts`. They differed only in the entity;
 * every row runs the union of their assertions.
 *
 * ## The bug (H-119, accommodation)
 *
 * `POST`/`PUT` on `/protected/accommodations/:id/faqs` declared
 * `FaqCreatePayloadSchema` / `FaqUpdatePayloadSchema` as their `requestBody`.
 * Those are a `.pick()` of three text fields; the two HOS-393 flags are not in
 * them. Zod strips unknown keys, so `isVisibleOnListing: false` died at the HTTP
 * boundary. The service schema DID declare both flags, the web client DID send
 * them, and the request answered `200`, so a FAQ the owner marked private was
 * written and served public. HOS-400 adopted the flags into venue and experience.
 *
 * ## Why this file exists even though a guard covers the schema choice
 *
 * The contract broke BETWEEN two layers that each test correctly. The
 * `faq-payload-schema` rule of `scripts/check-api-static-guards.ts` proves the route
 * DECLARES `FaqWithChannelVisibility{Create,Update}PayloadSchema`; it does not prove
 * the flags reach the service call. This file spies on the service input, not on the
 * status code. Admin-tier FAQ routes are covered by that guard rather than duplicated
 * here: a missing schema on a route is a call-site problem, and a guard states that
 * invariant once for every present and future route.
 *
 * @module test/routes/listing-faq-channel-visibility
 */

import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks: one add/update pair per entity, and the actor the current row runs as.
// ---------------------------------------------------------------------------
const { mocks, mockActor } = vi.hoisted(() => {
    const faqPair = () => ({ add: vi.fn(), update: vi.fn() });
    return {
        mocks: { accommodation: faqPair(), venue: faqPair(), experience: faqPair() },
        mockActor: {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            roles: ['HOST'],
            permissions: [] as string[]
        }
    };
});

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return { addFaq: mocks.accommodation.add, updateFaq: mocks.accommodation.update };
        }),
        addVenueFaq: mocks.venue.add,
        updateVenueFaq: mocks.venue.update,
        addExperienceFaq: mocks.experience.add,
        updateExperienceFaq: mocks.experience.update
    };
});

vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return { ...actual, getActorFromContext: () => mockActor };
});

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

/** The edit entitlement key of each vertical the ports are asked about. */
const EDIT_KEY_BY_VERTICAL: Readonly<Record<string, string>> = {
    [VerticalEnum.ACCOMMODATION]: 'edit_accommodation_info',
    [VerticalEnum.VENUE]: 'edit_venue_info',
    [VerticalEnum.EXPERIENCE]: 'edit_experience_info'
};

vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: { ownerId: mockActor.id, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: mockActor.id
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: EDIT_KEY_BY_VERTICAL[vertical] as string, value: 1, strategy: 'MAX' }
                ]
            })
    })
}));

// ---------------------------------------------------------------------------
// Import app AFTER mocks
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** One listing entity whose protected FAQ routes carry the channel flags. */
interface FaqEntityRow {
    readonly entity: 'accommodation' | 'venue' | 'experience';
    /** URL segment under `/api/v1/protected/`. */
    readonly segment: string;
    /** Parent-id key on the FAQ row. */
    readonly idKey: 'accommodationId' | 'venueId' | 'experienceId';
    readonly listingId: string;
    readonly faqId: string;
    /** Permissions of the owner actor for this entity. */
    readonly permissions: readonly string[];
    readonly add: Mock;
    readonly update: Mock;
    /**
     * Position of the `{ faq }` input among the service call's arguments: the
     * `AccommodationService` methods take `(actor, input)`, the standalone venue and
     * experience helpers take `(model, actor, input)`.
     */
    readonly inputArg: 1 | 2;
    readonly question: string;
    readonly answer: string;
}

const ROWS: readonly FaqEntityRow[] = [
    {
        entity: 'accommodation',
        segment: 'accommodations',
        idKey: 'accommodationId',
        listingId: '00000000-0000-4000-8000-000000000001',
        faqId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
        permissions: ['accommodation.update.own', 'access.panelProtected'],
        add: mocks.accommodation.add,
        update: mocks.accommodation.update,
        inputArg: 1,
        question: '¿A qué hora es el check-in y el check-out?',
        answer: 'El check-in es desde las 14:00 y el check-out hasta las 10:00.'
    },
    {
        entity: 'venue',
        segment: 'venues',
        idKey: 'venueId',
        listingId: '00000000-0000-4000-8000-000000000002',
        faqId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
        permissions: ['venue.editOwn', 'access.panelProtected'],
        add: mocks.venue.add,
        update: mocks.venue.update,
        inputArg: 2,
        question: '¿Tienen menú apto para celíacos?',
        answer: 'Sí, todas las opciones sin TACC están marcadas en la carta.'
    },
    {
        entity: 'experience',
        segment: 'experiences',
        idKey: 'experienceId',
        listingId: '00000000-0000-4000-8000-000000000003',
        faqId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03',
        permissions: ['experience.editOwn', 'access.panelProtected'],
        add: mocks.experience.add,
        update: mocks.experience.update,
        inputArg: 2,
        question: '¿Hay un límite de peso para hacer la actividad?',
        answer: 'Sí, el límite es de 120 kg por participante.'
    }
];

/**
 * A complete FAQ row, shaped to satisfy the entity's `*FaqSingleOutputSchema`.
 *
 * The route factory validates the RESPONSE against the declared schema and
 * answers `500 INTERNAL_ERROR` when it does not match, so a partial fixture
 * here would mask the very assertions this file exists to make.
 */
const buildFaqRow = (row: FaqEntityRow) => ({
    id: row.faqId,
    [row.idKey]: row.listingId,
    question: row.question,
    answer: row.answer,
    category: null,
    displayOrder: 0,
    isVisibleOnListing: false,
    isUsableByAi: false,
    lifecycleState: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdById: null,
    updatedById: null
});

/** Placeholder session token; the actor itself comes from the mocked `getActorFromContext`. */
const FAKE_SESSION = 'test-protected-token';

/** `user-agent` is required by the global validation middleware. */
const HEADERS = {
    'Content-Type': 'application/json',
    'user-agent': 'vitest',
    Accept: 'application/json',
    Authorization: ['Bearer', FAKE_SESSION].join(' ')
} as const;

/** The `{ faq }` input the route handed the service on its first call. */
const faqInputOf = ({ mock, row }: { readonly mock: Mock; readonly row: FaqEntityRow }) =>
    (mock.mock.calls[0]?.[row.inputArg] as { faq: unknown }).faq;

describe('FAQ channel-visibility flags reach the service (H-119 / H-59, HOS-400)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe.each(ROWS)('$entity', (row) => {
        const ADD_URL = `/api/v1/protected/${row.segment}/${row.listingId}/faqs`;
        const UPDATE_URL = `${ADD_URL}/${row.faqId}`;
        const { question: QUESTION, answer: ANSWER } = row;

        beforeEach(() => {
            vi.clearAllMocks();
            mockActor.permissions = [...row.permissions];
            row.add.mockResolvedValue({ data: { faq: buildFaqRow(row) }, error: undefined });
            row.update.mockResolvedValue({ data: { faq: buildFaqRow(row) }, error: undefined });
        });

        describe('POST /{id}/faqs', () => {
            it('hands the service isVisibleOnListing:false and isUsableByAi:false', async () => {
                const res = await app.request(ADD_URL, {
                    method: 'POST',
                    headers: HEADERS,
                    body: JSON.stringify({
                        question: QUESTION,
                        answer: ANSWER,
                        isVisibleOnListing: false,
                        isUsableByAi: false
                    })
                });

                expect(res.status).toBe(201);
                expect(row.add).toHaveBeenCalledTimes(1);

                // Exact comparison on the faq payload. `expect.objectContaining` is
                // deliberately avoided: it cannot fail on a MISSING key, which is
                // exactly how H-119 survived every existing test on accommodation.
                expect(faqInputOf({ mock: row.add, row })).toEqual({
                    question: QUESTION,
                    answer: ANSWER,
                    isVisibleOnListing: false,
                    isUsableByAi: false
                });
            });

            it('defaults both flags to true when the client does not send them', async () => {
                // On CREATE the flags carry `.default(true)`, deliberately: a client
                // that predates HOS-393 keeps producing valid payloads and its FAQs
                // behave exactly as every FAQ did before the flags existed. This
                // mirrors the NOT NULL DEFAULT true columns.
                await app.request(ADD_URL, {
                    method: 'POST',
                    headers: HEADERS,
                    body: JSON.stringify({ question: QUESTION, answer: ANSWER })
                });

                expect(faqInputOf({ mock: row.add, row })).toEqual({
                    question: QUESTION,
                    answer: ANSWER,
                    isVisibleOnListing: true,
                    isUsableByAi: true
                });
            });
        });

        describe('PUT /{id}/faqs/{faqId}', () => {
            it('hands the service isVisibleOnListing:false on a flags-only edit', async () => {
                const res = await app.request(UPDATE_URL, {
                    method: 'PUT',
                    headers: HEADERS,
                    body: JSON.stringify({ isVisibleOnListing: false, isUsableByAi: false })
                });

                expect(res.status).toBe(200);
                expect(row.update).toHaveBeenCalledTimes(1);
                expect(faqInputOf({ mock: row.update, row })).toEqual({
                    isVisibleOnListing: false,
                    isUsableByAi: false
                });
            });

            it('leaves the flags untouched when only the question text is edited', async () => {
                // Guards against a `.default()` creeping back into the update
                // schema: it would fire on every partial edit and silently flip a
                // private FAQ back to public.
                await app.request(UPDATE_URL, {
                    method: 'PUT',
                    headers: HEADERS,
                    body: JSON.stringify({ question: QUESTION })
                });

                expect(faqInputOf({ mock: row.update, row })).toEqual({ question: QUESTION });
            });
        });

        describe('the API stops accepting what it cannot process', () => {
            it('rejects an unsupported body key with 400 instead of dropping it', async () => {
                // The core lesson of H-119: a silent discard WITH a success
                // acknowledgement is worse than a field that fails to persist,
                // because the user believes they saved. Anything the route cannot
                // process must say so.
                const res = await app.request(ADD_URL, {
                    method: 'POST',
                    headers: HEADERS,
                    body: JSON.stringify({
                        question: QUESTION,
                        answer: ANSWER,
                        isVisibleOnLisitng: false // typo: a key the route cannot honour
                    })
                });

                expect(res.status).toBe(400);
                expect(row.add).not.toHaveBeenCalled();
            });
        });
    });
});
