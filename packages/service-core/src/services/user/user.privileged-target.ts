/**
 * @file user.privileged-target.ts
 *
 * Who may act on a privileged account, and the account deletion that applies it
 * (HOS-4437, AC-F5-10.6). Owner decision D-10 of HOS-2766 set the rule for banning;
 * deleting, restoring and editing (HOS-4498) follow the same one: an account that can
 * block users itself (it holds `USER_BLOCK` or `USER_BLOCK_PRIVILEGED`) is acted on only
 * by an actor holding `USER_BLOCK_PRIVILEGED`. The second half (HOS-4498) is the rule of the
 * closure on request, for the permissions reserved to SUPER_ADMIN: an account granted one of
 * them is acted on only by somebody who holds it too. Both read PERMISSIONS, never roles.
 */

import type { UserModel } from '@repo/db';
import { PermissionEnum, ServiceErrorCode, SUPER_ADMIN_ONLY_PERMISSIONS } from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { withServiceTransaction } from '../../utils/transaction';
import { USER_ENTITY_NAME } from '../entity-names';
import { assertNotLastSuperAdmin, CANNOT_DELETE_LAST_SUPER_ADMIN } from './user.last-super-admin';

/** Business-rule reason for a privileged target acted on without `USER_BLOCK_PRIVILEGED` (D-10). */
export const TARGET_REQUIRES_USER_BLOCK_PRIVILEGED = 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED';

/** `error.reason` when the target holds a permission the actor lacks (Coord-235). */
export const SUBJECT_OUTRANKS_ACTOR = 'SUBJECT_OUTRANKS_ACTOR' as const;

/** Business-rule reason for an actor trying to delete their own account. */
export const CANNOT_DELETE_SELF = 'CANNOT_DELETE_SELF';

/** Permissions that make a target privileged: acting on it needs `USER_BLOCK_PRIVILEGED` (D-10). */
const PRIVILEGED_TARGET_PERMISSIONS: readonly PermissionEnum[] = [
    PermissionEnum.USER_BLOCK,
    PermissionEnum.USER_BLOCK_PRIVILEGED
];

/** The permissions reserved to SUPER_ADMIN, the ones an account may not outrank its editor in. */
const RESERVED_PERMISSIONS: ReadonlySet<string> = new Set(SUPER_ADMIN_ONLY_PERMISSIONS);

/**
 * The permissions the subject holds and the actor does not. The closure on request
 * passes the subject's whole effective set (Coord-235); the other account actions pass
 * only its reserved permissions (HOS-4498), so support still reaches ordinary accounts.
 *
 * @param input.subjectPermissions - The permissions of the subject to compare.
 * @param input.actorPermissions - The actor's effective set.
 * @returns `{ missing }`, sorted for stable logs.
 */
export const permissionsActorLacks = (input: {
    readonly subjectPermissions: ReadonlySet<string>;
    readonly actorPermissions: readonly PermissionEnum[] | undefined;
}): { readonly missing: readonly string[] } => {
    const actor = new Set<string>(input.actorPermissions ?? []);
    const missing = [...input.subjectPermissions].filter((permission) => !actor.has(permission));
    return { missing: missing.sort() };
};

/**
 * Port that reads another account's EFFECTIVE permission set (roles, overrides
 * and the SUPER_ADMIN short-circuit already applied). Supplied by the caller, so
 * this package never re-implements the algebra that lives with the actor resolver.
 * A failed read must throw: the operation then fails closed with an internal error.
 */
export type ReadTargetPermissions = (input: {
    readonly userId: string;
    readonly ctx?: ServiceContext;
}) => Promise<{ readonly permissions: ReadonlySet<string> }>;

/** Construction context of `UserService`. */
export interface UserServiceConfig extends ServiceConfig {
    /**
     * Reads the permissions of an account somebody else edits (D-10). Without it, an
     * actor lacking any reserved permission cannot edit any account but its own.
     */
    readonly readTargetPermissions?: ReadTargetPermissions;
}

/**
 * Refuses editing somebody else's privileged account (HOS-4498): changing its email is
 * enough to ask for a new password and sign in as it. Editing the own account is free.
 *
 * @param params - `{ actor, userId, readTargetPermissions }`
 * @throws ServiceError FORBIDDEN, reason {@link TARGET_REQUIRES_USER_BLOCK_PRIVILEGED} or
 *   {@link SUBJECT_OUTRANKS_ACTOR}; INTERNAL_ERROR when the service was built without the reader (fails closed).
 */
