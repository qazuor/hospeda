import { createFileRoute, redirect } from '@tanstack/react-router';
import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';

export const Route = createFileRoute('/')({
    beforeLoad: () => {
        // The admin has no public landing page. Always route to the panel home;
        // unauthenticated visitors are caught by the _authed guard, which
        // redirects them to the unified web signin (SPEC-182).
        throw redirect({ to: ADMIN_HOME_PATH });
    }
});
