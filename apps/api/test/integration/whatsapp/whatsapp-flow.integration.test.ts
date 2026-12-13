/**
 * End-to-end WhatsApp assistant flow (HOS-2185 T-057, AC-1 to AC-12).
 *
 * Drives the REAL pipeline, mounted by `initApp()`, against a real PostgreSQL
 * database: signed webhook, idempotent ingest, inbound processor, linking, gate
 * (real effective set from a permanent grant on the Premium plan), the real
 * conversation handler with the real `executeRunAgent` loop, the real tool
 * registry (`get_listing_stats`, `update_listing_basic`), the pending-action
 * store, the button resolver, the outbound sender and the recovery cron.
 *
 * Only the edges are fake: the Meta Graph HTTP API (a `fetch` stub, see the
 * fixtures) and the LLM, which is the scripted `StubProvider`.
 *
 * It also proves two migrations on a database built from empty by the suite's
 * global setup: SQL migration 0269 (the add-on) and seed data-migration 0202
 * (the Premium grant, run for real by `seedPremiumCatalog`).
 *
 * Run it alone (each run gets its own per-worker database, so it never races
 * another session, HOS-2799 F5):
 * `CI=true pnpm exec vitest run
 *  --config vitest.config.integration.ts test/integration/whatsapp/whatsapp-flow.integration.test.ts`
 *
 * @module test/integration/whatsapp/whatsapp-flow.integration
 */

process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';

import type { StubAgentStep } from '@repo/ai-core';
import { type AiServiceRunAgentRequest, executeRunAgent, StubProvider } from '@repo/ai-core';
import { accommodations, aiUsage, and, eq, getDb, sql, whatsappPendingActions } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { whatsappInboundRecoveryJob } from '../../../src/cron/jobs/whatsapp-inbound-recovery.job';
import type { CronJobContext } from '../../../src/cron/types';
import { createWhatsAppWebhookRoutes } from '../../../src/routes/webhooks/whatsapp';
import { createWhatsAppSignedBodyHandler } from '../../../src/whatsapp/channel/ingest';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../listing-publication/publication-routes.helpers';
import {
    configureEnv,
    findActiveLink,
    findInbound,
    type GraphFake,
    installGraphFake,
    outboundRowsTo,
    type PremiumCatalog,
    restoreEnv,
    seedOwner,
    seedPremiumCatalog,
    setAssistantEnabled,
    unseedPremiumCatalog,
    WEBHOOK_PATH,
    waitForInboundStatus
} from './whatsapp-flow.fixtures';
import { buttonBody, signBody, statusBody, textBody } from './whatsapp-flow.payloads';

/** The script the stub model replays; each test sets its own. */
const agent = vi.hoisted(() => ({ script: [] as readonly StubAgentStep[] }));

// The LLM is the only fake behind the agent: the real `executeRunAgent` loop
// (injection guard, per-step metering, ceiling stop) runs on a scripted provider.
vi.mock('../../../src/services/ai-service.factory', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/services/ai-service.factory')>();
    return {
        ...original,
        createConfiguredAiService: async () => ({
            runAgent: async (request: AiServiceRunAgentRequest) =>
                executeRunAgent({
                    provider: new StubProvider({ agentScript: agent.script }),
                    request: { ...request, locale: request.locale ?? 'es' }
                })
        })
    };
});

let app: ReturnType<typeof initApp>;
let graph: GraphFake;
let catalog: PremiumCatalog;
let phoneCounter = 0;

/** A unique Argentine mobile number per scenario (an active phone is unique). */
const nextPhone = (): string => `+54934421${String(++phoneCounter).padStart(5, '0')}`;
let wamidCounter = 0;
const nextWamid = (label: string): string => `wamid.IT.${label}.${++wamidCounter}`;

/** POSTs a raw body to the mounted webhook, signed unless told otherwise. */
function postWebhook(input: { readonly body: string; readonly signature?: string | null }) {
    const signature =
        input.signature === undefined ? signBody({ body: input.body }) : input.signature;
    return app.request(WEBHOOK_PATH, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            ...(signature === null ? {} : { 'x-hub-signature-256': signature })
        },
        body: input.body
    });
}

