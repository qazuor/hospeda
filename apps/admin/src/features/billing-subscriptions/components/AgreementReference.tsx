import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/**
 * "By agreement", linked only for whoever can open the agreement; for anyone else it is plain
 * text, so the row still says why it has no acts of its own.
 */
export function AgreementReference({
    agreementId,
    className
}: {
    readonly agreementId: string;
    readonly className?: string;
}) {
    const { t } = useTranslations();
    const permissions = useUserPermissions();
    const label = t('admin-billing.subscriptionAdmin.paymentMethods.AGREEMENT');
    if (!permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS))
        return <span className="block">{label}</span>;
    return (
        <Link
            to={ADMIN_ROUTES.agreements.detail}
            params={{ agreementId }}
            className={className}
        >
            {label}
        </Link>
    );
}
