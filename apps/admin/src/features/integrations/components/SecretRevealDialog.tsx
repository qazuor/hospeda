import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';

/** What a reveal shows: only the credentials just generated. */
export type RevealedCredentials = {
    readonly title: 'created' | 'key' | 'secret';
    readonly apiKey?: string;
    readonly signingSecret?: string;
};

/** Props of {@link SecretRevealDialog}. */
export type SecretRevealDialogProps = {
    /** The values to show, or null when the dialog is closed. */
    readonly reveal: RevealedCredentials | null;
    /** Called when the dialog closes; the caller must drop the values. */
    readonly onClose: () => void;
};

/**
 * One-time reveal of a freshly generated API key and/or signing secret
 * (HOS-2780 spec 7.7).
 *
 * The values are props held in the caller's component state. They are never
 * written to the query cache, URL, storage, logs or toasts. Copy feedback is a
 * local label, never a toast, so the value cannot leak through one.
 */
export function SecretRevealDialog({ reveal, onClose }: SecretRevealDialogProps) {
    const { t } = useTranslations();
    const titleKey = {
        created: 'admin-integrations.reveal.createdTitle',
        key: 'admin-integrations.reveal.keyTitle',
        secret: 'admin-integrations.reveal.secretTitle'
    } as const;

    return (
        <Dialog
            open={reveal !== null}
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <DialogContent data-testid="integration-reveal-dialog">
                {reveal ? (
                    <>
                        <DialogHeader>
                            <DialogTitle>{t(titleKey[reveal.title])}</DialogTitle>
                            <DialogDescription role="alert">
                                {t('admin-integrations.reveal.warning')}
                            </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4">
                            {reveal.apiKey === undefined ? null : (
                                <RevealField
                                    testId="integration-reveal-api-key"
                                    label={t('admin-integrations.reveal.apiKey')}
                                    value={reveal.apiKey}
                                />
                            )}
                            {reveal.signingSecret === undefined ? null : (
                                <RevealField
                                    testId="integration-reveal-signing-secret"
                                    label={t('admin-integrations.reveal.signingSecret')}
                                    value={reveal.signingSecret}
                                />
                            )}
                        </div>
                        <DialogFooter>
                            <Button
                                data-testid="integration-reveal-done"
                                onClick={onClose}
                            >
                                {t('admin-integrations.reveal.done')}
                            </Button>
                        </DialogFooter>
                    </>
                ) : null}
            </DialogContent>
        </Dialog>
    );
}

type CopyState = 'idle' | 'copied' | 'failed';

function RevealField({
    label,
    value,
    testId
}: {
    readonly label: string;
    readonly value: string;
    readonly testId: string;
}) {
    const { t } = useTranslations();
    const [copyState, setCopyState] = useState<CopyState>('idle');

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(value);
            setCopyState('copied');
        } catch {
            setCopyState('failed');
        }
    };

    const copyLabel = {
        idle: t('admin-integrations.reveal.copy'),
        copied: t('admin-integrations.reveal.copied'),
        failed: t('admin-integrations.reveal.copyFailed')
    }[copyState];

    return (
        <div className="space-y-1">
            <p className="font-medium text-sm">{label}</p>
            <div className="flex items-start gap-2">
                <code
                    data-testid={testId}
                    className="min-w-0 flex-1 break-all rounded bg-muted p-2 text-xs"
                >
                    {value}
                </code>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`${testId}-copy`}
                    onClick={copy}
                >
                    {copyLabel}
                </Button>
            </div>
        </div>
    );
}
