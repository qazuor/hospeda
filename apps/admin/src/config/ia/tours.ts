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
     * Contextual tour for ADMIN and SUPER_ADMIN — Catálogo (/accommodations).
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
                title: {
                    es: 'Catálogo de la plataforma',
                    en: 'Platform catalog',
                    pt: 'Catálogo da plataforma'
                },
                body: {
                    es: 'Esta sección centraliza la gestión del catálogo: alojamientos, destinos, atracciones y amenities. Todos los hosts publican aquí sus propiedades para que aparezcan en el sitio público.',
                    en: 'This section centralizes catalog management: accommodations, destinations, attractions and amenities. All hosts publish their properties here to appear on the public site.',
                    pt: 'Esta seção centraliza a gestão do catálogo: hospedagens, destinos, atrações e amenities. Todos os anfitriões publicam suas propriedades aqui para aparecerem no site público.'
                }
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: {
                    es: 'Subsecciones del catálogo',
                    en: 'Catalog subsections',
                    pt: 'Subseções do catálogo'
                },
                body: 'El menú de la izquierda te da acceso a alojamientos, comer y salir, experiencias, destinos, atracciones, puntos de interés, amenidades y características. Cada uno tiene su propio listado con filtros.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Moderación de alojamientos',
                    en: 'Accommodation moderation',
                    pt: 'Moderação de hospedagens'
                },
                body: {
                    es: 'Los alojamientos enviados por los hosts pasan por un flujo de revisión. Podés aprobar, rechazar o solicitar cambios directamente desde el listado o el detalle de cada uno.',
                    en: 'Accommodations submitted by hosts go through a review flow. You can approve, reject or request changes directly from the list or the detail of each one.',
                    pt: 'As hospedagens enviadas pelos anfitriões passam por um fluxo de revisão. Você pode aprovar, rejeitar ou solicitar alterações diretamente da lista ou do detalhe de cada uma.'
                }
            }
        ]
    },

    /** Contextual tour for ADMIN and SUPER_ADMIN: Contenido (/posts). */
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
     * Contextual tour for ADMIN and SUPER_ADMIN — Comunidad (/access/users).
     *
     * Teaches about users, conversations, roles/permissions and moderation.
     */
    'admin.comunidad': {
        id: 'admin.comunidad',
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
                title: {
                    es: 'Gestión de la comunidad',
                    en: 'Community management',
                    pt: 'Gestão da comunidade'
                },
                body: {
                    es: 'Acá gestionás toda la comunidad de la plataforma: usuarios, conversaciones entre huéspedes y anfitriones, roles y permisos, y las tareas de moderación pendientes.',
                    en: 'Here you manage the entire platform community: users, conversations between guests and hosts, roles and permissions, and pending moderation tasks.',
                    pt: 'Aqui você gerencia toda a comunidade da plataforma: usuários, conversas entre hóspedes e anfitriões, funções e permissões, e as tarefas de moderação pendentes.'
                }
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: {
                    es: 'Subsecciones de Comunidad',
                    en: 'Community subsections',
                    pt: 'Subseções de Comunidade'
                },
                body: {
                    es: 'El sidebar incluye la lista de usuarios, conversaciones, roles y permisos, y moderación. Desde Usuarios podés cambiar el rol de un miembro o desactivar su cuenta.',
                    en: "The sidebar includes the user list, conversations, roles and permissions, and moderation. From Users you can change a member's role or deactivate their account.",
                    pt: 'A barra lateral inclui a lista de usuários, conversas, funções e permissões, e moderação. Em Usuários você pode alterar a função de um membro ou desativar sua conta.'
                },
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Moderación proactiva',
                    en: 'Proactive moderation',
                    pt: 'Moderação proativa'
                },
                body: {
                    es: 'Las tareas de moderación pendientes aparecen en tu dashboard. Revisalas regularmente para mantener la calidad del contenido y la confianza de la comunidad.',
                    en: 'Pending moderation tasks appear on your dashboard. Review them regularly to maintain content quality and community trust.',
                    pt: 'As tarefas de moderação pendentes aparecem no seu dashboard. Revise-as regularmente para manter a qualidade do conteúdo e a confiança da comunidade.'
                }
            }
        ]
    },

    // =========================================================================
    // ADMIN-only contextual mini-tours (D14 — admin.plataforma / admin.analisis)
    // =========================================================================

    /**
     * Contextual tour for ADMIN only — Plataforma (/platform/ops/audit-logs).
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
                title: {
                    es: 'Subsecciones de Plataforma',
                    en: 'Platform subsections',
                    pt: 'Subseções de Plataforma'
                },
                body: 'El menú de la izquierda agrupa esas pantallas. Sólo ves las que tu permiso habilita.',
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Cambios con impacto en producción',
                    en: 'Changes with production impact',
                    pt: 'Alterações com impacto em produção'
                },
                body: {
                    es: 'Los cambios de configuración de caché afectan directamente al sitio público. Confirmá siempre antes de guardar y revisá los logs si algo no se comporta como esperás.',
                    en: 'Cache configuration changes directly affect the public site. Always confirm before saving and check the logs if something does not behave as expected.',
                    pt: 'As alterações de configuração de cache afetam diretamente o site público. Confirme sempre antes de salvar e verifique os logs se algo não se comportar como esperado.'
                }
            }
        ]
    },

    /**
     * Contextual tour for ADMIN only — Análisis (/analytics/usage).
     *
     * Teaches about business, usage and SEO analytics.
     * SUPER_ADMIN gets the superAdmin.analisis variant instead.
     */
    'admin.analisis': {
        id: 'admin.analisis',
        roles: ['ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.usageAnalytics.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: {
                    es: 'Análisis del negocio',
                    en: 'Business analytics',
                    pt: 'Análise do negócio'
                },
                body: {
                    es: 'Acá tenés una vista completa del rendimiento de la plataforma: métricas de uso, analítica de contenido, posicionamiento SEO y comportamiento de los usuarios.',
                    en: 'Here you have a complete view of platform performance: usage metrics, content analytics, SEO positioning and user behavior.',
                    pt: 'Aqui você tem uma visão completa do desempenho da plataforma: métricas de uso, análise de conteúdo, posicionamento SEO e comportamento dos usuários.'
                }
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: {
                    es: 'Distintas perspectivas de análisis',
                    en: 'Different analytics perspectives',
                    pt: 'Diferentes perspectivas de análise'
                },
                body: {
                    es: 'El sidebar te permite navegar entre las vistas de negocio (KPIs generales), uso (actividad de usuarios), contenido (métricas editoriales) y SEO (tráfico orgánico).',
                    en: 'The sidebar lets you navigate between the business view (general KPIs), usage (user activity), content (editorial metrics) and SEO (organic traffic).',
                    pt: 'A barra lateral permite navegar entre as visualizações de negócio (KPIs gerais), uso (atividade de usuários), conteúdo (métricas editoriais) e SEO (tráfego orgânico).'
                },
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Tomá decisiones basadas en datos',
                    en: 'Make data-driven decisions',
                    pt: 'Tome decisões baseadas em dados'
                },
                body: {
                    es: 'Revisá las métricas de uso semanalmente para identificar tendencias, detectar caídas en el tráfico con anticipación y orientar las prioridades del equipo.',
                    en: 'Review usage metrics weekly to identify trends, detect traffic drops in advance and guide team priorities.',
                    pt: 'Revise as métricas de uso semanalmente para identificar tendências, detectar quedas no tráfego com antecedência e orientar as prioridades da equipe.'
                }
            }
        ]
    },

    // =========================================================================
    // SUPER_ADMIN-only contextual mini-tours (D14 — super-specific variants)
    // =========================================================================

    /**
     * Contextual tour for SUPER_ADMIN only — Plataforma (/platform/ops/audit-logs).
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
                title: {
                    es: 'Configuración avanzada de plataforma',
                    en: 'Advanced platform configuration',
                    pt: 'Configuração avançada da plataforma'
                },
                body: {
                    es: 'Como super administrador tenés acceso a todas las secciones de configuración, incluidas las herramientas críticas de sistema y los registros de auditoría que no están disponibles para los administradores estándar.',
                    en: 'As a super administrator you have access to all configuration sections, including critical system tools and audit logs not available to standard administrators.',
                    pt: 'Como super administrador você tem acesso a todas as seções de configuração, incluindo ferramentas críticas de sistema e registros de auditoria não disponíveis para os administradores padrão.'
                }
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: {
                    es: 'Acceso completo — incluye subsecciones super',
                    en: 'Full access — includes super-only subsections',
                    pt: 'Acesso completo — inclui subseções super'
                },
                body: {
                    es: 'Además de SEO, caché y logs, en el sidebar vas a ver las subsecciones exclusivas de super admin: Configuración crítica (ajustes de infraestructura) y Auditoría (log global de acciones del sistema).',
                    en: 'In addition to SEO, cache and logs, the sidebar shows super-admin-only subsections: Critical configuration (infrastructure settings) and Audit (global system action log).',
                    pt: 'Além de SEO, cache e logs, a barra lateral mostra subseções exclusivas do super admin: Configuração crítica (ajustes de infraestrutura) e Auditoria (log global de ações do sistema).'
                },
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Actuá con cuidado en configuración crítica',
                    en: 'Act carefully in critical configuration',
                    pt: 'Aja com cuidado na configuração crítica'
                },
                body: {
                    es: 'Los cambios en la sección de Configuración crítica afectan la infraestructura de la plataforma en producción. Revisá el registro de Auditoría para rastrear cualquier cambio realizado por el equipo.',
                    en: 'Changes in the Critical configuration section affect the production platform infrastructure. Review the Audit log to track any changes made by the team.',
                    pt: 'As alterações na seção de Configuração crítica afetam a infraestrutura da plataforma em produção. Revise o registro de Auditoria para rastrear quaisquer alterações feitas pela equipe.'
                }
            }
        ]
    },

    /**
     * Contextual tour for SUPER_ADMIN only — Análisis (/analytics/usage).
     *
     * Same route as admin.analisis but with super-specific content including
     * super-only debug subsections.
     */
    'superAdmin.analisis': {
        id: 'superAdmin.analisis',
        roles: ['SUPER_ADMIN'],
        kind: 'contextual',
        route: ADMIN_ROUTES.usageAnalytics.list,
        version: 1,
        trigger: 'auto-first-visit',
        showWelcomeModal: false,
        steps: [
            {
                id: 'intro',
                target: 'center',
                title: {
                    es: 'Análisis completo de la plataforma',
                    en: 'Complete platform analytics',
                    pt: 'Análise completa da plataforma'
                },
                body: {
                    es: 'Como super administrador tenés acceso a todas las vistas de análisis, incluida la sección de Debug que muestra métricas internas del sistema no visibles para los administradores estándar.',
                    en: 'As a super administrator you have access to all analytics views, including the Debug section that shows internal system metrics not visible to standard administrators.',
                    pt: 'Como super administrador você tem acesso a todas as visualizações de análise, incluindo a seção de Debug que mostra métricas internas do sistema não visíveis para os administradores padrão.'
                }
            },
            {
                id: 'sidebar',
                target: 'data-tour:sidebar',
                title: {
                    es: 'Vistas de análisis — incluyendo Debug',
                    en: 'Analytics views — including Debug',
                    pt: 'Visualizações de análise — incluindo Debug'
                },
                body: {
                    es: 'El sidebar incluye las vistas estándar (negocio, uso, contenido, SEO) más la vista de Debug exclusiva de super admin. Debug te da acceso a métricas de performance de la API, errores del sistema y latencias.',
                    en: 'The sidebar includes the standard views (business, usage, content, SEO) plus the super-admin-only Debug view. Debug gives you access to API performance metrics, system errors and latencies.',
                    pt: 'A barra lateral inclui as visualizações padrão (negócio, uso, conteúdo, SEO) mais a visualização de Debug exclusiva do super admin. Debug dá acesso às métricas de performance da API, erros do sistema e latências.'
                },
                side: 'right'
            },
            {
                id: 'tip',
                target: 'center',
                title: {
                    es: 'Usá Debug para diagnosticar problemas',
                    en: 'Use Debug to diagnose issues',
                    pt: 'Use o Debug para diagnosticar problemas'
                },
                body: {
                    es: 'Cuando reportan problemas de performance o errores inesperados, la vista de Debug es el primer lugar donde buscar. Revisá los tiempos de respuesta y los errores recientes antes de escalar.',
                    en: 'When performance issues or unexpected errors are reported, the Debug view is the first place to look. Review response times and recent errors before escalating.',
                    pt: 'Quando são relatados problemas de performance ou erros inesperados, a visualização de Debug é o primeiro lugar a verificar. Revise os tempos de resposta e os erros recentes antes de escalar.'
                }
            }
        ]
    }
} satisfies z.input<typeof ToursRecordSchema>;
