/**
 * @file ListingComparisonMatrix.client.tsx
 * @description Side-by-side comparison matrix island for venues ("Comer y
 * salir") and experiences (HOS-3128). The twin of {@link ComparisonMatrix}
 * (accommodation): it reads the vertical's own client-only selection
 * ({@link useCompareStore}), hydrates it through that vertical's protected
 * compare endpoint and renders one column per listing and one row per
 * attribute ({@link buildVenueRows} / {@link buildExperienceRows}).
 *
 * The plan gate is the same one accommodation uses: the endpoint re-validates
 * the `can_compare_accommodations` entitlement and the `max_compare_items`
 * limit, so the island handles `ENTITLEMENT_REQUIRED` / `LIMIT_REACHED` /
 * generic failures alongside the empty and loading states.
 *
 * Rendered with `client:only="react"` because it depends entirely on the
 * client-side store (no meaningful SSR output).
 *
 * @module components/shared/compare/ListingComparisonMatrix
 */

import { type CSSProperties, type FC, useEffect, useState } from 'react';
import { useCompareGuard } from '@/hooks/useCompareGuard';
import { protectedExperiencesApi, protectedVenuesApi } from '@/lib/api/endpoints-protected';
import { buildCompareLimitMessage } from '@/lib/billing/compare-limit-message';
import type { CompareUpgrade } from '@/lib/billing/compare-upgrade';
import { resolvePlanGateMessage } from '@/lib/billing/plan-name-list';
import { cn } from '@/lib/cn';
import {
    type ComparedExperience,
    type ComparedListingBase,
    type ComparedVenue,
    toComparedExperience,
    toComparedVenue
} from '@/lib/compare/compared-listing';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { MIN_TO_COMPARE } from '@/store/compare-limits';
import { useCompareStore } from '@/store/compare-store';
import {
    COMPARE_VERTICAL_CONFIG,
    type CompareVertical,
    compareKey
} from '@/store/compare-verticals';
import { ComparisonEmpty, type ComparisonSuggestion } from './ComparisonEmpty';
import styles from './ComparisonMatrix.module.css';
import {
    buildExperienceRows,
    buildVenueRows,
    type ListingMatrixRow
} from './listing-comparison-rows';
import { buildSignInHref } from './sign-in-href';

/** Verticals this matrix renders (accommodation has its own matrix). */
export type ListingMatrixVertical = Exclude<CompareVertical, 'accommodation'>;

/** Why a comparison request failed, mapped to user-facing messaging. */
type CompareErrorReason = 'signin' | 'upsell' | 'limit' | 'generic';

/** A compared listing of either vertical. */
type ComparedListing = ComparedVenue | ComparedExperience;

/** Internal view state of the matrix island. */
type MatrixStatus =
    | { readonly kind: 'empty' }
    | { readonly kind: 'loading' }
    | { readonly kind: 'error'; readonly reason: CompareErrorReason }
    | { readonly kind: 'ready'; readonly items: readonly ComparedListing[] };

/** Props for the venue / experience comparison matrix island. */
export interface ListingComparisonMatrixProps {
    /** Vertical whose selection is compared. */
    readonly vertical: ListingMatrixVertical;
    /** Locale for labels, formatting and links. Defaults to `es`. */
    readonly locale?: SupportedLocale;
    /** Catalog names of the plans that carry comparison (HOS-2554), read server-side. */
    readonly gatePlanNames?: readonly string[];
    readonly planName?: string | null;
    readonly planCapacity?: number;
    /** HOS-2961: catalog plans that compare more than the floor, named in the limit panel. */
    readonly upgrades?: readonly CompareUpgrade[];
    readonly suggestions?: readonly ComparisonSuggestion[];
}

/** Whether a row's values are not all equal across the compared listings. */
function rowValuesDiffer<T extends ComparedListingBase>(
    items: readonly T[],
    getValue: (item: T) => string | number | boolean | null
): boolean {
    const [first, ...rest] = items.map(getValue);
    return rest.some((value) => value !== first);
}

/** Classify a failed compare response into a user-facing reason. */
function classifyError(error: {
    readonly status?: number;
    readonly code?: string;
}): CompareErrorReason {
    if (error.status === 401) return 'signin';
    if (error.status === 403) return error.code === 'LIMIT_REACHED' ? 'limit' : 'upsell';
    return 'generic';
}

/**
 * Hydrate the selected listings of a vertical through its compare endpoint.
 *
 * @returns The compared listings, or the failure reason.
 */
async function fetchCompared({
    vertical,
    ids,
    locale
}: {
    readonly vertical: ListingMatrixVertical;
    readonly ids: readonly string[];
    readonly locale: SupportedLocale;
}): Promise<
    | { readonly ok: true; readonly items: readonly ComparedListing[] }
    | { readonly ok: false; readonly reason: CompareErrorReason }
