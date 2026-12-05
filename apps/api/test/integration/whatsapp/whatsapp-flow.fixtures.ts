/**
 * Shared harness of the WhatsApp end-to-end flow test (HOS-2185 T-057). Not a
 * test file.
 *
 * Only the edges are fake: the Meta Graph HTTP API (a `fetch` stub that records
 * what would leave) and, in the test file itself, the LLM provider. Everything
 * between the signed webhook and the outbound ledger is the production code
 * running against a real PostgreSQL database.
 *
 * @module test/integration/whatsapp/whatsapp-flow.fixtures
 */

import { createHmac, randomUUID } from 'node:crypto';
import {
    and,
    destinations,
    eq,
    getDb,
    permanentGrants,
    permanentGrantVerticals,
    plans,
    planVersionEntitlements,
    planVersions,
    sql,
    userPermission,
    userRole,
    users,
    whatsappInboundMessages,
    whatsappLinks,
    whatsappOutboundMessages
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { vi } from 'vitest';
// The data-migration under test runs for real: this file is only a way to call it.
import * as grantMigration from '../../../../../packages/seed/src/data-migrations/0202-hos-2185-whatsapp-assistant-grant';
import { env } from '../../../src/utils/env';
import { createListing } from '../listing-publication/publication-routes.helpers';

/** Secret Meta signs the webhook with in this suite. */
export const APP_SECRET = 'it-app-secret-hos-2185';

/** Path the real app mounts the webhook at. */
export const WEBHOOK_PATH = '/api/v1/webhooks/whatsapp';

/** Slug of the accommodation Premium plan that data-migration 0202 grants. */
export const PREMIUM_PLAN_SLUG = 'owner-premium';

/** The `env` keys this suite mutates; restored by {@link restoreEnv}. */
const MUTATED_ENV_KEYS = [
    'HOSPEDA_WHATSAPP_ASSISTANT_ENABLED',
    'HOSPEDA_WHATSAPP_APP_SECRET',
    'HOSPEDA_WHATSAPP_VERIFY_TOKEN',
    'HOSPEDA_WHATSAPP_ACCESS_TOKEN',
    'HOSPEDA_WHATSAPP_PHONE_NUMBER_ID',
    'HOSPEDA_WHATSAPP_GRAPH_API_VERSION',
    'HOSPEDA_WHATSAPP_DISPLAY_PHONE',
    'HOSPEDA_WHATSAPP_PILOT_USER_IDS',
    'HOSPEDA_REDIS_URL'
] as const;

type MutableEnv = Record<(typeof MUTATED_ENV_KEYS)[number], unknown>;
const liveEnv = (): MutableEnv => env as unknown as MutableEnv;
const originalEnv: Partial<MutableEnv> = {};

/** Points the live `env` at a fully configured, enabled assistant (no Redis). */
export function configureEnv(): void {
    const live = liveEnv();
    for (const key of MUTATED_ENV_KEYS) originalEnv[key] = live[key];
    live.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
    live.HOSPEDA_WHATSAPP_APP_SECRET = APP_SECRET;
    live.HOSPEDA_WHATSAPP_VERIFY_TOKEN = 'it-verify-token';
    live.HOSPEDA_WHATSAPP_ACCESS_TOKEN = 'it-access-token';
    live.HOSPEDA_WHATSAPP_PHONE_NUMBER_ID = '1234567890';
    live.HOSPEDA_WHATSAPP_GRAPH_API_VERSION = 'v26.0';
    live.HOSPEDA_WHATSAPP_DISPLAY_PHONE = '+5493442000000';
    live.HOSPEDA_WHATSAPP_PILOT_USER_IDS = undefined;
    // In-memory fallbacks for the reply windows and the link-attempt counter.
    live.HOSPEDA_REDIS_URL = undefined;
}

/** Puts the `env` keys back the way {@link configureEnv} found them. */
export function restoreEnv(): void {
    const live = liveEnv();
    for (const key of MUTATED_ENV_KEYS) live[key] = originalEnv[key];
}

/** Flips the assistant flag (AC-1). */
export function setAssistantEnabled(enabled: boolean): void {
    liveEnv().HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = enabled;
}

// ---------------------------------------------------------------------------
// Graph API fake
// ---------------------------------------------------------------------------

/** One message the assistant tried to send through the Graph API. */
export interface GraphOutbound {
    /** Recipient, digits only. */
    readonly to: string;
    readonly type: 'text' | 'interactive';
    /** Text body, or the body of the buttons message. */
    readonly body: string;
    readonly buttons: readonly { readonly id: string; readonly title: string }[];
    /** The wamid the fake answered with. */
    readonly wamid: string;
}

/** What {@link installGraphFake} gives back. */
export interface GraphFake {
    /** Everything sent to `graph.facebook.com/.../messages`, in order. */
    readonly sent: GraphOutbound[];
    /** Mark-as-read calls (message ids). */
    readonly reads: string[];
    /** Any request to a host other than the Graph API (must stay empty). */
    readonly strays: string[];
    readonly reset: () => void;
    readonly uninstall: () => void;
}

/**
 * Replaces the global `fetch` with a Graph API fake. The real WhatsApp client
 * and outbound sender run on top of it, so payload shapes are the production ones.
 *
 * @returns The recorder.
 */
export function installGraphFake(): GraphFake {
    const sent: GraphOutbound[] = [];
    const reads: string[] = [];
    const strays: string[] = [];
    let counter = 0;

    const fake = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (!url.startsWith('https://graph.facebook.com/')) {
            strays.push(url);
            return new Response('{}', { status: 200 });
        }
        const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        if (payload.status === 'read') {
            reads.push(String(payload.message_id));
            return Response.json({ success: true });
        }
        counter += 1;
        const wamid = `wamid.OUT.${counter}`;
        if (payload.type === 'interactive') {
            const interactive = payload.interactive as {
                body: { text: string };
                action: { buttons: { reply: { id: string; title: string } }[] };
            };
            sent.push({
                to: String(payload.to),
                type: 'interactive',
                body: interactive.body.text,
                buttons: interactive.action.buttons.map((b) => b.reply),
                wamid
            });
        } else {
            sent.push({
                to: String(payload.to),
                type: 'text',
                body: (payload.text as { body: string }).body,
                buttons: [],
                wamid
            });
        }
        return Response.json({ messages: [{ id: wamid }] });
    });
    vi.stubGlobal('fetch', fake);

    return {
        sent,
        reads,
        strays,
        reset: () => {
            sent.length = 0;
            reads.length = 0;
            strays.length = 0;
        },
        uninstall: () => vi.unstubAllGlobals()
    };
}

