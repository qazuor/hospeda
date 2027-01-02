/**
 * @file use-conversion-decision.ts
 * @description The answer of an owner to the proposal of the team (HOS-55, AC-18.2).
 *
 * It sends the hash of what is on the screen and nothing else. When the proposal changed, or when
 * nobody knows whether the answer arrived, it reads the proposal again and says how it is: the
 * owner reads and decides again, it never sends an answer by itself.
 */

import type { OwnerConversion, OwnerConversionDetail } from '@repo/schemas';
import { useEffect, useRef, useState } from 'react';
import { conversionApi } from '@/lib/api/conversion-endpoints';
import type { ApiResult } from '@/lib/api/types';

/** What happened with the last thing the owner did, when the state alone does not say it. */
export type DecisionNotice =
    | 'CHANGED'
    | 'NOT_ACCEPTED'
    | 'NOT_DECLINED'
    | 'STILL_OPEN'
    | 'UNCONFIRMED'
    | 'SIGN_IN'
    | 'VERIFY_EMAIL'
    | 'FORBIDDEN';

/** What the owner is answering. */
export type DecisionAction = 'accept' | 'decline';

/** What {@link useConversionDecision} gives. */
export interface ConversionDecision {
    readonly conversion: OwnerConversionDetail;
    /** The API no longer gives an open proposal. */
    readonly isGone: boolean;
    readonly notice: DecisionNotice | null;
    readonly pending: DecisionAction | 'check' | null;
    /** Takes the focus after each answer: what happened is written there. */
    readonly statusRef: React.RefObject<HTMLDivElement | null>;
    readonly accept: () => Promise<void>;
    readonly decline: () => Promise<void>;
    /** Reads the proposal again, without answering. */
    readonly check: () => Promise<void>;
}

/** The API did not refuse: the answer may have arrived or not. */
function isUnknownOutcome(status: number): boolean {
    return status === 0 || status === 408 || status >= 500;
}

/** Who answers cannot do it now: trying again changes nothing until they solve it. */
function readAccessNotice({
    status,
    code,
    reason
}: {
    readonly status: number;
    readonly code?: string;
    readonly reason?: string;
}): DecisionNotice | null {
    if (status === 401) return 'SIGN_IN';
    if (status !== 403) return null;
    return [code, reason].includes('EMAIL_NOT_VERIFIED') ? 'VERIFY_EMAIL' : 'FORBIDDEN';
}

/**
 * Keeps the proposal and sends the answer of the owner.
 *
 * @param input.initial - The proposal the page was rendered with
 */
export function useConversionDecision({
    initial
}: {
    readonly initial: OwnerConversionDetail;
}): ConversionDecision {
    const [conversion, setConversion] = useState(initial);
    const [isGone, setIsGone] = useState(false);
    const [notice, setNotice] = useState<DecisionNotice | null>(null);
    const [pending, setPending] = useState<ConversionDecision['pending']>(null);
    const [answers, setAnswers] = useState(0);
    // The state arrives a render late: the second click of a double one would pass.
    const isBusy = useRef(false);
    const statusRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (answers > 0) statusRef.current?.focus();
    }, [answers]);

    /** Reads how the proposal is now and says it. */
    async function reread(after: DecisionAction | 'check', wasChanged: boolean): Promise<void> {
        const read = await conversionApi.read({
            accommodationId: conversion.targetAccommodationId
        });
        if (!read.ok && read.error.status !== 404) {
            setNotice(read.error.status === 401 ? 'SIGN_IN' : 'UNCONFIRMED');
            return;
        }
        const next = read.ok ? read.data : null;
        if (!next || next.id !== conversion.id) {
            setIsGone(true);
            setNotice(null);
            return;
        }
        const isDifferent = next.planHash !== conversion.planHash;
        setConversion(next);
        if (next.status === 'REQUESTED' || next.status === 'PREPARED') {
            setNotice('CHANGED');
        } else if (next.status !== 'SENT') {
            const wasLeftAccepted = after === 'decline' && next.status === 'ACCEPTED';
            setNotice(wasLeftAccepted ? 'NOT_DECLINED' : null);
        } else if (wasChanged || isDifferent) {
            setNotice('CHANGED');
        } else if (after === 'check') {
            setNotice('STILL_OPEN');
        } else {
            setNotice(after === 'accept' ? 'NOT_ACCEPTED' : 'NOT_DECLINED');
        }
    }

    async function answer(
        action: DecisionAction,
        send: () => Promise<ApiResult<OwnerConversion>>
    ): Promise<void> {
        const result = await send();
        if (result.ok) {
            setConversion({ ...conversion, ...result.data });
            setNotice(null);
            return;
        }
        const { status, code } = result.error;
        if (code === 'CONVERSION_STALE' || status === 404 || isUnknownOutcome(status)) {
            await reread(action, code === 'CONVERSION_STALE');
            return;
        }
        setNotice(
            readAccessNotice(result.error) ??
                (action === 'accept' ? 'NOT_ACCEPTED' : 'NOT_DECLINED')
        );
    }

    /** One thing at a time, and the focus on what happened at the end. */
    async function run(
        what: NonNullable<ConversionDecision['pending']>,
        work: () => Promise<void>
    ): Promise<void> {
        if (isBusy.current) return;
        isBusy.current = true;
        setPending(what);
        try {
            await work();
        } catch {
            setNotice('UNCONFIRMED');
        } finally {
            isBusy.current = false;
            setPending(null);
            setAnswers((count) => count + 1);
        }
    }

    const target = {
        targetAccommodationId: conversion.targetAccommodationId,
        conversionId: conversion.id
    };
    const { planHash } = conversion;

    return {
        conversion,
        isGone,
        notice,
        pending,
        statusRef,
        accept: async () => {
            if (planHash === null) return;
            await run('accept', () =>
                answer('accept', () => conversionApi.accept({ ...target, planHash }))
            );
        },
        decline: () => run('decline', () => answer('decline', () => conversionApi.decline(target))),
        check: () => run('check', () => reread('check', false))
    };
}
