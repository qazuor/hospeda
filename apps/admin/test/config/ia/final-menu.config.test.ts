/**
 * The final sections of the admin menu (AC-F6-1.1 and AC-F6-1.2): their entries in order, the
 * permission of each one, and that no screen is repeated or left without a way in.
 */

import { ADMIN_PANEL_PATHS } from '@repo/config';
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildNavigationIndex,
    matchesQuery,
    normalizeSearchText
} from '@/components/search/build-navigation-index';
import { rawConfig } from '@/config/ia/index';
import { AdminIAConfigSchema, type LinkItem } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { resolveSectionLanding } from '@/lib/nav/permission-visibility';

type PermissionKey = keyof typeof PermissionEnum;
/** Group (null at the top level), label, address and permissions of an entry. */
type Entry = readonly [string | null, string, string, readonly PermissionKey[]];

const FINAL_SECTIONS: Readonly<
    Record<string, { readonly label: string; readonly entries: readonly Entry[] }>
> = {
    catalogo: {
        label: 'Catálogo',
        entries: [
            [null, 'Alojamientos', '/catalogo/alojamientos', ['ACCOMMODATION_VIEW_ALL']],
            [null, 'Comer y salir', '/catalogo/comer-y-salir', ['VENUE_VIEW_ALL']],
            [null, 'Experiencias', '/catalogo/experiencias', ['EXPERIENCE_VIEW_ALL']],
            ['Lugares', 'Destinos', '/catalogo/destinos', ['DESTINATION_VIEW_ALL']],
            ['Lugares', 'Atracciones', '/catalogo/atracciones', ['ATTRACTION_VIEW']],
            [
                'Lugares',
                'Puntos de interés',
                '/catalogo/puntos-de-interes',
                ['POINT_OF_INTEREST_VIEW']
            ],
            ['Detalles', 'Amenidades', '/catalogo/amenidades', ['AMENITY_VIEW']],
            ['Detalles', 'Características', '/catalogo/caracteristicas', ['FEATURE_VIEW']]
        ]
    },
    contenido: {
        label: 'Contenido',
        entries: [
            [null, 'Blog', '/contenido/blog', ['POST_VIEW_ALL']],
            [null, 'Eventos', '/contenido/eventos', ['EVENT_VIEW_ALL']],
            [
                null,
                'Lugares',
                '/contenido/lugares',
                ['EVENT_LOCATION_VIEW', 'EVENT_LOCATION_CREATE']
            ],
            [
                null,
                'Organizadores',
                '/contenido/organizadores',
                ['EVENT_ORGANIZER_VIEW', 'EVENT_ORGANIZER_CREATE']
            ],
            [
                null,
                'Comentarios',
                '/contenido/comentarios',
                ['EVENT_COMMENT_VIEW', 'POST_COMMENT_VIEW']
            ],
            [null, 'Códigos QR', '/contenido/codigos-qr', ['QR_CODE_VIEW']],
            [
                'Etiquetas',
                'Etiquetas del blog',
                '/contenido/etiquetas/blog',
                ['POST_TAG_VIEW', 'POST_TAG_CREATE']
            ],
            [
                'Etiquetas',
                'Etiquetas del sistema',
                '/contenido/etiquetas/sistema',
                ['TAG_SYSTEM_VIEW']
            ],
            [
                'Etiquetas',
                'Etiquetas internas',
                '/contenido/etiquetas/internas',
                ['TAG_INTERNAL_VIEW']
            ],
            [
                'Etiquetas',
                'Etiquetas de usuarios',
                '/contenido/etiquetas/usuarios',
                ['TAG_VIEW_ALL_USER_TAGS']
            ]
        ]
    },
    comunicacion: {
        label: 'Comunicación',
        entries: [
            [
                'Newsletter',
                'Campañas',
                '/comunicacion/newsletter/campanas',
                ['NEWSLETTER_CAMPAIGN_VIEW']
            ],
            [
                'Newsletter',
                'Envíos recurrentes',
                '/comunicacion/newsletter/recurrentes',
                ['NEWSLETTER_SCHEDULE_VIEW']
            ],
            [
                'Newsletter',
                'Suscriptores',
                '/comunicacion/newsletter/suscriptores',
                ['NEWSLETTER_SUBSCRIBER_VIEW']
            ],
            ['Correos directos', 'Historial', '/comunicacion/correos', ['DIRECT_EMAIL_VIEW']],
            ['Correos directos', 'Nuevo', '/comunicacion/correos/new', ['DIRECT_EMAIL_SEND']],
            [
                'Correos directos',
                'Plantillas',
                '/comunicacion/correos/plantillas',
                ['DIRECT_EMAIL_VIEW']
            ],
            ['Correos directos', 'Bajas', '/comunicacion/correos/bajas', ['DIRECT_EMAIL_VIEW']],
            [null, 'Avisos globales', '/comunicacion/avisos', ['MAINTENANCE_MODE_WRITE']],
            [null, 'Correo saliente', '/comunicacion/correo-saliente', ['DIRECT_EMAIL_VIEW']],
            [
                null,
                'Vista previa de correos',
                '/comunicacion/vista-previa',
                ['NOTIFICATION_TEMPLATE_PREVIEW']
            ]
        ]
    },
    clientes: {
        label: 'Clientes y cobros',
        entries: [
            ['Personas', 'Usuarios', '/clientes/usuarios', ['USER_READ_ALL']],
            [
                'Cobros',
                'Resumen del negocio',
                '/clientes/resumen',
                ['BILLING_SUBSCRIPTION_INSPECT']
            ],
            ['Cobros', 'Suscriptores', '/clientes/suscriptores', ['BILLING_SUBSCRIPTION_INSPECT']],
            ['Cobros', 'Cobros', '/clientes/cobros', ['BILLING_SUBSCRIPTION_INSPECT']],
            ['Cobros', 'Pruebas', '/clientes/pruebas', ['BILLING_SUBSCRIPTION_INSPECT']],
            [
                'Cobros',
                'Impagos y pagos manuales',
                '/clientes/pagos-manuales',
                ['BILLING_SUBSCRIPTION_INSPECT']
            ],
            [
                'Cobros',
                'Suscripciones',
                '/clientes/suscripciones',
                ['BILLING_SUBSCRIPTION_INSPECT']
            ],
            ['Cobros', 'Acuerdos', '/clientes/acuerdos', ['BILLING_MANAGE_AGREEMENTS']],
            ['Cobros', 'Propuestas', '/clientes/propuestas', ['COMMERCIAL_PROPOSAL_MANAGE']],
            ['Cobros', 'Conciliación', '/clientes/conciliacion', ['BILLING_SUBSCRIPTION_INSPECT']],
            ['Cobros', 'Devoluciones', '/clientes/devoluciones', ['BILLING_REFUND']],
            ['Planes', 'Planes', '/clientes/planes', ['MAINTENANCE_MODE_WRITE']],
            ['Planes', 'Complementos', '/clientes/complementos', ['BILLING_PUBLISH_ADDON_VERSION']],
            [
                'Planes',
                'Migración de planes',
                '/clientes/migracion-de-planes',
                ['BILLING_MIGRATE_PLAN']
            ],
            ['Planes', 'Plazos', '/clientes/plazos', ['MAINTENANCE_MODE_WRITE']],
            ['Planes', 'Ajustes de cobro', '/clientes/ajustes-de-cobro', ['BILLING_SETTINGS_VIEW']],
            ['Planes', 'Cotizaciones', '/clientes/cotizaciones', ['EXCHANGE_RATE_VIEW']],
            [
                'Beneficios',
                'Accesos permanentes',
                '/clientes/accesos-permanentes',
                ['BILLING_GRANT_COMPLIMENTARY']
            ],
            [
                'Beneficios',
                'Códigos promocionales',
                '/clientes/codigos-promocionales',
                ['BILLING_MANAGE_PROMO_CODES']
            ],
            ['Beneficios', 'Promociones', '/clientes/promociones', ['OWNER_PROMOTION_VIEW']],
            ['Beneficios', 'Referidos', '/clientes/referidos', ['BILLING_MANAGE_REFERRALS']],
            ['Aliados', 'Aliados', '/clientes/aliados', ['PARTNER_MANAGE']],
            [
                'Aliados',
                'Contactos de aliados',
                '/clientes/aliados/contactos',
                ['ALLIANCE_LEAD_VIEW_ALL']
            ],
            [
                'Aliados',
                'Postulaciones',
                '/clientes/aliados/postulaciones',
                ['PARTNER_RESOLVE_APPLICATION']
            ],
            ['Aliados', 'Tipos de aliado', '/clientes/aliados/tipos', ['PARTNER_TYPE_VIEW']],
            ['Aliados', 'Oficios', '/clientes/oficios', ['HOST_TRADE_VIEW_ALL']],
            [
                'Aliados',
                'Moderación de oficios',
                '/clientes/oficios/moderacion',
                ['HOST_TRADE_REVIEW_VIEW_ALL']
            ],
            [
                'Aliados',
                'Usos del beneficio',
                '/clientes/oficios/usos',
                ['HOST_TRADE_USAGE_VIEW_ALL']
            ],
            [
                'Aliados',
                'Categorías de oficios',
                '/clientes/oficios/categorias',
                ['HOST_TRADE_CATEGORY_VIEW']
            ],
            ['Aliados', 'Patrocinadores', '/clientes/patrocinadores', ['POST_SPONSOR_VIEW']],
            ['Aliados', 'Patrocinios', '/clientes/patrocinios', ['SPONSORSHIP_VIEW']]
        ]
    },
    ia: {
        label: 'IA',
        entries: [
            [null, 'Ajustes', '/ia/ajustes', ['AI_SETTINGS_MANAGE']],
            [null, 'Credenciales', '/ia/credenciales', ['AI_SETTINGS_MANAGE']],
            [null, 'Prompts', '/ia/prompts', ['AI_SETTINGS_MANAGE']],
            [null, 'Playground', '/ia/playground', ['AI_SETTINGS_MANAGE']],
            [null, 'Consumo', '/ia/consumo', ['AI_SETTINGS_MANAGE']],
            [null, 'Gasto de WhatsApp', '/ia/gasto-whatsapp', ['AI_SETTINGS_MANAGE']],
            [null, 'Conversaciones', '/ia/conversaciones', ['AI_CONVERSATION_VIEW_ANY']]
        ]
    }
};

