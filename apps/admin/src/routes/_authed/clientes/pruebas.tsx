import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { parseListSearch } from '@/components/screen-shell/useListSearch';
import { TrialsScreen } from '@/features/billing-insights/components/TrialsScreen';
import {
    trialSearchDefaults,
    trialSearchSchema
} from '@/features/billing-insights/hooks/useTrials';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Authorized trials list and conversion. */
export const Route = createFileRoute('/_authed/clientes/pruebas')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({ schema: trialSearchSchema, defaults: trialSearchDefaults, input }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: TrialsPage
});

function TrialsPage() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <TrialsScreen
            search={search}
            onSearch={(next) => void navigate({ search: next, resetScroll: false })}
        />
    );
}
