import {
    AgreementLinkAuthorizeInputSchema,
    AgreementLinkAuthorizeResponseSchema,
    AgreementLinkResolveResponseSchema,
    AgreementLinkTokenInputSchema
} from '@repo/schemas';
import { authorizeAgreement, resolveAgreementLink } from '@repo/service-core';
import { getClock } from '../../../utils/clock';
import { createRouter } from '../../../utils/create-app';
import { createPublicRoute } from '../../../utils/route-factory';
import { respondToAuthorizeProviderError } from '../../billing-subscription/provider-authorize-error';
import { buildAuthorizeAgreementPorts } from '../authorize-ports';
import { toPublicAuthorizeError } from './authorize-answer';
import { authorizeTokenLimiter, validateAuthorizeBody } from './authorize-limits';

/** Resolve a token supplied only in the POST body, without consuming its link. */
export const resolveAgreementLinkRoute = createPublicRoute({
    method: 'post',
    path: '/resolve',
    actAs: 'DENY',
    summary: 'Read agreement payment link terms',
    description:
        'Resolve an agreement link without exposing billing reasons or account identifiers.',
    tags: ['Billing agreements'],
    requestBody: AgreementLinkTokenInputSchema,
    responseSchema: AgreementLinkResolveResponseSchema,
    successStatusCode: 200,
    options: { customRateLimit: { requests: 10, windowMs: 60_000 } },
    handler: async (_c, _params, body) => {
        const { token } = AgreementLinkTokenInputSchema.parse(body);
        return resolveAgreementLink({ token, now: getClock().clock.now() });
    }
});

/**
 * Authorize the CARD agreement of a signed link and get its checkout (AC-4.5). Order of the
 * gates: per IP, then body validation, then per token. The answer carries nothing about the
 * customer, on success or on refusal.
 */
export const authorizeAgreementLinkRoute = createPublicRoute({
    method: 'post',
    path: '/authorize',
    actAs: 'DENY',
    summary: 'Authorize a commercial agreement from its link',
    description:
        'Creates or reuses the pending payer of a linked agreement and returns its checkout.',
    tags: ['Billing agreements'],
    requestBody: AgreementLinkAuthorizeInputSchema,
    responseSchema: AgreementLinkAuthorizeResponseSchema,
    successStatusCode: 200,
    options: {
        customRateLimit: { requests: 10, windowMs: 60_000 },
        middlewares: [validateAuthorizeBody, authorizeTokenLimiter]
    },
    handler: async (ctx, _params, body) => {
        const { token, payerEmail } = AgreementLinkAuthorizeInputSchema.parse(body);
        try {
            return await authorizeAgreement(
                { via: { kind: 'LINK', token }, payerEmail },
                buildAuthorizeAgreementPorts()
            );
        } catch (error) {
            const providerErrorResponse = respondToAuthorizeProviderError({
                error,
                ctx,
                includeReads: true
            });
            if (providerErrorResponse) return providerErrorResponse;
            throw toPublicAuthorizeError(error);
        }
    }
});

const app = createRouter();
// Cover errors and the limiter too, including responses returned before the handler runs.
app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
});
app.route('/', resolveAgreementLinkRoute);
app.route('/', authorizeAgreementLinkRoute);

/** Public agreement bearer-link routes. */
export const publicBillingAgreementLinkRoutes = app;
