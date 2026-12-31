-- ============================================
-- 20261231000001 — Endurecimiento RLS: tablas de dinero,
--                  traza legal y documentos sensibles (auditoría T4)
-- ============================================
-- ✅ ESTADO: APLICADA el 31/12/2026 vía MCP (apply_migration), con OK del
-- dueño ("arranca las correcciones mientras no rompas nada" ×2 + verificación
-- previa completa: 0 triggers en las 8 tablas, las 5 funciones que las
-- referencian son SECURITY DEFINER, ninguna vista las lee, grep exhaustivo
-- del frontend = 28 accesos verificados).
-- Bookkeeping: versión registrada en supabase_migrations.schema_migrations =
-- 20261231100104 (el tool registra el timestamp de aplicación; el nombre del
-- record se corrigió al stem completo de este archivo).
-- Verificación POST-aplicación (31/12/2026): 13 políticas nuevas exactamente
-- según la matriz (commissions/document_requirements SELECT-only; liquidations/
-- payments/notifications SIN políticas authenticated; owner_tasks/
-- property_documents CRUD+is_active; timeline SELECT/INSERT+DELETE sa/br;
-- storage 3 políticas) y 13 crons sanos en los 15 min posteriores (0 fallos).
-- Reversión: bloque REVERSIÓN más abajo (segundos, sin pérdida de datos).
-- ============================================
--
-- ANTECEDENTE (verificado contra pg_policies de producción el 31/12/2026):
-- estas tablas tenían `FOR ALL TO authenticated USING(true) WITH CHECK(true)`
-- (creadas por 20260826_propietarios_100pct.sql, 20260903000015,
-- 20260909000001 y 20261016000004): RLS activado que no restringía NADA.
-- Cualquier usuario autenticado —o una cuenta DESACTIVADA con sesión
-- vigente— podía leer/cambiar/borrar comisiones, liquidaciones, pagos,
-- requisitos documentales, timeline de propietarios, tareas y documentos
-- de propiedades, y forjar la traza legal de notificaciones a propietarios.
--
-- EVIDENCIA DE FRONTEND (grep exhaustivo de assets/js, 31/12/2026 — 28
-- accesos, verificados uno por uno; además: NINGUNA vista de la DB lee
-- estas tablas, verificado contra pg_depend):
--   · commissions:            SOLO SELECT (admin-agentes:489, tab Brokers &
--                             Asesores). Escritura: cero en el frontend
--                             (las escribe trigger_commission_on_close y la
--                             liquidación mensual vía service_role).
--   · commission_liquidations: CERO acceso frontend.
--   · commission_payments:     CERO acceso frontend.
--   · owner_notifications:     CERO acceso frontend (escribe service_role;
--                             el portal lee por RPC SECURITY DEFINER).
--   · document_requirements:   SOLO SELECT (admin-propietarios:745).
--   · owner_tasks:             SELECT (CRM, padrón) + INSERT/UPDATE/DELETE
--                             (admin-propietarios:1025/1104/1120). El padrón
--                             NO tiene control de rol en cliente y
--                             owners_select deja ver a `agente` los owners
--                             de SUS propiedades → restringir por rol rompería
--                             ese flujo; el endurecimiento acá es is_active.
--   · owner_timeline_entries:  SELECT (admin-agenda:86, padrón) + INSERT
--                             (admin-crm:1396, admin-propietarios:1077) +
--                             DELETE (admin-propietarios:1940). SIN UPDATE
--                             en el frontend.
--   · property_documents:      SELECT (padrón + modal propiedad) +
--                             UPSERT/DELETE (admin-propietarios:1420/1524) +
--                             limpieza de storage al borrar propiedad
--                             (admin-propiedades:1507-1511, super_admin).
--   · storage 'property-documents': subida/borrado desde el padrón y limpieza
--                             al borrar propiedad; lectura vía URLs firmadas.
--
-- MATRIZ ROL × TABLA × OPERACIÓN (deducida de la evidencia anterior):
--   super_admin: todo lo de hoy (ninguna pérdida).
--   broker:      SELECT commissions (tab equipo) + el resto igual que agente.
--   agente:      PIERDE SELECT de commissions (sin evidencia de uso) y
--                DELETE de owner_timeline_entries (historial lo curan
--                seniors). GANA is_active: cuentas desactivadas pierden todo.
--   Cuentas inactivas (cualquier rol): PIERDEN todo acceso (antes tenían
--                acceso total con sesión vigente).
--   service_role / RPCs SECURITY DEFINER: SIN CAMBIO (bypassrls / definer).
--
-- DECISIONES DEL DUEÑO (documentadas, NO aplicadas acá):
--   D1. commissions SELECT → si un agente necesitara verlas en "Brokers &
--       Asesores", ampliar a authenticated activo. (Sin evidencia de uso.)
--   D2. property_documents + storage → ¿escribir solo super_admin/broker?
--       Requiere primero gating en cliente del modal del padrón (hoy
--       cualquier staff que vea un owner gestiona sus documentos).
--   D3. owner_timeline_entries DELETE → si un agente borraba legítimamente
--       sus entradas propias, volver a authenticated activo.
--
-- REVERSIÓN (solo si un flujo legítimo se rompe; recrea el estado permisivo
--             — NO recomendado; ejecutar por separado, no está en este archivo):
--   DROP POLICY commissions_select_staff ON public.commissions;
--   CREATE POLICY "commissions_auth" ON commissions FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   CREATE POLICY "commission_liquidations_auth" ON commission_liquidations FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   CREATE POLICY "commission_payments_auth" ON commission_payments FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   CREATE POLICY owner_notifications_select ON owner_notifications FOR SELECT TO authenticated USING (true);
--   CREATE POLICY owner_notifications_insert ON owner_notifications FOR INSERT TO authenticated WITH CHECK (true);
--   DROP POLICY document_requirements_select ON document_requirements;
--   CREATE POLICY "document_requirements_auth" ON document_requirements FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   DROP POLICY owner_tasks_select ON owner_tasks; DROP POLICY owner_tasks_insert ON owner_tasks;
--   DROP POLICY owner_tasks_update ON owner_tasks; DROP POLICY owner_tasks_delete ON owner_tasks;
--   CREATE POLICY "owner_tasks_auth" ON owner_tasks FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   DROP POLICY owner_timeline_select ON owner_timeline_entries; DROP POLICY owner_timeline_insert ON owner_timeline_entries;
--   DROP POLICY owner_timeline_delete_sa_br ON owner_timeline_entries;
--   CREATE POLICY "owner_timeline_entries_auth" ON owner_timeline_entries FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   DROP POLICY property_documents_select ON property_documents; DROP POLICY property_documents_insert ON property_documents;
--   DROP POLICY property_documents_update ON property_documents; DROP POLICY property_documents_delete ON property_documents;
--   CREATE POLICY property_documents_admin_all ON property_documents FOR ALL TO authenticated USING (true) WITH CHECK (true);
--   DROP POLICY property_documents_storage_select ON storage.objects;
--   DROP POLICY property_documents_storage_insert ON storage.objects;
--   DROP POLICY property_documents_storage_delete ON storage.objects;
--   CREATE POLICY property_documents_auth_all ON storage.objects FOR ALL TO authenticated USING (bucket_id = 'property-documents') WITH CHECK (bucket_id = 'property-documents');
--
-- VERIFICACIÓN POST-APLICACIÓN (solo lectura):
--   select tablename, policyname, cmd, roles::text
--   from pg_policies where schemaname = 'public'
--     and tablename in ('commissions','commission_liquidations','commission_payments',
--                      'owner_notifications','document_requirements','owner_tasks',
--                      'owner_timeline_entries','property_documents')
--   order by tablename, policyname;
--   select policyname, cmd from pg_policies
--   where schemaname = 'storage' and tablename = 'objects'
--     and policyname like 'property_documents%';
-- ============================================

