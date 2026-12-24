/**
 * Argentine provinces by ISO 3166-2 code (without the `AR-` prefix) with their
 * names in the three site locales. The public stats page resolves Umami `region`
 * values against it (HOS-3217 §6.10). The format Umami stores is verified in the
 * staging smoke; {@link normalizeArgentineProvinceCode} accepts `AR-E`, `E` and
 * lowercase variants so either spelling resolves.
 */
export const ARGENTINE_PROVINCE_NAMES = {
    A: { es: 'Salta', en: 'Salta', pt: 'Salta' },
    B: { es: 'Buenos Aires', en: 'Buenos Aires Province', pt: 'Buenos Aires' },
    C: {
        es: 'Ciudad Autónoma de Buenos Aires',
        en: 'Buenos Aires City',
        pt: 'Cidade Autônoma de Buenos Aires'
    },
    D: { es: 'San Luis', en: 'San Luis', pt: 'San Luis' },
    E: { es: 'Entre Ríos', en: 'Entre Ríos', pt: 'Entre Ríos' },
    F: { es: 'La Rioja', en: 'La Rioja', pt: 'La Rioja' },
    G: { es: 'Santiago del Estero', en: 'Santiago del Estero', pt: 'Santiago del Estero' },
    H: { es: 'Chaco', en: 'Chaco', pt: 'Chaco' },
    J: { es: 'San Juan', en: 'San Juan', pt: 'San Juan' },
    K: { es: 'Catamarca', en: 'Catamarca', pt: 'Catamarca' },
    L: { es: 'La Pampa', en: 'La Pampa', pt: 'La Pampa' },
    M: { es: 'Mendoza', en: 'Mendoza', pt: 'Mendoza' },
    N: { es: 'Misiones', en: 'Misiones', pt: 'Misiones' },
    P: { es: 'Formosa', en: 'Formosa', pt: 'Formosa' },
    Q: { es: 'Neuquén', en: 'Neuquén', pt: 'Neuquén' },
    R: { es: 'Río Negro', en: 'Río Negro', pt: 'Río Negro' },
    S: { es: 'Santa Fe', en: 'Santa Fe', pt: 'Santa Fé' },
    T: { es: 'Tucumán', en: 'Tucumán', pt: 'Tucumã' },
    U: { es: 'Chubut', en: 'Chubut', pt: 'Chubut' },
    V: { es: 'Tierra del Fuego', en: 'Tierra del Fuego', pt: 'Terra do Fogo' },
    W: { es: 'Corrientes', en: 'Corrientes', pt: 'Corrientes' },
    X: { es: 'Córdoba', en: 'Córdoba', pt: 'Córdoba' },
    Y: { es: 'Jujuy', en: 'Jujuy', pt: 'Jujuy' },
    Z: { es: 'Santa Cruz', en: 'Santa Cruz', pt: 'Santa Cruz' }
} as const;

/** ISO 3166-2 code of an Argentine province, without the country prefix. */
export type ArgentineProvinceCode = keyof typeof ARGENTINE_PROVINCE_NAMES;

/** Locales a province name is available in. */
export type ArgentineProvinceLocale = 'es' | 'en' | 'pt';

/**
 * Normalizes a raw Umami region value to a province code, or `null` when it is
 * not an Argentine province.
 *
 * @param input.region - Raw value, such as `AR-E`, `ar-e` or `E`
 */
export function normalizeArgentineProvinceCode({
    region
}: {
    readonly region: string;
}): ArgentineProvinceCode | null {
    const upper = region.trim().toUpperCase();
    const bare = upper.startsWith('AR-') ? upper.slice(3) : upper;
    return Object.hasOwn(ARGENTINE_PROVINCE_NAMES, bare) ? (bare as ArgentineProvinceCode) : null;
}

/**
 * Name of an Argentine province in a locale, or `null` when the region is not one.
 *
 * @param input.region - Raw Umami region value
 * @param input.locale - Site locale
 */
export function getArgentineProvinceName({
    region,
    locale
}: {
    readonly region: string;
    readonly locale: ArgentineProvinceLocale;
}): string | null {
    const code = normalizeArgentineProvinceCode({ region });
    return code === null ? null : ARGENTINE_PROVINCE_NAMES[code][locale];
}
