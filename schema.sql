-- ============================================================
--  LOL CUSTOM — Supabase 스키마
--  Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--  (여러 번 실행해도 안전하도록 작성했습니다.)
--
--  구조
--   · players      : 내전 풀 선수
--   · matches      : 경기 1건 (팀 스냅샷 + 스코어)
--   · match_sets   : 세트별 챔피언 픽 / 승리 팀
--   · app_settings : 관리자 암호 해시 (공개 조회 불가)
--
--  읽기(SELECT)는 누구나, 쓰기는 관리자 암호를 검증하는
--  SECURITY DEFINER 함수로만 가능합니다.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------
-- 1. 테이블
-- ------------------------------------------------------------
create table if not exists public.players (
  id           uuid primary key default gen_random_uuid(),
  nickname     text not null,
  peak_tier    text not null default 'SILVER'
               check (peak_tier in ('IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER')),
  peak_div     int  check (peak_div between 1 and 4),
  current_tier text not null default 'SILVER'
               check (current_tier in ('IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER')),
  current_div  int  check (current_div between 1 and 4),
  main_pos     text not null default 'MID'
               check (main_pos in ('TOP','JUNGLE','MID','ADC','SUPPORT')),
  sub_pos      text check (sub_pos in ('TOP','JUNGLE','MID','ADC','SUPPORT')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists players_nickname_lower_key on public.players (lower(nickname));

create table if not exists public.matches (
  id         uuid primary key default gen_random_uuid(),
  played_on  date not null default current_date,
  blue_team  jsonb not null default '[]'::jsonb,   -- [{id,nickname,pos,tier}]
  red_team   jsonb not null default '[]'::jsonb,
  blue_score int not null default 0,
  red_score  int not null default 0,
  note       text,
  created_at timestamptz not null default now()
);

create index if not exists matches_played_on_idx on public.matches (played_on desc);

create table if not exists public.match_sets (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references public.matches(id) on delete cascade,
  set_no     int  not null check (set_no between 1 and 20),
  fear_mode  text not null default 'fearless' check (fear_mode in ('fearless','hard')),
  blue_picks jsonb not null default '{}'::jsonb,   -- {TOP,JUNGLE,MID,ADC,SUPPORT}
  red_picks  jsonb not null default '{}'::jsonb,
  winner     text check (winner in ('blue','red')),
  created_at timestamptz not null default now(),
  unique (match_id, set_no)
);

create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 2. RLS — 읽기는 공개, 쓰기는 함수로만
-- ------------------------------------------------------------
alter table public.players      enable row level security;
alter table public.matches      enable row level security;
alter table public.match_sets   enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists "players public read"    on public.players;
drop policy if exists "matches public read"    on public.matches;
drop policy if exists "match_sets public read" on public.match_sets;

create policy "players public read"    on public.players      for select to anon, authenticated using (true);
create policy "matches public read"    on public.matches      for select to anon, authenticated using (true);
create policy "match_sets public read" on public.match_sets   for select to anon, authenticated using (true);

-- app_settings(암호 해시)는 정책을 만들지 않습니다 → anon 조회 차단.
-- 테이블 권한도 회수해 둡니다.
revoke all on public.app_settings from anon, authenticated;
grant select on public.players, public.matches, public.match_sets to anon, authenticated;

-- ------------------------------------------------------------
-- 3. 내부 헬퍼
-- ------------------------------------------------------------
create or replace function public._hash_passcode(p text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex');
$$;

create or replace function public._check_admin(p_passcode text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
begin
  if p_passcode is null or length(p_passcode) = 0 then
    return false;
  end if;
  select value into v_hash from public.app_settings where key = 'admin_passcode_hash';
  if v_hash is null then
    return false;
  end if;
  return v_hash = public._hash_passcode(p_passcode);
end;
$$;

-- ------------------------------------------------------------
-- 4. 관리자 암호 관리
-- ------------------------------------------------------------
-- 관리자 암호가 아직 없을 때만 설정할 수 있습니다.
create or replace function public.set_admin_passcode(p_passcode text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_passcode is null or length(trim(p_passcode)) < 4 then
    raise exception '암호는 4자 이상이어야 합니다.';
  end if;
  if exists (select 1 from public.app_settings where key = 'admin_passcode_hash') then
    raise exception '이미 관리자 암호가 설정되어 있습니다. change_admin_passcode(기존, 새) 를 사용하세요.';
  end if;

  insert into public.app_settings (key, value)
  values ('admin_passcode_hash', public._hash_passcode(p_passcode))
  on conflict (key) do update set value = excluded.value, updated_at = now();
end;
$$;

create or replace function public.change_admin_passcode(p_old text, p_new text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._check_admin(p_old) then
    raise exception '기존 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if p_new is null or length(trim(p_new)) < 4 then
    raise exception '새 암호는 4자 이상이어야 합니다.';
  end if;

  update public.app_settings
     set value = public._hash_passcode(p_new), updated_at = now()
   where key = 'admin_passcode_hash';
end;
$$;

create or replace function public.verify_admin(p_passcode text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  return public._check_admin(p_passcode);
end;
$$;

-- 관리자 암호가 설정되어 있는지 (UI 안내용)
create or replace function public.admin_configured()
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  return exists (select 1 from public.app_settings where key = 'admin_passcode_hash');
end;
$$;

-- ------------------------------------------------------------
-- 5. 쓰기 함수 (암호 검증 후 실행)
-- ------------------------------------------------------------
create or replace function public.upsert_player(p_passcode text, p_player jsonb)
returns public.players
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row  public.players;
  v_id   uuid;
  v_nick text := nullif(trim(coalesce(p_player->>'nickname', '')), '');
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_nick is null then
    raise exception '닉네임을 입력하세요.';
  end if;

  v_id := nullif(p_player->>'id', '')::uuid;

  if v_id is null then
    insert into public.players (nickname, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos)
    values (
      v_nick,
      coalesce(p_player->>'peak_tier', 'SILVER'),
      nullif(p_player->>'peak_div', '')::int,
      coalesce(p_player->>'current_tier', 'SILVER'),
      nullif(p_player->>'current_div', '')::int,
      coalesce(p_player->>'main_pos', 'MID'),
      nullif(p_player->>'sub_pos', '')
    )
    returning * into v_row;
  else
    update public.players set
      nickname     = v_nick,
      peak_tier    = coalesce(p_player->>'peak_tier', peak_tier),
      peak_div     = case when p_player ? 'peak_div' then nullif(p_player->>'peak_div','')::int else peak_div end,
      current_tier = coalesce(p_player->>'current_tier', current_tier),
      current_div  = case when p_player ? 'current_div' then nullif(p_player->>'current_div','')::int else current_div end,
      main_pos     = coalesce(p_player->>'main_pos', main_pos),
      sub_pos      = case when p_player ? 'sub_pos' then nullif(p_player->>'sub_pos','') else sub_pos end,
      updated_at   = now()
    where id = v_id
    returning * into v_row;

    if not found then
      raise exception '선수를 찾을 수 없습니다.';
    end if;
  end if;

  return v_row;
exception
  when unique_violation then
    raise exception '이미 같은 닉네임의 선수가 있습니다.';
end;
$$;

create or replace function public.delete_player(p_passcode text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  delete from public.players where id = p_id;
end;
$$;

-- p_payload 예시
-- {
--   "played_on": "2026-12-11",
--   "note": "1차 내전",
--   "fear_mode": "fearless",
--   "blue_team": [{"id":"...","nickname":"...","pos":"TOP","tier":"플래티넘 2"}],
--   "red_team":  [...],
--   "sets": [{"set_no":1,"winner":"blue","blue_picks":{...},"red_picks":{...}}]
-- }
create or replace function public.save_match(p_passcode text, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id    uuid;
  v_blue  int := 0;
  v_red   int := 0;
  v_set   jsonb;
  v_win   text;
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_payload->'sets', 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(coalesce(p_payload->'sets', '[]'::jsonb)) = 0 then
    raise exception '세트 기록이 없습니다.';
  end if;

  insert into public.matches (played_on, blue_team, red_team, note)
  values (
    coalesce(nullif(p_payload->>'played_on', '')::date, current_date),
    coalesce(p_payload->'blue_team', '[]'::jsonb),
    coalesce(p_payload->'red_team', '[]'::jsonb),
    nullif(p_payload->>'note', '')
  )
  returning id into v_id;

  for v_set in select value from jsonb_array_elements(p_payload->'sets') loop
    v_win := nullif(v_set->>'winner', '');

    insert into public.match_sets (match_id, set_no, fear_mode, blue_picks, red_picks, winner)
    values (
      v_id,
      coalesce(nullif(v_set->>'set_no', '')::int, 1),
      coalesce(nullif(v_set->>'fear_mode', ''), nullif(p_payload->>'fear_mode', ''), 'fearless'),
      coalesce(v_set->'blue_picks', '{}'::jsonb),
      coalesce(v_set->'red_picks', '{}'::jsonb),
      v_win
    );

    if v_win = 'blue' then v_blue := v_blue + 1;
    elsif v_win = 'red' then v_red := v_red + 1;
    end if;
  end loop;

  update public.matches set blue_score = v_blue, red_score = v_red where id = v_id;

  return v_id;
end;
$$;

create or replace function public.delete_match(p_passcode text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  delete from public.matches where id = p_id;
end;
$$;

-- ------------------------------------------------------------
-- 6. 실행 권한
-- ------------------------------------------------------------
grant execute on function public.verify_admin(text)               to anon, authenticated;
grant execute on function public.admin_configured()               to anon, authenticated;
grant execute on function public.change_admin_passcode(text,text) to anon, authenticated;
grant execute on function public.upsert_player(text, jsonb)       to anon, authenticated;
grant execute on function public.delete_player(text, uuid)        to anon, authenticated;
grant execute on function public.save_match(text, jsonb)          to anon, authenticated;
grant execute on function public.delete_match(text, uuid)         to anon, authenticated;

-- 내부 헬퍼와 '암호 설정' 함수는 API로 노출하지 않습니다. (SQL Editor에서만 실행)
-- 기존 암호가 없는 틈에 남이 암호를 선점하는 것을 막습니다.
revoke all on function public._hash_passcode(text)     from public, anon, authenticated;
revoke all on function public._check_admin(text)       from public, anon, authenticated;
revoke all on function public.set_admin_passcode(text) from public, anon, authenticated;

-- ============================================================
--  7. 관리자 암호 설정 (딱 한 번)
--  아래 '1234' 를 원하는 암호(4자 이상)로 바꾼 뒤 실행하세요.
--  이미 설정했다면 이 줄은 건너뜁니다.
-- ============================================================
-- select public.set_admin_passcode('1234');
