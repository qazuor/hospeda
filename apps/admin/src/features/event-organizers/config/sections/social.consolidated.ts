import { PermissionEnum } from '@repo/schemas';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createSocialSection } from '@/components/entity-form/sections/contact-social.sections';

/** Social profile fields for an event organizer. */
export const createSocialConsolidatedSection = () =>
    createSocialSection({
        prefix: 'socialNetworks',
        description: 'Perfiles en redes sociales del organizador',
        permissions: {
            view: [PermissionEnum.EVENT_ORGANIZER_VIEW],
            edit: [PermissionEnum.EVENT_ORGANIZER_UPDATE]
        },
        type: FieldTypeEnum.TEXT,
        typeConfig: { autocomplete: 'url' },
        exampleHandle: 'organizador',
        twitterName: 'Twitter/X'
    });
