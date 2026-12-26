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
     * Guides the admin through: greeting → 7 sections (main menu) →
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
                title: {
                    es: '¡Bienvenido al panel de administración!',
                    en: 'Welcome to the administration panel!',
                    pt: 'Bem-vindo ao painel de administração!'
                },
                body: {
                    es: 'Desde acá gestionás la plataforma Hospeda. En unos pasos te presentamos las secciones principales para que te orientes rápido.',
                    en: 'From here you manage the Hospeda platform. In a few steps we will walk you through the main sections so you can get oriented quickly.',
                    pt: 'Daqui você gerencia a plataforma Hospeda. Em alguns passos vamos te apresentar as seções principais para que você se oriente rapidamente.'
                }
            },
            {
                id: 'main-nav',
                target: 'data-tour:main-menu',
                title: {
                    es: 'Las 7 secciones del panel',
                    en: 'The 7 panel sections',
                    pt: 'As 7 seções do painel'
                },
                body: {
                    es: 'Tenés acceso a Catálogo, Editorial, Comunidad, Comercial, Plataforma y Análisis. Cada sección agrupa las herramientas relacionadas.',
                    en: 'You have access to Catalog, Editorial, Community, Commercial, Platform and Analytics. Each section groups related tools.',
                    pt: 'Você tem acesso a Catálogo, Editorial, Comunidade, Comercial, Plataforma e Análise. Cada seção agrupa as ferramentas relacionadas.'
                },
                side: 'bottom'
            },
            {
                id: 'dashboard-region',
                target: 'data-tour:dashboard-region',
                title: {
                    es: 'Tablero de operaciones',
                    en: 'Operations dashboard',
                    pt: 'Painel de operações'
                },
                body: {
                    es: 'Acá ves en tiempo real el estado de las entidades del catálogo, el resultado de los crons, la salud del sistema y las tareas de moderación pendientes.',
                    en: 'Here you see in real time the status of catalog entities, cron results, system health and pending moderation tasks.',
                    pt: 'Aqui você vê em tempo real o status das entidades do catálogo, o resultado dos crons, a saúde do sistema e as tarefas de moderação pendentes.'
                },
                side: 'top'
            },
            {
                id: 'quick-create',
                target: 'data-tour:quick-create',
                title: {
                    es: 'Creación rápida (+)',
                    en: 'Quick create (+)',
                    pt: 'Criação rápida (+)'
                },
                body: {
                    es: 'Creá alojamientos, posts, eventos y más con un solo clic desde cualquier pantalla del panel.',
                    en: 'Create accommodations, posts, events and more with a single click from any panel screen.',
                    pt: 'Crie hospedagens, posts, eventos e mais com um único clique em qualquer tela do painel.'
                },
                side: 'bottom'
            },
            {
                id: 'command-palette',
                target: 'data-tour:command-palette',
                title: {
                    es: 'Búsqueda global (Cmd+K)',
                    en: 'Global search (Cmd+K)',
                    pt: 'Busca global (Cmd+K)'
                },
                body: {
                    es: 'Encontrá cualquier entidad, usuario o sección del panel al instante. Indispensable cuando gestionás grandes volúmenes de datos.',
                    en: 'Find any entity, user or panel section instantly. Indispensable when managing large volumes of data.',
                    pt: 'Encontre qualquer entidade, usuário ou seção do painel instantaneamente. Indispensável quando você gerencia grandes volumes de dados.'
                },
                side: 'bottom'
            },
            {
                id: 'notifications',
                target: 'data-tour:notifications',
                title: {
                    es: 'Centro de notificaciones',
                    en: 'Notification center',
                    pt: 'Central de notificações'
                },
                body: {
                    es: 'Aquí recibís alertas sobre publicaciones nuevas, solicitudes de moderación y eventos importantes de la plataforma.',
                    en: 'Here you receive alerts about new publications, moderation requests and important platform events.',
                    pt: 'Aqui você recebe alertas sobre novas publicações, solicitações de moderação e eventos importantes da plataforma.'
                },
                side: 'bottom'
            },
            {
                id: 'help-replay',
                target: 'center',
                title: {
                    es: '¿Necesitás repasar esta guía?',
                    en: 'Need to review this guide?',
                    pt: 'Precisa revisar este guia?'
                },
                body: {
                    es: 'Podés volver a verla desde "Ver guía" en el menú de tu avatar. Cada sección también tiene su propia guía contextual.',
                    en: 'You can revisit it from "View guide" in your avatar menu. Each section also has its own contextual guide.',
                    pt: 'Você pode revê-la em "Ver guia" no menu do seu avatar. Cada seção também tem seu próprio guia contextual.'
                }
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
                title: {
                    es: '¡Bienvenido, super administrador!',
                    en: 'Welcome, super administrator!',
                    pt: 'Bem-vindo, super administrador!'
                },
                body: {
                    es: 'Tenés acceso completo a la plataforma Hospeda, incluyendo secciones exclusivas como Auditoría y estadísticas de facturación global.',
                    en: 'You have full access to the Hospeda platform, including exclusive sections like Audit and global billing statistics.',
                    pt: 'Você tem acesso completo à plataforma Hospeda, incluindo seções exclusivas como Auditoria e estatísticas de faturamento global.'
                }
            },
            {
                id: 'main-nav',
                target: 'data-tour:main-menu',
                title: {
                    es: 'Acceso completo a las 7 secciones',
                    en: 'Full access to all 7 sections',
                    pt: 'Acesso completo às 7 seções'
                },
                body: {
                    es: 'Como super administrador podés acceder a todas las secciones del panel, incluidas las configuraciones críticas y las herramientas de auditoría.',
                    en: 'As a super administrator you can access all panel sections, including critical configurations and audit tools.',
                    pt: 'Como super administrador você pode acessar todas as seções do painel, incluindo configurações críticas e ferramentas de auditoria.'
                },
                side: 'bottom'
            },
            {
                id: 'dashboard-region',
                target: 'data-tour:dashboard-region',
                title: {
                    es: 'Tablero con visión global',
                    en: 'Dashboard with global view',
                    pt: 'Painel com visão global'
                },
                body: {
                    es: 'Además de las métricas operativas, tenés acceso a los registros de auditoría y a las estadísticas de facturación de toda la plataforma.',
                    en: 'In addition to operational metrics, you have access to audit logs and billing statistics for the entire platform.',
                    pt: 'Além das métricas operacionais, você tem acesso aos registros de auditoria e às estatísticas de faturamento de toda a plataforma.'
                },
                side: 'top'
            },
            {
                id: 'quick-create',
                target: 'data-tour:quick-create',
                title: {
                    es: 'Creación rápida (+)',
                    en: 'Quick create (+)',
                    pt: 'Criação rápida (+)'
                },
                body: {
                    es: 'Creá cualquier tipo de entidad con un solo clic. Como super admin, el menú incluye opciones de gestión avanzada.',
                    en: 'Create any type of entity with a single click. As a super admin, the menu includes advanced management options.',
                    pt: 'Crie qualquer tipo de entidade com um único clique. Como super admin, o menu inclui opções de gerenciamento avançado.'
                },
                side: 'bottom'
            },
            {
                id: 'command-palette',
                target: 'data-tour:command-palette',
                title: {
                    es: 'Búsqueda global (Cmd+K)',
                    en: 'Global search (Cmd+K)',
                    pt: 'Busca global (Cmd+K)'
                },
                body: {
                    es: 'Acceso instantáneo a cualquier entidad, usuario, configuración o sección. Esencial para la gestión eficiente de la plataforma.',
                    en: 'Instant access to any entity, user, configuration or section. Essential for efficient platform management.',
                    pt: 'Acesso instantâneo a qualquer entidade, usuário, configuração ou seção. Essencial para o gerenciamento eficiente da plataforma.'
                },
                side: 'bottom'
            },
            {
                id: 'notifications',
                target: 'data-tour:notifications',
                title: {
                    es: 'Notificaciones de plataforma',
                    en: 'Platform notifications',
                    pt: 'Notificações da plataforma'
                },
                body: {
                    es: 'Recibís alertas sobre eventos críticos del sistema, solicitudes de escalamiento y cambios en la configuración de la plataforma.',
                    en: 'You receive alerts about critical system events, escalation requests and platform configuration changes.',
                    pt: 'Você recebe alertas sobre eventos críticos do sistema, solicitações de escalamento e alterações na configuração da plataforma.'
                },
                side: 'bottom'
            },
            {
                id: 'help-replay',
                target: 'center',
                title: {
                    es: '¿Querés repasar esta guía?',
                    en: 'Want to revisit this guide?',
                    pt: 'Quer rever este guia?'
                },
                body: {
                    es: 'Podés volver a verla desde "Ver guía" en el menú de tu avatar. También hay guías específicas en las secciones de Plataforma y Análisis.',
                    en: 'You can revisit it from "View guide" in your avatar menu. There are also specific guides in the Platform and Analytics sections.',
                    pt: 'Você pode revê-la em "Ver guia" no menu do seu avatar. Também há guias específicos nas seções de Plataforma e Análise.'
                }
            }
        ]
    }
} satisfies z.input<typeof ToursRecordSchema>;
