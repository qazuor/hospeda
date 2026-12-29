---
id: venue-guest-list
title: "Armar una lista de invitados para un evento nocturno"
summary: "Cómo abrir una lista de invitados en un evento de tu comercio, qué ves de cada persona anotada y qué pasa con el cupo, la asistencia y los datos."
audiences:
  - venue
verticals:
  - venue
keywords:
  - "lista de invitados"
  - "lista de nombres"
  - "anotar en la lista"
  - "anotarse en la lista"
  - "cupo de la lista"
  - "cupo del evento"
  - "acompanantes"
  - "exportar la lista"
  - "csv de la lista"
  - "no vino"
  - "marcar entrada"
  - "lista llena"
  - "lista cerrada"
  - "evento nocturno"
destinations:
  - kind: ownEditorSection
    vertical: venue
    section: venueEvents
    label: "Agenda de tu comercio"
  - kind: ownerListings
    vertical: venue
    label: "Mis locales"
  - kind: plans
    vertical: venue
    label: "Planes para comercios"
public: false
related:
  - change-plan
  - free-trial
  - listing-stats
  - venue-followers
covers:
  - "entitlement:venue_guest_list"
  - "limit:max_venue_guest_list_size"
  - "file:apps/web/src/components/venue/VenueGuestListManager.client.tsx"
  - "file:apps/web/src/components/venue/VenueGuestListEventCard.client.tsx"
  - "file:apps/web/src/components/venue/VenueGuestListTable.client.tsx"
  - "file:apps/web/src/components/venue/VenueGuestListSignup.client.tsx"
entryFor: []
reviewedAt: "2026-12-27"
---

## Qué podés hacer

Abrir una lista de invitados en un evento de tu agenda, para que tus clientes se anoten desde la ficha de tu comercio. Es una función de los comercios de noche: no está disponible para los que solo son gastronómicos.

Vos ves el nombre y cuántas personas van. Nunca ves el email de nadie.

## Cómo se hace

1. Guardá el evento en {{link:section:venue:eventos|la agenda de tu comercio}}. Solo los eventos ya guardados pueden tener lista.
2. En la misma página, abrí la pestaña «Lista de invitados» y activá la lista del evento.
3. Cargá el cupo en personas, cuántos minutos antes del comienzo se cierra la lista y el máximo de acompañantes por persona. Tocá «Guardar lista».
4. Cuando alguien se anota, aparece en la tabla de su fecha. En un evento semanal elegís la fecha que querés ver.
5. Desde el día del evento, marcá «Marcar entrada» a quien llega y «No vino» a quien no se presenta. Si hace falta, podés cancelar una reserva.
6. Para llevar la lista a la puerta, tocá «Exportar CSV».

## Qué esperar

- El cupo cuenta personas, no reservas: una persona con dos acompañantes ocupa tres lugares. En un evento semanal el cupo vale por cada fecha.
- La lista se cierra cuando se llena o a la hora que elegiste, lo que pase primero. También podés cerrarla a mano con «Lista abierta».
- Quien se anota queda confirmado al instante. No hay solicitudes para aprobar. Cuando vuelve a tu ficha, ve su código en lugar del formulario.
- La persona puede cancelar hasta dos horas antes del comienzo, y a vos te llega un aviso por email. Si cancelás vos, a ella le llega un aviso.
- Anotarse no cuesta nada y no pide pago ni seña. Para anotarse hay que tener una cuenta con el email verificado.
- Tu plan fija el cupo máximo que podés configurar: {{limit:max_venue_guest_list_size:venue}}. Se compara con el cupo que cargás, no con la cantidad de personas anotadas.
- La lista no descuenta lugares de tus reservas: tiene su propio cupo.
- El contador de ausencias de tu comercio es solo tuyo y es informativo: no bloquea a nadie ni cambia nada solo.
- Los nombres de las personas se borran noventa días después de la fecha del evento. Si exportás la lista, guardá el archivo por tu cuenta antes de ese plazo.

## Qué NO esperar

- Ver el email o el teléfono de quien se anota: nunca se muestran, ni en la tabla ni en el archivo exportado.
- Que el sistema marque ausencias solo: «No vino» lo marcás vos.
- Un código QR para la puerta: por ahora cada reserva tiene un código corto de texto.
- Que una lista siga abierta si tu plan deja de incluir la función: podés ver y exportar lo que ya se anotó y marcar asistencia, pero no abrir listas nuevas ni subir el cupo.

## Problemas comunes

### No veo la pestaña «Lista de invitados» {#sin-pestana}

Tu comercio no tiene el rubro de noche activado. Sumalo desde la configuración de tu ficha y la pestaña aparece en la agenda.

### La pestaña aparece con un candado {#bloqueada}

Tu plan no incluye la lista de invitados. Mirá {{link:plans:venue|los planes para comercios}} o {{article:change-plan|cómo cambiar de plan}}. Si estás en la {{article:free-trial|prueba gratis}} y todavía no publicaste, se habilita cuando publiques tu ficha.

### Dice que llegué al tope de mi plan al guardar {#tope}

El cupo que cargaste supera el máximo que permite tu plan. Bajá el cupo, sumá el complemento de lugares extra para tu lista desde la página de complementos, o cambiá de plan. El aviso te ofrece el complemento cuando está disponible para vos.

### Desactivé la lista y avisó a las personas {#desactivar}

Es lo esperado: al desactivar una lista se cancelan las reservas activas y cada persona recibe un email. No se puede deshacer.
