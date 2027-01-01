/**
 * @file UnitDisconnectDialog.client.tsx
 * @description What to do with the dates that came from a calendar of a unit when it is
 * disconnected (HOS-55). Nothing is sent until the owner answers: closing it disconnects nothing.
 */

import type { OccupancySourceEnum } from '@repo/schemas';
import { Button } from '@/components/account/ui/Button';
import { Dialog } from '@/components/account/ui/Dialog';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { nameSource } from './unit-calendar-text';
import styles from './unit-connections.module.css';

const ROOT = 'accommodation-units.editor.calendar.connections.disconnect';

/** Props of {@link UnitDisconnectDialog}. */
export interface UnitDisconnectDialogProps {
    readonly locale: SupportedLocale;
    /** The name of the unit. */
    readonly name: string;
    readonly provider: OccupancySourceEnum;
    /** The owner chose: `purgeFuture` removes the dates from today on. */
    readonly onAnswer: (answer: { readonly purgeFuture: boolean }) => void;
    readonly onClose: () => void;
}

/**
 * The question before disconnecting a calendar of a unit.
 *
 * @param props - See {@link UnitDisconnectDialogProps}.
 */
export function UnitDisconnectDialog({
    locale,
    name,
    provider,
    onAnswer,
    onClose
}: UnitDisconnectDialogProps) {
    const { t } = createTranslations(locale);
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
            title={t(`${ROOT}.question`)}
            description={`${name} · ${nameSource({ source: provider, t })}`}
            locale={locale}
            size="sm"
            footer={
                <>
                    <Button
                        variant="ghost"
                        size="lg"
                        onClick={onClose}
                    >
                        {t('account.ui.cancel')}
                    </Button>
                    <Button
                        variant="secondary"
                        size="lg"
                        onClick={() => onAnswer({ purgeFuture: false })}
                    >
                        {t(`${ROOT}.keep`)}
                    </Button>
                    <Button
                        variant="danger"
                        size="lg"
                        onClick={() => onAnswer({ purgeFuture: true })}
                    >
                        {t(`${ROOT}.purge`)}
                    </Button>
                </>
            }
        >
            <p className={styles.text}>{t(`${ROOT}.hint`)}</p>
        </Dialog>
    );
}
