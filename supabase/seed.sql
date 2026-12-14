-- =====================================================================
-- DEMO seed. Idempotent: it only creates the studio when it does not
-- exist yet, so re-running it never overwrites live edits.
-- Values in [BRACKETS] are placeholders to replace in the owner cabinet.
-- Durations below are DEMO assumptions; prices are intentionally empty.
-- =====================================================================
do $$
declare
  v_studio uuid;
  r1 uuid; r2 uuid;
  s_wash uuid; s_int uuid; s_polish uuid; s_ceramic uuid; s_lights uuid;
begin
  if exists (select 1 from public.studios where slug = 'demo') then
    raise notice 'seed: studio "demo" already exists, nothing changed';
    return;
  end if;

  insert into public.studios(slug, name, timezone, phone, email, address, is_demo, content)
  values ('demo', '[НАЗВАНИЕ КОМПАНИИ]', 'Europe/Moscow', null, null, '[АДРЕС СТУДИИ]', true,
    jsonb_build_object(
      'hero', jsonb_build_object(
        'eyebrow', 'Студия детейлинга',
        'title', 'Чистый кузов. Защищённый блеск.',
        'lead', 'Мойка, полировка, химчистка и защитные покрытия. Выберите услугу и свободное время — запись подтверждается сразу.',
        'image_url', null,
        'image_alt', null),
      'steps', jsonb_build_array(
        jsonb_build_object('title', 'Выбор услуги и времени', 'text', 'Онлайн видны только реально свободные интервалы с учётом боксов.'),
        jsonb_build_object('title', 'Осмотр при приёмке', 'text', 'Мастер фиксирует состояние кузова и салона вместе с вами.'),
        jsonb_build_object('title', 'Работа в боксе', 'text', 'Бокс закреплён за вашей машиной на всё время работы.'),
        jsonb_build_object('title', 'Выдача', 'text', 'Проверяем результат при дневном и направленном свете.')),
      'advantages', jsonb_build_array(),
      'promotions', jsonb_build_array(),
      'policy_url', null));

  select id into v_studio from public.studios where slug = 'demo';

  insert into public.resources(studio_id, name, sort) values (v_studio, 'Бокс 1', 1) returning id into r1;
  insert into public.resources(studio_id, name, sort) values (v_studio, 'Бокс 2', 2) returning id into r2;

  insert into public.services(studio_id, title, summary, duration_min, buffer_min, sort)
  values (v_studio, 'Детейлинг-мойка', 'Двухфазная мойка кузова, дисков и проёмов, сушка.', 120, 15, 1)
  returning id into s_wash;
  insert into public.services(studio_id, title, summary, duration_min, buffer_min, sort)
  values (v_studio, 'Химчистка салона', 'Сиденья, потолок, ковры и пластик с безопасной химией.', 240, 30, 2)
  returning id into s_int;
  insert into public.services(studio_id, title, summary, duration_min, buffer_min, sort)
  values (v_studio, 'Полировка кузова', 'Восстановительная полировка лакокрасочного покрытия.', 480, 30, 3)
  returning id into s_polish;
  insert into public.services(studio_id, title, summary, duration_days, buffer_min, sort)
  values (v_studio, 'Защитное покрытие кузова', 'Подготовка, нанесение и выдержка покрытия. Бокс закрепляется на всё время, включая ночь.', 2, 0, 4)
  returning id into s_ceramic;
  insert into public.services(studio_id, title, summary, duration_min, buffer_min, sort)
  values (v_studio, 'Полировка фар', 'Восстановление прозрачности оптики.', 60, 10, 5)
  returning id into s_lights;

  insert into public.service_resources(studio_id, service_id, resource_id) values
    (v_studio, s_wash, r1), (v_studio, s_wash, r2),
    (v_studio, s_int, r1),  (v_studio, s_int, r2),
    (v_studio, s_polish, r2),
    (v_studio, s_ceramic, r2),
    (v_studio, s_lights, r1), (v_studio, s_lights, r2);

  -- Mon–Sat 09:00–13:00 and 14:00–20:00 (lunch break), Sunday off.
  insert into public.working_hours(studio_id, weekday, starts, ends)
  select v_studio, d, t.s, t.e
    from generate_series(1, 6) d
    cross join (values ('09:00'::time, '13:00'::time), ('14:00'::time, '20:00'::time)) t(s, e);
end $$;
