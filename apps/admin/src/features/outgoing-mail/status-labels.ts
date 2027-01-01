import type { OutgoingMailSource, OutgoingMailStatus } from '@repo/schemas';

/** Operator-facing labels for every resolved mail status. */
export const mailStatusKeys = {
    waiting: 'admin-pages.outgoingMail.status.waiting',
    retrying: 'admin-pages.outgoingMail.status.retrying',
    sent: 'admin-pages.outgoingMail.status.sent',
    delivered: 'admin-pages.outgoingMail.status.delivered',
    delayed: 'admin-pages.outgoingMail.status.delayed',
    bounced: 'admin-pages.outgoingMail.status.bounced',
    blocked: 'admin-pages.outgoingMail.status.blocked',
    failed: 'admin-pages.outgoingMail.status.failed',
    suppressed: 'admin-pages.outgoingMail.status.suppressed'
} as const satisfies Readonly<Record<OutgoingMailStatus, string>>;

/** Operator-facing labels for all send paths included in the list. */
export const mailSourceKeys = {
    queue: 'admin-pages.outgoingMail.source.queue',
    notification: 'admin-pages.outgoingMail.source.notification',
    app: 'admin-pages.outgoingMail.source.app'
} as const satisfies Readonly<Record<OutgoingMailSource, string>>;
