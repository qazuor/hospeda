import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { SentryIssuesPanel } from '@/features/sentry-issues/components/SentryIssuesPanel';
import { type SentryApp, sentryAppSchema } from '@/features/sentry-issues/hooks';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Authorized entry point for open Sentry issues. */
export const Route = createFileRoute('/_authed/plataforma/errores')({
    validateSearch: ({ app }: { readonly app?: SentryApp } & SearchSchemaInput) => ({
        app: sentryAppSchema.safeParse(app).data
    }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.SYSTEM_MAINTENANCE_MODE),
    component: SentryIssuesPage
});

function SentryIssuesPage() {
    const { app } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SentryIssuesPanel
            app={app}
            onApp={(next) => void navigate({ search: { app: next }, resetScroll: false })}
        />
    );
}
