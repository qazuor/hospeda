import type { PriceCurrencyEnum } from '@repo/schemas';
import { type ReactNode, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import { findAddressMismatches } from '../utils/plan-address';
import { setForListing } from '../utils/plan-edits';
import { PriceCorrectionDialog } from './PriceCorrectionDialog';
import { PlanBlock, type PlanBlockProps } from './plan-block';
import { VerifiedAddressDialog } from './VerifiedAddressDialog';

const ROOT = 'admin-pages.accommodationConversions';

/** One listing with what it has, what was corrected and the buttons to change it. */
function CorrectionRow({
    name,
    own,
    corrected,
    problem,
    isDisabled,
    editLabel,
    removeLabel,
    onEdit,
    onRemove
}: {
    readonly name: string;
    readonly own: string;
    readonly corrected: ReactNode;
    readonly problem: string | null;
    readonly isDisabled: boolean;
    readonly editLabel: string;
    readonly removeLabel: string;
    readonly onEdit: () => void;
    readonly onRemove: () => void;
}) {
    const editButton = useRef<HTMLButtonElement>(null);
    return (
        <li className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
            <div className="space-y-1 text-sm">
                <p className="font-medium">{name}</p>
                <p className="text-muted-foreground">{own}</p>
                {corrected}
                {problem ? <p className="text-destructive">{problem}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button
                    ref={editButton}
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isDisabled}
                    onClick={onEdit}
                >
                    {editLabel}
                </Button>
                {corrected ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isDisabled}
                        onClick={() => {
                            // This button goes away with the correction.
                            editButton.current?.focus();
                            onRemove();
                        }}
                    >
                        {removeLabel}
                    </Button>
                ) : null}
            </div>
        </li>
    );
}

/** The addresses of the listings, which have to be one, with the verified ones. */
export function AddressesBlock({
    plan,
    facts,
    listings,
    isDisabled,
    onPlanChange
}: PlanBlockProps) {
    const { t } = useTranslations();
    const [editedId, setEditedId] = useState<string | null>(null);
    const edited = editedId ? listings.get(editedId) : undefined;
    // A listing alone is not compared with anything.
    if (listings.size < 2) return null;
    const cities = new Map<string | null, string | null>(
        [...listings.values()].map(({ address }) => [address.destinationId, address.city])
    );
    const mismatched = findAddressMismatches({
        listings,
        targetId: facts.targetId,
        verifiedAddresses: plan.verifiedAddresses
    });
    const save = (listingId: string, entry: (typeof plan.verifiedAddresses)[number] | null) =>
        onPlanChange({
            ...plan,
            verifiedAddresses: setForListing({ entries: plan.verifiedAddresses, listingId, entry })
        });

    return (
        <PlanBlock
            title={t(`${ROOT}.addresses.title`)}
            hint={t(`${ROOT}.addresses.hint`)}
        >
            <ul className="space-y-2">
                {[...listings.values()].map(({ id, name, address }) => {
                    const verified = plan.verifiedAddresses.find(
                        ({ listingId }) => listingId === id
                    );
                    return (
                        <CorrectionRow
                            key={id}
                            name={name}
                            own={t(`${ROOT}.addresses.own`, {
                                address:
                                    [
                                        [address.street, address.number].filter(Boolean).join(' '),
                                        address.city
                                    ]
                                        .filter(Boolean)
                                        .join(', ') || t(`${ROOT}.addresses.none`)
                            })}
                            corrected={
                                verified ? (
                                    <p>
                                        {t(`${ROOT}.addresses.verified`, {
                                            address: [
                                                `${verified.street} ${verified.number}`,
                                                cities.get(verified.destinationId)
                                            ]
                                                .filter(Boolean)
                                                .join(', '),
                                            reason: verified.reason
                                        })}
                                    </p>
                                ) : null
                            }
                            problem={
                                mismatched.includes(id) ? t(`${ROOT}.addresses.mismatch`) : null
                            }
                            isDisabled={isDisabled}
                            editLabel={t(`${ROOT}.addresses.${verified ? 'edit' : 'add'}`, {
                                name
                            })}
                            removeLabel={t(`${ROOT}.addresses.remove`, { name })}
                            onEdit={() => setEditedId(id)}
                            onRemove={() => save(id, null)}
                        />
                    );
                })}
            </ul>
            {edited ? (
                <VerifiedAddressDialog
                    listing={edited}
                    verified={plan.verifiedAddresses.find(
                        ({ listingId }) => listingId === edited.id
                    )}
                    onClose={() => setEditedId(null)}
                    onSave={(address) => save(edited.id, address)}
                />
            ) : null}
        </PlanBlock>
    );
}

/** The prices of the listings, which have to be in one currency, with the corrected ones. */
export function PricesBlock({
    plan,
    facts,
    listings,
    currency,
    mismatchedIds,
    isDisabled,
    onPlanChange
}: PlanBlockProps & {
    readonly currency: PriceCurrencyEnum;
    readonly mismatchedIds: readonly string[];
}) {
    const { t } = useTranslations();
    const [editedId, setEditedId] = useState<string | null>(null);
    const nameOf = (id: string) => listings.get(id)?.name ?? id;
    const save = (listingId: string, entry: (typeof plan.priceCorrections)[number] | null) =>
        onPlanChange({
            ...plan,
            priceCorrections: setForListing({ entries: plan.priceCorrections, listingId, entry })
        });

    return (
        <PlanBlock
            title={t(`${ROOT}.prices.title`)}
            hint={t(`${ROOT}.prices.hint`, { currency })}
        >
            <ul className="space-y-2">
                {[...facts.listings].map(([id, { group }]) => {
                    const correction = plan.priceCorrections.find(
                        ({ listingId }) => listingId === id
                    );
                    const name = nameOf(id);
                    return (
                        <CorrectionRow
                            key={id}
                            name={name}
                            own={t(`${ROOT}.prices.own`, {
                                price:
                                    group.priceMinor === null
                                        ? t(`${ROOT}.prices.none`)
                                        : formatMinorUnits({
                                              amountMinor: group.priceMinor,
                                              currency: group.currency
                                          })
                            })}
                            corrected={
                                correction ? (
                                    <p>
                                        {t(`${ROOT}.prices.corrected`, {
                                            price: formatMinorUnits({
                                                amountMinor: correction.priceMinor,
                                                currency: correction.currency
                                            }),
                                            reason: correction.reason
                                        })}
                                    </p>
                                ) : null
                            }
                            problem={
                                mismatchedIds.includes(id)
                                    ? t(`${ROOT}.prices.mismatch`, { currency })
                                    : null
                            }
                            isDisabled={isDisabled}
                            editLabel={t(`${ROOT}.prices.${correction ? 'edit' : 'add'}`, { name })}
                            removeLabel={t(`${ROOT}.prices.remove`, { name })}
                            onEdit={() => setEditedId(id)}
                            onRemove={() => save(id, null)}
                        />
                    );
                })}
            </ul>
            {editedId ? (
                <PriceCorrectionDialog
                    listing={{ id: editedId, name: nameOf(editedId) }}
                    correction={plan.priceCorrections.find(
                        ({ listingId }) => listingId === editedId
                    )}
                    currency={currency}
                    onClose={() => setEditedId(null)}
                    onSave={(correction) => save(editedId, correction)}
                />
            ) : null}
        </PlanBlock>
    );
}
