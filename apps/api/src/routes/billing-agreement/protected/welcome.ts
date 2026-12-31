import { AgreementWelcomeSeenRequestSchema } from '@repo/schemas';
import { acknowledgeAgreementWelcome } from '@repo/service-core';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createProtectedRoute } from '../../../utils/route-factory';

/** Acknowledge the welcome after it rendered, so it is highlighted only once (AC-20.2). */
export const protectedAgreementWelcomeSeenRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{agreementId}/welcome-seen',
    summary: 'Acknowledge the agreement welcome',
    description: 'Idempotent. Answers 204 without a body.',
    tags: ['Billing agreements'],
    requestParams: { agreementId: z.string().uuid() },
    requestBody: AgreementWelcomeSeenRequestSchema,
    responseSchema: z.object({}),
    handler: async (ctx, params) => {
        await acknowledgeAgreementWelcome({
            userId: getActorFromContext(ctx).id,
            agreementId: params.agreementId as string,
            impersonated: Boolean(ctx.get('actAs')),
            now: getClock().clock.now()
        });
        return ctx.body(null, 204);
    }
});