export const assertCanEditAccount = async ({
    actor,
    userId,
    readTargetPermissions = async () => {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'UserService needs readTargetPermissions to edit the account of somebody else'
        );
    }
}: {
    readonly actor: Actor;
    readonly userId: string;
    readonly readTargetPermissions?: ReadTargetPermissions;
}): Promise<void> => {
    if (actor.id === userId) return;
    await assertCanActOnPrivilegedTarget({ actor, userId, readTargetPermissions });
};

/**
 * Loads the target user, refusing a missing or soft-deleted one with NOT_FOUND.
 *
 * @param params - `{ model, userId, ctx? }`
 * @throws ServiceError NOT_FOUND.
 */
export const assertLiveUser = async ({
    model,
    userId,
    ctx
}: {
    readonly model: UserModel;
    readonly userId: string;
    readonly ctx?: ServiceContext;
}): Promise<void> => {
    const user = await model.findById(userId, ctx?.tx);
    if (!user || user.deletedAt) {
        throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    }
};

/**
 * The one rule for editing, banning, unbanning, deleting and restoring somebody else's
 * account. Refuses a target who:
 *
 * 1. holds `USER_BLOCK` or `USER_BLOCK_PRIVILEGED`, unless the actor holds
 *    `USER_BLOCK_PRIVILEGED` (D-10);
 * 2. holds a permission reserved to SUPER_ADMIN that the actor lacks, however it got it
 *    (HOS-4498). A missing ordinary permission refuses nothing.
 *
 * The target is not read when the actor holds every reserved permission.
 *
 * @param params - `{ actor, userId, readTargetPermissions, ctx? }`
 * @throws ServiceError FORBIDDEN, reason {@link TARGET_REQUIRES_USER_BLOCK_PRIVILEGED}
 *   or {@link SUBJECT_OUTRANKS_ACTOR}.
 */
export const assertCanActOnPrivilegedTarget = async ({
    actor,
    userId,
    readTargetPermissions,
    ctx
}: {
    readonly actor: Actor;
    readonly userId: string;
    readonly readTargetPermissions: ReadTargetPermissions;
    readonly ctx?: ServiceContext;
}): Promise<void> => {
    const actorPermissions = actor.permissions;
    const unreachable = permissionsActorLacks({
        subjectPermissions: RESERVED_PERMISSIONS,
        actorPermissions
    });
    if (unreachable.missing.length === 0) return;

    const { permissions } = await readTargetPermissions({ userId, ctx });
    if (
        !hasPermission(actor, PermissionEnum.USER_BLOCK_PRIVILEGED) &&
        PRIVILEGED_TARGET_PERMISSIONS.some((permission) => permissions.has(permission))
    ) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires USER_BLOCK_PRIVILEGED to act on a user who can block users',
            { reason: TARGET_REQUIRES_USER_BLOCK_PRIVILEGED },
            TARGET_REQUIRES_USER_BLOCK_PRIVILEGED
        );
    }
    if (unreachable.missing.some((permission) => permissions.has(permission))) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: The target holds a reserved permission the actor lacks',
            { reason: SUBJECT_OUTRANKS_ACTOR },
            SUBJECT_OUTRANKS_ACTOR
        );
    }
};

/**
 * A target id in the form the database gives ids. PostgreSQL finds a row by its uuid in
 * any case, so an upper-case id would reach the row and miss every rule that compares ids.
 */
export const TargetUserIdSchema = z.string().uuid().toLowerCase();

/** Validation schema of `UserService.softDeleteAccount`. */
export const UserSoftDeleteAccountInputSchema = z.object({ userId: TargetUserIdSchema }).strict();

/**
 * Refuses an actor without `USER_DELETE`. Runs before input validation so the
 * route answers 403 before 400 (error-contract order).
 *
 * @param input - `{ actor }`
 * @throws ServiceError FORBIDDEN without `USER_DELETE`.
 */
export const assertCanDeleteUsers = ({ actor }: { readonly actor: Actor }): void => {
    if (!hasPermission(actor, PermissionEnum.USER_DELETE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires USER_DELETE permission to delete users'
        );
    }
};

