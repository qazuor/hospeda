import { PermissionEnum } from '@repo/schemas';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { menuTitle } from '@/lib/nav/menu-labels';
import { MrrSection } from './MrrSection';

/** A common shell for the independently loaded business metrics. */
export function BusinessSummaryScreen() {
    return (
        <ScreenShell
            title={menuTitle({ route: '/clientes/resumen' })}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <MrrSection />
        </ScreenShell>
    );
}
