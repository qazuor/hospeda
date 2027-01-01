import type { SidebarInput } from './sidebar-input';

/**
 * Clientes y cobros: people, charging, plans, benefits and allies (HOS-4180).
 */
export const clientesSidebar: SidebarInput = {
    items: [
        {
            type: 'group',
            id: 'personas',
            label: 'Personas',
            icon: 'UsersManagementIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'todos-usuarios',
                    label: 'Usuarios',
                    icon: 'UsersManagementIcon',
                    route: '/clientes/usuarios',
                    permissions: ['USER_READ_ALL'],
                    onMissing: 'hide',
                    aliases: ['Todos los usuarios']
                }
            ]
        },
        {
            type: 'group',
            id: 'cobros',
            label: 'Cobros',
            icon: 'CreditCardIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'analytics-business',
                    label: 'Resumen del negocio',
                    icon: 'StatisticsIcon',
                    route: '/clientes/resumen',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide',
                    aliases: ['Negocio']
                },
                {
                    type: 'link',
                    id: 'subscribers',
                    label: 'Suscriptores',
                    icon: 'ListIcon',
                    route: '/clientes/suscriptores',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'charges',
                    label: 'Cobros',
                    icon: 'CreditCardIcon',
                    route: '/clientes/cobros',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'trials',
                    label: 'Pruebas',
                    icon: 'ListIcon',
                    route: '/clientes/pruebas',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'unpaid',
                    label: 'Impagos y pagos manuales',
                    icon: 'CreditCardIcon',
                    route: '/clientes/pagos-manuales',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'subscriptions',
                    label: 'Suscripciones',
                    icon: 'ListIcon',
                    route: '/clientes/suscripciones',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'billing-agreements',
                    label: 'Acuerdos',
                    icon: 'FileTextIcon',
                    route: '/clientes/acuerdos',
                    permissions: ['BILLING_MANAGE_AGREEMENTS'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'commercial-proposals',
                    label: 'Propuestas',
                    icon: 'FileTextIcon',
                    route: '/clientes/propuestas',
                    permissions: ['COMMERCIAL_PROPOSAL_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'reconciliation-marks',
                    label: 'Conciliación',
                    icon: 'DollarSignIcon',
                    route: '/clientes/conciliacion',
                    permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'proposed-refunds',
                    label: 'Devoluciones',
                    icon: 'DollarSignIcon',
                    route: '/clientes/devoluciones',
                    permissions: ['BILLING_REFUND'],
                    onMissing: 'hide',
                    aliases: ['Devoluciones propuestas']
                }
            ]
        },
        {
            type: 'group',
            id: 'planes',
            label: 'Planes',
            icon: 'PriceIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'plan-catalog',
                    label: 'Planes',
                    icon: 'PriceIcon',
                    route: '/clientes/planes',
                    permissions: ['MAINTENANCE_MODE_WRITE'],
                    onMissing: 'hide',
                    aliases: ['Planes y claves']
                },
                {
                    type: 'link',
                    id: 'addon-catalog',
                    label: 'Complementos',
                    icon: 'SettingsIcon',
                    route: '/clientes/complementos',
                    permissions: ['BILLING_PUBLISH_ADDON_VERSION'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'plan-migration',
                    label: 'Migración de planes',
                    icon: 'RefreshIcon',
                    route: '/clientes/migracion-de-planes',
                    permissions: ['BILLING_MIGRATE_PLAN'],
                    onMissing: 'hide',
                    aliases: ['Migrar plan retirado']
                },
                {
                    type: 'link',
                    id: 'deadlines',
                    label: 'Plazos',
                    icon: 'ClockIcon',
                    route: '/clientes/plazos',
                    permissions: ['MAINTENANCE_MODE_WRITE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'billing-settings',
                    label: 'Ajustes de cobro',
                    icon: 'SettingsIcon',
                    route: '/clientes/ajustes-de-cobro',
                    permissions: ['BILLING_SETTINGS_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Configuración de cobros']
                },
                {
                    type: 'link',
                    id: 'exchange-rates',
                    label: 'Cotizaciones',
                    icon: 'DollarSignIcon',
                    route: '/clientes/cotizaciones',
                    permissions: ['EXCHANGE_RATE_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Tipos de cambio']
                }
            ]
        },
        {
            type: 'group',
            id: 'beneficios',
            label: 'Beneficios',
            icon: 'OffersIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'permanent-grants',
                    label: 'Accesos permanentes',
                    icon: 'DollarSignIcon',
                    route: '/clientes/accesos-permanentes',
                    permissions: ['BILLING_GRANT_COMPLIMENTARY'],
                    onMissing: 'hide',
                    aliases: ['Grants permanentes']
                },
                {
                    type: 'link',
                    id: 'promo-codes',
                    label: 'Códigos promocionales',
                    icon: 'CouponsIcon',
                    route: '/clientes/codigos-promocionales',
                    permissions: ['BILLING_MANAGE_PROMO_CODES'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'owner-promotions',
                    label: 'Promociones',
                    icon: 'OffersIcon',
                    route: '/clientes/promociones',
                    permissions: ['OWNER_PROMOTION_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Promos para hosts']
                },
                {
                    type: 'link',
                    id: 'referrals',
                    label: 'Referidos',
                    icon: 'UsersIcon',
                    route: '/clientes/referidos',
                    permissions: ['BILLING_MANAGE_REFERRALS'],
                    onMissing: 'hide'
                }
            ]
        },
        {
            type: 'group',
            id: 'aliados',
            label: 'Aliados',
            icon: 'PostSponsorshipIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'partners',
                    label: 'Aliados',
                    icon: 'UsersManagementIcon',
                    route: '/clientes/aliados',
                    permissions: ['PARTNER_MANAGE'],
                    onMissing: 'hide',
                    aliases: ['Partners']
                },
                {
                    type: 'link',
                    id: 'alliance-leads',
                    label: 'Contactos de aliados',
                    icon: 'MailIcon',
                    route: '/clientes/aliados/contactos',
                    permissions: ['ALLIANCE_LEAD_VIEW_ALL'],
                    onMissing: 'hide',
                    aliases: ['Leads de aliados']
                },
                {
                    type: 'link',
                    id: 'partner-applications',
                    label: 'Postulaciones',
                    icon: 'MailIcon',
                    route: '/clientes/aliados/postulaciones',
                    permissions: ['PARTNER_RESOLVE_APPLICATION'],
                    onMissing: 'hide',
                    aliases: ['Postulaciones de aliados']
                },
                {
                    type: 'link',
                    id: 'partner-types',
                    label: 'Tipos de aliado',
                    icon: 'ListIcon',
                    route: '/clientes/aliados/tipos',
                    permissions: ['PARTNER_TYPE_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Tipos de partner']
                },
                {
                    type: 'link',
                    id: 'host-trades',
                    label: 'Oficios',
                    icon: 'OffersIcon',
                    route: '/clientes/oficios',
                    permissions: ['HOST_TRADE_VIEW_ALL'],
                    onMissing: 'hide',
                    aliases: ['Proveedores']
                },
                {
                    type: 'link',
                    id: 'host-trade-moderation',
                    label: 'Moderación de oficios',
                    icon: 'ShieldIcon',
                    route: '/clientes/oficios/moderacion',
                    permissions: ['HOST_TRADE_REVIEW_VIEW_ALL'],
                    onMissing: 'hide',
                    aliases: ['Moderación de proveedores']
                },
                {
                    type: 'link',
                    id: 'host-trade-usages',
                    label: 'Usos del beneficio',
                    icon: 'OffersIcon',
                    route: '/clientes/oficios/usos',
                    permissions: ['HOST_TRADE_USAGE_VIEW_ALL'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'host-trade-categories',
                    label: 'Categorías de oficios',
                    icon: 'ListIcon',
                    route: '/clientes/oficios/categorias',
                    permissions: ['HOST_TRADE_CATEGORY_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Categorías de proveedores']
                },
                {
                    type: 'link',
                    id: 'sponsors',
                    label: 'Patrocinadores',
                    icon: 'PostSponsorIcon',
                    route: '/clientes/patrocinadores',
                    permissions: ['POST_SPONSOR_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Patrocinadores (entidad)', 'Sponsors']
                },
                {
                    type: 'link',
                    id: 'sponsorships-list',
                    label: 'Patrocinios',
                    icon: 'PostSponsorshipIcon',
                    route: '/clientes/patrocinios',
                    permissions: ['SPONSORSHIP_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Patrocinios activos']
                }
            ]
        }
    ]
};
