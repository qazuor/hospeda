import { describe, expect, it } from 'vitest';
import {
    DirectEmailAudienceChangedDetailsSchema,
    DirectEmailGroupProgressSchema,
    DirectEmailGroupRecipientSchema,
    DirectEmailGroupRecipientSearchSchema,
    DirectEmailGroupRecipientStatusSchema,
    SendDirectEmailGroupRequestSchema
} from '../../../src/entities/direct-email/index.js';
import { DirectEmailRecipientStatusEnum } from '../../../src/enums/index.js';

const REQUEST = {
    segment: 'venue_published',
    subject: ' Asunto ',
    bodyJson: { type: 'doc', content: [{ type: 'text', text: 'Hola' }] },
    expectedCount: 3,
    audienceRevision: 'a'.repeat(64),
    idempotencyKey: '33333333-3333-4333-8333-333333333333'
};
const accepts = (overrides: Record<string, unknown>) =>
    SendDirectEmailGroupRequestSchema.safeParse({ ...REQUEST, ...overrides }).success;

describe('SendDirectEmailGroupRequestSchema', () => {
    it('accepts a confirmation and trims the subject like an email typed by hand', () => {
        expect(SendDirectEmailGroupRequestSchema.parse(REQUEST).subject).toBe('Asunto');
        expect(accepts({ templateId: null })).toBe(true);
    });

    it.each([
        ['a group outside the catalogue', { segment: 'everybody' }],
        ['a blank subject', { subject: ' ' }],
        ['an empty body', { bodyJson: { type: 'doc', content: [] } }],
        ['a count that is not whole', { expectedCount: 1.5 }],
        ['a missing count', { expectedCount: undefined }],
        ['a revision that is not one', { audienceRevision: 'x' }],
        ['a key that is not a UUID', { idempotencyKey: 'x' }],
        ['typed addresses', { recipients: ['a@example.com'] }]
    ])('rejects %s', (_case, overrides) => {
        expect(accepts(overrides)).toBe(false);
    });
});

describe('DirectEmailAudienceChangedDetailsSchema', () => {
    it('has no place for names or addresses', () => {
        expect(Object.keys(DirectEmailAudienceChangedDetailsSchema.shape).sort()).toEqual([
            'audienceRevision',
            'excluded',
            'recipientCount'
        ]);
    });
});

describe('progress of a group send (HOS-3835)', () => {
    const statuses = DirectEmailGroupRecipientStatusSchema.options;
    const progress = {
        groupStatus: 'done',
        stopReason: null,
        segment: 'a_retired_group',
        total: 0,
        counts: Object.fromEntries(statuses.map((status) => [status, 0])),
        finishedAt: null
    };

    it('has every stored status plus uncertain', () => {
        expect([...statuses].sort()).toEqual(
            [...Object.values(DirectEmailRecipientStatusEnum), 'uncertain'].sort()
        );
    });

    it('needs a count for each result, and opens a group that no longer exists', () => {
        expect(DirectEmailGroupProgressSchema.safeParse(progress).success).toBe(true);
        const { uncertain: _uncertain, ...counts } = progress.counts;
        expect(DirectEmailGroupProgressSchema.safeParse({ ...progress, counts }).success).toBe(
            false
        );
    });

    it('filters only by a known result', () => {
        const parse = (query: unknown) => DirectEmailGroupRecipientSearchSchema.safeParse(query);
        expect(parse({ status: 'uncertain', page: '2' }).data).toEqual({
            status: 'uncertain',
            page: 2,
            pageSize: 20
        });
        expect(parse({ status: 'other' }).success).toBe(false);
    });

    it('has no place for the opt-out token', () => {
        expect(Object.keys(DirectEmailGroupRecipientSchema.shape)).not.toContain('optOutToken');
    });
});
