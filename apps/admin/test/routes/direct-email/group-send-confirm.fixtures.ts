/**
 * @file group-send-confirm.fixtures.ts
 * Answers of the API for `group-send-confirm.test.tsx` (HOS-3832).
 */
import { ApiError } from '@/lib/errors';

/** A body with one paragraph. */
export const BODY = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
};
const NOBODY_OUT = {
    deleted: 0,
    banned: 0,
    internal: 0,
    unverified: 0,
    opted_out: 0,
    bounced: 0,
    recently_mailed: 0,
    duplicate_address: 0
};
/** Revision of the first reading. */
export const OLD = 'a'.repeat(64);
/** Revision after somebody joined or left. */
export const NEW = 'b'.repeat(64);
/** The accepted send. */
export const MESSAGE_ID = '55555555-5555-4555-8555-555555555555';

/** Preview of a group of that many people. */
export const group = (recipientCount: number, audienceRevision = OLD, name = 'Ana Paz') => ({
    recipientCount,
    sample: recipientCount > 0 ? [{ name, email: 'ana@x.com' }] : [],
    excluded: NOBODY_OUT,
    audienceRevision
});

/** An answer of the API that is not a success. */
export const refusal = (input: {
    readonly status: number;
    readonly reason?: string;
    readonly details?: unknown;
    readonly code?: string;
}) =>
    new ApiError('raw message', {
        status: input.status,
        body: {
            success: false,
            error: {
                code: input.code ?? 'ALREADY_EXISTS',
                message: 'raw message',
                reason: input.reason,
                details: input.details
            }
        }
    });
/** The 409 of a group that changed, with or without its new numbers. */
export const changed = (recipientCount: number, withDetails = true) =>
    refusal({
        status: 409,
        reason: 'DIRECT_EMAIL_AUDIENCE_CHANGED',
        details: withDetails
            ? { recipientCount, excluded: NOBODY_OUT, audienceRevision: NEW }
            : undefined
    });
