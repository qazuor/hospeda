import type { TranslationKey } from '@repo/i18n';
import { LimitKeyEnum } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import type { KeepChoice, KeepSelection } from '../keep-selection';

const ROOT = 'admin-billing.subscriptionPlanChange.keep';

const LEGEND_KEY: Readonly<Record<KeepChoice['limitKey'], string>> = {
    [LimitKeyEnum.MAX_ACCOMMODATIONS]: 'listings',
    [LimitKeyEnum.MAX_COMPLEX_UNITS]: 'complexUnits',
    [LimitKeyEnum.MAX_HOTEL_ROOMS]: 'hotelRooms'
};

/** Props of {@link PlanChangeKeepLists}. */
export interface PlanChangeKeepListsProps {
    readonly choices: readonly KeepChoice[];
    /** What is ticked, by limit key. */
    readonly selection: KeepSelection;
    readonly disabled: boolean;
    readonly onChange: (input: {
        readonly limitKey: string;
        readonly ids: readonly string[];
    }) => void;
}

/** What is left over after the change, with which of it stays published (HOS-55). */
export function PlanChangeKeepLists({
    choices,
    selection,
    disabled,
    onChange
}: PlanChangeKeepListsProps) {
    const { t } = useTranslations();
    return (
        <div
            className="space-y-3"
            data-testid="plan-change-keep"
        >
            <p className="font-medium">{t(`${ROOT}.title` as TranslationKey)}</p>
            {choices.map(({ limitKey, targetLimit, units }) => {
                const chosen = selection[limitKey] ?? [];
                return (
                    <fieldset
                        key={limitKey}
                        className="space-y-1 rounded border p-3"
                        disabled={disabled}
                    >
                        <legend>{t(`${ROOT}.${LEGEND_KEY[limitKey]}` as TranslationKey)}</legend>
                        {units.map((unit) => {
                            const isChecked = chosen.includes(unit.id);
                            return (
                                <label
                                    key={unit.id}
                                    className="flex items-center gap-2"
                                >
                                    <input
                                        type="checkbox"
                                        checked={isChecked}
                                        disabled={!isChecked && chosen.length >= targetLimit}
                                        onChange={() =>
                                            onChange({
                                                limitKey,
                                                ids: isChecked
                                                    ? chosen.filter((id) => id !== unit.id)
                                                    : [...chosen, unit.id]
                                            })
                                        }
                                    />
                                    <span>
                                        {'listingName' in unit
                                            ? `${unit.name} · ${unit.listingName}`
                                            : unit.name}
                                    </span>
                                </label>
                            );
                        })}
                        <p aria-live="polite">
                            {t(`${ROOT}.counter` as TranslationKey, {
                                chosen: chosen.length,
                                max: targetLimit,
                                published: units.length
                            })}
                        </p>
                    </fieldset>
                );
            })}
            <p>{t(`${ROOT}.ifNone` as TranslationKey)}</p>
        </div>
    );
}
