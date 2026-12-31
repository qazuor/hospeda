---
title: Mejora del panel de administración
linear: HOS-3606
statusSource: linear
created: 2026-12-26
type: feature
areas:
  - admin
  - api
  - db
---

# HOS-3606. Mejora del panel de administración

## Resumen

Arreglar lo que falla o pierde datos en el panel, destrabar el contenido que nadie puede aprobar, sacar lo que no se usa, ordenar el menú y las direcciones, y sumar las pantallas que faltan (suscriptores, cobros, correo saliente, auditoría, errores).

## Fases

Cada fase tiene su spec, con historias, criterios de aceptación y diseño técnico. El trabajo está partido en 710 subissues de complejidad 3 o menos: 590 del MVP y 120 de V2.

| Fase | Tema | Contenedor MVP | MVP | V2 |
|---|---|---|---|---|
| [F0](fases/F0.md) | Arreglos urgentes | HOS-3607 | 14 | 0 |
| [F1](fases/F1.md) | Que lo que hay funcione | HOS-3871 | 107 | 18 |
| [F2](fases/F2.md) | Moderación | HOS-4134 | 38 | 0 |
| [F3](fases/F3.md) | Limpieza, un solo idioma y funciones | HOS-3621 | 80 | 3 |
| [F4](fases/F4.md) | TanStack al día | HOS-4268 | 35 | 7 |
| [F5](fases/F5.md) | Unificar pantallas, datos y seguridad | HOS-4311 | 115 | 36 |
| [F6](fases/F6.md) | Menú, bandeja y direcciones | HOS-4173 | 93 | 1 |
| [F7a](fases/F7a.md) | Suscriptores y cobros | HOS-3706 | 43 | 21 |
| [F7b](fases/F7b.md) | Comunicaciones, auditoría y operación | HOS-3706 | 65 | 34 |
| [F8](fases/F8.md) | Nombres en vez de UUID | HOS-4571 | 31 | 0 |

Las hojas de V2 cuelgan de HOS-3622. La lista completa está en [subissues.md](subissues.md).

## Decisiones

Las decisiones del dueño y los criterios por defecto están en [decisiones.md](decisiones.md). Ganan sobre lo que diga una spec de fase.

## Qué espera una respuesta del dueño

- HOS-3606 · El menú final, antes de aplicarlo (F6.2a y las hojas de la fase 6 que dependen de él).
- HOS-4149 · F2.8: queda definido si quien cargó una foto puede aprobarla
- HOS-3638 · F3.17: Se eliminan de la base las 20 tablas de redes
- HOS-3697 · F3.73: Se eligen más funciones para manejar desde el panel
- HOS-4306 · F4.23: Prueba medida: cargar datos en el servidor en una pantalla
- HOS-4455 · F5.132: La cookie del panel de producción no viaja a staging
- HOS-4459 · F5.113: Un candado delante del panel mientras no haya segundo factor
- HOS-3785 · F7.56b: No hacer ningún cambio del panel que no se pueda registrar
- HOS-3866 · F7.99: Guardar también las búsquedas de personas sin cuenta

## Cómo se trabaja

- Cada hoja la desarrolla un modelo y la revisa otro (Claude y OpenCode).
- Las entregas van en PRs chicos directo a `staging`, sin rama de épica.
- Las ramas y los títulos de PR llevan el número de la hoja, nunca HOS-3606: la automatización de Linear cerraría la épica.
- Los tests nuevos van en la carpeta `test/` de cada paquete.
