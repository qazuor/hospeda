import type { TranslationKey } from '@repo/i18n';
import {
    COMMERCIAL_PROPOSAL_LOCALES,
    type CommercialProposalLocale,
    isWinAnsiPrintable
} from '@repo/schemas';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { UserSelectField } from '@/components/entity-form/fields/entity-selects/UserSelectField';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import type { ProposalForm } from '@/features/billing-proposals/lib/proposal-form';
import { useTranslations } from '@/hooks/use-translations';

/** Props shared by controlled proposal form sections. */
export interface ProposalFormSectionProps {
    readonly form: ProposalForm;
    readonly onChange: (form: ProposalForm) => void;
    readonly errors?: Readonly<Record<string, string>>;
}

/** Recipient identity, locale and optional linked Hospeda account. */
export function ProposalRecipientSection({ form, onChange, errors }: ProposalFormSectionProps) {
    const { t } = useTranslations();
    const printableError = (value: string) =>
        value && !isWinAnsiPrintable({ text: value })
            ? t('admin-commercial-proposals.builder.validation.printable')
            : undefined;
    const field = (
        id: 'recipientName' | 'recipientEmail' | 'recipientCompany',
        labelKey: TranslationKey
    ) => {
        const error = errors?.[id] ?? printableError(form[id]);
        return (
            <div className="space-y-2">
                <Label htmlFor={id}>{t(labelKey)}</Label>
                <Input
                    id={id}
                    type={id === 'recipientEmail' ? 'email' : 'text'}
                    value={form[id]}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(event) => onChange({ ...form, [id]: event.target.value })}
                />
                {error ? (
                    <p
                        id={`${id}-error`}
                        className="text-destructive text-sm"
                    >
                        {error}
                    </p>
                ) : null}
            </div>
        );
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-commercial-proposals.builder.recipient.title')}</CardTitle>
                <CardDescription>
                    {t('admin-commercial-proposals.builder.recipient.accountOptionalHelp')}
                </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
                {field('recipientName', 'admin-commercial-proposals.builder.recipient.name')}
                {field('recipientEmail', 'admin-commercial-proposals.builder.recipient.email')}
                {field('recipientCompany', 'admin-commercial-proposals.builder.recipient.company')}
                <div className="space-y-2">
                    <Label>{t('admin-commercial-proposals.builder.recipient.locale')}</Label>
                    <Select
                        value={form.locale}
                        onValueChange={(locale: CommercialProposalLocale) =>
                            onChange({ ...form, locale })
                        }
                    >
                        <SelectTrigger
                            aria-label={t('admin-commercial-proposals.builder.recipient.locale')}
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {COMMERCIAL_PROPOSAL_LOCALES.map((locale) => (
                                <SelectItem
                                    key={locale}
                                    value={locale}
                                >
                                    {locale.toUpperCase()}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <p className="text-muted-foreground text-sm">
                        {t('admin-commercial-proposals.builder.recipient.localeChangeHelp')}
                    </p>
                </div>
                <div className="space-y-2 md:col-span-2">
                    <UserSelectField
                        config={{
                            id: 'linkedUserId',
                            type: FieldTypeEnum.USER_SELECT,
                            label: t('admin-commercial-proposals.builder.recipient.linkedUser'),
                            helpText: t(
                                'admin-commercial-proposals.builder.recipient.accountOptionalHelp'
                            ),
                            typeConfig: { clearable: true }
                        }}
                        value={form.linkedUserId ?? undefined}
                        onChange={(value) =>
                            onChange({
                                ...form,
                                linkedUserId: typeof value === 'string' ? value : null
                            })
                        }
                    />
                </div>
            </CardContent>
        </Card>
    );
}
