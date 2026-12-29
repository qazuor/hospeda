import { z } from 'zod';
import { AccountClaimNotice } from '../../templates/account/account-claim-notice.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const localeSchema = z.enum(['es', 'en', 'pt']);

/** Payload of `account.claim-invite`. It carries the id of the invite, never its link. */
export const accountClaimInvitePayloadSchema = z.strictObject({
    locale: localeSchema,
    inviteId: z.string().uuid(),
    name: z.string().nullable(),
    expiresAt: z.string().datetime(),
    listingNames: z.array(z.string()),
    reminder: z.boolean(),
    /** Present when the account already has an active agreement: the invite says so. */
    agreementActive: z.boolean().optional()
});

/** Payload of `account.claim-operator`. */
export const accountClaimOperatorPayloadSchema = z.strictObject({
    locale: localeSchema,
    kind: z.enum(['PUBLISH_FAILED', 'EXPIRING', 'REJECTED_WITH_AGREEMENT']),
    accountEmail: z.string().min(1),
    listingNames: z.array(z.string())
});

/** Facts the API turns into localized copy. */
export type AccountClaimMailCopyInput =
    | ({ readonly mail: 'INVITE' } & z.infer<typeof accountClaimInvitePayloadSchema>)
    | ({ readonly mail: 'OPERATOR' } & z.infer<typeof accountClaimOperatorPayloadSchema>);

/** Localized copy of a claim mail. */
export interface AccountClaimMailCopy {
    readonly subject: string;
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    /** Label of the «I did not ask for this» link; only the invite has it. */
    readonly reject: string | null;
}

/** Resolves the copy without coupling notifications to an i18n package. */
export type AccountClaimMailCopyResolver = (
    input: AccountClaimMailCopyInput
) => AccountClaimMailCopy;

/** Renderers of the mails about accounts created for a customer (HOS-354 §6.7). */
export function createAccountClaimRenderers(input: {
    readonly siteUrl: string;
    readonly resolveCopy: AccountClaimMailCopyResolver;
    /** Derives the token of an invite at send time, so the queue never stores it. */
    readonly claimTokenOf: (input: { readonly inviteId: string }) => string;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const baseUrl = input.siteUrl.replace(/\/$/, '');
    return {
        'account.claim-invite': async ({ row }) => {
            const parsed = accountClaimInvitePayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid account claim invite payload');
            const { locale, inviteId, listingNames, agreementActive } = parsed.data;
            const { subject, cta, reject, ...copy } = input.resolveCopy({
                mail: 'INVITE',
                ...parsed.data
            });
            const linkTo = (page: string) =>
                `${baseUrl}/${locale}/cuenta/${page}/#t=${input.claimTokenOf({ inviteId })}`;
            return {
                subject,
                react: (
                    <AccountClaimNotice
                        {...copy}
                        listingNames={listingNames}
                        locale={locale}
                        cta={{ label: cta, href: linkTo('reclamar') }}
                        showAccountLinks={agreementActive !== true}
                        reject={
                            reject === null ? null : { label: reject, href: linkTo('cancelar') }
                        }
                    />
                )
            };
        },
        'account.claim-operator': async ({ row }) => {
            const parsed = accountClaimOperatorPayloadSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid account claim operator payload');
            const { locale, listingNames } = parsed.data;
            const { subject, cta, reject, ...copy } = input.resolveCopy({
                mail: 'OPERATOR',
                ...parsed.data
            });
            return {
                subject,
                react: (
                    <AccountClaimNotice
                        {...copy}
                        listingNames={listingNames}
                        locale={locale}
                        cta={{ label: cta, href: `${baseUrl}/${locale}/mi-cuenta/cuentas/` }}
                        reject={null}
                    />
                )
            };
        }
    };
}
