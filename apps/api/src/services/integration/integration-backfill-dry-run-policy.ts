/**
 * How large a dry run of the historical backfill the admin panel runs synchronously
 * (HOS-2780 spec 7.11).
 *
 * The admin dry run answers its report inside the HTTP request and translates every
 * source row. Behind Cloudflare a request that outlives 100 seconds gets a 524 and the
 * report is lost, so above {@link INTEGRATION_ADMIN_DRY_RUN_MAX_SOURCE_ROWS} source rows
 * the route refuses it with 422 and the reason
 * {@link INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE_REASON}, and the admin is pointed to the
 * script (`pnpm integrations:backfill --client=<slug> --dry-run`), which has no time
 * limit. The count is cheap: one `count(*)` per source.
 *
 * @module services/integration/integration-backfill-dry-run-policy
 */

/** Source rows above which the admin refuses a synchronous dry run. */
export const INTEGRATION_ADMIN_DRY_RUN_MAX_SOURCE_ROWS = 20_000;

/** `error.reason` of the 422 that refuses a too large admin dry run. */
export const INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE_REASON =
    'INTEGRATION_BACKFILL_DRY_RUN_TOO_LARGE';

/** The command the refusal points the admin to. */
export function integrationBackfillDryRunCommand(input: { readonly clientSlug: string }): string {
    return `pnpm integrations:backfill --client=${input.clientSlug} --dry-run`;
}

/**
 * The limit the route reads, behind an object so a route test can lower it
 * (`vi.spyOn(integrationBackfillDryRunPolicy, 'maxSourceRows')`).
 */
export const integrationBackfillDryRunPolicy = {
    /** @returns The source rows above which a synchronous dry run is refused. */
    maxSourceRows: (): number => INTEGRATION_ADMIN_DRY_RUN_MAX_SOURCE_ROWS
};
