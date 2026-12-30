/**
 * Converting a listing over the real routes, from the request of its owner to its application
 * (HOS-4054): what each side reads and writes, the refusals the state of the listings gives, and the
 * feature turned off. Retries, races and what fails after the commit are in
 * `conversion-apply-route.integration.test.ts`.
 */
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    auditLogEntries,
    eq,
    getDb
} from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum } from '@repo/schemas';
import { clearFeatureFlagCache } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
});

import { initApp } from '../../../src/app';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    acceptedConversion,
    commonListing,
    everything,
    listingRow,
    NOW,
    ownerWithUnits,
    unitsOf
} from './apply-conversion.helpers';
import {
    type Answer,
    atOneAddress,
    callAdmin,
    callOwner,
    completePlan,
    setFamiliesFlag
} from './conversion-routes.helpers';
import { createOwner, ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

const { PUBLISHED } = PublicationStatusEnum;
let app: ReturnType<typeof initApp>;
let adminId: string;
let ownerId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    await setFamiliesFlag(true);
    adminId = (await createOwner()).id;
    ownerId = await ownerWithUnits(3);
});
// The rows are committed, and the database is shared with the other suites of the worker.
afterEach(async () => {
    await testDb.clean();
    clearFeatureFlagCache();
});
afterAll(async () => testDb.teardown());

const admin = (method: string, path?: string, body?: unknown) =>
    callAdmin(app, adminId, method, path, body);
const owner = (method: string, path: string, body?: unknown, id = ownerId) =>
    callOwner(app, id, method, path, body);
const listing = (id = ownerId) => commonListing(id, PUBLISHED);
const conversionRow = async (id: string) =>
    (
        await getDb()
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.id, id))
    )[0];

/** A request of the owner, prepared by the admin. */
async function prepared(targetId: string, sourceIds: readonly string[] = []) {
    const { data } = await owner('POST', `${targetId}/conversion-requests`, {
        sourceIds,
        note: 'Note of the owner'
    });
    const { proposal } = (await admin('GET', `/${data.id}`)).data;
    const saved = await admin('PUT', `/${data.id}/plan`, { plan: completePlan(proposal) });
    return { id: data.id, saved };
}

