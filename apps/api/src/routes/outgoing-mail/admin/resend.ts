import {
    OutgoingMailResendInputSchema,
    OutgoingMailResendResultSchema,
    OutgoingMailSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { resendOutgoingMail } from '@repo/service-core';
import { setAuditChangedFields } from '../../../middlewares/admin-mutation-audit';
import { bouncedAddressLog } from '../../../services/email-outbox/bounced-address-log';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';

const effectiveFields = [
    'recipientUserId',
    'recipientEmail',
    'template',
    'payload',
    'channel',
    'sendAfter',
    'dedupKey',
    'resentFromId'
] as const;

const refusals = {
    missing: { status: 404, code: ServiceErrorCode.NOT_FOUND, message: 'Outgoing mail not found' },
    'not-resendable': {
        status: 422,
        code: ServiceErrorCode.VALIDATION_ERROR,
        message: 'Outgoing mail has no stored content',
        reason: 'MAIL_NOT_RESENDABLE'
    },
    bounced: {
        status: 409,
        code: ServiceErrorCode.ALREADY_EXISTS,
        message: 'Recipient address has hard bounced',
        reason: 'MAIL_ADDRESS_BOUNCED'
    },
    closed: {
        status: 409,
        code: ServiceErrorCode.ALREADY_EXISTS,
        message: 'Recipient account is closed',
        reason: 'MAIL_ACCOUNT_CLOSED'
    },
    queued: {
        status: 409,
        code: ServiceErrorCode.ALREADY_EXISTS,
        message: 'Outgoing mail is still queued',
        reason: 'MAIL_STILL_QUEUED'
    }
} as const;

/** Queues a fresh copy of an eligible outgoing mail and audits the requesting actor. */
export const outgoingMailResendRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/resend',
    summary: 'Resend outgoing mail',
    description: 'Queues a fresh copy, deduplicated by original message and request ID.',
    tags: ['Outgoing mail'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_SEND],
    successStatusCode: 200,
    requestParams: { id: OutgoingMailSchema.shape.id },
    requestBody: OutgoingMailResendInputSchema,
    responseSchema: OutgoingMailResendResultSchema,
    audit: { entity: 'outgoing-mail', action: 'resend', effectiveFields },
    handler: async (ctx, params, body) => {
        const { requestId } = OutgoingMailResendInputSchema.parse(body);
        const result = await resendOutgoingMail({
            actor: getActorFromContext(ctx),
            id: OutgoingMailSchema.shape.id.parse(params.id),
            requestId,
            clock: getClock().clock,
            bouncedAddressLog
        });
        if (result.kind !== 'success') {
            const { status, ...error } = refusals[result.kind];
            return createErrorResponse(error, ctx, status);
        }
        if (!result.alreadyQueued) setAuditChangedFields(ctx, effectiveFields);
        return { id: result.id, alreadyQueued: result.alreadyQueued };
    }
});
