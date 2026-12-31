import { ACCOMMODATION_FAMILIES_FLAG_KEY } from './feature-flag.schema.js';

/**
 * How a flag decides who gets it.
 *
 * - `global`: one answer for everybody. The per-user and per-role overrides
 *   stored on its row are ignored, so the API, the web and the admin panel
 *   always agree.
 * - `audience`: the per-user and per-role overrides apply.
 */
export type FeatureFlagScope = 'global' | 'audience';

/** What the code declares about a flag it reads. */
export interface FeatureFlagDefinition {
    /** Value used when the database has no row for the flag, or cannot be read. */
    readonly defaultValue: boolean;
    readonly scope: FeatureFlagScope;
    /** Shown to the operator in the panel, so it is written in Spanish. */
    readonly description: string;
}

/**
 * Every feature flag the code reads. A key missing here still works when it has
 * a row, evaluated as `audience`; without a row it is off.
 */
export const FEATURE_FLAG_REGISTRY = {
    'feedback-widget': {
        defaultValue: true,
        scope: 'global',
        description: 'Formulario para reportar un problema, en la web, el panel y la API'
    },
    [ACCOMMODATION_FAMILIES_FLAG_KEY]: {
        defaultValue: false,
        scope: 'audience',
        description:
            'Crear complejos y hoteles, y convertir alojamientos en ellos. Apagarlo no afecta a los que ya existen'
    }
} as const satisfies Readonly<Record<string, FeatureFlagDefinition>>;

/** Key of a flag declared in {@link FEATURE_FLAG_REGISTRY}. */
export type KnownFeatureFlagKey = keyof typeof FEATURE_FLAG_REGISTRY;

/**
 * Reads the declaration of a flag.
 *
 * @param input.key - The flag key.
 * @returns The declaration, or `undefined` when the code does not declare the key.
 */
export function getFeatureFlagDefinition(input: {
    readonly key: string;
}): FeatureFlagDefinition | undefined {
    // `hasOwn`, not a plain lookup: `constructor` is a valid flag key.
    return Object.hasOwn(FEATURE_FLAG_REGISTRY, input.key)
        ? FEATURE_FLAG_REGISTRY[input.key as KnownFeatureFlagKey]
        : undefined;
}
