/**
 * Admin IA — Create Action Registry (T-016)
 *
 * Defines all quick-create actions that appear in the topbar "+" button and
 * mobile FAB. Each action carries a route to a real `/new` page that already
 * exists in the router tree.
 *
 * Canonical IDs used by role configs:
 *   `newAccommodation`, `newPost`, `newEvent`, `newCampaign` (explicitly referenced).
 *   Plus: `newDestination`, `newEventLocation`, `newEventOrganizer`, `newUser`,
 *         `newSponsor`, `newPromoCode`, `newAmenity`, `newFeature`, `newAttraction`,
 *         `newPointOfInterest`, `newPostTag`, `newSystemTag`, `newInternalTag`.
 *
 * Design source of truth: `.claude/audit/admin-redesign/proposals/01-information-architecture.md` §14.
 *
 * @see apps/admin/src/config/ia/schema.ts   — CreateAction type contract
 * @see apps/admin/src/routes/_authed/        — real /new route files
 */

import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { CreateAction } from './schema';

/**
 * Registry of all available create actions, keyed by canonical ID.
 *
 * Role configs reference these IDs in `topbar.showQuickCreate` and
 * `mobile.fab`. Passing `'all'` shows every action the user's permissions allow.
 *
 * @example
 * ```ts
 * import { createActions } from '@/config/ia/create-actions';
 * const action = createActions['newAccommodation'];
 * navigate(action.route);
 * ```
 */
