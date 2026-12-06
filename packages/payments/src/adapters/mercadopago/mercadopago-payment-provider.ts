/**
 * The Mercado Pago adapter (DEC-MP-005): the provider we use, behind the same
 * interface as the fake.
 *
 * It declares, gap by gap, what the provider offers of each capability
 * (`MERCADOPAGO_CAPABILITY_SUPPORT`). Authorization creation, authorization
 * reads, charge reads, listings and one-time payment pages use native fetch. The
 * provider runs recurring charges itself, so an on-demand charge is rejected.
 * No SDK is imported here or elsewhere (GUARD:G12).
 */
import type { Clock } from '@repo/billing-verticals-contract';
import { z } from 'zod';
import type { CapabilitySupportMap, PaymentCapability } from '../../provider/capabilities';
import { PaymentProviderError } from '../../provider/errors';
import type {
    AuthorizationRef,
    AuthorizationSearchInput,
    AuthorizationSearchResult,
    AuthorizationSnapshot,
    AuthorizeInput,
    AuthorizeResult,
    ChangeAmountInput,
    ChargeInput,
    ChargeListResult,
    ChargeRef,
    ChargeResult,
    ChargeSearchInput,
    ChargeSearchResult,
    ChargeSnapshot,
    MutationAcknowledgement,
    NoticeDelivery,
    OneTimePaymentInput,
    OneTimePaymentResult,
    PaymentPageRef,
    PaymentPageSnapshot,
    PaymentProvider,
    ProviderNotice,
    RefundInput,
    RefundResult
} from '../../provider/payment-provider';
import type { ProviderRead } from '../../provider/provider-read';
import { stampProviderRead } from '../../provider/provider-read';
import {
    AuthorizationRefSchema,
    AuthorizationSearchInputSchema,
    AuthorizeInputSchema,
    ChangeAmountInputSchema,
    ChargeInputSchema,
    ChargeRefSchema,
    ChargeSearchInputSchema,
    NoticeDeliverySchema,
    oneTimePaymentInputSchemaFor,
    PaymentPageRefSchema,
    PaymentProviderOptionsSchema,
    parseProviderInput,
    RefundInputSchema
} from '../../provider/schemas';
import { currentTrafficContext } from '../../provider/traffic-context';
import { ProviderTrafficGovernor } from '../../provider/traffic-governor';
import { readMercadoPagoAuthorization } from './mercadopago-authorization-read';
import {
    type MercadoPagoCredentialMode,
    withMeasuredAuthorizationRefusal
} from './mercadopago-authorization-refusal';
import { MERCADOPAGO_CAPABILITY_SUPPORT } from './mercadopago-capability-support';
import { readMercadoPagoCharge } from './mercadopago-charge-read';
import { listMercadoPagoCharges } from './mercadopago-charges';
import {
    assertResponseOk,
    type MercadoPagoSend,
    parseResponse,
    providerError
} from './mercadopago-http';
import {
    changeMercadoPagoAmount,
    refundMercadoPagoPayment,
    setMercadoPagoStatus
} from './mercadopago-mutations';
import { decodeMercadoPagoNotice } from './mercadopago-notice';
import {
    closeMercadoPagoPaymentPage,
    createMercadoPagoPaymentPage,
    readMercadoPagoPaymentPage
} from './mercadopago-payment-page';
import { searchMercadoPagoCharges } from './mercadopago-payment-search';
import {
    type MercadoPagoReadRetryPolicy,
    parseRetryAfterMs,
    sendWithReadRetry
} from './mercadopago-read-retry';
import type { AuthorizationForReference, MercadoPagoWarn } from './mercadopago-reference-link';
import { searchMercadoPagoAuthorizations } from './mercadopago-search';

