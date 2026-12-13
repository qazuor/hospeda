/**
 * @file whoami-reader.ts
 * @description The reads `whoami` makes about the connected account
 * (HOS-2790): the visible name and the deployment environment.
 *
 * The user row is read whole by the model, so the projection is the safety:
 * only the three name fields cross out of {@link readOwnDisplayName}. No
 * email, phone, id or billing column leaves this module.
 *
 * The model is built lazily: nothing here touches `@repo/db` at import time.
 */

import { UserModel } from '@repo/db';

/** Deployment environment as `whoami` reports it. */
export type WhoamiEnvironment = 'prod' | 'staging' | 'dev' | 'unknown';

let userModel: UserModel | undefined;

/** The user model, built on first use. */
function users(): UserModel {
    userModel ??= new UserModel();
    return userModel;
}

/** A user row narrowed to the name fields. */
interface NameRow {
    readonly displayName?: string | null;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
}

/**
 * Resolves the name the account shows: the chosen display name, else first and
 * last name, else the first name.
 *
 * @param params.row - The name fields of the user row
 * @returns The name, or `null` when the account has none
 */
export function resolveOwnDisplayName({ row }: { readonly row: NameRow }): string | null {
    const display = row.displayName?.trim();
    if (display) {
        return display;
    }
    const full = [row.firstName, row.lastName]
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part))
        .join(' ');
    return full || null;
}

/**
 * Reads the visible name of one account.
 *
 * @param params.userId - The actor's own user id
 * @returns The name, or `null` when the account has none or is no longer on file
 */
export async function readOwnDisplayName({
    userId
}: {
    readonly userId: string;
}): Promise<string | null> {
    const row = (await users().findById(userId)) as NameRow | null;
    return row ? resolveOwnDisplayName({ row }) : null;
}

/**
 * Maps `HOSPEDA_DEPLOY_ENV` to what the assistant tells the user. `preview` is
 * the staging deployment. Unset is `unknown`, never guessed as production.
 *
 * @param params.deployEnv - The raw `HOSPEDA_DEPLOY_ENV` value
 * @returns The environment label
 */
export function resolveWhoamiEnvironment({
    deployEnv
}: {
    readonly deployEnv: string | undefined;
}): WhoamiEnvironment {
    switch (deployEnv) {
        case 'prod':
            return 'prod';
        case 'preview':
            return 'staging';
        case 'dev':
        case 'test':
            return 'dev';
        default:
            return 'unknown';
    }
}
