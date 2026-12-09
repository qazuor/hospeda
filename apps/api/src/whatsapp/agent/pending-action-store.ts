/**
 * Pending-action store (HOS-2185 T-033, spec 6.6, OQ-3 = Postgres).
 *
 * A write action awaits the owner's Enviar/Cancelar tap for 10 minutes. The
 * single-use guarantee lives in the model's conditional UPDATE; an expired,
 * already-resolved or foreign action all read as `expired`, so no id leaks.
 *
 * @module whatsapp/agent/pending-action-store
 */

import {
    type SelectWhatsappPendingAction,
    type WhatsappPendingActionModel,
    type WhatsappPendingActionResolution,
    whatsappPendingActionModel
} from '@repo/db';

/** Lifetime of a pending action. */
export const PENDING_ACTION_TTL_MS = 10 * 60_000;

const SEND_PREFIX = 'wa_send:';
const CANCEL_PREFIX = 'wa_cancel:';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Write tools whose newer preview supersedes the earlier live previews of the
 * same subject (HOS-2926): tool name to the stored-input key naming the subject.
 * `reply_review` publishes a public reply that cannot be undone, so an old
 * Enviar must not publish text A after the owner asked for text B. The step-1
 * token of the tool is revoked the same way (`revokesEarlier`); this keeps the
 * stale buttons from even reaching the tool.
 */
export const SUPERSEDED_BY_SUBJECT: Readonly<Record<string, string>> = {
    reply_review: 'reviewId'
};

/** Persistence port (injectable for tests). */
export interface PendingActionStoreDeps {
    readonly pending: Pick<WhatsappPendingActionModel, 'create' | 'resolveOnce'> &
        Partial<Pick<WhatsappPendingActionModel, 'expireLiveBySubject'>>;
}

const defaultDeps = (): PendingActionStoreDeps => ({ pending: whatsappPendingActionModel });

/**
 * Stores a pending action with a 10 minute TTL. For a tool in
 * {@link SUPERSEDED_BY_SUBJECT}, first expires the user's earlier live actions
 * of the same tool on the same subject.
 *
 * @param input - Owner, tool, the validated input to run on confirmation, the
 *   preview shown to the owner and an optional confirmation token.
 * @param deps - Persistence port (defaults to the real model).
 * @returns The new action id.
 */
export async function createPendingAction(
    input: {
        readonly userId: string;
        readonly toolName: string;
        readonly input: Record<string, unknown>;
        readonly previewText: string;
        readonly confirmationToken?: string | null;
        readonly now: Date;
    },
    deps: PendingActionStoreDeps = defaultDeps()
): Promise<{ readonly id: string }> {
    const subjectKey = Object.hasOwn(SUPERSEDED_BY_SUBJECT, input.toolName)
        ? SUPERSEDED_BY_SUBJECT[input.toolName]
        : undefined;
    const subjectValue = subjectKey === undefined ? undefined : input.input[subjectKey];
    if (subjectKey !== undefined && typeof subjectValue === 'string' && subjectValue.length > 0) {
        await deps.pending.expireLiveBySubject?.({
            userId: input.userId,
            toolName: input.toolName,
            subjectKey,
            subjectValue,
            now: input.now
        });
    }
    const row = await deps.pending.create({
        userId: input.userId,
        toolName: input.toolName,
        input: input.input,
        previewText: input.previewText,
        confirmationToken: input.confirmationToken ?? null,
        expiresAt: new Date(input.now.getTime() + PENDING_ACTION_TTL_MS)
    });
    return { id: row.id };
}

/**
 * Atomically resolves a pending action for its owner.
 *
 * @param input - Action id, acting user, the resolution and the current time.
 * @param deps - Persistence port (defaults to the real model).
 * @returns The action to execute, or `{ expired: true }` when it is expired,
 *   already resolved, or owned by another user.
 */
export async function resolvePendingAction(
    input: {
        readonly id: string;
        readonly userId: string;
        readonly resolution: WhatsappPendingActionResolution;
        readonly now: Date;
    },
    deps: PendingActionStoreDeps = defaultDeps()
): Promise<{ readonly action: SelectWhatsappPendingAction } | { readonly expired: true }> {
    const action = await deps.pending.resolveOnce(input);
    return action ? { action } : { expired: true };
}

/**
 * Builds the interactive-button ids for a pending action.
 *
 * @param input - The pending action id.
 * @returns `wa_send:<id>` and `wa_cancel:<id>`.
 */
export function toButtonIds(input: { readonly id: string }): {
    readonly send: string;
    readonly cancel: string;
} {
    return { send: `${SEND_PREFIX}${input.id}`, cancel: `${CANCEL_PREFIX}${input.id}` };
}

/**
 * Parses a button id received from Meta.
 *
 * @param input - The raw button id.
 * @returns The kind and action id, or `null` when malformed.
 */
export function parseButtonId(input: { readonly raw: string }): {
    readonly kind: 'send' | 'cancel';
    readonly id: string;
} | null {
    const entries = [
        ['send', SEND_PREFIX],
        ['cancel', CANCEL_PREFIX]
    ] as const;
    for (const [kind, prefix] of entries) {
        if (input.raw.startsWith(prefix)) {
            const id = input.raw.slice(prefix.length);
            return UUID_PATTERN.test(id) ? { kind, id } : null;
        }
    }
    return null;
}
