/**
 * Shared helpers of the HOS-2780 PR 2 PostgreSQL suites: read the facts a
 * transaction captured, run the production translator over them, and check each
 * draft against the contract envelope.
 */
import { and, asc, type DrizzleClient, eq, integrationFacts, sql, users } from '@repo/db';
import {
    INTEGRATION_EVENT_VERSION,
    type IntegrationCapturedTableName,
    IntegrationEventSchema
} from '@repo/schemas';
import { expect } from 'vitest';
import {
    createIntegrationTranslatorRegistry,
    type IntegrationEventDraft,
    type IntegrationFact
} from '../../../src/services/integration';

/** The production registry with fixed web URLs and every partner holding a page. */
export const production = createIntegrationTranslatorRegistry({
    listingPublicUrl: ({ vertical, slug }) => `https://hospeda.test/es/${vertical}/${slug}/`,
    partnerHasPublicPage: async () => true
});

/** The facts the transaction captured for one row, in capture order. */
export async function factsOf(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
}): Promise<readonly IntegrationFact[]> {
    const rows = await input.tx
        .select({
            id: integrationFacts.id,
            txid: sql<string>`${integrationFacts.txid}::text`,
            tableName: integrationFacts.tableName,
            op: integrationFacts.op,
            rowId: integrationFacts.rowId,
            old: integrationFacts.old,
            new: integrationFacts.new,
            capturedAt: integrationFacts.capturedAt
        })
        .from(integrationFacts)
        .where(
            and(
                eq(integrationFacts.tableName, input.table),
                eq(integrationFacts.rowId, input.rowId)
            )
        )
        .orderBy(asc(integrationFacts.id));
    return rows.map((row) => ({ ...row, op: row.op as IntegrationFact['op'] }));
}

/** Runs the production translator of `table` over each fact, in order. */
export async function translate(input: {
    readonly tx: DrizzleClient;
    readonly table: IntegrationCapturedTableName;
    readonly rowId: string;
}): Promise<readonly IntegrationEventDraft[]> {
    const translator = production.registry[input.table];
    if (!translator) throw new Error(`no production translator for ${input.table}`);
    const drafts: IntegrationEventDraft[] = [];
    for (const fact of await factsOf(input)) {
        drafts.push(
            ...(await translator({
                fact,
                read: production.buildRead({ tx: input.tx })
            }))
        );
    }
    return drafts;
}

/** Asserts every draft is a valid contract envelope (AC-17). */
export function expectValid(drafts: readonly IntegrationEventDraft[]): void {
    for (const draft of drafts) {
        const parsed = IntegrationEventSchema.safeParse({
            id: '00000000-0000-4000-8000-000000000000',
            seq: 1,
            type: draft.type,
            version: INTEGRATION_EVENT_VERSION,
            occurredAt: draft.occurredAt.toISOString(),
            emittedAt: new Date().toISOString(),
            historical: false,
            naturalKey: draft.naturalKey,
            subject: draft.subject,
            data: draft.data
        });
        expect(parsed.error?.issues ?? [], draft.naturalKey).toEqual([]);
    }
}

/** Inserts an ACTIVE user with a phone and a city; returns its id. */
export async function insertUser(tx: DrizzleClient, prefix = 'itr'): Promise<string> {
    const id = crypto.randomUUID();
    await tx.insert(users).values({
        id,
        slug: `${prefix}-${id}`,
        email: `${prefix}-${id}@example.com`,
        displayName: 'Ana Gómez',
        firstName: 'Ana',
        emailVerified: true,
        lifecycleState: 'ACTIVE',
        contactInfo: { mobilePhone: '+5493442555123' },
        location: { city: 'Colón', region: 'Entre Ríos' }
    } as typeof users.$inferInsert);
    return id;
}

/** Inserts a plan and one version of `vertical` with one monthly option. */
export async function insertPlan(tx: DrizzleClient, vertical = 'accommodation') {
    const slug = `itr-${crypto.randomUUID().slice(0, 8)}`;
    const plan = await tx.execute<{ id: string }>(
        sql`INSERT INTO plan (vertical, slug, name, family) VALUES (${vertical}, ${slug}, 'Plan ITR', ${vertical === 'accommodation' ? 'SINGLE' : null}) RETURNING id`
    );
    const planId = String(plan.rows[0]?.id);
    const version = await tx.execute<{ id: string }>(
        sql`INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause)
            VALUES (${planId}, ${vertical}, 1, true, true, 30, false) RETURNING id`
    );
    const planVersionId = String(version.rows[0]?.id);
    const option = await tx.execute<{ id: string }>(
        sql`INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
            VALUES (${planVersionId}, 'monthly', 150000, 'ARS') RETURNING id`
    );
    return { planId, planVersionId, billingOptionId: String(option.rows[0]?.id) };
}
