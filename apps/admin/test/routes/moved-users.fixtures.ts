import { PermissionEnum as P } from '@repo/schemas';

/** The five user screens, preserving the existing panel and edit/create gates. */
export const userCases = [
    { suffix: '/', title: 'admin-entities.list.title', permission: P.ACCESS_PANEL_ADMIN },
    { suffix: '/$id', title: 'Example record', permission: P.ACCESS_PANEL_ADMIN },
    {
        suffix: '/$id_/edit',
        title: 'admin-common.entityPage.editTitle',
        permission: P.MANAGE_USERS
    },
    { suffix: '/$id_/permissions', title: 'Example record', permission: P.ACCESS_PANEL_ADMIN },
    { suffix: '/new', title: 'admin-entities.list.new', permission: P.USER_CREATE }
].map(({ suffix, title, permission }) => {
    const tail = suffix.replace(/\$id_?/, 'example').replace(/\/$/, '');
    return {
        sheet: 'F6.9a',
        oldPath: `/${['access', 'users'].join('/')}${tail}`,
        path: `/clientes/usuarios${tail}`,
        routeId: `/_authed/clientes/usuarios${suffix}`,
        title,
        sectionId: 'clientes',
        itemId: 'todos-usuarios',
        deniedPermissions: [permission],
        denied: permission === P.ACCESS_PANEL_ADMIN ? '/auth/forbidden' : '/pendientes',
        query: suffix === '/' ? '?q=sample&roles=ADMIN' : undefined,
        search: suffix === '/' ? { q: 'sample', roles: 'ADMIN' } : undefined,
        filter: suffix === '/' ? 'input[value="sample"]' : undefined
    };
});
