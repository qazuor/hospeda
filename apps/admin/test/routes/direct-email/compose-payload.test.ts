/**
 * @file compose-payload.test.ts
 * HOS-2685: the compose form validates with the API's own schema.
 */
import { describe, expect, it } from 'vitest';
import {
    buildGroupSendPayload,
    buildSendPayload,
    buildTestSendPayload
} from '@/routes/_authed/comunicacion/correos/-components/compose-payload';

const KEY = '33333333-3333-4333-8333-333333333333';
const BODY = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
} as const;

describe('buildSendPayload', () => {
    it('builds a typed payload with the template id when present', () => {
        const result = buildSendPayload({
            values: {
                mode: 'addresses',
                subject: '  Propuesta ',
                bodyJson: BODY,
                recipients: ['a@x.com', 'b@x.com'],
                templateId: '6f1e0b52-6b0a-4c3f-8d8a-1f2a3b4c5d6e',
                idempotencyKey: KEY
            }
        });

        expect(result).toMatchObject({
            success: true,
            payload: {
                subject: 'Propuesta',
                recipients: ['a@x.com', 'b@x.com'],
                templateId: '6f1e0b52-6b0a-4c3f-8d8a-1f2a3b4c5d6e',
                idempotencyKey: KEY
            }
        });
    });

    it('omits templateId when none is selected', () => {
        const result = buildSendPayload({
            values: {
                mode: 'addresses',
                subject: 'S',
                bodyJson: BODY,
                recipients: ['a@x.com'],
                templateId: null,
                idempotencyKey: KEY
            }
        });

        expect(result.success && 'templateId' in result.payload).toBe(false);
    });

    it('maps each failure to its field with the zodError i18n key', () => {
        const result = buildSendPayload({
            values: {
                mode: 'addresses',
                subject: '   ',
                bodyJson: null,
                recipients: [],
                templateId: null,
                idempotencyKey: KEY
            }
        });

        expect(result).toEqual({
            success: false,
            errors: {
                subject: 'zodError.entity.directEmail.subject.min',
                bodyJson: 'zodError.entity.directEmail.body.empty',
                recipients: 'zodError.entity.directEmail.recipients.min'
            }
        });
    });

    it('rejects more than 20 recipients', () => {
        const recipients = Array.from({ length: 21 }, (_, index) => `u${index}@x.com`);

        const result = buildSendPayload({
            values: {
                mode: 'addresses',
                subject: 'S',
                bodyJson: BODY,
                recipients,
                templateId: null,
                idempotencyKey: KEY
            }
        });

        expect(result.success).toBe(false);
        expect(!result.success && result.errors.recipients).toBe(
            'zodError.entity.directEmail.recipients.max'
        );
    });
});

describe('buildSendPayload in group mode (HOS-3830)', () => {
    it('never builds a payload, even with valid typed addresses', () => {
        const values = {
            subject: 'S',
            bodyJson: BODY,
            recipients: ['a@x.com'],
            templateId: null,
            idempotencyKey: KEY
        };

        expect(buildSendPayload({ values: { ...values, mode: 'addresses' } }).success).toBe(true);
        expect(buildSendPayload({ values: { ...values, mode: 'group' } })).toEqual({
            success: false,
            errors: {}
        });
    });
});

describe('buildGroupSendPayload (HOS-3832)', () => {
    const values = {
        mode: 'group' as const,
        subject: ' S ',
        bodyJson: BODY,
        recipients: ['a@x.com'],
        templateId: null,
        idempotencyKey: KEY
    };
    const target = {
        segment: 'venue_published' as const,
        audience: { recipientCount: 143, audienceRevision: 'a'.repeat(64) }
    };

    it('takes the numbers of the preview and leaves the typed addresses out', () => {
        expect(buildGroupSendPayload({ values, ...target })).toEqual({
            success: true,
            payload: {
                segment: 'venue_published',
                subject: 'S',
                bodyJson: BODY,
                expectedCount: 143,
                audienceRevision: 'a'.repeat(64),
                idempotencyKey: KEY
            }
        });
    });

    it('never builds a payload in addresses mode', () => {
        expect(
            buildGroupSendPayload({ values: { ...values, mode: 'addresses' }, ...target })
        ).toEqual({ success: false, errors: {} });
    });

    it('names the field that is missing', () => {
        const result = buildGroupSendPayload({
            values: { ...values, subject: ' ', bodyJson: null },
            ...target
        });

        expect(!result.success && Object.keys(result.errors).sort()).toEqual([
            'bodyJson',
            'subject'
        ]);
    });
});

describe('buildTestSendPayload', () => {
    it('omits toEmail when not provided', () => {
        const result = buildTestSendPayload({ subject: 'S', bodyJson: BODY });

        expect(result.success && result.payload).toEqual({ subject: 'S', bodyJson: BODY });
    });

    it('includes a valid override address', () => {
        const result = buildTestSendPayload({ subject: 'S', bodyJson: BODY, toEmail: 'o@x.com' });

        expect(result.success && result.payload.toEmail).toBe('o@x.com');
    });

    it('flags an empty body', () => {
        const result = buildTestSendPayload({ subject: 'S', bodyJson: null });

        expect(!result.success && result.errors.bodyJson).toBe(
            'zodError.entity.directEmail.body.empty'
        );
    });
});
