import type { AddonOffersResponse } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { FilterChips } from '@/components/account/ui/FilterChips';
import { OptionCard } from '@/components/account/ui/OptionCard';
import { StatusPill } from '@/components/account/ui/StatusPill';
import { ADDON_CATEGORIES, resolveAddonCategory } from '@/lib/billing/addon-category';
import { ADDON_CATEGORY_ICONS } from '@/lib/billing/addon-category-icons';
import { getAddonDescription, getAddonName } from '@/lib/billing/addon-purchase';
import {
    ADDON_STORE_VERTICALS,
    filterOffersByVertical,
    orderAddonOffers,
    storeVerticals,
    verticalFromLocation
} from '@/lib/billing/addon-scope';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { formatPrice } from '@/lib/format-utils';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import styles from './AddonPurchase.module.css';
import { AddonScopeBadge } from './AddonScopeBadge';

type Offer = AddonOffersResponse['items'][number];
type Translate = ReturnType<typeof createTranslations>['t'];

/**
 * Select a saleable addon product from ONE store (HOS-2988): every offer together, ordered with the
 * add-ons of the account's verticals first and then by price, filterable by category and by
 * vertical. A link may open it pre-filtered (`?vertical=<slug>` or the legacy `#addons-<slug>`).
 */
export function AddonOfferList(input: {
    readonly offers: readonly Offer[];
    /** The account's verticals (D-5 order), or `null`/absent when unknown. */
    readonly accountVerticals?: readonly string[] | null;
    /**
     * Each product's verticals in the catalog, before narrowing to the account's, keyed by
     * `productId`. The badge says what the add-on covers, not what this account happens to hold.
     * Absent: the offer's own `compatibleVerticals`.
     */
    readonly catalogVerticals?: Readonly<Record<string, readonly string[]>>;
    readonly locale: SupportedLocale;
    readonly isActive?: (offer: Offer) => boolean;
    readonly onSelect: (offer: Offer) => void;
    readonly t: Translate;
}) {
    const [category, setCategory] = useState<string | null>('all');
    const [vertical, setVertical] = useState<string | null>(null);
    const ordered = useMemo(
        () =>
            orderAddonOffers({
                offers: input.offers,
                accountVerticals: input.accountVerticals ?? null
            }),
        [input.offers, input.accountVerticals]
    );
    const catalogOf = (offer: Offer): readonly string[] =>
        input.catalogVerticals?.[offer.productId] ?? offer.compatibleVerticals;
    const chipVerticals = useMemo(
        () => storeVerticals({ verticalLists: ordered.map((offer) => offer.compatibleVerticals) }),
        [ordered]
    );
    const chipKey = chipVerticals.join(',');
    // D-3: a link opens the store filtered; the browser only knows it after hydration.
    // biome-ignore lint/correctness/useExhaustiveDependencies: chipKey stands for chipVerticals
    useEffect(() => {
        const apply = () =>
            setVertical(
                verticalFromLocation({
                    search: window.location.search,
                    hash: window.location.hash,
                    available: chipVerticals
                })
            );
        apply();
        window.addEventListener('hashchange', apply);
        return () => window.removeEventListener('hashchange', apply);
    }, [chipKey]);
    const categories = ADDON_CATEGORIES.filter((id) =>
        ordered.some((offer) => resolveAddonCategory(offer) === id)
    );
    const visibleOffers = filterOffersByVertical({ offers: ordered, vertical }).filter(
        (offer) => !category || category === 'all' || resolveAddonCategory(offer) === category
    );
    return (
        <section
            className={styles.section}
            aria-label={input.t('billing.addonPurchase.chooseOffer')}
        >
            <h2>{input.t('billing.addonPurchase.chooseOffer')}</h2>
            {input.offers.length === 0 && <p>{input.t('billing.addonPurchase.noOffers')}</p>}
            <FilterChips
                label={input.t('billing.addonPurchase.filterCategory')}
                value={category ?? 'all'}
                onChange={setCategory}
                items={[
                    {
                        value: 'all',
                        label: input.t('billing.addonPurchase.allCategories'),
                        exclusive: true
                    },
                    ...categories.map((id) => ({
                        value: id,
                        label: input.t(`billing.addonPurchase.category.${id}`)
                    }))
                ]}
            />
            {chipVerticals.length > 1 && (
                <FilterChips
                    label={input.t('billing.addonPurchase.filterVertical')}
                    value={vertical ?? 'all'}
                    onChange={(value) => setVertical(value === 'all' ? null : value)}
                    items={[
                        {
                            value: 'all',
                            label: input.t('billing.addonPurchase.allVerticals'),
                            exclusive: true
                        },
                        ...chipVerticals.map((id) => ({
                            value: id,
                            label: input.t(resolveMySubscriptionVerticalLabelKey({ vertical: id }))
                        }))
                    ]}
                />
            )}
            {(['packs', 'boosts'] as const).map((group) => {
                const grouped = visibleOffers.filter(
                    (offer) =>
                        (offer.scopeType === 'VERTICAL_SUBSCRIPTION' &&
                        offer.chargeKind === 'PERIODICO'
                            ? 'packs'
                            : 'boosts') === group
                );
                if (grouped.length === 0) return null;
                return (
                    <div
                        key={group}
                        className={styles.section}
                    >
                        <h3 className={styles.groupTitle}>
                            {input.t(`billing.addonPurchase.group.${group}`)}
                        </h3>
                        <div className={styles.offerGrid}>
                            {grouped.map((offer) => {
                                const description = getAddonDescription({ offer, t: input.t });
                                const active = input.isActive?.(offer) === true;
                                const offerCategory = resolveAddonCategory(offer);
                                const Icon = ADDON_CATEGORY_ICONS[offerCategory];
                                const renewal = offer.cycle
                                    ? input.t(`billing.addonPurchase.cycle.${offer.cycle}`)
                                    : offer.validityDays
                                      ? input.t(
                                            offer.validityDays === 1
                                                ? 'billing.addonPurchase.days_one'
                                                : 'billing.addonPurchase.days_other',
                                            undefined,
                                            { count: offer.validityDays }
                                        )
                                      : input.t('billing.addonPurchase.oneTimeSummary');
                                return (
                                    <OptionCard
                                        key={offer.productId}
                                        data-testid={`addon-offer-${offer.productId}`}
                                        aria-disabled={active || undefined}
                                        onClick={() => {
                                            if (!active) input.onSelect(offer);
                                        }}
                                        icon={
                                            <Icon
                                                size={20}
                                                aria-hidden={true}
                                            />
                                        }
                                        title={
                                            <span className={styles.offerHeading}>
                                                <span className={styles.category}>
                                                    {input.t(
                                                        `billing.addonPurchase.category.${offerCategory}`
                                                    )}
                                                </span>
                                                <span className={styles.offerTitle}>
                                                    {getAddonName({ offer, t: input.t })}
                                                </span>
                                            </span>
                                        }
                                        description={description || undefined}
                                        meta={
                                            <AddonScopeBadge
                                                scopeType={offer.scopeType}
                                                verticals={catalogOf(offer)}
                                                allVerticals={ADDON_STORE_VERTICALS}
                                                t={input.t}
                                            />
                                        }
                                        footer={
                                            <span className={styles.offerPrice}>
                                                {formatPrice({
                                                    amount: offer.price / 100,
                                                    currency: offer.currency,
                                                    locale: input.locale
                                                })}{' '}
                                                · {renewal}
                                            </span>
                                        }
                                        badge={
                                            active ? (
                                                <StatusPill tone="success">
                                                    {input.t('billing.addonPurchase.active')}
                                                </StatusPill>
                                            ) : undefined
                                        }
                                    />
                                );
                            })}
                        </div>
                    </div>
                );
            })}
        </section>
    );
}
