import type { TranslationKey } from '@repo/i18n';
import { BILLING_CYCLES, type BillingCycle } from '@repo/schemas';
import { useId } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import { FieldNotice } from '@/lib/forms';

type CyclePrices = Partial<Record<BillingCycle, string>>;

/**
 * Chooses the cycles a plan version offers and types the price of each one (HOS-4516). The amount
 * is in centavos, as in the cycle price editor, so its value in pesos is shown beside it.
 */
export function PlanVersionCyclePrices({
    cycles,
    prices,
    errors,
    onCyclesChange,
    onPricesChange,
    priced
}: {
    readonly cycles: readonly BillingCycle[];
    readonly prices: CyclePrices;
    readonly errors: Readonly<Record<string, string>>;
    readonly onCyclesChange: (cycles: BillingCycle[]) => void;
    readonly onPricesChange: (prices: CyclePrices) => void;
    /** A plan that is never sold (trial, pre-trial, floor) carries no prices. */
    readonly priced: boolean;
}) {
    const { t } = useTranslations();
    const id = useId();
    const root = 'admin-billing.planCatalogEditor.';
    const tr = (key: string, values?: Record<string, string>) =>
        t(`${root}${key}` as TranslationKey, values);
    return (
        <fieldset className="space-y-3 rounded-md border p-4">
            <legend className="px-1">{tr('form.cyclesLegend')}</legend>
            {BILLING_CYCLES.map((cycle) => {
                const checked = cycles.includes(cycle);
                const name = tr(`cycles.${cycle}`);
                const amount = Number(prices[cycle]);
                return (
                    <div
                        key={cycle}
                        className="flex flex-wrap items-center gap-3"
                    >
                        <label
                            htmlFor={`${id}-${cycle}`}
                            className="flex min-w-32 items-center gap-2"
                        >
                            <FieldNotice
                                name="cycles"
                                errors={errors}
                            >
                                {(props) => (
                                    <input
                                        {...props}
                                        id={`${id}-${cycle}`}
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(event) =>
                                            onCyclesChange(
                                                event.target.checked
                                                    ? [...cycles, cycle]
                                                    : cycles.filter((item) => item !== cycle)
                                            )
                                        }
                                    />
                                )}
                            </FieldNotice>
                            {name}
                        </label>
                        {checked && priced ? (
                            <>
                                <FieldNotice
                                    name={`prices.${cycle}`}
                                    errors={errors}
                                >
                                    {(props) => (
                                        <input
                                            {...props}
                                            aria-label={tr('form.cyclePrice', { cycle: name })}
                                            className="h-10 rounded-md border bg-background px-3"
                                            type="number"
                                            min="1"
                                            step="1"
                                            inputMode="numeric"
                                            value={prices[cycle] ?? ''}
                                            onChange={(event) =>
                                                onPricesChange({
                                                    ...prices,
                                                    [cycle]: event.target.value
                                                })
                                            }
                                        />
                                    )}
                                </FieldNotice>
                                <span
                                    className="text-muted-foreground text-sm"
                                    data-testid={`cycle-price-hint-${cycle}`}
                                >
                                    {Number.isInteger(amount) && amount > 0
                                        ? formatMinorUnits({ amountMinor: amount, currency: 'ARS' })
                                        : tr('form.cyclePriceMissing')}
                                </span>
                            </>
                        ) : null}
                    </div>
                );
            })}
            {priced ? (
                <p className="text-muted-foreground text-sm">{tr('form.cyclePriceHelp')}</p>
            ) : null}
        </fieldset>
    );
}
