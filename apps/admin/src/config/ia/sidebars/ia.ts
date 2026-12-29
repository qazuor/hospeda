import type { SidebarInput } from './sidebar-input';

/**
 * IA: settings, keys, prompts, consumption and conversations of the assistants (HOS-4182).
 */
export const iaSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'ai-settings',
            label: 'Ajustes',
            icon: 'SettingsIcon',
            route: '/ia/ajustes',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Configuración IA']
        },
        {
            type: 'link',
            id: 'ai-credentials',
            label: 'Credenciales',
            icon: 'ShieldIcon',
            route: '/ia/credenciales',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Credenciales IA']
        },
        {
            type: 'link',
            id: 'ai-prompts',
            label: 'Prompts',
            icon: 'FileTextIcon',
            route: '/ia/prompts',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Prompts IA']
        },
        {
            type: 'link',
            id: 'ai-playground',
            label: 'Playground',
            icon: 'SparkleIcon',
            route: '/ia/playground',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Playground IA']
        },
        {
            type: 'link',
            id: 'ai-usage',
            label: 'Consumo',
            icon: 'MetricsIcon',
            route: '/ia/consumo',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Consumo de IA']
        },
        {
            type: 'link',
            id: 'ai-whatsapp-spend',
            label: 'Gasto de WhatsApp',
            icon: 'MetricsIcon',
            route: '/ia/gasto-whatsapp',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-conversations',
            label: 'Conversaciones',
            icon: 'ChatIcon',
            route: '/ia/conversaciones',
            permissions: ['AI_CONVERSATION_VIEW_ANY'],
            onMissing: 'hide',
            aliases: ['Conversaciones IA']
        }
    ]
};