> {
    const body = { ids: [...ids] };
    const result =
        vertical === 'venue'
            ? await protectedVenuesApi.compare(body)
            : await protectedExperiencesApi.compare(body);
    if (!result.ok) return { ok: false, reason: classifyError(result.error) };
    // TYPE-WORKAROUND: compare-response items are typed by the schema; the
    // transforms take the structurally compatible Record<string, unknown>.
    const raw = result.data.items as unknown as Record<string, unknown>[];
    return {
        ok: true,
        items: raw.map((item) =>
            vertical === 'venue'
                ? toComparedVenue({ item, locale })
                : toComparedExperience({ item, locale })
        )
    };
}

/** The attribute rows of a vertical, typed over the union the island holds. */
function rowsFor({
    vertical,
    items,
    t,
    locale
}: {
    readonly vertical: ListingMatrixVertical;
    readonly items: readonly ComparedListing[];
    readonly t: TranslationFn;
    readonly locale: SupportedLocale;
}): readonly ListingMatrixRow<ComparedListing>[] {
    // TYPE-WORKAROUND: every item of a response belongs to the requested vertical,
    // so the row builders' narrower item types hold; the island keeps one union type.
    return (
        vertical === 'venue'
            ? buildVenueRows({ items: items as readonly ComparedVenue[], t, locale })
            : buildExperienceRows({ items: items as readonly ComparedExperience[], t, locale })
    ) as readonly ListingMatrixRow<ComparedListing>[];
}

/**
 * Side-by-side venue / experience comparison matrix.
 *
 * @param props - {@link ListingComparisonMatrixProps}
 * @returns The matrix, or an empty / loading / error panel.
 */
