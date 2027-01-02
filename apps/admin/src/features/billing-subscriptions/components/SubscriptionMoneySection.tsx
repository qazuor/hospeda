import { type AdminSubscriptionDetailHttp, PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { formatMinorUnits, formatShortDate } from '@/lib/format-helpers';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/** Shows the resolved charge amounts and the promotions used by the billing API. */
export function SubscriptionMoneySection({
    detail
}: {
    readonly detail: AdminSubscriptionDetailHttp;
}) {
    const { t, tPlural } = useTranslations();
    const permissions = useUserPermissions();
    // A child has no payments of its own; a payer's are an act of its agreement (AC-10.4).
    const offersRefunds =
        detail.paymentMethod !== 'AGREEMENT' &&
        (detail.class !== 'ACUERDO' ||
            permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS));
    const unknown = t('admin-billing.insights.unknown');
    const money = (amountMinor: number | null) =>
        amountMinor === null ? unknown : formatMinorUnits({ amountMinor, currency: 'ARS' });
    const eligible = detail.status === 'ACTIVE' || detail.status === 'GRACE_PERIOD';
    return (
        <section className="space-y-2">
            <h2 className="font-semibold">{t('admin-billing.insights.moneyTitle')}</h2>
            <dl className="grid gap-2 sm:grid-cols-2">
                <div>
                    <dt>{t('admin-billing.insights.listPrice')}</dt>
                    <dd>{money(detail.price?.amountMinor ?? null)}</dd>
                </div>
                <div>
                    <dt>{t('admin-billing.insights.nextCharge')}</dt>
                    <dd>
                        {eligible
                            ? detail.nextChargeAt
                                ? `${money(detail.nextAmountMinor)} · ${formatShortDate({ date: detail.nextChargeAt })}`
                                : unknown
                            : t('admin-billing.insights.noCharge')}
                    </dd>
                </div>
                <div>
                    <dt>{t('admin-billing.insights.lastCharge')}</dt>
                    <dd>
                        {detail.lastCharge
                            ? `${money(detail.lastCharge.amountMinor)} · ${formatShortDate({ date: detail.lastCharge.at })}`
                            : unknown}
                    </dd>
                </div>
                <div>
                    <dt>{t('admin-billing.insights.promos')}</dt>
                    <dd>
                        {detail.promos?.length ? (
                            <ul>
                                {detail.promos.map((promo) => (
                                    <li key={promo.code}>
                                        {promo.code}:{' '}
                                        {promo.effect === 'PERCENTAGE'
                                            ? t('admin-billing.insights.percentOff', {
                                                  amount: promo.amountMinor
                                              })
                                            : t('admin-billing.insights.fixedOff', {
                                                  amount: money(promo.amountMinor)
                                              })}
                                        {' · '}
                                        {promo.chargesLeft === null
                                            ? t('admin-billing.insights.noPromoLimit')
                                            : tPlural(
                                                  'admin-billing.insights.chargesLeft',
                                                  promo.chargesLeft
                                              )}
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            t('admin-billing.insights.noPromos')
                        )}
                    </dd>
                </div>
            </dl>
            {offersRefunds && (
                <Link
                    to={ADMIN_ROUTES.subscriptions.refunds}
                    params={{ subscriptionId: detail.id }}
                    className="underline"
                >
                    {t('admin-billing.insights.paymentsAndRefunds')}
                </Link>
            )}
        </section>
    );
}