/** Sections of the old menu that no longer exist anywhere in the config. */
const RETIRED_SECTIONS = ['inicio', 'editorial', 'marketing', 'comunidad', 'comercial', 'analisis'];

const MENU_ORDER = [
    'pendientes',
    'clientes',
    'catalogo',
    'contenido',
    'comunicacion',
    'ia',
    'plataforma'
];

/** The «Crear ...» entries that left the menu: the + button and the search keep them. */
const CREATE_SCREENS = [
    '/catalogo/alojamientos/new',
    '/catalogo/destinos/new',
    '/catalogo/comer-y-salir/new',
    '/catalogo/experiencias/new',
    '/contenido/blog/new',
    '/contenido/eventos/new',
    '/comunicacion/newsletter/campanas/new',
    '/clientes/usuarios/new'
];

const ROLES = Object.entries(validatedConfig.roles);

/** A link of the menu with the name of its group, `null` when it stands alone. */
interface MenuEntry {
    readonly group: LinkItem['label'] | null;
    readonly link: LinkItem;
}

/** The links of a section with the name of the group that holds each one. */
function linksOf({ sectionId }: { readonly sectionId: string }): MenuEntry[] {
    const sidebarId = validatedConfig.sections[sectionId]?.sidebar ?? '';
    return (validatedConfig.sidebars[sidebarId]?.items ?? []).flatMap((item): MenuEntry[] => {
        if (item.type === 'separator') return [];
        if (item.type === 'link') return [{ group: null, link: item }];
        return item.items
            .filter((child): child is LinkItem => child.type === 'link')
            .map((link) => ({ group: item.label, link }));
    });
}

