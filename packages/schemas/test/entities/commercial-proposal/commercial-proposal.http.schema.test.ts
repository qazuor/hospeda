import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    CommercialProposalAdminSearchSchema,
    CommercialProposalContentSchema,
    CommercialProposalCreateInputSchema,
    CommercialProposalDetailSchema,
    CommercialProposalDraftInputSchema,
    CommercialProposalDraftUpdateInputSchema,
    CommercialProposalEmailPreviewInputSchema,
    CommercialProposalIssueInputSchema,
    CommercialProposalLinkedUserInputSchema,
    CommercialProposalListItemSchema,
    CommercialProposalOptionsSchema,
    CommercialProposalOutcomeInputSchema,
    CommercialProposalSendInputSchema,
    CommercialProposalSendResultSchema,
    PROPOSAL_PATH_REASONS,
    PROPOSAL_UNPROCESSABLE_REASONS
} from '../../../src/entities/commercial-proposal/index.js';

const ID = '11111111-1111-4111-8111-111111111111';
const AT = '2026-03-01T12:00:00.000Z';

const line = { vertical: 'accommodation', planVersionId: ID };

const draft = {
    recipientName: 'Ana',
    recipientEmail: 'ana@example.com',
    locale: 'es',
    lines: [line],
    amountMinor: 150_000,
    cycle: 'monthly',
    paymentMethod: 'CARD',
    validityDays: 15,
    conditions: 'current'
};

