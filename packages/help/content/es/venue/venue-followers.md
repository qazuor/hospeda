---
id: venue-followers
title: "Ver cuánta gente sigue tu comercio y pide avisos de tus eventos"
summary: "Qué es seguir un comercio y el botón «Avisame» de cada evento, qué número ves en tu agenda, qué datos no ves nunca y qué pasa si tu plan deja de incluir los avisos."
audiences:
  - venue
verticals:
  - venue
keywords:
  - "seguidores"
  - "seguir un comercio"
  - "seguir un local"
  - "boton seguir"
  - "avisame"
  - "avisos de eventos"
  - "recordatorio de evento"
  - "cuanta gente me sigue"
  - "contador de seguidores"
destinations:
  - kind: ownEditorSection
    vertical: venue
    section: venueEvents
    label: "Agenda de tu comercio"
  - kind: ownerListings
    vertical: venue
    label: "Mi comercio"
  - kind: plans
    vertical: venue
    label: "Planes para comercios"
public: false
related:
  - venue-guest-list
  - change-plan
  - free-trial
covers:
  - "entitlement:venue_event_notifications"
  - "file:apps/web/src/components/venue/VenueFollowersCard.client.tsx"
  - "file:apps/web/src/components/venue/VenueFollowButton.client.tsx"
  - "file:apps/web/src/components/venue/VenueEventNotifyButton.client.tsx"
entryFor: []
reviewedAt: "2026-12-23"
---

## Qué podés hacer

Dejar que tus clientes te sigan y que pidan un aviso de cada evento de tu agenda, y ver cuánta gente lo hizo. Es una función de tu plan: si la tenés, tu ficha muestra el botón «Seguir» arriba y el botón «Avisame» en cada evento.

- **Seguir:** quien sigue tu comercio recibe un aviso por email cuando sumás eventos nuevos.
- **Avisame:** quien lo toca en un evento recibe un recordatorio de ese evento y un aviso si cambia. En un evento semanal, el recordatorio es uno solo, para la próxima fecha; después el botón vuelve a quedar en «Avisame».

Las dos cosas son independientes: alguien puede pedir el aviso de un evento sin seguir el comercio. Cuando lo hace, la ficha le pregunta si también quiere seguirte, y puede decir que no.

## Cómo se hace

1. Entrá a {{link:section:venue:eventos|la agenda de tu comercio}}.
2. Arriba de la agenda está la tarjeta «Seguidores».
3. Mirá los dos números exactos: cuántas personas siguen tu comercio y cuántas pidieron aviso de algún evento.

## Qué esperar

- Los números son exactos y se actualizan cada vez que abrís la página.
- Quien pide un aviso ve en la ficha para qué fecha es, por ejemplo «Te avisamos para el jueves 30/12».
- Si en un evento semanal ya pasó la hora de envío del recordatorio de esta semana, o falta muy poco, el aviso se guarda para la semana siguiente. En un evento de una sola fecha el botón no se ofrece: en su lugar dice «Es muy tarde para recordártelo».
- Para seguirte o pedir un aviso hay que tener una cuenta con el email verificado. Seguir no cuesta nada.
- Cada persona puede dejar de seguir o cancelar un aviso cuando quiera, desde tu ficha o desde su cuenta.
- Vos no podés seguir tu propio comercio.
- Si guardás la agenda sin cambios, los avisos de tus eventos se conservan. Si borrás un evento, quienes pidieron aviso de ese evento no reciben ninguna notificación: para avisar, usá «Suspender» en lugar de borrar.

## Qué NO esperar

- Ver quién te sigue: nunca se muestran nombres, emails ni teléfonos, solo la cantidad.
- Que el botón aparezca en tu ficha sin la función: sin ella, la ficha no muestra «Seguir» ni «Avisame».
- Que el aviso salga solo porque alguien te sigue: los avisos salen únicamente mientras tu plan incluya la función.

## Problemas comunes

### La tarjeta «Seguidores» aparece con un candado {#bloqueada}

Tu plan actual no incluye los avisos a seguidores. Mirá {{link:plans:venue|los planes para comercios}} o {{article:change-plan|cómo cambiar de plan}}. Si estás en la {{article:free-trial|prueba gratis}} y todavía no publicaste, se habilita cuando publiques tu ficha.

### Bajé de plan y mis seguidores desaparecieron {#baja-de-plan}

No desaparecieron. Quienes te seguían o pidieron un aviso conservan su registro, pero mientras tu plan no incluya la función no sale ningún aviso, tu ficha deja de mostrar los botones y ellos ven tu comercio «En pausa» en su cuenta. Si volvés a un plan que la incluye, todo se reactiva sin que ellos hagan nada.

### El número no coincide con lo que esperaba {#numero}

La tarjeta cuenta personas distintas, no toques. Alguien que sigue tu comercio y además pidió aviso de tres eventos cuenta una vez como seguidor y una vez entre quienes pidieron aviso.