export const createActions: Record<string, CreateAction> = {
    // ── Catálogo ────────────────────────────────────────────────────────────

    /**
     * Create a new accommodation. Gated by ACCOMMODATION_CREATE.
     * Real route: apps/admin/src/routes/_authed/accommodations/new.tsx
     */
    newAccommodation: {
        id: 'newAccommodation',
        label: 'Nuevo alojamiento',
        route: ADMIN_ROUTES.accommodations.create,
        icon: 'AccommodationIcon',
        permissions: ['ACCOMMODATION_CREATE']
    },

    /** Create a new Comer y salir listing. Gated by VENUE_CREATE. */
    newVenue: {
        id: 'newVenue',
        label: 'Nueva ficha de Comer y salir',
        route: ADMIN_ROUTES.venues.create,
        icon: 'OffersIcon',
        permissions: ['VENUE_CREATE']
    },

    /** Create a new experience. Gated by EXPERIENCE_CREATE. */
    newExperience: {
        id: 'newExperience',
        label: 'Nueva experiencia',
        route: ADMIN_ROUTES.experiences.create,
        icon: 'OffersIcon',
        permissions: ['EXPERIENCE_CREATE']
    },

    /**
     * Create a new destination. Gated by DESTINATION_CREATE.
     * Real route: apps/admin/src/routes/_authed/catalogo/destinos/new.tsx
     */
    newDestination: {
        id: 'newDestination',
        label: 'Nuevo destino',
        route: ADMIN_ROUTES.destinations.create,
        icon: 'DestinationIcon',
        permissions: ['DESTINATION_CREATE']
    },

    /**
     * Create a new attraction. Gated by ATTRACTION_CREATE.
     * Real route: apps/admin/src/routes/_authed/catalogo/atracciones/new.tsx
     */
    newAttraction: {
        id: 'newAttraction',
        label: 'Nueva atracción',
        route: ADMIN_ROUTES.attractions.create,
        icon: 'MapIcon',
        permissions: ['ATTRACTION_CREATE']
    },

    /**
     * Create a new point of interest. Gated by POINT_OF_INTEREST_CREATE.
     * Real route: apps/admin/src/routes/_authed/catalogo/puntos-de-interes/new.tsx
     */
    newPointOfInterest: {
        id: 'newPointOfInterest',
        label: 'Nuevo punto de interés',
        route: ADMIN_ROUTES.pointsOfInterest.create,
        icon: 'LocationIcon',
        permissions: ['POINT_OF_INTEREST_CREATE']
    },

    /**
     * Create a new amenity. Gated by AMENITY_CREATE.
     * Real route: apps/admin/src/routes/_authed/catalogo/amenidades/new.tsx
     */
    newAmenity: {
        id: 'newAmenity',
        label: 'Nueva amenidad',
        route: ADMIN_ROUTES.amenities.create,
        icon: 'SettingsIcon',
        permissions: ['AMENITY_CREATE']
    },

    /**
     * Create a new feature. Gated by FEATURE_CREATE.
     * Real route: apps/admin/src/routes/_authed/catalogo/caracteristicas/new.tsx
     */
    newFeature: {
        id: 'newFeature',
        label: 'Nueva característica',
        route: ADMIN_ROUTES.features.create,
        icon: 'CheckCircleIcon',
        permissions: ['FEATURE_CREATE']
    },

    // ── Contenido ───────────────────────────────────────────────────────────

    /**
     * Create a new blog post. Gated by POST_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/blog/new.tsx
     */
    newPost: {
        id: 'newPost',
        label: 'Nuevo post',
        route: ADMIN_ROUTES.posts.create,
        icon: 'PostIcon',
        permissions: ['POST_CREATE']
    },

    /**
     * Create a new event. Gated by EVENT_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/eventos/new.tsx
     */
    newEvent: {
        id: 'newEvent',
        label: 'Nuevo evento',
        route: ADMIN_ROUTES.events.create,
        icon: 'EventIcon',
        permissions: ['EVENT_CREATE']
    },

    /**
     * Create a new event location. Gated by EVENT_LOCATION_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/lugares/new.tsx
     */
    newEventLocation: {
        id: 'newEventLocation',
        label: 'Nuevo lugar',
        aliases: ['Nueva locación'],
        route: ADMIN_ROUTES.eventLocations.create,
        icon: 'EventLocationIcon',
        permissions: ['EVENT_LOCATION_CREATE']
    },

    /**
     * Create a new event organizer. Gated by EVENT_ORGANIZER_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/organizadores/new.tsx
     */
    newEventOrganizer: {
        id: 'newEventOrganizer',
        label: 'Nuevo organizador',
        route: ADMIN_ROUTES.eventOrganizers.create,
        icon: 'EventOrganizerIcon',
        permissions: ['EVENT_ORGANIZER_CREATE']
    },

    /**
     * Create a new newsletter campaign. Gated by NEWSLETTER_CAMPAIGN_WRITE.
     * Real route: apps/admin/src/routes/_authed/comunicacion/newsletter/campanas/new.tsx
     */
    newCampaign: {
        id: 'newCampaign',
        label: 'Nueva campaña',
        route: ADMIN_ROUTES.newsletterCampaigns.create,
        icon: 'NewsletterIcon',
        permissions: ['NEWSLETTER_CAMPAIGN_WRITE']
    },

    /** Create a recurring newsletter template. */
    newNewsletterSchedule: {
        id: 'newNewsletterSchedule',
        label: 'Nueva plantilla recurrente',
        route: ADMIN_ROUTES.newsletterSchedules.create,
        icon: 'NewsletterIcon',
        permissions: ['NEWSLETTER_SCHEDULE_WRITE']
    },

    /**
     * Compose a new direct email. Gated by DIRECT_EMAIL_SEND (HOS-2685).
     * Real route: apps/admin/src/routes/_authed/comunicacion/correos/new.tsx
     */
    newDirectEmail: {
        id: 'newDirectEmail',
        label: 'Nuevo correo directo',
        route: ADMIN_ROUTES.directEmails.create,
        icon: 'MailIcon',
        permissions: ['DIRECT_EMAIL_SEND']
    },

    /**
     * Create a new post tag. Gated by POST_TAG_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/etiquetas/blog/new.tsx
     */
    newPostTag: {
        id: 'newPostTag',
        label: 'Nueva etiqueta del blog',
        aliases: ['Nuevo post tag'],
        route: ADMIN_ROUTES.postTags.create,
        icon: 'TagIcon',
        permissions: ['POST_TAG_CREATE']
    },

    // ── Clientes y cobros: personas ───────────────────────────────────────────────────────────

    /**
     * Create a new user. Gated by USER_CREATE.
     * Real route: apps/admin/src/routes/_authed/clientes/usuarios/new.tsx
     */
    newUser: {
        id: 'newUser',
        label: 'Nuevo usuario',
        aliases: ['Invitar usuario'],
        route: ADMIN_ROUTES.users.create,
        icon: 'UsersManagementIcon',
        permissions: ['USER_CREATE']
    },

    // ── Clientes y cobros: aliados y beneficios ───────────────────────────────────────────────────────────

    /**
     * Create a new sponsor (entity). Gated by POST_SPONSOR_CREATE.
     * Real route: apps/admin/src/routes/_authed/clientes/patrocinadores/new.tsx
     */
    newSponsor: {
        id: 'newSponsor',
        label: 'Nuevo patrocinador',
        aliases: ['Nuevo sponsor'],
        route: ADMIN_ROUTES.sponsors.create,
        icon: 'PostSponsorIcon',
        permissions: ['POST_SPONSOR_CREATE']
    },

    /**
     * Create a new partner. Gated by PARTNER_MANAGE.
     */
    newPartner: {
        id: 'newPartner',
        label: 'Nuevo aliado',
        aliases: ['Nuevo partner'],
        route: ADMIN_ROUTES.partners.create,
        icon: 'UsersManagementIcon',
        permissions: ['PARTNER_MANAGE']
    },

    /**
     * Promo-code administration. Gated by BILLING_MANAGE_PROMO_CODES (action 21).
     * Real route: apps/admin/src/routes/_authed/clientes/codigos-promocionales.tsx
     * (no dedicated /new route — the action opens the list, where codes are
     * created and closed). The label names the list honestly (HOS-4208):
     * calling it "Nuevo ..." promised a create form that does not exist.
     */
    newPromoCode: {
        id: 'newPromoCode',
        label: 'Códigos promocionales',
        route: ADMIN_ROUTES.promoCodes.list,
        icon: 'CouponsIcon',
        permissions: ['BILLING_MANAGE_PROMO_CODES']
    },

    // ── Plataforma ──────────────────────────────────────────────────────────

    /**
     * Create a new system tag. Gated by TAG_SYSTEM_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/etiquetas/sistema/new.tsx
     */
    newSystemTag: {
        id: 'newSystemTag',
        label: 'Nueva etiqueta del sistema',
        aliases: ['Nuevo tag de sistema'],
        route: ADMIN_ROUTES.systemTags.create,
        icon: 'TagIcon',
        permissions: ['TAG_SYSTEM_CREATE']
    },

    /**
     * Create a new internal tag. Gated by TAG_INTERNAL_CREATE.
     * Real route: apps/admin/src/routes/_authed/contenido/etiquetas/internas/new.tsx
     */
    newInternalTag: {
        id: 'newInternalTag',
        label: 'Nueva etiqueta interna',
        aliases: ['Nuevo tag interno'],
        route: ADMIN_ROUTES.internalTags.create,
        icon: 'TagIcon',
        permissions: ['TAG_INTERNAL_CREATE']
    }
};
