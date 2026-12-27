import { PermissionEnum } from '@repo/schemas';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createSocialSection } from '@/components/entity-form/sections/contact-social.sections';

/** Social profile fields for a sponsor. */
export const createSocialConsolidatedSection = () =>
    createSocialSection({
        prefix: 'socialNetworks',
        description: 'Perfiles en redes sociales',
        permissions: {
            view: [PermissionEnum.POST_SPONSOR_VIEW],
            edit: [PermissionEnum.POST_SPONSOR_UPDATE]
        },
        type: FieldTypeEnum.URL,
        typeConfig: {},
        exampleHandle: 'patrocinador',
        twitterName: 'Twitter'
    });
