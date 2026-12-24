/**
 * Explicit, scoped signal that an administrative action authorized a service
 * call (ACC:15, HOS-1493; ACC:27, HOS-1875).
 *
 * Action 15 ("edit the content of somebody else's listing") and action 27
 * ("change the business lines of somebody else's listing") are authorized by
 * the API's listing-access chain (V5 step 3, the subject being the listing's
 * owner) — NEVER inferred from the actor's permissions in the service. Holding
 * an action's permission alone opens nothing here: the route that ran step 3
 * wraps its service call in {@link runWithAdministrativeAuthorization}, naming
 * the action and the subject it authorized, and only calls inside that scope
 * see it.
 *
 * The permission hooks do not receive the service context, so the signal
 * travels through an `AsyncLocalStorage` scope rather than `ctx`. The scope is
 * bound to the SUBJECT (the owner) step 3 resolved: a write on a listing of a
 * different owner is not covered.
 *
 * `isAction15AuthorizedFor` still demands the `ACC_15` action literally: an
 * `ACC_27` scope never authorizes content.
 *
 * @module utils/administrative-authorization
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { ModerationStatusEnum, PermissionEnum } from '@repo/schemas';
import type { Actor } from '../types';
import { hasPermission } from './permission';

/** An administrative action a route authorized, bound to its subject. */
export interface AdministrativeAuthorization {
    /**
     * The catalog action step 3 permitted: action 15 (edit somebody else's
     * content) or action 27 (change somebody else's business lines).
     */
    readonly action: 'ACC_15' | 'ACC_27';
    /** The subject step 3 resolved: the owner of the listing. */
    readonly subjectId: string;
}

const storage = new AsyncLocalStorage<AdministrativeAuthorization>();

/**
 * Runs `run` inside the scope of an administrative authorization. Call it ONLY
 * from a route whose listing-access chain permitted that action on that subject.
 *
 * @param input.authorization - The action and the subject step 3 authorized.
 * @param input.run - The service call the authorization covers.
 * @returns Whatever `run` returns.
 */
export function runWithAdministrativeAuthorization<T>(input: {
    readonly authorization: AdministrativeAuthorization;
    readonly run: () => Promise<T>;
}): Promise<T> {
    return storage.run(input.authorization, input.run);
}

/**
 * Reads the administrative authorization of the current scope.
 *
 * @returns `{ authorization }`, `null` outside any authorized scope.
 */
export function resolveAdministrativeAuthorization(): {
    readonly authorization: AdministrativeAuthorization | null;
} {
    return { authorization: storage.getStore() ?? null };
}

/**
 * Whether the current write is action 15 on a listing of `ownerId`: an
 * authorized ACC_15 scope bound to that owner, an actor who is NOT the owner,
 * and the actor still holding action 15's own permission (defense in depth).
 *
 * @param input.actor - The actor of the write.
 * @param input.ownerId - The owner of the listing written.
 * @returns `true` only when all three hold.
 */
export function isAction15AuthorizedFor(input: {
    readonly actor: Actor;
    readonly ownerId?: string | null;
}): boolean {
    const { actor, ownerId } = input;
    if (!ownerId || actor.id === ownerId) return false;
    const { authorization } = resolveAdministrativeAuthorization();
    if (authorization?.action !== 'ACC_15' || authorization.subjectId !== ownerId) return false;
    return hasPermission(actor, PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT);
}

const foreignEditRecord = new AsyncLocalStorage<{ readonly subjectId: string }>();

/**
 * Runs a web route on somebody else's listing so that its content edits are RECORDED
 * (HOS-354 §6.5). It opens no authorization: the write keeps the rules it has today, and
 * {@link isAction15AuthorizedFor} stays false. It exists because the web routes let
 * action 15 edit a foreign listing without leaving the event the admin routes leave.
 *
 * @param input.subjectId - The listing's owner, as step 3 resolved it.
 * @param input.run - The route's work.
 * @returns Whatever `run` returns.
 */
export function runWithForeignEditRecord<T>(input: {
    readonly subjectId: string;
    readonly run: () => Promise<T>;
}): Promise<T> {
    return foreignEditRecord.run({ subjectId: input.subjectId }, input.run);
}

/**
 * Whether the current write must leave an action-15 event without being inside an
 * action-15 scope. See {@link runWithForeignEditRecord}.
 *
 * @param input.actor - The actor of the write.
 * @param input.ownerId - The owner of the listing written.
 * @returns `true` only for the owner the scope names and an actor holding action 15.
 */
export function isForeignEditRecorded(input: {
    readonly actor: Actor;
    readonly ownerId?: string | null;
}): boolean {
    const { actor, ownerId } = input;
    if (!ownerId || actor.id === ownerId) return false;
    if (foreignEditRecord.getStore()?.subjectId !== ownerId) return false;
    return hasPermission(actor, PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT);
}

/**
 * The moderation state a media row gets when the caller sent none.
 *
 * Nothing in the platform approves a `PENDING` photo and every read path keeps
 * only `APPROVED` rows, so a photo defaulted to `PENDING` is invisible forever
 * (and can leave the publish gate reporting the featured image missing). The
 * default is therefore `APPROVED`, except inside an `ACC_15` scope: support
 * editing on behalf of the owner (HOS-2785) never approves its own upload.
 * An explicitly sent state is never routed through here; callers keep it.
 *
 * @returns `PENDING` inside an `ACC_15` scope, `APPROVED` otherwise.
 */
export function resolveDefaultMediaModerationState(): ModerationStatusEnum {
    return resolveAdministrativeAuthorization().authorization?.action === 'ACC_15'
        ? ModerationStatusEnum.PENDING
        : ModerationStatusEnum.APPROVED;
}
