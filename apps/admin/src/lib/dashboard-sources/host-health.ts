/**
 * Pure completeness checks behind the `host.suggestions.list` source.
 *
 * They lived in the checklist card until HOS-3650 deleted it; only `host.ts`
 * still reads them, so this file goes away together with it.
 *
 * @module dashboard-sources/host-health
 */

/**
 * Minimal shape of an accommodation entity needed for the health checklist.
 * Consumers pass the loaded accommodation object; only these fields are read.
 */
export interface AccommodationEntity {
    readonly id: string;
    readonly name: string;
    /** Array of photo/image objects. Present when > 0 means photos are uploaded. */
    readonly photos?: ReadonlyArray<unknown>;
    /** Plain-text or rich-text description of the property. */
    readonly description?: string | null;
    /** Amenities/features attached to this accommodation. */
    readonly amenities?: ReadonlyArray<unknown>;
    /** Base price per night (centavos). 0 or undefined = not set. */
    readonly price?: number | null;
    /** Latitude of exact location. Present when exact pin is set. */
    readonly latitude?: number | null;
    /** Longitude of exact location. */
    readonly longitude?: number | null;
    /** Owner contact phone. */
    readonly contactPhone?: string | null;
    /** Owner contact email. */
    readonly contactEmail?: string | null;
}

/**
 * Minimal shape of a host user/profile entity needed for the profile health check.
 */
export interface HostProfileEntity {
    readonly id: string;
    /** Display name — checked as "full name present". */
    readonly name?: string | null;
    /** Profile avatar URL. */
    readonly avatarUrl?: string | null;
    /** Short bio / about text. */
    readonly bio?: string | null;
    /** Contact phone number. */
    readonly phone?: string | null;
    /** External social or website link. */
    readonly socialLink?: string | null;
    /** Whether the user's email has been verified. */
    readonly emailVerified?: boolean | null;
}

/**
 * A single resolved checklist item. Computed by the check functions below.
 */
export interface ChecklistItem {
    /** Stable key for React reconciliation. */
    readonly key: string;
    /** Human-readable label shown in the UI. */
    readonly label: string;
    /** `true` = field is present/complete; `false` = missing/incomplete. */
    readonly done: boolean;
}

/**
 * Computes the accommodation-health checklist items for one accommodation.
 *
 * Checks (per 03c-dashboards-redefinition.md — HOST card D):
 * - Photos uploaded (at least one)
 * - Description present
 * - Amenities set (at least one)
 * - Price set (> 0)
 * - Exact location pinned (lat + lng present)
 * - Contact info set (phone OR email)
 *
 * @param entity - The accommodation to inspect.
 * @returns Ordered list of checklist items.
 */
export function computeAccommodationHealth(
    entity: AccommodationEntity
): ReadonlyArray<ChecklistItem> {
    return [
        {
            key: 'photos',
            label: 'Fotos del alojamiento',
            done: Array.isArray(entity.photos) && entity.photos.length > 0
        },
        {
            key: 'description',
            label: 'Descripción',
            done: typeof entity.description === 'string' && entity.description.trim().length > 0
        },
        {
            key: 'amenities',
            label: 'Comodidades / servicios',
            done: Array.isArray(entity.amenities) && entity.amenities.length > 0
        },
        {
            key: 'price',
            label: 'Precio por noche',
            done: typeof entity.price === 'number' && entity.price > 0
        },
        {
            key: 'location',
            label: 'Ubicación exacta',
            done:
                typeof entity.latitude === 'number' &&
                typeof entity.longitude === 'number' &&
                entity.latitude !== 0 &&
                entity.longitude !== 0
        },
        {
            key: 'contact',
            label: 'Información de contacto',
            done:
                (typeof entity.contactPhone === 'string' &&
                    entity.contactPhone.trim().length > 0) ||
                (typeof entity.contactEmail === 'string' && entity.contactEmail.trim().length > 0)
        }
    ];
}

/**
 * Computes the host-profile-health checklist items.
 *
 * Checks (per 03c-dashboards-redefinition.md — HOST card F):
 * - Full name set
 * - Avatar uploaded
 * - Bio / about text present
 * - Phone set
 * - Social / website link set
 * - Email verified
 *
 * @param entity - The host profile to inspect.
 * @returns Ordered list of checklist items.
 */
export function computeHostProfileHealth(entity: HostProfileEntity): ReadonlyArray<ChecklistItem> {
    return [
        {
            key: 'name',
            label: 'Nombre completo',
            done: typeof entity.name === 'string' && entity.name.trim().length > 0
        },
        {
            key: 'avatar',
            label: 'Foto de perfil',
            done: typeof entity.avatarUrl === 'string' && entity.avatarUrl.trim().length > 0
        },
        {
            key: 'bio',
            label: 'Descripción del perfil',
            done: typeof entity.bio === 'string' && entity.bio.trim().length > 0
        },
        {
            key: 'phone',
            label: 'Teléfono de contacto',
            done: typeof entity.phone === 'string' && entity.phone.trim().length > 0
        },
        {
            key: 'social',
            label: 'Enlace de redes / sitio web',
            done: typeof entity.socialLink === 'string' && entity.socialLink.trim().length > 0
        },
        {
            key: 'email-verified',
            label: 'Email verificado',
            done: entity.emailVerified === true
        }
    ];
}
