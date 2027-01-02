import { AgreementCreateRequestSchema } from '@repo/schemas';
import { useForm } from '@tanstack/react-form';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { FreeItemsField } from './FreeItemsField';

const ItemsSchema = AgreementCreateRequestSchema.shape.items;

/** Free items of the agreement; the wizard keeps what is typed, valid or not yet. */
export function ItemsStep({
    initialItems,
    onChange,
    onNext
}: {
    readonly initialItems: string[];
    readonly onChange: (items: string[]) => void;
    readonly onNext: () => void;
}) {
    const { t } = useTranslations();
    const form = useForm({
        defaultValues: { items: initialItems },
        onSubmit: ({ value }) => {
            const parsed = ItemsSchema.safeParse(value.items);
            if (parsed.success) {
                onChange(parsed.data);
                onNext();
            }
        }
    });
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                void form.handleSubmit();
            }}
            className="space-y-4"
        >
            <form.Field name="items">
                {(field) => (
                    <FreeItemsField
                        items={field.state.value}
                        onChange={(items) => {
                            field.handleChange(items);
                            onChange(items);
                        }}
                    />
                )}
            </form.Field>
            <form.Subscribe selector={(state) => state.values.items}>
                {(items) => (
                    <Button
                        type="submit"
                        disabled={!ItemsSchema.safeParse(items).success}
                    >
                        {t('admin-billing.agreements.wizard.next')}
                    </Button>
                )}
            </form.Subscribe>
        </form>
    );
}
