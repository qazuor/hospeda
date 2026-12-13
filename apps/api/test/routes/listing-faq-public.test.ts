/**
 * Public FAQ endpoints of the venue and experience verticals,
 * `GET /api/v1/public/{venues,experiences}/:id/faqs`, table-driven by entity.
 *
 * HOS-2807 T-6.5 merged four twins into this file:
 * `venue-faq-public-visibility.test.ts`, `experience-faq-public-visibility.test.ts`,
 * `venue-faq-public-schema-enforcement.test.ts` and
 * `experience-faq-public-schema-enforcement.test.ts`. Each pair differed only in the
 * entity; every row runs the union of their assertions.
 *
 * Two regressions are pinned here:
 *
 * - **SPEC-210 PR2, schema enforcement.** The route serializes through the entity's
 *   `*FaqPublicSchema` and NEVER leaks the internal-only fields `createdAt`,
 *   `updatedAt`, `createdById`, `updatedById`, `deletedAt`, `deletedById` and
 *   `lifecycleState`. The schema unit block runs unconditionally, so a schema revert
 *   is caught even in a DB-less environment.
 * - **HOS-400, hidden FAQs.** The route must not leak a FAQ marked
 *   `isVisibleOnListing: false`. `list*Faqs` (the service-core helper behind the
 *   route) is SHARED with the admin/owner read, which must stay unfiltered: a hidden
 *   FAQ must remain visible in the screen meant to manage it. So the route itself is
 *   where the filter lives, and this file asserts the ROUTE's behaviour. Mirrors
 *   `accommodation/public/getBySlug.faq-visibility.test.ts`.
 *
 * @module test/routes/listing-faq-public
 */

import {
    ExperienceFaqPublicListOutputSchema,
    ExperienceFaqPublicSchema,
    VenueFaqPublicListOutputSchema,
    VenueFaqPublicSchema
} from '@repo/schemas';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListVenueFaqs, mockListExperienceFaqs } = vi.hoisted(() => ({
    mockListVenueFaqs: vi.fn(),
    mockListExperienceFaqs: vi.fn()
}));

// The routes read through `listPublic{Venue,Experience}Faqs`; the stubs answer them so the
// response schema is reached. `ServiceError` alignment: the suite-wide service-core mock
// loads a different class than the one the error mapper checks with `instanceof` (same
// alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    listPublicVenueFaqs: mockListVenueFaqs,
    listPublicExperienceFaqs: mockListExperienceFaqs
}));

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Fields that must NEVER appear in a public FAQ response item. */
const FORBIDDEN_FIELDS = [
    'createdAt',
    'updatedAt',
    'createdById',
    'updatedById',
    'deletedAt',
    'deletedById',
    'lifecycleState'
] as const;

/** A schema the table calls `safeParse` on. */
interface ParseableSchema {
    readonly safeParse: (
        input: unknown
    ) => { readonly success: true; readonly data: unknown } | { readonly success: false };
}

/** One vertical whose public FAQ endpoint this table exercises. */
interface PublicFaqRow {
    readonly entity: 'venue' | 'experience';
    /** URL segment under `/api/v1/public/`. */
    readonly segment: string;
    /** Parent-id key on the FAQ row. */
    readonly idKey: 'venueId' | 'experienceId';
    readonly listFaqs: Mock;
    readonly publicSchema: ParseableSchema;
    readonly publicListSchema: ParseableSchema;
    /** Listing id of the HOS-400 visibility cases. */
    readonly visibilityListingId: string;
    /** Prefix of the visibility FAQ ids (`cccc…` venue, `dddd…` experience). */
    readonly visibilityFaqIdPrefix: string;
    readonly category: string;
    readonly displayOrder: number;
}

const ROWS: readonly PublicFaqRow[] = [
    {
        entity: 'venue',
        segment: 'venues',
        idKey: 'venueId',
        listFaqs: mockListVenueFaqs,
        publicSchema: VenueFaqPublicSchema,
        publicListSchema: VenueFaqPublicListOutputSchema,
        visibilityListingId: '00000000-0000-4000-8000-000000000004',
        visibilityFaqIdPrefix: 'cccccccc-cccc-4ccc-8ccc-cccccccccc0',
        category: 'Qué hacer',
        displayOrder: 1
    },
    {
        entity: 'experience',
        segment: 'experiences',
        idKey: 'experienceId',
        listFaqs: mockListExperienceFaqs,
        publicSchema: ExperienceFaqPublicSchema,
        publicListSchema: ExperienceFaqPublicListOutputSchema,
        visibilityListingId: '00000000-0000-4000-8000-000000000005',
        visibilityFaqIdPrefix: 'dddddddd-dddd-4ddd-8ddd-dddddddddd0',
        category: 'Cómo llegar',
        displayOrder: 0
    }
];

