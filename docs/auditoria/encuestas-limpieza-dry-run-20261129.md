# Encuestas — dry-run de limpieza histórica (29/11/2026)

**Estado: SOLO LECTURA + COPIA. CERO UPDATE / DELETE / INSERT ejecutados.**
Esta nota es la propuesta para aprobación del dueño. El fix `20261128000018` dice
explícitamente que las encuestas cerradas y sus notas/tareas históricas NO se tocan;
por eso acá no se borró nada.

## Backup previo (ya tomado)

- Archivo: `backups/encuestas-historicas-prelimpieza-20261129.json` (ignorado por git).
- SHA-256: `813F5BFCEB29FB7890B0DE2DA896C7C484D824982F3F259459215C38F1130EAB`
- Contenido: 10 `visit_surveys`, 25 `lead_activities` (todas las de encuesta),
  22 `lead_tasks` (todas las de encuesta) — filas completas, con ID y fechas.
- Rollback: cualquier fila borrada se reconstruye desde ese JSON por `id`.

## Hallazgos del dry-run

### A) Notas "Encuesta de visita enviada" repetidas por encuesta

Agrupadas por `(lead_id, token del link)`. Son **reenvíos del mismo link**, no
mezcla entre encuestas:

| Lead | Propiedad | Notas | Sobrantes (dejando la 1ª) |
|---|---|---:|---:|
| `d1ef6a14…` | DA-P0009 | 2 | 1 |
| `b5616888…` | DA-P0009 | 8 | 7 |
| `acdfa8fe…` | DA-P0021 | 2 | 1 |

Total: **9 notas sobrantes**. Cada fecha es un envío real (el de `b5616888…`
incluye 5 envíos el 16/10 y 2 el 17/10). Recomendación: **conservarlas** — borrarlas
quita traza de reenvíos, que es justamente lo que el agente necesita ver.

### B) Tareas "Encuesta sin responder" repetidas por encuesta

Agrupadas por `(lead_id, token)`. El cron viejo generaba una por día; no son
duplicados accidentales y varias tienen `completed_note` con información real
(`Sin respuesta`, `Contactó`, `Encuesta cerrada sin respuesta`):

| Lead | Propiedad | Tareas | Sobrantes (dejando 2: 1º y 2º recordatorio) |
|---|---|---:|---:|
| `d1ef6a14…` | DA-P0009 | 3 | 1 |
| `b5616888…` | DA-P0009 | 5 | 3 |
| `c76dc64b…` | DA-P0009 | 4 | 2 |

Total: **6 tareas sobrantes**. Recomendación: **conservarlas** — una de ellas
(`212ba62d…`) dice `Contactó`: borrarla destruiría el motivo real por el que se
cerró la encuesta.

### C) Nota de cierre mezclada (el bug reportado)

Las 5 notas `Encuesta cerrada sin respuesta` del 28/11 15:00 UTC son del formato
viejo (sin `Encuesta <survey_id>` en la descripción). **Sólo una es sospechosa**:

- `28baecb7-11bf-443c-a157-f4a5cac55ccb` — lead `b5616888…` — dice
  *"Se enviaron 2 recordatorios para DA-P0009"*. Ese lead tiene DOS encuestas
  (`6f4bc3a0…` DA-P0009 y `7ba80d46…` DA-P0007) y el cron contó tareas del lead:
  1 tarea cerrada de DA-P0009 (`5721b405…`) + 1 de DA-P0007 (`f145b032…`) = 2.
  El número real de recordatorios de DA-P0009 era 1. Es la mezcla documentada en la
  migración `20261128000018`.
- Las otras 4 notas (`acca71e5…`, `4ba0fed8…`, `9dd580b0…`, `fd0076b4…`) son de
  leads con UNA sola encuesta: **correctas, no tocar**.

Las 6 tareas con `completed_note = 'Encuesta cerrada sin respuesta'` quedaron
ubicadas por token: 1 por encuesta, incluidas las 2 del lead con doble encuesta
(una por cada survey). Ambas encuestas están `finalized=true`, así que en el estado
final no hay una tarea viva cerrada por error. **No borrar ninguna.**

## Propuesta (requiere OK explícito)

**Opción recomendada: no borrar nada.** El bug quedó corregido hacia adelante y
las filas históricas son traza de envíos/recordatorios reales.

Si el dueño quiere igualmente limpiar el ruido cosmético, la lista exacta es:

- 9 notas: `b1cbd215-3693-46ab-9962-176d09141f64`,
  `3f94a023-5233-4c63-b97f-8cf2e9528b92`, `9d94dc21-f88f-45ea-ba31-3cbadd44405a`,
  `158fe34c-47b4-474e-ad87-126bb7433456`, `139af96f-7c13-49fd-9efd-f109ac93ec3e`,
  `545039ef-0c0b-4288-89c2-ed70b6af84ab`, `32f336c1-d319-4f86-932c-d20b6052b06a`,
  `83b22afc-79a7-482e-9dbe-f8def5d1cf63`, `212b4357-e68f-4969-afc9-376e4d510ea5`.
- 6 tareas: `5c0b3ae2-57b2-4eb3-85d6-2e622607798a`,
  `e0fba134-25e3-4831-8c50-a1211cadac8a`, `fbe87191-db4f-4317-8005-38626e579aec`,
  `d6cd4247-495b-42fc-93f6-41fae5b9ce7e`, `156d977d-8cc2-416f-aa48-1d280ec59c1a`,
  `4f260874-afe8-48af-b99a-41a4c6b14d25`.

SQL propuesto, **NO EJECUTADO**:

```sql
DELETE FROM public.lead_activities WHERE id = ANY(ARRAY[...]::uuid[]);
DELETE FROM public.lead_tasks     WHERE id = ANY(ARRAY[...]::uuid[]);
```

La nota mezclada `28baecb7…` NO está en la lista: si se quiere corregir, es un
UPDATE del texto (agregar `· Encuesta 6f4bc3a0…` y aclarar el conteo), decisión
separada y también sujeta a aprobación.

## Decisión del dueño (29/11/2026)

**No borrar nada.** Se conservan las 25 notas y las 22 tareas históricas. El backup
queda guardado como red de seguridad y esta nota documenta el análisis; no se
ejecutó ningún DELETE/UPDATE y no se hizo commit de este documento.