/** Sends a text and waits for the processor to finish the row. */
async function sendText(input: {
    readonly phone: string;
    readonly text: string;
    readonly label: string;
}) {
    const wamid = nextWamid(input.label);
    const res = await postWebhook({
        body: textBody({ wamid, from: input.phone, text: input.text })
    });
    expect(res.status).toBe(200);
    return { wamid, row: await waitForInboundStatus({ wamid, status: 'done' }) };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
    await testDb.setup();
    configureEnv();
    graph = installGraphFake();
    catalog = await seedPremiumCatalog();
    app = initApp();
}, 120_000);

afterAll(async () => {
    graph.uninstall();
    restoreEnv();
    // The scenarios seed owners with listings and a Premium grant and never delete them. In a shared
    // database the next file's daily reconciler sweeps those listings (listing-featured-sync saw 7
    // changes instead of 1), so the file removes its own rows.
    await testDb.clean();
    if (catalog) await unseedPremiumCatalog(catalog);
    await testDb.teardown();
});

beforeEach(() => {
    graph.reset();
    agent.script = [];
    setAssistantEnabled(true);
});

afterEach(() => {
    setAssistantEnabled(true);
});

describe('migrations on a database built from empty', () => {
    it('ships the WhatsApp add-on of migration 0269 with its grants and no product', async () => {
        const { rows } = await getDb().execute<{
            validity: string;
            scope_type: string;
            entitlements: string[];
            limits: string[];
            products: number;
        }>(sql`
            SELECT v.validity, v.scope_type,
                   (SELECT array_agg(e.key) FROM addon_version_entitlement e WHERE e.addon_version_id = v.id) AS entitlements,
                   (SELECT array_agg(l.key || '=' || l.value) FROM addon_version_limit l WHERE l.addon_version_id = v.id) AS limits,
                   (SELECT count(*)::int FROM addon_product p WHERE p.addon_id = a.id) AS products
            FROM addon a JOIN addon_version v ON v.addon_id = a.id
            WHERE a.slug = 'whatsapp-assistant'`);
        expect(rows).toEqual([
            {
                validity: 'WHILE_SUBSCRIPTION_ALIVE',
                scope_type: 'USER',
                entitlements: ['whatsapp_assistant_access'],
                limits: ['max_whatsapp_interactions_per_month=300'],
                products: 0
            }
        ]);
    });

    it('has data-migration 0202 grant the Premium version the access key and 300 interactions', async () => {
        const { rows } = await getDb().execute<{
            kind: string;
            key: string;
            value: number | null;
        }>(sql`
            SELECT 'entitlement' AS kind, key, NULL::int AS value FROM plan_version_entitlement
              WHERE plan_version_id = ${catalog.versionId} AND key = 'whatsapp_assistant_access'
            UNION ALL
            SELECT 'limit', key, value FROM plan_version_limit
              WHERE plan_version_id = ${catalog.versionId} AND key = 'max_whatsapp_interactions_per_month'`);
        expect(rows).toEqual([
            { kind: 'entitlement', key: 'whatsapp_assistant_access', value: null },
            { kind: 'limit', key: 'max_whatsapp_interactions_per_month', value: 300 }
        ]);
    });
});

