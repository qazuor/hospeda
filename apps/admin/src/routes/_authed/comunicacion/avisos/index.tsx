/**
 * Announcements editor — list view (SPEC-156 PR-4 T-038).
 *
 * Route: /comunicacion/avisos
 *
 * Reads the current global announcements from the `announcements.global`
 * platform-setting key (shipped in PR-1) via the `usePlatformSetting` hook
 * shipped in PR-3, renders each row with text preview + variant badge +
 * window state + dismissible badge, and exposes edit + delete actions per
 * row plus a "New announcement" CTA.
 *
 * Delete writes the array back without the deleted item via
 * `useUpdatePlatformSetting`. The full editor (create / edit forms) lives
 * in T-039 / T-040.
 *
 * Permission gate (AC-23): same as /plataforma/ajustes-criticos — requires
 * MAINTENANCE_MODE_WRITE (SUPER_ADMIN-only). Lower roles redirect to
 * /auth/forbidden.
 */

import { AddIcon, DeleteIcon, EditIcon } from '@repo/icons';
import { type AnnouncementItem, type AnnouncementsValue, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { useState } from 'react';
import { DeleteConfirmDialog } from '@/components/shared/DeleteConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
    classifyWindow,
    formatWindowDate,
    pickPreviewText,
    pickVariantBadgeVariant
} from '@/features/announcements/helpers';
import { usePlatformSetting, useUpdatePlatformSetting } from '@/hooks/use-platform-setting';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import type { AuthState } from '@/lib/auth-session';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/comunicacion/avisos/')({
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
    component: AnnouncementsListPage
});

function AnnouncementsListPage() {
    const { t, locale } = useTranslations();
    const { addToast } = useToast();

    const query = usePlatformSetting({ key: 'announcements.global' });
    const mutation = useUpdatePlatformSetting({ key: 'announcements.global' });
    // Announcement id pending a delete confirmation.
    const [idToDelete, setIdToDelete] = useState<string | null>(null);

    const items: AnnouncementsValue = query.data?.row?.value ?? [];

    const deletingItem = items.find((item) => item.id === idToDelete);

    const handleDelete = (id: string): void => {
        setIdToDelete(id);
    };

    const confirmDelete = (): void => {
        if (!idToDelete) return;
        const next = items.filter((item) => item.id !== idToDelete);
        mutation.mutate(next, {
            onSuccess: () => {
                addToast({
                    message: t('admin-pages.announcements.list.deleteSuccess'),
                    variant: 'success'
                });
            },
            onError: () => {
                addToast({
                    message: t('admin-pages.announcements.list.deleteError'),
                    variant: 'error'
                });
            }
        });
        setIdToDelete(null);
    };

    return (
        <div className="mx-auto max-w-4xl space-y-6 p-6">
            <div className="flex items-center justify-between gap-4">
                <div>
                    <h2 className="mb-2 font-bold text-2xl">
                        {menuTitle({ route: '/comunicacion/avisos' })}
                    </h2>
                    <p className="text-muted-foreground">
                        {t('admin-pages.announcements.subtitle')}
                    </p>
                </div>
                <Button
                    asChild
                    data-testid="new-announcement-link"
                >
                    <Link to="/comunicacion/avisos/new">
                        <AddIcon className="mr-2 h-4 w-4" />
                        {t('admin-pages.announcements.list.newAnnouncement')}
                    </Link>
                </Button>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">
                        {menuTitle({ route: '/comunicacion/avisos' })}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    {query.isLoading && (
                        <p
                            className="text-muted-foreground text-sm"
                            data-testid="announcements-loading"
                        >
                            {t('admin-pages.announcements.list.loading')}
                        </p>
                    )}

                    {query.isError && (
                        <p className="text-destructive text-sm">
                            {t('admin-pages.announcements.list.error')}
                        </p>
                    )}

                    {!query.isLoading && !query.isError && items.length === 0 && (
                        <div
                            className="rounded-md border bg-muted/30 p-6 text-center"
                            data-testid="announcements-empty"
                        >
                            <p className="font-medium">
                                {t('admin-pages.announcements.list.empty.title')}
                            </p>
                            <p className="mt-1 text-muted-foreground text-sm">
                                {t('admin-pages.announcements.list.empty.description')}
                            </p>
                        </div>
                    )}

                    {items.length > 0 && (
                        <ul
                            className="space-y-3"
                            data-testid="announcements-list"
                        >
                            {items.map((item) => (
                                <AnnouncementRow
                                    key={item.id}
                                    item={item}
                                    locale={locale}
                                    onDelete={() => handleDelete(item.id)}
                                    deleting={mutation.isPending}
                                    t={t}
                                />
                            ))}
                        </ul>
                    )}
                </CardContent>
            </Card>

            <DeleteConfirmDialog
                subject={deletingItem ? { name: pickPreviewText(deletingItem) } : 'none'}
                open={idToDelete != null}
                onOpenChange={(open) => {
                    if (!open) setIdToDelete(null);
                }}
                title={t('admin-pages.announcements.list.deleteAction')}
                description={t('admin-pages.announcements.list.deleteConfirm')}
                cancelLabel={t('admin-pages.announcements.list.cancelAction')}
                confirmLabel={t('admin-pages.announcements.list.deleteAction')}
                onConfirm={confirmDelete}
            />
        </div>
    );
}

