/**
 * Monthly AI quota balances of the current actor (HOS-2674).
 *
 * Reads the SAME inputs the quota gates read, so the counter can never
 * disagree with the gate except through the count/insert race (R-1):
 * - the count is `getMonthlyCallCount` (Argentina calendar month);
 * - the limit is read from the effective set (an absent limit reads as `0`);
 * - the tourist chat balance sums `TOURIST_CHAT_QUOTA_FEATURES`;
 * - the owner side reads `CHAT_FEATURE_BY_ENTITY_TYPE` and
 *   `OWNER_CHAT_LIMIT_BY_ENTITY_TYPE` per vertical.
 *
 * @module services/ai-quota-balance
 */

import { getMonthlyCallCount, getQuotaMonthRange } from '@repo/ai-core';
import {
    type AiOwnerChatUsage,
    type AiQuotaBalance,
    type AiUsageResponse,
    type AiUsageScope,
    isUnlimitedLimit,
    VerticalEnum
} from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { type EffectiveSetPort, isGranted } from '@repo/verticals';
import {
    assertCalendarMonthCountingWindow,
    OWNER_CHAT_LIMIT_BY_ENTITY_TYPE,
    TOURIST_CHAT_QUOTA_FEATURES
} from '../utils/listing-access/ai-quota-catalog';
import { getListingAccessPorts } from '../utils/listing-access/ports';
import { CHAT_FEATURE_BY_ENTITY_TYPE } from './ai-context';

/** Listing verticals whose owner chat quota is reported. */
const OWNER_VERTICALS = ['accommodation', 'venue', 'experience'] as const;

const VERTICAL_BY_ENTITY_TYPE = {
    accommodation: VerticalEnum.ACCOMMODATION,
    venue: VerticalEnum.VENUE,
    experience: VerticalEnum.EXPERIENCE
} as const;

/** Count port: the same function the gates use, replaceable in tests. */
export type AiQuotaCountPort = typeof getMonthlyCallCount;

/** Injected collaborators of {@link readAiQuotaBalances}. */
export interface AiQuotaBalancePorts {
    /** Effective-set reader. */
    readonly effectiveSet: EffectiveSetPort;
    /** Monthly counter. */
    readonly count: AiQuotaCountPort;
}

/** Input of {@link toAiQuotaBalance}. */
export interface ToAiQuotaBalanceInput {
    /** Counted usage in the period. */
    readonly used: number;
    /** The effective monthly limit (sentinel or `Infinity` means unlimited). */
    readonly limit: number;
}

/**
 * Maps a `(used, limit)` pair to the public balance shape.
 *
 * @param input - {@link ToAiQuotaBalanceInput}
 * @returns `unlimited` when the limit is the catalog sentinel (or `Infinity`);
 *   otherwise `metered` with `remaining = max(0, limit - used)`.
 */
export function toAiQuotaBalance({ used, limit }: ToAiQuotaBalanceInput): AiQuotaBalance {
    if (isUnlimitedLimit({ value: limit })) return { kind: 'unlimited', used };
    return { kind: 'metered', used, limit, remaining: Math.max(0, limit - used) };
}

/** Input of {@link readAiQuotaBalances}. */
export interface ReadAiQuotaBalancesInput {
    /** The actor whose balances are read (their own: the endpoint has no other subject). */
    readonly userId: string;
    /** Which side to read. */
    readonly scope: AiUsageScope;
    /** Reference instant selecting the month. */
    readonly now: Date;
    /** Collaborators; defaults to the production ports and counter. */
    readonly ports?: AiQuotaBalancePorts;
}

function defaultPorts(): AiQuotaBalancePorts {
    return { effectiveSet: getListingAccessPorts().effectiveSet, count: getMonthlyCallCount };
}

/**
 * Reads the actor's monthly AI quota balances for the current Argentina month.
 *
 * - `scope=tourist`: unified chat balance (`TOURIST_CHAT_QUOTA_FEATURES`, keyed
 *   by consumer) and AI search balance (`search`, keyed by user).
 * - `scope=owner`: one chat balance per vertical where the actor holds
 *   `ai_chat`; verticals without the entitlement are omitted.
 *
 * @param input - {@link ReadAiQuotaBalancesInput}
 * @returns The response data of the ai-usage endpoint.
 */
export async function readAiQuotaBalances(
    input: ReadAiQuotaBalancesInput
): Promise<AiUsageResponse> {
    const { userId, scope, now } = input;
    const ports = input.ports ?? defaultPorts();
    const { monthStart, monthEnd } = getQuotaMonthRange({ now });
    const period = {
        startsAt: monthStart.toISOString(),
        resetsAt: monthEnd.toISOString(),
        timeZone: MARKET_TIMEZONE
    } as const;

    if (scope === 'tourist') {
        const effective = await ports.effectiveSet({ userId, vertical: VerticalEnum.TOURIST });
        const limitOf = (key: string): number => {
            // HOS-2783: these balances count the calendar month.
            assertCalendarMonthCountingWindow({ key });
            return effective.limits.get({ key, userId, vertical: VerticalEnum.TOURIST }) ?? 0;
        };
        const [chatUsed, searchUsed] = await Promise.all([
            ports.count({
                userId,
                features: TOURIST_CHAT_QUOTA_FEATURES,
                keyedBy: 'consumer',
                now
            }),
            ports.count({ userId, features: ['search'], keyedBy: 'user', now })
        ]);
        return {
            period,
            tourist: {
                chat: toAiQuotaBalance({
                    used: chatUsed,
                    limit: limitOf('max_ai_chat_consumer_per_month')
                }),
                search: toAiQuotaBalance({
                    used: searchUsed,
                    limit: limitOf('max_ai_search_per_month')
                })
            }
        };
    }

    const perVertical = await Promise.all(
        OWNER_VERTICALS.map(async (entityType): Promise<AiOwnerChatUsage | null> => {
            const vertical = VERTICAL_BY_ENTITY_TYPE[entityType];
            const effective = await ports.effectiveSet({ userId, vertical });
            if (!isGranted({ effective, key: 'ai_chat', userId, vertical })) return null;
            const limitKey = OWNER_CHAT_LIMIT_BY_ENTITY_TYPE[entityType];
            assertCalendarMonthCountingWindow({ key: limitKey });
            const used = await ports.count({
                userId,
                features: [CHAT_FEATURE_BY_ENTITY_TYPE[entityType]],
                keyedBy: 'user',
                now
            });
            const limit = effective.limits.get({ key: limitKey, userId, vertical }) ?? 0;
            return { vertical: entityType, limitKey, balance: toAiQuotaBalance({ used, limit }) };
        })
    );
    return { period, owner: perVertical.filter((v): v is AiOwnerChatUsage => v !== null) };
}
