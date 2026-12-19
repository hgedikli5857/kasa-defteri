-- Kasa Defteri ↔ Claude köprüsü (Supabase projesi nm-departmani)
-- Tablolar RLS ile kapalı; yalnızca aşağıdaki anahtarlı RPC'lerle açılır. Claude yönetici bağlantısıyla iş ekler/okur.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.kasa_bridge (
  doc text primary key default 'main' check (doc = 'main'),
  key_hash text,
  snapshot jsonb,
  snapshot_at timestamptz,
  seen_at timestamptz
);
create table if not exists public.kasa_inbox (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('file', 'txn', 'del', 'acc', 'sync', 'bill')),
  payload jsonb not null,
  note text,
  status text not null default 'bekliyor' check (status in ('bekliyor', 'tamam', 'hata', 'atlandi')),
  result jsonb,
  done_at timestamptz
);
alter table public.kasa_bridge enable row level security;
alter table public.kasa_inbox enable row level security;
revoke all on public.kasa_bridge, public.kasa_inbox from anon, authenticated;

-- anahtar kontrolü: ilk gelen anahtarı sahiplenir, sonra yalnızca o anahtar
create or replace function public.kasa_check(p_key text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare h text; cur text;
begin
  if p_key is null or length(p_key) < 32 then raise exception 'gecersiz istek'; end if;
  h := encode(extensions.digest(p_key, 'sha256'), 'hex');
  insert into public.kasa_bridge(doc) values ('main') on conflict (doc) do nothing;
  select key_hash into cur from public.kasa_bridge where doc = 'main' for update;
  if cur is null then update public.kasa_bridge set key_hash = h where doc = 'main';
  elsif cur <> h then raise exception 'yetkisiz cihaz'; end if;
  update public.kasa_bridge set seen_at = now() where doc = 'main';
end $$;

create or replace function public.kasa_pull(p_key text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.kasa_check(p_key);
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'payload', payload) order by id)
    from public.kasa_inbox where status = 'bekliyor'), '[]'::jsonb);
end $$;

create or replace function public.kasa_ack(p_key text, p_id bigint, p_status text, p_result jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.kasa_check(p_key);
  if p_status not in ('tamam', 'hata', 'atlandi') then raise exception 'gecersiz durum'; end if;
  update public.kasa_inbox set status = p_status, result = p_result, done_at = now(),
    payload = case when kind = 'file' then payload - 'b64' else payload end -- dosya içeriğini işten sonra saklama
  where id = p_id and status = 'bekliyor';
end $$;

create or replace function public.kasa_snapshot(p_key text, p_data jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.kasa_check(p_key);
  if jsonb_typeof(p_data) <> 'object' then raise exception 'gecersiz veri'; end if;
  update public.kasa_bridge set snapshot = p_data, snapshot_at = now() where doc = 'main';
end $$;

create or replace function public.kasa_unlink(p_key text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform public.kasa_check(p_key);
  update public.kasa_bridge set key_hash = null, snapshot = null, snapshot_at = null where doc = 'main';
end $$;

revoke all on function public.kasa_check(text) from public, anon, authenticated;
revoke all on function public.kasa_pull(text), public.kasa_ack(text, bigint, text, jsonb), public.kasa_snapshot(text, jsonb), public.kasa_unlink(text) from public;
grant execute on function public.kasa_pull(text), public.kasa_ack(text, bigint, text, jsonb), public.kasa_snapshot(text, jsonb), public.kasa_unlink(text) to anon, authenticated;