interface AnnouncementRowProps {
    readonly item: AnnouncementItem;
    readonly locale: string;
    readonly onDelete: () => void;
    readonly deleting: boolean;
    readonly t: ReturnType<typeof useTranslations>['t'];
}

function AnnouncementRow({ item, locale, onDelete, deleting, t }: AnnouncementRowProps) {
    const windowState = classifyWindow(item);
    const startLabel = formatWindowDate(item.startsAt, locale);
    const endLabel = formatWindowDate(item.endsAt, locale);

    const windowText = (() => {
        switch (windowState) {
            case 'between':
                return t('admin-pages.announcements.window.between', {
                    from: startLabel ?? '',
                    to: endLabel ?? ''
                });
            case 'startsAt':
                return t('admin-pages.announcements.window.startsAt', {
                    date: startLabel ?? ''
                });
            case 'endsAt':
                return t('admin-pages.announcements.window.endsAt', {
                    date: endLabel ?? ''
                });
            default:
                return t('admin-pages.announcements.window.alwaysOn');
        }
    })();

    return (
        <li
            className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-start sm:justify-between"
            data-testid="announcement-row"
            data-announcement-id={item.id}
        >
            <div className="flex-1 space-y-2">
                <p className="font-medium text-sm">{pickPreviewText(item)}</p>
                <div className="flex flex-wrap gap-2">
                    <Badge variant={pickVariantBadgeVariant(item.variant)}>
                        {t(`admin-pages.announcements.variant.${item.variant}` as const)}
                    </Badge>
                    <Badge variant="outline">
                        {item.dismissible
                            ? t('admin-pages.announcements.dismissible.yes')
                            : t('admin-pages.announcements.dismissible.no')}
                    </Badge>
                    <span className="text-muted-foreground text-xs">{windowText}</span>
                </div>
            </div>

            <div className="flex flex-row items-center gap-2 sm:flex-col sm:items-end">
                <Button
                    asChild
                    variant="outline"
                    size="sm"
                    data-testid="edit-announcement-link"
                >
                    <Link
                        to="/comunicacion/avisos/$id/edit"
                        params={{ id: item.id }}
                    >
                        <EditIcon className="mr-2 h-4 w-4" />
                        {t('admin-pages.announcements.list.editAction')}
                    </Link>
                </Button>
                <Button
                    variant="destructive"
                    size="sm"
                    disabled={deleting}
                    onClick={onDelete}
                    data-testid="delete-announcement-button"
                >
                    <DeleteIcon className="mr-2 h-4 w-4" />
                    {t('admin-pages.announcements.list.deleteAction')}
                </Button>
            </div>
        </li>
    );
}
