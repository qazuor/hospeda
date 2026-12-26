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

/** Reads sent as POST. */
export const READS_SENT_AS_ADMIN_POST: readonly AdminAuditExemption[] = [];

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
