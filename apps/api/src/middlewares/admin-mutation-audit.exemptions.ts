/**
 * Admin routes that travel as POST only to carry a long input and change nothing
 * (HOS-3786, HOS-3797). They leave no row in the audit register.
 *
 * One list, never a flag on the route: the static guard
 * (`test/static-guards/admin-mutation-audit.guard.test.ts`) compares it with the mounted
 * routes and freezes it.
 *
 * When in doubt, do not exempt: a spare row is better than a change without a trace. What
 * writes, sends a mail or calls a provider is never a read.
 *
 * @module middlewares/admin-mutation-audit.exemptions
 */

/** One route that leaves no row. */
export interface AdminAuditExemption {
    readonly method: 'POST';
    /** Pattern of the mounted route, with its `:param`. */
    readonly pattern: string;
    /** Why it changes nothing. */
    readonly reason: string;
}

/**
 * Reads sent as POST, each one checked in its handler.
 *
 * Left out on purpose although their names look like reads: `content-moderation/terms/batch`
 * imports, every `test-send` sends a mail, and `ai/credentials/sync-models/preview` calls a
 * provider.
 */
export const READS_SENT_AS_ADMIN_POST: readonly AdminAuditExemption[] = [
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing/agreements/:id/versions/preview',
        reason: 'Validates replacement terms without changing the offer or calling the provider'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing/agreements/customers/lookup',
        reason: 'Looks up customer availability without changing the account'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing/agreements/preview',
        reason: 'Validates proposed terms without creating an account or agreement'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/accommodations/batch',
        reason: 'Loads the accommodations of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/amenities/batch',
        reason: 'Loads the amenities of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/attractions/batch',
        reason: 'Loads the attractions of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing-addon-products/:productId/version-publication/preview',
        reason: 'Compares the current and proposed version and price; publishing is another route'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing-deadlines/preview',
        reason: 'Shows the current and proposed deadline; changing it is another route'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing-permanent-grants/:permanentGrantId/anchors/preview',
        reason: 'Computes the effects in a transaction it always rolls back, with no provider'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing-permanent-grants/preview',
        reason: 'Computes the effects in a transaction it always rolls back, with no provider'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/billing-prices/preview',
        reason: 'Shows the previous and proposed price; setting it is another route'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/commercial-proposals/:id/versions/:number/email-preview',
        reason: 'Renders the mail of a version and returns the HTML; it stores and sends nothing'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/destinations/batch',
        reason: 'Loads the destinations of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/direct-emails/check-recipients',
        reason: 'Looks the addresses up in the suppression list'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/direct-emails/preview',
        reason: 'Renders the mail and returns the HTML; it is never sent'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/events/batch',
        reason: 'Loads the events of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/experiences/batch',
        reason: 'Loads the experiences of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/features/batch',
        reason: 'Loads the features of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/newsletter/campaigns/:id/resolve-preview',
        reason: 'Resolves and renders the campaign; it stores and sends nothing'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/newsletter/schedules/:id/simulate',
        reason: 'Resolves the edition and counts its audience; keeps the preview in memory only'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/plan-catalog/plans/:planId/versions/preview',
        reason: 'Compares a version with the current one; publishing is another route'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/plan-migrations/preview',
        reason: 'Lists who a migration would reach; announcing it is another route'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/points-of-interest/batch',
        reason: 'Loads the points of interest of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/posts/batch',
        reason: 'Loads the posts of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/public-stats/preview',
        reason: 'Applies an unsaved configuration to the last snapshot'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/users/batch',
        reason: 'Loads the users of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/venues/batch',
        reason: 'Loads the venues of a list of ids for the pickers; only calls getById'
    },
    {
        method: 'POST',
        pattern: '/api/v1/admin/vertical-deadlines/preview',
        reason: 'Shows the current and proposed deadline; changing it is another route'
    }
];

/**
 * The exemption of a route, if it has one.
 *
 * @param input.method - HTTP method.
 * @param input.routePath - Pattern of the mounted route.
 * @returns The exemption, or `undefined`.
 */
export const findAdminAuditExemption = ({
    method,
    routePath
}: {
    readonly method: string;
    readonly routePath: string;
}): AdminAuditExemption | undefined =>
    READS_SENT_AS_ADMIN_POST.find(
        (exemption) => exemption.method === method && exemption.pattern === routePath
    );
