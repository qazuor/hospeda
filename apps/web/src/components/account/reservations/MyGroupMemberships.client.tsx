/**
 * @file MyGroupMemberships.client.tsx
 * @description "Grupos a los que me sumé" (HOS-2277): the named groups the signed-in user
 * confirmed they are going to, each with a "Salir" control.
 *
 * A membership shows only the group, the venue and the night: never another member and
 * never the organizer's phone. Leaving is offered only for a confirmed membership and only
 * until 2 hours before the arrival (`canMemberLeave`); past that the control is disabled
 * and says why. The API stays the authority: `409 TOO_LATE_TO_CANCEL` closes the control on
 * that row too. There is no QR and no pass.
 *
 * @module components/account/reservations/MyGroupMemberships
 */

import { type ReactNode, useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Button,
    DataList,
    ErrorState,
    ListRow,
    Section,
    StatusPill,
    useConfirm
} from '@/components/account/ui';
import { translateApiError } from '@/lib/api-errors';
import { formatDate } from '@/lib/format-utils';
import { parseCalendarDate } from '@/lib/host/benefit-usage-view';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { leaveGroup, listMyMemberships } from '@/lib/venue-reservations/group-api';
import {
    canMemberLeave,
    type GroupMembership,
    type MembershipStatus
} from '@/lib/venue-reservations/group-view';
import { isTooLateToCancel } from '@/lib/venue-reservations/reservation-view';

/** Props of {@link MyGroupMemberships}. */
export interface MyGroupMembershipsProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
}

type Load = 'loading' | 'ready' | 'failed';

const STATUS_TONE: Readonly<Record<MembershipStatus, 'success' | 'neutral' | 'danger'>> = {
    CONFIRMED: 'success',
    LEFT: 'neutral',
    CANCELLED_BY_VENUE: 'danger',
    CANCELLED_BY_ORGANIZER: 'neutral'
};

/**
 * Lists the groups the user joined and lets them leave.
 *
 * @param props - See {@link MyGroupMembershipsProps}.
 */
export function MyGroupMemberships({ locale }: MyGroupMembershipsProps) {
    const { t } = createTranslations(locale);
    const [items, setItems] = useState<readonly GroupMembership[]>([]);
    const [load, setLoad] = useState<Load>('loading');
    const [busyId, setBusyId] = useState<string | null>(null);
    const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());
    const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(
        null
    );
    const [now] = useState(() => new Date());
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });

    const reload = useCallback(async () => {
        setLoad('loading');
        const result = await listMyMemberships();
        if (result.ok) {
            setItems(result.data.items);
            setLoad('ready');
        } else {
            setLoad('failed');
        }
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    const handleLeave = async (membership: GroupMembership) => {
        // In-page confirmation: leaving tells the organizer they lost a member.
        const confirmed = await askConfirm({
            title: t('account.groups.leaveConfirmTitle'),
            description: t('account.groups.leaveConfirmDescription'),
            confirmLabel: t('account.groups.leaveConfirmAction')
        });
        if (!confirmed) return;
        setBusyId(membership.id);
        setMessage(null);
        const result = await leaveGroup({ membershipId: membership.id });
        setBusyId(null);
        if (result.ok) {
            setItems((current) =>
                current.map((entry) =>
                    entry.id === membership.id ? { ...entry, status: 'LEFT' } : entry
                )
            );
            setMessage({ tone: 'success', text: t('account.groups.left') });
            return;
        }
        if (isTooLateToCancel({ error: result.error })) {
            setClosedIds((current) => new Set(current).add(membership.id));
            setMessage({ tone: 'danger', text: t('account.groups.leaveTooLate') });
            return;
        }
        setMessage({
            tone: 'danger',
            text: translateApiError({
                error: result.error,
                locale,
                fallback: t('account.groups.leaveFailed')
            })
        });
    };

    const frame = (children: ReactNode) => (
        <Section
            title={t('account.groups.title')}
            helpId="section:account.reservations"
        >
            {children}
        </Section>
    );

    if (load === 'failed') {
        return frame(
            <ErrorState
                locale={locale}
                onRetry={reload}
                title={t('account.groups.errorTitle')}
                description={t('account.venueReservations.errorDescription')}
            />
        );
    }
    if (load === 'loading') return frame(<p>{t('account.groups.loading')}</p>);
    if (items.length === 0) return frame(<p>{t('account.groups.empty')}</p>);

    return frame(
        <div>
            <div
                role="status"
                aria-live="polite"
            >
                {message && (
                    <Alert
                        tone={message.tone}
                        locale={locale}
                    >
                        {message.text}
                    </Alert>
                )}
            </div>
            <DataList label={t('account.groups.title')}>
                {items.map((membership) => {
                    const date = parseCalendarDate(membership.date);
                    const dateLabel = date ? formatDate({ date, locale }) : membership.date;
                    const confirmed = membership.status === 'CONFIRMED';
                    const canLeave =
                        canMemberLeave({ membership, now }) && !closedIds.has(membership.id);
                    return (
                        <ListRow
                            key={membership.id}
                            rowId={membership.id}
                            title={membership.groupName}
                            href={
                                membership.venueSlug
                                    ? buildUrl({
                                          locale,
                                          path: `comer-y-salir/${membership.venueSlug}`
                                      })
                                    : undefined
                            }
                            meta={
                                <>
                                    {membership.venueName && <span>{membership.venueName}</span>}
                                    {membership.venueName && <span aria-hidden="true"> · </span>}
                                    <span>
                                        {t('account.venueReservations.when', undefined, {
                                            date: dateLabel,
                                            time: membership.time.slice(0, 5)
                                        })}
                                    </span>
                                </>
                            }
                            description={
                                confirmed && !canLeave
                                    ? t('account.groups.leaveTooLate')
                                    : undefined
                            }
                            wrapDescription
                            trailing={
                                <StatusPill tone={STATUS_TONE[membership.status]}>
                                    {t(`account.groups.status.${membership.status}`)}
                                </StatusPill>
                            }
                            actions={
                                confirmed
                                    ? [
                                          <Button
                                              key="leave"
                                              size="sm"
                                              variant="secondary"
                                              disabled={!canLeave}
                                              loading={busyId === membership.id}
                                              onClick={() => void handleLeave(membership)}
                                          >
                                              {t('account.groups.leave')}
                                          </Button>
                                      ]
                                    : []
                            }
                        />
                    );
                })}
            </DataList>
            {confirmDialog}
        </div>
    );
}
