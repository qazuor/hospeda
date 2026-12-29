/**
 * @file MyVenueNotifications.client.tsx
 * @description "Mi cuenta -> Avisos de locales": the venues the session user
 * follows and the events they asked to be reminded about («Avisame»), with
 * unfollow / cancel (HOS-2266).
 *
 * The list comes from `GET /protected/me/venue-notifications`. A venue that
 * dropped its plan keeps its rows: the API marks them `paused` and this island
 * shows an «En pausa» chip, while the unfollow / cancel buttons keep working (they
 * are never gated). Leaving asks first with the kit `ConfirmDialog` and removes
 * the row in place when the API accepts it.
 *
 * Hydration: caller MUST use `client:load`.
 */

import { BellIcon } from '@repo/icons';
import type { VenueEventSubscriptionItem, VenueFollowItem } from '@repo/schemas';
import type { JSX } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { venueNotificationsApi } from '@/lib/venue/venue-notifications';
import { addToast } from '@/store/toast-store';
import {
    Button,
    DataList,
    EmptyState,
    ErrorState,
    ListRow,
    Section,
    Skeleton,
    StatusPill,
    useConfirm
} from './ui';

/** `Date#getDay()` order: `0` = Sunday ... `6` = Saturday. */
const WEEKDAY_KEYS = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday'
] as const;

type ViewState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | {
          readonly kind: 'ready';
          readonly follows: readonly VenueFollowItem[];
          readonly subscriptions: readonly VenueEventSubscriptionItem[];
      };

/** Props for {@link MyVenueNotifications}. */
export interface MyVenueNotificationsProps {
    readonly locale: SupportedLocale;
}