/**
 * Raw FAQ object that includes all fields from the entity's full FAQ schema
 * (including internal audit/lifecycle fields that must be stripped).
 */
const buildRawFaq = (row: PublicFaqRow) => ({
    // Public fields
    id: '223e4567-e89b-12d3-a456-426614174001',
    [row.idKey]: '223e4567-e89b-12d3-a456-426614174002',
    question: 'Is there anything I should know before I go?',
    answer: 'Yes: check the opening hours and bring a valid ID for the reservation.',
    category: row.category,
    displayOrder: row.displayOrder,
    // Audit fields: must be stripped by the public schema
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: '223e4567-e89b-12d3-a456-000000000001',
    updatedById: null,
    deletedAt: null,
    deletedById: null,
    // Lifecycle: must be stripped
    lifecycleState: 'ACTIVE'
});

describe('Public listing FAQs (SPEC-210, HOS-400)', () => {
    let app: AppOpenAPI;
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(() => {
        app = initApp();
    });

    describe.each(ROWS)('$entity', (row) => {
        const RAW_FAQ = buildRawFaq(row);
        /** Fields that must be present on every public FAQ item of this entity. */
        const REQUIRED_PUBLIC_FIELDS = ['id', row.idKey, 'question', 'answer'] as const;

        // ── Schema unit tests: ALWAYS RUN (no DB required) ───────────────────

        describe('public FAQ schema (no DB, always run) (SPEC-210)', () => {
            it('strips all audit fields and lifecycleState from a raw FAQ object', () => {
                const result = row.publicSchema.safeParse(RAW_FAQ);
                expect(result.success).toBe(true);
                if (result.success) {
                    const data = result.data as Record<string, unknown>;
                    for (const field of FORBIDDEN_FIELDS) {
                        expect(data, `field "${field}" must be absent`).not.toHaveProperty(field);
                    }
                }
            });

            it(`preserves required public fields (id, ${row.idKey}, question, answer) after parse`, () => {
                const result = row.publicSchema.safeParse(RAW_FAQ);
                expect(result.success).toBe(true);
                if (result.success) {
                    const data = result.data as Record<string, unknown>;
                    for (const field of REQUIRED_PUBLIC_FIELDS) {
                        expect(data, `field "${field}" must be present`).toHaveProperty(field);
                    }
                }
            });

            it('preserves category and displayOrder when present', () => {
                const result = row.publicSchema.safeParse(RAW_FAQ);
                expect(result.success).toBe(true);
                if (result.success) {
                    const data = result.data as Record<string, unknown>;
                    expect(data.category).toBe(row.category);
                    expect(data.displayOrder).toBe(row.displayOrder);
                }
            });

            it('parses successfully with only the required public fields (no extras)', () => {
                const minimal = {
                    id: '223e4567-e89b-12d3-a456-426614174003',
                    [row.idKey]: '223e4567-e89b-12d3-a456-426614174004',
                    question: 'Is there parking available near the place?',
                    answer: 'Yes, there is free parking on the street and a paid lot two blocks away.'
                };
                expect(row.publicSchema.safeParse(minimal).success).toBe(true);
            });

            it('the public list output schema wraps the FAQ array under the faqs key', () => {
                const result = row.publicListSchema.safeParse({ faqs: [RAW_FAQ] });
                expect(result.success).toBe(true);
                if (result.success) {
                    const { faqs } = result.data as { faqs: unknown[] };
                    expect(Array.isArray(faqs)).toBe(true);
                    const item = faqs[0] as Record<string, unknown>;
                    // Verify stripping also works through the list wrapper
                    for (const field of FORBIDDEN_FIELDS) {
                        expect(
                            item,
                            `field "${field}" must be absent in list item`
                        ).not.toHaveProperty(field);
                    }
                }
            });
        });

        // ── Route-level schema enforcement ────────────────────────────────────

        describe('GET /public/:id/faqs: schema enforcement (SPEC-210)', () => {
            const listingId = '223e4567-e89b-42d3-a456-426614174000';
            const base = `/api/v1/public/${row.segment}/${listingId}/faqs`;

            beforeEach(() => {
                row.listFaqs.mockReset();
                row.listFaqs.mockResolvedValue({ data: { faqs: [RAW_FAQ] } });
            });

            it('answers 200 without authentication', async () => {
                const res = await app.request(base, { method: 'GET', headers });

                expect(res.status).toBe(200);
                expect(row.listFaqs).toHaveBeenCalledOnce();
            });

            it('does NOT include audit or lifecycleState fields in any FAQ item', async () => {
                const res = await app.request(base, { method: 'GET', headers });

                expect(res.status).toBe(200);
                const body = await res.json();
                const items = body.data.faqs as Record<string, unknown>[];
                expect(items).toHaveLength(1);
                for (const field of FORBIDDEN_FIELDS) {
                    expect(items[0], `field "${field}" must be absent`).not.toHaveProperty(field);
                }
                for (const field of REQUIRED_PUBLIC_FIELDS) {
                    expect(items[0], `field "${field}" must be present`).toHaveProperty(field);
                }
            });

            it('drops FAQs the owner hid, soft-deleted or non-ACTIVE FAQs before they leave the route', async () => {
                row.listFaqs.mockResolvedValue({
                    data: {
                        faqs: [
                            RAW_FAQ,
                            {
                                ...RAW_FAQ,
                                id: '223e4567-e89b-42d3-a456-426614174010',
                                isVisibleOnListing: false
                            },
                            {
                                ...RAW_FAQ,
                                id: '223e4567-e89b-42d3-a456-426614174011',
                                lifecycleState: 'INACTIVE'
                            },
                            {
                                ...RAW_FAQ,
                                id: '223e4567-e89b-42d3-a456-426614174012',
                                deletedAt: new Date()
                            }
                        ]
                    }
                });

                const res = await app.request(base, { method: 'GET', headers });

                expect(res.status).toBe(200);
                const body = await res.json();
                expect((body.data.faqs as { id: string }[]).map((f) => f.id)).toEqual([RAW_FAQ.id]);
            });

            it('answers 404 NOT_FOUND when the parent listing is not publicly visible', async () => {
                row.listFaqs.mockResolvedValue({
                    error: { code: 'NOT_FOUND', message: 'Listing not found' }
                });

                const res = await app.request(base, { method: 'GET', headers });

                expect(res.status).toBe(404);
                const body = await res.json();
                expect(body.error.code).toBe('NOT_FOUND');
            });

            it(`answers 400 for a non-UUID ${row.entity} id without reaching the service`, async () => {
                const res = await app.request(`/api/v1/public/${row.segment}/not-a-uuid/faqs`, {
                    method: 'GET',
                    headers
                });

                expect(res.status).toBe(400);
                expect(row.listFaqs).not.toHaveBeenCalled();
            });
        });

        // ── Route-level hidden-FAQ regression (HOS-400) ───────────────────────

        describe('GET /public/:id/faqs never leaks a hidden FAQ (HOS-400)', () => {
            const URL = `/api/v1/public/${row.segment}/${row.visibilityListingId}/faqs`;
            const VISIBLE_FAQ = {
                id: `${row.visibilityFaqIdPrefix}1`,
                [row.idKey]: row.visibilityListingId,
                question: '¿Aceptan reservas para grupos grandes?',
                answer: 'Sí, hasta 20 personas con aviso previo.',
                category: null,
                displayOrder: 0,
                isVisibleOnListing: true,
                isUsableByAi: true,
                lifecycleState: 'ACTIVE',
                deletedAt: null
            };
            const HIDDEN_FAQ = {
                ...VISIBLE_FAQ,
                id: `${row.visibilityFaqIdPrefix}2`,
                question: '¿Hacen descuentos a grupos frecuentes?',
                answer: 'Sí, pero preferimos manejarlo por privado y no publicarlo.',
                displayOrder: 1,
                isVisibleOnListing: false
            };

            beforeEach(() => {
                vi.clearAllMocks();
            });

            it('excludes a FAQ with isVisibleOnListing:false, keeping the visible one', async () => {
                row.listFaqs.mockResolvedValue({
                    data: { faqs: [VISIBLE_FAQ, HIDDEN_FAQ] },
                    error: undefined
                });

                const res = await app.request(URL, { method: 'GET', headers });
                expect(res.status).toBe(200);

                const body = (await res.json()) as { data: { faqs: Array<{ question: string }> } };
                const questions = body.data.faqs.map((faq) => faq.question);

                expect(questions).toContain(VISIBLE_FAQ.question);
                expect(questions).not.toContain(HIDDEN_FAQ.question);
            });

            it('treats a FAQ missing the field as visible (pre-migration default)', async () => {
                const { isVisibleOnListing: _drop, ...faqWithoutField } = VISIBLE_FAQ;
                row.listFaqs.mockResolvedValue({
                    data: { faqs: [faqWithoutField] },
                    error: undefined
                });

                const res = await app.request(URL, { method: 'GET', headers });
                const body = (await res.json()) as { data: { faqs: Array<{ question: string }> } };

                expect(body.data.faqs.map((faq) => faq.question)).toContain(VISIBLE_FAQ.question);
            });
        });
    });
});
