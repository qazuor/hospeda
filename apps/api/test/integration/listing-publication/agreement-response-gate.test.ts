import {
    accommodations,
    accountClaimListings,
    agreements,
    agreementVersions,
    eq,
    getDb,
    trials,
    userRole
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { lockCustomerRow } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { publishClaimedListings } from '../../../src/services/account-claim/account-claim-publication';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing,
    ensurePublicationCatalog,
    MATRIX_NOW,
    publicationControls,
    readResponse,
    readVerticalStatus,
    resetPublicationControls
} from './publication-routes.helpers';

vi.mock('../../../src/utils/listing-publication/ports', async (importOriginal) => {
    const { buildMatrixPublicationPorts } = await import('./publication-routes.helpers');
    return buildMatrixPublicationPorts(await importOriginal());
});

const app = initApp({ clock: { now: () => MATRIX_NOW } });
const verticals = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;
type OfferStatus = 'OFFERED' | 'ACTIVE' | 'WITHDRAWN';
const paths = { accommodation: 'accommodations', venue: 'venues', experience: 'experiences' };
const hatFor = {
    accommodation: RoleEnum.HOST,
    venue: RoleEnum.VENUE_OWNER,
    experience: RoleEnum.EXPERIENCE_OWNER
} as const;

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
beforeEach(resetPublicationControls);
afterAll(async () => testDb.teardown());