-- ── 1. commissions: SELECT solo super_admin/broker activos; SIN escrituras
--    autenticadas (cero en el frontend; service_role no se ve afectado) ──
DROP POLICY IF EXISTS "commissions_auth" ON public.commissions;

CREATE POLICY commissions_select_staff ON public.commissions
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin((SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = 'broker'::user_role
        AND p.is_active IS DISTINCT FROM false
    )
  );

-- ── 2-4. Sin acceso frontend: se queden las políticas autenticadas ──
DROP POLICY IF EXISTS "commission_liquidations_auth" ON public.commission_liquidations;
DROP POLICY IF EXISTS "commission_payments_auth" ON public.commission_payments;
DROP POLICY IF EXISTS owner_notifications_select ON public.owner_notifications;
DROP POLICY IF EXISTS owner_notifications_insert ON public.owner_notifications;

-- ── 5. document_requirements: SELECT autenticado activo; sin escrituras ──
DROP POLICY IF EXISTS "document_requirements_auth" ON public.document_requirements;

CREATE POLICY document_requirements_select ON public.document_requirements
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.is_active IS DISTINCT FROM false
    )
  );

-- ── 6. owner_tasks: CRUD autenticado ACTIVO (el padrón lo usa todo el
--    staff visible; owners_select deja ver agente los owners de sus
--    propiedades — acotar por rol rompería ese flujo. El endurecimiento
--    es is_active: cuenta desactivada = sin acceso.) ──
DROP POLICY IF EXISTS "owner_tasks_auth" ON public.owner_tasks;

