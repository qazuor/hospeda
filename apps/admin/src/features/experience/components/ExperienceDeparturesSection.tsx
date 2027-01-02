/**
 * @file ExperienceDeparturesSection.tsx
 * @description Staff view of an experience's departures (HOS-1040): status,
 * seats and guide, the reservations of each one (no phone, no note) and the
 * cancellation with a mandatory reason. Nothing can be created from here.
 */

import { PermissionEnum } from '@repo/schemas';
import { useId, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useTranslations } from '@/hooks/use-translations';
import {
    type AdminDeparture,
    useCancelDeparture,
    useDepartureReservations,
    useExperienceDepartures
} from '../hooks/useExperienceDepartures';

/** Longest cancellation reason the API accepts. */
const REASON_MAX = 300;

const ARGENTINA_TIME = 'America/Argentina/Buenos_Aires';

function formatDateTime({ value, locale }: { readonly value: string; readonly locale: string }) {
    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        hourCycle: 'h23',
        timeZone: ARGENTINA_TIME
    }).format(new Date(value));
}

/** Renders the departures of one experience for staff. */
export function ExperienceDeparturesSection({ experienceId }: { readonly experienceId: string }) {
    const { t, locale } = useTranslations();
    const departures = useExperienceDepartures(experienceId);
    const cancel = useCancelDeparture(experienceId);
    const [openId, setOpenId] = useState<string | null>(null);
    const [cancellingId, setCancellingId] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const reasonId = useId();

    const items = departures.data ?? [];

    function toggleCancel(departureId: string | null) {
        setCancellingId(departureId);
        setReason('');
        cancel.reset();
    }

    function confirmCancel(departureId: string) {
        if (!reason.trim()) return;
        cancel.mutate(
            { departureId, reason: reason.trim() },
            { onSuccess: () => toggleCancel(null) }
        );
    }

    function statusLabel(status: AdminDeparture['status']): string {
        if (status === 'CANCELLED') return t('admin-pages.experienceDepartures.statusCancelled');
        if (status === 'FULL') return t('admin-pages.experienceDepartures.statusFull');
        return t('admin-pages.experienceDepartures.statusScheduled');
    }

    if (departures.isLoading) {
        return <p className="text-muted-foreground text-sm">{t('common.loading')}</p>;
    }
    if (departures.error) {
        return (
            <p
                className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
                role="alert"
            >
                {t('admin-pages.experienceDepartures.loadError')}
            </p>
        );
    }
    if (items.length === 0) {
        return (
            <p className="rounded-md border border-dashed p-6 text-center text-muted-foreground text-sm">
                {t('admin-pages.experienceDepartures.empty')}
            </p>
        );
    }

    return (
        <section className="space-y-3 rounded-lg border bg-card p-6">
            <h2 className="font-semibold text-lg">{t('admin-pages.experienceDepartures.title')}</h2>
            <ul className="space-y-3">
                {items.map((departure) => {
                    const date = formatDateTime({ value: String(departure.startsAt), locale });
                    const started = new Date(departure.startsAt).getTime() <= Date.now();
                    return (
                        <li
                            key={departure.id}
                            className="space-y-2 rounded-md border p-4"
                        >
                            <div className="flex flex-wrap items-center gap-3 text-sm">
                                <strong>{date}</strong>
                                <span className="rounded-full border px-2 py-0.5 text-xs">
                                    {statusLabel(departure.status)}
                                </span>
                                <span>
                                    {t('admin-pages.experienceDepartures.capacity')}:{' '}
                                    {departure.capacity ?? '—'}
                                </span>
                                <span>
                                    {t('admin-pages.experienceDepartures.confirmed')}:{' '}
                                    {departure.confirmed}
                                </span>
                                <span>
                                    {t('admin-pages.experienceDepartures.pending')}:{' '}
                                    {departure.pending}
                                </span>
                                <span>
                                    {t('admin-pages.experienceDepartures.guide')}:{' '}
                                    {departure.guideName ?? '—'}
                                </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    aria-expanded={openId === departure.id}
                                    onClick={() =>
                                        setOpenId(openId === departure.id ? null : departure.id)
                                    }
                                    size="sm"
                                    variant="outline"
                                >
                                    {t('admin-pages.experienceDepartures.reservations')}
                                </Button>
                                {departure.status !== 'CANCELLED' && !started ? (
                                    <PermissionGate
                                        permissions={[PermissionEnum.EXPERIENCE_EDIT_ALL]}
                                    >
                                        <Button
                                            onClick={() => toggleCancel(departure.id)}
                                            size="sm"
                                            variant="destructive"
                                        >
                                            {t('admin-pages.experienceDepartures.cancel')}
                                        </Button>
                                    </PermissionGate>
                                ) : null}
                            </div>
                            {cancellingId === departure.id ? (
                                <div className="space-y-2 rounded-md border border-destructive/40 p-3">
                                    <Label htmlFor={reasonId}>
                                        {t('admin-pages.experienceDepartures.reasonLabel')}
                                    </Label>
                                    <Textarea
                                        id={reasonId}
                                        maxLength={REASON_MAX}
                                        onChange={(event) => setReason(event.target.value)}
                                        required
                                        value={reason}
                                    />
                                    <p className="text-muted-foreground text-xs">
                                        {t('admin-pages.experienceDepartures.reasonHelp')}
                                    </p>
                                    {cancel.isError ? (
                                        <p
                                            className="text-destructive text-sm"
                                            role="alert"
                                        >
                                            {t('admin-pages.experienceDepartures.cancelError')}
                                        </p>
                                    ) : null}
                                    <div className="flex gap-2">
                                        <Button
                                            disabled={!reason.trim() || cancel.isPending}
                                            onClick={() => confirmCancel(departure.id)}
                                            size="sm"
                                            variant="destructive"
                                        >
                                            {t('admin-pages.experienceDepartures.confirmCancel')}
                                        </Button>
                                        <Button
                                            onClick={() => toggleCancel(null)}
                                            size="sm"
                                            variant="outline"
                                        >
                                            {t('admin-pages.experienceDepartures.keep')}
                                        </Button>
                                    </div>
                                </div>
                            ) : null}
                            {openId === departure.id ? (
                                <DepartureReservations
                                    departureId={departure.id}
                                    experienceId={experienceId}
                                />
                            ) : null}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/** Name, seats and status of each reservation of one departure. */
function DepartureReservations({
    experienceId,
    departureId
}: {
    readonly experienceId: string;
    readonly departureId: string;
}) {
    const { t } = useTranslations();
    const [page, setPage] = useState(1);
    const { data, isLoading, error } = useDepartureReservations({
        experienceId,
        departureId,
        page
    });

    if (isLoading) return <p className="text-sm">{t('common.loading')}</p>;
    if (error || !data) {
        return (
            <p
                className="text-destructive text-sm"
                role="alert"
            >
                {t('admin-pages.experienceDepartures.reservationsError')}
            </p>
        );
    }
    if (data.items.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                {t('admin-pages.experienceDepartures.noReservations')}
            </p>
        );
    }

    return (
        <div className="space-y-2">
            <table className="w-full text-left text-sm">
                <thead>
                    <tr className="border-b">
                        <th scope="col">{t('admin-pages.experienceDepartures.name')}</th>
                        <th scope="col">{t('admin-pages.experienceDepartures.seats')}</th>
                        <th scope="col">{t('admin-pages.experienceDepartures.status')}</th>
                    </tr>
                </thead>
                <tbody>
                    {data.items.map((reservation) => (
                        <tr key={reservation.id}>
                            <td>{reservation.contactName ?? '—'}</td>
                            <td>{reservation.partySize}</td>
                            <td>
                                {t(
                                    `admin-pages.experienceDepartures.reservationStatus.${reservation.status}`
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {data.pagination.totalPages > 1 ? (
                <nav className="flex items-center gap-3">
                    <Button
                        disabled={page <= 1}
                        onClick={() => setPage((current) => current - 1)}
                        size="sm"
                        variant="outline"
                    >
                        {t('admin-pages.experienceDepartures.previous')}
                    </Button>
                    <Button
                        disabled={page >= data.pagination.totalPages}
                        onClick={() => setPage((current) => current + 1)}
                        size="sm"
                        variant="outline"
                    >
                        {t('admin-pages.experienceDepartures.next')}
                    </Button>
                </nav>
            ) : null}
        </div>
    );
}
