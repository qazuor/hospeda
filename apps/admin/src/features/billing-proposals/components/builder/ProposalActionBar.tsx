import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';

/** Sticky draft actions; the editor owns confirmation and persistence. */
export function ProposalActionBar({
    busy,
    blocked,
    onRetryOptions,
    onDiscard
}: {
    readonly busy: boolean;
    readonly blocked: 'optionsLoading' | 'optionsError' | 'incomplete' | 'draftUnavailable' | null;
    readonly onRetryOptions: () => void;
    readonly onDiscard: () => void;
}) {
    const { t } = useTranslations();
    return (
        <footer className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t bg-background p-4">
            <Button
                type="submit"
                disabled={busy || Boolean(blocked)}
                aria-describedby={blocked ? 'proposal-save-blocked' : undefined}
            >
                {t('admin-commercial-proposals.editor.save')}
            </Button>
            <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={onDiscard}
            >
                {t('admin-commercial-proposals.editor.discard')}
            </Button>
            {blocked && (
                <p
                    id="proposal-save-blocked"
                    role="status"
                >
                    {t(`admin-commercial-proposals.editor.${blocked}`)}
                </p>
            )}
            {blocked === 'optionsError' && (
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={onRetryOptions}
                >
                    {t('admin-commercial-proposals.editor.retryOptions')}
                </Button>
            )}
        </footer>
    );
}
