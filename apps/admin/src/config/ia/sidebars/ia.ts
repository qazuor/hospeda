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
            route: '/ai/settings',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Configuración IA']
        },
        {
            type: 'link',
            id: 'ai-credentials',
            label: 'Credenciales',
            icon: 'ShieldIcon',
            route: '/ai/credentials',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Credenciales IA']
        },
        {
            type: 'link',
            id: 'ai-prompts',
            label: 'Prompts',
            icon: 'FileTextIcon',
            route: '/ai/prompts',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Prompts IA']
        },
        {
            type: 'link',
            id: 'ai-playground',
            label: 'Playground',
            icon: 'SparkleIcon',
            route: '/ai/playground',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Playground IA']
        },
        {
            type: 'link',
            id: 'ai-usage',
            label: 'Consumo',
            icon: 'MetricsIcon',
            route: '/ai/usage',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide',
            aliases: ['Consumo de IA']
        },
        {
            type: 'link',
            id: 'ai-whatsapp-spend',
            label: 'Gasto de WhatsApp',
            icon: 'MetricsIcon',
            route: '/ai/whatsapp-spend',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-conversations',
            label: 'Conversaciones',
            icon: 'ChatIcon',
            route: '/ai/conversations',
            permissions: ['AI_CONVERSATION_VIEW_ANY'],
            onMissing: 'hide',
            aliases: ['Conversaciones IA']
        }
    ]
};