/** Old names of the entries renamed in Clientes y cobros: the search still finds them. */
const OLD_NAMES = [
    ['Todos los usuarios', '/clientes/usuarios'],
    ['Negocio', '/clientes/resumen'],
    ['Devoluciones propuestas', '/clientes/devoluciones'],
    ['Planes y claves', '/clientes/planes'],
    ['Migrar plan retirado', '/clientes/migracion-de-planes'],
    ['Configuración de cobros', '/clientes/ajustes-de-cobro'],
    ['Tipos de cambio', '/clientes/cotizaciones'],
    ['Grants permanentes', '/clientes/accesos-permanentes'],
    ['Promos para hosts', '/clientes/promociones'],
    ['Partners', '/clientes/aliados'],
    ['Leads de aliados', '/clientes/aliados/contactos'],
    ['Postulaciones de aliados', '/clientes/aliados/postulaciones'],
    ['Tipos de partner', '/clientes/aliados/tipos'],
    ['Proveedores', '/clientes/oficios'],
    ['Moderación de proveedores', '/clientes/oficios/moderacion'],
    ['Categorías de proveedores', '/clientes/oficios/categorias'],
    ['Patrocinadores (entidad)', '/clientes/patrocinadores'],
    ['Patrocinios activos', '/clientes/patrocinios']
] as const;

