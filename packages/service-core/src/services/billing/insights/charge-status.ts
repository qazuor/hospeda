import { sql } from '@repo/db';
import type { SQLWrapper } from 'drizzle-orm';
import type { MoneyEventSource } from './money-events.js';

const rules = [
    { source: 'PROVIDER', status: 'SUCCEEDED', flag: 'lost', state: 'CHARGED_BACK' },
    { source: 'PROVIDER', status: 'PARTIALLY_REFUNDED', flag: 'lost', state: 'CHARGED_BACK' },
    { source: 'PROVIDER', status: 'REFUNDED', flag: 'lost', state: 'CHARGED_BACK' },
    { source: 'PROVIDER', status: 'SUCCEEDED', state: 'PAID' },
    { source: 'PROVIDER', status: 'PARTIALLY_REFUNDED', state: 'PARTIALLY_REFUNDED' },
    { source: 'PROVIDER', status: 'REFUNDED', state: 'REFUNDED' },
    { source: 'PROVIDER', status: 'CHARGED_BACK', state: 'CHARGED_BACK' },
    { source: 'PROVIDER', status: 'PENDING', flag: 'rejected', state: 'RETRYING' },
    { source: 'PROVIDER', status: 'PENDING', state: 'PENDING' },
    { source: 'PROVIDER', status: 'FAILED', state: 'FAILED' },
    { source: 'MANUAL', status: 'REGISTERED', flag: 'fullyRefunded', state: 'REFUNDED' },
    {
        source: 'MANUAL',
        status: 'REGISTERED',
        flag: 'partiallyRefunded',
        state: 'PARTIALLY_REFUNDED'
    },
    { source: 'MANUAL', status: 'REGISTERED', state: 'PAID' },
    { source: 'MANUAL', status: 'AWAITING', state: 'MANUAL_AWAITING' },
    { source: 'MANUAL', status: 'DECLARED_UNPAID', state: 'MANUAL_UNPAID' }
] as const;

/** State presented in the administrative charge list. */
export type ChargeState = (typeof rules)[number]['state'];
/** All recognized charge states, for validating filters. */
export const CHARGE_STATES = [...new Set(rules.map(({ state }) => state))];
type Flag = Extract<(typeof rules)[number], { flag: string }>['flag'];

/** Resolves the display state using the ordered charge state rules. */
export function chargeState(
    input: { source: MoneyEventSource; status: string } & Partial<Record<Flag, boolean>>
) {
    return (
        rules.find(
            (rule) =>
                rule.source === input.source &&
                rule.status === input.status &&
                (!('flag' in rule) || input[rule.flag])
        )?.state ?? null
    );
}

/** Uses the same ordered rules in SQL so the state filter matches the displayed state. */
export function chargeStateSql(
    input: { source: SQLWrapper; status: SQLWrapper } & Record<Flag, SQLWrapper>
) {
    const branches = rules.map(
        (rule) =>
            sql`WHEN ${input.source} = ${rule.source} AND ${input.status} = ${rule.status} ${'flag' in rule ? sql`AND ${input[rule.flag]}` : sql``} THEN ${rule.state}::text`
    );
    return sql<ChargeState | null>`CASE ${sql.join(branches, sql` `)} END`;
}
