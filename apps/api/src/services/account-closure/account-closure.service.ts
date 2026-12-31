import { randomUUID } from 'node:crypto';
import {
    type BillingForVerticals,
    CanChargeResponseSchema
} from '@repo/billing-verticals-contract';
import {
    ACCOUNT_CLOSURE_PERSONAL_FIELDS,
    accountClosureModel,
    type DrizzleClient,
    domainEventModel,
    getDb,
    listingPublicationModel
} from '@repo/db';
import { type AccountClosurePreview, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import {
    type Actor,
    acquireIntegrationRelayLock,
    CANNOT_DELETE_LAST_SUPER_ADMIN,
    deleteUnusedMediaFile,
    lockActiveSuperAdminIds,
    permissionsActorLacks,
    pseudonymiseIntegrationDataOfUser,
    ServiceError,
    SUBJECT_OUTRANKS_ACTOR
} from '@repo/service-core';
import { trialMachineLockKey } from '@repo/verticals';
import { getRequestCorrelationId } from '../../lib/request-context';
import { revalidateExperienceSeats } from '../../routes/experience/reservation-side-effects';
import { getClock } from '../../utils/clock';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { apiLogger } from '../../utils/logger';
import { fingerprintAddress } from '../email-outbox/bounced-address-log';
import { getMediaProvider } from '../media';
import {
    ACCOUNT_CLOSURE_REJECTION_MESSAGES,
    type AccountClosurePreconditions,
    selectAccountClosureRejection
} from './account-closure-rejection';
import { assertAction24Step3 } from './account-closure-step3';
import { readSubjectEffectivePermissions } from './account-closure-subject-permissions';

/**
 * The three listing verticals whose trial-machine lock action 24 takes, in this
 * fixed order (accommodation, venue, experience): the same order every
 * closure uses, so two of them never wait on each other crosswise.
 */
const LISTING_LOCK_VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

/**
 * The account id as the database writes it. The rules, the locks and the audit event use it
 * as text, where an upper-case uuid would be another account.
 */
const canonicalUserId = ({ userId }: { readonly userId: string }): string => userId.toLowerCase();

/** The account, as action 24 sees it once it holds every lock. */
interface LockedPreconditions extends AccountClosurePreconditions {
    readonly email: string;
    readonly displayName: string | null;
}

/**
 * Administrative action 24 (ACC:24, `NUCLEO/08` §3), «dar de baja una cuenta a
 * pedido de su dueño»: the third and last step of the manual account closure,
 * run by support with a mandatory reason. The account row is NOT deleted: it is
 * pseudonymised (name, mailbox and phones replaced, `slug` regenerated), stamped
 * with `deleted_at`, and left without sessions and without credentials (every
 * `account` row is deleted), so it has no authenticated actor at step 1.
 *
 * It is a capability of the ACTOR (DEC-RF-008📌4): steps 5 to 7 are NOT evaluated
 * on the subject. Step 3 runs first, before any read, and derives `permitted`
 * only from this action's own permission (`isAdministrativeActionPermitted` with
 * `ACC_24`); a system actor, an actor without it, and an actor closing their own
 * account are refused with 403. Inside the transaction, once the account row is
 * locked, a system account and a subject holding any effective permission the
 * actor lacks (a SUPER_ADMIN, for an ADMIN) are refused with 403 too, without
 * comparing roles (Coord-235): support closes peers and less privileged
 * accounts only.
 *
 * Everything that decides is re-read and LOCKED inside the one transaction that
 * writes, in this order (H8, TOCTOU, Coord-182): the account row (`FOR UPDATE`),
 * the three trial-machine locks shared with PB1 and PB12, the listings outside
 * `PURGED` and the partner presence (`FOR UPDATE`), and only then `canCharge`.
 * A refusal throws inside the transaction, so nothing is written, not even the
 * audit event. The preview (`GET`) runs the very same reads and writes nothing;
 * it informs and never decides for the closure.
 *
 * It does NOT touch the audit log (actor and subject stay by id), payments, the
 * payer name and mailbox copied on each receipt, nor the `trial` row with its
 * pseudonym (DEC-DATA-005📌5). The audit event carries only the NAMES of the
 * personal fields it replaced, never their old values (H5): the log is
 * append-only.
 *
 * Mail log (HOS-4494): in the same transaction the address is replaced by a keyed
 * fingerprint on the rows that bounced, so it stays suppressed without staying written.
 * If none did, a mark with the fingerprint makes a later bounce be recorded without it.
 *
 * Outbound integrations (HOS-2780 spec 7.12, AC-22): in the same transaction it
 * pseudonymises the account's past `user.*` and `listing.*` integration events and
 * scrubs its failed integration facts. The transaction takes the relay advisory
 * lock FIRST, waiting for it, before any row or advisory lock of its own: a relay
 * run in flight commits before the closure reads anything, its events are then
 * rewritten too, and while the closure waits it holds nothing a relay or another
 * request could queue behind (the relay only tries the lock, so this cannot
 * deadlock). The `users` UPDATE itself is captured and becomes `account.closed`;
 * from then on the translators drop that account's personal fields.
 *
 * `canCharge` is the ONLY billing read (H7): no billing table is read here.
 * Residue (H8), still open: the real `canCharge` (B4.3, HOS-1534) reads
 * committed state with its own connection, outside this transaction, because
 * the contract's interface carries no `tx` (`BillingForVerticals.canCharge`).
 * A subscription born in the milliseconds between that answer and the commit
 * would land on an already closed account. B4.3 does not close that window;
 * if anything does, it is the subscription start (B3).
 */
export class AccountClosureService {
    private readonly billing: Pick<BillingForVerticals, 'canCharge'> | undefined;
    private readonly acquireIntegrationRelayLock: typeof acquireIntegrationRelayLock;
    private readonly pseudonymiseIntegrationData: typeof pseudonymiseIntegrationDataOfUser;
    private readonly lockActiveSuperAdminIds: typeof lockActiveSuperAdminIds;

    /**
     * @param input.billing - The `canCharge` port; defaults, on each call, to the
     *   production listing-access billing port.
     * @param input.acquireIntegrationRelayLock - Takes the integration relay lock,
     *   waiting, first in the closure transaction; defaults to
     *   `acquireIntegrationRelayLock` (HOS-2780 AC-22).
     * @param input.pseudonymiseIntegrationData - Rewrites the account's past
     *   integration events and failed facts inside the closure transaction;
     *   defaults to `pseudonymiseIntegrationDataOfUser` (HOS-2780 AC-22).
     * @param input.lockActiveSuperAdminIds - Locks and lists the active SUPER_ADMINs;
     *   defaults to `lockActiveSuperAdminIds` (HOS-4437).
     */
    constructor(
        input: {
            readonly billing?: Pick<BillingForVerticals, 'canCharge'>;
            readonly acquireIntegrationRelayLock?: typeof acquireIntegrationRelayLock;
            readonly pseudonymiseIntegrationData?: typeof pseudonymiseIntegrationDataOfUser;
            readonly lockActiveSuperAdminIds?: typeof lockActiveSuperAdminIds;
        } = {}
    ) {
        this.billing = input.billing;
        this.acquireIntegrationRelayLock =
            input.acquireIntegrationRelayLock ?? acquireIntegrationRelayLock;
        this.pseudonymiseIntegrationData =
            input.pseudonymiseIntegrationData ?? pseudonymiseIntegrationDataOfUser;
        this.lockActiveSuperAdminIds = input.lockActiveSuperAdminIds ?? lockActiveSuperAdminIds;
    }

    /**
     * The read that precedes action 24: whose account it is (current name and
     * mailbox) and its three preconditions, read with the same locks as the
     * closure inside a transaction that writes nothing.
     *
     * @throws {ServiceError} FORBIDDEN at step 3 or for a system account;
     *   NOT_FOUND for a missing or already closed account.
     */
    async preview(input: {
        readonly actor: Actor;
        readonly userId: string;
    }): Promise<AccountClosurePreview> {
        const { actor } = input;
        const userId = canonicalUserId(input);
        this.assertStep3({ actor, userId });
        const read = await getDb().transaction(async (rawTx) =>
            this.readLockedPreconditions({
                tx: rawTx as DrizzleClient,
                actor,
                userId
            })
        );
        return {
            userId,
            displayName: read.displayName,
            email: read.email,
            canCharge: read.canCharge,
            listingsNotPurged: read.listingsNotPurged,
            partnerPresenceWithContent: read.partnerPresenceWithContent,
            ready:
                !read.canCharge && read.listingsNotPurged === 0 && !read.partnerPresenceWithContent
        };
    }

    /**
     * Closes the account at its owner's request (AC:V8a:10, AC:V8a:11), in ONE
     * transaction: locks, preconditions, `canCharge`, the pseudonymising write,
     * the `account.closed_on_request` event and one
     * `partner_application.email_replaced` event per replaced application.
     *
     * @throws {ServiceError} FORBIDDEN at step 3 or for a system account;
     *   VALIDATION_ERROR for a blank reason; NOT_FOUND for a missing or already
     *   closed account; VALIDATION_ERROR (422 at the route) with `reason` naming the first
     *   missing manual step when something still blocks.
     */
    async closeOnRequest(input: {
        readonly actor: Actor;
        readonly userId: string;
        readonly reason: string;
    }): Promise<{ closed: true }> {
        const { actor } = input;
        const userId = canonicalUserId(input);
        this.assertStep3({ actor, userId });
        const reason = input.reason.trim();
        if (reason.length === 0) {
            throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Reason required');
        }
        const at = getClock().clock.now();
        const correlationId = getRequestCorrelationId() ?? randomUUID();

        const written = await getDb().transaction(async (rawTx) => {
            const tx = rawTx as DrizzleClient;
            // HOS-2780: the relay lock before any lock of our own (see the class doc).
            await this.acquireIntegrationRelayLock({ tx });
            const read = await this.readLockedPreconditions({ tx, actor, userId });
            const rejection = selectAccountClosureRejection(read).reason;
            if (rejection !== null) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    ACCOUNT_CLOSURE_REJECTION_MESSAGES[rejection],
                    {
                        canCharge: read.canCharge,
                        listingsNotPurged: read.listingsNotPurged,
                        partnerPresenceWithContent: read.partnerPresenceWithContent
                    },
                    rejection
                );
            }
            const closed = await accountClosureModel.closeAccount({
                tx,
                userId,
                actorId: actor.id,
                at,
                fingerprintAddress
            });
            await this.pseudonymiseIntegrationData({ tx, userId });
            await domainEventModel.insert({
                tx,
                eventType: 'account.closed_on_request',
                entityType: 'user',
                entityId: userId,
                actorId: actor.id,
                actorType: 'admin',
                reason,
                correlationId,
                occurredAt: at,
                changes: [
                    ...ACCOUNT_CLOSURE_PERSONAL_FIELDS.map((field) => ({ field })),
                    { field: 'accounts', new: closed.deletedAccounts },
                    { field: 'sessions', new: closed.deletedSessions }
                ]
            });
            for (const applicationId of closed.replacedApplicationIds) {
                await domainEventModel.insert({
                    tx,
                    eventType: 'partner_application.email_replaced',
                    entityType: 'partner_application',
                    entityId: applicationId,
                    actorId: actor.id,
                    actorType: 'admin',
                    reason,
                    correlationId,
                    occurredAt: at,
                    changes: [{ field: 'email' }]
                });
            }
            return closed;
        });

        await this.deleteGuidePhotos({ publicIds: written.guidePhotoPublicIds ?? [], userId });
        for (const experienceId of written.releasedExperienceIds ?? []) {
            revalidateExperienceSeats({ experienceId });
        }

        apiLogger.info(
            {
                userId,
                actorId: actor.id,
                deletedAccounts: written.deletedAccounts,
                deletedSessions: written.deletedSessions,
                deletedVerifications: written.deletedVerifications,
                replacedApplications: written.replacedApplicationIds.length
            },
            'Account closed on request (ACC:24)'
        );
        return { closed: true };
    }

    /** Best-effort, after the commit: a provider failure never reopens a closed account. */
    private async deleteGuidePhotos(input: {
        readonly publicIds: readonly string[];
        readonly userId: string;
    }): Promise<void> {
        const provider = getMediaProvider();
        if (!provider) return;
        for (const publicId of input.publicIds) {
            try {
                await deleteUnusedMediaFile({ provider, publicId });
            } catch (error) {
                apiLogger.warn(
                    { error, userId: input.userId, publicId },
                    'Closed account guide photo could not be deleted'
                );
            }
        }
    }

    /**
     * Step 3 of action 24, before any read (error contract: permission 403 before
     * existence 404). `permitted` comes ONLY from this action's own permission,
     * and the same `action` goes to the resolver (Coord-174, Coord-178).
     */
    private assertStep3(input: { readonly actor: Actor; readonly userId: string }): void {
        assertAction24Step3({ actor: input.actor, subjectId: input.userId });
    }

    /**
     * The decision reads, in the order that closes the TOCTOU (H8): the active
     * SUPER_ADMINs (the last one is refused with `CANNOT_DELETE_LAST_SUPER_ADMIN`,
     * HOS-4437), the account row, the subject's effective permissions (refused with 403
     * `SUBJECT_OUTRANKS_ACTOR` when it holds any the actor lacks, Coord-235), the
     * three trial-machine locks, the listings, the presence, and only then
     * `canCharge`, all inside the caller's transaction.
     */
    private async readLockedPreconditions(input: {
        readonly tx: DrizzleClient;
        readonly actor: Actor;
        readonly userId: string;
    }): Promise<LockedPreconditions> {
        const { tx, userId } = input;
        // HOS-4437: before the account row, because every operation that can take a
        // SUPER_ADMIN away locks them all in one order. Two of them closing each other
        // would otherwise both be let through, or deadlock.
        const activeSuperAdminIds = await this.lockActiveSuperAdminIds({ tx });
        const account = await accountClosureModel.lockAccount({ tx, userId });
        if (!account || account.deletedAt !== null) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'User not found');
        }
        if (account.isSystemAccount) {
            throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden');
        }
        const subject = await readSubjectEffectivePermissions({ tx, userId });
        const outranked = permissionsActorLacks({
            subjectPermissions: subject.permissions,
            actorPermissions: input.actor.permissions
        });
        if (outranked.missing.length > 0) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Forbidden',
                undefined,
                SUBJECT_OUTRANKS_ACTOR
            );
        }
        if (activeSuperAdminIds.length === 1 && activeSuperAdminIds[0] === userId) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'The last active SUPER_ADMIN cannot be closed',
                undefined,
                CANNOT_DELETE_LAST_SUPER_ADMIN
            );
        }
        for (const vertical of LISTING_LOCK_VERTICALS) {
            await listingPublicationModel.lock({
                tx,
                key: trialMachineLockKey({ userId, vertical }).key
            });
        }
        const listings = await accountClosureModel.lockListingsNotPurged({ tx, ownerId: userId });
        const presence = await accountClosureModel.lockPartnerPresence({
            tx,
            ownerUserId: userId
        });
        const billing = this.billing ?? getListingAccessPorts().billing;
        const charge = CanChargeResponseSchema.parse(await billing.canCharge({ userId }));
        return {
            email: account.email,
            displayName: account.displayName,
            canCharge: charge.canCharge,
            listingsNotPurged: listings.length,
            partnerPresenceWithContent: presence?.hasContent === true
        };
    }
}
