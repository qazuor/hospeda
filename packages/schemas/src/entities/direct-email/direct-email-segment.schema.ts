/**
 * @module entities/direct-email/direct-email-segment.schema
 *
 * The fixed catalogue of groups a direct email can be sent to (HOS-3815). It is not a query
 * builder: adding a group is a code change here plus its query in `@repo/db`
 * (`directEmailSegment.queries.ts`), which is typed to have one query per key.
 */

import { z } from 'zod';

/** Closed list of group keys. */
export const DirectEmailSegmentKeySchema = z.enum([
    'accommodation_never_published',
    'venue_never_published',
    'experience_never_published',
    'trial_ending_soon',
    'trial_expired_not_subscribed',
    'listing_down_by_billing',
    'accommodation_published',
    'venue_published',
    'experience_published',
    'calendar_broken'
]);

/** Key of a direct email group. */
export type DirectEmailSegmentKey = z.infer<typeof DirectEmailSegmentKeySchema>;

/** What a group is about, to tell the groups apart on screen. */
export const DirectEmailSegmentCategorySchema = z.enum(['listing', 'trial', 'calendar']);

/** Category of a direct email group. */
export type DirectEmailSegmentCategory = z.infer<typeof DirectEmailSegmentCategorySchema>;

/** One group of the catalogue. `name` and `description` are the Spanish texts operators read. */
export const DirectEmailSegmentSchema = z.object({
    key: DirectEmailSegmentKeySchema,
    name: z.string().min(1),
    description: z.string().min(1),
    category: DirectEmailSegmentCategorySchema
});

/** One group of the catalogue. */
export type DirectEmailSegment = z.infer<typeof DirectEmailSegmentSchema>;

const SEGMENT_TEXTS: Readonly<Record<DirectEmailSegmentKey, Omit<DirectEmailSegment, 'key'>>> = {
    accommodation_never_published: {
        name: 'Anfitriones que cargaron un alojamiento y nunca publicaron',
        description:
            'Tienen un alojamiento en borrador hace más de 3 días y nunca publicaron ninguno. No incluye a quien tenga alojamientos anteriores al historial de publicaciones.',
        category: 'listing'
    },
    venue_never_published: {
        name: 'Dueños de locales que nunca publicaron',
        description:
            'Tienen un local en borrador hace más de 3 días y nunca publicaron ninguno. No incluye a quien tenga locales anteriores al historial de publicaciones.',
        category: 'listing'
    },
    experience_never_published: {
        name: 'Dueños de experiencias que nunca publicaron',
        description:
            'Tienen una experiencia en borrador hace más de 3 días y nunca publicaron ninguna. No incluye a quien tenga experiencias anteriores al historial de publicaciones.',
        category: 'listing'
    },
    trial_ending_soon: {
        name: 'Pruebas que terminan en los próximos 7 días',
        description: 'Tienen una prueba activa que termina dentro de los próximos 7 días.',
        category: 'trial'
    },
    trial_expired_not_subscribed: {
        name: 'Terminaron la prueba y no se suscribieron',
        description:
            'Su prueba terminó en los últimos 60 días y no tienen una suscripción vigente en esa misma vertical.',
        category: 'trial'
    },
    listing_down_by_billing: {
        name: 'Tienen una ficha bajada por falta de pago',
        description:
            'Tienen un alojamiento, un local o una experiencia que hoy no se ve por falta de pago.',
        category: 'listing'
    },
    accommodation_published: {
        name: 'Anfitriones con un alojamiento publicado',
        description: 'Tienen al menos un alojamiento publicado hoy.',
        category: 'listing'
    },
    venue_published: {
        name: 'Dueños de locales publicados',
        description: 'Tienen al menos un local publicado hoy.',
        category: 'listing'
    },
    experience_published: {
        name: 'Dueños de experiencias publicadas',
        description: 'Tienen al menos una experiencia publicada hoy.',
        category: 'listing'
    },
    calendar_broken: {
        name: 'Anfitriones con un calendario que no sincroniza',
        description:
            'Tienen un alojamiento publicado con un calendario conectado cuya última sincronización falló.',
        category: 'calendar'
    }
};

/** The groups, in the order the panel lists them. */
export const DIRECT_EMAIL_SEGMENTS: readonly DirectEmailSegment[] =
    DirectEmailSegmentKeySchema.options.map((key) => ({ key, ...SEGMENT_TEXTS[key] }));

/**
 * Why a person of a group is left out, in the order the rules are checked. Each person is
 * counted once, under the first reason that applies.
 */
export const DirectEmailExclusionReasonSchema = z.enum([
    'deleted',
    'banned',
    'internal',
    'unverified',
    'opted_out',
    'bounced',
    'recently_mailed',
    'duplicate_address'
]);

/** Reason a person of a group is left out. */
export type DirectEmailExclusionReason = z.infer<typeof DirectEmailExclusionReasonSchema>;

/** Most people a preview shows. */
export const DIRECT_EMAIL_AUDIENCE_SAMPLE_SIZE = 10;

/** Response of `GET /admin/direct-emails/segments`. */
export const DirectEmailSegmentListSchema = z.object({
    segments: z.array(DirectEmailSegmentSchema)
});

/** TypeScript type inferred from {@link DirectEmailSegmentListSchema}. */
export type DirectEmailSegmentList = z.infer<typeof DirectEmailSegmentListSchema>;

/**
 * Response of `GET /admin/direct-emails/segments/{key}/audience`: who a group send would reach
 * right now. It never carries the whole list, only a sample.
 */
export const DirectEmailAudiencePreviewSchema = z.object({
    /** People the send would reach. */
    recipientCount: z.number().int().min(0),
    /** Up to 10 of them. The same ones on every load while they stay in the group. */
    sample: z
        .array(z.object({ name: z.string().nullable(), email: z.string() }))
        .max(DIRECT_EMAIL_AUDIENCE_SAMPLE_SIZE),
    /** People left out, by reason. Every reason is present, with 0 when it left out nobody. */
    excluded: z.record(DirectEmailExclusionReasonSchema, z.number().int().min(0)),
    /** Changes when anybody enters or leaves, even if the count stays the same. */
    audienceRevision: z.string().regex(/^[0-9a-f]{64}$/)
});

/** TypeScript type inferred from {@link DirectEmailAudiencePreviewSchema}. */
export type DirectEmailAudiencePreview = z.infer<typeof DirectEmailAudiencePreviewSchema>;
