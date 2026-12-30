import type { z } from 'zod';
import type { ToursRecordSchema } from './tour.schema';

/** Welcome tours for the two admin panel roles. */
export const welcomeTours = {
    // =========================================================================
    // ADMIN welcome tour
    // =========================================================================

    /**
     * Welcome tour for ADMIN role.
     *
     * Guides the admin through: greeting → sections (main menu) →
     * dashboard cards (entities / crons / system-health / moderation) →
     * quick-create + search → help / replay hint.
     */
    'admin.welcome': {
        id: 'admin.welcome',
        roles: ['ADMIN'],
        kind: 'welcome',
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: true,
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: '¡Bienvenido al panel de administración!',
                body: 'Desde acá gestionás la plataforma Hospeda. En unos pasos te presentamos las secciones principales para que te orientes rápido.'
            },
            {
                id: 'main-nav',
                target: 'data-tour:main-menu',
                title: 'Las secciones del panel',
                body: 'Cada sección del menú agrupa las pantallas relacionadas. Sólo ves las secciones y las pantallas que podés usar.',
                side: 'bottom'
            },
            {
                id: 'dashboard-region',
                target: 'data-tour:dashboard-region',
                title: 'Tablero de operaciones',
                body: 'Acá ves el estado de las entidades del catálogo y las tareas de moderación pendientes.',
                side: 'top'
            },
            {
                id: 'quick-create',
                target: 'data-tour:quick-create',
                title: 'Creación rápida (+)',
                body: 'Creá alojamientos, posts, eventos y más con un solo clic desde cualquier pantalla del panel.',
                side: 'bottom'
            },
            {
                id: 'command-palette',
                target: 'data-tour:command-palette',
                title: 'Búsqueda global (Cmd+K)',
                body: 'Encontrá cualquier entidad, usuario o sección del panel al instante. Indispensable cuando gestionás grandes volúmenes de datos.',
                side: 'bottom'
            },
            {
                id: 'notifications',
                target: 'data-tour:notifications',
                title: 'Centro de notificaciones',
                body: 'Aquí recibís alertas sobre publicaciones nuevas, solicitudes de moderación y eventos importantes de la plataforma.',
                side: 'bottom'
            },
            {
                id: 'help-replay',
                target: 'center',
                title: '¿Necesitás repasar esta guía?',
                body: 'Podés volver a verla desde "Ver guía" en el menú de tu avatar. Cada sección también tiene su propia guía contextual.'
            }
        ]
    },

    // =========================================================================
    // SUPER_ADMIN welcome tour
    // =========================================================================

    /**
     * Welcome tour for SUPER_ADMIN role.
     *
     * Extends the admin welcome with super-specific content:
     * greeting → 7 sections → base dashboard cards + Audit Logs + Billing stats →
     * help / replay hint.
     */
    'superAdmin.welcome': {
        id: 'superAdmin.welcome',
        roles: ['SUPER_ADMIN'],
        kind: 'welcome',
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: true,
        steps: [
            {
                id: 'greeting',
                target: 'center',
                title: '¡Bienvenido, super administrador!',
                body: 'Tenés acceso completo a la plataforma Hospeda, incluyendo secciones exclusivas como Auditoría y estadísticas de facturación global.'
            },
            {
                id: 'main-nav',
                target: 'data-tour:main-menu',
                title: 'Acceso completo a todas las secciones',
                body: 'Como super administrador podés acceder a todas las secciones del panel, incluidas las configuraciones críticas y las herramientas de auditoría.',
                side: 'bottom'
            },
            {
                id: 'dashboard-region',
                target: 'data-tour:dashboard-region',
                title: 'Tablero con visión global',
                body: 'Además de las métricas operativas, tenés acceso a los registros de auditoría y a las estadísticas de facturación de toda la plataforma.',
                side: 'top'
            },
            {
                id: 'quick-create',
                target: 'data-tour:quick-create',
                title: 'Creación rápida (+)',
                body: 'Creá cualquier tipo de entidad con un solo clic. Como super admin, el menú incluye opciones de gestión avanzada.',
                side: 'bottom'
            },
            {
                id: 'command-palette',
                target: 'data-tour:command-palette',
                title: 'Búsqueda global (Cmd+K)',
                body: 'Acceso instantáneo a cualquier entidad, usuario, configuración o sección. Esencial para la gestión eficiente de la plataforma.',
                side: 'bottom'
            },
            {
                id: 'notifications',
                target: 'data-tour:notifications',
                title: 'Notificaciones de plataforma',
                body: 'Recibís alertas sobre eventos críticos del sistema, solicitudes de escalamiento y cambios en la configuración de la plataforma.',
                side: 'bottom'
            },
            {
                id: 'help-replay',
                target: 'center',
                title: '¿Querés repasar esta guía?',
                body: 'Podés volver a verla desde "Ver guía" en el menú de tu avatar. También hay guías específicas en las secciones de Plataforma y Análisis.'
            }
        ]
    }
} satisfies z.input<typeof ToursRecordSchema>;
