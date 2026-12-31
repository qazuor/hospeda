import {
    AgreementAuthorizeInputSchema,
    AgreementAuthorizeResponseSchema,
    AgreementsMineResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { authorizeAgreement, readOwnAgreements } from '@repo/service-core';
import { z } from 'zod';
import { privateNoStoreMiddleware } from '../../../middlewares/private-no-store';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createRouter } from '../../../utils/create-app';
import { createProtectedRoute } from '../../../utils/route-factory';
import { respondToAuthorizeProviderError } from '../../billing-subscription/provider-authorize-error';
import { buildAuthorizeAgreementPorts } from '../authorize-ports';
import { protectedAgreementContinuationPreviewRoute } from './continuation-preview';
import { protectedAgreementContinueWithoutRoute } from './continue-without';
import { protectedAgreementInterestRoute } from './interest';
import { protectedAgreementAdjustmentRoute } from './responses';
import { protectedAgreementWelcomeSeenRoute } from './welcome';

/** List the agreements of the authenticated account (AC-3.11). */
export const protectedReadOwnAgreementsRoute = createProtectedRoute({
    method: 'get',
    path: '/mine',
    summary: 'Read own agreements',
    description: 'Returns the offered and active commercial agreements of the account.',
    tags: ['Billing agreements'],
    requiredPermissions: [PermissionEnum.BILLING_VIEW_OWN],
    emailUnverifiedOperation: 'READ_OWN',
    responseSchema: AgreementsMineResponseSchema,
    handler: async (ctx) =>
        readOwnAgreements({
            userId: getActorFromContext(ctx).id,
            impersonated: Boolean(ctx.get('actAs')),
            now: getClock().clock.now()
        })
});

/**
 * Authorize an offered CARD agreement and get its checkout URL (AC-3.2). `actAs` is `DENY`, as
 * on the card signup: nobody commits another account to a charge. Somebody else's agreement
 * answers 404 (AC-3.6) and provider refusals answer what the card signup answers (AC-3.19).
 */
export const protectedAuthorizeAgreementRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{agreementId}/authorize',
    summary: 'Authorize a commercial agreement',
    description: 'Creates the pending payer of an offered agreement and returns its checkout.',
    tags: ['Billing agreements'],
    requestParams: { agreementId: z.string().uuid() },
    requestBody: AgreementAuthorizeInputSchema,
    responseSchema: AgreementAuthorizeResponseSchema,
    handler: async (ctx, params, body) => {
        const { versionId, payerEmail } = AgreementAuthorizeInputSchema.parse(body);
        try {
            return await authorizeAgreement(
                {
                    agreementId: params.agreementId as string,
                    versionId,
                    via: { kind: 'SESSION', actorUserId: getActorFromContext(ctx).id },
                    payerEmail
                },
                buildAuthorizeAgreementPorts()
            );
        } catch (error) {
            const providerErrorResponse = respondToAuthorizeProviderError({
                error,
                ctx,
                includeReads: true
            });
            if (providerErrorResponse) return providerErrorResponse;
            throw error;
        }
    }
});

const app = createRouter();
// Errors too: every answer here is about one account's money.
app.use('*', privateNoStoreMiddleware());
app.route('/', protectedReadOwnAgreementsRoute);
app.route('/', protectedAuthorizeAgreementRoute);
app.route('/', protectedAgreementAdjustmentRoute);
app.route('/', protectedAgreementInterestRoute);
app.route('/', protectedAgreementContinueWithoutRoute);
app.route('/', protectedAgreementContinuationPreviewRoute);
app.route('/', protectedAgreementWelcomeSeenRoute);

/** Protected agreement routes of My account. */
export const protectedBillingAgreementRoutes = app;
