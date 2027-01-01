---
id: listing-basic-info
title: "Nombre, tipo y descripción de tu comercio o experiencia"
summary: "Cómo cambiar el nombre, la categoría, el resumen y las descripciones de tu comercio o experiencia, y qué pasa con la dirección web al renombrarlo."
audiences:
  - venue
  - experience
verticals:
  - venue
  - experience
keywords:
  - "nombre de mi comercio"
  - "nombre de mi local"
  - "nombre de mi experiencia"
  - "cambiar nombre comercio"
  - "cambiar nombre local"
  - "cambiar nombre experiencia"
  - "descripcion de mi comercio"
  - "descripcion de mi local"
  - "descripcion de mi experiencia"
  - "cambiar el nombre de mi ficha"
  - "cambiar la descripcion de mi ficha"
  - "cambiar la descripcion de mi comercio"
  - "cambiar la descripcion de mi local"
  - "cambiar la descripcion de mi experiencia"
  - "descripcion ampliada"
  - "rubros"
  - "categoria"
  - "verificado"
  - "insignia verificado"
destinations:
  - kind: ownEditorSection
    vertical: venue
    section: basicInfo
    label: "Información básica"
  - kind: ownEditorSection
    vertical: experience
    section: basicInfo
    label: "Información básica"
  - kind: ownerListings
    vertical: venue
    label: "Mis locales"
public: false
related:
  - accommodation-basic-info
  - opening-hours
  - photos
  - seo-google
covers:
  - "entitlement:has_verification_badge"
  - "file:apps/web/src/components/listing/editor/BasicInfoSection.client.tsx"
entryFor:
  - "section:venue.datos"
  - "section:experience.datos"
reviewedAt: "2027-01-01"
---

## Qué podés hacer

Cambiar el nombre, la categoría, el resumen y las descripciones de tu comercio en {{link:section:venue:datos|Información básica del comercio}} o de tu experiencia en {{link:section:experience:datos|Información básica de la experiencia}}.

## Cómo se hace

1. Entrá a {{link:list:venue|Mis locales}} o {{link:list:experience|Mis experiencias}} y tocá «Editar» en la tarjeta.
2. Abrí «Información básica».
3. Cambiá el nombre, la «Ciudad / Destino», la «Categoría», el «Resumen», la «Descripción» o, si tu plan lo incluye, la «Descripción ampliada».
4. En un comercio, elegí también sus «Rubros». Si su categoría admite uno solo, aparece como dato fijo y no hay nada que elegir.
5. En una experiencia, si se ofrece en más de una ciudad, sumá «Otros destinos donde se ofrece».
6. Si la ficha ya está publicada y cambiaste el nombre, decidí si tildás «Cambiar igual la dirección web para que siga este nuevo nombre».
7. Tocá «Guardar cambios».

## Qué esperar

- Con la ficha publicada, la dirección web se mantiene aunque cambies el nombre, salvo que tildes la casilla. Cambiarla puede afectar cómo aparece hoy en Google y los enlaces que ya compartiste.
- Mientras es borrador, la dirección web sigue al nombre.
- La «Descripción ampliada» admite formato (negritas, listas, títulos) solo en los planes que lo incluyen (mirá {{link:plans:venue|los planes para comercios}} o {{link:plans:experience|los planes para experiencias}}). Si tu plan no lo incluye, no aparece y la ficha muestra la «Descripción» como texto simple.
- Los «Rubros» existen solo en los comercios.
- El destino principal («Ciudad / Destino») es la base de la experiencia: define su página y el recorrido de navegación. La experiencia aparece además en el listado de cada destino adicional. Hay un máximo de destinos por experiencia, el principal incluido.
- Para cambiar solo el título o la descripción que puede mostrar Google, usá {{article:seo-google|Buscadores (Google)}}.

## Qué NO esperar

- Marcar tu comercio o experiencia como verificado: la insignia «Verificado» la pone el equipo de Hospeda, no se pide desde este editor, y se muestra al público solo si tu plan la incluye.
- «Mejorar con IA»: existe solo en el editor de alojamientos, como explica {{article:accommodation-basic-info|la guía de alojamientos}}.
- Que un asistente de IA cambie el nombre o la categoría: eso se hace en este editor.
- Que cambiar la categoría de una ficha publicada cambie la dirección web: la casilla aparece solo cuando cambiás el nombre.

## Problemas comunes

### Cambié el nombre y la dirección web sigue igual {#direccion-web}

Es lo esperado en una ficha publicada. Para que cambie, editá de nuevo y tildá «Cambiar igual la dirección web para que siga este nuevo nombre» antes de guardar.

### No puedo agregar otro destino {#sin-mas-destinos}

Una experiencia tiene un máximo de destinos, contando el principal. Quitá uno de «Otros destinos donde se ofrece» para sumar otro. Los comercios no tienen esta opción.

### No veo «Rubros» {#sin-rubros}

Los rubros son solo de los comercios: una experiencia no los tiene.
