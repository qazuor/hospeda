import { PermissionEnum } from '@repo/schemas';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createContactSection } from '@/components/entity-form/sections/contact-social.sections';

/** Contact fields for a sponsor. */
export const createContactConsolidatedSection = () =>
    createContactSection({
        prefix: 'contactInfo',
        description: 'Datos de contacto del patrocinador',
        permissions: {
            view: [PermissionEnum.POST_SPONSOR_VIEW],
            edit: [PermissionEnum.POST_SPONSOR_UPDATE]
        },
        fields: (
            [
                {
                    name: 'personalEmail',
                    description: 'Correo electrónico personal',
                    placeholder: 'contacto@ejemplo.com',
                    type: FieldTypeEnum.EMAIL
                },
                {
                    name: 'workEmail',
                    description: 'Correo electrónico comercial',
                    placeholder: 'empresa@ejemplo.com',
                    type: FieldTypeEnum.EMAIL
                },
                {
                    name: 'mobilePhone',
                    description: 'Número de teléfono móvil',
                    placeholder: '+54 9 11 1234-5678',
                    type: FieldTypeEnum.PHONE
                },
                {
                    name: 'workPhone',
                    description: 'Número de teléfono de oficina',
                    placeholder: '+54 343 123-4567',
                    type: FieldTypeEnum.PHONE
                },
                {
                    name: 'website',
                    description: 'URL del sitio web',
                    placeholder: 'https://www.ejemplo.com',
                    type: FieldTypeEnum.URL
                }
            ] as const
        ).map((field) => ({ ...field, typeConfig: {} }))
    });
