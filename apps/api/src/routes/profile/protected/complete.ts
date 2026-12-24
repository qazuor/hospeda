/**
 * @route POST /api/v1/protected/profile/complete
 *
 * Profile completion endpoint (SPEC-113 T-113-02).
 *
 * Authenticated users submit this after their first sign-in to persist
 * baseline profile data (displayName, optional firstName, optional phone,
 * optional locale, optional theme, optional newsletter opt-in) and flip the
 * `profile_completed` flag to TRUE.
 *
 * The response includes `requiresSetPassword` so the web frontend knows
 * whether to next-route the user to `/mi-cuenta/agregar-contrasena/`.
 */

import {
    CompleteProfileBodySchema,
    CompleteProfileResponseSchema,
    NEWSLETTER_CONSENT_VERSION,
    type NewsletterAccountConsent,
    NewsletterSourceEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { captureNewsletterRequestAudit } from '../../../lib/auth-newsletter';
import { resolveClientIp } from '../../../middlewares/rate-limit';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import type { z } from '../../../utils/zod';
import { getNewsletterConsentWriter } from '../../newsletter/protected/_singletons';
import { getDefaultNewsletterService, getDefaultUserService } from './_singletons';
import { canChooseProfileNewsletter } from './newsletter-choice';

/**
 * Minimal slice of UserService used by the complete-profile handler.
 * Allows unit tests to stub the service without standing up the full stack.
 */
export interface CompleteProfileUserService {
    completeProfile: (
        actor: ReturnType<typeof getActorFromContext>,
        input: {
            userId: string;
            firstName: string;
            lastName: string;
            displayName?: string;
            birthDate?: string;
            imageUrl?: string;
            phone?: string;
            locale?: 'es' | 'en' | 'pt';
            theme?: 'system' | 'light' | 'dark';
            newsletterOptIn?: boolean;
            bio?: string;
            website?: string;
            occupation?: string;
            socialNetworks?: {
                facebook?: string;
                instagram?: string;
                twitter?: string;
                linkedIn?: string;
                tiktok?: string;
                youtube?: string;
            };
            location?: { country: string; region?: string; city?: string };
            acceptedTerms: true;
        }
    ) => Promise<{
        data?: { profileCompleted: true; requiresSetPassword: boolean } | null;
        error?: { code: ServiceErrorCode; message: string } | null;
    }>;
}

/**
 * Minimal slice of NewsletterSubscriberService used by the handler.
 */
export interface CompleteProfileNewsletterService {
    recordRefusal: (
        input: NewsletterAccountConsent
    ) => Promise<{ error?: { code: ServiceErrorCode } | null }>;
    subscribeOnProfileCompletion: (
        actor: ReturnType<typeof getActorFromContext>,
        input: NewsletterAccountConsent
    ) => Promise<{ error?: { code: ServiceErrorCode } | null }>;
}

/** Dependency injection bag for the pure handler. */
export interface CompleteProfileDeps {
    userService?: CompleteProfileUserService;
    newsletterService?: CompleteProfileNewsletterService;
}

/** Body shape (post-Zod-parsed) consumed by the handler. */
export type CompleteProfileBody = z.infer<typeof CompleteProfileBodySchema>;

/**
 * Pure handler for the complete-profile route.
 *
 * Extracted so that tests can pass typed stubs without booting the full
 * service-core stack.  The route wiring below delegates directly to this.
 *
 * @param ctx - Hono request context (used for actor + request fingerprint).
 * @param body - Validated request body.
 * @param deps - Optional service dependency overrides (for testing).
 * @returns `{ profileCompleted: true, requiresSetPassword: boolean }`.
 */
export const completeProfileHandler = async (
    ctx: Context,
    body: CompleteProfileBody,
    deps: CompleteProfileDeps = {}
): Promise<{ profileCompleted: true; requiresSetPassword: boolean }> => {
    const actor = getActorFromContext(ctx);

    // TYPE-WORKAROUND: UserService structurally satisfies CompleteProfileUserService.
    const userSvc =
        deps.userService ?? (getDefaultUserService() as unknown as CompleteProfileUserService);

    // The page might be stale (or the client might send the field even when hidden).
    const newsletterOptIn =
        body.newsletterOptIn !== undefined &&
        (await canChooseProfileNewsletter({ userId: actor.id }))
            ? body.newsletterOptIn
            : undefined;

    // 1. Persist profile fields and flip profileCompleted = true.
    const profileResult = await userSvc.completeProfile(actor, {
        userId: actor.id,
        firstName: body.firstName,
        lastName: body.lastName,
        displayName: body.displayName,
        birthDate: body.birthDate,
        imageUrl: body.imageUrl,
        phone: body.phone,
        locale: body.locale,
        theme: body.theme,
        newsletterOptIn,
        bio: body.bio,
        website: body.website,
        occupation: body.occupation,
        socialNetworks: body.socialNetworks,
        location: body.location,
        acceptedTerms: body.acceptedTerms
    });

    if (profileResult.error) {
        throw new ServiceError(profileResult.error.code, profileResult.error.message);
    }
    if (!profileResult.data) {
        throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'completeProfile returned no data');
    }

    // 2. Newsletter opt-in — delegate to NewsletterSubscriberService when requested.
    if (newsletterOptIn !== undefined) {
        try {
            // We need the user's email from actor (resolved by Better Auth + actorMiddleware).
            // The actor object exposes `email` via the session user.
            // If email is missing we skip newsletter without failing the whole flow.
            const userEmail = (actor as Record<string, unknown>).email as string | undefined;
            if (userEmail) {
                const input = {
                    userId: actor.id,
                    email: userEmail,
                    locale: body.locale,
                    source: NewsletterSourceEnum.ACCOUNT_PREFERENCES,
                    consent: {
                        ...captureNewsletterRequestAudit({
                            headers: ctx.req.raw.headers,
                            ip: resolveClientIp({ c: ctx }).trustedIp
                        }),
                        version: NEWSLETTER_CONSENT_VERSION.profile
                    }
                };
                const result = newsletterOptIn
                    ? await (
                          deps.newsletterService ?? getDefaultNewsletterService()
                      ).subscribeOnProfileCompletion(actor, input)
                    : await (deps.newsletterService ?? getNewsletterConsentWriter()).recordRefusal(
                          input
                      );
                if (result?.error)
                    apiLogger.warn(
                        { userId: actor.id, code: result.error.code },
                        'Could not persist profile newsletter consent'
                    );
            }
        } catch {
            // The profile write has already persisted any explicit refusal.
            apiLogger.warn({ userId: actor.id }, 'Could not persist profile newsletter consent');
        }
    }

    return {
        profileCompleted: true as const,
        requiresSetPassword: profileResult.data.requiresSetPassword
    };
};

export const profileCompleteRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/complete',
    summary: 'Complete the post-signup profile',
    description:
        'Persists baseline profile data (displayName, optional phone, optional locale, optional newsletter opt-in) and flips profile_completed = true. Returns requiresSetPassword so the frontend can decide whether to route to the set-password step.',
    tags: ['Profile'],
    requestBody: CompleteProfileBodySchema,
    responseSchema: CompleteProfileResponseSchema,
    handler: async (ctx, _params, body) => completeProfileHandler(ctx, body as CompleteProfileBody),
    options: {
        customRateLimit: { requests: 10, windowMs: 60000 }
    }
});
