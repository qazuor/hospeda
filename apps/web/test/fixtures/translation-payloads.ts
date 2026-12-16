/**
 * @file translation-payloads.ts
 * @description Public API payloads in the three translation states HOS-3081
 * distinguishes, per entity type: fully translated, half translated and not
 * translated at all.
 *
 * Shapes follow the public schemas (`AccommodationPublicSchema`,
 * `DestinationPublicSchema`, `EventPublicSchema`, `PostPublicSchema`): the
 * legacy Spanish plain columns plus the SPEC-212 `*I18n` objects. The
 * untranslated variants reproduce what production serves for the ~113 URLs
 * measured in HOS-3075: `en`/`pt` empty strings (the AI job's empty write) or
 * `null` (`PartialI18nTextSchema` imports), never a missing `es`.
 */

/** Accommodation translated into en and pt (8 of 9 in production). */
export const ACCOMMODATION_TRANSLATED = {
    slug: 'cabana-del-rio',
    name: 'Cabaña del Río',
    summary: 'Cabaña frente al río Uruguay.',
    description: 'Una cabaña amplia con vista al río y muelle propio.',
    nameI18n: { es: 'Cabaña del Río', en: 'River Cabin', pt: 'Cabana do Rio' },
    summaryI18n: {
        es: 'Cabaña frente al río Uruguay.',
        en: 'Cabin facing the Uruguay river.',
        pt: 'Cabana de frente para o rio Uruguai.'
    },
    descriptionI18n: {
        es: 'Una cabaña amplia con vista al río y muelle propio.',
        en: 'A roomy cabin with a river view and its own pier.',
        pt: 'Uma cabana ampla com vista para o rio e píer próprio.'
    }
} as const;

/** Accommodation translated into en only: the description lacks pt. */
export const ACCOMMODATION_HALF = {
    ...ACCOMMODATION_TRANSLATED,
    slug: 'cabana-a-medias',
    descriptionI18n: {
        es: 'Una cabaña amplia con vista al río y muelle propio.',
        en: 'A roomy cabin with a river view and its own pier.',
        pt: ''
    }
} as const;

/** Destination with Spanish prose only (0% translated in production). */
export const DESTINATION_UNTRANSLATED = {
    slug: 'concepcion-del-uruguay',
    name: 'Concepción del Uruguay',
    summary: 'Ciudad histórica a orillas del río Uruguay.',
    description: 'Cuna del primer colegio laico del país y de playas de río.',
    nameI18n: { es: 'Concepción del Uruguay', en: null, pt: null },
    summaryI18n: { es: 'Ciudad histórica a orillas del río Uruguay.', en: null, pt: null },
    descriptionI18n: {
        es: 'Cuna del primer colegio laico del país y de playas de río.',
        en: null,
        pt: null
    },
    accommodationsCount: 12
} as const;

/**
 * Destination whose prose is translated but whose name is not: the name is a
 * proper noun the page renders untranslated by design, so it is translated.
 */
export const DESTINATION_TRANSLATED = {
    ...DESTINATION_UNTRANSLATED,
    slug: 'colon',
    name: 'Colón',
    nameI18n: { es: 'Colón', en: '', pt: '' },
    summaryI18n: {
        es: 'Termas y playas sobre el río Uruguay.',
        en: 'Hot springs and beaches on the Uruguay river.',
        pt: 'Termas e praias no rio Uruguai.'
    },
    descriptionI18n: {
        es: 'Destino termal con el Parque Nacional El Palmar cerca.',
        en: 'A hot-spring town near El Palmar National Park.',
        pt: 'Cidade termal perto do Parque Nacional El Palmar.'
    }
} as const;

/** Event with only the legacy Spanish columns and empty i18n objects. */
export const EVENT_UNTRANSLATED = {
    slug: 'carnaval-del-pais',
    name: 'Carnaval de Concepción del Uruguay',
    summary: 'Comparsas y corsos en el corsódromo.',
    description: 'Noches de carnaval con las comparsas de la ciudad.',
    nameI18n: { es: '', en: '', pt: '' },
    summaryI18n: { es: '', en: '', pt: '' },
    descriptionI18n: { es: '', en: '', pt: '' }
} as const;

/** Event translated into en, with pt name and summary but no pt description. */
export const EVENT_HALF = {
    slug: 'fiesta-de-la-playa',
    name: 'Fiesta de la Playa',
    summary: 'Música en vivo en la playa.',
    description: 'Tres días de música y gastronomía frente al río.',
    nameI18n: { es: 'Fiesta de la Playa', en: 'Beach Festival', pt: 'Festa da Praia' },
    summaryI18n: {
        es: 'Música en vivo en la playa.',
        en: 'Live music on the beach.',
        pt: 'Música ao vivo na praia.'
    },
    descriptionI18n: {
        es: 'Tres días de música y gastronomía frente al río.',
        en: 'Three days of music and food by the river.',
        pt: null
    }
} as const;

/** Post fully translated (title, summary, content). */
export const POST_TRANSLATED = {
    slug: 'guia-el-palmar',
    title: 'Guía de El Palmar',
    summary: 'Todo lo que hay que saber antes de ir.',
    content: '## Cómo llegar\n\nPor la ruta 14.',
    titleI18n: { es: 'Guía de El Palmar', en: 'El Palmar guide', pt: 'Guia de El Palmar' },
    summaryI18n: {
        es: 'Todo lo que hay que saber antes de ir.',
        en: 'Everything to know before you go.',
        pt: 'Tudo o que saber antes de ir.'
    },
    contentI18n: {
        es: '## Cómo llegar\n\nPor la ruta 14.',
        en: '## Getting there\n\nTake route 14.',
        pt: '## Como chegar\n\nPela rodovia 14.'
    }
} as const;

/**
 * Post with a translated title and summary but a Spanish-only body: the El
 * Palmar case measured in production (`/en/` served the Spanish article).
 */
export const POST_HALF = {
    ...POST_TRANSLATED,
    slug: 'el-palmar-a-medias',
    contentI18n: { es: '## Cómo llegar\n\nPor la ruta 14.', en: '', pt: '' }
} as const;

/** Post with no i18n objects at all (legacy row). */
export const POST_UNTRANSLATED = {
    slug: 'post-legacy',
    title: 'Postales del Litoral',
    summary: 'Una recorrida en fotos.',
    content: 'Texto en español.'
} as const;
