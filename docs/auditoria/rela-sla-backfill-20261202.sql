-- Backfill SLA de primer contacto — leads RELA/ZonaProp existentes
-- Auditoría 2026-12-02 · pendiente de OK del dueño (escribe en producción)
--
-- Por qué: hasta el commit e98c20b los leads RELA nacían sin tarea ni
-- next_followup_at (el motor de alertas los ignoraba por diseño). El fix de
-- código cubre los leads NUEVOS; este backfill cubre los existentes abiertos.
--
-- Semántica idéntica a ensureFirstContactTask() (_shared/firstContact.ts):
--  · Sólo leads NO terminales, no eliminados, sin primer contacto registrado.
--  · Sólo con teléfono o email (sin a quién escribir → no crea tarea).
--  · Dedup: nada si ya vive una tarea "Primer contacto%" pendiente.
--  · Plazo: now() + 120 min, prioridad alta, remind 30 min, canal ZonaProp.
--  · next_followup_at sólo se RELLENA si está NULL (nunca pisa un valor).
--
-- IDEMPOTENTE: se puede correr dos veces sin duplicar (NOT EXISTS).
-- ADDITIVO: no borra ni actualiza nada destructivo.

-- 1) Tarea "Primer contacto" para los leads RELA abiertos que no la tienen.
with objetivos as (
  select l.id
  from public.leads l
  where l.deleted_at is null
    and l.source = 'rela_zonaprop'
    and l.stage::text not in ('cerrado_ganado', 'cerrado_perdido')
    and l.last_contacted_at is null
    and (nullif(regexp_replace(coalesce(l.whatsapp, l.phone, ''), '\D', '', 'g'), '') is not null
         or nullif(trim(coalesce(l.email, '')), '') is not null)
    and not exists (
      select 1 from public.lead_tasks t
      where t.lead_id = l.id
        and t.title ilike 'Primer contacto%'
        and t.status in ('pendiente', 'en_progreso')
    )
)
insert into public.lead_tasks
  (lead_id, title, description, type, contact_type, priority, status,
   due_at, remind_before_minutes, assigned_to)
select o.id,
       'Primer contacto',
       'Contactar antes de que se enfríe (canal: ZonaProp). [Backfill SLA 02/12/2026]',
       'contact',
       case
         when nullif(regexp_replace(coalesce(l.whatsapp, l.phone, ''), '\D', '', 'g'), '') is not null
         then 'whatsapp' else 'email'
       end,
       'alta',
       'pendiente',
       now() + interval '120 minutes',
       30,
       l.assigned_to
from objetivos o
join public.leads l on l.id = o.id;

-- 2) next_followup_at: rellenar los NULL que ya tienen tarea pendiente.
--    (igual que syncLeadNextFollowup: la tarea pendiente más próxima).
update public.leads l
set next_followup_at = sub.next_due
from (
  select t.lead_id, min(t.due_at) as next_due
  from public.lead_tasks t
  join public.leads l2 on l2.id = t.lead_id
  where t.status in ('pendiente', 'en_progreso')
    and t.due_at is not null
    and l2.source = 'rela_zonaprop'
    and l2.deleted_at is null
    and l2.stage::text not in ('cerrado_ganado', 'cerrado_perdido')
  group by t.lead_id
) sub
where l.id = sub.lead_id
  and l.next_followup_at is null;

-- 3) Traza en audit_log (la fila INSERT lleva el conteo en metadata).
insert into public.audit_log
  (user_id, role_snapshot, broker_id, action, module, table_name,
   record_id, entity_type, entity_id, entity_label,
   old_data, new_data, changed_fields, metadata, status,
   error_code, ip, user_agent, session_id, request_id, created_at)
select null, null, null, 'rela_sla_backfill', 'rela', 'lead_tasks',
       null, null, null, null,
       null, null, null,
       jsonb_build_object(
         'tareas_creadas', (select count(*) from public.lead_tasks
            where title = 'Primer contacto'
              and description like '%Backfill SLA 02/12/2026%'),
         'fuente', 'auditoria 2026-12-02', 'commit', 'e98c20b'),
       'success', null, null, null, null, gen_random_uuid(), now();

-- Verificación post-ejecución (esperado: 0 filas en ambas):
-- select count(*) from public.leads l
--  where l.deleted_at is null and l.source='rela_zonaprop'
--    and l.stage::text not in ('cerrado_ganado','cerrado_perdido')
--    and l.last_contacted_at is null
--    and not exists (select 1 from public.lead_tasks t
--      where t.lead_id=l.id and t.title ilike 'Primer contacto%'
--      and t.status in ('pendiente','en_progreso'));
-- select count(*) from public.leads
--  where source='rela_zonaprop' and deleted_at is null
--    and stage::text not in ('cerrado_ganado','cerrado_perdido')
--    and next_followup_at is null
--    and exists (select 1 from public.lead_tasks t
--      where t.lead_id=leads.id and t.status in ('pendiente','en_progreso')
--      and t.due_at is not null);
