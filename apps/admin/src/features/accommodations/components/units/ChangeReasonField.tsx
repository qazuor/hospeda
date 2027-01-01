import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { useTranslations } from '@/hooks/use-translations';
import { UNIT_REASON_MAX_LENGTH } from '../../hooks/useAccommodationUnits';
import { FieldRow } from './FieldRow';

/** Asks why the team changes the listing of somebody else. It is registered with each change. */
export function ChangeReasonField({
    value,
    onChange
}: {
    readonly value: string;
    readonly onChange: (reason: string) => void;
}) {
    const { t } = useTranslations();
    return (
        <FieldRow
            id={useId()}
            label={t('admin-pages.accommodations.units.reason.label')}
            hint={t('admin-pages.accommodations.units.reason.help')}
        >
            {(control) => (
                <Input
                    {...control}
                    value={value}
                    maxLength={UNIT_REASON_MAX_LENGTH}
                    onChange={({ target }) => onChange(target.value)}
                />
            )}
        </FieldRow>
    );
}
