import { expect, it } from 'vitest';
import { LinkItemSchema } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { resolveActiveNavItem } from '@/lib/nav/resolve-active-nav-item';

it.each([
    ['/platform/host-trades', 'clientes', 'host-trades'],
    ['/platform/host-trades/abc/edit', 'clientes', 'host-trades'],
    ['/platform/host-trades/usages', 'clientes', 'host-trade-usages'],
    ['/platform/host-trades/usages/abc/', 'clientes', 'host-trade-usages'],
    ['/platform/host-trades/moderation', 'clientes', 'host-trade-moderation'],
    ['/plataforma/ajustes-criticos', 'plataforma', 'critical-settings'],
    ['/pendientes/consultas/abc', 'pendientes', 'conversations-inbox'],
    ['/comunicacion/avisos/abc/edit', 'comunicacion', 'announcements']
])('resolves %s using the current menu', (pathname, sectionId, itemId) => {
    expect(resolveActiveNavItem({ pathname, config: validatedConfig })).toEqual({
        sectionId,
        itemId
    });
});

const platformSidebar = validatedConfig.sidebars.plataformaSidebar;
if (!platformSidebar) throw new Error('The current menu must have a platform sidebar');

const config = {
    sections: validatedConfig.sections,
    sidebars: {
        ...validatedConfig.sidebars,
        plataformaSidebar: {
            ...platformSidebar,
            items: [
                LinkItemSchema.parse({
                    id: 'directory',
                    type: 'link',
                    label: { es: 'Directorio', en: 'Directory', pt: 'Diretório' },
                    route: '/directory',
                    matches: ['/records/$id']
                }),
                LinkItemSchema.parse({
                    id: 'reports',
                    type: 'link',
                    label: { es: 'Informes', en: 'Reports', pt: 'Relatórios' },
                    route: '/records/reports'
                })
            ]
        }
    }
};

it.each([
    ['/records/123/edit', 'directory'],
    ['/records/reports/history', 'reports'],
    ['/records-old/123', null],
    ['/not-a-menu-route', null]
])('handles aliases and static siblings for %s', (pathname, itemId) => {
    expect(resolveActiveNavItem({ pathname, config })).toEqual(
        itemId ? { sectionId: 'plataforma', itemId } : null
    );
});
