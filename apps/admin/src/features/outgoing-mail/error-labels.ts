import { trans } from '@repo/i18n';
import type { MailDeliveryReasonValue } from '@repo/schemas';

const reasons = {
    mailbox_full: 'admin-pages.outgoingMail.errors.mailboxFull',
    mailbox_not_found: 'admin-pages.outgoingMail.errors.mailboxNotFound',
    rejected_as_spam: 'admin-pages.outgoingMail.errors.spam',
    domain_problem: 'admin-pages.outgoingMail.errors.domain',
    temporary: 'admin-pages.outgoingMail.errors.temporary',
    unknown: 'admin-pages.outgoingMail.errors.unknownNotice'
} as const satisfies Readonly<Record<MailDeliveryReasonValue, string>>;

const markers = {
    'suppressed:opt_out': 'admin-pages.outgoingMail.errors.optOut',
    'suppressed:daily_cap': 'admin-pages.outgoingMail.errors.dailyCap',
    'suppressed:recipient_not_allowlisted': 'admin-pages.outgoingMail.errors.allowlist',
    'suppressed:account_deleted': 'admin-pages.outgoingMail.errors.accountDeleted',
    'undeliverable:hard_bounce': 'admin-pages.outgoingMail.errors.hardBounce',
    'undeliverable:retries_exhausted': 'admin-pages.outgoingMail.errors.exhausted'
} as const;

/** Maps only known codes; never reflects untrusted provider text. */
export function errorLabel({
    marker,
    notice = false
}: {
    readonly marker: string;
    readonly notice?: boolean;
}): string {
    if (Object.hasOwn(markers, marker)) return trans.es[markers[marker as keyof typeof markers]];
    if (Object.hasOwn(reasons, marker) && (marker !== 'unknown' || notice)) {
        return trans.es[reasons[marker as keyof typeof reasons]];
    }
    return trans.es['admin-pages.outgoingMail.errors.generic'];
}