const send = {
    to: 'Ana@Example.com',
    subject: 'Propuesta',
    bodyJson: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
    },
    idempotencyKey: ID
};

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('commercial proposal request bodies (HOS-3268)', () => {
    it('fills the empty lists by default', () => {
        const parsed = CommercialProposalDraftInputSchema.parse(draft);

        expect(parsed.items).toEqual([]);
        expect(parsed.lines[0]).toMatchObject({
            entitlements: [],
            limits: [],
            complements: []
        });
    });

    it('lets two lines of one vertical through: the service refuses them (AC-1.5)', () => {
        expect(ok(CommercialProposalDraftInputSchema, { ...draft, lines: [line, line] })).toBe(
            true
        );
    });

    it.each([
        ['an extra key', { price: 1 }],
        ['a plan name sent by the client', { lines: [{ ...line, planName: 'Pro' }] }],
        ['a conditions text sent by the client', { conditionsText: 'x' }],
        ['a fractional amount', { amountMinor: 1.5 }],
        ['an amount of 0', { amountMinor: 0 }],
        ['an unsafe amount', { amountMinor: Number.MAX_SAFE_INTEGER + 2 }],
        ['validity 0', { validityDays: 0 }],
        ['validity 366', { validityDays: 366 }],
        ['no lines', { lines: [] }],
        ['6 lines', { lines: Array(6).fill(line) }],
        ['an unknown cycle', { cycle: 'weekly' }]
    ])('refuses a draft with %s', (_case, override) => {
        expect(ok(CommercialProposalDraftInputSchema, { ...draft, ...override })).toBe(false);
    });

    it('takes linkedUserId only on create, and expectedUpdatedAt only on update', () => {
        const linked = { ...draft, linkedUserId: ID };
        const updated = { ...draft, items: [], expectedUpdatedAt: AT };

        expect(ok(CommercialProposalCreateInputSchema, draft)).toBe(true);
        expect(ok(CommercialProposalCreateInputSchema, linked)).toBe(true);
        expect(ok(CommercialProposalCreateInputSchema, updated)).toBe(false);
        expect(ok(CommercialProposalDraftUpdateInputSchema, updated)).toBe(true);
        expect(ok(CommercialProposalDraftUpdateInputSchema, draft)).toBe(false);
        expect(ok(CommercialProposalDraftUpdateInputSchema, linked)).toBe(false);
    });

    it('requires items to replace a draft, so leaving them out never erases them', () => {
        const { items: _items, ...withoutItems } = { ...draft, items: ['Banner'] };

        const created = CommercialProposalCreateInputSchema.parse(withoutItems);

        expect(created.items).toEqual([]);
        expect(
            ok(CommercialProposalDraftUpdateInputSchema, { ...withoutItems, expectedUpdatedAt: AT })
        ).toBe(false);
        expect(
            ok(CommercialProposalDraftUpdateInputSchema, {
                ...withoutItems,
                items: [],
                expectedUpdatedAt: AT
            })
        ).toBe(true);
    });

    it('takes only expectedUpdatedAt to issue, and a nullable user to link', () => {
        expect(ok(CommercialProposalIssueInputSchema, { expectedUpdatedAt: AT })).toBe(true);
        expect(ok(CommercialProposalIssueInputSchema, { expectedUpdatedAt: AT, extra: true })).toBe(
            false
        );
        expect(ok(CommercialProposalLinkedUserInputSchema, { userId: null })).toBe(true);
        expect(ok(CommercialProposalLinkedUserInputSchema, {})).toBe(false);
    });

    it('bounds the note of an answer', () => {
        const answer = { versionNumber: 1, outcome: 'REJECTED' };

        expect(ok(CommercialProposalOutcomeInputSchema, answer)).toBe(true);
        expect(ok(CommercialProposalOutcomeInputSchema, { ...answer, note: 'n'.repeat(501) })).toBe(
            false
        );
        expect(ok(CommercialProposalOutcomeInputSchema, { ...answer, by: ID })).toBe(false);
    });

    it('refuses an edge control character in the note instead of trimming it', () => {
        const answer = { versionNumber: 1, outcome: 'REJECTED' };

        expect(ok(CommercialProposalOutcomeInputSchema, { ...answer, note: '\tno' })).toBe(false);
        expect(ok(CommercialProposalOutcomeInputSchema, { ...answer, note: 'a\nb' })).toBe(true);
    });

    it('sends to one lowercased address with a strict body', () => {
        expect(CommercialProposalSendInputSchema.parse(send).to).toBe('ana@example.com');
        expect(ok(CommercialProposalSendInputSchema, { ...send, attachments: [] })).toBe(false);
        expect(ok(CommercialProposalSendInputSchema, { ...send, to: [send.to] })).toBe(false);
    });

    it.each([
        'a\nb',
        'a\r\nBcc: x@y.z',
        'a\tb',
        '\r\nProposal',
        'Proposal\n',
        '\tProposal',
        'a\u2028b',
        '',
        'x'.repeat(201)
    ])('refuses the subject %j', (subject) => {
        expect(ok(CommercialProposalSendInputSchema, { ...send, subject })).toBe(false);
    });

    it.each([
        ['a node without a type', { type: 'doc', content: [{ text: 'Hola' }] }],
        ['a node that is not an object', { type: 'doc', content: ['Hola', { type: 'image' }] }],
        [
            'a malformed nested node',
            {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }, null] }]
            }
        ],
        ['nothing to show', { type: 'doc', content: [{ type: 'paragraph' }] }]
    ])('refuses to send a message with %s', (_case, bodyJson) => {
        expect(ok(CommercialProposalSendInputSchema, { ...send, bodyJson })).toBe(false);
    });

    it.each([
        ['a NUL', '\u0000'],
        ['a lone surrogate', '\ud800']
    ])('refuses %s in the subject and in the message, sent or previewed', (_case, bad) => {
        const bodyJson = {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: `Hola${bad}` }] }]
        };
        const preview = { subject: send.subject, bodyJson: send.bodyJson };

        for (const [schema, input] of [
            [CommercialProposalSendInputSchema, send],
            [CommercialProposalEmailPreviewInputSchema, preview]
        ] as const) {
            expect(ok(schema, input)).toBe(true);
            expect(ok(schema, { ...input, subject: `Hola${bad}` })).toBe(false);
            expect(ok(schema, { ...input, bodyJson })).toBe(false);
        }
    });

    it('previews an empty email but not a subject with a line break', () => {
        const preview = { subject: '', bodyJson: { type: 'doc' } };

        expect(ok(CommercialProposalEmailPreviewInputSchema, preview)).toBe(true);
        expect(ok(CommercialProposalEmailPreviewInputSchema, { ...preview, subject: 'a\nb' })).toBe(
            false
        );
    });

    it('defaults the list page and drops nothing but its four parameters', () => {
        expect(CommercialProposalAdminSearchSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
        expect(Object.keys(CommercialProposalAdminSearchSchema.shape).sort()).toEqual([
            'page',
            'pageSize',
            'q',
            'status'
        ]);
        expect(ok(CommercialProposalAdminSearchSchema, { q: 'q'.repeat(201) })).toBe(false);
    });
});

