/**
 * @file ConversionPage.tsx
 * A conversion of listings into a complex or hotel (HOS-55, U13.14 and U13.15): its listings, the
 * preview of the saved plan, its actions and the editor of the plan. A closed one is only read.
 */
import { type ConversionAdminDetail, PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { ColumnTFunction } from '@/components/entity-list/types';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { getPublicationStatusBadgeOptions } from '@/features/listing/config/publication-status-options';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { ConversionActions } from './components/ConversionActions';
import { ConversionHistory } from './components/ConversionHistory';
import { ConversionPlanEditor } from './components/ConversionPlanEditor';
import { ConversionPreviewSection } from './components/ConversionPreviewSection';
import { ConversionSummary } from './components/ConversionSummary';
import { type ConversionSnapshot, useConversionSnapshot } from './hooks/useConversionSnapshot';
import { isOpenConversion, useConversionPreviewQuery } from './hooks/useConversions';
import type { EditorState } from './utils/conversion-actions';
import { formatConversionDate } from './utils/conversion-dates';
import { describeReadError } from './utils/conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** Body of `/pendientes/conversiones/$id`. */
export function ConversionPage({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    const [opening, setOpening] = useState(0);
    /** What the editor was opened with. It stays open over it, whatever is read later. */
    const [opened, setOpened] = useState<ConversionSnapshot | null>(null);
    const { conversion, detail, canPrepare, snapshot, readAgain } = useConversionSnapshot({ id });
    const target = detail?.listings.find(({ isTarget }) => isTarget);
    const isOpen = detail !== undefined && isOpenConversion(detail.status);
    const preview = useConversionPreviewQuery({ id, enabled: isOpen && detail?.plan !== null });
    const [editorState, setEditorState] = useState<Exclude<EditorState, string> | null>(null);
    const [isActing, setIsActing] = useState(false);
    const conversionFailure = conversion.isError
        ? describeReadError({ error: conversion.error, t })
        : null;
    const snapshotFailure = snapshot.isError
        ? describeReadError({ error: snapshot.error, t })
        : null;

    if (!opened && canPrepare && snapshot.data) setOpened(snapshot.data);

    const editor: EditorState = opened
        ? (editorState ?? 'loading')
        : canPrepare && !snapshotFailure
          ? 'loading'
          : 'none';

    /** Opens the editor over another reading, losing what it had. */
    function openEditor(next: ConversionSnapshot | null): void {
        setOpening((now) => now + 1);
        setEditorState(null);
        setOpened(next);
    }

    async function reopen(): Promise<void> {
        const reading = await readAgain();
        if (reading.ok) openEditor(reading.snapshot);
    }

    /** An action moved the conversion: the editor is closed, or opened over how it is now. */
    function followAction(next: ConversionAdminDetail): void {
        if (!isOpenConversion(next.status)) {
            openEditor(null);
            return;
        }
        const isBehind =
            editorState &&
            (editorState.status !== next.status ||
                editorState.preparedAt !== (next.preparedAt?.getTime() ?? null));
        // What somebody wrote is never thrown away by itself.
        if (isBehind && !editorState.isUnsaved) void reopen();
    }

    const statuses = getPublicationStatusBadgeOptions({ t: t as ColumnTFunction });

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.ACCOMMODATION_CONVERT]}>
            <SidebarPageLayout
                title={
                    target ? t(`${ROOT}.detailTitle`, { name: target.name }) : t(`${ROOT}.title`)
                }
                entityContext={{ name: target?.name }}
            >
                <div className="space-y-6">
                    {conversionFailure && !detail ? (
                        <div
                            role="alert"
                            className="space-y-2 text-destructive"
                        >
                            <p>{conversionFailure.message}</p>
                            {conversionFailure.canRetry ? (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void conversion.refetch()}
                                >
                                    {t(`${ROOT}.retry`)}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                    {!detail && !conversion.isError ? <p>{t(`${ROOT}.loading`)}</p> : null}
                    {detail ? (
                        <>
                            <dl className="grid gap-3 text-sm sm:grid-cols-3">
                                <div>
                                    <dt className="text-muted-foreground">
                                        {t(`${ROOT}.columns.status`)}
                                    </dt>
                                    <dd className="font-medium">
                                        {t(`${ROOT}.statuses.${detail.status}`)}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-muted-foreground">
                                        {t(`${ROOT}.columns.createdAt`)}
                                    </dt>
                                    <dd>{formatConversionDate(detail.createdAt)}</dd>
                                </div>
                                {detail.note ? (
                                    <div>
                                        <dt className="text-muted-foreground">
                                            {t(`${ROOT}.note`)}
                                        </dt>
                                        <dd className="whitespace-pre-wrap">{detail.note}</dd>
                                    </div>
                                ) : null}
                            </dl>
                            <ul className="space-y-1 text-sm">
                                {detail.listings.map((listing) => {
                                    return (
                                        <li key={listing.id}>
                                            <Link
                                                to={ADMIN_ROUTES.accommodations.detail}
                                                params={{ id: listing.id }}
                                                className="underline"
                                            >
                                                {listing.name}
                                            </Link>{' '}
                                            <span className="text-muted-foreground">
                                                {[
                                                    statuses.find(
                                                        ({ value }) =>
                                                            value === listing.publicationStatus
                                                    )?.label ?? listing.publicationStatus,
                                                    t(
                                                        `${ROOT}.roles.${listing.isTarget ? 'target' : 'origin'}`
                                                    )
                                                ].join(' · ')}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                            {isOpen ? (
                                <ConversionPreviewSection
                                    detail={detail}
                                    query={preview}
                                    isRefreshing={conversion.isFetching}
                                    listings={opened?.listings ?? null}
                                />
                            ) : null}
                            <ConversionHistory detail={detail} />
                            <ConversionActions
                                detail={detail}
                                isDetailUnread={conversion.isError}
                                isDetailFetching={conversion.isFetching}
                                preview={preview}
                                editor={editor}
                                onRetry={() => void conversion.refetch()}
                                onReopen={() => void reopen()}
                                onPendingChange={setIsActing}
                                onActed={followAction}
                            />
                            {isOpen ? null : (
                                <p className="rounded-md border p-3 text-sm">
                                    {t(`${ROOT}.closed`)}
                                </p>
                            )}
                            {isOpen && !canPrepare && !opened ? (
                                <p
                                    role="alert"
                                    className="rounded-md border border-destructive/40 p-3 text-sm"
                                >
                                    {t(`${ROOT}.cannotPrepare`)}
                                </p>
                            ) : null}
                            {canPrepare || opened ? null : <ConversionSummary detail={detail} />}
                            {canPrepare && !opened ? (
                                snapshotFailure && !snapshot.isFetching ? (
                                    <div
                                        role="alert"
                                        className="space-y-2"
                                    >
                                        <p>{t(`${ROOT}.listingsError`)}</p>
                                        <p>{snapshotFailure.message}</p>
                                        {snapshotFailure.canRetry ? (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => void snapshot.refetch()}
                                            >
                                                {t(`${ROOT}.retry`)}
                                            </Button>
                                        ) : null}
                                    </div>
                                ) : (
                                    <p>{t(`${ROOT}.loading`)}</p>
                                )
                            ) : null}
                            {opened ? (
                                <ConversionPlanEditor
                                    key={opening}
                                    snapshot={opened}
                                    onReread={readAgain}
                                    onReopen={openEditor}
                                    isLocked={isActing}
                                    onStateChange={setEditorState}
                                />
                            ) : null}
                        </>
                    ) : null}
                </div>
            </SidebarPageLayout>
        </RoutePermissionGuard>
    );
}
