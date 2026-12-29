import { AgreementLinkResolveResponseSchema, AgreementLinkTokenInputSchema } from '@repo/schemas';
import { resolveAgreementLink } from '@repo/service-core';
import { getClock } from '../../../utils/clock';
import { createRouter } from '../../../utils/create-app';
import { createPublicRoute } from '../../../utils/route-factory';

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

const app = createRouter();
// Cover errors and the limiter too, including responses returned before the handler runs.
app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'private, no-store');
});
app.route('/', resolveAgreementLinkRoute);

/** Public agreement bearer-link routes. */
export const publicBillingAgreementLinkRoutes = app;
