/**
 * @file PromotionsListing.client.tsx
 * @description The list of the public `/{lang}/promociones/` page (HOS-2589 D-2).
 *
 * The page SSR renders only the shell; this island reads
 * `GET /public/owner-promotions/listing` per page with the session cookie and the
 * session-stable `listing` seed, so a free reader keeps the same pick on every page
 * for the whole browser session (AC-31). States: loading, error with retry, empty,
 * the cards with previous/next pagination, and one invitation for a guest: the API
 * locks every item for them (D07), so a grid of identical locked cards says nothing.
 *
 * Hydration: `client:load`.
 */

import { LockIcon } from '@repo/icons';
import type { PromotionListingResponse } from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/lib/auth-client';
import { buildLoginRedirect } from '@/lib/auth-redirect';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { getPromotionSeed } from '@/lib/promotions/promotion-seed';
import { fetchListingPromotions } from '@/lib/promotions/visible-promotions-api';
import { buildUrl } from '@/lib/urls';
import { PromotionCards } from './PromotionCards';
import styles from './PromotionCards.module.css';
import { useVipPlanName } from './use-promotion-policy';

/** Cards per page. */
export const PROMOTIONS_PAGE_SIZE = 12;

/** Props of {@link PromotionsListing}. */
export interface PromotionsListingProps {
    readonly locale: SupportedLocale;
    readonly apiUrl: string;
}

type ListingState =
    | { readonly kind: 'loading' }
    | { readonly kind: 'error' }
    | { readonly kind: 'ready'; readonly data: PromotionListingResponse };

/**
 * The promotions listing island.
 *
 * @param props - See {@link PromotionsListingProps}.
 * @returns The list region.
 */
export function PromotionsListing({ locale, apiUrl }: PromotionsListingProps) {
    const { t, tPlural } = createTranslations(locale);
    const [page, setPage] = useState(1);
    const [onlyExclusive, setOnlyExclusive] = useState(false);
    const { data: session, isPending: sessionPending } = useSession();
    const [state, setState] = useState<ListingState>({ kind: 'loading' });

    const load = useCallback(
        async (target: number): Promise<void> => {
            setState({ kind: 'loading' });
            const { seed } = getPromotionSeed({ context: 'listing' });
            const result = await fetchListingPromotions({
                apiUrl,
                page: target,
                pageSize: PROMOTIONS_PAGE_SIZE,
                seed
            });
            setState(result.ok ? { kind: 'ready', data: result.data } : { kind: 'error' });
        },
        [apiUrl]
    );

    useEffect(() => {
        void load(page);
    }, [load, page]);

    const hasLocked =
        state.kind === 'ready' &&
        state.data.items.some((item) => item.kind === 'locked' || item.audience === 'vip');
    const { vipPlanName } = useVipPlanName({ apiUrl, enabled: hasLocked });

    if (state.kind === 'loading' || sessionPending) {
        return (
            <p
                className={styles.status}
                aria-busy="true"
            >
                {t('common.loading')}
            </p>
        );
    }
    if (state.kind === 'error') {
        return (
            <div
                className={styles.section}
                role="alert"
            >
                <p className={styles.status}>{t('common.promotions.loadError')}</p>
                <div className={styles.statusActions}>
                    <button
                        type="button"
                        className={styles.pageButton}
                        onClick={() => void load(page)}
                    >
                        {t('common.retry')}
                    </button>
                </div>
            </div>
        );
    }

    const { items, meta, pagination } = state.data;
    if (items.length === 0) {
        return <p className={styles.status}>{t('common.promotions.page.empty')}</p>;
    }

    const guest = !session?.user && !meta.isVip;
    const currentUrl = buildUrl({ locale, path: 'promociones' });
    if (guest) {
        return (
            <section
                className={styles.invite}
                aria-labelledby="promotions-guest-invite"
                data-testid="promotions-guest-invite"
            >
                <LockIcon
                    size="lg"
                    aria-hidden="true"
                />
                <h2
                    id="promotions-guest-invite"
                    className={styles.sectionTitle}
                >
                    {tPlural('common.promotions.guestInviteTitle', pagination.total, {
                        total: pagination.total
                    })}
                </h2>
                <p>{t('common.promotions.guestInviteBody')}</p>
                {vipPlanName ? (
                    <p>{t('common.promotions.dialog.plan', undefined, { plan: vipPlanName })}</p>
                ) : null}
                <div className={styles.statusActions}>
                    <a
                        className={styles.dialogCta}
                        href={`${buildUrl({ locale, path: 'auth/signup' })}?returnUrl=${encodeURIComponent(currentUrl)}`}
                    >
                        {t('common.auth.signUp')}
                    </a>
                    <a
                        className={styles.placeLink}
                        href={buildLoginRedirect({ locale, currentUrl })}
                    >
                        {t('common.auth.signIn')}
                    </a>
                </div>
            </section>
        );
    }

    const visible = items.filter((item) => item.kind === 'visible').length;
    return (
        <div
            className={styles.section}
            data-testid="promotions-listing"
        >
            <div className={styles.status}>
                <p>
                    {meta.isVip
                        ? tPlural('common.promotions.allAccess', pagination.total, {
                              total: pagination.total
                          })
                        : tPlural('common.promotions.visibleStatus', items.length, {
                              visible,
                              total: items.length
                          })}
                </p>
                {meta.isVip ? (
                    vipPlanName && (
                        <label>
                            <input
                                type="checkbox"
                                checked={onlyExclusive}
                                onChange={(event) => setOnlyExclusive(event.currentTarget.checked)}
                            />{' '}
                            {t('common.promotions.onlyExclusive', undefined, { plan: vipPlanName })}
                        </label>
                    )
                ) : (
                    <a
                        className={styles.placeLink}
                        href={buildUrl({ locale, path: 'planes/turistas/precios' })}
                    >
                        {vipPlanName
                            ? t('common.promotions.explorePlan', undefined, { plan: vipPlanName })
                            : t('common.promotions.viewPlans')}
                    </a>
                )}
            </div>
            <PromotionCards
                locale={locale}
                items={
                    meta.isVip && onlyExclusive
                        ? items.filter((item) => item.audience === 'vip')
                        : items
                }
                freeQuota={meta.freeQuota}
                vipPlanName={vipPlanName}
                showPlace
            />
            {pagination.totalPages > 1 ? (
                <nav
                    className={styles.pagination}
                    aria-label={t('common.promotions.page.paginationLabel')}
                >
                    <button
                        type="button"
                        className={styles.pageButton}
                        disabled={pagination.page <= 1}
                        onClick={() => setPage(pagination.page - 1)}
                    >
                        {t('common.promotions.page.previous')}
                    </button>
                    <span>
                        {t('common.promotions.page.pageStatus', undefined, {
                            page: pagination.page,
                            total: pagination.totalPages
                        })}
                    </span>
                    <button
                        type="button"
                        className={styles.pageButton}
                        disabled={pagination.page >= pagination.totalPages}
                        onClick={() => setPage(pagination.page + 1)}
                    >
                        {t('common.promotions.page.next')}
                    </button>
                </nav>
            ) : null}
        </div>
    );
}