// ---------------------------------------------------------------------------
// Signed webhook payloads
// ---------------------------------------------------------------------------

/** `X-Hub-Signature-256` of `body` under `secret`. */
export function signBody(input: { readonly body: string; readonly secret?: string }): string {
    const digest = createHmac('sha256', input.secret ?? APP_SECRET)
        .update(input.body)
        .digest('hex');
    return `sha256=${digest}`;
}

/** Digits-only sender id Meta puts in `from` for an E.164 number. */
export const toWaId = (e164: string): string => e164.replace(/\D/g, '');

const envelope = (value: Record<string, unknown>): string =>
    JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
            {
                id: 'waba-it',
                changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', ...value } }]
            }
        ]
    });

const now = (): string => String(Math.floor(Date.now() / 1000));

/** Raw body of an inbound text message. */
export function textBody(input: {
    readonly wamid: string;
    readonly from: string;
    readonly text: string;
}): string {
    return envelope({
        messages: [
            {
                from: toWaId(input.from),
                id: input.wamid,
                timestamp: now(),
                type: 'text',
                text: { body: input.text }
            }
        ]
    });
}

/** Raw body of an inbound button reply. */
export function buttonBody(input: {
    readonly wamid: string;
    readonly from: string;
    readonly buttonId: string;
    readonly title: string;
}): string {
    return envelope({
        messages: [
            {
                from: toWaId(input.from),
                id: input.wamid,
                timestamp: now(),
                type: 'interactive',
                interactive: {
                    type: 'button_reply',
                    button_reply: { id: input.buttonId, title: input.title }
                }
            }
        ]
    });
}