/** Validation schema of `UserService.restoreAccount`. */
export const UserRestoreAccountInputSchema = z.object({ userId: TargetUserIdSchema }).strict();

/**
 * Refuses an actor without `USER_RESTORE`. Runs before input validation so the
 * route answers 403 before 400 (error-contract order).
 *
 * @param input - `{ actor }`
 * @throws ServiceError FORBIDDEN without `USER_RESTORE`.
 */
export const assertCanRestoreUsers = ({ actor }: { readonly actor: Actor }): void => {
    if (!hasPermission(actor, PermissionEnum.USER_RESTORE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires USER_RESTORE permission to restore users'
        );
    }
};

/**
 * Restores a deleted account under the privileged-target rule: a deleted account
 * keeps its roles, so restoring a privileged one gives that power back. Refusal
 * order: NOT_FOUND (the account never existed), FORBIDDEN from
 * {@link assertCanActOnPrivilegedTarget}.
 *
 * @param params - `{ model, actor, userId, readTargetPermissions, restore, ctx? }`;
 *   `restore` is the CRUD restore, run once the rule passed.
 * @returns How many rows were restored: `0` for an account that was not deleted.
 * @throws ServiceError for every refusal.
 */
export const executeRestoreAccount = async ({
    model,
    actor,
    userId,
    readTargetPermissions,
    restore,
    ctx
}: {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly userId: string;
    readonly readTargetPermissions: ReadTargetPermissions;
    readonly restore: () => Promise<ServiceOutput<{ count: number }>>;
    readonly ctx?: ServiceContext;
}): Promise<{ count: number }> => {
    if (!(await model.findById(userId, ctx?.tx))) {
        throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    }
    await assertCanActOnPrivilegedTarget({ actor, userId, readTargetPermissions, ctx });

    const { data, error } = await restore();
    if (error) {
        throw new ServiceError(error.code, error.message, error.details, error.reason);
    }
    return data;
};

/** Input of {@link executeSoftDeleteAccount}. RO-RO. */
export interface ExecuteSoftDeleteAccountInput {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly userId: string;
    /** Reads the target's effective permissions (D-10). */
    readonly readTargetPermissions: ReadTargetPermissions;
    /** The CRUD soft delete, run inside the transaction once every rule passed. */
    readonly softDelete: (ctx: ServiceContext) => Promise<ServiceOutput<{ count: number }>>;
    /** Caller context; a supplied `tx` is joined instead of opening one. */
    readonly ctx?: ServiceContext;
}

/**
 * Soft-deletes an account under the same rules as banning it. Refusal order, the
 * same as the ban: NOT_FOUND (missing or already deleted), VALIDATION_ERROR reason
 * {@link CANNOT_DELETE_SELF}, FORBIDDEN from
 * {@link assertCanActOnPrivilegedTarget}, VALIDATION_ERROR reason
 * `CANNOT_DELETE_LAST_SUPER_ADMIN`. The last one is decided inside the transaction
 * that deletes, holding the lock described in `user.last-super-admin.ts`.
 *
 * @param params - {@link ExecuteSoftDeleteAccountInput}
 * @returns How many rows were deleted.
 * @throws ServiceError for every refusal; any failure rolls the transaction back.
 */
export const executeSoftDeleteAccount = async ({
    model,
    actor,
    userId,
    readTargetPermissions,
    softDelete,
    ctx
}: ExecuteSoftDeleteAccountInput): Promise<{ count: number }> => {
    await assertLiveUser({ model, userId, ctx });
    if (actor.id === userId) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'An actor cannot delete their own account',
            { reason: CANNOT_DELETE_SELF },
            CANNOT_DELETE_SELF
        );
    }
    await assertCanActOnPrivilegedTarget({ actor, userId, readTargetPermissions, ctx });

    const run = async (txCtx: ServiceContext): Promise<{ count: number }> => {
        await assertNotLastSuperAdmin({
            // biome-ignore lint/style/noNonNullAssertion: both branches below pass a context with tx
            tx: txCtx.tx!,
            userId,
            reason: CANNOT_DELETE_LAST_SUPER_ADMIN
        });
        const { data, error } = await softDelete(txCtx);
        if (error) {
            throw new ServiceError(error.code, error.message, error.details, error.reason);
        }
        return data;
    };

    return ctx?.tx ? run(ctx) : withServiceTransaction(run, ctx);
};
