import { createFileRoute, redirect } from '@tanstack/react-router';

export const Route = createFileRoute('/auth/')({
    beforeLoad: () => {
        // HOS-2766 D-1: the admin hosts its own login again. The bare /auth/
        // path goes straight to it; a signed-in admin is then sent on to `/`
        // by the /auth layout (routes/auth.tsx).
        throw redirect({ to: '/auth/signin' });
    }
});
