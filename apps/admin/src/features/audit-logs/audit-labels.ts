import { trans } from '@repo/i18n';

const actions = {
    create: 'admin-pages.auditChanges.actions.create',
    update: 'admin-pages.auditChanges.actions.update',
    delete: 'admin-pages.auditChanges.actions.delete',
    restore: 'admin-pages.auditChanges.actions.restore',
    publish: 'admin-pages.auditChanges.actions.publish',
    unpublish: 'admin-pages.auditChanges.actions.unpublish',
    approve: 'admin-pages.auditChanges.actions.approve',
    reject: 'admin-pages.auditChanges.actions.reject'
} as const;

const entities = {
    accommodations: 'admin-pages.auditChanges.entities.accommodations',
    experiences: 'admin-pages.auditChanges.entities.experiences',
    venues: 'admin-pages.auditChanges.entities.venues',
    destinations: 'admin-pages.auditChanges.entities.destinations',
    events: 'admin-pages.auditChanges.entities.events',
    posts: 'admin-pages.auditChanges.entities.posts',
    users: 'admin-pages.auditChanges.entities.users',
    partners: 'admin-pages.auditChanges.entities.partners',
    'host-trades': 'admin-pages.auditChanges.entities.hostTrades',
    'billing-subscription': 'admin-pages.auditChanges.entities.subscriptions'
} as const;

/** Names a known audit action, retaining unknown action codes for investigation. */
export function auditActionLabel({ action }: { readonly action: string }): string {
    return Object.hasOwn(actions, action)
        ? trans.es[actions[action as keyof typeof actions]]
        : action;
}

/** Names a known resource, retaining unknown resource codes for investigation. */
export function auditEntityLabel({ entity }: { readonly entity: string }): string {
    return Object.hasOwn(entities, entity)
        ? trans.es[entities[entity as keyof typeof entities]]
        : entity;
}
