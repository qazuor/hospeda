import type {
    AggregationStrategy,
    CatalogKeyDefinition,
    CountingWindow,
    EnforcementStrategy,
    KeyClass,
    KeyScope
} from './key-attributes.js';

/** Compact declaration of one entitlement key: `[key, scope, aggregation, enforcement, class]`. */
export type KeyRow = readonly [
    key: string,
    scope: KeyScope,
    aggregation: AggregationStrategy,
    enforcement: EnforcementStrategy,
    keyClass: KeyClass
];

/**
 * Compact declaration of one limit key:
 * `[key, scope, aggregation, enforcement, class, countingWindow]` (HOS-2783).
 *
 * The counting window is a MANDATORY sixth element, so a new limit key cannot
 * inherit a window nobody thought about: a five-element row fails to typecheck.
 */
export type LimitKeyRow = readonly [
    key: string,
    scope: KeyScope,
    aggregation: AggregationStrategy,
    enforcement: EnforcementStrategy,
    keyClass: KeyClass,
    countingWindow: CountingWindow
];

/**
 * Expands compact entitlement rows into full {@link CatalogKeyDefinition}s.
 *
 * @param input - Expansion input.
 * @param input.rows - The compact entitlement rows.
 * @returns One frozen definition per row, in the same order, with `countingWindow: null`.
 */
export function toEntitlementDefinitions({
    rows
}: {
    readonly rows: readonly KeyRow[];
}): readonly CatalogKeyDefinition[] {
    return rows.map(([key, scope, aggregationStrategy, enforcementStrategy, keyClass]) =>
        Object.freeze({
            key,
            kind: 'entitlement' as const,
            scope,
            aggregationStrategy,
            enforcementStrategy,
            keyClass,
            countingWindow: null
        })
    );
}

/**
 * Expands compact limit rows into full {@link CatalogKeyDefinition}s.
 *
 * @param input - Expansion input.
 * @param input.rows - The compact limit rows, each declaring its counting window.
 * @returns One frozen definition per row, in the same order.
 */
export function toLimitDefinitions({
    rows
}: {
    readonly rows: readonly LimitKeyRow[];
}): readonly CatalogKeyDefinition[] {
    return rows.map(
        ([key, scope, aggregationStrategy, enforcementStrategy, keyClass, countingWindow]) =>
            Object.freeze({
                key,
                kind: 'limit' as const,
                scope,
                aggregationStrategy,
                enforcementStrategy,
                keyClass,
                countingWindow
            })
    );
}
