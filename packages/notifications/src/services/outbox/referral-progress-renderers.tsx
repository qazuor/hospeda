import { z } from 'zod';
import { ReferralProgress } from '../../templates/billing/referral-progress.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

/** Outbox template of the referral progress mails (HOS-3103). */
export const REFERRAL_PROGRESS_TEMPLATE = 'referral.progress';

/** The progress steps. Mirrors `REFERRAL_PROGRESS_KINDS` of `@repo/service-core`. */
export const REFERRAL_PROGRESS_MAIL_KINDS = ['SIGNED_UP', 'FIRST_PAYMENT', 'CAP_REACHED'] as const;

const refereeDisplayName = z
    .string()
    .trim()
    .min(1)
    .refine((value) => !value.includes('@'), 'The referee is never identified by email');

const base = {
    referralId: z.string().min(1),
    locale: z.enum(['es', 'en', 'pt']),
    refereeDisplayName
};

/**
 * Payload of `referral.progress`, one strict shape per step.
 *
 * - `refereeDisplayName` is a masked first name, never an email: a value with `@` is refused.
 * - `FIRST_PAYMENT` names the hold in days (`referral_program.hold_days`).
 * - `CAP_REACHED` names the annual cap in months (`referral_program.annual_cap_months`).
 * - No monetary amount travels in this mail.
 */
export const ReferralProgressPayloadSchema = z.discriminatedUnion('kind', [
    z.strictObject({ ...base, kind: z.literal('SIGNED_UP') }),
    z.strictObject({
        ...base,
        kind: z.literal('FIRST_PAYMENT'),
        holdDays: z.number().int().positive()
    }),
    z.strictObject({
        ...base,
        kind: z.literal('CAP_REACHED'),
        annualCapMonths: z.number().int().positive()
    })
]);

/** Payload of `referral.progress`. */
export type ReferralProgressMailPayload = z.infer<typeof ReferralProgressPayloadSchema>;

/** Facts the API turns into localized copy. */
export interface ReferralProgressMailCopyInput {
    readonly locale: 'es' | 'en' | 'pt';
    readonly kind: ReferralProgressMailPayload['kind'];
    readonly refereeDisplayName: string;
    /** The hold in days; `null` unless the step is `FIRST_PAYMENT`. */
    readonly holdDays: number | null;
    /** The annual cap in months; `null` unless the step is `CAP_REACHED`. */
    readonly annualCapMonths: number | null;
}

/** Localized copy of the mail. */
export interface ReferralProgressMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type ReferralProgressMailCopyResolver = (
    input: ReferralProgressMailCopyInput
) => ReferralProgressMailCopy;

/**
 * Renderer of `referral.progress` (HOS-3103).
 *
 * @param input.siteUrl - The public site URL the call to action points into
 * @param input.resolveCopy - Turns the payload facts into localized copy
 * @returns The renderer, keyed by its template
 */
export function createReferralProgressRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: ReferralProgressMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    return {
        [REFERRAL_PROGRESS_TEMPLATE]: ({ row }) => {
            const parsed = ReferralProgressPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid referral progress payload');
            const data = parsed.data;
            const copy = input.resolveCopy({
                locale: data.locale,
                kind: data.kind,
                refereeDisplayName: data.refereeDisplayName,
                holdDays: data.kind === 'FIRST_PAYMENT' ? data.holdDays : null,
                annualCapMonths: data.kind === 'CAP_REACHED' ? data.annualCapMonths : null
            });
            return {
                subject: copy.subject,
                react: (
                    <ReferralProgress
                        {...copy}
                        baseUrl={input.siteUrl.replace(/\/$/, '')}
                        locale={data.locale}
                    />
                )
            };
        }
    };
}
