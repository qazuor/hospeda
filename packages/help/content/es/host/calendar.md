---
id: calendar
title: "Bloquear fechas y conectar un calendario externo"
summary: "Cómo bloquear fechas de tu alojamiento y sincronizarlo con Google, Airbnb, Booking.com u otro calendario."
audiences:
  - host
verticals:
  - accommodation
keywords:
  - "calendario"
  - "disponibilidad"
  - "bloquear"
  - "bloqueo fechas"
  - "bloquear fechas"
  - "bloquear dias"
  - "fechas ocupadas"
  - "ocupado"
  - "sincronizar"
  - "google calendar"
  - "airbnb"
  - "booking"
  - "ical"
  - "reservas superpuestas"
destinations:
  - kind: ownEditorSection
    vertical: accommodation
    section: calendar
    label: "Calendario"
  - kind: plans
    vertical: accommodation
    label: "Planes para alojamientos"
public: false
related:
  - change-plan
  - publish-requirements
  - inquiries
covers:
  - "page:planes/anfitriones"
  - "entitlement:can_use_calendar"
  - "entitlement:can_sync_external_calendar"
entryFor:
  - "section:accommodation.calendario"
reviewedAt: "2027-01-01"
---

## Qué podés hacer

Bloquear y liberar fechas, y conectar calendarios externos, desde {{link:section:accommodation:calendario|Calendario}}.

## Cómo se hace

1. Abrí el editor de tu alojamiento («Mis alojamientos» → «Editar») y entrá a «Calendario». Es una sección de alojamientos.
2. En el calendario de ocupación, hacé clic en un día y en otro para elegir un rango, sumá una nota si querés y tocá «Bloquear». Para quitar un bloqueo manual, tocá su barra y «Eliminar bloqueo». Las fechas bloqueadas no aparecen disponibles en las búsquedas.
3. Para sincronizar con otro calendario, tocá «Conectar calendarios externos».
4. Con Google Calendar, tocá «Conectar Google Calendar» y aprobá el acceso de solo lectura. Con Airbnb, Booking.com u otro, pegá la URL de exportación en formato iCal (.ics) y tocá «Conectar».
5. Con Google Calendar podés elegir qué calendario usar y, en «Qué eventos bloquean días», si bloquean «Todos los eventos» (la opción por defecto) o «Sólo los marcados como Ocupado». Para cambiarlo, tocá «Cambiar calendario o eventos».
6. Una vez conectado ves su estado y podés usar «Sincronizar ahora» o «Desconectar». Lo ya sincronizado queda como está al desconectar, y desde ahí podés liberarlo a mano.
7. Los bloqueos que llegan de un calendario conectado no se editan desde Hospeda: para liberar esos días, cambiá el evento en el calendario de origen. Si ya desconectaste el calendario, podés liberar esos días: elegilos en el calendario y tocá «Liberar» (tus bloqueos manuales quedan), o tocá la barra del evento y usá «Liberar» para el evento completo.
8. El calendario y la sincronización dependen de tu plan: si no los incluye, el editor lo avisa y te lleva a mejorar el plan.

## Qué esperar

- Las fechas bloqueadas no aparecen disponibles en las búsquedas.
- De Google sólo bloquean los eventos de día completo o que pasan de un día a otro. Uno que empieza y termina el mismo día no bloquea.
- Con «Todos los eventos» también cuentan los recordatorios o cumpleaños de día completo que cargaste a mano.
- Lo que Google crea solo (cumpleaños de tus contactos, reservas detectadas en Gmail, tiempo de concentración, ubicación de trabajo) nunca bloquea.
- Un calendario conectado muestra su estado y se puede sincronizar a mano o desconectar.
- El calendario y la sincronización dependen de tu plan: compará {{link:plans:accommodation|los planes para alojamientos}}.

## Qué NO esperar

- Editar desde Hospeda los bloqueos que llegan de un calendario conectado.
- Que desconectar un calendario borre lo que ya se sincronizó: lo liberás vos.
- Editar la nota o las fechas de un bloqueo sincronizado: después de desconectar solo se puede liberar.

## Problemas comunes

### El editor dice que mi plan no incluye el calendario {#sin-plan}

Mirá {{article:change-plan|cómo cambiar tu plan}}.

### Una reserva de Google no bloquea días {#disponible}

Revisá que el evento sea de día completo o que termine otro día. Además, si elegiste «Sólo los marcados como Ocupado», los eventos marcados como «Disponible» no se cargan. Marcá el evento como «Ocupado» en Google o elegí «Todos los eventos».

### Google Calendar pide reconectar {#reconectar}

Si se perdió el acceso a tu Google Calendar, tocá «Reconectar» y aprobá el acceso otra vez.

### Un día sincronizado no se puede liberar {#sincronizado}

Con el calendario conectado, cambiá el evento en el calendario de origen. Si lo desconectás, después podés liberar el día con «Liberar».
