/**
 * @file ConversionPage.tsx
 * A conversion of listings into a complex or hotel (HOS-55, U13.14): its listings, what the saved
 * plan would find, and the editor of the plan. A closed one is only read.
 */
import {
    ConversionPlanSchema,
    PermissionEnum,
    PriceCurrencyEnum,
    PriceCurrencyEnumSchema
} from '@repo/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import type { ColumnTFunction } from '@/components/entity-list/types';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { useAccommodationUnits } from '@/features/accommodations/hooks/useAccommodationUnits';
import { getPublicationStatusBadgeOptions } from '@/features/listing/config/publication-status-options';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { ConversionNotices } from './components/ConversionNotices';
import {
    ConversionPlanEditor,
    type ConversionPlanEditorProps
} from './components/ConversionPlanEditor';
import { ConversionSummary } from './components/ConversionSummary';
import { useConversionListings } from './hooks/useConversionListings';
import { conversionsQueryKeys, isOpenConversion, useConversionQuery } from './hooks/useConversions';
import { describeConversionError } from './utils/conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** Body of `/pendientes/conversiones/$id`. */
export function ConversionPage({ id }: { readonly id: string }) {
    const { t, locale } = useTranslations();
    const queryClient = useQueryClient();
    const isReloading = useRef(false);
    const [opening, setOpening] = useState(0);
    /** What the editor was opened with. It stays open over it, whatever is read later. */
    const [opened, setOpened] = useState<Omit<ConversionPlanEditorProps, 'onReload'> | null>(null);
    const conversion = useConversionQuery({ id });
    // What was read on another visit may have an old plan: the editor waits for the last one.
    const detail = conversion.isFetchedAfterMount ? conversion.data : undefined;
    const target = detail?.listings.find(({ isTarget }) => isTarget);
    const isOpen = detail !== undefined && isOpenConversion(detail.status);
    const proposal = ConversionPlanSchema.safeParse(detail?.proposal);
    const canPrepare = isOpen && proposal.success;
    const isExistingTarget = target !== undefined && target.family !== 'SINGLE';
    const { listings, isError, retry } = useConversionListings({
        ids: canPrepare ? detail.listings.map((listing) => listing.id) : []
    });
    const units = useAccommodationUnits({
        accommodationId: target?.id ?? '',
        enabled: canPrepare && isExistingTarget
    });
    const existing = isExistingTarget ? (units.data ?? null) : null;
    const isReady =
        listings !== null &&
        (!isExistingTarget || (existing !== null && units.isFetchedAfterMount));

    if (!opened && canPrepare && isReady && target) {
        const currency = listings.get(target.id)?.currency ?? existing?.groups[0]?.currency;
        setOpened({
            detail,
            proposal: proposal.data,
            listings,
            existing,
            existingCurrency: existing
                ? (PriceCurrencyEnumSchema.safeParse(currency).data ?? PriceCurrencyEnum.ARS)
                : null
        });
    }

    async function reload(): Promise<void> {
        if (isReloading.current) return;
        isReloading.current = true;
        await queryClient.refetchQueries({ queryKey: conversionsQueryKeys.one(id) });
        isReloading.current = false;
        setOpening((now) => now + 1);
        setOpened(null);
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
                    {conversion.isError && !detail ? (
                        <div
                            role="alert"
                            className="space-y-2 text-destructive"
                        >
                            <p>{describeConversionError({ error: conversion.error, t })}</p>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void conversion.refetch()}
                            >
                                {t(`${ROOT}.retry`)}
                            </Button>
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
                                listings={listings}
                            />
                            {isOpen ? null : (
                                <p className="rounded-md border p-3 text-sm">
                                    {t(`${ROOT}.closed`)}
                                </p>
                            )}
                            {isOpen && !proposal.success && !opened ? (
                                <p
                                    role="alert"
                                    className="rounded-md border border-destructive/40 p-3 text-sm"
                                >
                                    {t(`${ROOT}.cannotPrepare`)}
                                </p>
                            ) : null}
                            {canPrepare || opened ? null : <ConversionSummary detail={detail} />}
                            {canPrepare && !isReady && !opened ? (
                                isError || (isExistingTarget && units.isError) ? (
                                    <div
                                        role="alert"
                                        className="space-y-2"
                                    >
                                        <p>{t(`${ROOT}.listingsError`)}</p>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={() => {
                                                retry();
                                                if (units.isError) void units.refetch();
                                            }}
                                        >
                                            {t(`${ROOT}.retry`)}
                                        </Button>
                                    </div>
                                ) : (
                                    <p>{t(`${ROOT}.loading`)}</p>
                                )
                            ) : null}
                            {opened ? (
                                <ConversionPlanEditor
                                    key={opening}
                                    {...opened}
                                    onReload={() => void reload()}
                                />
                            ) : null}
                        </>
                    ) : null}
                </div>
            </SidebarPageLayout>
        </RoutePermissionGuard>
    );
}
