import type { TranslationKey } from '@repo/i18n';
import { PartnerContentReviewStateEnum, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { DetailErrorState } from '@/components/shared/DetailErrorState';
import { PartnerBillingSetupCard } from '@/features/partners/components/PartnerBillingSetupCard';
import { PartnerEmptyPresenceCard } from '@/features/partners/components/PartnerEmptyPresenceCard';
import { PartnerMentionsSection } from '@/features/partners/components/PartnerMentionsSection';
import { PartnerPresenceModerationCard } from '@/features/partners/components/PartnerPresenceModerationCard';
import { usePartnerQuery } from '@/features/partners/hooks/usePartnerQuery';
import { partnerTypeName } from '@/hooks/use-partner-types';
import { useTranslations } from '@/hooks/use-translations';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { formatShortDate } from '@/lib/format-helpers';

/** Spanish labels for {@link PartnerContentReviewStateEnum}, plus "never submitted". */
const CONTENT_REVIEW_STATE_LABELS: Record<PartnerContentReviewStateEnum, string> = {
    [PartnerContentReviewStateEnum.PENDING]: 'Pendiente',
    [PartnerContentReviewStateEnum.APPROVED]: 'Aprobado',
    [PartnerContentReviewStateEnum.REJECTED]: 'Rechazado'
};

const NEVER_SUBMITTED_LABEL = 'Sin contenido enviado';

export const Route = createFileRoute('/_authed/clientes/aliados/$id')({
    component: PartnerViewPage,
    loader: async ({ params }) => ({ partnerId: params.id }),
    errorComponent: createErrorComponent('Aliado'),
    pendingComponent: createPendingComponent()
});

function PartnerViewPage() {
    const { id } = Route.useParams();
    const query = usePartnerQuery(id);
    const { t } = useTranslations();

    if (query.isLoading) {
        return <div className="p-6">Cargando aliado...</div>;
    }

    if (!query.data) {
        return (
            <div className="p-6">
                <DetailErrorState
                    error={query.error}
                    onRetry={() => void query.refetch()}
                />
            </div>
        );
    }

    const partner = query.data;

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.PARTNER_MANAGE]}>
            <div className="space-y-6 p-6">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h1 className="font-semibold text-2xl">{partner.name}</h1>
                        <p className="text-muted-foreground">{partner.slug}</p>
                    </div>
                    <Link
                        to="/clientes/aliados/$id/edit"
                        params={{ id: partner.id }}
                        className="rounded-md border px-4 py-2"
                    >
                        Editar
                    </Link>
                </div>

                <div className="grid gap-4 rounded-lg border p-4 md:grid-cols-2">
                    <div>
                        <span className="font-medium">Tipo:</span>{' '}
                        {partner.partnerType ? partnerTypeName(partner.partnerType) : '—'}
                    </div>
                    <div>
                        <span className="font-medium">Estado:</span>{' '}
                        {partner.lifecycleState &&
                            t(
                                `admin-entities.states.lifecycle.${partner.lifecycleState.toLowerCase()}` as TranslationKey
                            )}
                    </div>
                    <div>
                        <span className="font-medium">Revisión de contenido:</span>{' '}
                        {partner.contentReviewState
                            ? CONTENT_REVIEW_STATE_LABELS[partner.contentReviewState]
                            : NEVER_SUBMITTED_LABEL}
                    </div>
                    <div>
                        <span className="font-medium">Contenido aprobado:</span>{' '}
                        {partner.contentApprovedAt
                            ? formatShortDate({ date: partner.contentApprovedAt })
                            : 'Sin aprobar'}
                    </div>
                    <div className="md:col-span-2">
                        <span className="font-medium">Sitio web:</span>{' '}
                        {partner.websiteUrl ?? 'Sin sitio web'}
                    </div>
                    <div className="md:col-span-2">
                        <span className="font-medium">Descripción:</span>{' '}
                        {partner.description ?? 'Sin descripción'}
                    </div>
                </div>

                <PartnerPresenceModerationCard
                    partnerId={partner.id}
                    partnerName={partner.name}
                    presenceModerated={partner.presenceModerated}
                />

                <PartnerEmptyPresenceCard
                    partnerId={partner.id}
                    partnerName={partner.name}
                />

                <PartnerBillingSetupCard
                    partnerId={partner.id}
                    ownerUserId={partner.ownerUserId}
                />

                <PartnerMentionsSection partnerId={partner.id} />
            </div>
        </RoutePermissionGuard>
    );
}
