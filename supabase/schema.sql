-- ふたじまく: 保存した表現・見ている途中の作品・AI の答えの控え・動きの記録
-- 表はすべて閉じて(RLS、公開キーでは読めない)、合言葉を確かめる関数 futa_api だけを通す。
-- 合言葉は全アプリ共通(jibun_access)。

create table if not exists public.futa_words (
  id uuid primary key default gen_random_uuid(),
  word text not null default '',      -- 押した語・言い回し(空なら文まるごとの保存)
  base text,                          -- 言い回しのもとの形(give up など)
  lang text not null default 'en',
  mean text,                          -- 辞書の意味
  here text,                          -- その場面での意味
  note text,
  line text not null default '',      -- その語が出てきた1文
  ja text,                            -- 日本語の字幕
  service text, video text, title text, part text, url text,
  t real not null default 0,          -- 場面の時刻(秒)
  device text,
  known boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists futa_words_new on public.futa_words (created_at desc) where deleted_at is null;

create table if not exists public.futa_watch (
  service text not null, video text not null,
  title text, part text, url text, art text,
  t real not null default 0, dur real,
  updated_at timestamptz not null default now(),
  primary key (service, video)
);

create table if not exists public.futa_cache (key text primary key, data jsonb not null, at timestamptz not null default now());

-- 実機での動きの記録(字幕が取れたか・再生できたか)。直すときに見る。セリフや視聴内容の中身は入れない
create table if not exists public.futa_log (id bigint generated always as identity primary key, at timestamptz not null default now(), device text, data jsonb not null);

alter table public.futa_words enable row level security;
alter table public.futa_watch enable row level security;
alter table public.futa_cache enable row level security;
alter table public.futa_log enable row level security;
revoke all on public.futa_words, public.futa_watch, public.futa_cache, public.futa_log from anon, authenticated;
grant select, insert, update, delete on public.futa_cache to service_role; -- 関数(index.ts)が直に読み書きする

create or replace function public.futa_api(p_key text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare v_label text; a jsonb := coalesce(p_args, '{}'); v_id uuid; r jsonb;
begin
  select label into v_label from jibun_access where token_hash = encode(extensions.digest(coalesce(p_key, ''), 'sha256'), 'hex');
  if v_label is null then raise exception 'bad key'; end if;

  if p_action = 'load' then
    return jsonb_build_object(
      'words', coalesce((select jsonb_agg(to_jsonb(w) - 'deleted_at' order by w.created_at desc)
                 from (select * from futa_words where deleted_at is null order by created_at desc limit 2000) w), '[]'),
      'watch', coalesce((select jsonb_agg(to_jsonb(v) order by v.updated_at desc)
                 from (select * from futa_watch order by updated_at desc limit 60) v), '[]'),
      'now', now());

  elsif p_action = 'save' then
    if coalesce(a->>'line', '') = '' and coalesce(a->>'word', '') = '' then raise exception '保存する中身がありません'; end if;
    -- 同じ場面の同じ語は1つだけ
    select id into v_id from futa_words
     where deleted_at is null and lower(word) = lower(coalesce(a->>'word', '')) and line = left(coalesce(a->>'line', ''), 600)
       and coalesce(video, '') = coalesce(a->>'video', '') limit 1;
    if v_id is null then
      insert into futa_words (word, base, lang, mean, here, note, line, ja, service, video, title, part, url, t, device)
      values (left(coalesce(a->>'word', ''), 120), nullif(left(a->>'base', 120), ''), left(coalesce(nullif(a->>'lang', ''), 'en'), 8),
              nullif(left(a->>'mean', 600), ''), nullif(left(a->>'here', 400), ''), nullif(left(a->>'note', 600), ''),
              left(coalesce(a->>'line', ''), 600), nullif(left(a->>'ja', 600), ''),
              nullif(left(a->>'service', 20), ''), nullif(left(a->>'video', 80), ''), nullif(left(a->>'title', 200), ''), nullif(left(a->>'part', 200), ''),
              case when a->>'url' ~ '^https://' then left(a->>'url', 500) end,
              coalesce((a->>'t')::real, 0), v_label)
      returning id into v_id;
    else
      -- 同じ物をもう一度保存したとき(あとから届いた意味も、ここで足される)
      update futa_words set base = coalesce(nullif(left(a->>'base', 120), ''), base), ja = coalesce(nullif(left(a->>'ja', 600), ''), ja),
             mean = coalesce(nullif(left(a->>'mean', 600), ''), mean), here = coalesce(nullif(left(a->>'here', 400), ''), here),
             note = coalesce(nullif(left(a->>'note', 600), ''), note), updated_at = now() where id = v_id;
    end if;
    return jsonb_build_object('ok', true, 'id', v_id);

  elsif p_action = 'unsave' then
    update futa_words set deleted_at = now(), updated_at = now() where id = (a->>'id')::uuid;
    return jsonb_build_object('ok', true);
  elsif p_action = 'restore' then
    update futa_words set deleted_at = null, updated_at = now() where id = (a->>'id')::uuid;
    return jsonb_build_object('ok', true);
  elsif p_action = 'known' then
    update futa_words set known = coalesce((a->>'known')::boolean, true), updated_at = now() where id = (a->>'id')::uuid;
    return jsonb_build_object('ok', true);

  elsif p_action = 'watch' then
    if coalesce(a->>'service', '') = '' or coalesce(a->>'video', '') = '' then return jsonb_build_object('ok', false); end if;
    insert into futa_watch (service, video, title, part, url, art, t, dur)
    values (left(a->>'service', 20), left(a->>'video', 80), nullif(left(a->>'title', 200), ''), nullif(left(a->>'part', 200), ''),
            case when a->>'url' ~ '^https://' then left(a->>'url', 500) end, case when a->>'art' ~ '^https://' then left(a->>'art', 500) end,
            coalesce((a->>'t')::real, 0), nullif(a->>'dur', '')::real)
    on conflict (service, video) do update set title = coalesce(excluded.title, futa_watch.title), part = coalesce(excluded.part, futa_watch.part),
      url = coalesce(excluded.url, futa_watch.url), art = coalesce(excluded.art, futa_watch.art), t = excluded.t, dur = coalesce(excluded.dur, futa_watch.dur), updated_at = now();
    return jsonb_build_object('ok', true);
  elsif p_action = 'unwatch' then
    delete from futa_watch where service = a->>'service' and video = a->>'video';
    return jsonb_build_object('ok', true);

  elsif p_action = 'log' then
    insert into futa_log (device, data) values (v_label, case when length(a::text) < 6000 then a else jsonb_build_object('long', left(a::text, 3000)) end);
    delete from futa_log where id <= (select max(id) from futa_log) - 2000;
    return jsonb_build_object('ok', true);
  end if;
  raise exception 'unknown action';
end $function$;

revoke all on function public.futa_api(text, text, jsonb) from public;
grant execute on function public.futa_api(text, text, jsonb) to anon, authenticated, service_role;
