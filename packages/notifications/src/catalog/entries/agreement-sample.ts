/**
 * Sample agreement shared by the catalog previews of the agreement mails.
 *
 * @module catalog/entries/agreement-sample
 */

/** A two-line agreement with complements and free items. */
export const AGREEMENT_SAMPLE = {
    tradeName: 'Costa del Río',
    lines: [
        {
            vertical: 'accommodation',
            planName: 'Plan a medida',
            complements: [
                { slug: 'extra-photos-20', name: 'Pack de fotos extra', quantity: 2 },
                { slug: 'visibility-boost-7d', name: 'Impulso de visibilidad', quantity: 1 }
            ]
        },
        { vertical: 'venue', planName: 'Plan Noche' }
    ],
    items: ['Sesión de fotos', 'Banner en el newsletter de julio']
} as const;
