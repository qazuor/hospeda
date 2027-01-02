import type { TranslationKey } from '@repo/i18n';
import { type AdminSubscriptionListItemHttp, PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { AgreementReference } from './AgreementReference';

type ActionLink = {
    /** Stable key used for the i18n label and the test id. */
    readonly key: 'cancellation' | 'revocation' | 'pause' | 'plan-change' | 'courtesy' | 'refunds';
    /** Permission that reveals this link. */
    readonly permission: PermissionEnum;
    /** TanStack Router target for the action page. */
    readonly to:
        | (typeof ADMIN_ROUTES)['subscriptions']['cancellation']
        | (typeof ADMIN_ROUTES)['subscriptions']['revocation']
        | (typeof ADMIN_ROUTES)['subscriptions']['pause']
        | (typeof ADMIN_ROUTES)['subscriptions']['planChange']
        | (typeof ADMIN_ROUTES)['subscriptions']['courtesy']
        | (typeof ADMIN_ROUTES)['subscriptions']['refunds'];
};

const ACTION_LINKS: readonly ActionLink[] = [
    {
        key: 'cancellation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        to: ADMIN_ROUTES.subscriptions.cancellation
    },
    {
        key: 'revocation',
        permission: PermissionEnum.BILLING_CANCEL_SUBSCRIPTION,
        to: ADMIN_ROUTES.subscriptions.revocation
    },
    {
        key: 'pause',
        permission: PermissionEnum.BILLING_PAUSE_SUBSCRIPTION,
        to: ADMIN_ROUTES.subscriptions.pause
    },
    {
        key: 'plan-change',
        permission: PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN,
        to: ADMIN_ROUTES.subscriptions.planChange
    },
    {
        key: 'courtesy',
        permission: PermissionEnum.BILLING_GRANT_COMPLIMENTARY,
        to: ADMIN_ROUTES.subscriptions.courtesy
    },
    {
        key: 'refunds',
        permission: PermissionEnum.BILLING_SETTLE_EXTERNAL,
        to: ADMIN_ROUTES.subscriptions.refunds
    }
];

const ACTION_LABEL_KEYS: Readonly<Record<ActionLink['key'], TranslationKey>> = {
    cancellation: 'admin-billing.subscriptionAdmin.actions.cancellation',
    revocation: 'admin-billing.subscriptionAdmin.actions.revocation',
    pause: 'admin-billing.subscriptionAdmin.actions.pause',
    'plan-change': 'admin-billing.subscriptionAdmin.actions.planChange',
    courtesy: 'admin-billing.subscriptionAdmin.actions.courtesy',
    refunds: 'admin-billing.subscriptionAdmin.actions.refunds'
};

/**
 * Renders the subscription action links, one per permission the current
 * user actually holds. Q4 applies to ordinary subscriptions only: agreement children
 * have no individual acts; payers allow only cancellation, revocation and refunds,
 * with the additional agreement permission. When no action permission is
 * present, a short notice is shown instead of an empty list.
 *
 * @param props.subscriptionId - UUID shared by every action route.
 */
export function SubscriptionActionLinks({
    subscriptionId,
    class: subscriptionClass,
    paymentMethod,
    agreementId
}: {
    readonly subscriptionId: string;
    readonly class: AdminSubscriptionListItemHttp['class'];
    readonly paymentMethod: AdminSubscriptionListItemHttp['paymentMethod'];
    readonly agreementId: string | null;
}) {
    const { t } = useTranslations();
    const permissions = useUserPermissions();
    const child = paymentMethod === 'AGREEMENT';
    const payer = subscriptionClass === 'ACUERDO';
    const managesAgreements = permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS);
    const visible = ACTION_LINKS.filter(
        (action) =>
            permissions.includes(action.permission) &&
            (!payer ||
                (managesAgreements &&
                    ['cancellation', 'revocation', 'refunds'].includes(action.key)))
    );

    return (
        <section
            data-testid="subscription-action-links"
            className="space-y-2"
        >
            <h2 className="font-semibold">{t('admin-billing.subscriptionAdmin.actions.title')}</h2>
            {agreementId && (
                <AgreementReference
                    agreementId={agreementId}
                    className="block underline"
                />
            )}
            {child ? null : visible.length === 0 ? (
                <p>{t('admin-billing.subscriptionAdmin.actions.noPermissions')}</p>
            ) : (
                <ul className="flex flex-wrap gap-x-4 gap-y-2">
                    {visible.map((action) => (
                        <li key={action.key}>
                            <Link
                                to={action.to}
                                params={{ subscriptionId }}
                                data-testid={`subscription-action-${action.key}`}
                                className="underline-offset-4 hover:underline"
                            >
                                {t(ACTION_LABEL_KEYS[action.key])}
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