describe('AC-5: linking an unlinked number with a code', () => {
    it('binds the phone that sends the code from the panel and confirms it', async () => {
        const phone = nextPhone();
        const owner = await seedOwner({ catalog, phone, linked: false });

        const codeRes = await app.request('/api/v1/protected/whatsapp-assistant/link-code', {
            method: 'POST',
            headers: actorHeaders({ id: owner.userId, role: RoleEnum.HOST, permissions: [] })
        });
        expect(codeRes.status).toBe(201);
        const { data } = (await codeRes.json()) as { data: { code: string } };
        expect(data.code).toMatch(/^HOS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

        const { row } = await sendText({ phone, text: data.code, label: 'link' });

        expect(row.userId).toBeNull();
        const link = await findActiveLink(owner.userId);
        expect(link?.phoneE164).toBe(phone);
        expect(graph.sent).toHaveLength(1);
        // HOS-2971: the Hospedín welcome, built from the account's real tools.
        expect(graph.sent[0]?.body).toContain(WHATSAPP_COPY.linkWelcomeIntro);
        expect(graph.sent[0]?.body).toContain(WHATSAPP_COPY.linkWelcomeMenuHint);
        const ledger = await outboundRowsTo(phone);
        expect(ledger.map((r) => [r.kind, r.status])).toEqual([['link_confirmed', 'sent']]);
    });
});

describe('AC-7, AC-12, AC-3: a read question answered by the agent', () => {
    it('answers views through get_listing_stats, counts one interaction and tracks delivery', async () => {
        const phone = nextPhone();
        const owner = await seedOwner({ catalog, phone, linked: true });
        agent.script = [
            {
                toolCalls: [
                    {
                        name: 'get_listing_stats',
                        input: { vertical: 'accommodation', listingId: owner.listingId }
                    }
                ]
            },
            { text: 'Tu cabaña tuvo 0 vistas en los últimos 30 días.' }
        ];

        const { wamid } = await sendText({
            phone,
            text: '¿Cuántas vistas tuvo mi cabaña?',
            label: 'stats'
        });

        expect(graph.sent.map((m) => m.body)).toEqual([
            'Tu cabaña tuvo 0 vistas en los últimos 30 días.'
        ]);
        expect(graph.reads).toEqual([wamid]);
        // The agent answered: the typing indicator showed, no reaction on a text.
        expect(graph.typings).toEqual([wamid]);
        expect(graph.reactions).toHaveLength(0);
        const usage = await getDb().select().from(aiUsage).where(eq(aiUsage.userId, owner.userId));
        expect(usage.filter((r) => r.feature === 'whatsapp_assistant')).toHaveLength(1);
        expect(usage.filter((r) => r.feature === 'whatsapp_assistant_step')).toHaveLength(2);

        const [reply] = await outboundRowsTo(phone);
        expect(reply).toMatchObject({ kind: 'reply', status: 'sent', wamid: graph.sent[0]?.wamid });
        const status = await postWebhook({
            body: statusBody({ wamid: graph.sent[0]?.wamid ?? '', to: phone, status: 'delivered' })
        });
        expect(status.status).toBe(200);
        const after = await outboundRowsTo(phone);
        expect(after.map((r) => r.status)).toEqual(['delivered']);

        // AC-3: Meta redelivers the same wamid, nothing is answered twice.
        const again = await postWebhook({
            body: textBody({ wamid, from: phone, text: '¿Cuántas vistas tuvo mi cabaña?' })
        });
        expect(again.status).toBe(200);
        await sleep(400);
        expect(graph.sent).toHaveLength(1);
        expect((await outboundRowsTo(phone)).length).toBe(1);
        const usageAfter = await getDb()
            .select()
            .from(aiUsage)
            .where(eq(aiUsage.userId, owner.userId));
        expect(usageAfter.filter((r) => r.feature === 'whatsapp_assistant')).toHaveLength(1);
    });
});

describe('AC-8: a write waits for the Enviar button and runs once', () => {
    it('previews with buttons, executes on Enviar, and answers a repeated Enviar as expired', async () => {
        const phone = nextPhone();
        const owner = await seedOwner({ catalog, phone, linked: true });
        const description = 'Cabaña renovada con parrilla, pileta y vista al río Uruguay.';
        agent.script = [
            {
                toolCalls: [
                    {
                        name: 'update_listing_basic',
                        input: { vertical: 'accommodation', id: owner.listingId, description }
                    }
                ]
            },
            { text: 'Te mandé la vista previa, confirmala con los botones.' }
        ];
        const readDescription = async () =>
            (
                await getDb()
                    .select({ d: accommodations.description })
                    .from(accommodations)
                    .where(eq(accommodations.id, owner.listingId))
            )[0]?.d;
        const before = await readDescription();

        await sendText({ phone, text: 'Cambiá la descripción de mi cabaña', label: 'write' });

        const confirmation = graph.sent.find((m) => m.type === 'interactive');
        expect(confirmation?.buttons.map((b) => b.title)).toEqual([
            WHATSAPP_COPY.confirmSendTitle,
            WHATSAPP_COPY.confirmCancelTitle
        ]);
        // The exact text the tool will write travels in a message of its own, then the buttons.
        expect(graph.sent.map((m) => m.body)).toContain(description);
        expect(await readDescription()).toBe(before);
        const [pending] = await getDb()
            .select()
            .from(whatsappPendingActions)
            .where(
                and(
                    eq(whatsappPendingActions.userId, owner.userId),
                    eq(whatsappPendingActions.toolName, 'update_listing_basic')
                )
            );
        expect(pending?.resolution).toBeNull();

        const sendId = confirmation?.buttons[0]?.id ?? '';
        graph.reset();
        const tap = nextWamid('send');
        await postWebhook({
            body: buttonBody({ wamid: tap, from: phone, buttonId: sendId, title: 'Enviar' })
        });
        await waitForInboundStatus({ wamid: tap, status: 'done' });

        expect(await readDescription()).toBe(description);
        expect(graph.sent.map((m) => m.body)).toEqual([WHATSAPP_COPY.actionSent]);
        const [resolved] = await getDb()
            .select()
            .from(whatsappPendingActions)
            .where(eq(whatsappPendingActions.id, pending?.id ?? ''));
        expect(resolved?.resolution).toBe('sent');

        // A second tap must not run the tool again: edit the listing, tap again, it stays edited.
        await getDb()
            .update(accommodations)
            .set({ description: 'Editada a mano después.' })
            .where(eq(accommodations.id, owner.listingId));
        graph.reset();
        const repeat = nextWamid('repeat');
        await postWebhook({
            body: buttonBody({ wamid: repeat, from: phone, buttonId: sendId, title: 'Enviar' })
        });
        await waitForInboundStatus({ wamid: repeat, status: 'done' });

        expect(graph.sent.map((m) => m.body)).toEqual([WHATSAPP_COPY.expiredAction]);
        expect(await readDescription()).toBe('Editada a mano después.');
    });
});

describe('AC-4: a row left pending is finished by the recovery cron', () => {
    it('processes it and answers once', async () => {
        const phone = nextPhone();
        await seedOwner({ catalog, phone, linked: true });
        agent.script = [{ text: 'Hola, acá estoy para ayudarte.' }];

        // The webhook stores the row but the process dies before dispatching it.
        const crashed = createWhatsAppWebhookRoutes({
            onSignedBody: createWhatsAppSignedBodyHandler({ dispatch: async () => undefined })
        });
        const wamid = nextWamid('recover');
        const body = textBody({ wamid, from: phone, text: 'Hola' });
        const res = await crashed.request('http://localhost/', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-hub-signature-256': signBody({ body })
            },
            body
        });
        expect(res.status).toBe(200);
        expect((await findInbound(wamid))?.status).toBe('pending');
        expect(graph.sent).toHaveLength(0);

        const ctx = {
            logger: {
                info: () => undefined,
                warn: () => undefined,
                error: () => undefined,
                debug: () => undefined
            },
            startedAt: new Date(Date.now() + 120_000),
            runId: 'it-run',
            correlationId: 'it-correlation',
            dryRun: false
        } satisfies CronJobContext;
        const result = await whatsappInboundRecoveryJob.handler(ctx);

        expect(result.success).toBe(true);
        expect((await findInbound(wamid))?.status).toBe('done');
        expect(graph.sent.map((m) => m.body)).toEqual(['Hola, acá estoy para ayudarte.']);
    });
});

