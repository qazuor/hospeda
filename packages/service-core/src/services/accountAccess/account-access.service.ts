/**
 * Access to other people's accounts (HOS-354 §6.2, §6.3): requests, grants and stays.
 *
 * The routes check the coarse permission of each endpoint; everything that depends on the
 * two accounts is decided here, from the database, through {@link decideAccountEntry}.
 *
 * @module services/accountAccess/account-access.service
 */

import {
    type AccountAccessGrantRow,
    type AccountAccessSessionRow,
    type AccountAccessUser,
    accountAccessGrantModel,
    accountAccessSessionModel,
    auditLogEntryModel,
    withTransaction
} from '@repo/db';
import {
    ACT_AS_SESSION_MINUTES,
    type AccountAccessAssignInput,
    type AccountAccessEnterInput,
    type AccountAccessHistory,
    type AccountAccessManagedItem,
    type AccountAccessMineItem,
    type AccountAccessRequestInput,
    type AccountAccessStatus,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { entityNotFoundError } from '../../utils/not-found.js';
import type { ServiceLogger } from '../../utils/service-logger.js';
import {
    type AccountEntryRefusal,
    decideAccountEntry,
    isAccountLive,
    isAccountUnclaimed,
    isAccountUsable,
    isStaffAccount
} from './account-access.policy.js';
import { areasByStay } from './account-access-areas.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Reads an account's effective permissions straight from the database. It must throw on failure. */
export type AccountPermissionsReader = (input: {
    readonly userId: string;
}) => Promise<readonly PermissionEnum[]>;

/** A page of results. */
interface Page<T> {
    readonly items: readonly T[];
    readonly total: number;
}

/** What a stay looks like once authorized. */
export interface AuthorizedEntry {
    readonly subject: AccountAccessUser;
    readonly grantId: string | null;
}

/** Verdict on a request that carries a session of this mode. */
export type StayVerdict =
    | {
          readonly valid: true;
          readonly stay: AccountAccessSessionRow;
          /** The customer has not claimed the account yet (§6.7). */
          readonly unclaimed: boolean;
      }
    | {
          readonly valid: false;
          readonly why: AccountEntryRefusal | 'UNKNOWN' | 'ENDED' | 'EXPIRED' | 'SESSION_CLOSED';
      };

const accessNotFound = () => entityNotFoundError({ entityName: 'Account' });
const conflict = (reason: string, message: string) =>
    new ServiceError(ServiceErrorCode.ALREADY_EXISTS, message, undefined, reason);

/** Requests, grants and stays. */
export class AccountAccessService {
    private readonly readPermissions: AccountPermissionsReader;
    private readonly logger: ServiceLogger;

    constructor(input: {
        readonly logger: ServiceLogger;
        readonly readPermissions: AccountPermissionsReader;
    }) {
        this.logger = input.logger;
        this.readPermissions = input.readPermissions;
    }

    /**
     * Stores a request for an account. The result says nothing about the account, and a
     * repeated request changes nothing: the operator always sees the same answer.
     *
     * @returns The new request for the notice to the managers, or `null` when there is nothing to tell them.
     */
    async request(input: {
        readonly operatorId: string;
        readonly data: AccountAccessRequestInput;
    }): Promise<{ readonly grant: AccountAccessGrantRow | null }> {
        const { operatorId, data } = input;
        const account = await accountAccessGrantModel.findAccountByEmail({ email: data.email });
        if (account?.id === operatorId) return { grant: null };
        const grant = await accountAccessGrantModel.createRequest({
            granteeUserId: operatorId,
            subjectUserId: account?.id ?? null,
            requestedEmail: data.email,
            reason: data.reason
        });
        return { grant };
    }

    /** The operator's own requests and accesses. */
    async listMine(input: {
        readonly operatorId: string;
        readonly page: number;
        readonly pageSize: number;
        readonly now: Date;
    }): Promise<Page<AccountAccessMineItem>> {
        const { items, total } = await accountAccessGrantModel.list({
            granteeUserId: input.operatorId,
            page: input.page,
            pageSize: input.pageSize
        });
        return {
            total,
            items: items.map((item) => {
                const approved = item.status === 'APPROVED';
                return {
                    id: item.id,
                    email: item.requestedEmail,
                    name: approved ? item.subjectName : null,
                    status: item.status,
                    canEnter: approved && (item.expiresAt === null || item.expiresAt > input.now),
                    unclaimed:
                        approved && item.subjectUnclaimed && item.subjectUserId
                            ? { accountId: item.subjectUserId, invitedAt: item.invitedAt }
                            : null,
                    createdAt: item.createdAt,
                    expiresAt: item.expiresAt
                };
            })
        };
    }

    /** Every request and access, for the managers, with what they need to decide. */
    async listManaged(input: {
        readonly status?: AccountAccessStatus;
        readonly page: number;
        readonly pageSize: number;
        readonly now: Date;
    }): Promise<Page<AccountAccessManagedItem>> {
        const { now, ...query } = input;
        const { items, total } = await accountAccessGrantModel.list(query);
        const projected: AccountAccessManagedItem[] = [];
        for (const item of items) {
            // A pending request is decided on what the email is worth now, not when it was asked.
            const account =
                item.status === 'PENDING' || !item.subjectUserId
                    ? await accountAccessGrantModel.findAccountByEmail({
                          email: item.requestedEmail
                      })
                    : await accountAccessGrantModel.findAccountById({ id: item.subjectUserId });
            const exists = account !== null && isAccountUsable({ account, now });
            projected.push({
                id: item.id,
                status: item.status,
                origin: item.origin,
                reason: item.reason,
                operatorName: item.granteeName,
                operatorEmail: item.granteeEmail,
                accountEmail: item.requestedEmail,
                accountName: exists ? account.displayName : null,
                accountExists: exists,
                accountIsStaff:
                    exists &&
                    isStaffAccount({
                        permissions: await this.readPermissions({ userId: account.id })
                    }),
                expired: item.expiresAt !== null && item.expiresAt <= now,
                createdAt: item.createdAt,
                decidedAt: item.decidedAt,
                expiresAt: item.expiresAt
            });
        }
        return { items: projected, total };
    }

    /**
     * Approves a pending request.
     *
     * @throws {ServiceError} NOT_FOUND when there is no such pending request; a 409 with a
     *   reason when the email is not an account an operator may enter.
     */
    async approve(input: {
        readonly managerId: string;
        readonly grantId: string;
        readonly expiresInDays: number | null;
        readonly now: Date;
    }): Promise<AccountAccessGrantRow> {
        const { managerId, grantId, now } = input;
        const pending = await accountAccessGrantModel.findById({ id: grantId });
        if (pending?.status !== 'PENDING') throw accessNotFound();
        const subject = await this.requireGrantable({
            email: pending.requestedEmail,
            granteeUserId: pending.granteeUserId,
            now
        });
        return withTransaction(async (tx) => {
            await accountAccessGrantModel.retirePair(
                {
                    granteeUserId: pending.granteeUserId,
                    subjectUserId: subject.id,
                    revokedById: managerId,
                    now
                },
                tx
            );
            const approved = await accountAccessGrantModel.decide(
                {
                    id: grantId,
                    status: 'APPROVED',
                    decidedById: managerId,
                    now,
                    subjectUserId: subject.id,
                    expiresAt: expiryOf(input.expiresInDays, now)
                },
                tx
            );
            if (!approved) throw accessNotFound();
            return approved;
        });
    }

    /** Rejects a pending request. @throws {ServiceError} NOT_FOUND when it is not pending. */
    async reject(input: {
        readonly managerId: string;
        readonly grantId: string;
        readonly now: Date;
    }): Promise<AccountAccessGrantRow> {
        const rejected = await accountAccessGrantModel.decide({
            id: input.grantId,
            status: 'REJECTED',
            decidedById: input.managerId,
            now: input.now
        });
        if (!rejected) throw accessNotFound();
        return rejected;
    }

    /**
     * Gives an operator access without a request.
     *
     * @throws {ServiceError} A 409 with a reason when either account cannot take part.
     */
    async assign(input: {
        readonly managerId: string;
        readonly data: AccountAccessAssignInput;
        readonly now: Date;
    }): Promise<AccountAccessGrantRow> {
        const { managerId, data, now } = input;
        const operator = await accountAccessGrantModel.findAccountByEmail({
            email: data.operatorEmail
        });
        if (!operator || !isAccountLive({ account: operator, now })) {
            throw conflict('OPERATOR_NOT_FOUND', 'The operator email is not an active account.');
        }
        const permissions = await this.readPermissions({ userId: operator.id });
        if (!permissions.includes(PermissionEnum.ACCOUNT_ACT_AS)) {
            throw conflict('OPERATOR_WITHOUT_PERMISSION', 'The operator cannot enter accounts.');
        }
        const subject = await this.requireGrantable({
            email: data.accountEmail,
            granteeUserId: operator.id,
            now
        });
        return withTransaction(async (tx) => {
            const pair = { granteeUserId: operator.id, subjectUserId: subject.id };
            await accountAccessGrantModel.retirePair({ ...pair, revokedById: managerId, now }, tx);
            return accountAccessGrantModel.createApproved(
                {
                    ...pair,
                    requestedEmail: data.accountEmail,
                    reason: data.reason,
                    origin: 'ASSIGNED',
                    decidedById: managerId,
                    expiresAt: expiryOf(data.expiresInDays, now),
                    now
                },
                tx
            );
        });
    }

    /**
     * Revokes an access and closes the stays it had open.
     *
     * @param input.subjectId - When the account's owner revokes: only grants over their account exist for them.
     * @throws {ServiceError} NOT_FOUND when there is no such live access.
     */
    async revoke(input: {
        readonly revokedById: string;
        readonly grantId: string;
        readonly now: Date;
        readonly subjectId?: string;
    }): Promise<AccountAccessGrantRow> {
        const { revokedById, grantId, now, subjectId } = input;
        if (subjectId !== undefined) {
            const grant = await accountAccessGrantModel.findById({ id: grantId });
            if (grant?.subjectUserId !== subjectId) throw accessNotFound();
        }
        return withTransaction(async (tx) => {
            const revoked = await accountAccessGrantModel.revoke(
                { id: grantId, revokedById, now },
                tx
            );
            if (!revoked?.subjectUserId) throw accessNotFound();
            await accountAccessSessionModel.closeForPair(
                {
                    actorUserId: revoked.granteeUserId,
                    subjectUserId: revoked.subjectUserId,
                    now
                },
                tx
            );
            return revoked;
        });
    }

    /**
     * Decides whether an operator may enter an account.
     *
     * @throws {ServiceError} The same NOT_FOUND for an account that does not exist and for one
     *   the operator may not enter.
     */
    async authorizeEntry(input: {
        readonly operatorId: string;
        readonly target: Pick<AccountAccessEnterInput, 'email' | 'grantId'>;
        readonly now: Date;
    }): Promise<AuthorizedEntry> {
        const { operatorId, target, now } = input;
        const subject = await this.findEntryTarget({ operatorId, target, now });
        if (!subject) throw accessNotFound();
        const verdict = await this.decide({ operatorId, subject, now });
        if (!verdict.allowed) {
            this.logger.warn({ operatorId, refusal: verdict.refusal }, 'Account entry refused');
            throw accessNotFound();
        }
        return { subject, grantId: verdict.grantId };
    }

    /**
     * Decides whether an operator may prepare an account that waits for its customer.
     *
     * @throws {ServiceError} The same NOT_FOUND as {@link authorizeEntry}, or a 409 when the
     *   customer already claimed the account.
     */
    async authorizeUnclaimed(input: {
        readonly operatorId: string;
        readonly accountId: string;
        readonly now: Date;
    }): Promise<AccountAccessUser> {
        const { operatorId, accountId, now } = input;
        const subject = await accountAccessGrantModel.findAccountById({ id: accountId });
        if (!subject) throw accessNotFound();
        const verdict = await this.decide({ operatorId, subject, now });
        if (!verdict.allowed) throw accessNotFound();
        if (!isAccountUnclaimed({ account: subject })) {
            throw conflict('ACCOUNT_ALREADY_CLAIMED', 'The customer already claimed the account.');
        }
        return subject;
    }

    /** Records a stay. Without this row the session is worth nothing. */
    async openStay(input: {
        readonly sessionId: string;
        readonly operatorSessionId: string;
        readonly operatorId: string;
        readonly subjectId: string;
        readonly grantId: string | null;
        readonly reason: string;
        readonly now: Date;
        readonly expiresAt: Date;
    }): Promise<AccountAccessSessionRow> {
        return accountAccessSessionModel.open({
            sessionId: input.sessionId,
            operatorSessionId: input.operatorSessionId,
            actorUserId: input.operatorId,
            subjectUserId: input.subjectId,
            grantId: input.grantId,
            reason: input.reason,
            startedAt: input.now,
            expiresAt: input.expiresAt
        });
    }

    /**
     * Re-checks a stay from the database. It runs on every request made with it, and closes
     * it for good the first time it is no longer valid.
     *
     * @param input.operatorId - `impersonated_by` of the session.
     * @param input.subjectId - Owner of the session.
     * @returns The verdict.
     * @throws The driver error. The caller must refuse the session.
     */
    async checkStay(input: {
        readonly sessionId: string;
        readonly operatorId: string;
        readonly subjectId: string;
        readonly now: Date;
    }): Promise<StayVerdict> {
        const { sessionId, operatorId, subjectId, now } = input;
        const found = await accountAccessSessionModel.findBySessionId({ sessionId });
        const stay = found?.stay;
        if (stay?.actorUserId !== operatorId || stay.subjectUserId !== subjectId) {
            return { valid: false, why: 'UNKNOWN' };
        }
        if (stay.endedAt) return { valid: false, why: 'ENDED' };
        if (!found?.sessionsAlive) {
            await accountAccessSessionModel.close({ sessionId, endReason: 'REVOKED', now });
            return { valid: false, why: 'SESSION_CLOSED' };
        }
        if (stay.expiresAt <= now) {
            await accountAccessSessionModel.close({ sessionId, endReason: 'EXPIRED', now });
            return { valid: false, why: 'EXPIRED' };
        }
        const subject = await accountAccessGrantModel.findAccountById({ id: subjectId });
        const verdict = subject
            ? await this.decide({ operatorId, subject, now })
            : ({ allowed: false, refusal: 'SUBJECT_UNAVAILABLE' } as const);
        if (!verdict.allowed) {
            await accountAccessSessionModel.close({ sessionId, endReason: 'REVOKED', now });
            return { valid: false, why: verdict.refusal };
        }
        return {
            valid: true,
            stay,
            unclaimed: subject !== null && isAccountUnclaimed({ account: subject })
        };
    }

    /** Ends a stay because the operator left. Idempotent. */
    async exitStay(input: { readonly sessionId: string; readonly now: Date }): Promise<void> {
        await accountAccessSessionModel.close({ ...input, endReason: 'EXIT' });
    }

    /** What the owner of an account sees: who can enter now and when somebody did, unnamed. */
    async history(input: {
        readonly subjectId: string;
        readonly page: number;
        readonly pageSize: number;
        readonly now: Date;
    }): Promise<AccountAccessHistory> {
        const subjectUserId = input.subjectId;
        const [grants, stays] = await Promise.all([
            accountAccessGrantModel.listLiveForSubject({ subjectUserId, now: input.now }),
            accountAccessSessionModel.listForSubject({
                subjectUserId,
                page: input.page,
                pageSize: input.pageSize
            })
        ]);
        const writes = await auditLogEntryModel.listWritesByStay({
            accessSessionIds: stays.items.map(({ id }) => id)
        });
        const areas = areasByStay({ writes });
        return {
            grants: [...grants],
            sessions: stays.items.map(({ id, startedAt, endedAt }) => ({
                startedAt,
                endedAt,
                areas: [...(areas.get(id) ?? [])]
            })),
            totalSessions: stays.total
        };
    }

    /**
     * The account an entry names. Only a manager looks an email up among the accounts;
     * anybody else looks it up among their own accesses, so an email they were not given
     * takes the same path whether or not it is registered.
     */
    private async findEntryTarget(input: {
        readonly operatorId: string;
        readonly target: Pick<AccountAccessEnterInput, 'email' | 'grantId'>;
        readonly now: Date;
    }): Promise<AccountAccessUser | null> {
        const { operatorId, target, now } = input;
        if (target.grantId) {
            return this.subjectOfOwnGrant({ operatorId, grantId: target.grantId });
        }
        const email = target.email ?? '';
        const permissions = await this.readPermissions({ userId: operatorId });
        if (permissions.includes(PermissionEnum.ACCOUNT_ACT_AS_MANAGE)) {
            return accountAccessGrantModel.findAccountByEmail({ email });
        }
        const grant = await accountAccessGrantModel.findLiveByEmail({
            granteeUserId: operatorId,
            email,
            now
        });
        return grant?.subjectUserId
            ? accountAccessGrantModel.findAccountById({ id: grant.subjectUserId })
            : null;
    }

    /** The account a grant of this operator points at. Somebody else's grant does not exist. */
    private async subjectOfOwnGrant(input: {
        readonly operatorId: string;
        readonly grantId: string;
    }): Promise<AccountAccessUser | null> {
        const grant = await accountAccessGrantModel.findById({ id: input.grantId });
        if (grant?.granteeUserId !== input.operatorId || !grant.subjectUserId) return null;
        return accountAccessGrantModel.findAccountById({ id: grant.subjectUserId });
    }

    private async decide(input: {
        readonly operatorId: string;
        readonly subject: AccountAccessUser;
        readonly now: Date;
    }) {
        const { operatorId, subject, now } = input;
        const [operator, operatorPermissions, subjectPermissions, grant] = await Promise.all([
            accountAccessGrantModel.findAccountById({ id: operatorId }),
            this.readPermissions({ userId: operatorId }),
            this.readPermissions({ userId: subject.id }),
            accountAccessGrantModel.findLive({
                granteeUserId: operatorId,
                subjectUserId: subject.id,
                now
            })
        ]);
        if (!operator) return { allowed: false, refusal: 'OPERATOR_UNAVAILABLE' } as const;
        return decideAccountEntry({
            operator: { ...operator, permissions: operatorPermissions },
            subject: { ...subject, permissions: subjectPermissions },
            liveGrantId: grant?.id ?? null,
            now
        });
    }

    /** The account behind an email, when a grant over it would be worth something. */
    private async requireGrantable(input: {
        readonly email: string;
        readonly granteeUserId: string;
        readonly now: Date;
    }): Promise<AccountAccessUser> {
        const account = await accountAccessGrantModel.findAccountByEmail({ email: input.email });
        if (!account || !isAccountUsable({ account, now: input.now })) {
            throw conflict('ACCOUNT_NOT_FOUND', 'That email is not an active account.');
        }
        if (account.id === input.granteeUserId) {
            throw conflict('ACCOUNT_IS_OWN', 'Nobody needs access to their own account.');
        }
        const permissions = await this.readPermissions({ userId: account.id });
        if (isStaffAccount({ permissions })) {
            throw conflict('ACCOUNT_IS_STAFF', 'A staff account cannot be assigned.');
        }
        return account;
    }
}

/** Instant a new stay ends. */
export const actAsExpiry = (input: { readonly now: Date }): Date =>
    new Date(input.now.getTime() + ACT_AS_SESSION_MINUTES * 60_000);

const expiryOf = (days: number | null, now: Date): Date | null =>
    days === null ? null : new Date(now.getTime() + days * DAY_MS);