describe('the whole way', () => {
    it('the owner asks, the admin prepares and sends, the owner accepts, the admin applies', async () => {
        const [targetId, sourceId] = [await listing(), await listing()];
        await atOneAddress(ownerId);
        const before = [await listingRow(targetId), await listingRow(sourceId)];

        const asked = await owner('POST', `${targetId}/conversion-requests`, {
            sourceIds: [sourceId],
            note: 'Note of the owner'
        });
        expect(asked).toMatchObject({ status: 201, data: { kind: 'MERGE', status: 'REQUESTED' } });
        const { id } = asked.data;
        // AC-17.2: those two listings, and none of them changes.
        const sources = await getDb()
            .select()
            .from(accommodationConversionSources)
            .where(eq(accommodationConversionSources.conversionId, id));
        expect(sources.map(({ accommodationId }) => accommodationId).sort()).toEqual(
            [targetId, sourceId].sort()
        );
        expect([await listingRow(targetId), await listingRow(sourceId)]).toEqual(before);
        // AC-17.3: the same one, with its status.
        expect(
            await owner('POST', `${targetId}/conversion-requests`, { sourceIds: [sourceId] })
        ).toMatchObject({
            status: 200,
            data: { id, status: 'REQUESTED', alreadyExisted: true }
        });
        // The one that joins sees it too.
        expect((await owner('GET', `${sourceId}/conversion`)).data).toMatchObject({
            id,
            preview: null,
            planHash: null
        });

        const page = await admin('GET', '?status=REQUESTED');
        expect(page.data).toMatchObject({
            items: [{ id, listingCount: 2, status: 'REQUESTED' }],
            pagination: { total: 1 }
        });
        const detail = await admin('GET', `/${id}`);
        expect(detail.data).toMatchObject({ note: 'Note of the owner', plan: null });
        expect(detail.data).not.toHaveProperty('snapshot');
        const plan = completePlan(detail.data.proposal);
        expect((await admin('PUT', `/${id}/plan`, { plan })).data.status).toBe('PREPARED');
        expect((await admin('GET', `/${id}/preview`)).data).toMatchObject({
            preview: { impediments: [] },
            planHash: expect.any(String)
        });
        // The owner does not see it until it is sent.
        expect((await owner('GET', `${targetId}/conversion`)).data.preview).toBeNull();
        expect((await admin('POST', `/${id}/send`)).data.status).toBe('SENT');

        // AC-18.2
        expect(await admin('POST', `/${id}/apply`)).toMatchObject({
            status: 409,
            error: { code: 'CONVERSION_NOT_ACCEPTED' }
        });

        const seen = await owner('GET', `${targetId}/conversion`);
        expect(Object.keys(seen.data).sort()).toEqual([
            'acceptedAt',
            'createdAt',
            'id',
            'kind',
            'planHash',
            'preview',
            'status',
            'targetAccommodationId',
            'targetFamily'
        ]);
        expect(JSON.stringify(seen.data)).not.toContain(adminId);
        expect(JSON.stringify(seen.data)).not.toContain('Note of the owner');
        const accepted = await owner('POST', `${targetId}/conversion/${id}/accept`, {
            planHash: seen.data.planHash
        });
        expect(accepted).toMatchObject({ status: 200, data: { status: 'ACCEPTED' } });

        expect(await admin('POST', `/${id}/apply`)).toMatchObject({
            status: 200,
            data: { status: 'APPLIED', appliedById: adminId }
        });
        expect(await listingRow(targetId)).toMatchObject({ family: 'COMPLEX', id: targetId });
        expect(await unitsOf(targetId)).toHaveLength(2);
        expect((await listingRow(sourceId)).deletedAt).not.toBeNull();
        // Applied, it is still read, and nothing is left open.
        expect((await admin('GET', `/${id}`)).data).toMatchObject({
            status: 'APPLIED',
            proposal: null,
            listings: [{}, {}]
        });
        expect((await owner('GET', `${targetId}/conversion`)).data).toBeNull();

        // Each change of the admin is registered twice: before and after.
        const audit = await getDb()
            .select()
            .from(auditLogEntries)
            .where(eq(auditLogEntries.targetId, id));
        const results = audit.filter(({ intentId }) => intentId !== null);
        expect(results).toHaveLength(audit.length / 2);
        expect(
            results.map(({ entity, action, actorId, statusCode }) => ({
                entity,
                action,
                actorId,
                statusCode
            }))
        ).toEqual(
            expect.arrayContaining([
                {
                    entity: 'accommodation-conversions',
                    action: 'apply',
                    actorId: adminId,
                    statusCode: 409
                },
                {
                    entity: 'accommodation-conversions',
                    action: 'apply',
                    actorId: adminId,
                    statusCode: 200
                }
            ])
        );
    });

    it('the owner declines it, and may ask again', async () => {
        const targetId = await listing();
        const { id } = await prepared(targetId);
        await admin('POST', `/${id}/send`);
        expect(await owner('POST', `${targetId}/conversion/${id}/decline`)).toMatchObject({
            status: 200,
            data: { status: 'DECLINED' }
        });
        expect(
            await owner('POST', `${targetId}/conversion-requests`, { sourceIds: [] })
        ).toMatchObject({ status: 201, data: { alreadyExisted: false } });
    });
});

describe('a conversion of somebody else', () => {
    it('is a 404 for another owner, and through another listing of the same one', async () => {
        const [targetId, otherId] = [await listing(), await listing()];
        const { id } = await prepared(targetId);
        await admin('POST', `/${id}/send`);
        const { planHash } = (await owner('GET', `${targetId}/conversion`)).data;
        const stranger = await ownerWithUnits(3);
        const ofStranger = await listing(stranger);

        const answers: Answer[] = [];
        for (const [who, through] of [
            [stranger, targetId],
            [stranger, ofStranger],
            [ownerId, otherId]
        ] as const) {
            answers.push(
                await owner('POST', `${through}/conversion/${id}/accept`, { planHash }, who),
                await owner('POST', `${through}/conversion/${id}/decline`, undefined, who)
            );
        }
        answers.push(
            await owner('GET', `${targetId}/conversion`, undefined, stranger),
            await owner('POST', `${targetId}/conversion-requests`, { sourceIds: [] }, stranger)
        );

        expect(answers.map(({ status }) => status)).toEqual(Array(8).fill(404));
        expect((await owner('GET', `${otherId}/conversion`)).data).toBeNull();
        expect(await conversionRow(id)).toMatchObject({ status: 'SENT', acceptedAt: null });
    });
});

