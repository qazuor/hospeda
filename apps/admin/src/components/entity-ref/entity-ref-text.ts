/**
 * @file entity-ref-text.ts
 * @description Turns an `EntityRef` into the words the panel shows (HOS-4574). Every state,
 * date, amount and label is written here, so no screen formats a reference on its own.
 */

import { formatDate } from '@repo/i18n';
import type { EntityRef, EntityRefContextPart } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import type { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';

type Translate = ReturnType<typeof useTranslations>['t'];

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The day of an instant where the business operates, not where the browser is. */
function marketDay(at: string): string {
    return formatDate({
        date: at,
        locale: 'es-AR',
        options: {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone: MARKET_TIMEZONE
        }
    });
}

/** The name in words, or `null` when there is none. A UUID sent as the name is not a name. */
function nameText({
    name,
    t
}: {
    readonly name: EntityRef['name'];
    readonly t: Translate;
}): string | null {
    if (name === null) return null;
    if (typeof name === 'string') return UUID.test(name.trim()) ? null : name;
    if (name.kind === 'refund')
        return t('admin-common.entityRef.title.refund', { amount: formatMinorUnits(name) });
    const { amountMinor, currency } = name;
    const date = marketDay(name.paidAt);
    return amountMinor === null
        ? t('admin-common.entityRef.title.paymentWithoutAmount', { date })
        : t('admin-common.entityRef.title.payment', {
              amount: formatMinorUnits({ amountMinor, currency }),
              date
          });
}

function partText({
    part,
    t
}: {
    readonly part: EntityRefContextPart;
    readonly t: Translate;
}): string {
    switch (part.kind) {
        case 'text':
            return part.value;
        case 'person':
            if (part.name === null)
                return part.deleted
                    ? t('admin-common.entityRef.context.personDeletedUnnamed')
                    : t('admin-common.entityRef.context.personUnnamed');
            return part.deleted
                ? t('admin-common.entityRef.context.personDeleted', { name: part.name })
                : part.name;
        case 'date':
            return marketDay(part.at);
        case 'month':
            return formatDate({
                date: part.at,
                locale: 'es-AR',
                options: { month: '2-digit', year: 'numeric', timeZone: 'UTC' }
            });
        case 'paymentDate':
            return t('admin-common.entityRef.context.paymentDate', { date: marketDay(part.at) });
        case 'providerPaymentId':
            return t('admin-common.entityRef.context.providerPaymentId', { id: part.value });
        case 'paymentMethod':
            return t(`admin-common.entityRef.context.paymentMethod.${part.value}`);
        case 'vertical':
            return t(`admin-billing.subscriptionAdmin.verticals.${part.value}`);
        case 'cycle':
            return t(`admin-billing.subscriptionAdmin.cycles.${part.value}`);
        case 'withoutSubscription':
            return t('admin-common.entityRef.context.withoutSubscription');
        case 'venueType':
            return t(`admin-entities.venue.types.${part.value}`);
        case 'lifecycleState': {
            const state = part.value.toLowerCase() as Lowercase<typeof part.value>;
            return t(`admin-entities.states.lifecycle.${state}`);
        }
        case 'subscriptionStatus':
            return t(`admin-billing.subscriptionAdmin.statuses.${part.value}`);
        case 'refundStatus':
            return t(`admin-common.entityRef.context.refundStatus.${part.value}`);
    }
}

/**
 * What the entity is called, always in words: its name, or why there is none. Never its id.
 *
 * @param input - The reference and the translator.
 * @returns The title.
 */
export function entityRefTitle({
    entity,
    t
}: {
    readonly entity: EntityRef;
    readonly t: Translate;
}): string {
    const copy = `admin-common.entityRef.types.${entity.type}` as const;
    if (entity.status === 'missing' || entity.status === 'forbidden')
        return t(`${copy}.${entity.status}`);
    const name = nameText({ name: entity.name, t });
    if (entity.status === 'deleted')
        return name === null ? t(`${copy}.deletedUnnamed`) : t(`${copy}.deleted`, { name });
    return name ?? t(`${copy}.unnamed`);
}

/**
 * What tells the entity apart, on one line.
 *
 * @param input - The reference and the translator.
 * @returns The facts joined with « · », or an empty string.
 */
export function entityRefContext({
    entity,
    t
}: {
    readonly entity: EntityRef;
    readonly t: Translate;
}): string {
    return entity.context
        .map((part) => partText({ part, t }))
        .filter((text) => !UUID.test(text.trim()))
        .join(' · ');
}
