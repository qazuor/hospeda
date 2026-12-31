import type { ExperienceGuide } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Button } from '@/components/account/ui/Button';
import { LockedState } from '@/components/account/ui/LockedState';
import { useConfirm } from '@/components/account/ui/use-confirm';
import { LimitAddonOfferAlert } from '@/components/billing/LimitAddonOfferAlert.client';
import { experienceDeparturesApi } from '@/lib/api/experience-departures';
import { experienceGuidesApi } from '@/lib/api/experience-guides';
import type { ApiResult } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import {
    type DepartureValues,
    departurePatch,
    hasDepartureStarted,
    readDepartureReason
} from '@/lib/experience/departure-view';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { DepartureForm } from './DepartureForm';
import { DepartureRow, formatDepartureDateTime, type OwnerDepartureRow } from './DepartureRow';
import styles from './ExperienceDepartures.module.css';

type Collection = Extract<
    Awaited<ReturnType<typeof experienceDeparturesApi.list>>,
    { ok: true }
>['data'];

/** Owner editor for individually scheduled departures, with their seats and guides. */
export function ExperienceDeparturesEditor({
    id,
    locale,
    plans
}: {
    readonly id: string;
    readonly locale: SupportedLocale;
    readonly plans: readonly { name: string }[];
}) {
    const { t, tPlural } = createTranslations(locale);
    const [result, setResult] = useState<ApiResult<Collection>>();
    const [guides, setGuides] = useState<readonly ExperienceGuide[]>([]);
    const [editing, setEditing] = useState<OwnerDepartureRow | 'new'>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [limitDetails, setLimitDetails] = useState<unknown>(null);
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    useEffect(() => {
        let active = true;
        async function load() {
            const [response, team] = await Promise.all([
                experienceDeparturesApi.list({ id }),
                experienceGuidesApi.list()
            ]);
            if (!active) return;
            setResult(response);
            if (team?.ok) setGuides(team.data.items);
        }
        void load();
        return () => {
            active = false;
        };
    }, [id]);
    const data = result?.ok ? result.data : undefined;
    const atLimit = data?.enabled === true && data.limit !== null && data.count >= data.limit;
    const title = t('listing.departures.title');
    const reservationsHref = buildUrl({
        locale,
        path: `mi-cuenta/comercio/experience/${id}/reservas`
    });
    const guidesHref = buildUrl({ locale, path: 'mi-cuenta/comercio/guias' });

    function errorText(failure: Extract<ApiResult<unknown>, { ok: false }>['error']) {
        const reason = readDepartureReason({ error: failure });
        if (reason === 'CAPACITY_BELOW_CONFIRMED') {
            const details = failure.details as { readonly confirmed?: number } | undefined;
            return t('listing.departures.reasons.CAPACITY_BELOW_CONFIRMED', undefined, {
                confirmed: details?.confirmed ?? 0
            });
        }
        if (reason) return t(`listing.departures.reasons.${reason}`);
        return translateApiError({ error: failure, locale });
    }

    async function mutate<T>(action: () => Promise<ApiResult<T>>, onDone?: (data: T) => void) {
        setBusy(true);
        setError('');
        setNotice('');
        setLimitDetails(null);
        try {
            const response = await action();
            if (!response.ok) {
                if (response.error.code === 'LIMIT_REACHED') {
                    setLimitDetails(
                        response.error.details ?? {
                            limitKey: 'max_experience_departures',
                            currentCount: data?.count ?? 0,
                            maxAllowed: data?.limit ?? 0
                        }
                    );
                } else {
                    setError(errorText(response.error));
                    // The list moved under the owner: show it as it is now.
                    if (response.error.status === 409) {
                        // The open edit holds the old row: drop it before reloading.
                        setEditing((current) => (current === 'new' ? current : undefined));
                        setResult(await experienceDeparturesApi.list({ id }));
                    }
                }
                return;
            }
            setEditing(undefined);
            onDone?.(response.data);
            setResult(await experienceDeparturesApi.list({ id }));
        } finally {
            setBusy(false);
        }
    }

    function save(values: DepartureValues) {
        if (editing === 'new') {
            void mutate(() => experienceDeparturesApi.create({ id, body: values }));
            return;
        }
        if (!editing) return;
        const body = departurePatch({ before: editing, after: values });
        if (Object.keys(body).length === 0) {
            setEditing(undefined);
            return;
        }
        void mutate(() => experienceDeparturesApi.patch({ id, departureId: editing.id, body }));
    }

    async function cancel(item: OwnerDepartureRow) {
        if (item.confirmed > 0 || item.pending > 0) {
            const confirmed = await askConfirm({
                title: t('listing.departures.cancel'),
                description: t('listing.departures.confirmCancel', undefined, {
                    confirmed: item.confirmed,
                    pending: item.pending
                }),
                confirmLabel: t('listing.departures.cancel'),
                cancelLabel: t('common.cancel')
            });
            if (!confirmed) return;
        }
        await mutate(() =>
            experienceDeparturesApi.patch({
                id,
                departureId: item.id,
                body: { status: 'CANCELLED' }
            })
        );
    }

    async function remove(item: OwnerDepartureRow) {
        const confirmed = await askConfirm({
            title: t('listing.departures.delete'),
            description: t('listing.departures.confirmDelete', undefined, {
                date: formatDepartureDateTime({ startsAt: item.startsAt, locale })
            }),
            confirmLabel: t('listing.departures.delete'),
            cancelLabel: t('common.cancel')
        });
        if (!confirmed) return;
        await mutate(() => experienceDeparturesApi.remove({ id, departureId: item.id }));
    }

    function repeat(item: OwnerDepartureRow, until: string) {
        void mutate(
            () => experienceDeparturesApi.repeat({ id, departureId: item.id, until }),
            ({ created, skippedByLimit, skippedDuplicate }) =>
                setNotice(
                    [
                        tPlural('listing.departures.repeat.created', created),
                        skippedByLimit > 0
                            ? tPlural('listing.departures.repeat.skippedByLimit', skippedByLimit)
                            : null,
                        skippedDuplicate > 0
                            ? tPlural(
                                  'listing.departures.repeat.skippedDuplicate',
                                  skippedDuplicate
                              )
                            : null
                    ]
                        .filter(Boolean)
                        .join(' ')
                )
        );
    }

    const row = editing === 'new' ? null : (editing ?? null);
    return (
        <EditorSection
            locale={locale}
            title={title}
            helpId={sectionHelpId({ vertical: 'experience', slug: 'salidas' })}
        >
            <p>
                <a href={guidesHref}>{t('listing.departures.guide.manage')}</a>
            </p>
            {!result && <p role="status">{t('listing.departures.loading')}</p>}
            {result && !result.ok && (
                <p role="alert">{translateApiError({ error: result.error, locale })}</p>
            )}
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {limitDetails ? (
                <LimitAddonOfferAlert
                    locale={locale}
                    vertical="experience"
                    tone="danger"
                    details={limitDetails}
                />
            ) : null}
            {data && !data.enabled && (
                <LockedState
                    locale={locale}
                    reason={{
                        kind: 'plan',
                        feature: title,
                        description: t('listing.departures.locked'),
                        plans,
                        plansHref: buildUrl({ locale, path: 'planes/experiencias/precios' })
                    }}
                />
            )}
            {data?.enabled && (
                <div className={styles.toolbar}>
                    <p
                        className={styles.quota}
                        aria-live="polite"
                    >
                        {data.limit === null
                            ? tPlural('listing.departures.unlimited', data.count, {
                                  count: data.count
                              })
                            : t('listing.departures.count', undefined, {
                                  count: data.count,
                                  limit: data.limit
                              })}
                    </p>
                    {atLimit && !limitDetails ? (
                        <LimitAddonOfferAlert
                            locale={locale}
                            vertical="experience"
                            details={{
                                limitKey: 'max_experience_departures',
                                currentCount: data.count,
                                maxAllowed: data.limit
                            }}
                        />
                    ) : null}
                    <Button
                        disabled={busy || (data.limit !== null && data.count >= data.limit)}
                        onClick={() => setEditing('new')}
                    >
                        {t('listing.departures.add')}
                    </Button>
                </div>
            )}
            {editing && (
                <DepartureForm
                    key={editing === 'new' ? 'new' : editing.id}
                    locale={locale}
                    departure={row}
                    started={
                        row !== null &&
                        hasDepartureStarted({ startsAt: row.startsAt, now: Date.now() })
                    }
                    guides={guides}
                    guidesHref={guidesHref}
                    busy={busy}
                    onSubmit={save}
                    onClose={() => setEditing(undefined)}
                />
            )}
            {data?.enabled && data.items.length === 0 && <p>{t('listing.departures.empty')}</p>}
            {data && data.items.length > 0 && (
                <ul className={`${styles.stack} ${styles.ownerList}`}>
                    {data.items.map((item) => (
                        <DepartureRow
                            key={item.id}
                            locale={locale}
                            departure={item}
                            guideName={
                                guides.find((guide) => guide.id === item.guideId)?.name ?? null
                            }
                            enabled={data.enabled}
                            busy={busy}
                            reservationsHref={reservationsHref}
                            onEdit={() => setEditing(item)}
                            onCancel={() => void cancel(item)}
                            onDelete={() => void remove(item)}
                            onRepeat={(until) => repeat(item, until)}
                        />
                    ))}
                </ul>
            )}
            {confirmDialog}
        </EditorSection>
    );
}
