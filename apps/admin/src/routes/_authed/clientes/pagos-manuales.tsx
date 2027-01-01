import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { parseListSearch } from '@/components/screen-shell/useListSearch';
import { UnpaidScreen } from '@/features/billing-insights/components/UnpaidScreen';
import {
    manualSearchDefaults,
    manualSearchSchema
} from '@/features/billing-insights/hooks/useCharges';
import {
    unpaidSearchDefaults,
    unpaidSearchSchema
} from '@/features/billing-insights/hooks/useUnpaid';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Authorized entry point for unpaid subscriptions. */
export const Route = createFileRoute('/_authed/clientes/pagos-manuales')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        input.tab === 'manual'
            ? parseListSearch({ schema: manualSearchSchema, defaults: manualSearchDefaults, input })
            : parseListSearch({
                  schema: unpaidSearchSchema,
                  defaults: unpaidSearchDefaults,
                  input
              }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: UnpaidPage
});

function UnpaidPage() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <UnpaidScreen
            search={search}
            onSearch={(next) => void navigate({ search: next, resetScroll: false })}
        />
    );
}
