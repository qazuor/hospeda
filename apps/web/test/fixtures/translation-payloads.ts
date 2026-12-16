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

/** Accommodation with Spanish prose only (legacy columns, empty i18n writes). */
export const ACCOMMODATION_UNTRANSLATED = {
    slug: 'cabana-sin-traducir',
    name: 'Cabaña del Bosque',
    summary: 'Cabaña entre eucaliptos.',
    description: 'Dos dormitorios, parrilla y pileta.',
    nameI18n: { es: 'Cabaña del Bosque', en: '', pt: '' },
    summaryI18n: { es: 'Cabaña entre eucaliptos.', en: '', pt: '' },
    descriptionI18n: { es: 'Dos dormitorios, parrilla y pileta.', en: null, pt: null }
} as const;

/**
 * Accommodation whose name, summary and description are translated but whose
 * rich description (what the page renders INSTEAD of the description) is
 * Spanish only. The public list and detail share the projector, so both carry
 * the field.
 */
export const ACCOMMODATION_RICH_ES_ONLY = {
    ...ACCOMMODATION_TRANSLATED,
    slug: 'cabana-rica-en-espanol',
    richDescription: '**Bienvenidos** a la cabaña.',
    richDescriptionI18n: { es: '**Bienvenidos** a la cabaña.', en: '', pt: '' }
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

/** Destination with an en summary but no en description, and nothing in pt. */
export const DESTINATION_HALF = {
    ...DESTINATION_UNTRANSLATED,
    slug: 'gualeguaychu',
    name: 'Gualeguaychú',
    nameI18n: { es: 'Gualeguaychú', en: null, pt: null },
    summaryI18n: {
        es: 'La capital del carnaval.',
        en: 'The carnival capital.',
        pt: null
    },
    descriptionI18n: { es: 'Corsódromo, playas y termas.', en: '', pt: null }
} as const;

/**
 * Fully translated destination with no accommodation, attraction or event: a
 * thin destination. The sitemap leaves it out and its page is `noindex`, so its
 * head must not announce hreflang variants either.
 */
export const DESTINATION_THIN = {
    ...DESTINATION_TRANSLATED,
    slug: 'pueblo-vacio',
    accommodationsCount: 0,
    eventsCount: 0,
    attractions: []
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

/** Event fully translated (name, summary, description). */
export const EVENT_TRANSLATED = {
    ...EVENT_HALF,
    slug: 'fiesta-traducida',
    descriptionI18n: {
        es: 'Tres días de música y gastronomía frente al río.',
        en: 'Three days of music and food by the river.',
        pt: 'Três dias de música e gastronomia à beira do rio.'
    }
} as const;

/** Venue fully translated, entry note included. */
export const VENUE_TRANSLATED = {
    slug: 'bar-del-puerto',
    name: 'Bar del Puerto',
    summary: 'Tragos frente al puerto.',
    description: 'Barra larga, música en vivo los viernes.',
    nameI18n: { es: 'Bar del Puerto', en: 'Harbour Bar', pt: 'Bar do Porto' },
    summaryI18n: {
        es: 'Tragos frente al puerto.',
        en: 'Drinks by the harbour.',
        pt: 'Drinques em frente ao porto.'
    },
    descriptionI18n: {
        es: 'Barra larga, música en vivo los viernes.',
        en: 'Long bar, live music on Fridays.',
        pt: 'Balcão comprido, música ao vivo às sextas.'
    },
    entryKind: 'paid',
    entryNoteI18n: {
        es: 'Consumición mínima después de la 1.',
        en: 'Minimum spend after 1 a.m.',
        pt: 'Consumação mínima depois da 1h.'
    }
} as const;

/**
 * Venue whose name, summary and description are translated but whose entry
 * note (rendered by `VenueNightInfo`) is Spanish only: the review finding of
 * HOS-3081 round 1. Not translated in en/pt.
 */
export const VENUE_ENTRY_NOTE_ES_ONLY = {
    ...VENUE_TRANSLATED,
    slug: 'boliche-nota-en-espanol',
    entryNoteI18n: { es: 'Consumición mínima después de la 1.', en: '', pt: null }
} as const;

/**
 * Experience fully translated. Its public schema carries NO
 * `richDescriptionI18n` (only the Spanish `richDescription`), so a translated
 * experience is one without a rich description.
 */
export const EXPERIENCE_TRANSLATED = {
    slug: 'kayak-al-atardecer',
    name: 'Kayak al atardecer',
    summary: 'Remada guiada por el río.',
    description: 'Dos horas de remada con guía.',
    nameI18n: { es: 'Kayak al atardecer', en: 'Sunset kayak', pt: 'Caiaque ao pôr do sol' },
    summaryI18n: {
        es: 'Remada guiada por el río.',
        en: 'Guided paddle on the river.',
        pt: 'Remada guiada pelo rio.'
    },
    descriptionI18n: {
        es: 'Dos horas de remada con guía.',
        en: 'Two hours of guided paddling.',
        pt: 'Duas horas de remada com guia.'
    }
} as const;

/**
 * Experience with a rich description: the page renders it INSTEAD of the
 * translated description, and it only exists in Spanish (the public schema has
 * no `richDescriptionI18n`). Untranslated in en and pt.
 */
export const EXPERIENCE_RICH_ES_ONLY = {
    ...EXPERIENCE_TRANSLATED,
    slug: 'kayak-con-texto-rico',
    richDescription: '**Incluye** chaleco.'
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
