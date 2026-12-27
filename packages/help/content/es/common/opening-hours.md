---
id: opening-hours
title: "Horarios de atención y salidas programadas"
summary: "Cómo cargar los horarios semanales de tu comercio o experiencia y anunciar las próximas salidas de una experiencia."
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
  - "salidas programadas"
  - "agregar salida"
  - "tope de salidas"
destinations:
  - kind: ownEditorSection
    vertical: venue
    section: openingHours
    label: "Horarios"
  - kind: ownEditorSection
    vertical: experience
    section: openingHours
    label: "Horarios"
  - kind: ownEditorSection
    vertical: experience
    section: departures
    label: "Salidas programadas"
public: false
related:
  - listing-basic-info
  - publish-requirements
  - ai-assistants
covers:
  - "file:apps/web/src/components/listing/editor/OpeningHoursSection.client.tsx"
  - "file:packages/schemas/src/common/opening-hours.schema.ts"
  - "file:apps/web/src/components/experience/ExperienceDeparturesEditor.client.tsx"
  - "file:packages/service-core/src/services/experience/experience-departure.service.ts"
  - "file:packages/seed/src/data-migrations/0233-hos-1040-experience-departures-grant.ts"
  - "entitlement:manage_experience_departures"
  - "limit:max_experience_departures"
entryFor:
  - "section:venue.horarios"
  - "section:experience.horarios"
  - "section:experience.salidas"
reviewedAt: "2026-12-27"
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

- Horarios de atención especiales para una fecha o un feriado: los horarios se repiten todas las semanas. Si querés anunciar una fecha concreta para una experiencia, usá «Salidas programadas».
- Horarios para un alojamiento: esta sección existe solo en comercios y experiencias.
- El cartel «Abierto ahora» en las experiencias: se muestra solo en los comercios.

## Problemas comunes

### ¿Cómo anuncio una salida para una fecha concreta? {#salidas-programadas}

A diferencia de «Horarios», que se repite cada semana, cada salida tiene su propia fecha y hora. Para anunciar una salida, abrí {{link:section:experience:salidas|Salidas programadas}} en el editor de tu experiencia.

Tocá «Agregar salida» y elegí la fecha y la hora de Argentina. Si querés, indicá una capacidad informativa o agregá una nota privada. La nota no aparece en la ficha pública.

Tocá «Guardar salida». Si la experiencia está publicada, la salida se muestra en «Próximas salidas». Si se llena, podés marcarla como «Completa»; si no se realiza, usá «Cancelar salida» para que deje de mostrarse. Cuando pasa la fecha, la salida figura como «Realizada» y ya no se puede cancelar.

La agenda es informativa: no recibe reservas ni descuenta lugares automáticamente.

### Cuántas salidas podés programar {#tope-de-salidas}

En {{link:plans:experience|la comparación de planes para experiencias}}, buscá «Salidas programadas» y «Salidas futuras de experiencias». Ahí vas a ver qué plan no incluye la función, cuál tiene un tope y cuál permite programar salidas sin límite. Si tu plan no la incluye, podés sumarla con el complemento «Salidas con cupo» desde Mi cuenta, en Complementos.

Si tu plan incluye la función, el tope de salidas futuras es: {{limit:max_experience_departures:experience}}. Se comparte entre todas tus experiencias, no se aplica por ficha. Las salidas futuras marcadas como «Programada» o «Completa» cuentan; las pasadas, canceladas o eliminadas no. Si llegás al tope, podés esperar a que pase una salida, cancelar una que no se vaya a realizar, sumar el complemento «Salidas extra» o cambiar de plan.

### Dice que la hora de cierre no puede ser igual a la de apertura {#horas-iguales}

Un turno con la misma hora de apertura y de cierre no se acepta. Revisá las dos horas de ese turno.

### Dice «Marcá el día como cerrado o cargá al menos un turno» {#dia-sin-turno}

Un día marcado como abierto necesita al menos un turno. Cargá uno o pasalo a «Cerrado».

### No puedo publicar mi comercio {#no-publica}

Revisá que al menos un día esté abierto y tenga un turno cargado.
