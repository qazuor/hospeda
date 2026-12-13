---
id: accommodation-basic-info
title: "Nombre, tipo y descripción de tu alojamiento"
summary: "Cómo cambiar el nombre, el tipo y las descripciones de tu alojamiento, qué pasa con la dirección web al renombrarlo y cómo funciona «Mejorar con IA»."
audiences:
  - host
verticals:
  - accommodation
keywords:
  - "cambiar el nombre de mi alojamiento"
  - "cambio el nombre de mi alojamiento"
  - "cambiar nombre alojamiento"
  - "nombre de mi alojamiento"
  - "cambiar la descripcion de mi alojamiento"
  - "cambio la descripcion de mi alojamiento"
  - "editar descripcion"
  - "descripcion corta"
  - "tipo de alojamiento"
  - "informacion basica"
  - "mejorar con ia"
  - "mejorar texto"
  - "direccion web"
  - "verificado"
destinations:
  - kind: ownEditorSection
    vertical: accommodation
    section: basicInfo
    label: "Información básica"
  - kind: ownerListings
    vertical: accommodation
    label: "Mis alojamientos"
public: false
related:
  - listing-basic-info
  - publish-requirements
  - photos
covers:
  - "entitlement:ai_text_improve"
  - "entitlement:can_use_rich_description"
  - "entitlement:has_verification_badge"
  - "limit:max_ai_text_improve_per_month"
  - "file:apps/web/src/components/host/editor/BasicInfoSection.client.tsx"
  - "file:apps/web/src/lib/listing-slug-refresh.ts"
entryFor:
  - "section:accommodation.datos"
reviewedAt: "2026-12-09"
---

## Qué podés hacer

Cambiar el nombre, el tipo y las descripciones de tu alojamiento en {{link:section:accommodation:datos|Información básica}}, y pedirle a «Mejorar con IA» una versión mejorada de tus textos.

## Cómo se hace

1. Entrá a {{link:list:accommodation|Mis alojamientos}} y tocá «Editar» en la tarjeta del alojamiento.
2. Abrí «Información básica».
3. Cambiá el «Nombre», el «Tipo», la «Descripción corta» o la «Descripción».
4. Si querés ayuda con un texto, tocá «Mejorar con IA» debajo del campo. Leé la sugerencia y tocá «Aceptar» para usarla o «Descartar» para dejar tu texto.
5. Si el alojamiento ya está publicado y cambiaste el nombre o el tipo, decidí si tildás «Cambiar igual la dirección web para que siga estos cambios».
6. Tocá «Guardar cambios».

## Qué esperar

- Si un campo no cumple lo que pide el formulario, te lo marca antes de guardar. Para publicar, el alojamiento tiene que cumplir {{article:publish-requirements|los requisitos de publicación}}.
- Con el alojamiento publicado, la dirección web se mantiene aunque cambies el nombre o el tipo, salvo que tildes la casilla. Cambiarla puede afectar cómo aparece hoy en Google y los enlaces que ya compartiste.
- Mientras es borrador, la dirección web sigue al nombre.
- La descripción con formato (negritas, listas, títulos) depende de tu plan. Sin ella, la descripción se escribe como texto simple.
- «Mejorar con IA» depende de tu plan y tiene un cupo mensual. Nada cambia hasta que tocás «Aceptar» y después «Guardar cambios».

## Qué NO esperar

- Marcar tu alojamiento como verificado: la insignia «Verificado» la pone el equipo de Hospeda, y se muestra solo si tu plan la incluye.
- Que un asistente de IA cambie el nombre o el tipo: eso se hace en este editor.
- Que «Mejorar con IA» guarde solo: siempre elegís si usás la sugerencia.

## Problemas comunes

### No veo «Mejorar con IA» {#sin-mejorar-con-ia}

Tu plan no lo incluye. Mirá {{article:change-plan|cómo cambiar tu plan}}. Si el botón está pero no responde, escribí algo en el campo primero: con el campo vacío no se puede mejorar.

### Dice que alcancé el límite mensual {#limite-mensual}

Usaste el cupo de mejoras del mes. Se renueva al empezar el mes siguiente, o podés cambiar de plan.

### Cambié el nombre y la dirección web sigue igual {#direccion-web}

Es lo esperado en un alojamiento publicado. Para que cambie, editá de nuevo y tildá «Cambiar igual la dirección web para que siga estos cambios» antes de guardar.
