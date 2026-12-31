/**
 * @file coverage-step-inventory.ts
 * @description The frozen inventory of vertical write routes and their coverage-step
 * decision (AC:V5:9), moved verbatim from
 * `apps/api/test/routes/coverage-step-coverage.guard.test.ts` (HOS-2808 T-7.2). Keys are
 * relative to `apps/api/src/routes`. Each route either declares its `listingAccess`
 * operation or is exempt with the reason (the reasons are kept in their original wording).
 */

/** Route → its listing-access operation, or the reason it has none. */
export const COVERAGE_STEP_INVENTORY: Readonly<
    Record<string, { readonly operation: string } | { readonly exempt: string }>
> = {
    'accommodation/admin/addFaq.ts': { operation: 'EDIT' },
    'accommodation/admin/addFeaturedMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/addMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/archiveMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/batch.ts': {
        exempt: 'Lectura por lote (POST que lee por ids, exige *_VIEW_ALL): no escribe.'
    },
    'accommodation/admin/conversions.ts': {
        exempt: 'HOS-4054: conversión preparada y aplicada por el equipo con ACCOMMODATION_CONVERT (capacidad del actor), sin pasos 5 a 7 sobre el sujeto; al aplicar, el servicio exige que el plan del dueño cubra unidades (CONVERSION_PLAN_REQUIRED).'
    },
    'accommodation/admin/create.ts': { operation: 'CREATE' },
    'accommodation/admin/moderate.ts': {
        exempt: 'ACC:12 (moderar): capacidad del actor, sin pasos 5 a 7 sobre el sujeto (V5.md §3.2 regla 3); la construyó V6.5 con `LISTING_MODERATE`.'
    },
    'accommodation/admin/patch.ts': { operation: 'EDIT' },
    'accommodation/admin/purge.ts': { operation: 'DELETE' },
    'accommodation/admin/removeFaq.ts': { operation: 'EDIT' },
    'accommodation/admin/removeMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/reorderFaqs.ts': { operation: 'EDIT' },
    'accommodation/admin/reorderMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/restoreMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/setFeaturedMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/units/commonAreas.ts': { operation: 'EDIT' },
    'accommodation/admin/units/unitGroups.ts': { operation: 'EDIT' },
    'accommodation/admin/units/unitMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/units/unitOccupancy.ts': { operation: 'EDIT' },
    'accommodation/admin/units/units.ts': { operation: 'EDIT' },
    'accommodation/admin/update.ts': { operation: 'EDIT' },
    'accommodation/admin/updateFaq.ts': { operation: 'EDIT' },
    'accommodation/admin/updateMedia.ts': { operation: 'EDIT' },
    'accommodation/admin/videoModeration.ts': {
        exempt: 'HOS-2033: revision del video propio por LISTING_MODERATE (capacidad del actor, como moderate.ts); la cola no es una escritura sobre una ficha concreta.'
    },
    'accommodation/admin/verify.ts': {
        exempt: 'Verificación (insignia) del admin: no es contenido del dueño ni una de las 25 acciones (hueco H-11 de notas).'
    },
    'accommodation/protected/addFaq.ts': { operation: 'EDIT' },
    'accommodation/protected/addFeaturedMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/addMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/addOccupancy.ts': { operation: 'EDIT' },
    'accommodation/protected/batchOccupancy.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarConnectGoogle.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarConnectIcal.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarDisconnect.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarExport.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarGoogleSelectCalendar.ts': { operation: 'EDIT' },
    'accommodation/protected/calendarSync.ts': { operation: 'EDIT' },
    'accommodation/protected/compare.ts': {
        exempt: 'Comparador del turista (POST de lectura); su gate es AC:V5:28 (V5.13).'
    },
    'accommodation/protected/create.ts': { operation: 'CREATE' },
    'accommodation/protected/createDraft.ts': { operation: 'CREATE' },
    'accommodation/protected/import-from-url.ts': {
        exempt: 'Importación por IA desde una URL: el gate V5.12 ai_accommodation_import permite a usuarios con entitlement; usuarios realmente nuevos pasan el precheck de trial, historial de subscription, publicación y el cap de cinco usos/24 h. Devuelve un borrador y no persiste fichas.'
    },
    'accommodation/protected/patch.ts': { operation: 'EDIT' },
    'accommodation/protected/publish.ts': { operation: 'PUBLISH' },
    'accommodation/protected/reactivate.ts': { operation: 'REACTIVATE' },
    'accommodation/protected/purge.ts': { operation: 'DELETE' },
    'accommodation/protected/reportFixed.ts': {
        exempt: 'Aviso del dueño de que corrigió un pedido de arreglo (fila 30, V8a.1b): no es contenido, publicación ni borrado; se autoriza por propiedad.'
    },
    'accommodation/protected/removeFaq.ts': { operation: 'EDIT' },
    'accommodation/protected/removeMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/removeOccupancy.ts': { operation: 'EDIT' },
    'accommodation/protected/reorderFaqs.ts': { operation: 'EDIT' },
    'accommodation/protected/reorderMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/setFeaturedMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/units/calendarConnectIcal.ts': { operation: 'EDIT' },
    'accommodation/protected/units/calendarExport.ts': { operation: 'EDIT' },
    'accommodation/protected/units/calendarGoogle.ts': { operation: 'EDIT' },
    'accommodation/protected/units/calendarSync.ts': { operation: 'EDIT' },
    'accommodation/protected/units/commonAreas.ts': { operation: 'EDIT' },
    'accommodation/protected/units/conversion.ts': {
        exempt: 'HOS-4054: pedido, aceptación y rechazo de una conversión por el dueño: no cambian la ficha, se autorizan por propiedad (READ_OWN); el plan se exige al aplicarla.'
    },
    'accommodation/protected/units/deleteUnits.ts': { operation: 'EDIT' },
    'accommodation/protected/units/family.ts': { operation: 'EDIT' },
    'accommodation/protected/units/occupancyBatch.ts': { operation: 'EDIT' },
    'accommodation/protected/units/unitGroupMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/units/unitGroups.ts': { operation: 'EDIT' },
    'accommodation/protected/units/units.ts': { operation: 'EDIT' },
    'accommodation/protected/units/visibility.ts': { operation: 'EDIT' },
    'accommodation/protected/unpublish.ts': { operation: 'UNPUBLISH' },
    'accommodation/protected/update.ts': { operation: 'EDIT' },
    'accommodation/protected/updateFaq.ts': { operation: 'EDIT' },
    'accommodation/protected/videoUploads.ts': { operation: 'EDIT' },
    'accommodation/protected/updateMedia.ts': { operation: 'EDIT' },
    'accommodation/protected/updateOccupancyEvent.ts': { operation: 'EDIT' },
    'accommodation/reviews/admin/delete.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'accommodation/reviews/admin/hardDelete.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'accommodation/reviews/admin/moderateReply.ts': {
        exempt: 'Moderación de la respuesta del anfitrión (HOS-2199): capacidad del actor con ACCOMMODATION_REVIEW_MODERATE, igual que moderate.ts; sin pasos 5 a 7 sobre el sujeto.'
    },
    'accommodation/reviews/admin/moderate.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'accommodation/reviews/admin/restore.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'accommodation/reviews/admin/update.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'accommodation/reviews/protected/reply.ts': { operation: 'EDIT' },
    'accommodation/reviews/protected/create.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'experience/admin/addFaq.ts': { operation: 'EDIT' },
    'experience/admin/addFeaturedMedia.ts': { operation: 'EDIT' },
    'experience/admin/addMedia.ts': { operation: 'EDIT' },
    'experience/admin/assignOwner.ts': {
        exempt: 'Fija el dueño: no es ACC:15 ni una de las 25 acciones (hueco H-11 de notas).'
    },
    'experience/admin/batch.ts': {
        exempt: 'Lectura por lote (POST que lee por ids, exige *_VIEW_ALL): no escribe.'
    },
    'experience/admin/create.ts': { operation: 'CREATE' },
    'experience/admin/departures.ts': {
        exempt: 'HOS-1040: cancelación de una salida por el staff con EXPERIENCE_EDIT_ALL (capacidad del actor), sin pasos 5 a 7 sobre el sujeto.'
    },
    'experience/admin/moderate.ts': {
        exempt: 'ACC:12 (moderar): capacidad del actor, sin pasos 5 a 7 sobre el sujeto (V5.md §3.2 regla 3); la construyó V6.5 con `LISTING_MODERATE`.'
    },
    'experience/admin/patch.ts': { operation: 'EDIT' },
    'experience/admin/purge.ts': { operation: 'DELETE' },
    'experience/admin/removeFaq.ts': { operation: 'EDIT' },
    'experience/admin/removeMedia.ts': { operation: 'EDIT' },
    'experience/admin/reorderFaqs.ts': { operation: 'EDIT' },
    'experience/admin/reorderMedia.ts': { operation: 'EDIT' },
    'experience/admin/setFeaturedMedia.ts': { operation: 'EDIT' },
    'experience/admin/update.ts': { operation: 'EDIT' },
    'experience/admin/updateFaq.ts': { operation: 'EDIT' },
    'experience/admin/updateMedia.ts': { operation: 'EDIT' },
    'experience/admin/verify.ts': {
        exempt: 'HOS-3048: verificación (insignia) del admin, como accommodation/admin/verify.ts: no es contenido del dueño ni una de las 25 acciones (hueco H-11 de notas).'
    },
    'experience/admin/videoModeration.ts': {
        exempt: 'HOS-3066: revision del video propio por LISTING_MODERATE (capacidad del actor, como moderate.ts y el de alojamiento); la cola no es una escritura sobre una ficha concreta.'
    },
    'experience/protected/compare.ts': {
        exempt: 'Comparador del turista (POST de lectura, HOS-3128); mismo gate que el de alojamiento (can_compare_accommodations + max_compare_items).'
    },
    'experience/protected/addFaq.ts': { operation: 'EDIT' },
    'experience/protected/addFeaturedMedia.ts': { operation: 'EDIT' },
    'experience/protected/addMedia.ts': { operation: 'EDIT' },
    'experience/protected/certificates.ts': { operation: 'EDIT' },
    'experience/protected/create.ts': { operation: 'CREATE' },
    // HOS-1040: the three owner actions on departure reservations (EDIT with the `delete` intent, no plan key).
    'experience/protected/reservations.ts': { operation: 'EDIT' },
    'experience/protected/departures.ts': {
        exempt: 'HOS-1040: separate owner-scoped records, with an effective-set entitlement and quota for create/reactivation; cancel and delete remain available.'
    },
    'experience/protected/createPromotion.ts': { operation: 'EDIT' },
    'experience/protected/deletePromotion.ts': { operation: 'EDIT' },
    'experience/protected/patchPromotion.ts': { operation: 'EDIT' },
    'experience/protected/putPromotion.ts': { operation: 'EDIT' },
    'experience/protected/createReview.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'experience/protected/publish.ts': { operation: 'PUBLISH' },
    'experience/protected/reactivate.ts': { operation: 'REACTIVATE' },
    'experience/protected/purge.ts': { operation: 'DELETE' },
    'experience/protected/reviewReply.ts': { operation: 'EDIT' },
    'experience/protected/reportFixed.ts': {
        exempt: 'Aviso del dueño de que corrigió un pedido de arreglo (fila 30, V8a.1b): no es contenido, publicación ni borrado; se autoriza por propiedad.'
    },
    'experience/protected/patch.ts': { operation: 'EDIT' },
    'experience/protected/unpublish.ts': { operation: 'UNPUBLISH' },
    'experience/protected/removeFaq.ts': { operation: 'EDIT' },
    'experience/protected/removeMedia.ts': { operation: 'EDIT' },
    'experience/protected/reorderFaqs.ts': { operation: 'EDIT' },
    'experience/protected/reorderMedia.ts': { operation: 'EDIT' },
    'experience/protected/setFeaturedMedia.ts': { operation: 'EDIT' },
    'experience/protected/updateFaq.ts': { operation: 'EDIT' },
    'experience/protected/updateMedia.ts': { operation: 'EDIT' },
    'experience/protected/videoUploads.ts': { operation: 'EDIT' },
    'experience/reviews/admin/delete.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'experience/reviews/admin/moderate.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'experience/reviews/admin/update.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'venue/admin/addFaq.ts': { operation: 'EDIT' },
    'venue/admin/addFeaturedMedia.ts': { operation: 'EDIT' },
    'venue/admin/addMedia.ts': { operation: 'EDIT' },
    'venue/admin/assignOwner.ts': {
        exempt: 'Fija el dueño: no es ACC:15 ni una de las 25 acciones (hueco H-11 de notas).'
    },
    'venue/admin/batch.ts': {
        exempt: 'Lectura por lote (POST que lee por ids, exige *_VIEW_ALL): no escribe.'
    },
    'venue/admin/create.ts': { operation: 'CREATE' },
    'venue/admin/moderate.ts': {
        exempt: 'ACC:12 (moderar): capacidad del actor, sin pasos 5 a 7 sobre el sujeto (V5.md §3.2 regla 3); la construyó V6.5 con `LISTING_MODERATE`.'
    },
    'venue/admin/changeBusinessLines.ts': { operation: 'EDIT' },
    'venue/admin/patch.ts': { operation: 'EDIT' },
    'venue/admin/purge.ts': { operation: 'DELETE' },
    'venue/admin/removeFaq.ts': { operation: 'EDIT' },
    'venue/admin/removeMedia.ts': { operation: 'EDIT' },
    'venue/admin/reorderFaqs.ts': { operation: 'EDIT' },
    'venue/admin/reorderMedia.ts': { operation: 'EDIT' },
    'venue/admin/setFeaturedMedia.ts': { operation: 'EDIT' },
    'venue/admin/update.ts': { operation: 'EDIT' },
    'venue/admin/updateFaq.ts': { operation: 'EDIT' },
    'venue/admin/updateMedia.ts': { operation: 'EDIT' },
    'venue/admin/verify.ts': {
        exempt: 'HOS-3048: verificación (insignia) del admin, como accommodation/admin/verify.ts: no es contenido del dueño ni una de las 25 acciones (hueco H-11 de notas).'
    },
    'venue/admin/videoModeration.ts': {
        exempt: 'HOS-3066: revision del video propio por LISTING_MODERATE (capacidad del actor, como moderate.ts y el de alojamiento); la cola no es una escritura sobre una ficha concreta.'
    },
    'venue/protected/compare.ts': {
        exempt: 'Comparador del turista (POST de lectura, HOS-3128); mismo gate que el de alojamiento (can_compare_accommodations + max_compare_items).'
    },
    'venue/protected/addFaq.ts': { operation: 'EDIT' },
    'venue/protected/addFeaturedMedia.ts': { operation: 'EDIT' },
    'venue/protected/addMedia.ts': { operation: 'EDIT' },
    'venue/protected/reviewReply.ts': { operation: 'EDIT' },
    'venue/protected/create.ts': { operation: 'CREATE' },
    'venue/protected/createReview.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'venue/protected/createPromotion.ts': { operation: 'EDIT' },
    'venue/protected/deletePromotion.ts': { operation: 'EDIT' },
    'venue/protected/patchPromotion.ts': { operation: 'EDIT' },
    'venue/protected/publish.ts': { operation: 'PUBLISH' },
    'venue/protected/reactivate.ts': { operation: 'REACTIVATE' },
    'venue/protected/purge.ts': { operation: 'DELETE' },
    'venue/protected/reportFixed.ts': {
        exempt: 'Aviso del dueño de que corrigió un pedido de arreglo (fila 30, V8a.1b): no es contenido, publicación ni borrado; se autoriza por propiedad.'
    },
    'venue/protected/deleteMenuFile.ts': { operation: 'EDIT' },
    'venue/protected/unpublish.ts': { operation: 'UNPUBLISH' },
    'venue/protected/patch.ts': { operation: 'EDIT' },
    'venue/protected/putDailySpecials.ts': { operation: 'EDIT' },
    'venue/protected/putEvents.ts': { operation: 'EDIT' },
    'venue/protected/suspendEvent.ts': { operation: 'EDIT' },
    'venue/protected/resumeEvent.ts': { operation: 'EDIT' },
    // HOS-2275: the capacity write (needs venue_reservations) and the five owner transitions (EDIT with the `delete` intent, no plan key).
    'venue/protected/putReservationSettings.ts': { operation: 'EDIT' },
    'venue/protected/reservationTransitions.ts': { operation: 'EDIT' },
    // HOS-2278: the birthday benefit writes (PUT and DELETE, both EDIT with the `write` intent of the `birthday` section, which needs venue_group_reservations). The read sibling carries no write method.
    'venue/protected/putBirthdayBenefit.ts': { operation: 'EDIT' },
    'venue/protected/deleteBirthdayBenefit.ts': { operation: 'EDIT' },
    'venue/protected/putMenu.ts': { operation: 'EDIT' },
    'venue/protected/proposeMenuTranslation.ts': { operation: 'EDIT' },
    'venue/protected/putPromotion.ts': { operation: 'EDIT' },
    'venue/protected/removeFaq.ts': { operation: 'EDIT' },
    'venue/protected/removeMedia.ts': { operation: 'EDIT' },
    'venue/protected/reorderFaqs.ts': { operation: 'EDIT' },
    'venue/protected/reorderMedia.ts': { operation: 'EDIT' },
    'venue/protected/setFeaturedMedia.ts': { operation: 'EDIT' },
    'venue/protected/updateFaq.ts': { operation: 'EDIT' },
    'venue/protected/updateMedia.ts': { operation: 'EDIT' },
    'venue/protected/uploadMenuFile.ts': { operation: 'EDIT' },
    'venue/protected/videoUploads.ts': { operation: 'EDIT' },
    'venue/protected/uploadMenuItemPhoto.ts': { operation: 'EDIT' },
    'venue/reviews/admin/delete.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'venue/reviews/admin/moderate.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    },
    'venue/reviews/admin/update.ts': {
        exempt: 'Reseña del turista: WRITE_ABOUT_LISTING, el paso 4 ya lo resuelve el servicio (V5.2, AC:V5:25); su gate de plan (write_reviews) es AC:V5:28 (V5.13). No es escritura del dueño sobre su ficha.'
    }
};
