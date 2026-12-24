import { z } from 'zod';
import { AccountAccessNotice } from '../../templates/account/account-access-notice.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const localeSchema = z.enum(['es', 'en', 'pt']);

/** Payload of `account.access-requested`, for the managers. */
export const accountAccessRequestedPayloadSchema = z.strictObject({
    locale: localeSchema,
    operatorName: z.string().min(1),
    operatorEmail: z.string().min(1),
    accountEmail: z.string().min(1),
    reason: z.string().min(1)
});

/** Payload of `account.access-decided`, for the operator. */
export const accountAccessDecidedPayloadSchema = z.strictObject({
    locale: localeSchema,
    decision: z.enum(['APPROVED', 'REJECTED']),
    accountEmail: z.string().min(1),
    /** `null` when the access has no expiry, or was rejected. */
    expiresAt: z.string().datetime().nullable()
});

/** Facts the API turns into localized copy. */
export type AccountAccessMailCopyInput =
    | ({ readonly kind: 'REQUESTED' } & z.infer<typeof accountAccessRequestedPayloadSchema>)
    | ({ readonly kind: 'DECIDED' } & z.infer<typeof accountAccessDecidedPayloadSchema>);

/** Localized copy of an account access mail. */
export interface AccountAccessMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type AccountAccessMailCopyResolver = (
    input: AccountAccessMailCopyInput
) => AccountAccessMailCopy;

/** Renderers of the account access mails (HOS-354 §6.2). */
export function createAccountAccessRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: AccountAccessMailCopyResolver;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const baseUrl = input.siteUrl.replace(/\/$/, '');
    const render = (facts: AccountAccessMailCopyInput) => {
        const { subject, ...copy } = input.resolveCopy(facts);
        return {
            subject,
            react: (
                <AccountAccessNotice
                    {...copy}
                    baseUrl={baseUrl}
                    locale={facts.locale}
                    variant={facts.kind === 'REQUESTED' ? 'staff' : 'user'}
                />
            )
        };
    };
    return {
        'account.access-requested': async ({ row }) => {
            const parsed = accountAccessRequestedPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid account access request payload');
            return render({ kind: 'REQUESTED', ...parsed.data });
        },
        'account.access-decided': async ({ row }) => {
            const parsed = accountAccessDecidedPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid account access decision payload');
            return render({ kind: 'DECIDED', ...parsed.data });
        }
    };
}