describe('AC-2 and AC-1: rejected and disabled deliveries', () => {
    it('answers 401 and stores nothing for a bad or missing signature', async () => {
        const phone = nextPhone();
        await seedOwner({ catalog, phone, linked: true });
        const wamid = nextWamid('badsig');
        const body = textBody({ wamid, from: phone, text: 'hola' });

        const forged = await postWebhook({
            body,
            signature: signBody({ body, secret: 'not-the-secret' })
        });
        const missing = await postWebhook({ body, signature: null });

        expect([forged.status, missing.status]).toEqual([401, 401]);
        await sleep(300);
        expect(await findInbound(wamid)).toBeUndefined();
        expect(graph.sent).toHaveLength(0);
        expect(await outboundRowsTo(phone)).toHaveLength(0);
    });

    it('sends nothing and stores nothing while the flag is off, but still answers the handshake', async () => {
        const phone = nextPhone();
        await seedOwner({ catalog, phone, linked: true });
        agent.script = [{ text: 'No debería salir' }];
        setAssistantEnabled(false);
        const wamid = nextWamid('flagoff');

        const res = await postWebhook({ body: textBody({ wamid, from: phone, text: 'hola' }) });
        const handshake = await app.request(
            `${WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=it-verify-token&hub.challenge=12345`,
            { headers: { 'user-agent': 'vitest' } }
        );

        expect(res.status).toBe(200);
        expect(handshake.status).toBe(200);
        expect(await handshake.text()).toBe('12345');
        await sleep(400);
        expect(await findInbound(wamid)).toBeUndefined();
        expect(graph.sent).toHaveLength(0);
        expect(graph.reads).toHaveLength(0);
        expect(await outboundRowsTo(phone)).toHaveLength(0);
    });
});
