import { Text } from '@react-email/components';
import { ADMIN_PANEL_PATHS } from '@repo/config';
import { Button, Callout, EmailLayout, emailPalette } from '@repo/email';
import type { WhatsAppSpendAlertCategory } from '../../types/notification.types.js';
import { Heading } from '../components/heading.js';
import { formatSpendUsd, formatThresholdUsd, spendMonthName } from './whatsapp-spend-alert.copy.js';

/** Props of the {@link WhatsAppSpendAlert} email template (HOS-3020). */
export interface WhatsAppSpendAlertProps {
    /** Argentina calendar month, `YYYY-MM`. */
    readonly month: string;
    /** Threshold crossed in micro-USD; `0` is the unpriced-messages alert. */
    readonly thresholdMicroUsd: number;
    /** Estimated spend of the month in micro-USD (priced messages only). */
    readonly estimatedSpendMicroUsd: number;
    /** Billable messages of categories with no price loaded. */
    readonly unpricedMessages: number;
    /** Per-category breakdown of the estimate. */
    readonly categories: readonly WhatsAppSpendAlertCategory[];
    /** Admin page of the WhatsApp spend. */
    readonly adminUrl: string;
}

/** Spend amounts: two or three decimals. */
function spend(microUsd: number): string {
    return formatSpendUsd({ microUsd, minDecimals: 2, maxDecimals: 3 });
}

/** A per-message price: Meta prices go down to four decimals. */
function price(microUsd: number): string {
    return formatSpendUsd({ microUsd, minDecimals: 2, maxDecimals: 4 });
}

/** Counts in es-AR grouping. */
function count(value: number): string {
    return value.toLocaleString('es-AR');
}

/** The sentence of the unpriced alert, naming the categories with no price. */
function unpricedSentence(input: {
    readonly unpricedMessages: number;
    readonly unpricedCategories: readonly string[];
}): string {
    const { unpricedMessages, unpricedCategories } = input;
    const messages =
        unpricedMessages === 1
            ? 'Meta cobró 1 mensaje de una categoría sin precio cargado'
            : `Meta cobró ${count(unpricedMessages)} mensajes de categorías sin precio cargado`;
    const which =
        unpricedCategories.length === 0
            ? ''
            : ` (${unpricedCategories.length === 1 ? 'categoría' : 'categorías'} ${unpricedCategories.join(', ')})`;
    return `${messages}${which}. Cargá el precio para que el total sea correcto.`;
}

/** Category rows, the biggest spend first, unpriced ones by message count. */
function sortedCategories(
    categories: readonly WhatsAppSpendAlertCategory[]
): readonly WhatsAppSpendAlertCategory[] {
    return [...categories].sort(
        (a, b) =>
            b.spendMicroUsd - a.spendMicroUsd ||
            b.messages - a.messages ||
            a.category.localeCompare(b.category)
    );
}

/** Column widths, shared by every row so the columns line up. */
const COLUMN_WIDTHS = ['40%', '16%', '22%', '22%'] as const;

/**
 * One row of the category table, as its own one-row table.
 *
 * One table per row on purpose: the plain-text body joins every cell of a
 * table into a single line, so a single table would read as one run-on line in
 * a text client. Separate tables put each row on its own line, and the fixed
 * widths keep the columns aligned in HTML. The trailing space of each cell is
 * what separates the columns in the text.
 */
function TableRow(props: {
    readonly cells: readonly [string, string, string, string];
    readonly cellStyle: Readonly<Record<string, string>>;
    readonly firstCellStyle: Readonly<Record<string, string>>;
}) {
    return (
        <table
            role="presentation"
            width="100%"
            cellPadding={0}
            cellSpacing={0}
            style={styles.table}
        >
            <tbody>
                <tr>
                    {props.cells.map((cell, index) => (
                        <td
                            // biome-ignore lint/suspicious/noArrayIndexKey: fixed four columns
                            key={index}
                            width={COLUMN_WIDTHS[index]}
                            style={index === 0 ? props.firstCellStyle : props.cellStyle}
                        >
                            {index < 3 ? `${cell} ` : cell}
                        </td>
                    ))}
                </tr>
            </tbody>
        </table>
    );
}

/** The per-category table, with a total row. */
function CategoryTable(props: {
    readonly categories: readonly WhatsAppSpendAlertCategory[];
    readonly estimatedSpendMicroUsd: number;
}) {
    const rows = sortedCategories(props.categories);
    const totalMessages = rows.reduce((sum, row) => sum + row.messages, 0);
    return (
        <div style={styles.tableBox}>
            <TableRow
                cells={['Categoría', 'Mensajes', 'Precio', 'Gasto']}
                cellStyle={styles.head}
                firstCellStyle={styles.headLeft}
            />
            {rows.map((row) => (
                <TableRow
                    key={row.category}
                    cells={[
                        row.category,
                        count(row.messages),
                        row.priceMicroUsd === null ? 'sin precio' : price(row.priceMicroUsd),
                        row.priceMicroUsd === null ? '-' : spend(row.spendMicroUsd)
                    ]}
                    cellStyle={styles.cell}
                    firstCellStyle={styles.cellLeft}
                />
            ))}
            <TableRow
                cells={['Total', count(totalMessages), '', spend(props.estimatedSpendMicroUsd)]}
                cellStyle={styles.total}
                firstCellStyle={styles.totalLeft}
            />
        </div>
    );
}