describe('what stops it', () => {
    it('a hash of another preview is not an acceptance, and a later change undoes one (AC-18.3)', async () => {
        const targetId = await listing();
        const { id } = await prepared(targetId);
        await admin('POST', `/${id}/send`);
        const { planHash } = (await owner('GET', `${targetId}/conversion`)).data;
        const accept = (hash: string) =>
            owner('POST', `${targetId}/conversion/${id}/accept`, { planHash: hash });

        expect(await accept('a'.repeat(64))).toMatchObject({
            status: 409,
            error: { code: 'CONVERSION_STALE' }
        });
        expect((await conversionRow(id))?.status).toBe('SENT');

        // The plan changed after the owner read it: the hash they saw no longer serves.
        const { plan } = (await admin('GET', `/${id}`)).data as unknown as {
            plan: { texts: object; groups: { name: string }[] };
        };
        await admin('PUT', `/${id}/plan`, {
            plan: { ...plan, groups: plan.groups.map((group) => ({ ...group, name: 'Otra' })) }
        });
        await admin('POST', `/${id}/send`);
        expect((await accept(planHash)).error?.code).toBe('CONVERSION_STALE');

        const fresh = (await owner('GET', `${targetId}/conversion`)).data.planHash;
        expect(fresh).not.toBe(planHash);
        expect((await accept(fresh)).status).toBe(200);
        await getDb()
            .update(accommodations)
            .set({ price: { price: 9000, currency: 'ARS' } })
            .where(eq(accommodations.id, targetId));
        expect(await admin('POST', `/${id}/apply`)).toMatchObject({
            status: 409,
            error: { code: 'CONVERSION_STALE' }
        });
        expect(await unitsOf(targetId)).toEqual([]);
    });

    it('a change after it was sent leaves nothing to accept until it is sent again (AC-18.3)', async () => {
        const targetId = await listing();
        const { id } = await prepared(targetId);
        await admin('POST', `/${id}/send`);
        const read = async () => (await owner('GET', `${targetId}/conversion`)).data;
        expect((await read()).planHash).toEqual(expect.any(String));

        await getDb()
            .update(accommodations)
            .set({ price: { price: 9000, currency: 'ARS' } })
            .where(eq(accommodations.id, targetId));
        expect(await read()).toMatchObject({ status: 'SENT', preview: null, planHash: null });

        const { plan } = (await admin('GET', `/${id}`)).data as unknown as { plan: object };
        await admin('PUT', `/${id}/plan`, { plan });
        await admin('POST', `/${id}/send`);
        const { planHash } = await read();
        expect(
            await owner('POST', `${targetId}/conversion/${id}/accept`, { planHash })
        ).toMatchObject({ status: 200 });
    });

    it('a plan that covers no units (AC-18.4)', async () => {
        const common = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
        const targetId = await listing(common);
        const { conversionId } = await acceptedConversion(common, targetId);
        const before = await listingRow(targetId);

        expect(await admin('POST', `/${conversionId}/apply`)).toMatchObject({
            status: 409,
            error: { code: 'CONVERSION_PLAN_REQUIRED' }
        });
        expect(await listingRow(targetId)).toEqual(before);
        expect((await conversionRow(conversionId))?.status).toBe('ACCEPTED');
        // The preview reads the same plan.
        expect((await admin('GET', `/${conversionId}/preview`)).data.preview).toMatchObject({
            plan: { planRequired: true }
        });
    });

    it('listings of two owners, deleted or moderated (AC-18.12)', async () => {
        const targetId = await listing();
        const foreign = await listing(await ownerWithUnits(3));
        const deleted = await listing();
        const moderated = await listing();
        const set = (id: string, values: object) =>
            getDb().update(accommodations).set(values).where(eq(accommodations.id, id));
        await set(deleted, { deletedAt: NOW });
        await set(moderated, { publicationStatus: PublicationStatusEnum.MODERATED });

        for (const sourceId of [foreign, deleted, moderated]) {
            const refused = { status: 422, error: { code: 'CONVERSION_SOURCES_INVALID' } };
            // An owner is not told that a listing of somebody else exists.
            expect(
                await owner('POST', `${targetId}/conversion-requests`, { sourceIds: [sourceId] })
            ).toMatchObject(sourceId === foreign ? { status: 404 } : refused);
            expect(
                await admin('POST', '', {
                    kind: 'MERGE',
                    targetId,
                    sourceIds: [sourceId],
                    targetFamily: 'COMPLEX'
                })
            ).toMatchObject(refused);
        }
        expect(await getDb().select().from(accommodationConversions)).toEqual([]);
    });

    it('listings at two addresses (AC-18.16)', async () => {
        const [targetId, sourceId] = [await listing(), await listing()];
        await atOneAddress(ownerId);
        await getDb()
            .update(accommodations)
            .set({
                location: {
                    state: 'Entre Rios',
                    country: 'Argentina',
                    coordinates: { lat: '-32.48', long: '-58.23' },
                    street: 'Urquiza',
                    number: '1'
                } as never
            })
            .where(eq(accommodations.id, sourceId));
        const { id, saved } = await prepared(targetId, [sourceId]);
        expect(saved.status).toBe(200);

        expect(await admin('POST', `/${id}/send`)).toMatchObject({
            status: 422,
            error: { code: 'CONVERSION_ADDRESS_MISMATCH' }
        });
        expect((await conversionRow(id))?.status).toBe('PREPARED');
    });

    it('prices in two currencies (AC-18.18)', async () => {
        const [targetId, sourceId] = [await listing(), await listing()];
        await atOneAddress(ownerId);
        await getDb()
            .update(accommodations)
            .set({ price: { price: 90, currency: 'USD' } })
            .where(eq(accommodations.id, sourceId));
        const { id, saved } = await prepared(targetId, [sourceId]);
        expect(saved.status).toBe(200);

        expect(await admin('POST', `/${id}/send`)).toMatchObject({
            status: 422,
            error: { code: 'CONVERSION_CURRENCY_MISMATCH' }
        });
        expect((await conversionRow(id))?.status).toBe('PREPARED');
    });
});

