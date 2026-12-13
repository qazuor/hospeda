---
name: hops-branch-workflow
description: Flujo de ramas, promociones y back-merges de Hospeda.
---

# Branch workflow

- El desarrollo normal nace desde `staging` y llega a `staging` por PR.
  `develop` está muerta y no forma parte del flujo.
- El trabajo de varias fases usa ramas paraguas `epic/**` (ver CLAUDE.md,
  «Umbrella integration branches»).
- El único back-merge es `main → staging`.
- `main` sólo recibe una promoción explícita después del soak requerido.
- Las promociones y back-merges se ejecutan con los comandos del adapter; no
  reconstruyas manualmente los pasos de GitHub.
- Antes de mergear, verificá base esperada, conflictos, checks y estado del PR.
- No cambies de branch ni hagas merge, push o back-merge sin autorización
  explícita del usuario.

La configuración vigente de bases y promociones está en `.qz/project.json`.
