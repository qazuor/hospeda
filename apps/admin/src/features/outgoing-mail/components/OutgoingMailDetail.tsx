import type { MailDeliveryEventKind, OutgoingMailTimelineItem } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { QueryState } from '@/components/screen-shell/QueryState';
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle
} from '@/components/ui/sheet';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { errorLabel } from '../error-labels';
import { useOutgoingMailDetail } from '../hooks';

const timelineKeys = {
    created: 'admin-pages.outgoingMail.timeline.created',
    attempt: 'admin-pages.outgoingMail.timeline.attempt',
    sent: 'admin-pages.outgoingMail.timeline.sent',
    suppressed: 'admin-pages.outgoingMail.timeline.suppressed',
    escalated: 'admin-pages.outgoingMail.timeline.escalated',
    notice: 'admin-pages.outgoingMail.timeline.notice'
} as const satisfies Readonly<Record<OutgoingMailTimelineItem['kind'], string>>;
const noticeKeys = {
    delivered: 'admin-pages.outgoingMail.notice.delivered',
    deferred: 'admin-pages.outgoingMail.notice.deferred',
    soft_bounce: 'admin-pages.outgoingMail.notice.softBounce',
    hard_bounce: 'admin-pages.outgoingMail.notice.hardBounce',
    blocked: 'admin-pages.outgoingMail.notice.blocked',
    invalid_email: 'admin-pages.outgoingMail.notice.invalidEmail',
    spam: 'admin-pages.outgoingMail.notice.spam',
    error: 'admin-pages.outgoingMail.notice.error'
} as const satisfies Readonly<Record<MailDeliveryEventKind, string>>;

/** Read-only history for a deep-linked message, with a sample-only preview link. */
export function OutgoingMailDetail({
    id,
    onClose
}: {
    readonly id: string;
    readonly onClose: () => void;
}) {
    const { t } = useTranslations();
    const query = useOutgoingMailDetail({ id });
    const mail = query.data;
    const blocked = mail?.resendBlockedReason;
    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <SheetContent className="overflow-y-auto">
                <SheetHeader>
                    <SheetTitle>{t('admin-pages.outgoingMail.detail.title')}</SheetTitle>
                    <SheetDescription>
                        {t('admin-pages.outgoingMail.detail.description')}
                    </SheetDescription>
                </SheetHeader>
                <div className="space-y-4 px-4 pb-4">
                    <QueryState
                        query={query}
                        isEmpty={!mail}
                        emptyTitle={t('admin-pages.outgoingMail.noData')}
                        notFoundTitle={t('admin-pages.outgoingMail.detail.notFound')}
                    >
                        {mail && (
                            <>
                                <h3 className="font-semibold">{mail.templateName}</h3>
                                <ol className="space-y-3 border-s ps-4">
                                    {mail.timeline.map((step, index) => (
                                        // biome-ignore lint/suspicious/noArrayIndexKey: the API exposes no event ids; timestamp and kind can collide in the immutable chronology.
                                        <li key={`${step.at}:${step.kind}:${index}`}>
                                            <p>{t(timelineKeys[step.kind])}</p>
                                            <time
                                                className="text-muted-foreground text-sm"
                                                dateTime={step.at}
                                            >
                                                {formatDateWithTime({
                                                    date: step.at,
                                                    locale: 'es-AR'
                                                })}
                                            </time>
                                            {step.detail && (
                                                <p>
                                                    {errorLabel({
                                                        marker: step.detail,
                                                        notice: step.kind === 'notice'
                                                    })}
                                                </p>
                                            )}
                                        </li>
                                    ))}
                                </ol>
                                {mail.deliveryEvent && <p>{t(noticeKeys[mail.deliveryEvent])}</p>}
                                {mail.errorMarker &&
                                    !mail.timeline.some(
                                        (step) => step.detail === mail.errorMarker
                                    ) && <p>{errorLabel({ marker: mail.errorMarker })}</p>}
                                {!mail.resendable && (
                                    <p>
                                        {t(
                                            blocked === 'still_queued'
                                                ? 'admin-pages.outgoingMail.detail.stillQueued'
                                                : blocked === 'not_in_queue'
                                                  ? 'admin-pages.outgoingMail.detail.notInQueue'
                                                  : 'admin-pages.outgoingMail.detail.notResendable'
                                        )}
                                    </p>
                                )}
                                <Link
                                    className="text-primary underline"
                                    to="/comunicacion/vista-previa"
                                >
                                    {t('admin-pages.outgoingMail.detail.preview')}
                                </Link>
                            </>
                        )}
                    </QueryState>
                </div>
            </SheetContent>
        </Sheet>
    );
}
