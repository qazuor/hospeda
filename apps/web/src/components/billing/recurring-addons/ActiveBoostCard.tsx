import { PackageIcon } from '@repo/icons';
import type { OwnerActiveBoost } from '@repo/schemas';
import { IconTile } from '@/components/account/ui/IconTile';
import { AddonScopeBadge } from '@/components/billing/addon-purchase/AddonScopeBadge';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { ADDON_STORE_VERTICALS } from '@/lib/billing/addon-scope';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import { describeAddonDestination } from './RecurringAddonCard';
import styles from './RecurringAddonCard.module.css';

/**
 * One active one-time boost: what it is, where it applies and until when. It has no
 * actions, because it was paid once and ends on its own.
 */
export function ActiveBoostCard(input: {
    readonly boost: OwnerActiveBoost;
    readonly locale: SupportedLocale;
    readonly t: ReturnType<typeof createTranslations>['t'];
}) {
    const { boost, locale, t } = input;
    const destination = describeAddonDestination({ item: boost, t });
    return (
        <li
            className={styles.card}
            data-testid={`active-boost-${boost.addonInstanceId}`}
        >
            <IconTile size="md">
                <PackageIcon
                    size={20}
                    aria-hidden={true}
                />
            </IconTile>
            <div className={styles.body}>
                <p className={styles.title}>
                    {getAddonName({
                        offer: { slug: boost.slug, name: boost.name, description: null },
                        t
                    })}
                </p>
                <AddonScopeBadge
                    scopeType={boost.scopeType}
                    verticals={boost.verticals}
                    allVerticals={ADDON_STORE_VERTICALS}
                    t={t}
                />
                {destination && <p className={styles.destination}>{destination}</p>}
                {boost.endsAt && (
                    <p className={styles.facts}>
                        {t('billing.addonPurchase.recurringAddons.boostEndsAt', undefined, {
                            date: new Intl.DateTimeFormat(locale, {
                                dateStyle: 'long',
                                timeZone: 'America/Argentina/Buenos_Aires'
                            }).format(new Date(boost.endsAt))
                        })}
                    </p>
                )}
            </div>
        </li>
    );
}
