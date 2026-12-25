-- ホームの Netflix・プライム・YouTube の四角に貼る絵(2026-12-25)。
-- futa_api の load が 'icons' を返し、action 'icon' {service, data} で入れる(data が空なら元に戻す)。適用は migration futa_icons。
create table if not exists public.futa_icons (
  service text primary key check (service in ('youtube','netflix','prime')),
  data text not null,
  updated_at timestamptz not null default now()
);
alter table public.futa_icons enable row level security;
revoke all on public.futa_icons from anon, authenticated;
