import { PermissionEnum } from '@repo/schemas';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { menuTitle } from '@/lib/nav/menu-labels';
import { MonthMoneySection } from './MonthMoneySection';
import { MovementSection } from './MovementSection';
import { MrrSection } from './MrrSection';
import { ProjectionTable } from './ProjectionTable';

/** A common shell for the independently loaded business metrics. */
export function BusinessSummaryScreen({
    month,
    onMonth
}: {
    readonly month: string;
    readonly onMonth: (month: string) => void;
}) {
    return (
        <ScreenShell
            title={menuTitle({ route: '/clientes/resumen' })}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <MrrSection />
            <MonthMoneySection
                month={month}
                onMonth={onMonth}
            />
            <ProjectionTable />
            <MovementSection month={month} />
        </ScreenShell>
    );
}
