/**
 * Announcements editor — create form (SPEC-156 PR-4 T-039).
 *
 * Route: /platform/critical/announcements/new
 *
 * Generates a fresh UUID, mounts the shared <AnnouncementForm>, and on
 * submit appends the new item to the announcements.global array via
 * useUpdatePlatformSetting. Existing items are preserved.
 *
 * Permission gate: same as the list page — MAINTENANCE_MODE_WRITE
 * (SUPER_ADMIN-only). Lower roles redirect to /auth/forbidden.
 */

import { type AnnouncementItem, type AnnouncementsValue, PermissionEnum } from '@repo/schemas';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';
import { AnnouncementForm } from '@/features/announcements/AnnouncementForm';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import type { AuthState } from '@/lib/auth-session';

export const Route = createFileRoute('/_authed/platform/critical/announcements/new')({
    beforeLoad: ({ context }) => {
        // TYPE-WORKAROUND: TanStack Router types `beforeLoad` context as a generic
        // `Record<string, unknown>`; the `_authed` layout injects `AuthState` at runtime
        // but the type system doesn't propagate it to child route guards automatically.
        const authState = context as unknown as AuthState;
        const canWrite = authState.permissions?.includes(PermissionEnum.MAINTENANCE_MODE_WRITE);
        if (!canWrite) {
            throw redirect({ to: '/auth/forbidden' });
        }
    },
    component: NewAnnouncementPage
});

function NewAnnouncementPage() {
    const { t } = useTranslations();
    const navigate = useNavigate();
    const { addToast } = useToast();

    const query = usePlatformSetting({ key: 'announcements.global' });
    const mutation = useUpdatePlatformSetting({ key: 'announcements.global' });
    const saving = useRef(false);

    // crypto.randomUUID() is available in every browser that the admin
    // supports + in the jsdom test environment, so no polyfill is needed.
    // We memoize so React reruns do not regenerate the id between renders.
    const newId = useMemo(() => crypto.randomUUID(), []);

    const existing: AnnouncementsValue = query.data?.row?.value ?? [];

    const handleSubmit = (item: AnnouncementItem): void => {
        saving.current = true;
        const next: AnnouncementsValue = [...existing, item];
        mutation.mutate(next, {
            onSuccess: () => {
                addToast({
                    message: t('admin-pages.announcements.list.newAnnouncement'),
                    variant: 'success'
                });
                navigate({ to: '/platform/critical/announcements' });
            },
            onError: () => {
                saving.current = false;
                addToast({
                    message: t('admin-pages.announcements.form.errorGeneric'),
                    variant: 'error'
                });
            }
        });
    };

    return (
        <div className="mx-auto max-w-3xl space-y-6 p-6">
            <div>
                <h2 className="mb-2 font-bold text-2xl">
                    {t('admin-pages.announcements.form.createTitle')}
                </h2>
                <p className="text-muted-foreground">
                    {t('admin-pages.announcements.form.createSubtitle')}
                </p>
            </div>

            <AnnouncementForm
                itemId={newId}
                submitting={mutation.isPending}
                isSaving={() => saving.current}
                submitLabel={t('admin-pages.announcements.form.submitCreate')}
                cancelHref="/platform/critical/announcements"
                onSubmit={handleSubmit}
            />
        </div>
    );
}
