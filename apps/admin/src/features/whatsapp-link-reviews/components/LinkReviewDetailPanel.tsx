/**
 * @file LinkReviewDetailPanel.tsx
 * Detail of one WhatsApp link review (HOS-2939): the request, the account that
 * holds the number, the requester (when known), the resolution and the actions.
 * The two actions exist only while `canResolve` is true; a SUPERSEDED request
 * says the owner already unlinked and there is nothing left to do.
 */

import type { WhatsAppLinkReviewAccount, WhatsAppLinkReviewDetail } from '@repo/schemas';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { NoticePendingBadge } from './NoticePendingBadge';
import { StatusBadge } from './StatusBadge';

/** Props for {@link LinkReviewDetailPanel}. */
export interface LinkReviewDetailPanelProps {
    readonly detail: WhatsAppLinkReviewDetail;
    readonly onRevoke: () => void;
    readonly onReject: () => void;
    readonly onClose: () => void;
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
    return (
        <div>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-sm">{children}</dd>
        </div>
    );
}

function AccountBlock({ account }: { readonly account: WhatsAppLinkReviewAccount }) {
    const { t } = useTranslations();
    return (
        <dl className="grid gap-2 sm:grid-cols-2">
            <Field label={t('admin-pages.whatsappLinkReviews.detail.account.email')}>
                {account.email}
            </Field>
            <Field label={t('admin-pages.whatsappLinkReviews.detail.account.displayName')}>
                {account.displayName ?? t('admin-pages.whatsappLinkReviews.detail.account.noName')}
            </Field>
            <Field label={t('admin-pages.whatsappLinkReviews.detail.account.lifecycleState')}>
                {account.lifecycleState}
            </Field>
            {account.deleted && (
                <Field label={t('admin-pages.whatsappLinkReviews.detail.account.deleted')}>
                    <Badge
                        data-testid="account-deleted"
                        variant="destructive"
                    >
                        {t('admin-pages.whatsappLinkReviews.detail.account.deletedBadge')}
                    </Badge>
                </Field>
            )}
        </dl>
    );
}

/**
 * Renders the detail panel of one review.
 *
 * @param props - See {@link LinkReviewDetailPanelProps}.
 */
export function LinkReviewDetailPanel({
    detail,
    onRevoke,
    onReject,
    onClose
}: LinkReviewDetailPanelProps) {
    const { t, locale } = useTranslations();
    const formatDate = (value: string) =>
        new Date(value).toLocaleString(locale, { hourCycle: 'h23' });
    const key = 'admin-pages.whatsappLinkReviews.detail';

    return (
        <section
            aria-label={t(`${key}.title`)}
            className="space-y-4 rounded-md border p-4"
        >
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold text-lg">{t(`${key}.title`)}</h2>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onClose}
                >
                    {t(`${key}.close`)}
                </Button>
            </div>

            <dl className="grid gap-2 sm:grid-cols-2">
                <Field label={t(`${key}.phone`)}>{detail.phoneE164}</Field>
                <Field label={t(`${key}.status`)}>
                    <StatusBadge status={detail.status} />
                </Field>
                <Field label={t(`${key}.requestedAt`)}>{formatDate(detail.requestedAt)}</Field>
                {detail.whatsappNoticePending && (
                    <Field label={t(`${key}.notice`)}>
                        <NoticePendingBadge />
                    </Field>
                )}
            </dl>

            <div className="space-y-2">
                <h3 className="font-medium text-sm">{t(`${key}.holder.title`)}</h3>
                {detail.activeLink ? (
                    <>
                        <p
                            data-testid="holder-linked-at"
                            className="text-muted-foreground text-xs"
                        >
                            {t(`${key}.holder.linkedAt`, {
                                date: formatDate(detail.activeLink.linkedAt)
                            })}
                        </p>
                        {detail.activeLink.account ? (
                            <AccountBlock account={detail.activeLink.account} />
                        ) : (
                            <p className="text-muted-foreground text-sm">
                                {t(`${key}.holder.accountUnknown`)}
                            </p>
                        )}
                    </>
                ) : (
                    <p className="text-muted-foreground text-sm">{t(`${key}.holder.none`)}</p>
                )}
            </div>

            <div className="space-y-2">
                <h3 className="font-medium text-sm">{t(`${key}.requester.title`)}</h3>
                {detail.requesterAccount ? (
                    <AccountBlock account={detail.requesterAccount} />
                ) : (
                    <p
                        data-testid="requester-unknown"
                        className="text-muted-foreground text-sm"
                    >
                        {t(`${key}.requester.unknown`)}
                    </p>
                )}
            </div>

            {detail.resolvedAt && (
                <div className="space-y-2">
                    <h3 className="font-medium text-sm">{t(`${key}.resolution.title`)}</h3>
                    <dl className="grid gap-2 sm:grid-cols-2">
                        <Field label={t(`${key}.resolution.resolvedAt`)}>
                            {formatDate(detail.resolvedAt)}
                        </Field>
                        {detail.resolutionReason && (
                            <Field label={t(`${key}.resolution.reason`)}>
                                <span className="whitespace-pre-wrap">
                                    {detail.resolutionReason}
                                </span>
                            </Field>
                        )}
                    </dl>
                </div>
            )}

            {detail.canResolve && (
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={onRevoke}
                    >
                        {t(`${key}.revoke`)}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={onReject}
                    >
                        {t(`${key}.reject`)}
                    </Button>
                </div>
            )}

            {!detail.canResolve && detail.status === 'SUPERSEDED' && (
                <p
                    data-testid="superseded-notice"
                    className="rounded-md bg-muted p-3 text-sm"
                >
                    {t(`${key}.supersededNotice`)}
                </p>
            )}
        </section>
    );
}
