/**
 * The response window of an unanswered offer (HOS-4543, A8-EXPIRY). The clock runs only while
 * nothing blocks the activation: a blocker pauses it, every blocked-to-ready transition opens a
 * full window of `linkExpiryDays`, and a deadline that passed while the offer was free is final.
 *
 * Callers that write hold the customer lock, so no title appears between the read and the write.
 *
 * @module services/billing/agreement/agreement-response-window
 */
import {
    agreementModel,
    agreementResponseStates,
    asc,
    type DrizzleClient,
    eq,
    inArray,
    permanentGrants,
    sql,
    subscriptions
} from '@repo/db';
import { AgreementVersionTermsSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { readAgreementDefaults } from '../../platformSettings/agreement-settings.reader';
import { enqueueAgreementReady } from './agreement-ready-notice.ts';
import { checkAgreementAuthorizable } from './evaluate-agreement-authorize.ts';
import type { AgreementBlockingRow } from './find-agreement-blockers.ts';
import { readCustomerOpenAgreements } from './read-customer-open-agreements.ts';
import { readLiveVersionPayer } from './read-offered-version.ts';
import {
    type AgreementValidationResult,
    validateAgreementTerms
} from './validate-agreement-terms.ts';

const DAY_MS = 86_400_000;

/** The offered version with its agreement, lines and items. */
type OfferTerms = NonNullable<Awaited<ReturnType<typeof agreementModel.findVersionWithLines>>>;

/** The stored clock of one version. */
type ResponseState = typeof agreementResponseStates.$inferSelect;

/** `DUE` offers are ready to be closed as expired; `CLOSING` ones already are being closed. */
export type AgreementResponseWindow = 'READY' | 'WAITING' | 'DUE' | 'CLOSING';

/** When the oldest of the blocking titles was created. */
async function readOldestTitleAt(input: {
    readonly tx: DrizzleClient;
    readonly rows: readonly AgreementBlockingRow[];
}): Promise<Date | null> {
    const idsOf = (kind: AgreementBlockingRow['kind']) =>
        input.rows.filter((row) => row.kind === kind).map((row) => row.id);
    const subscriptionIds = idsOf('SUBSCRIPTION');
    const grantIds = idsOf('PERMANENT_GRANT');
    const dates: Date[] = [];
    if (subscriptionIds.length > 0) {
        const [row] = await input.tx
            .select({ at: subscriptions.createdAt })
            .from(subscriptions)
            .where(inArray(subscriptions.id, subscriptionIds))
            .orderBy(asc(subscriptions.createdAt))
            .limit(1);
        if (row) dates.push(row.at);
    }
    if (grantIds.length > 0) {
        const [row] = await input.tx
            .select({ at: permanentGrants.createdAt })
            .from(permanentGrants)
            .where(inArray(permanentGrants.id, grantIds))
            .orderBy(asc(permanentGrants.createdAt))
            .limit(1);
        if (row) dates.push(row.at);
    }
    return dates.sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}

/**
 * What keeps a MANUAL offer from being activated: the term problems that can appear after the
 * offer (a Tourist VIP bought outside, D18), the titles over its verticals and another `ACTIVE`
 * agreement of the customer (D34). The same attempt's children never count. The amount cap and the
 * signup freeze are CARD's alone (D36, AC-12.8).
 */
export async function readManualActivationBlockers(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferTerms;
}): Promise<{
    readonly problems: AgreementValidationResult['problems'];
    readonly blocking: readonly AgreementBlockingRow[];
    readonly previousAgreementId: string | null;
}> {
    const { tx, terms } = input;
    const validation = await validateAgreementTerms({
        tx,
        customerUserId: terms.agreement.customerUserId,
        at: 'AUTHORIZE',
        versionId: terms.version.id,
        terms: AgreementVersionTermsSchema.parse({
            paymentMethod: terms.version.paymentMethod,
            amountMinor: terms.version.amountMinor,
            cycle: terms.version.cycle,
            graceDays: terms.version.graceDays,
            lines: terms.lines.map(({ vertical, planVersionId }) => ({ vertical, planVersionId })),
            items: terms.items.map(({ text }) => text)
        })
    });
    const open = await readCustomerOpenAgreements({
        tx,
        customerUserId: terms.agreement.customerUserId
    });
    const previous = open.find(
        (row) => row.agreementId !== terms.agreement.id && row.status === 'ACTIVE'
    );
    return {
        problems: validation.problems,
        blocking: validation.blocking,
        previousAgreementId: previous?.agreementId ?? null
    };
}

/**
 * Whether anything keeps this offer from being activated today, and since when if a title says so.
 * CARD asks the authorization verdict itself (previous agreement, signup freeze, live titles);
 * MANUAL has no authorization step, so it reads the same title blockers and any previous ACTIVE
 * agreement (D34). The same attempt's children never count.
 */
