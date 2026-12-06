/**
 * WhatsApp quota terms (HOS-2783 spec 6.5 and 6.7). PURE: no I/O, no clock.
 *
 * A TERM is one limit with its counting window:
 *
 * - the MONTHLY term (one per person): the sum of `max_whatsapp_interactions_per_month`
 *   over the verticals with access, counted over the Argentina calendar month;
 * - one TRIAL term per vertical V where V's effective set carries
 *   `max_whatsapp_interactions_per_trial` (a live trial with no paid title in V),
 *   the trial is `TRIAL_ACTIVE` with both dates, and `now < endsAt`. Its window is
 *   `[startedAt, endsAt)`, so a month boundary never resets it and an extension
 *   (which moves `endsAt` in place) keeps what was already used.
 *
 * Consumption order is FIXED: trials by `endsAt` ascending (a tie follows
 * {@link WHATSAPP_VERTICALS}), then the monthly term. `remaining(k) = max(0, limit - used)`
 * and the total is the sum, so an overdrawn term never eats another one.
 *
 * @module whatsapp/gate/whatsapp-quota-terms
 */

import { isUnlimitedLimit, TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { getLocalMonthWindow } from '@repo/utils';

/**
 * Verticals whose plan (or add-on, or grant) can carry the WhatsApp assistant, in
 * the order that breaks a tie between trials ending at the same instant. Tourist
 * and partner have no listings to manage, so the assistant is not offered there.
 */
export const WHATSAPP_VERTICALS = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;

/** One vertical that can carry the assistant. */
export type WhatsAppVertical = (typeof WHATSAPP_VERTICALS)[number];

/** Kind of a quota term. */
export type WhatsAppQuotaTermKind = 'trial' | 'monthly';

/** Stable id of a term: `'monthly'` or `'trial:<vertical>'`. */
export type WhatsAppQuotaTermId = 'monthly' | `trial:${WhatsAppVertical}`;

/** A half-open instant range `[from, to)`. */
export interface WhatsAppQuotaWindow {
    readonly from: Date;
    readonly to: Date;
}

/** A term before counting: its limit and window. */
export interface WhatsAppQuotaTermSpec {
    readonly id: WhatsAppQuotaTermId;
    readonly kind: WhatsAppQuotaTermKind;
    /** The trial's vertical; `null` for the monthly term. */
    readonly vertical: WhatsAppVertical | null;
    readonly limit: number | 'unlimited';
    readonly window: WhatsAppQuotaWindow;
}

/** A counted term. */
export interface WhatsAppQuotaTerm extends WhatsAppQuotaTermSpec {
    /** Interactions attributed to this term inside its window. */
    readonly used: number;
    /** `max(0, limit - used)`, or `'unlimited'`. */
    readonly remaining: number | 'unlimited';
}

/** The trial row as the quota reads it. */
export interface WhatsAppTrialSnapshot {
    readonly status: string;
    readonly startedAt: Date | null;
    readonly endsAt: Date | null;
}

/** What the resolver read for one vertical. */
export interface WhatsAppVerticalQuotaInput {
    readonly vertical: WhatsAppVertical;
    /** Whether the vertical grants `whatsapp_assistant_access`. */
    readonly hasAccess: boolean;
    /** `max_whatsapp_interactions_per_month` of the effective set (0 when absent). */
    readonly monthlyLimit: number;
    /** `max_whatsapp_interactions_per_trial` of the effective set, `undefined` when absent. */
    readonly trialLimit: number | undefined;
    /** The vertical's trial row, `null` when there is none. */
    readonly trial: WhatsAppTrialSnapshot | null;
}

/** Output of {@link planWhatsAppQuotaTerms}. */
export interface WhatsAppQuotaPlan {
    /** Whether at least one vertical grants access. */
    readonly hasAccess: boolean;
    /** The terms in consumption order (empty without access). */
    readonly specs: readonly WhatsAppQuotaTermSpec[];
    /**
     * Verticals whose effective set carries the trial key but whose trial is not
     * live (not `TRIAL_ACTIVE`, missing dates, or `now >= endsAt`: the gap before
     * the `trial-machine-expiry` cron runs). The caller logs a warning for each.
     */
    readonly skippedTrials: readonly WhatsAppVertical[];
    /**
     * The subset of the skipped trials that are still `TRIAL_ACTIVE` with both
     * dates but already past `endsAt` (AC-13: the expiry cron has not run yet),
     * ordered by `endsAt` ascending. The gate answers their cut-off with the
     * trial wording, never with the monthly "until next month" one.
     */
    readonly expiredTrials: readonly WhatsAppExpiredTrial[];
}

/** A trial past its `endsAt` that the expiry cron has not closed yet. */
export interface WhatsAppExpiredTrial {
    readonly vertical: WhatsAppVertical;
    /** The trial's window `[startedAt, endsAt)`, already over. */
    readonly window: WhatsAppQuotaWindow;
}

/** Kind of the notice period (spec 6.7). */
export type WhatsAppQuotaPeriodKind = 'calendar_month' | 'trial_period' | 'mixed';

/** The period notices are deduplicated over, and the panel's wording. Never the balance. */
export interface WhatsAppQuotaPeriod {
    readonly kind: WhatsAppQuotaPeriodKind;
    readonly from: Date;
    readonly to: Date;
    /**
     * Identity of the term set the period was built from (see
     * {@link buildWhatsAppQuotaKey}). Notices are deduplicated on it, so a notice
     * sent for one set (a trial) never suppresses the notice of another (the paid
     * month that follows, or trial plus month).
     */
    readonly key: string;
}

/** Output of {@link assembleWhatsAppQuota}. */
export interface WhatsAppQuotaBalance {
    /** Counted terms, in consumption order. */
    readonly terms: readonly WhatsAppQuotaTerm[];
    /** Sum of the limits, or `'unlimited'` when any term is unlimited. */
    readonly limitTotal: number | 'unlimited';
    /** Sum of `used`. */
    readonly usedTotal: number;
    /** Sum of `remaining`, or `'unlimited'`. `0` means cut off. */
    readonly remainingTotal: number | 'unlimited';
    /** Notice period; `null` when unlimited. */
    readonly period: WhatsAppQuotaPeriod | null;
}

function toLimit(value: number): number | 'unlimited' {
    return isUnlimitedLimit({ value }) ? 'unlimited' : value;
}

function liveTrialWindow(input: {
    readonly trial: WhatsAppTrialSnapshot | null;
    readonly now: Date;
}): WhatsAppQuotaWindow | null {
    const { trial, now } = input;
    if (!trial || trial.status !== TrialStatusEnum.TRIAL_ACTIVE) return null;
    if (!trial.startedAt || !trial.endsAt) return null;
    if (now.getTime() >= trial.endsAt.getTime()) return null;
    if (trial.startedAt.getTime() >= trial.endsAt.getTime()) return null;
    return { from: trial.startedAt, to: trial.endsAt };
}

function expiredTrialWindow(input: {
    readonly trial: WhatsAppTrialSnapshot | null;
    readonly now: Date;
}): WhatsAppQuotaWindow | null {
    const { trial, now } = input;
    if (!trial || trial.status !== TrialStatusEnum.TRIAL_ACTIVE) return null;
    if (!trial.startedAt || !trial.endsAt) return null;
    if (now.getTime() < trial.endsAt.getTime()) return null;
    return { from: trial.startedAt, to: trial.endsAt };
}

/**
 * Decides which terms exist and orders them (spec 6.5).
 *
 * @param input - `now` and what was read per vertical.
 * @returns The ordered term specs, whether there is access, and the trials skipped.
 */
export function planWhatsAppQuotaTerms(input: {
    readonly now: Date;
    readonly verticals: readonly WhatsAppVerticalQuotaInput[];
}): WhatsAppQuotaPlan {
    const { now } = input;
    const withAccess = input.verticals.filter((entry) => entry.hasAccess);
    if (withAccess.length === 0) {
        return { hasAccess: false, specs: [], skippedTrials: [], expiredTrials: [] };
    }

    const trials: WhatsAppQuotaTermSpec[] = [];
    const skippedTrials: WhatsAppVertical[] = [];
    const expiredTrials: WhatsAppExpiredTrial[] = [];
    for (const entry of withAccess) {
        if (entry.trialLimit === undefined) continue;
        const window = liveTrialWindow({ trial: entry.trial, now });
        if (!window) {
            skippedTrials.push(entry.vertical);
            const expired = expiredTrialWindow({ trial: entry.trial, now });
            if (expired) expiredTrials.push({ vertical: entry.vertical, window: expired });
            continue;
        }
        trials.push({
            id: `trial:${entry.vertical}`,
            kind: 'trial',
            vertical: entry.vertical,
            limit: toLimit(entry.trialLimit),
            window
        });
    }
    const verticalRank = (vertical: WhatsAppVertical | null): number =>
        vertical === null ? WHATSAPP_VERTICALS.length : WHATSAPP_VERTICALS.indexOf(vertical);
    trials.sort(
        (a, b) =>
            a.window.to.getTime() - b.window.to.getTime() ||
            verticalRank(a.vertical) - verticalRank(b.vertical)
    );

    const monthlyUnlimited = withAccess.some((entry) =>
        isUnlimitedLimit({ value: entry.monthlyLimit })
    );
    const { monthStart, nextMonthStart } = getLocalMonthWindow({ instant: now });
    const monthly: WhatsAppQuotaTermSpec = {
        id: 'monthly',
        kind: 'monthly',
        vertical: null,
        limit: monthlyUnlimited
            ? 'unlimited'
            : withAccess.reduce((sum, entry) => sum + entry.monthlyLimit, 0),
        window: { from: monthStart, to: nextMonthStart }
    };

    expiredTrials.sort((a, b) => a.window.to.getTime() - b.window.to.getTime());
    return { hasAccess: true, specs: [...trials, monthly], skippedTrials, expiredTrials };
}

/**
 * The quota-set identity of a list of terms: `<id>@<window start ISO>` per term,
 * in the given order, joined by `|` (e.g.
 * `trial:venue@2026-11-10T03:00:00.000Z|monthly@2026-12-01T03:00:00.000Z`). A
 * trial extension keeps its start, so it keeps the key; a new month, a new trial
 * or a term appearing or disappearing changes it.
 *
 * @param input - The terms that form the period.
 * @returns The key stored on a quota notice and matched to deduplicate it.
 */
export function buildWhatsAppQuotaKey(input: {
    readonly terms: readonly Pick<WhatsAppQuotaTermSpec, 'id' | 'window'>[];
}): string {
    return input.terms.map((term) => `${term.id}@${term.window.from.toISOString()}`).join('|');
}

function resolvePeriod(terms: readonly WhatsAppQuotaTerm[]): WhatsAppQuotaPeriod | null {
    const active = terms.filter((term) => term.limit === 'unlimited' || term.limit > 0);
    const basis = active.length > 0 ? active : terms.filter((term) => term.kind === 'monthly');
    if (basis.length === 0) return null;
    const hasTrial = basis.some((term) => term.kind === 'trial');
    const hasMonthly = basis.some((term) => term.kind === 'monthly');
    const kind: WhatsAppQuotaPeriodKind =
        hasTrial && hasMonthly ? 'mixed' : hasTrial ? 'trial_period' : 'calendar_month';
    const from = new Date(Math.max(...basis.map((term) => term.window.from.getTime())));
    const to = new Date(Math.max(...basis.map((term) => term.window.to.getTime())));
    return { kind, from, to, key: buildWhatsAppQuotaKey({ terms: basis }) };
}

/**
 * Counts the terms and derives the balances and the notice period.
 *
 * @param input - The ordered specs and the used count of each (attributed
 *   interactions inside the term's window).
 * @returns The counted terms, totals and period.
 */
export function assembleWhatsAppQuota(input: {
    readonly specs: readonly WhatsAppQuotaTermSpec[];
    readonly usedById: (spec: WhatsAppQuotaTermSpec) => number;
}): WhatsAppQuotaBalance {
    const terms: WhatsAppQuotaTerm[] = input.specs.map((spec) => {
        const used = input.usedById(spec);
        const remaining =
            spec.limit === 'unlimited' ? ('unlimited' as const) : Math.max(0, spec.limit - used);
        return { ...spec, used, remaining };
    });
    const usedTotal = terms.reduce((sum, term) => sum + term.used, 0);
    const unlimited = terms.some((term) => term.limit === 'unlimited');
    if (unlimited) {
        return {
            terms,
            limitTotal: 'unlimited',
            usedTotal,
            remainingTotal: 'unlimited',
            period: null
        };
    }
    const limitTotal = terms.reduce((sum, term) => sum + (term.limit as number), 0);
    const remainingTotal = terms.reduce((sum, term) => sum + (term.remaining as number), 0);
    return { terms, limitTotal, usedTotal, remainingTotal, period: resolvePeriod(terms) };
}

function hasRoom(term: WhatsAppQuotaTerm): boolean {
    return term.remaining === 'unlimited' || term.remaining >= 1;
}

/**
 * Chooses the term an answered interaction is attributed to (spec 6.6).
 *
 * The FIRST term of `current` (recounted under the per-user lock) with room wins.
 * When none has room (only in the race the gate tolerates), the interaction goes
 * to the LAST term that had room in the gate's `snapshot`; that term ends 1 over
 * and its `remaining` clamps to 0 without touching the others. With no candidate
 * at all, the monthly term.
 *
 * @param input - `current` (recounted) and `snapshot` (what the gate saw), both in
 *   consumption order.
 * @returns The chosen term, taken from `current`.
 */
export function pickAttributionTerm(input: {
    readonly current: readonly WhatsAppQuotaTerm[];
    readonly snapshot: readonly WhatsAppQuotaTerm[];
}): WhatsAppQuotaTerm {
    const first = input.current.find(hasRoom);
    if (first) return first;
    const fallbackId = [...input.snapshot].reverse().find(hasRoom)?.id ?? 'monthly';
    const fallback =
        input.current.find((term) => term.id === fallbackId) ??
        input.current.find((term) => term.kind === 'monthly') ??
        input.current[input.current.length - 1];
    if (!fallback) throw new Error('pickAttributionTerm: no quota term to attribute to');
    return fallback;
}
