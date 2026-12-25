/**
 * @file PublicStatsDashboard.client.tsx
 * @description Island of the public stats page `/{lang}/estadisticas/` (HOS-3217).
 *
 * Reads `GET /api/v1/public/stats-snapshot?range=` from the browser only
 * (`credentials: 'omit'`: the page is session-blind and the answer is public).
 * The vertical filter is local state over the scopes the one response already
 * carries, so changing it makes no request. Range and vertical live in the URL
 * (`?rango=`, `?vertical=`) via `history.replaceState` so a view can be shared.
 *
 * "Descargar PDF" is `window.print()` over print CSS that lays out every scope
 * (not only the selected one) with the data cut-off, the range and the
 * generation date. Hydrate with `client:load` (caller's responsibility).
 */

import {
    DEFAULT_PUBLIC_STATS_RANGE,
    PUBLIC_STATS_RANGES,
    PUBLIC_STATS_SCOPES,
    type PublicStatsPublicResponse,
    PublicStatsPublicResponseSchema,
    type PublicStatsRange,
    type PublicStatsScope
} from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import styles from './PublicStatsDashboard.module.css';
import { formatStatDate, resolveTrackingModeNote, type StatsLocale } from './public-stats-format';
import { type PublicStatsCopy, StatsScopeView } from './StatsScopeView';

/** Props of {@link PublicStatsDashboard}. */
export interface PublicStatsDashboardProps {
    readonly locale: StatsLocale;
    readonly copy: PublicStatsCopy;
    /** API origin (no trailing slash). */
    readonly apiUrl: string;
    /** `wa.me` link of the call to action, with the message already attached. */
    readonly whatsappUrl: string;
    /**
     * Holds the public snapshot request (HOS-3217 F2). The access gate sets it
     * while it decides whether a personal link replaces this view, so a visitor
     * with a link never triggers the public read first.
     */
    readonly paused?: boolean;
}

type LoadState =
    | { readonly status: 'loading' }
    | { readonly status: 'error' }
    | { readonly status: 'ready'; readonly view: PublicStatsPublicResponse };

const isRange = (value: string | null): value is PublicStatsRange =>
    PUBLIC_STATS_RANGES.includes(value as PublicStatsRange);
const isScope = (value: string | null): value is PublicStatsScope =>
    PUBLIC_STATS_SCOPES.includes(value as PublicStatsScope);

const fill = (template: unknown, values: Readonly<Record<string, string>>): string =>
    Object.entries(values).reduce(
        (text, [key, value]) => text.replace(`{{${key}}}`, value),
        String(template)
    );

/**
 * The public stats page body: filters, cards, notes, call to action and the
 * print layout.
 */