/**
 * WhatsApp spend alert (HOS-3020): the monthly Meta spend estimate crossed a
 * threshold, or Meta charged messages of a category with no price loaded.
 *
 * Replaces the generic system-event email, whose body was the raw details as
 * JSON. It says what crossed, how much, where the money went per category and
 * where to act, and never carries a message id or a phone number.
 *
 * @param props - {@link WhatsAppSpendAlertProps}
 */
export function WhatsAppSpendAlert({
    month,
    thresholdMicroUsd,
    estimatedSpendMicroUsd,
    unpricedMessages,
    categories,
    adminUrl
}: WhatsAppSpendAlertProps) {
    const { label: monthLabel } = spendMonthName({ month });
    const isUnpricedAlert = thresholdMicroUsd === 0;
    const threshold = formatThresholdUsd({ microUsd: thresholdMicroUsd });
    const unpricedCategories = sortedCategories(categories)
        .filter((row) => row.priceMicroUsd === null)
        .map((row) => row.category);

    return (
        <EmailLayout
            variant="staff"
            previewText={
                isUnpricedAlert
                    ? `Hay mensajes de WhatsApp cobrados sin precio cargado en ${monthLabel}`
                    : `Gasto estimado de ${monthLabel}: ${spend(estimatedSpendMicroUsd)}`
            }
        >
            <Heading>
                {isUnpricedAlert
                    ? 'Hay mensajes de WhatsApp sin precio cargado'
                    : `El gasto de WhatsApp superó ${threshold}`}
            </Heading>

            {isUnpricedAlert ? (
                <Text style={styles.paragraph}>
                    {unpricedSentence({ unpricedMessages, unpricedCategories })}
                </Text>
            ) : (
                <Text style={styles.paragraph}>
                    El gasto estimado de la cuenta de WhatsApp de Hospeda en{' '}
                    <strong>{monthLabel}</strong> llegó a{' '}
                    <strong>{spend(estimatedSpendMicroUsd)}</strong> y superó el umbral de{' '}
                    <strong>{threshold}</strong>.
                </Text>
            )}

            {isUnpricedAlert ? (
                <Text style={styles.paragraph}>
                    Gasto estimado de <strong>{monthLabel}</strong> con los precios cargados:{' '}
                    <strong>{spend(estimatedSpendMicroUsd)}</strong>.
                </Text>
            ) : null}

            {categories.length > 0 ? (
                <CategoryTable
                    categories={categories}
                    estimatedSpendMicroUsd={estimatedSpendMicroUsd}
                />
            ) : null}

            {!isUnpricedAlert && unpricedMessages > 0 ? (
                <Callout tone="warning">
                    <Text style={styles.calloutText}>
                        Además hay {count(unpricedMessages)}{' '}
                        {unpricedMessages === 1 ? 'mensaje cobrable' : 'mensajes cobrables'} sin
                        precio cargado: no están en el total.
                    </Text>
                </Callout>
            ) : null}

            <Text style={styles.note}>
                Es una estimación: mensajes cobrables entregados por los precios cargados en el
                panel. No se bloquea nada.
            </Text>

            {adminUrl ? (
                <Button href={adminUrl}>Ver el gasto de WhatsApp</Button>
            ) : (
                <Text>Consultá el panel en {ADMIN_PANEL_PATHS.whatsappSpend.menuPath}.</Text>
            )}
        </EmailLayout>
    );
}

const cellBase = {
    fontSize: '14px',
    lineHeight: '20px',
    padding: '8px 6px',
    borderBottom: `1px solid ${emailPalette.border}`,
    textAlign: 'right' as const
};

const styles = {
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    tableBox: {
        margin: '8px 0 20px'
    },
    table: {
        borderCollapse: 'collapse' as const,
        tableLayout: 'fixed' as const
    },
    head: {
        ...cellBase,
        color: '#64748b',
        fontSize: '12px',
        fontWeight: '700',
        textTransform: 'uppercase' as const
    },
    headLeft: {
        ...cellBase,
        color: '#64748b',
        fontSize: '12px',
        fontWeight: '700',
        textTransform: 'uppercase' as const,
        textAlign: 'left' as const
    },
    cell: { ...cellBase, color: '#334155' },
    cellLeft: { ...cellBase, color: '#334155', textAlign: 'left' as const },
    total: { ...cellBase, color: '#1e293b', fontWeight: '700', borderBottom: 'none' },
    totalLeft: {
        ...cellBase,
        color: '#1e293b',
        fontWeight: '700',
        borderBottom: 'none',
        textAlign: 'left' as const
    },
    calloutText: {
        fontSize: '14px',
        lineHeight: '20px',
        margin: '0'
    },
    note: {
        color: '#64748b',
        fontSize: '13px',
        lineHeight: '18px',
        margin: '0 0 24px'
    }
};
