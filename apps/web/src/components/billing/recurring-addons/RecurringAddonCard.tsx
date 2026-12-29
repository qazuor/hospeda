import { PackageIcon } from '@repo/icons';
import type { OwnerRecurringAddon } from '@repo/schemas';
import type { MouseEvent, Ref } from 'react';
import { Button } from '@/components/account/ui/Button';
import { IconTile } from '@/components/account/ui/IconTile';
import { AddonScopeBadge } from '@/components/billing/addon-purchase/AddonScopeBadge';
import { getAddonName } from '@/lib/billing/addon-purchase';
import { ADDON_STORE_VERTICALS } from '@/lib/billing/addon-scope';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { formatPrice } from '@/lib/format-utils';
import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import styles from './RecurringAddonCard.module.css';

type Translate = ReturnType<typeof createTranslations>['t'];

/**
 * Where an active add-on applies, said in words under its name (HOS-2988 AC-2.2): the listing
 * for a listing add-on, an explicit «listing no longer exists» for an orphaned one, and the
 * subscription or the account for the rest. Never «no listing» for an add-on that has none by
 * design.
 *
 * @param input.item - The active add-on.
 * @param input.t - Translator.
 */
export function describeAddonDestination(input: {
    readonly item: Pick<OwnerRecurringAddon, 'scopeType' | 'targetName' | 'verticals'>;
    readonly t: Translate;
}): string {
    const { item, t } = input;
    // An API from before HOS-2988 sends no scope: say only what is known.
    if (item.scopeType === undefined) return item.targetName ?? '';
    if (item.scopeType === 'LISTING')
        return (
            item.targetName ?? t('billing.addonPurchase.recurringAddons.destination.listingGone')
        );
    if (item.scopeType === 'VERTICAL_SUBSCRIPTION') {
        const verticals = item.verticals ?? [];
        const [only] = verticals;
        return verticals.length === 1 && only
            ? t('billing.addonPurchase.recurringAddons.destination.subscription', undefined, {
                  vertical: t(resolveMySubscriptionVerticalLabelKey({ vertical: only }))
              })
            : t('billing.addonPurchase.recurringAddons.destination.subscriptions');
    }
    return t('billing.addonPurchase.recurringAddons.destination.account');
}

/**
 * One active recurring add-on as a card (HOS-2988 R-2): the scope badge the store uses, price and
 * cycle, the next renewal (or an explicit line when none is written yet) and the inline
 * withdrawal confirmation. The confirmation text lives in the title column: inside the
 * auto-width actions column it widened that column until the title collapsed (HOS-2668).
 *
 * The confirmation shows «Cancelar» first, in the slot «Dar de baja» occupied, and the
 * destructive «Confirmar baja» second (HOS-3000): the second click of a double click lands on
 * the safe button.
 */
export function RecurringAddonCard(input: {
    readonly item: OwnerRecurringAddon;
    readonly locale: SupportedLocale;
    readonly t: Translate;
    readonly confirming: boolean;
    readonly busy: boolean;
    readonly cancelButtonRef: Ref<HTMLButtonElement>;
    readonly triggerRef: Ref<HTMLButtonElement> | undefined;
    readonly onWithdraw: () => void;
    readonly onConfirm: (event: MouseEvent<HTMLButtonElement>) => void;
    readonly onCancel: () => void;
}) {
    const { item, locale, t } = input;
    const destination = describeAddonDestination({ item, t });
    const renewal = item.nextRenewalAt
        ? t('billing.addonPurchase.renewal.next', undefined, {
              date: new Intl.DateTimeFormat(locale, {
                  dateStyle: 'long',
                  timeZone: 'America/Argentina/Buenos_Aires'
              }).format(new Date(item.nextRenewalAt))
          })
        : t('billing.addonPurchase.renewal.withSubscription');
    return (
        <li
            className={styles.card}
            data-row={item.addonInstanceId}
            data-testid={`recurring-addon-card-${item.addonInstanceId}`}
        >
            <IconTile size="md">
                <PackageIcon
                    size={20}
                    aria-hidden={true}
                />
            </IconTile>
            <div className={styles.body}>
                <p className={styles.title}>
                    <span data-testid={`recurring-addon-${item.addonInstanceId}`}>
                        {getAddonName({
                            offer: { slug: item.slug, name: item.name, description: null },
                            t
                        })}
                    </span>
                </p>
                {item.scopeType !== undefined && (
                    <AddonScopeBadge
                        scopeType={item.scopeType}
                        verticals={item.verticals ?? []}
                        allVerticals={ADDON_STORE_VERTICALS}
                        t={t}
                    />
                )}
                {destination && (
                    <p
                        className={styles.destination}
                        data-testid="recurring-addon-destination"
                    >
                        {destination}
                    </p>
                )}
                <p className={styles.facts}>
                    <span data-testid="recurring-addon-price">
                        {formatPrice({
                            amount: item.price / 100,
                            currency: item.currency,
                            locale
                        })}{' '}
                        · {t(`billing.addonPurchase.cycle.${item.cycle}`)}
                    </span>
                    <span data-testid="recurring-addon-renewal">{renewal}</span>
                </p>
                {input.confirming && (
                    <p
                        className={styles.confirmText}
                        data-testid="recurring-addon-withdraw-confirm-text"
                    >
                        {t('billing.addonPurchase.recurringAddons.confirmText')}
                    </p>
                )}
            </div>
            <div className={styles.actions}>
                {input.confirming ? (
                    <div
                        className={styles.confirm}
                        data-testid="recurring-addon-withdraw-confirm"
                    >
                        <Button
                            variant="secondary"
                            ref={input.cancelButtonRef}
                            type="button"
                            disabled={input.busy}
                            onClick={input.onCancel}
                        >
                            {t('billing.addonPurchase.recurringAddons.cancel')}
                        </Button>
                        <Button
                            variant="secondary"
                            className={styles.withdrawButton}
                            type="button"
                            disabled={input.busy}
                            onClick={input.onConfirm}
                        >
                            {t('billing.addonPurchase.recurringAddons.confirm')}
                        </Button>
                    </div>
                ) : (
                    <Button
                        variant="secondary"
                        className={styles.withdrawButton}
                        ref={input.triggerRef}
                        type="button"
                        data-testid={`recurring-addon-withdraw-${item.addonInstanceId}`}
                        onClick={input.onWithdraw}
                    >
                        {t('billing.addonPurchase.recurringAddons.withdraw')}
                    </Button>
                )}
            </div>
        </li>
    );
}
