/**
 * @file AudienceModePicker.tsx
 * @description Who a direct email goes to: typed addresses or a group (HOS-3830).
 */

import { useTranslations } from '@/hooks/use-translations';
import type { ComposeMode } from './compose-payload';

const MODE_LABELS = {
    addresses: 'admin-direct-email.compose.modeAddresses',
    group: 'admin-direct-email.compose.modeGroup'
} as const satisfies Record<ComposeMode, string>;

const MODES = ['addresses', 'group'] as const satisfies readonly ComposeMode[];

/** Props for AudienceModePicker. */
export interface AudienceModePickerProps {
    readonly mode: ComposeMode;
    readonly onChange: (mode: ComposeMode) => void;
    /** While a send is on its way, who it goes to cannot change. */
    readonly disabled: boolean;
}

/**
 * The two ways of choosing who gets the email.
 *
 * @param props - AudienceModePickerProps
 */
export function AudienceModePicker({ mode, onChange, disabled }: AudienceModePickerProps) {
    const { t } = useTranslations();
    return (
        <fieldset
            className="space-y-2"
            disabled={disabled}
        >
            <legend className="font-medium text-sm">
                {t('admin-direct-email.compose.modeLabel')}
            </legend>
            <div className="flex flex-wrap gap-4 text-sm">
                {MODES.map((value) => (
                    <label
                        key={value}
                        className="flex items-center gap-2"
                    >
                        <input
                            type="radio"
                            name="direct-email-mode"
                            value={value}
                            checked={mode === value}
                            onChange={() => onChange(value)}
                        />
                        {t(MODE_LABELS[value])}
                    </label>
                ))}
            </div>
        </fieldset>
    );
}
