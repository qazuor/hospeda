/**
 * HOS-55 U9.8: an inquiry to a complex or a hotel keeps which units were asked for.
 *
 * Drives the real routes against the real database: the anonymous path (send, click the
 * emailed link, read as the owner) and the signed-in one. The name of each unit is always
 * the server's, copied when the inquiry is sent, and only groups of that listing count.
 *
 * Endpoints:
 *   POST /api/v1/public/conversations/initiate
 *   GET  /api/v1/public/conversations/verify/:token
 *   POST /api/v1/protected/conversations/initiate
 *   GET  /api/v1/protected/conversations/owner/:id, /api/v1/protected/conversations/:id
 */
import { createHash, randomUUID } from 'node:crypto';
import {
    AccommodationUnitGroupModel,
    accommodationUnitGroups,
    accommodationUnits,
    ConversationModel,
    conversations,
    eq,
    getDb,
    messages
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { SignJWT } from 'jose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import { addGroup, addUnits, seedComplex } from '../helpers/public-units';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

/** Verification links the service really mailed, by recipient, newest last. */
const mailed = vi.hoisted(() => new Map<string, string[]>());

vi.mock('../../../src/lib/conversation-mailer', () => ({
    createConversationMailer: () => ({
        sendVerificationEmail: async (payload: {
            recipientEmail: string;
            verificationUrl: string;
        }) => {
            const links = mailed.get(payload.recipientEmail) ?? [];
            mailed.set(payload.recipientEmail, [...links, payload.verificationUrl]);
        },
        sendAccessLinkEmail: async () => undefined
    })
}));

const publicHeaders = {
    'content-type': 'application/json',
    'user-agent': 'vitest',
    accept: 'application/json'
};
const CONVERSATION_PERMISSIONS = [
    PermissionEnum.CONVERSATION_VIEW_OWN,
    PermissionEnum.CONVERSATION_REPLY_OWN
];
const MESSAGE = 'Hola, somos 8. ¿Tienen lugar?';
const ROUTES = ['public', 'protected'] as const;
type Route = (typeof ROUTES)[number];

interface InitiateBody {
    readonly data?: { readonly conversationId: string; readonly status?: string };
    readonly error?: { readonly code: string; readonly message: string };
}

describe('inquiry about units (HOS-55 U9.8)', () => {
    let app: ReturnType<typeof initApp>;
    let common: SeededPublicAccommodation;
    let complex: SeededPublicAccommodation;
    let coral: string;
    let jade: string;
    let guestHeaders: Record<string, string>;
    let ownerHeaders: Record<string, string>;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        mailed.clear();
        common = await seedPublicAccommodation();
        complex = await seedComplex(common);
        coral = await addGroup(complex.id, { name: 'Cabaña Coral', capacity: 4 });
        jade = await addGroup(complex.id, { name: 'Cabaña Jade', capacity: 2, sortOrder: 1 });
        await addUnits(complex.id, coral, 2);
        await addUnits(complex.id, jade, 1);
        const guest = await createMockActorUser({ label: 'units-guest' });
        guestHeaders = buildMockActorHeaders({
            actorId: guest.id,
            permissions: CONVERSATION_PERMISSIONS
        });
        ownerHeaders = buildMockActorHeaders({
            actorId: common.ownerId,
            permissions: CONVERSATION_PERMISSIONS
        });
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const newEmail = () => `units-${randomUUID()}@example.test`;

    /** Sends an inquiry through one of the two routes. */
    const send = async ({
        route,
        extra = {},
        email = newEmail(),
        listingId = complex.id
    }: {
        readonly route: Route;
        readonly extra?: Record<string, unknown>;
        readonly email?: string;
        readonly listingId?: string;
    }) => {
        const response = await app.request(`/api/v1/${route}/conversations/initiate`, {
            method: 'POST',
            headers: route === 'public' ? publicHeaders : guestHeaders,
            body: JSON.stringify({
                accommodationId: listingId,
                message: MESSAGE,
                ...(route === 'public' ? { guestName: 'Ana', guestEmail: email } : {}),
                ...extra
            })
        });
        const body = (await response.json()) as InitiateBody;
        return { status: response.status, body, id: body.data?.conversationId ?? '' };
    };

    const readRow = async (id: string) => {
        const [row] = await getDb().select().from(conversations).where(eq(conversations.id, id));
        if (!row) throw new Error('the conversation was not stored');
        return row;
    };

    const readBodies = async (id: string) =>
        (await getDb().select().from(messages).where(eq(messages.conversationId, id))).map(
            (message) => message.body
        );

    /** Follows a verification link and answers where it redirected to. */
    const follow = async (link: string | undefined) => {
        const url = new URL(link ?? '');
        const response = await app.request(`${url.pathname}${url.search}`, {
            headers: publicHeaders
        });
        return response.headers.get('location') ?? '';
    };

    const getConversation = async ({
        path,
        headers
    }: {
        readonly path: string;
        readonly headers: Record<string, string>;
    }) => {
        const response = await app.request(path, { headers });
        expect(response.status).toBe(200);
        return ((await response.json()) as { data: { conversation: Record<string, unknown> } }).data
            .conversation;
    };

    const asOwner = (id: string) =>
        getConversation({
            path: `/api/v1/protected/conversations/owner/${id}`,
            headers: ownerHeaders
        });

    describe('what the owner sees (AC-10.2)', () => {
        const stay = { checkIn: '2099-01-10', checkOut: '2099-01-14', guests: 8 };

        it('anonymous: send, confirm the email, read as the owner', async () => {
            const email = newEmail();
            const expected = [
                { unitGroupId: coral, name: 'Cabaña Coral', count: 2 },
                { unitGroupId: jade, name: 'Cabaña Jade', count: 1 }
            ];
            const sent = await send({
                route: 'public',
                email,
                extra: {
                    ...stay,
                    requestedUnits: [
                        { unitGroupId: coral, count: 2 },
                        { unitGroupId: jade, count: 1 }
                    ]
                }
            });
            expect(sent.status).toBe(200);
            expect((await readRow(sent.id)).status).toBe('PENDING_VERIFICATION');

            const target = await follow(mailed.get(email)?.at(-1));
            expect(target).toContain('/guest/messages/');
            expect(target).not.toContain('verify-expired');

            expect(await asOwner(sent.id)).toMatchObject({ ...stay, requestedUnits: expected });
            expect(await readBodies(sent.id)).toEqual([MESSAGE]);

            // The token thread shows no booking data, dates and guests included (SPEC-210).
            const token = target.split('/guest/messages/')[1]?.split(/[/?]/)[0] ?? '';
            const asGuest = await getConversation({
                path: `/api/v1/public/conversations/guest/${token}`,
                headers: publicHeaders
            });
            expect(asGuest.id).toBe(sent.id);
            expect(asGuest).not.toHaveProperty('requestedUnits');
        });

        it('signed in: both the owner and the guest read the units', async () => {
            const sent = await send({
                route: 'protected',
                extra: { ...stay, requestedUnits: [{ unitGroupId: coral, count: 2 }] }
            });
            expect(sent.status).toBe(201);
            const expected = {
                ...stay,
                requestedUnits: [{ unitGroupId: coral, name: 'Cabaña Coral', count: 2 }]
            };
            expect(await asOwner(sent.id)).toMatchObject(expected);
            expect(
                await getConversation({
                    path: `/api/v1/protected/conversations/${sent.id}`,
                    headers: guestHeaders
                })
            ).toMatchObject(expected);
        });
    });

    describe.each(ROUTES)('%s route', (route) => {
        const ok = route === 'public' ? 200 : 201;

        it.each([
            ['absent', {}],
            ['an empty list', { requestedUnits: [] }]
        ])('is a general inquiry when the units are %s (AC-10.3)', async (_label, extra) => {
            const sent = await send({ route, extra });
            expect(sent.status).toBe(ok);
            expect((await readRow(sent.id)).requestedUnits).toBeNull();
        });

        it.each([
            ['draft', { status: 'DRAFT' as const }],
            ['stored', { status: 'STORED' as const, storedAt: new Date() }],
            ['out of service', { outOfService: true }],
            ['deleted', { deletedAt: new Date() }]
        ])('keeps the name of a group whose units are all %s (AC-10.4)', async (_label, change) => {
            await getDb()
                .update(accommodationUnits)
                .set(change)
                .where(eq(accommodationUnits.unitGroupId, coral));
            const sent = await send({
                route,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            expect(sent.status).toBe(ok);
            expect((await readRow(sent.id)).requestedUnits).toEqual([
                { unitGroupId: coral, name: 'Cabaña Coral', count: 1 }
            ]);
        });

        it('answers the same 422 for a foreign, an unknown and a deleted group, and writes nothing (AC-10.5)', async () => {
            const other = await seedComplex(common);
            const foreign = await addGroup(other.id, { name: 'Suite Ajena' });
            const deleted = await addGroup(complex.id, { deletedAt: new Date() });
            const errors: unknown[] = [];
            for (const unitGroupId of [foreign, randomUUID(), deleted]) {
                const sent = await send({
                    route,
                    extra: {
                        requestedUnits: [
                            { unitGroupId: coral, count: 1 },
                            { unitGroupId, count: 1 }
                        ]
                    }
                });
                expect(sent.status).toBe(422);
                expect(sent.body.error?.code).toBe('UNIT_GROUP_NOT_IN_LISTING');
                errors.push(sent.body.error);
            }
            expect(errors[1]).toEqual(errors[0]);
            expect(errors[2]).toEqual(errors[0]);
            expect(JSON.stringify(errors)).not.toContain('Suite Ajena');
            expect(await getDb().select().from(conversations)).toHaveLength(0);
            expect(mailed.size).toBe(0);
        });

        it('does not refuse more people than the largest unit holds (AC-10.6)', async () => {
            const sent = await send({
                route,
                extra: { guests: 100, requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            expect(sent.status).toBe(ok);
            expect((await readRow(sent.id)).guests).toBe(100);
        });

        it('adds up the lines of a repeated group', async () => {
            const sent = await send({
                route,
                extra: {
                    requestedUnits: [
                        { unitGroupId: coral, count: 1 },
                        { unitGroupId: coral.toUpperCase(), count: 2 }
                    ]
                }
            });
            expect(sent.status).toBe(ok);
            expect((await readRow(sent.id)).requestedUnits).toEqual([
                { unitGroupId: coral, name: 'Cabaña Coral', count: 3 }
            ]);
        });

        it('refuses a name sent by the client with a 400', async () => {
            const sent = await send({
                route,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 1, name: 'Gratis' }] }
            });
            expect(sent.status).toBe(400);
            expect(await getDb().select().from(conversations)).toHaveLength(0);
        });

        it('common listing: stores NULL, and refuses units with the same 422, without looking for groups', async () => {
            const findGroups = vi.spyOn(
                AccommodationUnitGroupModel.prototype,
                'findByAccommodation'
            );
            const plain = await send({ route, listingId: common.id, extra: { guests: 2 } });
            expect(plain.status).toBe(ok);
            expect(await readRow(plain.id)).toMatchObject({ guests: 2, requestedUnits: null });

            const refused = await send({
                route,
                listingId: common.id,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            expect(refused.status).toBe(422);
            expect(refused.body.error?.code).toBe('UNIT_GROUP_NOT_IN_LISTING');
            expect(await getDb().select().from(conversations)).toHaveLength(1);
            expect(findGroups).not.toHaveBeenCalled();
        });
    });

    describe('between sending and confirming', () => {
        it.each([
            ['renamed', { name: 'Otro nombre' }],
            ['deleted', { deletedAt: new Date() }]
        ])('delivers the name chosen when the group was %s (AC-10.4, AC-10.7)', async (_label, change) => {
            const email = newEmail();
            const sent = await send({
                route: 'public',
                email,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 2 }] }
            });
            await getDb()
                .update(accommodationUnitGroups)
                .set(change)
                .where(eq(accommodationUnitGroups.id, coral));

            expect(await follow(mailed.get(email)?.at(-1))).toContain('/guest/messages/');
            expect((await asOwner(sent.id)).requestedUnits).toEqual([
                { unitGroupId: coral, name: 'Cabaña Coral', count: 2 }
            ]);
        });

        it('delivers the units when they stopped being visible', async () => {
            const email = newEmail();
            const sent = await send({
                route: 'public',
                email,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 2 }] }
            });
            await getDb()
                .update(accommodationUnits)
                .set({ status: 'DRAFT' })
                .where(eq(accommodationUnits.unitGroupId, coral));

            expect(await follow(mailed.get(email)?.at(-1))).toContain('/guest/messages/');
            expect((await asOwner(sent.id)).requestedUnits).toEqual([
                { unitGroupId: coral, name: 'Cabaña Coral', count: 2 }
            ]);
        });

        it('binds the units to the link: a re-submit replaces them and only its link delivers', async () => {
            const email = newEmail();
            const ask = (unitGroupId: string) =>
                send({
                    route: 'public',
                    email,
                    extra: { requestedUnits: [{ unitGroupId, count: 1 }] }
                });
            const first = await ask(coral);
            const second = await ask(jade);
            expect(second.body.data).toEqual({ status: 'resent', conversationId: first.id });

            expect(await follow(mailed.get(email)?.[0])).toContain('verify-expired');
            expect((await readRow(first.id)).status).toBe('PENDING_VERIFICATION');

            expect(await follow(mailed.get(email)?.[1])).toContain('/guest/messages/');
            expect((await asOwner(first.id)).requestedUnits).toEqual([
                { unitGroupId: jade, name: 'Cabaña Jade', count: 1 }
            ]);
        });

        it('a re-submit without units clears them', async () => {
            const email = newEmail();
            const first = await send({
                route: 'public',
                email,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            await send({ route: 'public', email });
            expect((await readRow(first.id)).requestedUnits).toBeNull();
        });

        it('does not deliver units that were replaced while the link was being confirmed', async () => {
            const email = newEmail();
            const sent = await send({
                route: 'public',
                email,
                extra: { requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            // The row is read and its hash checked; a re-submit lands before the claim.
            const readById = ConversationModel.prototype.findById;
            vi.spyOn(ConversationModel.prototype, 'findById').mockImplementationOnce(
                async function (this: ConversationModel, ...args) {
                    const row = await readById.apply(this, args);
                    await getDb()
                        .update(conversations)
                        .set({
                            requestedUnits: [{ unitGroupId: jade, name: 'Cabaña Jade', count: 9 }]
                        })
                        .where(eq(conversations.id, sent.id));
                    return row;
                }
            );

            expect(await follow(mailed.get(email)?.[0])).toContain('verify-expired');
            expect((await readRow(sent.id)).status).toBe('PENDING_VERIFICATION');
            expect(await readBodies(sent.id)).toEqual([]);
        });

        it('a link mailed before the units existed still verifies', async () => {
            const sent = await send({ route: 'public', extra: { guests: 2 } });
            // The serialization of those links, written out: six fields and no units.
            const payloadHash = createHash('sha256')
                .update(JSON.stringify([MESSAGE, 'Ana', null, null, null, 2]), 'utf8')
                .digest('hex');
            const token = await new SignJWT({ conversationId: sent.id, payloadHash })
                .setProtectedHeader({ alg: 'HS256' })
                .setExpirationTime('24h')
                .sign(new TextEncoder().encode(env.HOSPEDA_BETTER_AUTH_SECRET));

            const target = await follow(
                `http://localhost:3001/api/v1/public/conversations/verify/${token}`
            );
            expect(target).toContain('/guest/messages/');
            expect(await readBodies(sent.id)).toEqual([MESSAGE]);
        });
    });

    describe('writing again to the same listing', () => {
        it('appends the message and keeps the units and guests of the first inquiry', async () => {
            const first = await send({
                route: 'protected',
                extra: { guests: 4, requestedUnits: [{ unitGroupId: coral, count: 1 }] }
            });
            const second = await send({
                route: 'protected',
                extra: { guests: 2, requestedUnits: [{ unitGroupId: jade, count: 1 }] }
            });
            expect(second.status).toBe(201);
            expect(second.id).toBe(first.id);
            expect(await readBodies(first.id)).toHaveLength(2);
            expect(await readRow(first.id)).toMatchObject({
                guests: 4,
                requestedUnits: [{ unitGroupId: coral, name: 'Cabaña Coral', count: 1 }]
            });
        });

        it('refuses a foreign group before adding the message', async () => {
            const first = await send({ route: 'protected' });
            const second = await send({
                route: 'protected',
                extra: { requestedUnits: [{ unitGroupId: randomUUID(), count: 1 }] }
            });
            expect(second.status).toBe(422);
            expect(await readBodies(first.id)).toHaveLength(1);
        });
    });

    it('the owner still reads the name after the group is gone from the database (AC-10.7)', async () => {
        const sent = await send({
            route: 'protected',
            extra: { requestedUnits: [{ unitGroupId: coral, count: 2 }] }
        });
        await getDb().delete(accommodationUnitGroups).where(eq(accommodationUnitGroups.id, coral));
        expect((await asOwner(sent.id)).requestedUnits).toEqual([
            { unitGroupId: coral, name: 'Cabaña Coral', count: 2 }
        ]);
    });
});