const MercadoPagoOptionsSchema = z.strictObject({
    clock: z.custom<Clock>(
        (value) => typeof value === 'object' && value !== null && 'now' in value
    ),
    baseUrl: z.string().url().optional().default('https://api.mercadopago.com'),
    accessToken: z.string().min(1).optional(),
    timeoutMs: z.number().positive().finite().optional().default(5000),
    fetch: z.custom<typeof globalThis.fetch>((value) => typeof value === 'function').optional(),
    readRetry: z.custom<MercadoPagoReadRetryPolicy>(isReadRetryPolicy).optional(),
    sleep: z
        .custom<(ms: number) => Promise<void>>((value) => typeof value === 'function')
        .optional(),
    governor: z
        .custom<ProviderTrafficGovernor>((value) => value instanceof ProviderTrafficGovernor)
        .optional(),
    allowLocalHttpReturnUrl: z.boolean().optional().default(false),
    authorizationForReference: z
        .custom<AuthorizationForReference>((value) => typeof value === 'function')
        .optional(),
    warn: z.custom<MercadoPagoWarn>((value) => typeof value === 'function').optional(),
    credentialMode: z.enum(['sandbox', 'production']).optional().default('production')
});

function isReadRetryPolicy(value: unknown): value is MercadoPagoReadRetryPolicy {
    if (typeof value !== 'object' || value === null) return false;
    const policy = value as Record<string, unknown>;
    return ['maxAttempts', 'baseDelayMs', 'maxDelayMs', 'maxTotalDelayMs'].every(
        (key) => typeof policy[key] === 'number' && Number.isFinite(policy[key]) && policy[key] >= 0
    );
}

const AuthorizationResponseSchema = z.object({
    id: z.string().min(1),
    init_point: z.string().url()
});
/** The Mercado Pago payment provider adapter. */
export class MercadoPagoPaymentProvider implements PaymentProvider {
    readonly capabilitySupport: CapabilitySupportMap = MERCADOPAGO_CAPABILITY_SUPPORT;

    /**
     * The injected clock used to stamp every read by id (`stampProviderRead`).
     */
    private readonly clock: Clock;
    private readonly baseUrl: string;
    private readonly accessToken: string | undefined;
    private readonly timeoutMs: number;
    private readonly request: typeof globalThis.fetch;
    private readonly readRetry: MercadoPagoReadRetryPolicy | undefined;
    private readonly sleep: (ms: number) => Promise<void>;
    private readonly governor: ProviderTrafficGovernor | undefined;
    private readonly oneTimePaymentSchema: z.ZodType<OneTimePaymentInput>;
    private readonly authorizationForReference: AuthorizationForReference | undefined;
    private readonly warn: MercadoPagoWarn | undefined;
    private readonly credentialMode: MercadoPagoCredentialMode;

