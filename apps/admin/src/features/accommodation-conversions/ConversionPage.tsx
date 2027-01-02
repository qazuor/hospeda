/**
 * @file ConversionPage.tsx
 * A conversion of listings into a complex or hotel (HOS-55, U13.14): its listings, what the saved
 * plan would find, and the editor of the plan. A closed one is only read.
 */
import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { ColumnTFunction } from '@/components/entity-list/types';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { getPublicationStatusBadgeOptions } from '@/features/listing/config/publication-status-options';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { ConversionNotices } from './components/ConversionNotices';
import { ConversionPlanEditor } from './components/ConversionPlanEditor';
import { ConversionSummary } from './components/ConversionSummary';
import { type ConversionSnapshot, useConversionSnapshot } from './hooks/useConversionSnapshot';
import { isOpenConversion } from './hooks/useConversions';
import { describeReadError } from './utils/conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** Body of `/pendientes/conversiones/$id`. */
export function ConversionPage({ id }: { readonly id: string }) {
    const { t, locale } = useTranslations();
    const [opening, setOpening] = useState(0);
    /** What the editor was opened with. It stays open over it, whatever is read later. */
    const [opened, setOpened] = useState<ConversionSnapshot | null>(null);
    const { conversion, detail, canPrepare, snapshot, readAgain } = useConversionSnapshot({ id });
    const target = detail?.listings.find(({ isTarget }) => isTarget);
    const isOpen = detail !== undefined && isOpenConversion(detail.status);
    const conversionFailure = conversion.isError
        ? describeReadError({ error: conversion.error, t })
        : null;
    const snapshotFailure = snapshot.isError
        ? describeReadError({ error: snapshot.error, t })
        : null;

    if (!opened && snapshot.data) setOpened(snapshot.data);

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
                                    <dd>{detail.createdAt.toLocaleString(locale)}</dd>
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
                            <ConversionNotices
                                detail={detail}
                                isRefreshing={conversion.isFetching}
                                listings={opened?.listings ?? null}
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
                                    onReopen={(next) => {
                                        setOpening((now) => now + 1);
                                        setOpened(next);
                                    }}
                                />
                            ) : null}
                        </>
                    ) : null}
                </div>
            </SidebarPageLayout>
        </RoutePermissionGuard>
    );
}
