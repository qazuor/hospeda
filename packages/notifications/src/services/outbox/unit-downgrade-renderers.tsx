import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import {
    buildUnitDowngradeAppliedSubject,
    UnitDowngradeApplied,
    type UnitDowngradeAppliedFamily
} from '../../templates/billing/unit-downgrade-applied.js';
import {
    UNIT_DOWNGRADE_REMINDER_SUBJECT,
    UnitDowngradeReminder,
    type UnitDowngradeReminderProps
} from '../../templates/billing/unit-downgrade-reminder.js';
import type { UnitNoticeNoun } from '../../templates/billing/unit-notice-words.js';
import { formatDate } from '../../templates/utils/index.js';
import { SUBSCRIPTION_PATH } from './account-listing-paths.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';
import { OutboxMailObsoleteError } from './email-outbox-suppression.js';

/**
 * Reads the names a unit notice shows. It answers only what still exists and belongs to `ownerId`:
 * an id that is missing from the maps is left out of the mail.
 */
export type UnitNoticeNamesReader = (input: {
    readonly ownerId: string;
    readonly listingIds: readonly string[];
    readonly unitIds: readonly string[];
}) => Promise<{
    readonly listings: ReadonlyMap<
        string,
        { readonly name: string; readonly noun: UnitNoticeNoun }
    >;
    readonly units: ReadonlyMap<string, { readonly name: string; readonly listingId: string }>;
}>;

/**
 * Reads a queued plan change the owner can still choose for, or `null` when there is nothing to
 * remind: it was applied, cancelled, replaced, or the owner already chose.
 */
export type PendingUnitChoiceReader = (input: {
    readonly ownerId: string;
    readonly scheduledChangeId: string;
}) => Promise<
    | (Pick<UnitDowngradeReminderProps, 'planName' | 'choices'> & { readonly effectiveAt: Date })
    | null
>;

const idsSchema = z.array(z.string().min(1));
const appliedSchema = z.object({
    families: z
        .array(
            z.object({
                limit: z.number().int().nonnegative().nullable(),
                keptBy: z.enum(['CHOSEN', 'CHOSEN_THEN_OLDEST', 'OLDEST']).nullable(),
                listings: z.array(
                    z.object({
                        listingId: z.string().min(1),
                        publishedUnitIds: idsSchema,
                        storedUnitIds: idsSchema,
                        returnedUnitIds: idsSchema
                    })
                )
            })
        )
        .min(1)
});
const reminderSchema = z.object({ scheduledChangeId: z.string().min(1) });

/**
 * Renderers of the two unit notices (HOS-55): what a plan change left on each listing, and the
 * reminder to choose before it. The payloads carry ids only, so the mail says what is true when it
 * goes out, and a notice with nothing left to say is dropped with {@link OutboxMailObsoleteError}.
 *
 * @param input.siteUrl - Site URL for the links
 * @param input.readUnitNames - Names of the owner's listings and units
 * @param input.readPendingUnitChoice - Checks the queued change again before the reminder goes out
 */
export function createUnitDowngradeRenderers(input: {
    readonly siteUrl: string;
    readonly readUnitNames: UnitNoticeNamesReader;
    readonly readPendingUnitChoice: PendingUnitChoiceReader;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const subscriptionUrl = `${input.siteUrl.replace(/\/$/, '')}${SUBSCRIPTION_PATH}`;
    return {
        'verticals.unit-downgrade-applied': async ({ row }) => {
            const parsed = appliedSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid unit downgrade applied payload');
            if (!row.recipientUserId) throw new OutboxMailObsoleteError('The owner is gone');
            const listings = parsed.data.families.flatMap((family) => family.listings);
            const names = await input.readUnitNames({
                ownerId: row.recipientUserId,
                listingIds: listings.map(({ listingId }) => listingId),
                unitIds: listings.flatMap(({ publishedUnitIds, storedUnitIds }) => [
                    ...publishedUnitIds,
                    ...storedUnitIds
                ])
            });
            const families = parsed.data.families.flatMap(
                (family): UnitDowngradeAppliedFamily[] => {
                    const shown = family.listings.flatMap((listing) => {
                        const found = names.listings.get(listing.listingId);
                        if (!found) return [];
                        const namesOf = (ids: readonly string[]) =>
                            ids.flatMap((id) => {
                                const unit = names.units.get(id);
                                return unit?.listingId === listing.listingId ? [unit.name] : [];
                            });
                        const back = new Set(listing.returnedUnitIds);
                        return [
                            {
                                ...found,
                                stayed: namesOf(
                                    listing.publishedUnitIds.filter((id) => !back.has(id))
                                ),
                                returned: namesOf(listing.returnedUnitIds),
                                stored: namesOf(listing.storedUnitIds)
                            }
                        ].filter(
                            (one) => one.stayed.length + one.returned.length + one.stored.length
                        );
                    });
                    return shown.length > 0
                        ? [{ limit: family.limit, keptBy: family.keptBy, listings: shown }]
                        : [];
                }
            );
            const changed = families.some((family) =>
                family.listings.some(({ stored, returned }) => stored.length + returned.length > 0)
            );
            if (!changed) throw new OutboxMailObsoleteError('Every unit that changed is gone');
            return {
                subject: buildUnitDowngradeAppliedSubject({ families }),
                react: (
                    <UnitDowngradeApplied
                        families={families}
                        subscriptionUrl={subscriptionUrl}
                    />
                )
            };
        },
        'billing.unit-downgrade-reminder': async ({ row }) => {
            const parsed = reminderSchema.safeParse(row.payload);
            if (!parsed.success) throw new TypeError('Invalid unit downgrade reminder payload');
            const pending = row.recipientUserId
                ? await input.readPendingUnitChoice({
                      ownerId: row.recipientUserId,
                      scheduledChangeId: parsed.data.scheduledChangeId
                  })
                : null;
            if (!pending) throw new OutboxMailObsoleteError('There is no choice left to make');
            return {
                subject: UNIT_DOWNGRADE_REMINDER_SUBJECT,
                react: (
                    <UnitDowngradeReminder
                        planName={pending.planName}
                        choices={pending.choices}
                        changeDate={formatDate({
                            dateString: getLocalDateString({ instant: pending.effectiveAt })
                        })}
                        subscriptionUrl={subscriptionUrl}
                    />
                )
            };
        }
    };
}