export async function readAgreementActivationBlock(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferTerms;
}): Promise<{ readonly blocked: boolean; readonly since: Date | null }> {
    const { tx, terms } = input;
    const titles = async (rows: readonly AgreementBlockingRow[]) => ({
        blocked: true,
        since: await readOldestTitleAt({ tx, rows })
    });
    if (terms.version.paymentMethod === 'CARD') {
        const verdict = await checkAgreementAuthorizable({
            tx,
            agreementId: terms.agreement.id,
            versionId: terms.version.id
        });
        if (verdict.allowed) return { blocked: false, since: null };
        return titles(verdict.blocking ?? []);
    }
    const { problems, blocking, previousAgreementId } = await readManualActivationBlockers({
        tx,
        terms
    });
    // As CARD's verdict: a term problem comes first and carries no date.
    if (problems.length > 0) return { blocked: true, since: null };
    if (blocking.length > 0) return titles(blocking);
    return { blocked: previousAgreementId !== null, since: null };
}

/**
 * Whether the deadline passed while the offer was free. A stored deadline means the last
 * evaluation found it free (a blocker clears it), so only a title that already existed then
 * keeps the offer alive. A blocker of unknown age (signup freeze, amount limits, redundant VIP,
 * previous agreement) counts as later than the deadline.
 */
async function isPastDeadlineWhileFree(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferTerms;
    readonly state: ResponseState | undefined;
    readonly now: Date;
}): Promise<boolean> {
    const deadline = input.state?.responseExpiresAt;
    if (!deadline || deadline > input.now) return false;
    const { blocked, since } = await readAgreementActivationBlock(input);
    return !blocked || since === null || since > deadline;
}

async function readState(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly lock?: boolean;
}): Promise<ResponseState | undefined> {
    const query = input.tx
        .select()
        .from(agreementResponseStates)
        .where(eq(agreementResponseStates.agreementVersionId, input.versionId));
    const [state] = input.lock ? await query.for('update') : await query;
    return state;
}

/**
 * Whether the deadline of an offered version passed while nothing blocked it. That is final, even
 * while a checkout or installment still defers the close. Reads only.
 */
export async function isAgreementDeadlinePassed(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly now: Date;
}): Promise<boolean> {
    const { tx, versionId, now } = input;
    const state = await readState({ tx, versionId });
    if (!state?.responseExpiresAt || state.responseExpiresAt > now) return false;
    const terms = await agreementModel.findVersionWithLines({ tx, versionId });
    if (terms?.version.status !== 'OFFERED') return false;
    return isPastDeadlineWhileFree({ tx, terms, state, now });
}

/**
 * Whether an offered version stopped being answerable: its deadline passed and no payer is still
 * inside its own checkout or installment window. It lets a request path answer before the hourly
 * job has run.
 */
export async function isAgreementOfferExpired(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly now: Date;
}): Promise<boolean> {
    if (await readLiveVersionPayer(input)) return false;
    return isAgreementDeadlinePassed(input);
}

/** Refuses a request that would act on an expired offer (409 `AGREEMENT_OFFER_EXPIRED`). */
export function agreementOfferExpired(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'Offer expired',
        undefined,
        'AGREEMENT_OFFER_EXPIRED'
    );
}

/**
 * Brings the stored clock of an offered `INITIAL` version up to date, creating its row when the
 * offer has none. A `DUE` or `CLOSING` version is left as it is. A release queues the readiness
 * mail in the same transaction (HOS-4547), so no evaluator can consume it without telling.
 */
export async function reevaluateAgreementResponseWindow(input: {
    readonly tx: DrizzleClient;
    readonly terms: OfferTerms;
    readonly now: Date;
}): Promise<AgreementResponseWindow> {
    const { tx, terms, now } = input;
    const versionId = terms.version.id;
    const state = await readState({ tx, versionId, lock: true });
    if (state?.exitRequestedAt) return 'CLOSING';
    if (await isPastDeadlineWhileFree({ tx, terms, state, now })) return 'DUE';
    const { blocked } = await readAgreementActivationBlock({ tx, terms });
    // A running window is never restarted by looking at it again.
    if (!blocked && state?.responseExpiresAt && state.responseExpiresAt > now) return 'READY';
    let responseExpiresAt: Date | null = null;
    if (!blocked) {
        const { linkExpiryDays } = await readAgreementDefaults({ tx });
        responseExpiresAt = new Date(now.getTime() + linkExpiryDays * DAY_MS);
    }
    const clock = { waitingForTitles: blocked, responseExpiresAt, updatedAt: now };
    await tx
        .insert(agreementResponseStates)
        .values({ agreementVersionId: versionId, ...clock, readyAt: blocked ? null : now })
        .onConflictDoUpdate({
            target: agreementResponseStates.agreementVersionId,
            set: {
                ...clock,
                // The first readiness is immutable: the database refuses to move it.
                ...(blocked
                    ? {}
                    : {
                          readyAt: sql`coalesce(${agreementResponseStates.readyAt}, ${now.toISOString()}::timestamptz)`
                      })
            }
        });
    if (!blocked && state?.waitingForTitles) await enqueueAgreementReady({ tx, terms, now });
    return blocked ? 'WAITING' : 'READY';
}

/** Initializes the clock of the version an offer or a replacement just wrote, in its transaction. */
export async function openAgreementResponseWindow(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly now: Date;
}): Promise<void> {
    const terms = await agreementModel.findVersionWithLines({
        tx: input.tx,
        versionId: input.versionId
    });
    if (!terms) throw new Error('Offered agreement version disappeared');
    await reevaluateAgreementResponseWindow({ tx: input.tx, terms, now: input.now });
}
