import { useTranslations } from '@/hooks/use-translations';

const BUTTON_CLASS =
    'rounded-md border border-input bg-background px-2 py-1 text-foreground text-xs hover:bg-accent hover:text-accent-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Props of {@link PinAddressSuggestionNotice}. */
export interface PinAddressSuggestionNoticeProps {
    /** «Street number» of the moved pin. */
    readonly address: string;
    readonly onApply: () => void;
    readonly onDismiss: () => void;
}

/** Non-blocking «use this address?» notice under the coordinates map (HOS-4567). */
export function PinAddressSuggestionNotice({
    address,
    onApply,
    onDismiss
}: PinAddressSuggestionNoticeProps) {
    const { t } = useTranslations();
    return (
        <div
            role="status"
            className="flex flex-wrap items-center gap-2 border-t bg-primary/5 px-3 py-2 text-xs"
        >
            <p className="text-foreground">
                {t('admin-entities.fields.coordinates.addressSuggestion', { address })}
            </p>
            <button
                type="button"
                className={BUTTON_CLASS}
                onClick={onApply}
            >
                {t('admin-entities.fields.coordinates.addressSuggestionApply')}
            </button>
            <button
                type="button"
                className={BUTTON_CLASS}
                onClick={onDismiss}
            >
                {t('admin-entities.fields.coordinates.addressSuggestionDismiss')}
            </button>
        </div>
    );
}
