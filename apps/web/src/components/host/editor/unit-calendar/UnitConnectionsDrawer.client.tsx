/**
 * @file UnitConnectionsDrawer.client.tsx
 * @description The calendars of one unit of a complex or hotel (HOS-55): the same panels as a
 * common listing, over that unit. Without the plan, nothing new can be connected, but what is
 * connected can still be disconnected and the exported link turned off.
 */

import { Alert } from '@/components/account/ui/Alert';
import { Drawer } from '@/components/account/ui/Drawer';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { useMyEntitlements } from '@/hooks/useMyEntitlements';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import { CalendarExportSection } from '../CalendarExportSection.client';
import { CalendarSyncPanel } from '../CalendarSyncPanel.client';
import type { CalendarPanelUnit } from '../calendar-panel-unit';
import styles from './unit-connections.module.css';

const ROOT = 'accommodation-units.editor.calendar.connections';
const COMMON_ROOT = 'host.properties.editor.calendarSync';

/** The entitlement a plan must grant to connect external calendars. */
const SYNC_ENTITLEMENT = 'can_sync_external_calendar';

/** Props of {@link UnitConnectionsDrawer}. */
export interface UnitConnectionsDrawerProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly unit: Omit<CalendarPanelUnit, 'isLocked'>;
    /** The connections or the occupied dates of the unit may have changed. */
    readonly onChanged: () => void;
    readonly onClose: () => void;
}

/**
 * The calendars of one unit. Mount it with the unit as its `key`, so nothing of one unit is left
 * for the next.
 *
 * @param props - See {@link UnitConnectionsDrawerProps}.
 */
export function UnitConnectionsDrawer({
    locale,
    accommodationId,
    unit,
    onChanged,
    onClose
}: UnitConnectionsDrawerProps) {
    const { t } = createTranslations(locale);
    const { has, isLoading } = useMyEntitlements({ vertical: 'accommodation' });
    // As in a common listing: while the plan is read only the exported link waits, and the API
    // decides in any case.
    const canSync = has(SYNC_ENTITLEMENT);
    const isLocked = !isLoading && !canSync;

    return (
        <Drawer
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
            title={t(`${ROOT}.drawer`, undefined, { name: unit.name })}
            locale={locale}
            side="right"
            className={styles.drawer}
        >
            <div className={styles.content}>
                {isLocked ? (
                    <Alert
                        tone="info"
                        locale={locale}
                        title={t(`${COMMON_ROOT}.upsellTitle`, 'Función premium')}
                        action={
                            <LinkButton
                                href={buildUrl({
                                    locale,
                                    path: PRICING_PAGE_PATH_BY_AUDIENCE.owner
                                })}
                                variant="accent"
                                size="lg"
                            >
                                {t(`${COMMON_ROOT}.upsellCta`, 'Mejorar plan')}
                            </LinkButton>
                        }
                    >
                        {t(
                            `${COMMON_ROOT}.upsellDescription`,
                            'Mejorá tu plan para sincronizar tus calendarios externos (Google, Airbnb, Booking.com) y bloquear automáticamente las fechas ocupadas.'
                        )}
                    </Alert>
                ) : (
                    <p className={styles.text}>{t(`${ROOT}.booking`)}</p>
                )}
                <CalendarSyncPanel
                    locale={locale}
                    accommodationId={accommodationId}
                    unit={{ ...unit, isLocked }}
                    onSynced={onChanged}
                />
                <CalendarExportSection
                    locale={locale}
                    accommodationId={accommodationId}
                    unit={unit}
                    canIssue={!isLoading && canSync}
                />
            </div>
        </Drawer>
    );
}
