/**
 * Tests for apps/admin/src/config/ia/create-actions.ts (T-016)
 *
 * Verifies that all create actions parse against CreateActionSchema, that routes
 * start with "/", and that the 4 canonical IDs explicitly referenced by role
 * configs are present.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildNavigationIndex,
    matchesQuery,
    normalizeSearchText
} from '@/components/search/build-navigation-index';
import { createActions } from '@/config/ia/create-actions';
import { CreateActionSchema } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';

/** A label written once: a plain string with some text in it. */
const NON_EMPTY_TEXT = expect.stringMatching(/\S/);

// The 4 canonical IDs explicitly referenced by role configs (doc §17, §12, §13)
const REQUIRED_CANONICAL_IDS = ['newAccommodation', 'newPost', 'newEvent', 'newCampaign'] as const;

/** Name and permission of every action, as the menu names its entity (HOS-4183, HOS-4180). */
const FINAL_ACTIONS = [
    ['newAccommodation', 'Nuevo alojamiento', 'ACCOMMODATION_CREATE'],
    ['newVenue', 'Nueva ficha de Comer y salir', 'VENUE_CREATE'],
    ['newExperience', 'Nueva experiencia', 'EXPERIENCE_CREATE'],
    ['newDestination', 'Nuevo destino', 'DESTINATION_CREATE'],
    ['newAttraction', 'Nueva atracción', 'ATTRACTION_CREATE'],
    ['newPointOfInterest', 'Nuevo punto de interés', 'POINT_OF_INTEREST_CREATE'],
    ['newAmenity', 'Nueva amenidad', 'AMENITY_CREATE'],
    ['newFeature', 'Nueva característica', 'FEATURE_CREATE'],
    ['newPost', 'Nuevo post', 'POST_CREATE'],
    ['newEvent', 'Nuevo evento', 'EVENT_CREATE'],
    ['newEventLocation', 'Nuevo lugar', 'EVENT_LOCATION_CREATE'],
    ['newEventOrganizer', 'Nuevo organizador', 'EVENT_ORGANIZER_CREATE'],
    ['newCampaign', 'Nueva campaña', 'NEWSLETTER_CAMPAIGN_WRITE'],
    ['newNewsletterSchedule', 'Nueva plantilla recurrente', 'NEWSLETTER_SCHEDULE_WRITE'],
    ['newDirectEmail', 'Nuevo correo directo', 'DIRECT_EMAIL_SEND'],
    ['newPostTag', 'Nueva etiqueta del blog', 'POST_TAG_CREATE'],
    ['newUser', 'Nuevo usuario', 'USER_CREATE'],
    ['newSponsor', 'Nuevo patrocinador', 'POST_SPONSOR_CREATE'],
    ['newPartner', 'Nuevo aliado', 'PARTNER_MANAGE'],
    ['newPromoCode', 'Códigos promocionales', 'BILLING_MANAGE_PROMO_CODES'],
    ['newSystemTag', 'Nueva etiqueta del sistema', 'TAG_SYSTEM_CREATE'],
    ['newInternalTag', 'Nueva etiqueta interna', 'TAG_INTERNAL_CREATE']
] as const;

describe('createActions', () => {
    it('has exactly the actions listed here', () => {
        expect(Object.keys(createActions).sort()).toEqual(FINAL_ACTIONS.map(([id]) => id).sort());
    });

    it.each(FINAL_ACTIONS)('%s is «%s» and asks for %s', (id, label, permission) => {
        expect(createActions[id]).toMatchObject({ label, permissions: [permission] });
    });

    it.each([
        ['Invitar usuario', '/clientes/usuarios/new'],
        ['Nueva locación', '/contenido/lugares/new'],
        ['Nuevo post tag', '/contenido/etiquetas/blog/new'],
        ['Nuevo sponsor', '/clientes/patrocinadores/new'],
        ['Nuevo partner', '/clientes/aliados/new'],
        ['Nuevo tag de sistema', '/contenido/etiquetas/sistema/new'],
        ['Nuevo tag interno', '/contenido/etiquetas/internas/new']
    ])('the search finds «%s» by its old name', (name, route) => {
        const { actions } = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: Object.values(PermissionEnum)
        });
        const found = actions.filter((entry) => matchesQuery(entry, normalizeSearchText(name)));
        expect(found.map((entry) => entry.route)).toEqual([route]);
    });

    describe('registry shape', () => {
        it('should contain all 4 canonical IDs explicitly referenced by role configs', () => {
            const keys = Object.keys(createActions);
            for (const id of REQUIRED_CANONICAL_IDS) {
                expect(keys, `missing canonical create action: '${id}'`).toContain(id);
            }
        });

        it('should have at least 10 create actions registered', () => {
            expect(Object.keys(createActions).length).toBeGreaterThanOrEqual(10);
        });
    });

    describe('schema validation', () => {
        it('should parse all create actions against CreateActionSchema without errors', () => {
            for (const [key, action] of Object.entries(createActions)) {
                const result = CreateActionSchema.safeParse(action);
                expect(
                    result.success,
                    `createActions['${key}'] failed schema validation: ${JSON.stringify(result.error?.issues)}`
                ).toBe(true);
            }
        });

        it('should have id field matching the registry key for every action', () => {
            for (const [key, action] of Object.entries(createActions)) {
                expect(action.id).toBe(key);
            }
        });
    });

    describe('routes', () => {
        it('should have all routes starting with "/"', () => {
            for (const [key, action] of Object.entries(createActions)) {
                expect(action.route, `createActions['${key}'] has invalid route`).toMatch(/^\//);
            }
        });
    });

    describe('permission validity', () => {
        it('should only use real PermissionEnum keys in permission gates', () => {
            // Arrange
            // The IA config uses PermissionEnum key names (e.g. ACCOMMODATION_CREATE),
            // not the dotted enum values (e.g. 'accommodation.create').
            // PermissionExpressionSchema accepts uppercase identifiers that match PermissionEnum keys.
            const validPermKeys = new Set<string>(Object.keys(PermissionEnum));

            for (const [key, action] of Object.entries(createActions)) {
                if (action.permissions) {
                    for (const perm of action.permissions) {
                        expect(
                            validPermKeys.has(perm),
                            `createActions['${key}'] uses unknown permission key '${perm}'`
                        ).toBe(true);
                    }
                }
            }
        });
    });

    describe('i18n labels', () => {
        it('should have a non-empty label on every action', () => {
            for (const [key, action] of Object.entries(createActions)) {
                expect(
                    action.label,
                    `createActions['${key}'] needs a plain non-empty label`
                ).toEqual(NON_EMPTY_TEXT);
            }
        });
    });

    describe('canonical action routes', () => {
        it('newAccommodation should point to /catalogo/alojamientos/new', () => {
            expect(createActions.newAccommodation.route).toBe('/catalogo/alojamientos/new');
        });

        it('newPost should point to /contenido/blog/new', () => {
            expect(createActions.newPost.route).toBe('/contenido/blog/new');
        });

        it('newEvent should point to /contenido/eventos/new', () => {
            expect(createActions.newEvent.route).toBe('/contenido/eventos/new');
        });

        it('newCampaign should point to /comunicacion/newsletter/campanas/new', () => {
            expect(createActions.newCampaign.route).toBe('/comunicacion/newsletter/campanas/new');
        });

        it('newUser should point to /clientes/usuarios/new', () => {
            expect(createActions.newUser.route).toBe('/clientes/usuarios/new');
        });

        it('newDestination should point to /catalogo/destinos/new', () => {
            expect(createActions.newDestination.route).toBe('/catalogo/destinos/new');
        });
    });
});
