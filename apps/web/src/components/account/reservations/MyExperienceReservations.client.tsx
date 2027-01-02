/**
 * @file MyExperienceReservations.client.tsx
 * @description The traveller's departure reservations in «Mi cuenta -> Reservas»
 * (HOS-1040), with the short code, the owner's reason and a cancel control while
 * the API says it may still be cancelled.
 *
 * @module components/account/reservations/MyExperienceReservations
 */

import type { ExperienceReservationGuest } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert,
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Section,
    StatusPill
} from '@/components/account/ui';
import { DEPARTURE_TIME_ZONE } from '@/lib/api/experience-departures';
import { experienceReservationsApi } from '@/lib/api/experience-reservations';
import { translateApiError } from '@/lib/api-errors';
import { EXPERIENCE_RESERVATION_TONE, readDepartureReason } from '@/lib/experience/departure-view';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** Props of {@link MyExperienceReservations}. */
export interface MyExperienceReservationsProps {
    readonly locale: SupportedLocale;
    readonly initialItems: readonly ExperienceReservationGuest[];
    /** The server read failed: show the error state with a retry, never an empty list. */
    readonly loadFailed: boolean;
}

/**
 * Lists the traveller's departure reservations.
 *
 * @param props - See {@link MyExperienceReservationsProps}.
 */
export function MyExperienceReservations({
    locale,
    initialItems,
    loadFailed
}: MyExperienceReservationsProps) {
    const { t, tPlural } = createTranslations(locale);
    const [items, setItems] = useState(initialItems);
    const [failed, setFailed] = useState(loadFailed);
    const [confirmingId, setConfirmingId] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string }>();
    const confirmRef = useRef<HTMLButtonElement>(null);
    /** The row whose «Cancelar» gets the focus back on «Conservar». */
    const returnTo = useRef<string | null>(null);
    // The focused button is gone on both swaps: hand the focus over.
    useEffect(() => {
        if (confirmingId) {
            confirmRef.current?.focus();
        } else if (returnTo.current) {
            document.querySelector<HTMLElement>(`[data-opener="${returnTo.current}"]`)?.focus();
            returnTo.current = null;
        }
    }, [confirmingId]);
    const formatter = new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: DEPARTURE_TIME_ZONE
    });

    const reload = useCallback(async () => {
        const result = await experienceReservationsApi.listMine();
        if (result.ok) setItems(result.data.items);
        setFailed(!result.ok);
    }, []);

    async function cancel(id: string) {
        setBusyId(id);
        setMessage(undefined);
        const result = await experienceReservationsApi.cancelMine({ id });
        setBusyId(null);
        setConfirmingId(null);
        if (result.ok) {
            setItems((current) =>
                current.map((item) => (item.id === id ? result.data.reservation : item))
            );
            setMessage({ tone: 'success', text: t('listing.departures.mine.cancelledNow') });
            return;
        }
        const reason = readDepartureReason({ error: result.error });
        setMessage({
            tone: 'danger',
            text: reason
                ? t(`listing.departures.reasons.${reason}`)
                : translateApiError({ error: result.error, locale })
        });
        await reload();
    }

    const frame = (children: React.ReactNode) => (
        <Section
            helpId="section:account.reservations"
            title={t('listing.departures.mine.title')}
        >
            {children}
        </Section>
    );

    if (failed) {
        return frame(
            <ErrorState
                locale={locale}
                onRetry={reload}
                title={t('listing.departures.mine.errorTitle')}
                description={t('listing.departures.mine.errorDescription')}
            />
        );
    }
    if (items.length === 0) {
        return frame(
            <EmptyState
                title={t('listing.departures.mine.empty')}
                actionLink={{
                    href: buildUrl({ locale, path: 'experiencias' }),
                    label: t('listing.departures.mine.discover')
                }}
            />
        );
    }
    return frame(
        <>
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
            <DataList label={t('listing.departures.mine.title')}>
                {items.map((item) => (
                    <ListRow
                        key={item.id}
                        rowId={item.id}
                        title={item.experience.name}
                        href={buildUrl({ locale, path: `experiencias/${item.experience.slug}` })}
                        meta={
                            <>
                                <span>{formatter.format(new Date(item.startsAt))}</span>
                                <span aria-hidden="true"> · </span>
                                <span>{tPlural('listing.departures.people', item.partySize)}</span>
                                <span aria-hidden="true"> · </span>
                                <span>
                                    {t('listing.departures.code', undefined, {
                                        code: item.shortCode
                                    })}
                                </span>
                            </>
                        }
                        description={
                            item.decisionNote
                                ? t('listing.departures.reason', undefined, {
                                      note: item.decisionNote
                                  })
                                : item.status === 'REQUESTED'
                                  ? t('listing.departures.mine.pendingHint')
                                  : undefined
                        }
                        wrapDescription
                        trailing={
                            <StatusPill tone={EXPERIENCE_RESERVATION_TONE[item.status]}>
                                {item.status === 'CANCELLED_BY_GUEST'
                                    ? t('account.venueReservations.cancelledByYou')
                                    : t(`listing.departures.reservationStatus.${item.status}`)}
                            </StatusPill>
                        }
                        actions={
                            item.canCancel
                                ? confirmingId === item.id
                                    ? [
                                          <Button
                                              key="confirm"
                                              ref={confirmRef}
                                              size="sm"
                                              variant="danger"
                                              loading={busyId === item.id}
                                              onClick={() => void cancel(item.id)}
                                          >
                                              {t('listing.departures.mine.cancelConfirm')}
                                          </Button>,
                                          <Button
                                              key="keep"
                                              size="sm"
                                              variant="secondary"
                                              onClick={() => {
                                                  returnTo.current = item.id;
                                                  setConfirmingId(null);
                                              }}
                                          >
                                              {t('listing.departures.mine.keep')}
                                          </Button>
                                      ]
                                    : [
                                          <Button
                                              key="cancel"
                                              data-opener={item.id}
                                              size="sm"
                                              variant="secondary"
                                              onClick={() => setConfirmingId(item.id)}
                                          >
                                              {t('listing.departures.mine.cancel')}
                                          </Button>
                                      ]
                                : []
                        }
                    />
                ))}
            </DataList>
        </>
    );
}