describe.each(verticals)('unanswered agreement publication: %s', (vertical) => {
    async function status(listingId: string) {
        if (vertical !== VerticalEnum.ACCOMMODATION) return readVerticalStatus(vertical, listingId);
        const [row] = await getDb()
            .select({ status: accommodations.publicationStatus })
            .from(accommodations)
            .where(eq(accommodations.id, listingId));
        return row?.status;
    }
    async function fixture() {
        await ensurePublicationCatalog(vertical);
        const owner = await createOwner();
        const destinationId = await createVerticalDestination();
        const listingId =
            vertical === VerticalEnum.ACCOMMODATION
                ? await createListing({
                      ownerId: owner.id,
                      destinationId,
                      status: PublicationStatusEnum.DRAFT
                  })
                : await createVerticalListing({
                      vertical,
                      ownerId: owner.id,
                      destinationId,
                      status: PublicationStatusEnum.DRAFT
                  });
        return { owner, listingId };
    }
    async function offerTo(
        ownerId: string,
        tx = getDb(),
        {
            agreementStatus = 'OFFERED',
            versionStatus = 'OFFERED'
        }: { agreementStatus?: OfferStatus; versionStatus?: OfferStatus } = {}
    ) {
        const [agreement] = await tx
            .insert(agreements)
            .values({
                customerUserId: ownerId,
                tradeName: 'Pending proposal',
                status: agreementStatus,
                endedAt: agreementStatus === 'WITHDRAWN' ? MATRIX_NOW : null,
                endReason: agreementStatus === 'WITHDRAWN' ? 'WITHDRAWN' : null,
                createdBy: ownerId
            })
            .returning();
        if (!agreement) throw new Error('Missing agreement fixture');
        // Deliberately no response-state row or lines: the gate is owner-wide.
        await tx.insert(agreementVersions).values({
            agreementId: agreement.id,
            versionNumber: 1,
            paymentMethod: 'CARD',
            amountMinor: 10000,
            cycle: 'monthly',
            graceDays: 0,
            changeKind: 'INITIAL',
            status: versionStatus,
            activatedAt: versionStatus === 'ACTIVE' ? MATRIX_NOW : null,
            closedAt: versionStatus === 'WITHDRAWN' ? MATRIX_NOW : null,
            createdBy: ownerId
        });
    }
    async function offeredFixture() {
        const built = await fixture();
        await offerTo(built.owner.id);
        return built;
    }

    async function publish(ownerId: string, listingId: string) {
        return readResponse(
            await app.request(`/api/v1/protected/${paths[vertical]}/${listingId}/publish`, {
                method: 'POST',
                headers: actorHeaders({ id: ownerId })
            })
        );
    }

    it('refuses an uncovered listing without publishing or consuming a trial', async () => {
        const { owner, listingId } = await offeredFixture();
        const response = await publish(owner.id, listingId);
        expect(response.status).toBe(409);
        expect(response.body.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_RESPONSE_REQUIRED'
        });
        expect(await status(listingId)).toBe(PublicationStatusEnum.DRAFT);
        expect(await getDb().select().from(trials).where(eq(trials.userId, owner.id))).toEqual([]);
    });

    // The two mixed rows are states no flow writes (both move in one transaction) but the
    // database allows; each one holds exactly one of the two status filters of the gate.
    it.each([
        { agreementStatus: 'WITHDRAWN', versionStatus: 'WITHDRAWN' },
        { agreementStatus: 'ACTIVE', versionStatus: 'ACTIVE' },
        { agreementStatus: 'WITHDRAWN', versionStatus: 'OFFERED' },
        { agreementStatus: 'OFFERED', versionStatus: 'WITHDRAWN' }
    ] as const)('lets an uncovered listing publish once the offer is closed (agreement $agreementStatus, version $versionStatus)', async (statuses) => {
        const { owner, listingId } = await fixture();
        await offerTo(owner.id, getDb(), statuses);
        const response = await publish(owner.id, listingId);
        expect(response.status).toBe(201);
        expect(await status(listingId)).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('preserves existing coverage and the publication quota', async () => {
        const { owner, listingId } = await offeredFixture();
        publicationControls.covered = true;
        publicationControls.limit = 0;
        expect((await publish(owner.id, listingId)).body.error?.code).toBe('LIMIT_REACHED');
        publicationControls.limit = 1;
        expect((await publish(owner.id, listingId)).status).toBe(201);
        expect(await status(listingId)).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('leaves a customer without any offer exactly as before', async () => {
        const { owner, listingId } = await fixture();
        const response = await publish(owner.id, listingId);
        expect(response.status).toBe(201);
        expect(await status(listingId)).toBe(PublicationStatusEnum.PUBLISHED);
    });

    it('keeps what is published, and asks again to bring a paused listing back', async () => {
        const { owner, listingId } = await fixture();
        publicationControls.covered = true;
        expect((await publish(owner.id, listingId)).status).toBe(201);
        await offerTo(owner.id);
        publicationControls.covered = false;
        expect(await status(listingId)).toBe(PublicationStatusEnum.PUBLISHED);
        expect((await publish(owner.id, listingId)).body.error?.reason).not.toBe(
            'AGREEMENT_RESPONSE_REQUIRED'
        );
        const paused = await app.request(
            `/api/v1/protected/${paths[vertical]}/${listingId}/unpublish`,
            { method: 'POST', headers: actorHeaders({ id: owner.id }) }
        );
        expect(paused.status).toBe(201);
        expect((await publish(owner.id, listingId)).body.error?.reason).toBe(
            'AGREEMENT_RESPONSE_REQUIRED'
        );
        expect(await status(listingId)).toBe(PublicationStatusEnum.DRAFT);
    });

    it('does not let staff publish it for the customer', async () => {
        const { listingId } = await offeredFixture();
        const staff = await createOwner();
        const response = await app.request(
            `/api/v1/protected/${paths[vertical]}/${listingId}/publish`,
            {
                method: 'POST',
                headers: actorHeaders({ id: staff.id, permissions: Object.values(PermissionEnum) })
            }
        );
        expect(response.status).toBe(403);
        expect(await status(listingId)).toBe(PublicationStatusEnum.DRAFT);
    });

    it('waits for an offer being written and then refuses (same customer lock)', async () => {
        const { owner, listingId } = await fixture();
        let pending: ReturnType<typeof publish> | undefined;
        let settled = false;
        await getDb().transaction(async (tx) => {
            await lockCustomerRow({ tx, userId: owner.id });
            await offerTo(owner.id, tx);
            pending = publish(owner.id, listingId).finally(() => {
                settled = true;
            });
            await new Promise((resolve) => setTimeout(resolve, 500));
            expect(settled).toBe(false);
        });
        const response = await pending;
        expect(response?.status).toBe(409);
        expect(response?.body.error?.reason).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(await status(listingId)).toBe(PublicationStatusEnum.DRAFT);
    });

    it('serializes a concurrent offer and publication without a deadlock', async () => {
        const { owner, listingId } = await fixture();
        const [response] = await Promise.all([
            publish(owner.id, listingId),
            getDb().transaction(async (tx) => {
                await lockCustomerRow({ tx, userId: owner.id });
                await offerTo(owner.id, tx);
            })
        ]);
        const published = (await status(listingId)) === PublicationStatusEnum.PUBLISHED;
        expect(response.status).toBe(published ? 201 : 409);
    });

    it('leaves a claimed draft unpublished, with no trial, when the claim publishes', async () => {
        const { owner, listingId } = await offeredFixture();
        await getDb().insert(userRole).values({ userId: owner.id, role: hatFor[vertical] });
        await getDb().insert(accountClaimListings).values({
            userId: owner.id,
            vertical,
            listingId,
            previewTokenDigest: crypto.randomUUID()
        });
        const [result] = await publishClaimedListings({ userId: owner.id });
        expect(result).toMatchObject({ state: 'PENDING', reason: null });
        expect(await status(listingId)).toBe(PublicationStatusEnum.DRAFT);
        expect(await getDb().select().from(trials).where(eq(trials.userId, owner.id))).toEqual([]);
    });
});