    private async send(args: {
        readonly capability: PaymentCapability;
        readonly path: string;
        readonly method: 'GET' | 'POST' | 'PUT';
        readonly body?: unknown;
        readonly headers?: Readonly<Record<string, string>>;
    }): Promise<Response> {
        if (!this.accessToken)
            throw providerError(
                'UNAVAILABLE',
                args.capability,
                'Mercado Pago access token is not configured'
            );
        return sendWithReadRetry({
            method: args.method,
            policy: this.readRetry,
            sleep: this.sleep,
            now: () => this.clock.now(),
            retryOwnership: this.governor?.mode === 'enforce' ? 'governor' : 'legacy',
            trafficClass: currentTrafficContext()?.trafficClass ?? 'interactive',
            attempt: async ({ maxWaitMs } = {}) => {
                const trafficContext = currentTrafficContext();
                const trafficClass = trafficContext?.trafficClass ?? 'interactive';
                if (this.governor) {
                    try {
                        await this.governor.acquire({
                            trafficClass,
                            capability: args.capability,
                            ...(maxWaitMs === undefined ? {} : { maxWaitMs }),
                            unclassified: trafficContext === undefined
                        });
                    } catch (error) {
                        if (this.isGovernorRejection(error)) throw error;
                    }
                }
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), this.timeoutMs);
                try {
                    const response = await this.request(`${this.baseUrl}${args.path}`, {
                        method: args.method,
                        headers: {
                            Authorization: `Bearer ${this.accessToken}`,
                            ...(args.body ? { 'Content-Type': 'application/json' } : {}),
                            ...args.headers
                        },
                        ...(args.body ? { body: JSON.stringify(args.body) } : {}),
                        signal: controller.signal
                    });
                    try {
                        this.governor?.observe({
                            trafficClass,
                            capability: args.capability,
                            status: response.status,
                            retryAfterMs: parseRetryAfterMs({
                                value: response.headers.get('Retry-After'),
                                now: () => this.clock.now()
                            })
                        });
                    } catch {
                        // Observe bookkeeping never changes the provider response.
                    }
                    return response;
                } catch (cause) {
                    try {
                        this.governor?.observe({
                            trafficClass,
                            capability: args.capability,
                            networkError: true
                        });
                    } catch {
                        // Observe bookkeeping never changes the provider error.
                    }
                    throw new PaymentProviderError({
                        code: 'UNAVAILABLE',
                        capability: args.capability,
                        message: 'Mercado Pago is unavailable',
                        cause,
                        transient: { kind: 'UNAVAILABLE' }
                    });
                } finally {
                    clearTimeout(timer);
                }
            }
        });
    }

    /** Identify a rejection raised by governor admission, independent of mode naming. */
    private isGovernorRejection(error: unknown): boolean {
        return error instanceof PaymentProviderError && error.governorRejected === true;
    }

    /**
     * @param options.clock - The injected clock (AC:B1:17)
     */
    constructor(options: {
        readonly clock: Clock;
        readonly baseUrl?: string;
        readonly accessToken?: string;
        readonly timeoutMs?: number;
        readonly fetch?: typeof globalThis.fetch;
        readonly readRetry?: MercadoPagoReadRetryPolicy;
        readonly sleep?: (ms: number) => Promise<void>;
        /** Optional request governor; omit it for legacy/off behavior. */
        readonly governor?: ProviderTrafficGovernor;
        /**
         * Accept a plain-http return URL on `localhost` or `127.0.0.1` (HOS-2179). The
         * composition root sets it only outside production; omitted, it is https only.
         */
        readonly allowLocalHttpReturnUrl?: boolean;
        /**
         * Our own lookup from one of our references to the authorization we hold for it
         * (HOS-2748). It lets a charge that names no authorization be linked through its
         * reference, confirmed by the authorization's charge records. Omitted, such a charge
         * reads unlinked, as before.
         */
        readonly authorizationForReference?: AuthorizationForReference;
        /**
         * Where the adapter's warnings go (HOS-2748), e.g. a charge linked to us only by its
         * reference that its authorization never listed. Omitted, warnings are dropped.
         */
        readonly warn?: MercadoPagoWarn;
        /**
         * Test (`sandbox`) or real (`production`) credentials (HOS-2728). A refusal measured
         * only in sandbox keeps its meaning only there. Omitted, it is `production`.
         */
        readonly credentialMode?: MercadoPagoCredentialMode;
    }) {
        const parsed = MercadoPagoOptionsSchema.parse(options);
        this.clock = PaymentProviderOptionsSchema.parse({ clock: parsed.clock }).clock;
        this.baseUrl = parsed.baseUrl.replace(/\/$/, '');
        this.accessToken = parsed.accessToken;
        this.timeoutMs = parsed.timeoutMs;
        this.request = parsed.fetch ?? globalThis.fetch;
        this.readRetry = parsed.readRetry;
        this.sleep =
            parsed.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
        this.governor = parsed.governor;
        this.oneTimePaymentSchema = oneTimePaymentInputSchemaFor({
            allowLocalHttpReturnUrl: parsed.allowLocalHttpReturnUrl
        });
        this.authorizationForReference = parsed.authorizationForReference;
        this.warn = parsed.warn;
        this.credentialMode = parsed.credentialMode;
    }

    /** Capability 1 · authorize. */
    async authorize(input: AuthorizeInput): Promise<AuthorizeResult> {
        parseProviderInput({ schema: AuthorizeInputSchema, input, capability: 'authorize' });
        const response = await this.send({
            capability: 'authorize',
            path: '/preapproval',
            method: 'POST',
            body: {
                reason: input.reason,
                external_reference: input.reference,
                ...(input.payerEmail ? { payer_email: input.payerEmail } : {}),
                ...(input.paymentToken ? { card_token_id: input.paymentToken } : {}),
                back_url: input.returnUrl,
                auto_recurring: {
                    frequency: input.cadence.everyMonths,
                    frequency_type: 'months',
                    transaction_amount: input.amount.amountMinor / 100,
                    currency_id: input.amount.currency,
                    ...(input.firstChargeAt ? { start_date: input.firstChargeAt } : {})
                }
            },
            headers: { 'X-Idempotency-Key': input.reference }
        });
        let parsed: z.infer<typeof AuthorizationResponseSchema>;
        try {
            parsed = await parseResponse(AuthorizationResponseSchema, response, 'authorize', () =>
                this.clock.now()
            );
        } catch (error) {
            // HOS-2728: a measured refusal answer names its meaning (RP21); any other stays bare.
            throw withMeasuredAuthorizationRefusal({ error, credentialMode: this.credentialMode });
        }
        return { authorizationId: parsed.id, approvalUrl: parsed.init_point };
    }

    /**
     * Capability 2 · charge. EX-31 and MERCADOPAGO_CAPABILITY_SUPPORT.charge
     * establish that recurring charges are provider-run, with no on-demand endpoint.
     */
    async charge(input: ChargeInput): Promise<ChargeResult> {
        parseProviderInput({ schema: ChargeInputSchema, input, capability: 'charge' });
        throw new PaymentProviderError({
            code: 'REJECTED',
            capability: 'charge',
            message: 'Mercado Pago charges every cycle on its own: there is no on-demand charge'
        });
    }

    /** Capability 2 · open a one-time payment page (HOS-2179 §5.1); moves no money. */
    async requestOneTimePayment(input: OneTimePaymentInput): Promise<OneTimePaymentResult> {
        const ref = { schema: this.oneTimePaymentSchema, input, capability: 'charge' } as const;
        const { value } = parseProviderInput(ref);
        const send: MercadoPagoSend = (args) => this.send(args);
        return createMercadoPagoPaymentPage({ input: value, now: this.clock.now(), send });
    }

    /** Capability 3 · change the amount. */
    async changeAmount(input: ChangeAmountInput): Promise<MutationAcknowledgement> {
        parseProviderInput({ schema: ChangeAmountInputSchema, input, capability: 'changeAmount' });
        return changeMercadoPagoAmount({ ...input, send: (args) => this.send(args) });
    }

    /** Capability 4 · pause. */
    async pause(input: AuthorizationRef): Promise<MutationAcknowledgement> {
        parseProviderInput({ schema: AuthorizationRefSchema, input, capability: 'pauseAndResume' });
        return setMercadoPagoStatus({
            authorizationId: input.authorizationId,
            status: 'paused',
            send: (args) => this.send(args)
        });
    }

    /** Capability 4 · resume. */
    async resume(input: AuthorizationRef): Promise<MutationAcknowledgement> {
        parseProviderInput({ schema: AuthorizationRefSchema, input, capability: 'pauseAndResume' });
        return setMercadoPagoStatus({
            authorizationId: input.authorizationId,
            status: 'authorized',
            send: (args) => this.send(args)
        });
    }

    /** Capability 5 · cancel. */
    async cancel(input: AuthorizationRef): Promise<MutationAcknowledgement> {
        parseProviderInput({ schema: AuthorizationRefSchema, input, capability: 'cancel' });
        const response = await this.send({
            capability: 'cancel',
            path: `/preapproval/${encodeURIComponent(input.authorizationId)}`,
            method: 'PUT',
            body: { status: 'cancelled' }
        });
        await assertResponseOk(response, 'cancel', () => this.clock.now());
        return { accepted: true, resourceId: input.authorizationId };
    }

    /** Capability 5 · close a payment page by moving its expiry to now (EX-66, unmeasured). */
    async closeOneTimePayment(input: PaymentPageRef): Promise<MutationAcknowledgement> {
        parseProviderInput({ schema: PaymentPageRefSchema, input, capability: 'cancel' });
        const { paymentPageId } = input;
        const send: MercadoPagoSend = (args) => this.send(args);
        return closeMercadoPagoPaymentPage({ paymentPageId, now: this.clock.now(), send });
    }

    /** Capability 6 · refund. */
    async refund(input: RefundInput): Promise<RefundResult> {
        parseProviderInput({ schema: RefundInputSchema, input, capability: 'refund' });
        return refundMercadoPagoPayment({ ...input, send: (args) => this.send(args) });
    }

    /** Capability 7 · read an authorization by id. */
    async readAuthorization(input: AuthorizationRef): Promise<ProviderRead<AuthorizationSnapshot>> {
        parseProviderInput({ schema: AuthorizationRefSchema, input, capability: 'read' });
        const snapshot = await readMercadoPagoAuthorization({
            authorizationId: input.authorizationId,
            send: (args) => this.send(args),
            now: () => this.clock.now()
        });
        return stampProviderRead({ clock: this.clock, snapshot });
    }

    /** Capability 7 · search authorizations. */
    async searchAuthorizations(
        input: AuthorizationSearchInput
    ): Promise<AuthorizationSearchResult> {
        parseProviderInput({ schema: AuthorizationSearchInputSchema, input, capability: 'read' });
        return searchMercadoPagoAuthorizations({ input, send: (args) => this.send(args) });
    }

    /** Capability 7 · read a charge by id. */
    async readCharge(input: ChargeRef): Promise<ProviderRead<ChargeSnapshot>> {
        parseProviderInput({ schema: ChargeRefSchema, input, capability: 'read' });
        return stampProviderRead({
            clock: this.clock,
            snapshot: await readMercadoPagoCharge({
                chargeId: input.chargeId,
                send: (args) => this.send(args),
                now: this.clock.now(),
                sleep: this.sleep,
                ...(this.authorizationForReference
                    ? { authorizationForReference: this.authorizationForReference }
                    : {}),
                ...(this.warn ? { warn: this.warn } : {})
            })
        });
    }

    async listCharges(input: AuthorizationRef): Promise<ChargeListResult> {
        parseProviderInput({ schema: AuthorizationRefSchema, input, capability: 'read' });
        return listMercadoPagoCharges({
            authorizationId: input.authorizationId,
            send: (args) => this.send(args),
            sleep: this.sleep
        });
    }

    /** Capability 7 · read a payment page by id; it carries no expired flag (RP19). */
    async readOneTimePayment(input: PaymentPageRef): Promise<ProviderRead<PaymentPageSnapshot>> {
        parseProviderInput({ schema: PaymentPageRefSchema, input, capability: 'read' });
        const { paymentPageId } = input;
        const snapshot = await readMercadoPagoPaymentPage({
            paymentPageId,
            send: (args) => this.send(args),
            now: () => this.clock.now()
        });
        return stampProviderRead({ clock: this.clock, snapshot });
    }

    /** Capability 7 · search charge ids by reference inside a creation range (INV:D6). */
    async searchCharges(input: ChargeSearchInput): Promise<ChargeSearchResult> {
        const { value } = parseProviderInput({
            schema: ChargeSearchInputSchema,
            input,
            capability: 'read'
        });
        return searchMercadoPagoCharges({
            input: value,
            send: (args) => this.send(args),
            now: () => this.clock.now()
        });
    }

    /** Capability 8 · decode a delivery into a notice. */
    async decodeNotice(input: NoticeDelivery): Promise<ProviderNotice> {
        parseProviderInput({ schema: NoticeDeliverySchema, input, capability: 'notify' });
        return await decodeMercadoPagoNotice({
            body: input.body,
            send: (args) => this.send(args)
        });
    }
}
