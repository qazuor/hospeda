import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

/** Shows permitted links to lists already narrowed to this account. */
export function UserRelatedLinksCard({
    userId,
    permissions,
    email
}: {
    readonly userId: string;
    readonly permissions: readonly PermissionEnum[];
    readonly email?: string | null;
}) {
    const { t } = useTranslations();
    const has = (permission: PermissionEnum) => permissions.includes(permission);
    const links = [
        Boolean(email) && has(PermissionEnum.DIRECT_EMAIL_VIEW) && (
            <Link
                key="outgoingMail"
                to={ADMIN_ROUTES.outgoingMail.list}
                search={{ recipient: email ?? undefined }}
            >
                {t('admin-pages.access.users.relatedLinks.outgoingMail')}
            </Link>
        ),
        has(PermissionEnum.ACCOMMODATION_VIEW_ALL) && (
            <Link
                key="accommodations"
                to={ADMIN_ROUTES.accommodations.list}
                search={{ ownerId: userId }}
            >
                {t('admin-pages.access.users.relatedLinks.accommodations')}
            </Link>
        ),
        has(PermissionEnum.VENUE_VIEW_ALL) && (
            <Link
                key="venues"
                to={ADMIN_ROUTES.venues.list}
                search={{ ownerId: userId }}
            >
                {t('admin-pages.access.users.relatedLinks.venues')}
            </Link>
        ),
        has(PermissionEnum.EXPERIENCE_VIEW_ALL) && (
            <Link
                key="experiences"
                to={ADMIN_ROUTES.experiences.list}
                search={{ ownerId: userId }}
            >
                {t('admin-pages.access.users.relatedLinks.experiences')}
            </Link>
        ),
        has(PermissionEnum.BILLING_SUBSCRIPTION_INSPECT) && (
            <Link
                key="subscriptions"
                to={ADMIN_ROUTES.subscriptions.list}
                search={{ userId }}
            >
                {t('admin-pages.access.users.relatedLinks.subscriptions')}
            </Link>
        ),
        has(PermissionEnum.BILLING_GRANT_COMPLIMENTARY) && (
            <Link
                key="permanentGrants"
                to={ADMIN_ROUTES.permanentGrants.list}
                search={{ userId }}
            >
                {t('admin-pages.access.users.relatedLinks.permanentGrants')}
            </Link>
        ),
        (has(PermissionEnum.CONVERSATION_VIEW_ALL) ||
            has(PermissionEnum.CONVERSATION_VIEW_OWN)) && (
            <Link
                key="conversations"
                to={ADMIN_ROUTES.conversations.list}
                search={{ guestUserId: userId }}
            >
                {t('admin-pages.access.users.relatedLinks.conversations')}
            </Link>
        ),
        has(PermissionEnum.AUDIT_LOG_VIEW) && (
            <Link
                key="auditLogs"
                to={ADMIN_ROUTES.auditLogs.list}
                search={{ actorId: userId }}
            >
                {t('admin-pages.access.users.relatedLinks.auditLogs')}
            </Link>
        )
    ].filter((link) => link !== false);

    if (links.length === 0) return null;
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-pages.access.users.relatedLinks.title')}</CardTitle>
            </CardHeader>
            <CardContent>
                <ul className="space-y-2 text-primary text-sm underline underline-offset-4">
                    {links.map((link) => (
                        <li key={link.key}>{link}</li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    );
}
