/**
 * What a person may change on their own account from the web: the body schema and the
 * settings checks shared by the PUT and PATCH routes.
 *
 * @module routes/user/protected/self-update
 */

import {
    BirthDateHttpInputSchema,
    ServiceErrorCode,
    UserPatchInputSchema,
    UserSettingsWebPatchSchema
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

/**
 * Body schema of the protected PUT and PATCH routes.
 *
 * This is an EXPLICIT ALLOWLIST (`pick`) of the only fields a user may edit
 * on their own profile from the web app. Everything else is dropped by Zod
 * before the payload ever reaches `UserService.update`.
 *
 * Why an allowlist and not `UserPatchInputSchema` (= `UserSchema` made
 * partial)? Several system-managed flags on `UserSchema` declare a
 * `.default(false)` / `.default([])` — `emailVerified`, `profileCompleted`,
 * `setPasswordPrompted`, `banned`, `permissions`. Zod's
 * `.partial()` does NOT suppress those defaults: when the field is absent from
 * a partial PATCH body, Zod still injects the default value. Hono's validator
 * returns that parsed output, so a user editing (say) their display name would
 * have `emailVerified`/`profileCompleted` silently reset to `false` and
 * persisted — locking them out on next login and bouncing them back to the
 * onboarding flow. Picking only the editable fields makes mass-assignment of
 * system flags structurally impossible, defaults included.
 *
 * The editable set is the union of every field the web app sends on this
 * endpoint (profile edit form, avatar upload, preferences toggles). `settings`
 * is layered in separately and constrained to the web-scoped allowlist
 * (`UserSettingsWebPatchSchema`): no `themeAdmin` / `languageAdmin`, no admin
 * defaults — strict-mode parsing rejects admin keys at the validator layer.
 *
 * If a new user-editable field is added to the profile UI, it MUST be added
 * to this `pick` or it will be silently ignored.
 *
 * `birthDate` is overridden with `BirthDateHttpInputSchema` (BETA-34): the
 * picked domain field is `z.date()`, which the route-factory's OpenAPI
 * conversion turns into a full ISO-8601 datetime validator that rejects the
 * plain `YYYY-MM-DD` string the web app's date input sends. See
 * `BirthDateHttpInputSchema`'s JSDoc for the full rationale.
 *
 * PUT used to accept everything `UserUpdateInputSchema` does not omit, `email` included:
 * whoever held a session could move the account to another mailbox and then reset its
 * password (HOS-354 review). Both routes now share this list.
 *
 * SPEC-096 / REQ-096-05 / T-032.
 */
export const UserSelfUpdateInputSchema = UserPatchInputSchema.pick({
    displayName: true,
    firstName: true,
    lastName: true,
    image: true,
    birthDate: true,
    profile: true,
    contactInfo: true,
    socialNetworks: true,
    location: true
}).extend({
    settings: UserSettingsWebPatchSchema.optional(),
    birthDate: BirthDateHttpInputSchema
});

/**
 * Admin-only settings keys. If a protected (non-admin) user submits any of
 * these on a PATCH request, the request is rejected with 403 — the actor is
 * authenticated, so it is not a 401, but they lack the privilege to modify
 * admin-surface theme/language preferences (SPEC-096 / REQ-096-05 / T-032).
 */
const ADMIN_ONLY_SETTINGS_KEYS = ['themeAdmin', 'languageAdmin'] as const;

/**
 * Validate the `settings` field on a protected PATCH request against the
 * web-scoped allowlist. Rejects:
 *   - Admin-only keys (`themeAdmin`, `languageAdmin`)        → HTTP 403
 *   - Any other unknown key                                  → HTTP 400
 */
export const validateProtectedSettings = (settings: unknown): void => {
    if (settings == null || typeof settings !== 'object') {
        return;
    }
    const submittedKeys = Object.keys(settings as Record<string, unknown>);

    // 403 takes precedence over 400 — surface admin-only rejection before
    // surfacing a "this key is unknown" message.
    const adminLeak = submittedKeys.find((k) =>
        (ADMIN_ONLY_SETTINGS_KEYS as readonly string[]).includes(k)
    );
    if (adminLeak !== undefined) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            `Field '${adminLeak}' is not writable on the protected (web) endpoint`
        );
    }

    const result = UserSettingsWebPatchSchema.safeParse(settings);
    if (!result.success) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Invalid settings payload for the web (protected) endpoint',
            result.error.flatten()
        );
    }
};

/** Settings that are a consent of the account's owner. Nobody else may answer for them. */
const CONSENT_SETTINGS_KEYS = [
    'newsletter',
    'notifications',
    'aiQuestionsDigest',
    'publicProfileShowSocialNetworks'
] as const;

/**
 * Stops an operator inside a customer's account from changing what the customer agreed to
 * receive (HOS-354 §6.4) or to show publicly. The route is `ALLOW` because the rest of the profile is.
 *
 * @throws {ServiceError} FORBIDDEN with reason `ACT_AS_FORBIDDEN`.
 */
export const assertNoConsentChange = ({
    c,
    settings
}: {
    readonly c: Context;
    readonly settings: unknown;
}): void => {
    if (!c.get('actAs') || settings === null || typeof settings !== 'object') return;
    if (!CONSENT_SETTINGS_KEYS.some((key) => Object.hasOwn(settings, key))) return;
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'This action is not available while you are in another account.',
        undefined,
        'ACT_AS_FORBIDDEN'
    );
};