/** Addresses the search offers to a person with these permissions. */
function offered(userPermissions: readonly PermissionEnum[]) {
    const { screens, actions } = buildNavigationIndex({ config: validatedConfig, userPermissions });
    return {
        screens: screens.filter(({ id }) => !id.startsWith('section:')).map(({ route }) => route),
        actions: actions.map(({ route }) => route)
    };
}

describe.each(Object.entries(FINAL_SECTIONS))('section %s of the menu', (sectionId, expected) => {
    it('has its final name, entries, order and permissions', () => {
        expect(validatedConfig.sections[sectionId]?.label).toBe(expected.label);
        expect(
            linksOf({ sectionId }).map(({ group, link }) => [
                group,
                link.label,
                link.route,
                link.permissions
            ])
        ).toEqual(expected.entries);
    });

    it('is in the menu of every role and opens on one of its own entries', () => {
        for (const [, role] of ROLES) {
            expect(role.mainMenu).toContain(sectionId);
        }
        const section = validatedConfig.sections[sectionId];
        expect(expected.entries.map(([, , route]) => route)).toContain(section?.defaultRoute);
    });

    it.each(expected.entries)('hides %s %s (%s) without its permission', (...entry) => {
        const [, , route, permissions] = entry;
        const link = linksOf({ sectionId }).find((item) => item.link.route === route)?.link;
        expect(link?.onMissing).toBe('hide');
        for (const permission of permissions) {
            expect(offered([PermissionEnum[permission]]).screens).toContain(route);
        }
        const others = Object.values(PermissionEnum).filter(
            (value) => !permissions.some((key) => PermissionEnum[key] === value)
        );
        expect(offered(others).screens).not.toContain(route);
    });
});

