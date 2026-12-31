---
id: experience-departures
title: "Salidas programadas, cupo y reservas"
summary: "Cómo anunciar las salidas de una experiencia, cargar guías y la temporada, repetirlas y recibir pedidos de lugar."
audiences:
  - experience
verticals:
  - experience
keywords:
  - "salidas programadas"
  - "agregar salida"
  - "tope de salidas"
  - "reservas de salidas"
  - "pedir lugar"
  - "cupo"
  - "guias"
  - "repetir semanalmente"
destinations:
  - kind: ownEditorSection
    vertical: experience
    section: departures
    label: "Salidas programadas"
  - kind: plans
    vertical: experience
    label: "Planes para experiencias"
public: false
related:
  - opening-hours
  - listing-basic-info
  - publish-requirements
covers:
  - "file:apps/web/src/components/experience/ExperienceDeparturesEditor.client.tsx"
  - "file:apps/web/src/components/experience/ExperienceBookingSettings.client.tsx"
  - "file:apps/web/src/components/experience/ExperienceGuidesManager.client.tsx"
  - "file:apps/web/src/components/experience/ExperienceReservationsPanel.client.tsx"
  - "file:packages/service-core/src/services/experience/experience-departure.service.ts"
  - "file:packages/seed/src/data-migrations/0233-hos-1040-experience-departures-grant.ts"
  - "entitlement:manage_experience_departures"
  - "limit:max_experience_departures"
entryFor:
  - "section:experience.salidas"
  - "page:mi-cuenta/comercio/guias"
reviewedAt: "2026-12-31"
---

## Qué podés hacer

Anunciar las próximas salidas de tu experiencia con fecha, hora, cupo y guía, declarar tu temporada y recibir pedidos de lugar sin cobro.

## Cómo se hace

1. Entrá a «Mis experiencias», tocá «Editar» y abrí {{link:section:experience:salidas|Salidas programadas}}.
2. Tocá «Agregar salida» y completá la fecha y la hora.
3. Si querés recibir pedidos, activá «Recibir reservas».

Los horarios semanales se cargan aparte: mirá {{article:opening-hours|horarios de atención}}.

## Qué esperar

- La ficha muestra las próximas salidas, el cupo que queda y el guía.
- Una salida sin cupo cargado no muestra contador ni pasa sola a «Completa».

## Qué NO esperar

- Cobros ni señas: cada pedido es una solicitud sin pago.
- Salidas que se creen solas: «Repetir semanalmente» las crea una sola vez.

## Problemas comunes

### ¿Cómo anuncio una salida para una fecha concreta? {#salidas-programadas}

A diferencia de los horarios, que se repiten cada semana, cada salida tiene su propia fecha y hora. Para anunciar una salida, abrí {{link:section:experience:salidas|Salidas programadas}} en el editor de tu experiencia.

Tocá «Agregar salida» y elegí la fecha y la hora de Argentina. Si querés, indicá el cupo, elegí un guía o agregá una nota privada. La nota no aparece en la ficha pública.

Tocá «Guardar salida». Si la experiencia está publicada, la salida se muestra en «Próximas salidas». Si se llena, podés marcarla como «Completa»; si no se realiza, usá «Cancelar salida» para que deje de mostrarse. Cuando pasa la fecha, la salida figura como «Realizada» y ya no se puede cancelar.

Una salida que ya pasó queda casi en solo lectura: podés cambiar las notas y el guía, repetirla o eliminarla, pero no cancelarla ni cambiar su fecha o su cupo.

### Cómo recibo pedidos de lugar {#recibir-reservas}

En {{link:section:experience:salidas|Salidas programadas}}, activá «Recibir reservas». Desde entonces la ficha muestra «Pedir lugar» en cada salida con lugar. El viajero pide de 1 a 50 lugares. No se cobra nada: es una solicitud.

Cada pedido te llega por email y lo resolvés desde «Ver reservas»: «Confirmar» o «Rechazar», con un motivo opcional. Solo las reservas confirmadas descuentan cupo, y al llenarse la salida pasa sola a «Completa». Si no respondés, el pedido vence a las 24 horas, o una hora antes de la salida.

Con cupo cargado, la ficha muestra cuántos lugares quedan. No podés bajar el cupo por debajo de los lugares confirmados. Al cancelar una salida se cancelan sus reservas y se le avisa a cada viajero.

### Cómo cargo mis guías {#guias}

Entrá a {{link:page:listingGuides|Tu equipo de guías}}, o tocá «Administrar guías» en la sección de salidas. Cargá el nombre, al menos un idioma y, si querés, una foto. Después elegí el guía en cada salida. Si eliminás un guía, sus salidas quedan sin guía.

### Cómo declaro la temporada {#temporada}

En «Reservas y temporada», elegí el día y el mes de inicio y de fin. Se repite cada año y puede cruzar el año. La ficha la muestra y, fuera de temporada, avisa cuándo vuelve. La temporada no bloquea cargar salidas.

### Cómo repito una salida cada semana {#repetir}

En la salida, tocá «Repetir semanalmente» y elegí hasta qué fecha, hasta un año por delante. Se copian el cupo, el guía y la nota, no las reservas. Sirve también con una salida pasada: se crean solo las semanas que vienen. Se crean las que entren en el tope de tu plan y se te informa cuántas quedaron afuera.

### Cuántas salidas podés programar {#tope-de-salidas}

En {{link:plans:experience|la comparación de planes para experiencias}}, buscá «Salidas programadas» y «Salidas futuras de experiencias». Ahí vas a ver qué plan no incluye la función, cuál tiene un tope y cuál permite programar salidas sin límite. Si tu plan no la incluye, podés sumarla con el complemento «Salidas con cupo» desde Mi cuenta, en Complementos.

Si tu plan incluye la función, el tope de salidas futuras es: {{limit:max_experience_departures:experience}}. Se comparte entre todas tus experiencias, no se aplica por ficha. Las salidas futuras marcadas como «Programada» o «Completa» cuentan; las pasadas, canceladas o eliminadas no. Si llegás al tope, podés esperar a que pase una salida, cancelar una que no se vaya a realizar, sumar el complemento «Salidas extra» o cambiar de plan.
