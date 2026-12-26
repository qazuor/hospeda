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
        label: { es: 'Nuevo alojamiento', en: 'New accommodation', pt: 'Nova hospedagem' },
        route: ADMIN_ROUTES.accommodations.create,
        icon: 'AccommodationIcon',
        permissions: ['ACCOMMODATION_CREATE']
    },

    /**
     * Create a new destination. Gated by DESTINATION_CREATE.
     * Real route: apps/admin/src/routes/_authed/destinations/new.tsx
     */
    newDestination: {
        id: 'newDestination',
        label: { es: 'Nuevo destino', en: 'New destination', pt: 'Novo destino' },
        route: ADMIN_ROUTES.destinations.create,
        icon: 'DestinationIcon',
        permissions: ['DESTINATION_CREATE']
    },

    /**
     * Create a new attraction. Gated by ATTRACTION_CREATE.
     * Real route: apps/admin/src/routes/_authed/content/destination-attractions/new.tsx
     */
    newAttraction: {
        id: 'newAttraction',
        label: { es: 'Nueva atracción', en: 'New attraction', pt: 'Nova atração' },
        route: ADMIN_ROUTES.attractions.create,
        icon: 'MapIcon',
        permissions: ['ATTRACTION_CREATE']
    },

    /**
     * Create a new point of interest. Gated by POINT_OF_INTEREST_CREATE.
     * Real route: apps/admin/src/routes/_authed/content/points-of-interest/new.tsx
     */
    newPointOfInterest: {
        id: 'newPointOfInterest',
        label: {
            es: 'Nuevo punto de interés',
            en: 'New point of interest',
            pt: 'Novo ponto de interesse'
        },
        route: ADMIN_ROUTES.pointsOfInterest.create,
        icon: 'LocationIcon',
        permissions: ['POINT_OF_INTEREST_CREATE']
    },

    /**
     * Create a new amenity. Gated by AMENITY_CREATE.
     * Real route: apps/admin/src/routes/_authed/content/accommodation-amenities/new.tsx
     */
    newAmenity: {
        id: 'newAmenity',
        label: { es: 'Nueva amenidad', en: 'New amenity', pt: 'Nova amenidade' },
        route: ADMIN_ROUTES.amenities.create,
        icon: 'SettingsIcon',
        permissions: ['AMENITY_CREATE']
    },

    /**
     * Create a new feature. Gated by FEATURE_CREATE.
     * Real route: apps/admin/src/routes/_authed/content/accommodation-features/new.tsx
     */
    newFeature: {
        id: 'newFeature',
        label: { es: 'Nueva característica', en: 'New feature', pt: 'Nova característica' },
        route: ADMIN_ROUTES.features.create,
        icon: 'CheckCircleIcon',
        permissions: ['FEATURE_CREATE']
    },

    // ── Editorial ───────────────────────────────────────────────────────────

    /**
     * Create a new blog post. Gated by POST_CREATE.
     * Real route: apps/admin/src/routes/_authed/posts/new.tsx
     */
    newPost: {
        id: 'newPost',
        label: { es: 'Nuevo post', en: 'New post', pt: 'Novo post' },
        route: ADMIN_ROUTES.posts.create,
        icon: 'PostIcon',
        permissions: ['POST_CREATE']
    },

    /**
     * Create a new event. Gated by EVENT_CREATE.
     * Real route: apps/admin/src/routes/_authed/events/new.tsx
     */
    newEvent: {
        id: 'newEvent',
        label: { es: 'Nuevo evento', en: 'New event', pt: 'Novo evento' },
        route: ADMIN_ROUTES.events.create,
        icon: 'EventIcon',
        permissions: ['EVENT_CREATE']
    },

    /**
     * Create a new event location. Gated by EVENT_LOCATION_CREATE.
     * Real route: apps/admin/src/routes/_authed/events/locations/new.tsx
     */
    newEventLocation: {
        id: 'newEventLocation',
        label: { es: 'Nueva locación', en: 'New location', pt: 'Novo local' },
        route: ADMIN_ROUTES.eventLocations.create,
        icon: 'EventLocationIcon',
        permissions: ['EVENT_LOCATION_CREATE']
    },

    /**
     * Create a new event organizer. Gated by EVENT_ORGANIZER_CREATE.
     * Real route: apps/admin/src/routes/_authed/events/organizers/new.tsx
     */
    newEventOrganizer: {
        id: 'newEventOrganizer',
        label: { es: 'Nuevo organizador', en: 'New organizer', pt: 'Novo organizador' },
        route: ADMIN_ROUTES.eventOrganizers.create,
        icon: 'EventOrganizerIcon',
        permissions: ['EVENT_ORGANIZER_CREATE']
    },

    /**
     * Create a new newsletter campaign. Gated by NEWSLETTER_CAMPAIGN_WRITE.
     * Real route: apps/admin/src/routes/_authed/newsletter/campaigns/new.tsx
     */
    newCampaign: {
        id: 'newCampaign',
        label: { es: 'Nueva campaña', en: 'New campaign', pt: 'Nova campanha' },
        route: ADMIN_ROUTES.newsletterCampaigns.create,
        icon: 'NewsletterIcon',
        permissions: ['NEWSLETTER_CAMPAIGN_WRITE']
    },

    /** Create a recurring newsletter template. */
    newNewsletterSchedule: {
        id: 'newNewsletterSchedule',
        label: {
            es: 'Nueva plantilla recurrente',
            en: 'New recurring template',
            pt: 'Novo modelo recorrente'
        },
        route: ADMIN_ROUTES.newsletterSchedules.create,
        icon: 'NewsletterIcon',
        permissions: ['NEWSLETTER_SCHEDULE_WRITE']
    },

    /**
     * Compose a new direct email. Gated by DIRECT_EMAIL_SEND (HOS-2685).
     * Real route: apps/admin/src/routes/_authed/direct-emails/new.tsx
     */
    newDirectEmail: {
        id: 'newDirectEmail',
        label: { es: 'Nuevo correo directo', en: 'New direct email', pt: 'Novo e-mail direto' },
        route: ADMIN_ROUTES.directEmails.create,
        icon: 'MailIcon',
        permissions: ['DIRECT_EMAIL_SEND']
    },

    /**
     * Create a new post tag. Gated by POST_TAG_CREATE.
     * Real route: apps/admin/src/routes/_authed/tags/post-tags/new.tsx
     */
    newPostTag: {
        id: 'newPostTag',
        label: { es: 'Nuevo post tag', en: 'New post tag', pt: 'Novo post tag' },
        route: ADMIN_ROUTES.postTags.create,
        icon: 'TagIcon',
        permissions: ['POST_TAG_CREATE']
    },

    // ── Comunidad ───────────────────────────────────────────────────────────

    /**
     * Create a new user. Gated by USER_CREATE.
     * Real route: apps/admin/src/routes/_authed/access/users/new.tsx
     */
    newUser: {
        id: 'newUser',
        label: { es: 'Nuevo usuario', en: 'New user', pt: 'Novo usuário' },
        route: ADMIN_ROUTES.users.create,
        icon: 'UsersManagementIcon',
        permissions: ['USER_CREATE']
    },

    // ── Comercial ───────────────────────────────────────────────────────────

    /**
     * Create a new sponsor (entity). Gated by POST_SPONSOR_CREATE.
     * Real route: apps/admin/src/routes/_authed/sponsors/new.tsx
     */
    newSponsor: {
        id: 'newSponsor',
        label: { es: 'Nuevo sponsor', en: 'New sponsor', pt: 'Novo patrocinador' },
        route: ADMIN_ROUTES.sponsors.create,
        icon: 'PostSponsorIcon',
        permissions: ['POST_SPONSOR_CREATE']
    },

    /**
     * Create a new partner. Gated by PARTNER_MANAGE.
     */
    newPartner: {
        id: 'newPartner',
        label: { es: 'Nuevo partner', en: 'New partner', pt: 'Novo partner' },
        route: ADMIN_ROUTES.partners.create,
        icon: 'UsersManagementIcon',
        permissions: ['PARTNER_MANAGE']
    },

    /**
     * Create a new promo code. Gated by BILLING_MANAGE_PROMO_CODES (action 21).
     * Real route: apps/admin/src/routes/_authed/billing/promo-codes.tsx
     * (no dedicated /new route — action triggers modal, route points to list)
     */
    newPromoCode: {
        id: 'newPromoCode',
        label: { es: 'Nuevo código promo', en: 'New promo code', pt: 'Novo código promo' },
        route: ADMIN_ROUTES.promoCodes.list,
        icon: 'CouponsIcon',
        permissions: ['BILLING_MANAGE_PROMO_CODES']
    },

    // ── Plataforma ──────────────────────────────────────────────────────────

    /**
     * Create a new system tag. Gated by TAG_SYSTEM_CREATE.
     * Real route: apps/admin/src/routes/_authed/tags/system/new.tsx
     */
    newSystemTag: {
        id: 'newSystemTag',
        label: { es: 'Nuevo tag de sistema', en: 'New system tag', pt: 'Novo tag de sistema' },
        route: ADMIN_ROUTES.systemTags.create,
        icon: 'TagIcon',
        permissions: ['TAG_SYSTEM_CREATE']
    },

    /**
     * Create a new internal tag. Gated by TAG_INTERNAL_CREATE.
     * Real route: apps/admin/src/routes/_authed/tags/internal/new.tsx
     */
    newInternalTag: {
        id: 'newInternalTag',
        label: { es: 'Nuevo tag interno', en: 'New internal tag', pt: 'Novo tag interno' },
        route: ADMIN_ROUTES.internalTags.create,
        icon: 'TagIcon',
        permissions: ['TAG_INTERNAL_CREATE']
    }
};