/** Every object key reachable inside a schema. */
function keysOf(schema: unknown, seen = new Set<unknown>()): string[] {
    const def = (schema as { def?: Record<string, unknown> } | undefined)?.def;
    if (!def || seen.has(schema)) return [];
    seen.add(schema);
    const shape = def.shape as Record<string, unknown> | undefined;
    if (shape) {
        return Object.entries(shape).flatMap(([key, child]) => [key, ...keysOf(child, seen)]);
    }
    return Object.values(def).flatMap((child) =>
        Array.isArray(child) ? child.flatMap((entry) => keysOf(entry, seen)) : keysOf(child, seen)
    );
}

describe('commercial proposal responses (HOS-3268)', () => {
    it('accepts nullable historical bases only in admin detail, not the stored content', () => {
        const schema = CommercialProposalDetailSchema.shape.draftLineBases;
        const base = {
            planVersionId: ID,
            entitlements: [{ key: 'feature', quota: 0 }],
            limits: [{ key: 'limit', value: 3 }]
        };
        expect(schema.parse([base, null])).toEqual([base, null]);
        expect(schema.safeParse(undefined).success).toBe(true);
        expect(schema.safeParse([{ ...base, planVersionId: 'invalid' }]).success).toBe(false);
        expect(keysOf(CommercialProposalContentSchema)).not.toContain('draftLineBases');
        expect(keysOf(CommercialProposalListItemSchema)).not.toContain('draftLineBases');
    });
    it.each([
        ['options', CommercialProposalOptionsSchema],
        ['list item', CommercialProposalListItemSchema],
        ['detail', CommercialProposalDetailSchema],
        ['send result', CommercialProposalSendResultSchema]
    ])('%s has no list price field (AC-1.8)', (_name, schema) => {
        const keys = keysOf(schema);
        const priced = keys.filter((key) => /price|amount|cost|fee/i.test(key));

        expect(keys.length).toBeGreaterThan(0);
        // The quoted total and the provider's card bounds are the only amounts.
        expect(priced.filter((key) => !['amountMinor', 'cardAmountBounds'].includes(key))).toEqual(
            []
        );
        if (_name === 'options') expect(keys).not.toContain('amountMinor');
    });

    it('lets the detail carry a null default email', () => {
        expect(CommercialProposalDetailSchema.shape.defaultEmail.safeParse(null).success).toBe(
            true
        );
    });
});

describe('commercial proposal reasons (HOS-3268)', () => {
    it('declares the reasons of the acceptance criteria (AC-1.5 to AC-1.7)', () => {
        expect(Object.keys(COMMERCIAL_PROPOSAL_REASONS)).toHaveLength(20);
        for (const [key, value] of Object.entries(COMMERCIAL_PROPOSAL_REASONS)) {
            expect(value).toBe(key);
        }
        expect(PROPOSAL_PATH_REASONS).toEqual(
            expect.arrayContaining([
                'PROPOSAL_DUPLICATE_VERTICAL',
                'PROPOSAL_COMPLEMENT_NOT_ALLOWED',
                'PROPOSAL_PLAN_NOT_AVAILABLE'
            ])
        );
    });

    it('groups the four 422 reasons and the five content reasons', () => {
        expect(PROPOSAL_UNPROCESSABLE_REASONS).toHaveLength(4);
        expect(PROPOSAL_PATH_REASONS).toHaveLength(5);
    });
});
