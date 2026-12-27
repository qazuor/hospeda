import { Link, Text } from '@react-email/components';
import { ADMIN_PANEL_PATHS } from '@repo/config';
import { EmailLayout } from '@repo/email';
import { agreementNoticeDate } from '../../services/outbox/agreement-notice-copy.js';
import { formatTrialVerticals } from '../../utils/product-domain-copy.js';
import { Heading } from '../components/heading.js';
import { formatDate } from '../utils/format-helpers.js';
import { describeSubject } from './reconciliation-subject-detail.js';
import type { ReconciliationSummaryContext } from './reconciliation-summary-enrichment.js';
import { adminPanelHref, StaffNoticeAction, StaffNoticeRows } from './staff-notice.js';

/** Payload of the unpaid manual installment notice. */
export interface ManualInstallmentUnpaidProps {
    readonly manualPaymentId: string;
    readonly subscriptionId: string;
    /** The vertical of a plan subscription. Absent for a commercial agreement. */
    readonly vertical?: string;
    /** Trade name and lines of a commercial agreement, which has no vertical of its own. */
    readonly agreement?: { readonly tradeName: string; readonly lines: string };
    /** Agreement only: last day to pay, Argentina civil day (`YYYY-MM-DD`). */
    readonly lastPayableDay?: string;
    readonly periodStart: string;
    readonly openedAt: string;
    readonly firstInstallment: boolean;
    /** Admin base URL. Absent: no button, a sentence names the menu path. */
    readonly adminUrl?: string;
    /**
     * Holder and, for a `partner` subscription, its Partner, resolved at render time
     * (HOS-2565 D9, HOS-2580 §E). Absent: the "Titular" and "Aliado" rows are omitted.
     */
    readonly context?: ReconciliationSummaryContext;
}

/** Subject of the unpaid manual installment notice. */
export const MANUAL_INSTALLMENT_UNPAID_SUBJECT = 'Cuota de pago manual sin pago';

/** Tells staff that a manual installment was opened without a registered payment. */
export function ManualInstallmentUnpaid(props: ManualInstallmentUnpaidProps) {
    const detail = describeSubject({
        context: props.context,
        subjectType: 'subscription',
        subjectId: props.subscriptionId
    });
    const partner = props.context?.subscriptions.get(props.subscriptionId)?.partner ?? null;
    const partnerHref = partner
        ? adminPanelHref({
              adminUrl: props.adminUrl,
              path: ADMIN_PANEL_PATHS.partner.path({ id: partner.id })
          })
        : undefined;
    return (
        <EmailLayout
            variant="staff"
            previewText={MANUAL_INSTALLMENT_UNPAID_SUBJECT}
        >
            <Heading>{MANUAL_INSTALLMENT_UNPAID_SUBJECT}</Heading>
            <Text>Se abrió una cuota de pago manual y todavía no tiene un pago registrado.</Text>
            <StaffNoticeRows
                rows={[
                    { label: 'Suscripción', value: props.subscriptionId },
                    {
                        label: 'Vertical',
                        value: props.vertical
                            ? formatTrialVerticals({ verticals: [props.vertical] })
                            : undefined
                    },
                    { label: 'Acuerdo', value: props.agreement?.tradeName },
                    { label: 'Líneas', value: props.agreement?.lines },
                    {
                        label: 'Cuota',
                        value: props.firstInstallment ? 'Primera cuota' : 'Renovación'
                    },
                    { label: 'Id de la cuota', value: props.manualPaymentId },
                    {
                        label: 'Período desde',
                        value: formatDate({ dateString: props.periodStart })
                    },
                    { label: 'Abierta el', value: formatDate({ dateString: props.openedAt }) },
                    {
                        label: 'Último día de pago',
                        value: props.lastPayableDay
                            ? agreementNoticeDate({ locale: 'es', value: props.lastPayableDay })
                            : undefined
                    },
                    { label: 'Aliado', value: partner?.name },
                    { label: 'Titular', value: detail?.holder }
                ]}
            />
            {partner && partnerHref ? (
                <Text>
                    <Link href={partnerHref}>Ver el aliado {partner.name} en el panel</Link>
                </Text>
            ) : null}
            <StaffNoticeAction
                action="Registrá el pago o declarala impaga desde el panel de administración."
                panelHref={adminPanelHref({
                    adminUrl: props.adminUrl,
                    path: ADMIN_PANEL_PATHS.subscription.path({ id: props.subscriptionId })
                })}
                buttonLabel="Abrir la suscripción en el panel"
                menuPath={ADMIN_PANEL_PATHS.subscription.menuPath}
            />
        </EmailLayout>
    );
}
