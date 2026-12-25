-- ふたじまくで見た作品を、みるもの(entame_*)の記録につなげる。futa_api の watch から呼ぶ(2026-12-25)
create or replace function public.futa_mirumono(a jsonb) returns void
 language plpgsql security definer set search_path to 'public', 'extensions'
as $fn$
declare
  v_service text := a->>'service';
  v_title text := trim(regexp_replace(regexp_replace(coalesce(a->>'title', ''), U&'[\200B-\200F\2060\FEFF]', '', 'g'), '\s*[(（【\[](字幕版|吹替版|吹き替え版|字幕|吹替)[)）】\]]', '', 'g'));
  v_part text := trim(regexp_replace(coalesce(a->>'part', ''), U&'[\200B-\200F\2060\FEFF]', '', 'g'));
  v_t real := coalesce((a->>'t')::real, 0);
  v_dur real := coalesce(nullif(a->>'dur', '')::real, 0);
  v_done boolean;
  v_note text;
  w entame_works;
begin
  -- YouTube と、10分より短い物(予告など)、少し開いただけの物は数えない
  if v_service is null or v_service not in ('netflix', 'prime') or v_title = '' or v_dur < 600 or v_t < 300 then return; end if;
  v_done := v_t >= v_dur * 0.9;
  v_note := left(coalesce(substring(v_part from 'シーズン\s*\d+\s*第\s*\d+\s*話'), v_part), 100);

  select * into w from entame_works e
   where entame_norm(e.title) = entame_norm(v_title)
      or exists (select 1 from unnest(e.title_aliases) x where entame_norm(x) = entame_norm(v_title))
   order by e.hidden limit 1;

  if w.id is null then
    -- リストに無い作品: 映画は見終わったとき、続きものは1話の半分まで見たときに足す
    if (v_part = '' and not v_done) or (v_part <> '' and v_t < v_dur * 0.5) then return; end if;
    insert into entame_works(title, category, region, memo, updated_by, own)
    values (left(v_title, 200), case when v_part = '' then 'movie' else 'drama' end, 'overseas', 'ふたじまくで見て、自動で追加', 'user', true)
    on conflict (title) do nothing
    returning * into w;
    if w.id is null then return; end if;
  end if;

  if w.status = 'watched' then return; end if;
  if v_part <> '' then
    -- 続きもの: 何話まで見たかを残す(全部見たかは分からないので、「見た」にはしない)
    if w.status <> 'watching' or w.progress_note is distinct from v_note then
      update entame_works set status = 'watching', progress_note = v_note, updated_by = 'user' where id = w.id;
    end if;
  elsif v_done and w.watch_target = 1 then
    insert into entame_watch_log(work_id, count_delta, note, reported_via, watched_on) values (w.id, 1, 'ふたじまくで視聴', 'app', (now() at time zone 'Asia/Tokyo')::date);
  elsif w.status = 'unwatched' then
    update entame_works set status = 'watching', updated_by = 'user' where id = w.id;
  end if;
end $fn$;
revoke all on function public.futa_mirumono(jsonb) from public, anon, authenticated;

-- futa_api: load にみるものの一覧を足し、watch で記録につなげる(ほかは変えない)
do $do$
declare d text := pg_get_functiondef('public.futa_api(text,text,jsonb)'::regprocedure);
begin
  if position('futa_mirumono' in d) > 0 then return; end if;
  if position($a$      'now', now());$a$ in d) = 0 or position($b$updated_at = now();
    return jsonb_build_object('ok', true);
  elsif p_action = 'unwatch'$b$ in d) = 0 then raise exception 'futa_api の形が想定とちがう'; end if;
  d := replace(d, $a$      'now', now());$a$, $a$      'shows', coalesce((select jsonb_agg(jsonb_build_object('title', e.title, 'category', e.category, 'status', e.status, 'note', e.progress_note,
                   'netflix', exists (select 1 from entame_availability v where v.work_id = e.id and v.service = 'netflix' and v.state = 'subscription'),
                   'prime', exists (select 1 from entame_availability v where v.work_id = e.id and v.service = 'prime' and v.state = 'subscription'))
                 order by (e.status = 'watching') desc, e.priority desc, e.updated_at desc)
                 from entame_works e where not e.hidden and e.status <> 'watched'), '[]'),
      'now', now());$a$);
  d := replace(d, $b$updated_at = now();
    return jsonb_build_object('ok', true);
  elsif p_action = 'unwatch'$b$, $b$updated_at = now();
    -- 記録につなげるのに失敗しても、「続きから」は残す
    begin
      perform futa_mirumono(a);
    exception when others then
      insert into futa_log (device, data) values (v_label, jsonb_build_object('kind', 'mirumono', 'error', sqlerrm));
    end;
    return jsonb_build_object('ok', true);
  elsif p_action = 'unwatch'$b$);
  execute d;
end $do$;