/** Raw body of a delivery-status callback for one of OUR outbound messages. */
export function statusBody(input: {
    readonly wamid: string;
    readonly to: string;
    readonly status: 'sent' | 'delivered' | 'read' | 'failed';
}): string {
    return envelope({
        statuses: [
            {
                id: input.wamid,
                status: input.status,
                timestamp: now(),
                recipient_id: toWaId(input.to)
            }
        ]
    });
}

// ---------------------------------------------------------------------------
// Database fixtures
// ---------------------------------------------------------------------------

/** What {@link seedPremiumCatalog} created. */
export interface PremiumCatalog {
    readonly planId: string;
    readonly versionId: string;
}

/**
 * Resolves the accommodation Premium plan a database built from empty already
 * carries (the plan catalog ships in the migrations), makes sure its current
 * version holds the entitlements the owner tools need (it is immutable, so it
 * is checked, never patched), proves the WhatsApp keys
 * are NOT there yet, and then runs data-migration 0202 FOR REAL inside a
 * transaction, which is what adds the WhatsApp entitlement and the 300
 * interactions limit to every version of the plan.
 *
 * @returns Ids of the plan and its current version.
 */
export async function seedPremiumCatalog(): Promise<PremiumCatalog> {
    const db = getDb();
    const [found] = await db
        .select({ planId: plans.id, versionId: planVersions.id })
        .from(plans)
        .innerJoin(planVersions, eq(planVersions.planId, plans.id))
        .where(
            and(
                eq(plans.vertical, VerticalEnum.ACCOMMODATION),
                eq(plans.slug, PREMIUM_PLAN_SLUG),
                eq(planVersions.current, true)
            )
        );
    if (!found)
        throw new Error(`Plan ${PREMIUM_PLAN_SLUG} has no current version after db:migrate`);

    // A published version is immutable: the owner tools' keys must already be there.
    const held = await db
        .select({ key: planVersionEntitlements.key })
        .from(planVersionEntitlements)
        .where(eq(planVersionEntitlements.planVersionId, found.versionId));
    for (const key of ['view_basic_stats', 'edit_accommodation_info']) {
        if (!held.some((row) => row.key === key)) {
            throw new Error(`Plan ${PREMIUM_PLAN_SLUG} does not carry ${key} after db:migrate`);
        }
    }

    const already = await db
        .select({ key: planVersionEntitlements.key })
        .from(planVersionEntitlements)
        .where(
            and(
                eq(planVersionEntitlements.planVersionId, found.versionId),
                eq(planVersionEntitlements.key, 'whatsapp_assistant_access')
            )
        );
    if (already.length > 0)
        throw new Error('Premium already holds the WhatsApp key before 0202 ran');

    await db.transaction(async (tx) => {
        await grantMigration.up({
            db: tx,
            actor: { id: randomUUID(), roles: [RoleEnum.SUPER_ADMIN], permissions: [] },
            models: {},
            services: {},
            helpers: {}
        } as unknown as Parameters<typeof grantMigration.up>[0]);
    });
    return { planId: found.planId, versionId: found.versionId };
}

/** One seeded owner. */
export interface SeededOwner {
    readonly userId: string;
    readonly phone: string;
    readonly listingId: string;
}

/** Input of {@link seedOwner}. */
export interface SeedOwnerInput {
    readonly catalog: PremiumCatalog;
    /** Canonical E.164 number of the owner's phone. */
    readonly phone: string;
    /** Whether the phone is already linked (otherwise the test links it). */
    readonly linked: boolean;
    /** Whether the owner holds the Premium plan (a permanent grant on it). */
    readonly premium?: boolean;
}

/**
 * Seeds an owner: an active HOST account, one published accommodation, a
 * permanent grant anchored to the Premium plan, and (optionally) a link.
 *
 * @param input - See {@link SeedOwnerInput}.
 * @returns Ids of what was created.
 */