export const ListingComparisonMatrix: FC<ListingComparisonMatrixProps> = ({
    vertical,
    locale = 'es',
    gatePlanNames = [],
    planName,
    planCapacity,
    upgrades,
    suggestions = []
}) => {
    const k = (key: string): string => compareKey({ vertical, key });
    const { t, tPlural } = createTranslations(locale);
    const { ids } = useCompareStore(vertical);
    const { maxItems, canCompare, isLoading } = useCompareGuard(vertical);
    const section = COMPARE_VERTICAL_CONFIG[vertical].section;

    const [status, setStatus] = useState<MatrixStatus>(
        ids.length >= MIN_TO_COMPARE ? { kind: 'loading' } : { kind: 'empty' }
    );
    const [retry, setRetry] = useState(0);
    const [highlightDiffs, setHighlightDiffs] = useState(true);

    // `retry` is an intentional re-fetch trigger (bumped by the error-state
    // retry button); it is not read inside the effect body.
    // biome-ignore lint/correctness/useExhaustiveDependencies: retry is a deliberate re-run trigger
    useEffect(() => {
        if (ids.length < MIN_TO_COMPARE) {
            setStatus({ kind: 'empty' });
            return;
        }
        let cancelled = false;
        setStatus({ kind: 'loading' });
        void (async () => {
            try {
                const outcome = await fetchCompared({ vertical, ids, locale });
                if (cancelled) return;
                setStatus(
                    outcome.ok
                        ? { kind: 'ready', items: outcome.items }
                        : { kind: 'error', reason: outcome.reason }
                );
            } catch {
                if (!cancelled) setStatus({ kind: 'error', reason: 'generic' });
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [ids, locale, retry, vertical]);

    // Compare is a tourist feature → tourist plans page, not owner plans (BETA-200).
    const pricingHref = `/${locale}/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`;

    if (status.kind === 'empty') {
        return (
            <ComparisonEmpty
                locale={locale}
                vertical={vertical}
                planName={planName}
                planCapacity={planCapacity}
                canCompare={canCompare}
                isLoading={isLoading}
                suggestions={suggestions.filter(({ id }) => !ids.includes(id))}
            />
        );
    }

    if (status.kind === 'loading') {
        return (
            <div
                className={styles.panel}
                aria-busy="true"
            >
                <p className={styles.panelMessage}>{t('common.loading', 'Cargando...')}</p>
            </div>
        );
    }

    if (status.kind === 'error') {
        const isSignIn = status.reason === 'signin';
        const isUpsell = status.reason === 'upsell' || isSignIn;
        const isLimit = status.reason === 'limit';
        const title = isUpsell
            ? t(k('upsell.title'))
            : isLimit
              ? t(k('limit.title'), 'Llegaste al máximo')
              : t(k('loadFailure.title'), 'No pudimos cargar la comparación');
        const limit = isLimit
            ? buildCompareLimitMessage({
                  t,
                  tPlural,
                  // The cap is unknown while entitlements load (0 = unknown).
                  maxItems: isLoading ? 0 : maxItems,
                  upgrades,
                  pricingHref,
                  vertical
              })
            : undefined;
        const message = isUpsell
            ? resolvePlanGateMessage({
                  keyBase: k('upsell.message'),
                  locale,
                  noPlansFallback: 'Comparar no está incluido en tu plan actual.',
                  planNames: gatePlanNames,
                  t
              })
            : isLimit
              ? (limit?.message ?? '')
              : t(
                    k('loadFailure.message'),
                    'Ocurrió un error al cargar la comparación. Intentá de nuevo.'
                );

        return (
            <div
                className={styles.panel}
                role="alert"
            >
                <h2 className={styles.panelTitle}>{title}</h2>
                <p className={styles.panelMessage}>{message}</p>
                {isSignIn ? (
                    <a
                        href={buildSignInHref({ locale })}
                        className={styles.panelCta}
                    >
                        {t('accommodations.comparison.upsell.signInCta')}
                    </a>
                ) : isUpsell || limit?.action ? (
                    <a
                        href={limit?.action?.href ?? pricingHref}
                        className={styles.panelCta}
                    >
                        {limit?.action?.label ?? t(k('upsell.cta'), 'Ver planes')}
                    </a>
                ) : (
                    <button
                        type="button"
                        className={styles.panelCta}
                        onClick={() => setRetry((n) => n + 1)}
                    >
                        {t(k('loadFailure.retry'), 'Reintentar')}
                    </button>
                )}
            </div>
        );
    }

    // status.kind === 'ready'
    const { items } = status;
    const rows = rowsFor({ vertical, items, t, locale });

    return (
        <>
            <div className={styles.toolbar}>
                <button
                    type="button"
                    className={styles.highlightToggle}
                    aria-pressed={highlightDiffs}
                    onClick={() => setHighlightDiffs((prev) => !prev)}
                >
                    <span
                        className={cn(styles.toggleSwitch, highlightDiffs && styles.toggleSwitchOn)}
                        aria-hidden="true"
                    >
                        <span className={styles.toggleThumb} />
                    </span>
                    {t(k('matrix.highlightDifferences'), 'Resaltar diferencias')}
                </button>
            </div>
            <p
                className={styles.scrollHint}
                data-testid="comparison-scroll-hint"
                aria-hidden="true"
            >
                {t(k('matrix.scrollHint'), 'Deslizá para ver más →')}
            </p>
            <div
                className={cn(styles.tableWrap, styles.scrollSnapContainer)}
                data-testid="comparison-scroll-container"
            >
                <table
                    className={styles.table}
                    style={{ '--compare-cols': items.length } as CSSProperties}
                >
                    <thead>
                        <tr>
                            <th
                                scope="col"
                                className={cn(styles.cornerCell, styles.stickyCol)}
                                data-testid="comparison-corner-cell"
                            >
                                {t(k('matrix.attribute'), 'Atributo')}
                            </th>
                            {items.map((item) => (
                                <th
                                    key={item.id}
                                    scope="col"
                                    className={styles.headCell}
                                >
                                    {item.imageUrl ? (
                                        <img
                                            src={item.imageUrl}
                                            alt={item.name}
                                            className={styles.headImg}
                                            loading="lazy"
                                        />
                                    ) : (
                                        <span
                                            className={styles.headImgPlaceholder}
                                            aria-hidden="true"
                                        />
                                    )}
                                    <span className={styles.headName}>{item.name}</span>
                                    <a
                                        href={`/${locale}/${section}/${item.slug}/`}
                                        className={styles.headLink}
                                    >
                                        {t(k('matrix.viewDetails'), 'Ver detalle')}
                                    </a>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => {
                            const differs = highlightDiffs && rowValuesDiffer(items, row.getValue);
                            return (
                                <tr
                                    key={row.key}
                                    className={cn(differs && styles.rowDiffers)}
                                    data-testid={`comparison-row-${row.key}`}
                                >
                                    <th
                                        scope="row"
                                        className={cn(styles.rowLabel, styles.stickyCol)}
                                        data-testid={`comparison-row-label-${row.key}`}
                                    >
                                        {row.label}
                                    </th>
                                    {items.map((item) => {
                                        const isBest = row.bestValueIds?.has(item.id) ?? false;
                                        const bestLabel = t(
                                            k('matrix.bestValueAriaLabel'),
                                            'Mejor valor en {{attribute}}',
                                            { attribute: row.label }
                                        );
                                        return (
                                            <td
                                                key={item.id}
                                                className={styles.dataCell}
                                            >
                                                <span className={styles.cellValue}>
                                                    {row.render(item)}
                                                </span>
                                                {isBest ? (
                                                    <>
                                                        <span
                                                            className={styles.bestValueBadge}
                                                            data-testid={`best-value-${row.key}-${item.id}`}
                                                            role="img"
                                                            aria-label={bestLabel}
                                                        >
                                                            {t(
                                                                k('matrix.bestValue'),
                                                                'Mejor valor'
                                                            )}
                                                        </span>
                                                        {/* Mobile-only: the badge is hidden at narrow widths via CSS and
                                                         * this dot takes its place, never both at once. */}
                                                        <span
                                                            className={styles.bestValueDot}
                                                            data-testid={`best-value-dot-${row.key}-${item.id}`}
                                                            role="img"
                                                            aria-label={bestLabel}
                                                        />
                                                    </>
                                                ) : null}
                                            </td>
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </>
    );
};
