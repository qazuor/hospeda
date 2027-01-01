import type { z } from 'zod';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { ToursRecordSchema } from './tour.schema';
import { welcomeTours } from './welcome-tours';

/** Guided tour catalog for ADMIN and SUPER_ADMIN (SPEC-174). */
export const tours = {
    ...welcomeTours,

    // =========================================================================
    // ADMIN + SUPER_ADMIN shared contextual mini-tours (D14)
    // =========================================================================

    /**
     * Contextual tour for ADMIN and SUPER_ADMIN — Catálogo (/catalogo/alojamientos).
     *
     * Teaches catalog management: accommodations, destinations, attractions, amenities.
     */
    'admin.catalogo': {
        id: 'admin.catalogo',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.accommodations.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: 'Catálogo de la plataforma',
                body: 'Esta sección centraliza la gestión del catálogo: alojamientos, destinos, atracciones y amenities. Todos los hosts publican aquí sus propiedades para que aparezcan en el sitio público.'
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: 'Subsecciones del catálogo',
                body: 'El menú de la izquierda te da acceso a alojamientos, comer y salir, experiencias, destinos, atracciones, puntos de interés, amenidades y características. Cada uno tiene su propio listado con filtros.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: 'Moderación de alojamientos',
                body: 'Los alojamientos enviados por los hosts pasan por un flujo de revisión. Podés aprobar, rechazar o solicitar cambios directamente desde el listado o el detalle de cada uno.'
            }
        ]
    },

    /** Contextual tour for ADMIN and SUPER_ADMIN: Contenido (/contenido/blog). */
    'admin.contenido': {
        id: 'admin.contenido',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.posts.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: 'Contenido de la plataforma',
                body: 'Desde acá supervisás lo que publica Hospeda: el blog, los eventos con sus lugares y organizadores, los comentarios, los códigos QR y las etiquetas.'
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: 'Pantallas de Contenido',
                body: 'El menú de la izquierda lleva a cada listado. Para crear una nota o un evento usá el botón + o el buscador.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: 'Revisá el contenido antes de publicar',
                body: 'Podés editar o despublicar cualquier contenido. Revisá los borradores antes de publicarlos.'
            }
        ]
    },

    /**
     * Contextual tour for ADMIN + SUPER_ADMIN: Clientes y cobros (/clientes/usuarios).
     */
    'admin.clientes': {
        id: 'admin.clientes',
        roles: ['ADMIN', 'SUPER_ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.users.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: 'Clientes y cobros',
                body: 'Desde acá gestionás a las personas y a los aliados de la plataforma, y lo que tu permiso habilite de cobros, planes y beneficios.'
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: 'Grupos de la sección',
                body: 'El menú de la izquierda agrupa las pantallas en Personas, Cobros, Planes, Beneficios y Aliados. Sólo ves los grupos que podés usar.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: 'Empezá por la persona',
                body: 'Desde la ficha de cada persona ves sus roles, sus publicaciones y sus datos.'
            }
        ]
    },

    /**
     * Contextual tour for ADMIN only — Plataforma (/plataforma/auditoria).
     *
     * Teaches about cache, moderation and the audit logs.
     * SUPER_ADMIN gets the superAdmin.plataforma variant instead.
     */
    'admin.plataforma': {
        id: 'admin.plataforma',
        roles: ['ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.auditLogs.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: 'Operación de la plataforma',
                body: 'Desde acá ves la operación de la plataforma: la caché del sitio, la moderación de contenido y los registros de auditoría y seguridad.'
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: 'Subsecciones de Plataforma',
                body: 'El menú de la izquierda agrupa esas pantallas. Sólo ves las que tu permiso habilita.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: 'Cambios con impacto en producción',
                body: 'Los cambios de configuración de caché afectan directamente al sitio público. Confirmá siempre antes de guardar y revisá los logs si algo no se comporta como esperás.'
            }
        ]
    },

    // =========================================================================
    // SUPER_ADMIN-only contextual mini-tours (D14 — super-specific variants)
    // =========================================================================

    /**
     * Contextual tour for SUPER_ADMIN only — Plataforma (/plataforma/auditoria).
     *
     * Same route as admin.plataforma but with super-specific content including
     * super-only subsections (critical configuration, audit).
     */
    'superAdmin.plataforma': {
        id: 'superAdmin.plataforma',
        roles: ['SUPER_ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.auditLogs.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: 'Configuración avanzada de plataforma',
                body: 'Como super administrador tenés acceso a todas las secciones de configuración, incluidas las herramientas críticas de sistema y los registros de auditoría que no están disponibles para los administradores estándar.'
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: 'Acceso completo — incluye subsecciones super',
                body: 'Además de SEO, caché y logs, en el sidebar vas a ver las subsecciones exclusivas de super admin: Configuración crítica (ajustes de infraestructura) y Auditoría (log global de acciones del sistema).',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: 'Actuá con cuidado en configuración crítica',
                body: 'Los cambios en la sección de Configuración crítica afectan la infraestructura de la plataforma en producción. Revisá el registro de Auditoría para rastrear cualquier cambio realizado por el equipo.'
            }
        ]
    }
} satisfies z.input<typeof ToursRecordSchema>;
