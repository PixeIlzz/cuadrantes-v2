-- =====================================================================
--  059 · El encargado organiza el día: tareas y tablón
-- =====================================================================
--  La 058 lo dejó en solo lectura. Esto le da escritura en las DOS cosas
--  que son organización del día a día y no gestión del negocio:
--
--    · tasks y task_completions — las tareas y marcarlas hechas
--    · announcements            — el tablón de avisos
--
--  QUÉ SIGUE SIN PODER TOCAR
--
--  Cuadrantes, equipo, ajustes, fichajes, solicitudes, vacaciones y los
--  datos legales. Eso sigue siendo del gestor y ninguna política de las
--  suyas se modifica aquí.
--
--  POR QUÉ ESTAS DOS Y NO MÁS
--
--  Una tarea o un aviso mal puestos se borran y no dejan rastro. Un
--  cuadrante mal publicado o un fichaje corregido sí: uno descoloca a la
--  plantilla y el otro toca un registro legal. La línea está ahí.
--
--  Requiere la 58.
-- =====================================================================


-- ---------------------------------------------------------------------
--  1. Tareas
-- ---------------------------------------------------------------------
--  Políticas nuevas que SE SUMAN (PERMISSIVE) a las del gestor. Las suyas
--  no se tocan.

drop policy if exists "tareas: también el encargado" on public.tasks;
create policy "tareas: también el encargado"
  on public.tasks for all
  using (public.is_encargado(business_id))
  with check (public.is_encargado(business_id));

drop policy if exists "completadas: también el encargado" on public.task_completions;
create policy "completadas: también el encargado"
  on public.task_completions for all
  using (public.is_encargado(business_id))
  with check (public.is_encargado(business_id));


-- ---------------------------------------------------------------------
--  2. Tablón de avisos
-- ---------------------------------------------------------------------
--  Leerlos ya podía: la política "avisos: los lee todo el equipo" va por
--  is_member. Esto le añade publicar, editar y retirar.

drop policy if exists "avisos: también los publica el encargado" on public.announcements;
create policy "avisos: también los publica el encargado"
  on public.announcements for all
  using (public.is_encargado(business_id))
  with check (public.is_encargado(business_id));


-- =====================================================================
--  COMPROBAR
-- =====================================================================
--  Entrando como el encargado, estas DEBEN funcionar:
-- insert into public.tasks (business_id, title, repeat_type)
--   values ('<business_id>', 'Prueba encargado', 'daily');
-- insert into public.announcements (business_id, text)
--   values ('<business_id>', 'Prueba encargado');
--
--  Y estas deben seguir SIN afectar a ninguna fila (no es gestor):
-- update public.workers   set name = 'X'  where business_id = '<business_id>';
-- update public.weeks     set notes = 'X' where business_id = '<business_id>';
-- update public.businesses set name = 'X' where id = '<business_id>';
--
--  Limpia las pruebas:
-- delete from public.tasks         where title = 'Prueba encargado';
-- delete from public.announcements where text  = 'Prueba encargado';
-- =====================================================================
