/**
 * HOS-2939 full cycle against a real database (AC-1, AC-5, AC-13, AC-15, AC-19,
 * AC-21): a number linked to account A sends account B's valid code, gets the
 * «Pedir revisión» button, taps it, an admin revokes A's link, the number is
 * told it is free, and the SAME code now links it to B.
 *
 * Real pipeline mounted by `initApp()`: signed webhook, ingest, inbound
 * processor, linking port, request service, admin routes, resolution, outbound
 * sender. Only the Meta Graph HTTP API is fake (see the fixtures).
 *
 * Run it alone (each run gets its own per-worker database, HOS-2799 F5):
 * `CI=true pnpm exec vitest run
 *  --config vitest.config.integration.ts test/integration/whatsapp/link-review.integration.test.ts`
 *
 * @module test/integration/whatsapp/link-review.integration
 */

process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';

import { eq, getDb, users, whatsappLinkReviewRequests, whatsappLinks } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { LINK_REVIEW_BUTTON_ID, WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../listing-publication/publication-routes.helpers';
import {
    configureEnv,
    findActiveLink,
    type GraphFake,
    installGraphFake,
    type PremiumCatalog,
    restoreEnv,
    seedOwner,
    seedPremiumCatalog,
    unseedPremiumCatalog,
    WEBHOOK_PATH,
    waitForInboundStatus
} from './whatsapp-flow.fixtures';
import { buttonBody, signBody, textBody } from './whatsapp-flow.payloads';

let app: ReturnType<typeof initApp>;
let graph: GraphFake;
let catalog: PremiumCatalog;
let wamidCounter = 0;

const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const REVIEWS = '/api/v1/admin/whatsapp-assistant/link-reviews';
const REASON = 'Verified with the new holder of the number';

const adminHeaders = () =>
    actorHeaders({
        id: ADMIN_ID,
        role: RoleEnum.ADMIN,
        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE]
    });

async function deliver(body: string, wamid: string) {
    const res = await app.request(WEBHOOK_PATH, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            'x-hub-signature-256': signBody({ body })
        },
        body
    });
    expect(res.status).toBe(200);
    return waitForInboundStatus({ wamid, status: 'done' });
}

const sendText = (phone: string, text: string) => {
    const wamid = `wamid.IT.lr.${++wamidCounter}`;
    return deliver(textBody({ wamid, from: phone, text }), wamid);
};

const tapReview = (phone: string) => {
    const wamid = `wamid.IT.lr.${++wamidCounter}`;
    return deliver(
        buttonBody({
            wamid,
            from: phone,
            buttonId: LINK_REVIEW_BUTTON_ID,
            title: 'Pedir revisión'
        }),
        wamid
    );
};

beforeAll(async () => {
    await testDb.setup();
    configureEnv();
    graph = installGraphFake();
    catalog = await seedPremiumCatalog();
    // `revoked_by` / `resolved_by` reference users: the admin must be a real row.
    await getDb().insert(users).values({
        id: ADMIN_ID,
        email: 'link-review-admin@example.test',
        displayName: 'Link review admin',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    });
    app = initApp();
}, 120_000);

afterAll(async () => {
    graph.uninstall();
    restoreEnv();
    await testDb.clean();
    if (catalog) await unseedPremiumCatalog(catalog);
    await testDb.teardown();
});

describe('HOS-2939: request, revoke, link again', () => {
    it('frees a number linked to another account after an admin review and links it to the requester', async () => {
        // Arrange: A holds the number; B issues a code from the panel.
        const phone = '+5493442900001';
        const holder = await seedOwner({ catalog, phone, linked: true });
        const requester = await seedOwner({ catalog, phone: '+5493442900002', linked: false });
        const codeRes = await app.request('/api/v1/protected/whatsapp-assistant/link-code', {
            method: 'POST',
            headers: actorHeaders({ id: requester.userId, role: RoleEnum.HOST, permissions: [] })
        });
        expect(codeRes.status).toBe(201);
        const { data } = (await codeRes.json()) as { data: { code: string } };

        // Act 1 (AC-1): the number sends B's code → the conflict button, nothing bound.
        graph.reset();
        await sendText(phone, data.code);
        expect(graph.sent).toHaveLength(1);
        expect(graph.sent[0]).toMatchObject({
            type: 'interactive',
            body: WHATSAPP_COPY.linkPhoneConflict,
            buttons: [{ id: LINK_REVIEW_BUTTON_ID, title: WHATSAPP_COPY.linkReviewButtonTitle }]
        });
        expect((await findActiveLink(holder.userId))?.phoneE164).toBe(phone);

        // Act 2 (AC-5, D-6): the tap opens ONE pending request that knows B.
        graph.reset();
        await tapReview(phone);
        expect(graph.sent.map((m) => m.body)).toEqual([WHATSAPP_COPY.linkReviewAck]);
        const [request] = await getDb()
            .select()
            .from(whatsappLinkReviewRequests)
            .where(eq(whatsappLinkReviewRequests.phoneE164, phone));
        expect(request).toMatchObject({ status: 'PENDING', requesterUserId: requester.userId });
        if (!request) throw new Error('no request');

        // Act 3: the admin sees it and revokes (AC-13, AC-19).
        const list = await app.request(REVIEWS, { headers: adminHeaders() });
        expect(list.status).toBe(200);
        const listed = (await list.json()) as { data: { items: Array<{ id: string }> } };
        expect(listed.data.items.map((i) => i.id)).toContain(request.id);

        graph.reset();
        const revoke = await app.request(`${REVIEWS}/${request.id}/revoke`, {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify({ reason: REASON })
        });
        expect(revoke.status).toBe(200);

        const [oldLink] = await getDb()
            .select()
            .from(whatsappLinks)
            .where(eq(whatsappLinks.userId, holder.userId));
        expect(oldLink).toMatchObject({
            revokedBy: ADMIN_ID,
            revokedReason: REASON,
            revokedKind: 'ADMIN'
        });
        expect(oldLink?.revokedAt).not.toBeNull();
        const [resolved] = await getDb()
            .select()
            .from(whatsappLinkReviewRequests)
            .where(eq(whatsappLinkReviewRequests.id, request.id));
        expect(resolved).toMatchObject({ status: 'REVOKED', resolvedBy: ADMIN_ID });
        expect(resolved?.requesterNotifiedAt).not.toBeNull();
        expect(graph.sent.map((m) => m.body)).toEqual([WHATSAPP_COPY.linkReviewApproved]);

        // AC-15: a second resolution is refused and changes nothing.
        const again = await app.request(`${REVIEWS}/${request.id}/reject`, {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify({ reason: REASON })
        });
        expect(again.status).toBe(409);
        expect(((await again.json()) as { error: { code: string } }).error.code).toBe(
            'LINK_REVIEW_NOT_PENDING'
        );

        // Act 4 (AC-21): the same, never-consumed code now links the number to B.
        graph.reset();
        await sendText(phone, data.code);
        expect((await findActiveLink(requester.userId))?.phoneE164).toBe(phone);
        // HOS-2971: a fresh link is answered with the Hospedín welcome.
        expect(graph.sent).toHaveLength(1);
        expect(graph.sent[0]?.body).toContain(WHATSAPP_COPY.linkWelcomeIntro);
    }, 60_000);
});
