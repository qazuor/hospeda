/**
 * @file entity-paths.ts
 * @description The addresses of the panel sections, in one place (HOS-4249).
 *
 * Data only. Each value is the `to` of a route that exists today, so a typed `Link` accepts it
 * and a wrong one does not compile. To move a section, change its constant and its folder.
 * API paths and web links do not belong here.
 */

import type { EntityRefType } from '@repo/schemas';

/** The list address of each section plus its detail, edit, create or action pages; a section without one omits it. */
export const ADMIN_ROUTES = {
    accommodations: {
        list: '/catalogo/alojamientos',
        detail: '/catalogo/alojamientos/$id',
        edit: '/catalogo/alojamientos/$id/edit',
        create: '/catalogo/alojamientos/new'
    },
    accountProfile: {
        list: '/cuenta/perfil'
    },
    agreements: {
        create: '/clientes/acuerdos/nuevo',
        list: '/clientes/acuerdos',
        detail: '/clientes/acuerdos/$agreementId',
        replace: '/clientes/acuerdos/$agreementId/reemplazar',
        settings: '/clientes/acuerdos/ajustes'
    },
    aiConversations: {
        list: '/ia/conversaciones',
        detail: '/ia/conversaciones/$id'
    },
    amenities: {
        list: '/catalogo/amenidades',
        detail: '/catalogo/amenidades/$id',
        edit: '/catalogo/amenidades/$id/edit',
        create: '/catalogo/amenidades/new'
    },
    appLogs: {
        list: '/plataforma/logs'
    },
    sentryIssues: {
        list: '/plataforma/errores'
    },
    attractions: {
        list: '/catalogo/atracciones',
        detail: '/catalogo/atracciones/$id',
        edit: '/catalogo/atracciones/$id/edit',
        create: '/catalogo/atracciones/new'
    },
    auditLogs: {
        list: '/plataforma/auditoria'
    },
    comments: {
        list: '/contenido/comentarios'
    },
    conversations: {
        list: '/pendientes/consultas',
        detail: '/pendientes/consultas/$id'
    },
    cronJobs: {
        list: '/plataforma/tareas'
    },
    destinations: {
        list: '/catalogo/destinos',
        detail: '/catalogo/destinos/$id',
        create: '/catalogo/destinos/new'
    },
    directEmails: {
        list: '/comunicacion/correos',
        detail: '/comunicacion/correos/$messageId',
        create: '/comunicacion/correos/new'
    },
    eventLocations: {
        list: '/contenido/lugares',
        detail: '/contenido/lugares/$id',
        edit: '/contenido/lugares/$id/edit',
        create: '/contenido/lugares/new'
    },
    eventOrganizers: {
        list: '/contenido/organizadores',
        detail: '/contenido/organizadores/$id',
        edit: '/contenido/organizadores/$id/edit',
        create: '/contenido/organizadores/new'
    },
    events: {
        list: '/contenido/eventos',
        detail: '/contenido/eventos/$id',
        edit: '/contenido/eventos/$id/edit',
        create: '/contenido/eventos/new'
    },
    experiences: {
        list: '/catalogo/experiencias',
        detail: '/catalogo/experiencias/$id',
        edit: '/catalogo/experiencias/$id/edit',
        create: '/catalogo/experiencias/new'
    },
    features: {
        list: '/catalogo/caracteristicas',
        detail: '/catalogo/caracteristicas/$id',
        edit: '/catalogo/caracteristicas/$id/edit',
        create: '/catalogo/caracteristicas/new'
    },
    hostTrades: {
        list: '/clientes/oficios',
        detail: '/clientes/oficios/$id',
        edit: '/clientes/oficios/$id/edit',
        create: '/clientes/oficios/new'
    },
    allianceLeads: { list: '/clientes/aliados/contactos' },
    integrations: {
        list: '/plataforma/integraciones',
        detail: '/plataforma/integraciones/$id'
    },
    internalTags: {
        list: '/contenido/etiquetas/internas',
        edit: '/contenido/etiquetas/internas/$id/edit',
        create: '/contenido/etiquetas/internas/new'
    },
    mcpActivity: {
        list: '/plataforma/actividad-mcp'
    },
    moderationTerms: {
        list: '/plataforma/moderacion/terminos',
        create: '/plataforma/moderacion/terminos/new'
    },
    moderationThresholds: {
        list: '/plataforma/moderacion/umbrales'
    },
    newsletterCampaigns: {
        list: '/comunicacion/newsletter/campanas',
        detail: '/comunicacion/newsletter/campanas/$campaignId',
        create: '/comunicacion/newsletter/campanas/new'
    },
    newsletterSchedules: {
        list: '/comunicacion/newsletter/recurrentes',
        detail: '/comunicacion/newsletter/recurrentes/$scheduleId',
        create: '/comunicacion/newsletter/recurrentes/new'
    },
    ownerPromotions: {
        list: '/clientes/promociones'
    },
    permanentGrants: {
        list: '/clientes/accesos-permanentes'
    },
    partnerApplications: { list: '/clientes/aliados/postulaciones' },
    partners: {
        list: '/clientes/aliados',
        detail: '/clientes/aliados/$id',
        create: '/clientes/aliados/new'
    },
    planMigration: {
        list: '/clientes/migracion-de-planes'
    },
    pointsOfInterest: {
        list: '/catalogo/puntos-de-interes',
        detail: '/catalogo/puntos-de-interes/$id',
        edit: '/catalogo/puntos-de-interes/$id/edit',
        create: '/catalogo/puntos-de-interes/new'
    },
    posts: {
        list: '/contenido/blog',
        detail: '/contenido/blog/$id',
        edit: '/contenido/blog/$id/edit',
        create: '/contenido/blog/new'
    },
    postTags: {
        list: '/contenido/etiquetas/blog',
        edit: '/contenido/etiquetas/blog/$id/edit',
        create: '/contenido/etiquetas/blog/new'
    },
    promoCodes: {
        list: '/clientes/codigos-promocionales'
    },
    proposals: {
        list: '/clientes/propuestas',
        detail: '/clientes/propuestas/$id',
        convert: '/clientes/propuestas/$id/convert',
        settings: '/clientes/propuestas/ajustes'
    },
    publicStats: {
        list: '/plataforma/estadisticas-publicas'
    },
    qrCodes: {
        list: '/contenido/codigos-qr',
        detail: '/contenido/codigos-qr/$id',
        edit: '/contenido/codigos-qr/$id/edit',
        create: '/contenido/codigos-qr/new'
    },
    proposedRefunds: {
        list: '/clientes/devoluciones'
    },
    reconciliation: {
        list: '/clientes/conciliacion'
    },
    securityLogs: {
        list: '/plataforma/seguridad'
    },
    seoConfiguration: {
        list: '/plataforma/seo'
    },
    signin: {
        list: '/auth/signin'
    },
    sponsors: {
        list: '/clientes/patrocinadores',
        detail: '/clientes/patrocinadores/$id',
        edit: '/clientes/patrocinadores/$id/edit',
        create: '/clientes/patrocinadores/new'
    },
    subscribers: { list: '/clientes/suscriptores' },
    charges: { list: '/clientes/cobros' },
    trials: { list: '/clientes/pruebas' },
    unpaid: { list: '/clientes/pagos-manuales' },
    businessSummary: { list: '/clientes/resumen' },
    outgoingMail: { list: '/comunicacion/correo-saliente' },
    calendarConnections: { list: '/plataforma/calendarios' },
    cronRuns: { list: '/plataforma/corridas' },
    subscriptions: {
        list: '/clientes/suscripciones',
        detail: '/clientes/suscripciones/$subscriptionId',
        cancellation: '/clientes/suscripciones/$subscriptionId/cancellation',
        courtesy: '/clientes/suscripciones/$subscriptionId/courtesy',
        pause: '/clientes/suscripciones/$subscriptionId/pause',
        planChange: '/clientes/suscripciones/$subscriptionId/plan-change',
        refunds: '/clientes/suscripciones/$subscriptionId/refunds',
        revocation: '/clientes/suscripciones/$subscriptionId/revocation'
    },
    systemTags: {
        list: '/contenido/etiquetas/sistema',
        create: '/contenido/etiquetas/sistema/new'
    },
    usageAnalytics: {
        list: '/plataforma/metricas/uso'
    },
    userModerationTags: {
        list: '/contenido/etiquetas/usuarios'
    },
    users: {
        list: '/clientes/usuarios',
        detail: '/clientes/usuarios/$id',
        edit: '/clientes/usuarios/$id/edit',
        create: '/clientes/usuarios/new'
    },
    venues: {
        list: '/catalogo/comer-y-salir',
        detail: '/catalogo/comer-y-salir/$id',
        edit: '/catalogo/comer-y-salir/$id/edit',
        create: '/catalogo/comer-y-salir/new'
    },
    fixRequests: { list: '/pendientes/arreglos' },
    locationDuplicates: { list: '/pendientes/direcciones-repetidas' },
    locationExceptionRequests: { list: '/pendientes/excepciones-de-ubicacion' },
    whatsappLinkReviews: { list: '/pendientes/vinculos-whatsapp' },
    whatsappSpend: {
        list: '/ia/gasto-whatsapp'
    }
} as const;

/**
 * The page each type of entity reference opens, or `null` when it has none of its own (HOS-4574).
 * Exhaustive on purpose: a new `EntityRefType` does not compile until its page is decided here.
 * A payment or an add-on opens the subscription it belongs to.
 */
export const ENTITY_REF_ROUTES = {
    accommodation: ADMIN_ROUTES.accommodations.detail,
    experience: ADMIN_ROUTES.experiences.detail,
    venue: ADMIN_ROUTES.venues.detail,
    destination: ADMIN_ROUTES.destinations.detail,
    event: ADMIN_ROUTES.events.detail,
    post: ADMIN_ROUTES.posts.detail,
    user: ADMIN_ROUTES.users.detail,
    hostTrade: ADMIN_ROUTES.hostTrades.detail,
    partner: ADMIN_ROUTES.partners.detail,
    subscription: ADMIN_ROUTES.subscriptions.detail,
    addonInstance: ADMIN_ROUTES.subscriptions.detail,
    payment: ADMIN_ROUTES.subscriptions.detail,
    manualPayment: ADMIN_ROUTES.subscriptions.detail,
    refund: null,
    plan: null
} as const satisfies Record<EntityRefType, string | null>;
