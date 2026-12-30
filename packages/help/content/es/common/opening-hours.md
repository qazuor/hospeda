---
id: opening-hours
title: "Horarios de atención"
summary: "Cómo cargar los horarios semanales de tu comercio o experiencia."
audiences:
  - venue
  - experience
verticals:
  - venue
  - experience
keywords:
  - "horarios"
  - "horario"
  - "horarios de atencion"
  - "cargar horarios"
  - "cargo los horarios"
  - "cambiar horarios"
  - "cambio los horarios"
  - "horario de apertura"
  - "turno partido"
  - "abierto ahora"
  - "dias que abro"
  - "dias cerrado"
destinations:
  - kind: ownEditorSection
    vertical: venue
    section: openingHours
    label: "Horarios"
  - kind: ownEditorSection
    vertical: experience
    section: openingHours
    label: "Horarios"
public: false
related:
  - experience-departures
  - listing-basic-info
  - publish-requirements
  - ai-assistants
covers:
  - "file:apps/web/src/components/listing/editor/OpeningHoursSection.client.tsx"
  - "file:packages/schemas/src/common/opening-hours.schema.ts"
entryFor:
  - "section:venue.horarios"
  - "section:experience.horarios"
reviewedAt: "2026-12-30"
---

## Qué podés hacer

Cargar los días y horarios en que atendés, en {{link:section:venue:horarios|Horarios del comercio}} o {{link:section:experience:horarios|Horarios de la experiencia}}. Cada día puede tener uno o más turnos.

## Cómo se hace

1. Entrá a «Mis locales» o «Mis experiencias», tocá «Editar» en la tarjeta de tu comercio o experiencia y abrí «Horarios».
2. Los días sin horario cargado aparecen en «Cerrado». Pasá a «Abierto» los días en que atendés.
3. En cada día abierto, cargá la hora de apertura y la de cierre.
4. Si cortás al mediodía, tocá «Agregar franja» y cargá el segundo turno.
5. Para repetir el horario de un día en toda la semana, tocá «Copiar a todos los días».
6. Tocá «Guardar cambios».

## Qué esperar

- Si la hora de cierre es anterior a la de apertura, el turno termina después de la medianoche.
- Un comercio necesita al menos un día abierto con un turno para publicarse. En una experiencia los horarios son opcionales. Mirá {{article:publish-requirements|qué hace falta para publicar}}.
- En los comercios, los horarios alimentan el cartel «Abierto ahora» de la ficha y de las tarjetas del listado.
- Un asistente de IA conectado a tu cuenta también puede cargar tus horarios. Mirá {{article:ai-assistants|cómo conectar un asistente}}.

## Qué NO esperar

- Horarios de atención especiales para una fecha o un feriado: los horarios se repiten todas las semanas. Si querés anunciar una fecha concreta para una experiencia, usá «Salidas programadas». Mirá {{article:experience-departures|cómo anunciar salidas y recibir reservas}}.
- Horarios para un alojamiento: esta sección existe solo en comercios y experiencias.
- El cartel «Abierto ahora» en las experiencias: se muestra solo en los comercios.

## Problemas comunes

### Dice que la hora de cierre no puede ser igual a la de apertura {#horas-iguales}

Un turno con la misma hora de apertura y de cierre no se acepta. Revisá las dos horas de ese turno.

### Dice «Marcá el día como cerrado o cargá al menos un turno» {#dia-sin-turno}

Un día marcado como abierto necesita al menos un turno. Cargá uno o pasalo a «Cerrado».

### No puedo publicar mi comercio {#no-publica}

Revisá que al menos un día esté abierto y tenga un turno cargado.
