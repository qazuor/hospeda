/**
 * Regression tests for SPEC-210 PR2 — experience FAQ public schema enforcement.
 *
 * Verifies that GET /api/v1/public/experiences/:experienceId/faqs serializes
 * responses through `ExperienceFaqPublicSchema` and NEVER leaks the internal-only
 * fields: `createdAt`, `updatedAt`, `createdById`, `updatedById`, `deletedAt`,
 * `deletedById`, and `lifecycleState`.
 *
 * The "Schema unit tests — always run (no DB required)" block runs unconditionally
 * so a schema revert is caught even in the DB-less CI environment.
 *
 * Endpoint: GET /api/v1/public/experiences/:experienceId/faqs
 */

import { ExperienceFaqPublicListOutputSchema, ExperienceFaqPublicSchema } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListFaqs } = vi.hoisted(() => ({ mockListFaqs: vi.fn() }));

// The route reads through `listPublicExperienceFaqs`; the stub answers it so the response schema is reached.
// `ServiceError` alignment: the suite-wide service-core mock loads a different class than the one the
// error mapper checks with `instanceof` (same alignment as `routes/ai/chat-route.test.ts`).
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError,
    listPublicExperienceFaqs: mockListFaqs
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

/** Fields that must be present on every public experience FAQ item. */
const REQUIRED_PUBLIC_FIELDS = ['id', 'experienceId', 'question', 'answer'] as const;

/**
 * Raw FAQ object that includes all fields from the full ExperienceFaqSchema
 * (including internal audit/lifecycle fields that must be stripped).
 */
const RAW_FAQ_WITH_FORBIDDEN_FIELDS = {
    // Public fields
    id: '123e4567-e89b-12d3-a456-426614174001',
    experienceId: '123e4567-e89b-12d3-a456-426614174002',
    question: 'How do I get to the experience meeting point?',
    answer: 'The meeting point is located at the main plaza. Look for the guide with a yellow flag.',
    category: 'Cómo llegar',
    displayOrder: 0,
    // Audit fields — must be stripped by ExperienceFaqPublicSchema
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: '123e4567-e89b-12d3-a456-000000000001',
    updatedById: null,
    deletedAt: null,
    deletedById: null,
    // Lifecycle — must be stripped
    lifecycleState: 'ACTIVE'
};

// ---------------------------------------------------------------------------
// Schema unit tests — ALWAYS RUN (no DB required)
// ---------------------------------------------------------------------------

describe('ExperienceFaqPublicSchema — unit tests (no DB, always run) (SPEC-210)', () => {
    it('strips all audit fields and lifecycleState from a raw FAQ object', () => {
        const result = ExperienceFaqPublicSchema.safeParse(RAW_FAQ_WITH_FORBIDDEN_FIELDS);
        expect(result.success).toBe(true);
        if (result.success) {
            const data = result.data as Record<string, unknown>;
            for (const field of FORBIDDEN_FIELDS) {
                expect(data, `field "${field}" must be absent`).not.toHaveProperty(field);
            }
        }
    });

    it('preserves required public fields (id, experienceId, question, answer) after parse', () => {
        const result = ExperienceFaqPublicSchema.safeParse(RAW_FAQ_WITH_FORBIDDEN_FIELDS);
        expect(result.success).toBe(true);
        if (result.success) {
            const data = result.data as Record<string, unknown>;
            for (const field of REQUIRED_PUBLIC_FIELDS) {
                expect(data, `field "${field}" must be present`).toHaveProperty(field);
            }
            // category and displayOrder are nullish — just verify they are not missing keys
            // (they may legitimately be null/undefined per BaseFaqPublicSchema)
        }
    });

    it('preserves category and displayOrder when present', () => {
        const result = ExperienceFaqPublicSchema.safeParse(RAW_FAQ_WITH_FORBIDDEN_FIELDS);
        expect(result.success).toBe(true);
        if (result.success) {
            const data = result.data as Record<string, unknown>;
            expect(data.category).toBe('Cómo llegar');
            expect(data.displayOrder).toBe(0);
        }
    });

    it('parses successfully with only the required public fields (no extras)', () => {
        const minimal = {
            id: '123e4567-e89b-12d3-a456-426614174003',
            experienceId: '123e4567-e89b-12d3-a456-426614174004',
            question: 'What should I bring to the experience?',
            answer: 'Bring comfortable shoes and a bottle of water for the activity.'
        };
        const result = ExperienceFaqPublicSchema.safeParse(minimal);
        expect(result.success).toBe(true);
    });

    it('ExperienceFaqPublicListOutputSchema wraps the FAQ array under the faqs key', () => {
        const payload = {
            faqs: [RAW_FAQ_WITH_FORBIDDEN_FIELDS]
        };
        const result = ExperienceFaqPublicListOutputSchema.safeParse(payload);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(Array.isArray(result.data.faqs)).toBe(true);
            const item = result.data.faqs[0] as Record<string, unknown>;
            // Verify stripping also works through the list wrapper
            for (const field of FORBIDDEN_FIELDS) {
                expect(item, `field "${field}" must be absent in list item`).not.toHaveProperty(
                    field
                );
            }
        }
    });
});

// ---------------------------------------------------------------------------
// Route-level regression tests
// ---------------------------------------------------------------------------

describe('GET /api/v1/public/experiences/:experienceId/faqs — schema enforcement (SPEC-210)', () => {
    let app: AppOpenAPI;
    const experienceId = '223e4567-e89b-42d3-a456-426614174000';
    const base = `/api/v1/public/experiences/${experienceId}/faqs`;
    const headers = { 'user-agent': 'vitest', accept: 'application/json' };

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        mockListFaqs.mockReset();
        mockListFaqs.mockResolvedValue({ data: { faqs: [RAW_FAQ_WITH_FORBIDDEN_FIELDS] } });
    });

    it('answers 200 without authentication', async () => {
        const res = await app.request(base, { method: 'GET', headers });

        expect(res.status).toBe(200);
        expect(mockListFaqs).toHaveBeenCalledOnce();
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
        mockListFaqs.mockResolvedValue({
            data: {
                faqs: [
                    RAW_FAQ_WITH_FORBIDDEN_FIELDS,
                    {
                        ...RAW_FAQ_WITH_FORBIDDEN_FIELDS,
                        id: '223e4567-e89b-42d3-a456-426614174010',
                        isVisibleOnListing: false
                    },
                    {
                        ...RAW_FAQ_WITH_FORBIDDEN_FIELDS,
                        id: '223e4567-e89b-42d3-a456-426614174011',
                        lifecycleState: 'INACTIVE'
                    },
                    {
                        ...RAW_FAQ_WITH_FORBIDDEN_FIELDS,
                        id: '223e4567-e89b-42d3-a456-426614174012',
                        deletedAt: new Date()
                    }
                ]
            }
        });

        const res = await app.request(base, { method: 'GET', headers });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect((body.data.faqs as { id: string }[]).map((f) => f.id)).toEqual([
            RAW_FAQ_WITH_FORBIDDEN_FIELDS.id
        ]);
    });

    it('answers 404 NOT_FOUND when the parent listing is not publicly visible', async () => {
        mockListFaqs.mockResolvedValue({
            error: { code: 'NOT_FOUND', message: 'Experience not found' }
        });

        const res = await app.request(base, { method: 'GET', headers });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
    });

    it('answers 400 for a non-UUID experience id without reaching the service', async () => {
        const res = await app.request(`/api/v1/public/experiences/not-a-uuid/faqs`, {
            method: 'GET',
            headers
        });

        expect(res.status).toBe(400);
        expect(mockListFaqs).not.toHaveBeenCalled();
    });
});
