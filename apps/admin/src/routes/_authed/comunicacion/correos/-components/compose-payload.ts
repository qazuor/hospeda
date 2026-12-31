/**
 * @file compose-payload.ts
 * @description Builds and validates the send payload of the compose screen
 * (HOS-2685) with the same Zod schema the API uses, and maps the issues to the
 * form field they belong to.
 */

import {
    type DirectEmailAudiencePreview,
    type DirectEmailSegmentKey,
    type SendDirectEmailGroupRequest,
    SendDirectEmailGroupRequestSchema,
    type SendDirectEmailRequest,
    SendDirectEmailRequestSchema,
    type TestSendDirectEmailRequest,
    TestSendDirectEmailRequestSchema
} from '@repo/schemas';
import type { TiptapDocument } from '@repo/utils';

/** Form fields that can carry a validation error. */
export type ComposeField = 'subject' | 'bodyJson' | 'recipients' | 'form';

/** Who the email goes to: addresses typed by hand, or a group. */
export type ComposeMode = 'addresses' | 'group';

/** Raw compose form values. */
export interface ComposeValues {
    readonly mode: ComposeMode;
    readonly subject: string;
    readonly bodyJson: TiptapDocument | null;
    readonly recipients: ReadonlyArray<string>;
    readonly templateId: string | null;
    /** Client UUID of the compose session; reused on retries, regenerated after a success. */
    readonly idempotencyKey: string;
}

/** Validation errors: the first message (an i18n key) per field. */
export type ComposeErrors = Readonly<Partial<Record<ComposeField, string>>>;

/** Outcome of {@link buildSendPayload}. */
export type BuildSendPayloadResult =
    | { readonly success: true; readonly payload: SendDirectEmailRequest }
    | { readonly success: false; readonly errors: ComposeErrors };

/** Outcome of {@link buildGroupSendPayload}. */
export type BuildGroupSendPayloadResult =
    | { readonly success: true; readonly payload: SendDirectEmailGroupRequest }
    | { readonly success: false; readonly errors: ComposeErrors };

/** Outcome of {@link buildTestSendPayload}. */
export type BuildTestSendPayloadResult =
    | { readonly success: true; readonly payload: TestSendDirectEmailRequest }
    | { readonly success: false; readonly errors: ComposeErrors };

const EMPTY_DOC = { type: 'doc', content: [] } as const;

function mapIssues({
    issues
}: {
    readonly issues: ReadonlyArray<{
        readonly path: ReadonlyArray<PropertyKey>;
        readonly message: string;
    }>;
}): ComposeErrors {
    const errors: Partial<Record<ComposeField, string>> = {};
    for (const issue of issues) {
        const head = issue.path[0];
        const field: ComposeField =
            head === 'subject' || head === 'bodyJson' || head === 'recipients' ? head : 'form';
        if (!errors[field]) errors[field] = issue.message;
    }
    return errors;
}

/**
 * Validates the compose values against `SendDirectEmailRequestSchema`.
 *
 * The addresses typed before choosing a group stay in the form, so in group mode there is never
 * a payload: it would go to those people. Every way of sending asks for the payload here.
 *
 * @param input.values - Current form values.
 * @returns The typed payload, or the first error message per field.
 */
export function buildSendPayload({
    values
}: {
    readonly values: ComposeValues;
}): BuildSendPayloadResult {
    if (values.mode === 'group') {
        return { success: false, errors: {} };
    }
    const parsed = SendDirectEmailRequestSchema.safeParse({
        subject: values.subject,
        bodyJson: values.bodyJson ?? EMPTY_DOC,
        recipients: [...values.recipients],
        idempotencyKey: values.idempotencyKey,
        ...(values.templateId ? { templateId: values.templateId } : {})
    });
    if (parsed.success) return { success: true, payload: parsed.data };

    return { success: false, errors: mapIssues({ issues: parsed.error.issues }) };
}

/**
 * Validates the compose values against `SendDirectEmailGroupRequestSchema`. The typed addresses
 * never take part, and in addresses mode there is never a payload.
 *
 * @param input.values - Current form values.
 * @param input.segment - The chosen group.
 * @param input.audience - The preview the admin is looking at: its count and its revision.
 * @returns The typed payload, or the first error message per field.
 */
export function buildGroupSendPayload({
    values,
    segment,
    audience
}: {
    readonly values: ComposeValues;
    readonly segment: DirectEmailSegmentKey;
    readonly audience: Pick<DirectEmailAudiencePreview, 'recipientCount' | 'audienceRevision'>;
}): BuildGroupSendPayloadResult {
    if (values.mode !== 'group') return { success: false, errors: {} };
    const parsed = SendDirectEmailGroupRequestSchema.safeParse({
        segment,
        subject: values.subject,
        bodyJson: values.bodyJson ?? EMPTY_DOC,
        expectedCount: audience.recipientCount,
        audienceRevision: audience.audienceRevision,
        idempotencyKey: values.idempotencyKey,
        ...(values.templateId ? { templateId: values.templateId } : {})
    });
    if (parsed.success) return { success: true, payload: parsed.data };
    return { success: false, errors: mapIssues({ issues: parsed.error.issues }) };
}

/**
 * Validates a test send (subject and body only) with the API schema.
 *
 * @param input.subject - Subject as typed.
 * @param input.bodyJson - Editor document.
 * @param input.toEmail - Override address; omit to use the admin's own.
 * @returns The typed payload, or the first error per field.
 */
export function buildTestSendPayload({
    subject,
    bodyJson,
    toEmail
}: {
    readonly subject: string;
    readonly bodyJson: TiptapDocument | null;
    readonly toEmail?: string;
}): BuildTestSendPayloadResult {
    const parsed = TestSendDirectEmailRequestSchema.safeParse({
        subject,
        bodyJson: bodyJson ?? EMPTY_DOC,
        ...(toEmail ? { toEmail } : {})
    });
    if (parsed.success) return { success: true, payload: parsed.data };
    return { success: false, errors: mapIssues({ issues: parsed.error.issues }) };
}
