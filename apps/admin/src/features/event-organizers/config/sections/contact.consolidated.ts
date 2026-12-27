import { PermissionEnum } from '@repo/schemas';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createContactSection } from '@/components/entity-form/sections/contact-social.sections';

/** Contact fields for an event organizer. */
export const createContactConsolidatedSection = () =>
    createContactSection({
        prefix: 'contactInfo',
        description: 'Datos de contacto del organizador',
        permissions: {
            view: [PermissionEnum.EVENT_ORGANIZER_VIEW],
            edit: [PermissionEnum.EVENT_ORGANIZER_UPDATE]
        },
        fields: (
            [
                {
                    name: 'personalEmail',
                    description: 'Email personal del contacto',
                    placeholder: 'contacto@ejemplo.com',
                    autocomplete: 'email'
                },
                {
                    name: 'workEmail',
                    description: 'Email de trabajo o institucional',
                    placeholder: 'info@organizacion.com',
                    autocomplete: 'email'
                },
                {
                    name: 'mobilePhone',
                    description: 'Número de teléfono móvil',
                    placeholder: '+54 9 11 1234-5678',
                    autocomplete: 'tel',
                    required: true
                },
                {
                    name: 'homePhone',
                    description: 'Número de teléfono fijo',
                    placeholder: '+54 3442 12-3456',
                    autocomplete: 'tel'
                },
                {
                    name: 'workPhone',
                    description: 'Número de teléfono de trabajo',
                    placeholder: '+54 3442 98-7654',
                    autocomplete: 'tel'
                },
                {
                    name: 'website',
                    description: 'URL del sitio web del organizador',
                    placeholder: 'https://www.ejemplo.com',
                    autocomplete: 'url'
                }
            ] as const
        ).map(({ autocomplete, ...field }) => ({
            ...field,
            type: FieldTypeEnum.TEXT,
            typeConfig: { autocomplete }
        }))
    });
