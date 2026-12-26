import { formatDate, pluralize, trans } from '@repo/i18n';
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
        const sectionByKind = {
            PUBLISH_FAILED: 'publishFailed',
            EXPIRING: 'expiring',
            REJECTED_WITH_AGREEMENT: 'rejectedWithAgreement'
        } as const satisfies Record<
            'PUBLISH_FAILED' | 'EXPIRING' | 'REJECTED_WITH_AGREEMENT',
            string
        >;
        const section = sectionByKind[input.kind];
        const values = { account: input.accountEmail, count: String(ACCOUNT_CLAIM_REMOVAL_DAYS) };
        const intro =
            input.kind === 'EXPIRING'
                ? pluralize({
                      t: (key) => line(key, values),
                      key: 'expiring.intro',
                      count: ACCOUNT_CLAIM_REMOVAL_DAYS
                  })
                : line(`${section}.intro`, values);
        const heading = line(`${section}.heading`);
        return {
            subject: line(`${section}.subject`, values),
            preview: heading,
            heading,
            paragraphs: [intro, line(`${section}.next`)],
            cta: line('operatorCta'),
            reject: null
        };
    }
    const hasListings = input.listingNames.length > 0;
    const agreementActive = input.agreementActive === true;
    const heading = input.name
        ? line('invite.headingNamed', { name: input.name })
        : line('invite.heading');
    const paragraphs: string[] = [
        line(
            hasListings
                ? 'invite.introListings'
                : agreementActive
                  ? 'invite.agreementIntro'
                  : 'invite.intro'
        )
    ];
    if (agreementActive && hasListings) {
        // With listings the intro that presents them must stay first (the template draws the
        // list after the first paragraph), and the "it goes live" warning must survive; the
        // agreement sentence is added in between.
        paragraphs.push(line('invite.agreementIntro'), line('invite.stepsListings'));
    } else if (!agreementActive) {
        paragraphs.push(line(hasListings ? 'invite.stepsListings' : 'invite.steps'));
    }
    paragraphs.push(
        line('invite.expires', {
            date: formatDate({ date: input.expiresAt, locale: input.locale })
        })
    );
    return {
        subject: line(input.reminder ? 'invite.reminderSubject' : 'invite.subject'),
        preview: heading,
        heading,
        paragraphs,
        cta: line(hasListings ? 'invite.ctaListings' : 'invite.cta'),
        reject: line('invite.reject')
    };
};
