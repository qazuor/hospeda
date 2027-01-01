import { InsightsChargesQuerySchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { parseListSearch } from '@/components/screen-shell/useListSearch';
import { ChargesScreen } from '@/features/billing-insights/components/ChargesScreen';
import { chargeSearchDefaults } from '@/features/billing-insights/hooks/useCharges';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Protected entry point for the charges list. */
export const Route = createFileRoute('/_authed/clientes/cobros')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({
            schema: InsightsChargesQuerySchema,
            defaults: chargeSearchDefaults,
            input
        }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: ChargesPage
});

function ChargesPage() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <ChargesScreen
            search={search}
            onSearch={(next) => void navigate({ search: next, resetScroll: false })}
        />
    );
}