describe('the whole menu', () => {
    const menuSections = [...new Set(ROLES.flatMap(([, role]) => role.mainMenu ?? []))];
    const menuRoutes = menuSections.flatMap((sectionId) =>
        linksOf({ sectionId }).map(({ link }) => link.route)
    );

    it('is valid: sections, roles, phone bar and tours', () => {
        const result = AdminIAConfigSchema.safeParse(rawConfig);
        expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    });

    it('shows each screen once', () => {
        expect(menuRoutes.length).toBeGreaterThan(50);
        expect(menuRoutes.filter((route, index) => menuRoutes.indexOf(route) !== index)).toEqual(
            []
        );
    });

    it('has no trace of the retired sections', () => {
        for (const id of RETIRED_SECTIONS) {
            expect(validatedConfig.sections).not.toHaveProperty(id);
            expect(validatedConfig.sidebars).not.toHaveProperty(`${id}Sidebar`);
            expect(Object.keys(validatedConfig.tours)).not.toContain(`admin.${id}`);
            for (const [, role] of ROLES) {
                expect(role.mainMenu).not.toContain(id);
                expect(role.mobile?.bottomNav).not.toContain(id);
            }
        }
    });

    it('orders the seven sections and reserves two slots for search and menu on mobile', () => {
        for (const [, role] of ROLES) {
            expect(role.mainMenu).toEqual(MENU_ORDER);
            expect(role.mobile?.bottomNav).toEqual(['pendientes', 'clientes', 'catalogo']);
        }
    });

    it('keeps every operator queue in Pendientes and metrics in Plataforma', () => {
        expect(linksOf({ sectionId: 'pendientes' }).map(({ link }) => link.route)).toEqual([
            '/pendientes/fotos',
            '/pendientes/resenas',
            '/pendientes/videos',
            '/pendientes',
            '/pendientes/consultas',
            '/pendientes/arreglos',
            '/pendientes/excepciones-de-ubicacion',
            '/pendientes/direcciones-repetidas',
            '/pendientes/vinculos-whatsapp'
        ]);
        expect(
            linksOf({ sectionId: 'plataforma' })
                .filter(({ group }) => group === 'Métricas')
                .map(({ link }) => link.route)
        ).toEqual([
            '/plataforma/metricas/uso',
            '/plataforma/metricas/vistas',
            '/plataforma/metricas/diagnostico',
            '/plataforma/estadisticas-publicas',
            '/plataforma/estadisticas-publicas/enlaces'
        ]);
    });

    it('puts Calendarios in Operación with the calendar API permission', () => {
        expect(linksOf({ sectionId: 'plataforma' })).toContainEqual(
            expect.objectContaining({
                group: 'Operación',
                link: expect.objectContaining({
                    label: 'Calendarios',
                    route: '/plataforma/calendarios',
                    permissions: ['ACCOMMODATION_UPDATE_ANY']
                })
            })
        );
    });

    it('shows Errores under Operación', () => {
        expect(linksOf({ sectionId: 'plataforma' })).toContainEqual(
            expect.objectContaining({
                group: 'Operación',
                link: expect.objectContaining({ route: '/plataforma/errores', label: 'Errores' })
            })
        );
    });

    it('puts Corridas immediately after Tareas with the cron API permission', () => {
        const links = linksOf({ sectionId: 'plataforma' }).filter(
            ({ group }) => group === 'Operación'
        );
        const tasks = links.findIndex(({ link }) => link.route === '/plataforma/tareas');
        expect(tasks).toBeGreaterThanOrEqual(0);
        expect(links[tasks + 1]?.link).toMatchObject({
            label: 'Corridas',
            route: '/plataforma/corridas',
            permissions: ['SYSTEM_MAINTENANCE_MODE']
        });
    });

    it('gives emails the name each screen has in the menu', () => {
        const names = menuSections.flatMap((sectionId) =>
            linksOf({ sectionId }).map(
                ({ link }) => `${validatedConfig.sections[sectionId]?.label} → ${link.label}`
            )
        );
        for (const { menuPath } of Object.values(ADMIN_PANEL_PATHS)) {
            expect(names).toContain(menuPath);
        }
    });

    it('opens a section on the first entry the person can use', () => {
        const section = validatedConfig.sections.ia;
        const items = validatedConfig.sidebars.iaSidebar?.items ?? [];
        if (!section) throw new Error('the IA section is missing');
        const landing = (userPermissions: readonly PermissionEnum[]) =>
            resolveSectionLanding({ section, items, userPermissions });
        expect(landing([PermissionEnum.AI_SETTINGS_MANAGE])).toBe('/ia/ajustes');
        expect(landing([PermissionEnum.AI_CONVERSATION_VIEW_ANY])).toBe('/ia/conversaciones');
    });

    it.each(OLD_NAMES)('finds «%s» by its old name', (name, route) => {
        const { screens } = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: Object.values(PermissionEnum)
        });
        const found = screens.filter((entry) => matchesQuery(entry, normalizeSearchText(name)));
        expect(found.map((entry) => entry.route)).toContain(route);
    });

    it('offers creating a record from the + button and the search, not from the menu', () => {
        const { actions } = offered(Object.values(PermissionEnum));
        expect(actions).toEqual(expect.arrayContaining(CREATE_SCREENS));
        expect(menuRoutes.filter((route) => CREATE_SCREENS.includes(route))).toEqual([]);
    });
});
