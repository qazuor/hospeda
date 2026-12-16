import { destinationFaqs, destinations } from '@repo/db/schemas';
import { eq } from 'drizzle-orm';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Additive backfill also represented in the required destination baseline. */
export const meta = {
    name: '0227-hos-3087-destination-faqs',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Frozen copy of the baseline additions, independent of future fixture edits. */
export const destinationFaqBackfill = [
    {
        seedKey: '100-destination-argentina',
        slug: 'argentina',
        faqs: [
            ['¿Dónde está Argentina?', 'Argentina es un país de América del Sur.', 'Ubicación'],
            [
                '¿Qué hacer en un viaje por Argentina?',
                'Podés conocer el tango en Buenos Aires, explorar la oferta de vinos en Mendoza o visitar las termas del Litoral.',
                'Qué hacer'
            ],
            [
                '¿Qué paisajes naturales se pueden conocer en Argentina?',
                'Entre sus paisajes están las cumbres de los Andes, las llanuras pampeanas, los glaciares patagónicos y las cataratas del Iguazú.',
                'Qué hacer'
            ],
            [
                '¿Dónde encontrar alojamiento para una escapada termal en Argentina?',
                'Una opción en Argentina es el Litoral: en Entre Ríos podés alojarte cerca del Parque Termal de Federación o dentro de los complejos Termas de Villa Elisa y Termas Concepción, en Concepción del Uruguay. Consultá el listado de alojamientos para comparar opciones por destino.',
                'Servicios'
            ]
        ]
    },
    {
        seedKey: '101-destination-litoral',
        slug: 'litoral',
        faqs: [
            [
                '¿Qué provincias forman el Litoral Argentino?',
                'La región abarca Entre Ríos, Corrientes, Misiones, Santa Fe, Chaco y Formosa.',
                'Ubicación'
            ],
            [
                '¿Qué hacer en el Litoral Argentino?',
                'Dos opciones son visitar las cataratas del Iguazú y conocer las termas de Federación.',
                'Qué hacer'
            ],
            [
                '¿Dónde se puede ver un carnaval en el Litoral Argentino?',
                'En Gualeguaychú, Entre Ríos, se celebra el Carnaval del País en el corsódromo de la ciudad.',
                'Cultura'
            ],
            [
                '¿Dónde encontrar alojamiento en el Litoral Argentino?',
                'Colón, Gualeguaychú y Federación son ejemplos de destinos entrerrianos del Litoral con hoteles, cabañas y campings. Para buscar en otras localidades de la región, consultá el listado de alojamientos por destino.',
                'Servicios'
            ]
        ]
    },
    {
        seedKey: '102-destination-entre-rios',
        slug: 'entre-rios',
        faqs: [
            [
                '¿Dónde queda Entre Ríos?',
                'Entre Ríos es una provincia argentina del Litoral situada entre los ríos Paraná y Uruguay.',
                'Ubicación'
            ],
            [
                '¿Qué hacer en Entre Ríos?',
                'Podés combinar playas fluviales, complejos termales y visitas históricas. Colón, Gualeguaychú y Concepción del Uruguay son destinos costeros de la provincia.',
                'Qué hacer'
            ],
            [
                '¿Dónde visitar un complejo termal en Entre Ríos?',
                'Las Termas de Villa Elisa tienen piscinas de distintas temperaturas, spa y alojamiento. También podés visitar el Parque Termal de Federación.',
                'Qué hacer'
            ],
            [
                '¿Dónde se puede combinar alojamiento y termas en Entre Ríos?',
                'El complejo Termas Concepción, en Concepción del Uruguay, ofrece alojamiento, piscinas termales y opciones gastronómicas.',
                'Servicios'
            ]
        ]
    },
    {
        seedKey: '103-destination-departamento-uruguay',
        slug: 'departamento-uruguay',
        faqs: [
            [
                '¿Dónde queda el Departamento Uruguay?',
                'Está en Entre Ríos, Argentina, sobre la margen occidental del río Uruguay. Su cabecera es Concepción del Uruguay.',
                'Ubicación'
            ],
            [
                '¿Qué hacer en el Departamento Uruguay?',
                'En Concepción del Uruguay podés recorrer la Plaza Ramírez y la Basílica de la Inmaculada Concepción, o visitar la Isla del Puerto y el balneario Banco Pelay.',
                'Qué hacer'
            ],
            [
                '¿Qué es el Palacio San José y cerca de qué localidad está?',
                'Es la antigua residencia de Justo José de Urquiza y hoy funciona como museo. Está cerca de Caseros, localidad ubicada sobre la Ruta Provincial 39.',
                'Cultura'
            ],
            [
                '¿Dónde alojarse en el Departamento Uruguay?',
                'Concepción del Uruguay cuenta con alojamientos turísticos. Una opción con piscinas termales en la misma ciudad es el complejo Termas Concepción.',
                'Servicios'
            ]
        ]
    }
] as const;

/** Backfills only untouched destinations; preserves editorial rows, including soft deletes. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    let inserted = 0;
    for (const { seedKey, slug, faqs } of destinationFaqBackfill) {
        const [destination] = await ctx.db
            .select({ id: destinations.id, deletedAt: destinations.deletedAt })
            .from(destinations)
            .where(eq(destinations.slug, slug))
            .limit(1);
        // A database that never received this destination has nothing to backfill.
        if (!destination || destination.deletedAt) continue;

        const existing = await ctx.db
            .select({ id: destinationFaqs.id })
            .from(destinationFaqs)
            .where(eq(destinationFaqs.destinationId, destination.id))
            .limit(1);
        if (existing.length > 0) continue;

        const rows = await ctx.db
            .insert(destinationFaqs)
            .values(
                faqs.map(([question, answer, category], index) => ({
                    id: deterministicFixtureId({ seedKey: `destinationFaq:${seedKey}:${index}` }),
                    destinationId: destination.id,
                    question,
                    answer,
                    category,
                    displayOrder: index,
                    createdById: ctx.actor.id,
                    updatedById: ctx.actor.id
                }))
            )
            .onConflictDoNothing({ target: destinationFaqs.id })
            .returning({ id: destinationFaqs.id });
        inserted += rows.length;
    }
    return { summary: `Inserted ${inserted} destination FAQs` };
}