/** Parses `YYYY-MM-DD` by hand: `new Date(string)` would shift the day in a negative-offset zone. */
function localDate({ date }: { readonly date: string }): Date {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/**
 * The user's follows and «Avisame» subscriptions.
 *
 * @param props - See {@link MyVenueNotificationsProps}.
 */
export function MyVenueNotifications({ locale }: MyVenueNotificationsProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [view, setView] = useState<ViewState>({ kind: 'loading' });
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });

    const load = useCallback(async () => {
        setView({ kind: 'loading' });
        const result = await venueNotificationsApi.listMine();
        setView(
            result.ok
                ? {
                      kind: 'ready',
                      follows: result.data.follows,
                      subscriptions: result.data.eventSubscriptions
                  }
                : { kind: 'error' }
        );
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const scheduleOf = useCallback(
        (item: VenueEventSubscriptionItem): string => {
            if (item.recurrence === 'weekly' && item.weekday !== null) {
                const dayKey = WEEKDAY_KEYS[item.weekday] ?? 'monday';
                return t('account.pages.venueNotifications.weeklyAt', '{{when}}, {{time}}', {
                    when: t(`venue.detail.venueEvents.weekly.${dayKey}`, dayKey),
                    time: item.startTime
                });
            }
            if (item.date) {
                return t('account.pages.venueNotifications.onceAt', '{{date}}, {{time}}', {
                    date: formatDate({
                        date: localDate({ date: item.date }),
                        locale,
                        options: { weekday: 'short', day: 'numeric', month: 'long' }
                    }),
                    time: item.startTime
                });
            }
            return item.startTime;
        },
        [locale, t]
    );

    const removeFollow = useCallback(
        async (follow: VenueFollowItem) => {
            await askConfirm({
                title: t('account.pages.venueNotifications.unfollowTitle', 'Dejar de seguir'),
                description: t(
                    'account.pages.venueNotifications.unfollowMessage',
                    'Vas a dejar de recibir avisos de eventos nuevos de {{venue}}.',
                    { venue: follow.venueName }
                ),
                confirmLabel: t('account.pages.venueNotifications.unfollow', 'Dejar de seguir'),
                cancelLabel: t('account.pages.venueNotifications.keep', 'Mantener'),
                onConfirm: async () => {
                    const result = await venueNotificationsApi.unfollow({
                        venueId: follow.venueId
                    });
                    if (!result.ok) {
                        throw new Error(
                            t(
                                'account.pages.venueNotifications.actionError',
                                'No pudimos guardar el cambio. Probá de nuevo.'
                            )
                        );
                    }
                    setView((current) =>
                        current.kind === 'ready'
                            ? {
                                  ...current,
                                  follows: current.follows.filter((row) => row.id !== follow.id)
                              }
                            : current
                    );
                    addToast({
                        type: 'success',
                        message: t(
                            'account.pages.venueNotifications.unfollowed',
                            'Dejaste de seguir al local.'
                        )
                    });
                }
            });
        },
        [askConfirm, t]
    );

    const cancelSubscription = useCallback(
        async (item: VenueEventSubscriptionItem) => {
            await askConfirm({
                title: t('account.pages.venueNotifications.cancelTitle', 'Cancelar el aviso'),
                description: t(
                    'account.pages.venueNotifications.cancelMessage',
                    'Vas a dejar de recibir avisos de {{event}}.',
                    { event: item.eventTitle }
                ),
                confirmLabel: t('account.pages.venueNotifications.cancel', 'Cancelar aviso'),
                cancelLabel: t('account.pages.venueNotifications.keep', 'Mantener'),
                onConfirm: async () => {
                    const result = await venueNotificationsApi.unsubscribe({
                        venueId: item.venueId,
                        eventId: item.eventId
                    });
                    if (!result.ok) {
                        throw new Error(
                            t(
                                'account.pages.venueNotifications.actionError',
                                'No pudimos guardar el cambio. Probá de nuevo.'
                            )
                        );
                    }
                    setView((current) =>
                        current.kind === 'ready'
                            ? {
                                  ...current,
                                  subscriptions: current.subscriptions.filter(
                                      (row) => row.id !== item.id
                                  )
                              }
                            : current
                    );
                    addToast({
                        type: 'success',
                        message: t('account.pages.venueNotifications.cancelled', 'Aviso cancelado.')
                    });
                }
            });
        },
        [askConfirm, t]
    );

    const title = t('account.pages.venueNotifications.title', 'Avisos de locales');

    if (view.kind === 'loading') {
        return (
            <Section
                title={title}
                helpId="section:account.venue-notifications"
            >
                <Skeleton.Row locale={locale} />
                <Skeleton.Row locale={locale} />
            </Section>
        );
    }

    if (view.kind === 'error') {
        return (
            <ErrorState
                locale={locale}
                description={t(
                    'account.pages.venueNotifications.loadError',
                    'No pudimos cargar tus avisos. Probá de nuevo más tarde.'
                )}
                onRetry={() => load()}
            />
        );
    }

    if (view.follows.length === 0 && view.subscriptions.length === 0) {
        return (
            <EmptyState
                title={t(
                    'account.pages.venueNotifications.empty',
                    'Todavía no seguís ningún local ni pediste avisos de eventos.'
                )}
                icon={<BellIcon size={28} />}
            />
        );
    }

    const pausedPill = (
        <StatusPill tone="warning">
            {t('account.pages.venueNotifications.paused', 'En pausa')}
        </StatusPill>
    );

    /** Why nothing arrives while a row says «En pausa». */
    const pausedHint = t(
        'account.pages.venueNotifications.pausedHint',
        'El local tiene los avisos en pausa: por ahora no te van a llegar.'
    );

    return (
        <>
            {view.follows.length > 0 ? (
                <Section
                    title={t(
                        'account.pages.venueNotifications.followsHeading',
                        'Locales que seguís'
                    )}
                    helpId="section:account.venue-notifications"
                >
                    <DataList
                        label={t(
                            'account.pages.venueNotifications.followsHeading',
                            'Locales que seguís'
                        )}
                    >
                        {view.follows.map((follow) => (
                            <ListRow
                                key={follow.id}
                                rowId={follow.id}
                                title={follow.venueName}
                                href={buildUrl({
                                    locale,
                                    path: `comer-y-salir/${follow.venueSlug}`
                                })}
                                description={follow.paused ? pausedHint : undefined}
                                wrapDescription
                                trailing={follow.paused ? pausedPill : undefined}
                                actions={[
                                    <Button
                                        key="unfollow"
                                        variant="danger-ghost"
                                        size="sm"
                                        onClick={() => void removeFollow(follow)}
                                        aria-label={`${t('account.pages.venueNotifications.unfollow', 'Dejar de seguir')}: ${follow.venueName}`}
                                    >
                                        {t(
                                            'account.pages.venueNotifications.unfollow',
                                            'Dejar de seguir'
                                        )}
                                    </Button>
                                ]}
                            />
                        ))}
                    </DataList>
                </Section>
            ) : null}

            {view.subscriptions.length > 0 ? (
                <Section
                    title={t('account.pages.venueNotifications.eventsHeading', 'Eventos con aviso')}
                    helpId="section:account.venue-notifications"
                >
                    <DataList
                        label={t(
                            'account.pages.venueNotifications.eventsHeading',
                            'Eventos con aviso'
                        )}
                    >
                        {view.subscriptions.map((item) => (
                            <ListRow
                                key={item.id}
                                rowId={item.id}
                                title={item.eventTitle}
                                href={buildUrl({ locale, path: `comer-y-salir/${item.venueSlug}` })}
                                meta={`${item.venueName} · ${scheduleOf(item)}`}
                                description={item.paused ? pausedHint : undefined}
                                wrapDescription
                                trailing={item.paused ? pausedPill : undefined}
                                actions={[
                                    <Button
                                        key="cancel"
                                        variant="danger-ghost"
                                        size="sm"
                                        onClick={() => void cancelSubscription(item)}
                                        aria-label={`${t('account.pages.venueNotifications.cancel', 'Cancelar aviso')}: ${item.eventTitle}`}
                                    >
                                        {t(
                                            'account.pages.venueNotifications.cancel',
                                            'Cancelar aviso'
                                        )}
                                    </Button>
                                ]}
                            />
                        ))}
                    </DataList>
                </Section>
            ) : null}
            {confirmDialog}
        </>
    );
}
