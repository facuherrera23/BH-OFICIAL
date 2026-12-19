-- FK tasaciones → properties pasa a ON DELETE SET NULL (19/12/2026, auditoría P1).
--
-- PROBLEMA: destroyProperty (borrado definitivo de una propiedad, solo
-- super_admin) FALLABA con el error crudo de Postgres si la propiedad tenía
-- tasaciones: la FK tasaciones_property_id_fkey no tenía cláusula ON DELETE
-- (NO ACTION). Las tasaciones son registros históricos y deben SOBREVIVIR al
-- borrado de la propiedad — mismo criterio que leads y comisiones, que ya son
-- SET NULL en este esquema.
--
-- SOLUCIÓN: recrear la FK con ON DELETE SET NULL. Al borrarse la propiedad,
-- sus tasaciones quedan "Sin vincular" — estado que el dominio ya soporta
-- (la columna es nullable y el modal de tasación ofrece "Sin vincular").
--
-- No destructiva: no toca datos (todas las filas existentes cumplen la FK
-- vigente). Reversible: recrear la FK sin la cláusula ON DELETE.

ALTER TABLE public.tasaciones DROP CONSTRAINT IF EXISTS tasaciones_property_id_fkey;

ALTER TABLE public.tasaciones
  ADD CONSTRAINT tasaciones_property_id_fkey
  FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE SET NULL;
