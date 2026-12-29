import { type FormEvent, useEffect, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { LockedState } from '@/components/account/ui/LockedState';
import { Section } from '@/components/account/ui/Section';
import { Select } from '@/components/account/ui/Select';
import { Textarea } from '@/components/account/ui/Textarea';
import { TextInput } from '@/components/account/ui/TextInput';
import { useConfirm } from '@/components/account/ui/use-confirm';
import { LimitAddonOfferAlert } from '@/components/billing/LimitAddonOfferAlert.client';
import { DEPARTURE_TIME_ZONE, experienceDeparturesApi } from '@/lib/api/experience-departures';
import type { ApiResult } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './ExperienceDepartures.module.css';

type Collection = Extract<
    Awaited<ReturnType<typeof experienceDeparturesApi.list>>,
    { ok: true }
>['data'];
type Departure = Collection['items'][number];
type DepartureBody = Parameters<typeof experienceDeparturesApi.create>[0]['body'];
const states = { SCHEDULED: 'scheduled', FULL: 'full', CANCELLED: 'cancelled' } as const;

/** Owner editor for individually scheduled, informational departures. */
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
    const [editing, setEditing] = useState<Departure | 'new'>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [limitDetails, setLimitDetails] = useState<unknown>(null);
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    useEffect(() => {
        let active = true;
        async function load() {
            const response = await experienceDeparturesApi.list({ id });
            if (active) setResult(response);
        }
        void load();
        return () => {
            active = false;
        };
    }, [id]);
    const data = result?.ok ? result.data : undefined;
    const atLimit = data?.enabled === true && data.limit !== null && data.count >= data.limit;
    const title = t('listing.departures.title');
    const formatter = new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: DEPARTURE_TIME_ZONE
    });

    async function mutate(action: () => Promise<ApiResult<unknown>>) {
        setBusy(true);
        setError('');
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
                    setError(translateApiError({ error: response.error, locale }));
                }
                return;
            }
            setEditing(undefined);
            setResult(await experienceDeparturesApi.list({ id }));
        } finally {
            setBusy(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const capacity = form.get('capacity');
        const status = form.get('status');
        if (status !== 'SCHEDULED' && status !== 'FULL' && status !== 'CANCELLED') return;
        const body: DepartureBody = {
            // Phase 1 listings are in Argentina; keep browser/local machine timezone out of the input.
            startsAt: new Date(`${form.get('startsAt')}:00-03:00`).toISOString(),
            capacity: capacity ? Number(capacity) : null,
            status,
            notes: String(form.get('notes') ?? '').trim() || null
        };
        if (editing === 'new') void mutate(() => experienceDeparturesApi.create({ id, body }));
        else if (editing)
            void mutate(() => experienceDeparturesApi.patch({ id, departureId: editing.id, body }));
    }

    const row = editing === 'new' ? undefined : editing;
    const localStart = row
        ? new Date(Date.parse(row.startsAt) - 3 * 60 * 60 * 1000).toISOString().slice(0, 16)
        : '';
    return (
        <Section
            title={title}
            helpId={sectionHelpId({ vertical: 'experience', slug: 'salidas' })}
        >
            {!result && <p role="status">{t('listing.departures.loading')}</p>}
            {result && !result.ok && (
                <p role="alert">{translateApiError({ error: result.error, locale })}</p>
            )}
            {error && <p role="alert">{error}</p>}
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
                <form
                    key={editing === 'new' ? 'new' : editing.id}
                    className={styles.form}
                    onSubmit={submit}
                >
                    <div className={styles.fieldPair}>
                        <Field
                            locale={locale}
                            idParts={{ prefix: 'departure', name: 'startsAt' }}
                            label={t('listing.departures.dateTime')}
                            required
                        >
                            <TextInput
                                name="startsAt"
                                type="datetime-local"
                                defaultValue={localStart}
                            />
                        </Field>
                        <Field
                            locale={locale}
                            idParts={{ prefix: 'departure', name: 'capacity' }}
                            label={t('listing.departures.capacity')}
                        >
                            <TextInput
                                name="capacity"
                                type="number"
                                min={1}
                                max={2147483647}
                                defaultValue={row?.capacity ?? ''}
                            />
                        </Field>
                    </div>
                    <Field
                        locale={locale}
                        idParts={{ prefix: 'departure', name: 'status' }}
                        label={t('listing.departures.status')}
                    >
                        <Select
                            name="status"
                            defaultValue={row?.status ?? 'SCHEDULED'}
                        >
                            <option value="SCHEDULED">{t('listing.departures.scheduled')}</option>
                            <option value="FULL">{t('listing.departures.full')}</option>
                            <option value="CANCELLED">{t('listing.departures.cancelled')}</option>
                        </Select>
                    </Field>
                    <Field
                        locale={locale}
                        idParts={{ prefix: 'departure', name: 'notes' }}
                        label={t('listing.departures.notes')}
                    >
                        <Textarea
                            name="notes"
                            rows={3}
                            limit={300}
                            locale={locale}
                            defaultValue={row?.notes ?? ''}
                        />
                    </Field>
                    <div className={styles.actions}>
                        <Button
                            type="submit"
                            disabled={busy}
                        >
                            {t('listing.departures.save')}
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setEditing(undefined)}
                        >
                            {t('listing.departures.close')}
                        </Button>
                    </div>
                </form>
            )}
            {data?.enabled && data.items.length === 0 && <p>{t('listing.departures.empty')}</p>}
            {data && data.items.length > 0 && (
                <ul className={styles.stack}>
                    {data.items.map((item) => {
                        // A departure that already happened can no longer be cancelled.
                        const isDone =
                            item.status !== 'CANCELLED' && Date.parse(item.startsAt) <= Date.now();
                        return (
                            <li
                                key={item.id}
                                className={styles.row}
                            >
                                <time dateTime={item.startsAt}>
                                    {formatter.format(new Date(item.startsAt))}
                                </time>
                                <span>
                                    {t(
                                        `listing.departures.${isDone ? 'done' : states[item.status]}`
                                    )}
                                </span>
                                {data.enabled && (
                                    <Button
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() => setEditing(item)}
                                    >
                                        {t('listing.departures.edit')}
                                    </Button>
                                )}
                                {item.status !== 'CANCELLED' && !isDone && (
                                    <Button
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() =>
                                            void mutate(() =>
                                                experienceDeparturesApi.patch({
                                                    id,
                                                    departureId: item.id,
                                                    body: { status: 'CANCELLED' }
                                                })
                                            )
                                        }
                                    >
                                        {t('listing.departures.cancel')}
                                    </Button>
                                )}
                                <Button
                                    variant="danger-ghost"
                                    disabled={busy}
                                    onClick={async () => {
                                        if (
                                            await askConfirm({
                                                title: t('listing.departures.delete'),
                                                description: t('listing.departures.confirmDelete'),
                                                confirmLabel: t('listing.departures.delete'),
                                                cancelLabel: t('common.cancel')
                                            })
                                        ) {
                                            await mutate(() =>
                                                experienceDeparturesApi.remove({
                                                    id,
                                                    departureId: item.id
                                                })
                                            );
                                        }
                                    }}
                                >
                                    {t('listing.departures.delete')}
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            )}
            {confirmDialog}
        </Section>
    );
}