export async function seedOwner(input: SeedOwnerInput): Promise<SeededOwner> {
    const db = getDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `wa-flow-${randomUUID()}@example.test`,
            displayName: 'WhatsApp flow owner',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('Owner insert failed');
    await db.insert(userRole).values({ userId: user.id, role: RoleEnum.HOST });
    // A database built from empty has no role_permission rows (the seed writes them),
    // so the HOST hat is topped up with per-user grants for what the tools check.
    await db
        .insert(userPermission)
        .values(
            [PermissionEnum.ACCOMMODATION_UPDATE_OWN, PermissionEnum.CONVERSATION_VIEW_OWN].map(
                (permission) => ({ userId: user.id, permission, effect: 'grant' as const })
            )
        );

    const [destination] = await db
        .insert(destinations)
        .values({
            name: `WA flow ${randomUUID()}`,
            slug: `wa-flow-${randomUUID()}`,
            destinationType: 'CITY',
            level: 5,
            path: `/wa-flow-${randomUUID()}`,
            pathIds: randomUUID(),
            summary: 'WhatsApp flow fixture',
            description: 'WhatsApp flow fixture destination',
            location: { coordinates: { lat: '-32.49', long: '-58.23' } }
        })
        .returning({ id: destinations.id });
    if (!destination) throw new Error('Destination insert failed');
    const listingId = await createListing({
        ownerId: user.id,
        destinationId: destination.id,
        status: PublicationStatusEnum.PUBLISHED
    });

    if (input.premium !== false) {
        const [signer] = await db
            .insert(users)
            .values({
                email: `wa-flow-signer-${randomUUID()}@example.test`,
                displayName: 'Grant signer',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            })
            .returning({ id: users.id });
        if (!signer) throw new Error('Signer insert failed');
        const [grant] = await db
            .insert(permanentGrants)
            .values({
                beneficiaryUserId: user.id,
                grantedBy: signer.id,
                reason: 'WhatsApp flow fixture',
                includesAddons: false
            })
            .returning({ id: permanentGrants.id });
        if (!grant) throw new Error('Grant insert failed');
        await db.insert(permanentGrantVerticals).values({
            permanentGrantId: grant.id,
            vertical: VerticalEnum.ACCOMMODATION,
            planId: input.catalog.planId,
            floorPlanVersionId: input.catalog.versionId
        });
    }

    if (input.linked) {
        await db.insert(whatsappLinks).values({ userId: user.id, phoneE164: input.phone });
    }
    return { userId: user.id, phone: input.phone, listingId };
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

/** Polls until `read` returns a value (not `undefined`), or fails after `timeoutMs`. */
export async function waitFor<T>(input: {
    readonly what: string;
    readonly read: () => Promise<T | undefined>;
    readonly timeoutMs?: number;
}): Promise<T> {
    const deadline = Date.now() + (input.timeoutMs ?? 20_000);
    for (;;) {
        const value = await input.read();
        if (value !== undefined) return value;
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${input.what}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

/** The stored inbound row of a wamid, if any. */
export async function findInbound(wamid: string) {
    const [row] = await getDb()
        .select()
        .from(whatsappInboundMessages)
        .where(eq(whatsappInboundMessages.wamid, wamid));
    return row;
}

/** Waits until the inbound row of `wamid` reaches `status`. */
export async function waitForInboundStatus(input: {
    readonly wamid: string;
    readonly status: string;
}) {
    return waitFor({
        what: `inbound ${input.wamid} to be ${input.status}`,
        read: async () => {
            const row = await findInbound(input.wamid);
            return row?.status === input.status ? row : undefined;
        }
    });
}

/** Outbound ledger rows of one recipient, oldest first. */
export async function outboundRowsTo(phone: string) {
    return getDb()
        .select()
        .from(whatsappOutboundMessages)
        .where(eq(whatsappOutboundMessages.toPhone, phone))
        .orderBy(whatsappOutboundMessages.createdAt);
}

/** The active link of a user, if any. */
export async function findActiveLink(userId: string) {
    const [row] = await getDb()
        .select()
        .from(whatsappLinks)
        .where(and(eq(whatsappLinks.userId, userId), sql`${whatsappLinks.revokedAt} IS NULL`));
    return row;
}
