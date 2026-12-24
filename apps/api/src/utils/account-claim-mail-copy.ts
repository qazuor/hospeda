import { formatDate, trans } from '@repo/i18n';
import type { AccountClaimMailCopy, AccountClaimMailCopyResolver } from '@repo/notifications';
import { ACCOUNT_CLAIM_REMOVAL_DAYS } from '@repo/schemas';

/**
 * Resolves the mails about an account created for a customer (HOS-354 §6.7).
 *
 * @param input - The facts of the mail, with the reader's locale.
 * @returns The localized subject, preview, heading, paragraphs and links.
 */
export const resolveAccountClaimMailCopy: AccountClaimMailCopyResolver = (
    input
): AccountClaimMailCopy => {
    const line = (key: string, values: Readonly<Record<string, string>> = {}): string => {
        const value = trans[input.locale][`notifications.accountClaim.${key}`];
        if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
        return value.replace(/\{\{(\w+)\}\}/g, (raw, name: string) => values[name] ?? raw);
    };
    if (input.mail === 'OPERATOR') {
        const section = input.kind === 'EXPIRING' ? 'expiring' : 'publishFailed';
        const values = {
            account: input.accountEmail,
            days: String(ACCOUNT_CLAIM_REMOVAL_DAYS)
        };
        const heading = line(`${section}.heading`);
        return {
            subject: line(`${section}.subject`, values),
            preview: heading,
            heading,
            paragraphs: [line(`${section}.intro`, values), line(`${section}.next`)],
            cta: line('operatorCta'),
            reject: null
        };
    }
    const hasListings = input.listingNames.length > 0;
    const heading = input.name
        ? line('invite.headingNamed', { name: input.name })
        : line('invite.heading');
    return {
        subject: line(input.reminder ? 'invite.reminderSubject' : 'invite.subject'),
        preview: heading,
        heading,
        paragraphs: [
            line(hasListings ? 'invite.introListings' : 'invite.intro'),
            line(hasListings ? 'invite.stepsListings' : 'invite.steps'),
            line('invite.expires', {
                date: formatDate({ date: input.expiresAt, locale: input.locale })
            })
        ],
        cta: line(hasListings ? 'invite.ctaListings' : 'invite.cta'),
        reject: line('invite.reject')
    };
};