CREATE POLICY owner_tasks_select ON public.owner_tasks
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY owner_tasks_insert ON public.owner_tasks
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY owner_tasks_update ON public.owner_tasks
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY owner_tasks_delete ON public.owner_tasks
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

-- ── 7. owner_timeline_entries: SELECT/INSERT autenticado activo;
--    DELETE solo super_admin/broker (historial lo curan seniors — D3);
--    SIN UPDATE (nadie lo actualiza desde el frontend). ──
DROP POLICY IF EXISTS "owner_timeline_entries_auth" ON public.owner_timeline_entries;

CREATE POLICY owner_timeline_select ON public.owner_timeline_entries
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY owner_timeline_insert ON public.owner_timeline_entries
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY owner_timeline_delete_sa_br ON public.owner_timeline_entries
  FOR DELETE TO authenticated
  USING (
    public.is_super_admin((SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid())
        AND p.role = 'broker'::user_role
        AND p.is_active IS DISTINCT FROM false
    )
  );

-- ── 8. property_documents: CRUD autenticado ACTIVO (mismo razonamiento
--    que owner_tasks: sin gating en cliente, D2 documentada) ──
DROP POLICY IF EXISTS property_documents_admin_all ON public.property_documents;

CREATE POLICY property_documents_select ON public.property_documents
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY property_documents_insert ON public.property_documents
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY property_documents_update ON public.property_documents
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

CREATE POLICY property_documents_delete ON public.property_documents
  FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false));

-- ── 9. Storage 'property-documents': lectura autenticada activa (URLs
--    firmadas); escritura/borrado autenticado activo (padrón + limpieza
--    de propiedad borrada por super_admin). SIN UPDATE de objetos (los
--    archivos son inmutables: se reemplazan por delete+insert). ──
DROP POLICY IF EXISTS property_documents_auth_all ON storage.objects;

CREATE POLICY property_documents_storage_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'property-documents'
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false)
  );

CREATE POLICY property_documents_storage_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'property-documents'
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false)
  );

CREATE POLICY property_documents_storage_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'property-documents'
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = (SELECT auth.uid()) AND p.is_active IS DISTINCT FROM false)
  );

-- ============================================
-- Fin. APLICADA y verificada el 31/12/2026 (ver encabezado). Si algún flujo
-- legítimo se rompe, el bloque REVERSIÓN reconstruye el estado anterior en
-- segundos (sin pérdida de datos: sólo políticas).
-- ============================================
