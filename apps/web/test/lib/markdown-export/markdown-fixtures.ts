/**
 * HOS-962 — payload fixtures for the Markdown twin tests: one fully translated
 * (es + en) public payload per entity, each also carrying private fields that
 * must never reach the document.
 */
import type { MarkdownEntityType } from '@/lib/markdown-export/public-fields';

export const ID = '11111111-1111-4111-8111-111111111111';

/** Fields a public payload may carry that must NEVER reach the document. */
export const PRIVATE_LEAKS = {
    id: ID,
    ownerId: '22222222-2222-4222-8222-222222222222',
    owner: { id: 'owner-id', name: 'Dueño Secreto', displayName: 'Dueño Secreto' },
    contactInfo: {
        mobilePhone: '+5493442000000',
        personalEmail: 'dueno@example.com',
        website: 'https://secreto.example.com'
    },
    socialNetworks: { instagram: 'https://instagram.com/secreto' },
    location: {
        street: 'Calle Privada',
        number: '742',
        coordinates: { lat: '-32.1', long: '-58.2' }
    },
    seo: { title: 'SEO OVERRIDE TITLE' }
};
export const LEAK_STRINGS = [
    ID,
    'Dueño Secreto',
    '+5493442000000',
    'dueno@example.com',
    'secreto.example.com',
    'instagram.com/secreto',
    'Calle Privada',
    'SEO OVERRIDE TITLE'
];

export const FAQS = [
    {
        id: 'faq-1',
        question: '¿Aceptan mascotas?',
        answer: 'Sí, con aviso previo.',
        questionI18n: { es: '¿Aceptan mascotas?', en: 'Are pets allowed?' },
        answerI18n: { es: 'Sí, con aviso previo.', en: 'Yes, with notice.' }
    }
];

/** A fully translated payload per entity (es + en), carrying private fields too. */
export const PAYLOADS: Readonly<Record<MarkdownEntityType, Record<string, unknown>>> = {
    accommodation: {
        ...PRIVATE_LEAKS,
        slug: 'casa-del-rio',
        name: 'Casa del Río',
        nameI18n: { es: 'Casa del Río', en: 'River House' },
        summary: 'Casa frente al río.',
        summaryI18n: { es: 'Casa frente al río.', en: 'House by the river.' },
        description: '<p>Una casa <strong>hermosa</strong>.</p><script>alert(1)</script>',
        descriptionI18n: {
            es: '<p>Una casa <strong>hermosa</strong>.</p>',
            en: '<p>A lovely house.</p>'
        },
        type: 'HOUSE',
        cityDestination: { id: 'd1', name: 'Colón', slug: 'colon' },
        extraInfo: { capacity: 4, bedrooms: 2, beds: 3, bathrooms: 1 },
        price: { price: 50000, currency: 'ARS' },
        amenities: [{ amenityId: 'a1', slug: 'wifi', icon: 'wifi' }],
        features: [{ featureId: 'f1', slug: 'river_view' }],
        faqs: FAQS,
        averageRating: 4.5,
        reviewsCount: 10
    },
    venue: {
        ...PRIVATE_LEAKS,
        slug: 'parrilla-el-puerto',
        name: 'Parrilla El Puerto',
        nameI18n: { es: 'Parrilla El Puerto', en: 'El Puerto Grill' },
        summary: 'Carnes a la parrilla.',
        summaryI18n: { es: 'Carnes a la parrilla.', en: 'Grilled meats.' },
        description: 'Parrilla tradicional.',
        descriptionI18n: { es: 'Parrilla tradicional.', en: 'Traditional grill.' },
        entryNoteI18n: { es: 'Nota', en: 'Note' },
        type: 'RESTAURANT',
        destination: { id: 'd1', name: 'Colón', slug: 'colon' },
        priceRange: 'MID',
        openingHours: {
            timezone: 'America/Argentina/Buenos_Aires',
            days: { mon: { closed: false, shifts: [{ open: '12:00', close: '15:00' }] } }
        },
        faqs: FAQS
    },
    experience: {
        ...PRIVATE_LEAKS,
        slug: 'paseo-en-kayak',
        name: 'Paseo en kayak',
        nameI18n: { es: 'Paseo en kayak', en: 'Kayak tour' },
        summary: 'Remá por el río.',
        summaryI18n: { es: 'Remá por el río.', en: 'Paddle the river.' },
        description: 'Salida guiada.',
        descriptionI18n: { es: 'Salida guiada.', en: 'Guided outing.' },
        type: 'KAYAK_RENTAL',
        destination: { id: 'd1', name: 'Colón', slug: 'colon' },
        priceFrom: 2500000,
        durationMinutes: 90,
        meetingPoint: 'Muelle municipal',
        meetingPointDirections: ['Ir al puerto', 'Bajar a la playa'],
        meetingPointDirectionsEnabled: true,
        whatToBring: ['Protector solar'],
        meetingPointLat: -32.1,
        faqs: FAQS
    },
    destination: {
        ...PRIVATE_LEAKS,
        slug: 'colon',
        name: 'Colón',
        summary: 'Ciudad termal.',
        summaryI18n: { es: 'Ciudad termal.', en: 'Thermal city.' },
        description: 'Playas y termas.',
        descriptionI18n: { es: 'Playas y termas.', en: 'Beaches and hot springs.' },
        faqs: FAQS
    },
    event: {
        ...PRIVATE_LEAKS,
        slug: 'fiesta-de-la-artesania',
        name: 'Fiesta de la Artesanía',
        nameI18n: { es: 'Fiesta de la Artesanía', en: 'Crafts Festival' },
        summary: 'La fiesta nacional.',
        summaryI18n: { es: 'La fiesta nacional.', en: 'The national festival.' },
        description: 'Artesanos de todo el país.',
        descriptionI18n: { es: 'Artesanos de todo el país.', en: 'Artisans from all over.' },
        category: 'FESTIVAL',
        date: { start: '2027-02-10T21:00:00.000Z', end: '2027-02-14T23:00:00.000Z' },
        pricing: { isFree: true },
        organizer: { name: 'Organizador Secreto', contactInfo: { email: 'org@example.com' } },
        contactEmail: 'evento@example.com',
        location: { placeName: 'Parque Quirós', cityDestination: { name: 'Colón', slug: 'colon' } }
    },
    post: {
        ...PRIVATE_LEAKS,
        authorId: '33333333-3333-4333-8333-333333333333',
        slug: 'guia-de-termas',
        title: 'Guía de termas',
        titleI18n: { es: 'Guía de termas', en: 'Hot springs guide' },
        summary: 'Todo sobre las termas.',
        summaryI18n: { es: 'Todo sobre las termas.', en: 'All about hot springs.' },
        content: '## Las mejores\n\n- Colón\n- Federación',
        contentI18n: {
            es: '## Las mejores\n\n- Colón\n- Federación',
            en: '## The best\n\n- Colón'
        },
        category: 'TOURISM',
        publishedAt: '2026-11-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z'
    }
};

export const SEGMENTS: Readonly<Record<MarkdownEntityType, string>> = {
    accommodation: 'alojamientos',
    venue: 'comer-y-salir',
    experience: 'experiencias',
    destination: 'destinos',
    event: 'eventos',
    post: 'publicaciones'
};

export const TITLES: Readonly<Record<MarkdownEntityType, string>> = {
    accommodation: '# Casa del Río',
    venue: '# Parrilla El Puerto',
    experience: '# Paseo en kayak',
    destination: '# Colón',
    event: '# Fiesta de la Artesanía',
    post: '# Guía de termas'
};