export function PublicStatsDashboard({
    locale,
    copy,
    apiUrl,
    whatsappUrl,
    paused = false
}: PublicStatsDashboardProps) {
    const [range, setRange] = useState<PublicStatsRange>(DEFAULT_PUBLIC_STATS_RANGE);
    const [scope, setScope] = useState<PublicStatsScope>('all');
    const [state, setState] = useState<LoadState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);

    // Read the shared view once after hydration (not in the initializer, so the
    // server render and the first client render match).
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const urlRange = params.get('rango');
        const urlScope = params.get('vertical');
        if (isRange(urlRange)) setRange(urlRange);
        if (isScope(urlScope)) setScope(urlScope);
    }, []);

    // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is the retry trigger, not a value the effect reads.
    useEffect(() => {
        if (paused) return;
        const controller = new AbortController();
        setState({ status: 'loading' });
        (async () => {
            try {
                const response = await fetch(
                    `${apiUrl}/api/v1/public/stats-snapshot?range=${encodeURIComponent(range)}`,
                    { credentials: 'omit', signal: controller.signal }
                );
                if (!response.ok) throw new Error(String(response.status));
                const body = (await response.json()) as { data?: unknown };
                const parsed = PublicStatsPublicResponseSchema.safeParse(body.data);
                if (!parsed.success) throw new Error('shape');
                setState({ status: 'ready', view: parsed.data });
            } catch {
                if (!controller.signal.aborted) setState({ status: 'error' });
            }
        })();
        return () => controller.abort();
    }, [apiUrl, range, attempt, paused]);

    const update = useCallback((nextRange: PublicStatsRange, nextScope: PublicStatsScope) => {
        const params = new URLSearchParams(window.location.search);
        params.set('rango', nextRange);
        params.set('vertical', nextScope);
        window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
    }, []);

    const view = state.status === 'ready' ? state.view : null;
    const hasSnapshot = view !== null && view.snapshotDate !== null;
    const window_ = view?.range;
    const note = window_
        ? resolveTrackingModeNote({
              history: view?.trackingModeHistory,
              from: window_.from,
              to: window_.to
          })
        : null;

    const printHeader = hasSnapshot && window_ && view?.snapshotDate && (
        <p
            className={styles.meta}
            data-testid="stats-meta"
        >
            <span>
                {fill(copy.cutoff, { date: formatStatDate({ date: view.snapshotDate, locale }) })}
            </span>
            <span>
                {fill(copy.period, {
                    from: formatStatDate({ date: window_.from, locale }),
                    to: formatStatDate({ date: window_.to, locale })
                })}
            </span>
            {view.generatedAt && (
                <span>
                    {fill(copy.generated, {
                        date: formatStatDate({ date: view.generatedAt.slice(0, 10), locale })
                    })}
                </span>
            )}
        </p>
    );

    return (
        <div className={styles.root}>
            <fieldset
                className={styles.filters}
                aria-label={String(copy.filtersLabel)}
            >
                <label className={styles.field}>
                    {String(copy.rangeLabel)}
                    <select
                        className={styles.select}
                        value={range}
                        data-testid="stats-range"
                        onChange={(event) => {
                            const next = event.target.value as PublicStatsRange;
                            setRange(next);
                            update(next, scope);
                        }}
                    >
                        {PUBLIC_STATS_RANGES.map((key) => (
                            <option
                                key={key}
                                value={key}
                            >
                                {copy.ranges[key]}
                            </option>
                        ))}
                    </select>
                </label>
                <label className={styles.field}>
                    {String(copy.verticalLabel)}
                    <select
                        className={styles.select}
                        value={scope}
                        data-testid="stats-vertical"
                        onChange={(event) => {
                            const next = event.target.value as PublicStatsScope;
                            setScope(next);
                            update(range, next);
                        }}
                    >
                        {PUBLIC_STATS_SCOPES.map((key) => (
                            <option
                                key={key}
                                value={key}
                            >
                                {copy.verticals[key]}
                            </option>
                        ))}
                    </select>
                </label>
            </fieldset>
            {copy.rangeNotes?.[range] !== undefined && (
                <p
                    className={styles.help}
                    data-testid="stats-range-note"
                >
                    {copy.rangeNotes[range]}
                </p>
            )}

            {state.status === 'loading' && (
                <p
                    className={styles.state}
                    role="status"
                >
                    {String(copy.loading)}
                </p>
            )}
            {state.status === 'error' && (
                <div
                    className={styles.state}
                    role="alert"
                >
                    <p>{String(copy.error)}</p>
                    <button
                        type="button"
                        className={styles.button}
                        onClick={() => setAttempt((n) => n + 1)}
                    >
                        {String(copy.retry)}
                    </button>
                </div>
            )}
            {view && !hasSnapshot && (
                <p
                    className={styles.state}
                    data-testid="stats-empty"
                >
                    {String(copy.empty)}
                </p>
            )}

            {view && hasSnapshot && (
                <>
                    {printHeader}
                    {note && (
                        <p
                            className={styles.notice}
                            data-testid="stats-tracking-note"
                        >
                            {note.since
                                ? fill(
                                      note.mode === 'all' ? copy.trackingAll : copy.trackingConsent,
                                      { date: formatStatDate({ date: note.since, locale }) }
                                  )
                                : null}{' '}
                            {note.changedInPeriod && note.since
                                ? fill(copy.trackingSince, {
                                      date: formatStatDate({ date: note.since, locale })
                                  })
                                : null}
                        </p>
                    )}
                    <div
                        className={styles.screenOnly}
                        data-testid="stats-screen"
                    >
                        <StatsScopeView
                            scope={view.scopes[scope]}
                            vertical={scope}
                            copy={copy}
                            locale={locale}
                            note={note}
                            emptyText={String(copy.emptyScope)}
                        />
                    </div>
                    <div
                        className={styles.printOnly}
                        data-testid="stats-print"
                    >
                        {PUBLIC_STATS_SCOPES.filter((key) => view.scopes[key] !== undefined).map(
                            (key) => (
                                <section
                                    key={key}
                                    className={styles.printScope}
                                >
                                    <h2 className={styles.printScopeTitle}>
                                        {copy.verticals[key]}
                                    </h2>
                                    <StatsScopeView
                                        scope={view.scopes[key]}
                                        vertical={key}
                                        copy={copy}
                                        locale={locale}
                                        note={note}
                                        emptyText={String(copy.emptyScope)}
                                    />
                                </section>
                            )
                        )}
                    </div>
                    <div className={styles.actions}>
                        <a
                            className={`${styles.button} ${styles.buttonPrimary}`}
                            href={whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-testid="stats-cta"
                        >
                            {String(copy.cta)}
                        </a>
                        <button
                            type="button"
                            className={styles.button}
                            data-testid="stats-print-button"
                            onClick={() => window.print()}
                        >
                            {String(copy.print)}
                        </button>
                    </div>
                </>
            )}
        </div>
    );
}
