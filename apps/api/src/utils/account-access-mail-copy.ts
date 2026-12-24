import { formatDate, type Locale, trans } from '@repo/i18n';
import type { AccountAccessMailCopy, AccountAccessMailCopyResolver } from '@repo/notifications';

/**
 * Resolves the mails about access to a customer's account (HOS-354 §6.2).
 *
 * @param input - The facts of the request or of its decision, with the reader's locale.
 * @returns The localized subject, preview, heading, paragraphs and call to action.
 */
export const resolveAccountAccessMailCopy: AccountAccessMailCopyResolver = (
    input
): AccountAccessMailCopy => {
    const line = (key: string, values: Readonly<Record<string, string>> = {}): string => {
        const locale: Locale = input.locale;
        const value = trans[locale][`notifications.accountAccess.${key}`];
        if (typeof value !== 'string') throw new Error(`Missing notification copy key: ${key}`);
        return value.replace(/\{\{(\w+)\}\}/g, (raw, name: string) => values[name] ?? raw);
    };
    if (input.kind === 'REQUESTED') {
        const values = {
            operator: input.operatorName,
            operatorEmail: input.operatorEmail,
            account: input.accountEmail,
            reason: input.reason
        };
        const heading = line('requested.heading');
        return {
            subject: line('requested.subject', values),
            preview: heading,
            heading,
            paragraphs: [line('requested.intro', values), line('requested.reason', values)],
            cta: line('requested.cta')
        };
    }
    const account = input.accountEmail;
    if (input.decision === 'REJECTED') {
        const heading = line('decided.rejectedHeading');
        return {
            subject: line('decided.rejectedSubject'),
            preview: heading,
            heading,
            paragraphs: [line('decided.rejected', { account })],
            cta: line('decided.cta')
        };
    }
    const heading = line('decided.approvedHeading');
    return {
        subject: line('decided.approvedSubject'),
        preview: heading,
        heading,
        paragraphs: [
            line('decided.approved', { account }),
            ...(input.expiresAt
                ? [
                      line('decided.until', {
                          date: formatDate({ date: input.expiresAt, locale: input.locale })
                      })
                  ]
                : []),
            line('decided.rules')
        ],
        cta: line('decided.cta')
    };
};
