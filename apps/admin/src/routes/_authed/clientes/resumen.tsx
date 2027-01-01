import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { BusinessSummaryScreen } from '@/features/billing-insights/components/BusinessSummaryScreen';
import { resolveMonthMoneySearch } from '@/features/billing-insights/hooks/useMonthMoney';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Authorized entry point for the business summary. */
export const Route = createFileRoute('/_authed/clientes/resumen')({
    validateSearch: ({ month }: { readonly month?: string } & SearchSchemaInput) => ({
        month: resolveMonthMoneySearch({ month }).month
    }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: BusinessSummaryPage
});

function BusinessSummaryPage() {
    const { month } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <BusinessSummaryScreen
            month={month}
            onMonth={(next) => void navigate({ search: { month: next }, resetScroll: false })}
        />
    );
}
