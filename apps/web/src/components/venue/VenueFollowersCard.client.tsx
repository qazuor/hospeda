/**
 * @file VenueFollowersCard.client.tsx
 * @description «Seguidores» card of the venue editor's events page (HOS-2266): the
 * EXACT number of people following the venue and of people who asked to be
 * reminded about an event, with no personal data (the API answers two integers).
 *
 * When the owner's plan lacks the notifications key the API answers
 * `403 ENTITLEMENT_REQUIRED`; the card then shows the locked state: a lock, a line
 * of copy and a link to the pricing page. The copy NEVER names a plan
 * (`venue-editor-upsell-no-plan-names.guard.test.ts`). Any other failure is shown as a
 * failure, never as a zero.
 *
 * Hydration: caller MUST use `client:load`.
 */

import { LockIcon, UsersIcon } from '@repo/icons';
import type { VenueFollowerSummary } from '@repo/schemas';
import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import { venueNotificationsApi } from '@/lib/venue/venue-notifications';
import styles from './VenueFollowersCard.module.css';

type CardState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'locked' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly summary: VenueFollowerSummary };

/** Props for {@link VenueFollowersCard}. */
export interface VenueFollowersCardProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
}

/**
 * The owner's followers card.
 *
 * @param props - See {@link VenueFollowersCardProps}.
 */
export function VenueFollowersCard({ listingId, locale }: VenueFollowersCardProps): JSX.Element {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<CardState>({ kind: 'loading' });

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await venueNotificationsApi.getFollowerSummary({ venueId: listingId });
            if (cancelled) return;
            if (result.ok) {
                setState({ kind: 'ready', summary: result.data });
            } else if (result.error.status === 403) {
                setState({ kind: 'locked' });
            } else {
                setState({ kind: 'error' });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [listingId]);

    const title = t('account.venueFollowers.title', 'Seguidores');

    return (
        <section
            className={styles.card}
            aria-label={title}
            data-testid="venue-followers-card"
        >
            <h2 className={styles.title}>
                <UsersIcon
                    size={18}
                    aria-hidden="true"
                />
                {title}
            </h2>

            {state.kind === 'loading' ? (
                <p
                    className={styles.muted}
                    aria-busy="true"
                >
                    {t('account.venueFollowers.loading', 'Cargando…')}
                </p>
            ) : null}

            {state.kind === 'error' ? (
                <p
                    className={styles.muted}
                    role="alert"
                    data-testid="venue-followers-error"
                >
                    {t(
                        'account.venueFollowers.error',
                        'No pudimos cargar los seguidores. Probá de nuevo más tarde.'
                    )}
                </p>
            ) : null}

            {state.kind === 'locked' ? (
                <div
                    className={styles.locked}
                    role="status"
                    data-testid="venue-followers-locked"
                >
                    <LockIcon
                        size={16}
                        aria-hidden="true"
                    />
                    <p className={styles.muted}>
                        {t(
                            'account.venueFollowers.locked',
                            'Con tu plan actual todavía no podés avisarle a tus seguidores. Mejorá tu plan para ver cuánta gente te sigue.'
                        )}{' '}
                        <a
                            className={styles.link}
                            href={buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE.venue })}
                        >
                            {t('account.venueFollowers.seePlans', 'Ver planes')}
                        </a>
                    </p>
                </div>
            ) : null}

            {state.kind === 'ready' ? (
                <dl className={styles.numbers}>
                    <div>
                        <dt className={styles.label}>
                            {t('account.venueFollowers.followersLabel', 'Siguen al local')}
                        </dt>
                        <dd
                            className={styles.value}
                            data-testid="venue-followers-count"
                        >
                            {state.summary.followers}
                        </dd>
                    </div>
                    <div>
                        <dt className={styles.label}>
                            {t(
                                'account.venueFollowers.subscribersLabel',
                                'Pidieron aviso de un evento'
                            )}
                        </dt>
                        <dd
                            className={styles.value}
                            data-testid="venue-subscribers-count"
                        >
                            {state.summary.eventSubscribers}
                        </dd>
                    </div>
                </dl>
            ) : null}
            {state.kind === 'ready' ? (
                <p className={styles.muted}>
                    {t(
                        'account.venueFollowers.privacy',
                        'Es solo el número: no vemos ni te mostramos quién es cada persona.'
                    )}
                </p>
            ) : null}
        </section>
    );
}