describe('with complexes and hotels turned off', () => {
    it('nothing new is asked, one in course is applied, and a common listing is the same', async () => {
        const [targetId, otherId] = [await listing(), await listing()];
        const world = await acceptedConversion(ownerId, targetId);
        const withIt = await owner('GET', otherId);
        await setFamiliesFlag(false);
        const before = await everything();

        const refused = { status: 422, error: { code: 'FAMILY_NOT_AVAILABLE' } };
        expect(
            await owner('POST', `${otherId}/conversion-requests`, { sourceIds: [] })
        ).toMatchObject(refused);
        expect(
            await admin('POST', '', {
                kind: 'CONVERT',
                targetId: otherId,
                sourceIds: [],
                targetFamily: 'COMPLEX'
            })
        ).toMatchObject(refused);
        const { audit_log_entries: _before, ...tables } = before;
        const { audit_log_entries: _after, ...after } = await everything();
        expect(after).toEqual(tables);

        expect(await admin('POST', `/${world.conversionId}/apply`)).toMatchObject({
            status: 200,
            data: { status: 'APPLIED' }
        });
        expect(await unitsOf(targetId)).toHaveLength(1);
        const without = await owner('GET', otherId);
        expect(without.status).toBe(withIt.status);
        expect(without.data).toEqual(withIt.data);
    });
});

describe('GET /admin/accommodations/:id', () => {
    it('still reads a listing', async () => {
        const id = await listing();
        const response = await app.request(`/api/v1/admin/accommodations/${id}`, {
            headers: {
                'user-agent': 'vitest',
                'x-mock-actor-id': adminId,
                'x-mock-actor-role': 'ADMIN',
                'x-mock-actor-permissions': JSON.stringify([
                    'access.panelAdmin',
                    'accommodation.viewAll'
                ])
            }
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ data: { id } });
    });
});
