import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { DetailErrorState } from '@/components/shared/DetailErrorState';
import { PartnerForm } from '@/features/partners/components/PartnerForm';
import {
    usePartnerQuery,
    useUpdatePartnerMutation
} from '@/features/partners/hooks/usePartnerQuery';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';

export const Route = createFileRoute('/_authed/clientes/aliados/$id_/edit')({
    component: PartnerEditPage,
    loader: async ({ params }) => ({ partnerId: params.id }),
    errorComponent: createErrorComponent('Partner'),
    pendingComponent: createPendingComponent()
});

function PartnerEditPage() {
    const { id } = Route.useParams();
    const navigate = useNavigate();
    const query = usePartnerQuery(id);
    const updateMutation = useUpdatePartnerMutation(id);

    if (query.isLoading) {
        return <div className="p-6">Cargando partner...</div>;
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

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.PARTNER_MANAGE]}>
            <div className="space-y-6 p-6">
                <div>
                    <h1 className="font-semibold text-2xl">Editar partner</h1>
                    <p className="text-muted-foreground">Actualizá sus datos comerciales.</p>
                </div>

                <PartnerForm
                    initialData={query.data}
                    isSubmitting={updateMutation.isPending}
                    submitLabel="Guardar cambios"
                    onSubmit={async (data) => {
                        await updateMutation.mutateAsync(data as never);
                        navigate({ to: `/clientes/aliados/${id}` });
                    }}
                />
            </div>
        </RoutePermissionGuard>
    );
}
