import { LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { ConsolidatedSectionConfig } from '@/features/destinations/types/consolidated-config.types';

type SectionInputs = Readonly<{
    prefix: string;
    permissions: ConsolidatedSectionConfig['permissions'];
    description: string;
}>;

type Field = ConsolidatedSectionConfig['fields'][number];
type FieldInputs = Pick<Field, 'label' | 'description' | 'placeholder' | 'type' | 'typeConfig'> & {
    readonly name: string;
    readonly required?: boolean;
};

function createSection({
    id,
    title,
    prefix,
    permissions,
    description,
    fields
}: SectionInputs & {
    id: string;
    title: string;
    fields: readonly FieldInputs[];
}): ConsolidatedSectionConfig {
    return {
        id,
        title,
        description,
        permissions,
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        fields: fields.map(({ name, required = false, ...field }) => ({
            ...field,
            id: `${prefix}.${name}`,
            required,
            modes: ['view', 'edit', 'create'],
            permissions
        }))
    };
}

const contactLabels = {
    personalEmail: 'Email Personal',
    workEmail: 'Email de Trabajo',
    mobilePhone: 'Teléfono Móvil',
    homePhone: 'Teléfono Fijo',
    workPhone: 'Teléfono de Trabajo',
    website: 'Sitio Web'
};

/** Builds a contact section with the field types and copy of its owning entity. */
export function createContactSection({
    fields,
    ...inputs
}: SectionInputs & {
    readonly fields: readonly (Omit<FieldInputs, 'label' | 'name'> & {
        name: keyof typeof contactLabels;
    })[];
}): ConsolidatedSectionConfig {
    return createSection({
        ...inputs,
        id: 'contact',
        title: 'Información de Contacto',
        fields: fields.map((field) => ({ ...field, label: contactLabels[field.name] }))
    });
}

const socialNetworks = [
    { name: 'facebook', label: 'Facebook', url: 'https://facebook.com/' },
    { name: 'instagram', label: 'Instagram', url: 'https://instagram.com/' },
    { name: 'twitter', label: 'Twitter / X', url: 'https://twitter.com/' },
    { name: 'linkedIn', label: 'LinkedIn', url: 'https://linkedin.com/company/' },
    { name: 'youtube', label: 'YouTube', url: 'https://youtube.com/@' },
    { name: 'tiktok', label: 'TikTok', url: 'https://tiktok.com/@' }
] as const;

/** Builds profile links with the owning entity's input and placeholder conventions. */
export function createSocialSection({
    exampleHandle,
    twitterName,
    type,
    typeConfig,
    ...inputs
}: SectionInputs & {
    readonly exampleHandle: string;
    readonly twitterName: string;
    readonly type: Field['type'];
    readonly typeConfig: Field['typeConfig'];
}): ConsolidatedSectionConfig {
    return createSection({
        ...inputs,
        id: 'social',
        title: 'Redes Sociales',
        fields: socialNetworks.map(({ name, label, url }) => ({
            name,
            label,
            type,
            typeConfig,
            description:
                name === 'youtube'
                    ? `URL del canal de ${label}`
                    : `URL del perfil de ${name === 'twitter' ? twitterName : label}`,
            placeholder: `${url}${exampleHandle}`
        }))
    });
}
