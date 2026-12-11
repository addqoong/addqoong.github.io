-- ============================================================
--  LOL CUSTOM — Supabase 스키마
--  Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--  (여러 번 실행해도 안전하도록 작성했습니다.)
--
--  구조
--   · affiliations : 선수 소속 (석화고 · Newplay …)
--   · players      : 내전 풀 선수
--   · matches      : 경기 1건 (팀 스냅샷 + 스코어)
--   · match_sets   : 세트별 챔피언 픽 / 승리 팀
--   · mvp_votes    : 세트별 MVP 투표 (voter_token 당 세트 1표)
--   · app_settings : 관리자·개최자 암호 해시 (공개 조회 불가)
--
--  읽기(SELECT)는 누구나, 쓰기는 암호를 검증하는
--  SECURITY DEFINER 함수로만 가능합니다.
--   · 관리자(admin)  : 전부 (선수 수정·삭제, 경기 저장·삭제, 소속 관리)
--   · 개최자(host)   : 선수 추가 + 팀 확정·세트 진행·경기 저장 (수정·삭제는 불가)
--   · 구경(viewer)   : 선수 추가(add_player_public) + 세트 MVP 투표(vote_set_mvp)
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------
-- 1. 테이블
-- ------------------------------------------------------------
create table if not exists public.affiliations (
  name       text primary key,
  created_at timestamptz not null default now()
);

insert into public.affiliations (name) values ('석화고'), ('Newplay')
  on conflict (name) do nothing;

create table if not exists public.players (
  id           uuid primary key default gen_random_uuid(),
  nickname     text not null,          -- 이름 (화면 표시용)
  riot_id      text,                   -- 롤 닉네임#태그 (로비 초대용 · 선택)
  affiliations text[] not null default '{}'::text[],
  peak_tier    text not null default 'SILVER'
               check (peak_tier in ('IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER')),
  peak_div     int  check (peak_div between 1 and 4),
  current_tier text not null default 'SILVER'
               check (current_tier in ('IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER')),
  current_div  int  check (current_div between 1 and 4),
  main_pos     text not null default 'MID'
               check (main_pos in ('TOP','JUNGLE','MID','ADC','SUPPORT')),
  sub_pos      text check (sub_pos in ('TOP','JUNGLE','MID','ADC','SUPPORT')),
  sub_positions text[] not null default '{}'::text[],   -- 부 포지션 (최대 4, 주 포지션 제외)
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists players_nickname_lower_key on public.players (lower(nickname));

-- 기존 DB에 소속 칼럼이 없을 때만 추가합니다.
alter table public.players add column if not exists affiliations text[] not null default '{}'::text[];

-- 기존 DB에 롤 닉네임(초대용) 칼럼이 없을 때만 추가합니다.
alter table public.players add column if not exists riot_id text;

-- 기존 DB에 부 포지션 배열 칼럼이 없을 때만 추가합니다.
alter table public.players add column if not exists sub_positions text[] not null default '{}'::text[];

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
  swap       boolean not null default false,       -- 이 세트에서 양 팀이 진영을 바꿔서 했는지
  created_at timestamptz not null default now(),
  unique (match_id, set_no)
);

-- 기존 DB에 swap 칼럼이 없을 때만 추가합니다.
alter table public.match_sets add column if not exists swap boolean not null default false;

create table if not exists public.mvp_votes (
  id                 uuid primary key default gen_random_uuid(),
  set_id             uuid not null references public.match_sets(id) on delete cascade,
  candidate_nickname text not null,
  voter_token        text not null check (length(voter_token) between 8 and 80),
  created_at         timestamptz not null default now(),
  unique (set_id, voter_token)          -- 브라우저 1개 = 세트당 1표
);

create index if not exists mvp_votes_set_idx  on public.mvp_votes (set_id);
create index if not exists mvp_votes_cand_idx on public.mvp_votes (set_id, candidate_nickname);

create table if not exists public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

-- 📅 내전 모집(예약) — 날짜별 모집 + 참가 신청
create table if not exists public.custom_events (
  id              uuid primary key default gen_random_uuid(),
  event_date      date not null,                        -- 내전 날짜 (예: 2026-12-17)
  event_time      text,                                 -- 시작 시간 '20:00' (선택)
  title           text,                                 -- 제목·메모 (선택, 예: 5판 3선 내전)
  target_count    int  not null default 10,             -- 목표 인원
  status          text not null default 'open'
                  check (status in ('open', 'closed')), -- 모집중 / 마감
  created_by_role text,                                 -- 'admin' | 'host'
  created_at      timestamptz not null default now()
);

create index if not exists custom_events_date_idx on public.custom_events (event_date, event_time);

create table if not exists public.custom_event_signups (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.custom_events(id) on delete cascade,
  player_id  uuid not null references public.players(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (event_id, player_id)                          -- 같은 선수는 모집당 1번
);

create index if not exists custom_event_signups_event_idx
  on public.custom_event_signups (event_id, created_at);

-- ------------------------------------------------------------
-- 2. RLS — 읽기는 공개, 쓰기는 함수로만
-- ------------------------------------------------------------
alter table public.players      enable row level security;
alter table public.affiliations enable row level security;
alter table public.matches      enable row level security;
alter table public.match_sets   enable row level security;
alter table public.mvp_votes    enable row level security;
alter table public.app_settings enable row level security;
alter table public.custom_events        enable row level security;
alter table public.custom_event_signups enable row level security;

drop policy if exists "players public read"       on public.players;
drop policy if exists "affiliations public read" on public.affiliations;
drop policy if exists "matches public read"       on public.matches;
drop policy if exists "match_sets public read"    on public.match_sets;
drop policy if exists "mvp_votes public read"     on public.mvp_votes;
drop policy if exists "custom_events public read"        on public.custom_events;
drop policy if exists "custom_event_signups public read" on public.custom_event_signups;

create policy "players public read"       on public.players      for select to anon, authenticated using (true);
create policy "affiliations public read" on public.affiliations for select to anon, authenticated using (true);
create policy "matches public read"       on public.matches      for select to anon, authenticated using (true);
create policy "match_sets public read"    on public.match_sets   for select to anon, authenticated using (true);
create policy "mvp_votes public read"     on public.mvp_votes    for select to anon, authenticated using (true);
create policy "custom_events public read"        on public.custom_events        for select to anon, authenticated using (true);
create policy "custom_event_signups public read" on public.custom_event_signups for select to anon, authenticated using (true);

-- app_settings(암호 해시)는 정책을 만들지 않습니다 → anon 조회 차단.
-- 테이블 권한도 회수해 둡니다.
revoke all on public.app_settings from anon, authenticated;
grant select on public.players, public.affiliations, public.matches, public.match_sets to anon, authenticated;

-- 모집: 읽기만 공개. 직접 INSERT/UPDATE/DELETE 는 막고 함수(create_custom_event …)로만 씁니다.
revoke all on public.custom_events        from anon, authenticated;
revoke all on public.custom_event_signups from anon, authenticated;
grant select on public.custom_events, public.custom_event_signups to anon, authenticated;

-- mvp_votes: 투표자 토큰(voter_token)은 API로 못 읽게 컬럼 단위로만 공개합니다.
-- (토큰을 알면 남의 표를 바꿀 수 있으니 절대 노출하면 안 됩니다.)
revoke all on public.mvp_votes from anon, authenticated;
grant select (id, set_id, candidate_nickname, created_at) on public.mvp_votes to anon, authenticated;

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
-- 4-1. 개최자(host) — 경기 진행·기록만. 수정·삭제는 불가
-- ------------------------------------------------------------
create or replace function public._check_host(p_passcode text)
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
  select value into v_hash from public.app_settings where key = 'host_passcode_hash';
  if v_hash is null then
    return false;
  end if;
  return v_hash = public._hash_passcode(p_passcode);
end;
$$;

create or replace function public._check_host_or_admin(p_passcode text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  return public._check_host(p_passcode) or public._check_admin(p_passcode);
end;
$$;

-- 개최자 암호가 아직 없을 때만 설정합니다.
create or replace function public.set_host_passcode(p_passcode text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_passcode is null or length(trim(p_passcode)) < 4 then
    raise exception '암호는 4자 이상이어야 합니다.';
  end if;
  if exists (select 1 from public.app_settings where key = 'host_passcode_hash') then
    raise notice '이미 개최자 암호가 설정되어 있습니다. 그대로 둡니다.';
    return;
  end if;

  insert into public.app_settings (key, value)
  values ('host_passcode_hash', public._hash_passcode(p_passcode))
  on conflict (key) do update set value = excluded.value, updated_at = now();
end;
$$;

-- 개최자 암호 변경 — 기존 개최자 암호 또는 관리자 암호로만
create or replace function public.change_host_passcode(p_old text, p_new text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._check_host_or_admin(p_old) then
    raise exception '개최자 또는 관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if p_new is null or length(trim(p_new)) < 4 then
    raise exception '새 암호는 4자 이상이어야 합니다.';
  end if;

  insert into public.app_settings (key, value)
  values ('host_passcode_hash', public._hash_passcode(p_new))
  on conflict (key) do update set value = excluded.value, updated_at = now();
end;
$$;

-- 역할 확인 — 'admin' | 'host' | 'none'
create or replace function public.verify_role(p_passcode text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if public._check_admin(p_passcode) then
    return 'admin';
  end if;
  if public._check_host(p_passcode) then
    return 'host';
  end if;
  return 'none';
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
  v_row      public.players;
  v_id       uuid;
  v_nick     text := nullif(trim(coalesce(p_player->>'nickname', '')), '');
  v_riot     text := nullif(trim(coalesce(p_player->>'riot_id', '')), '');
  v_pos      text[] := array['TOP','JUNGLE','MID','ADC','SUPPORT'];
  v_main     text;
  v_subs     text[] := '{}'::text[];
  v_subs_set boolean := false;
  v_one      text;
  v_affils   text[] := '{}'::text[];
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_nick is null then
    raise exception '닉네임을 입력하세요.';
  end if;
  if length(v_riot) > 40 then
    raise exception '롤 닉네임은 40자까지 입력할 수 있습니다.';
  end if;

  v_id := nullif(p_player->>'id', '')::uuid;

  -- 주 포지션 — 값을 안 보내면 기존 값을 그대로 둡니다.
  v_main := upper(nullif(trim(coalesce(p_player->>'main_pos', '')), ''));
  if v_main is null and v_id is not null then
    select main_pos into v_main from public.players where id = v_id;
  end if;
  v_main := coalesce(v_main, 'MID');
  if not (v_main = any(v_pos)) then
    raise exception '주 포지션 값이 올바르지 않습니다.';
  end if;

  -- 부 포지션 — 배열(최대 4개, 주 포지션 제외) 우선, 없으면 예전 단일 값(sub_pos)
  if jsonb_typeof(coalesce(p_player->'sub_positions', 'null'::jsonb)) = 'array' then
    v_subs_set := true;
    for v_one in select upper(btrim(e)) from jsonb_array_elements_text(p_player->'sub_positions') e loop
      if v_one = '' or v_one = v_main or v_one = any(v_subs) then
        continue;
      end if;
      if not (v_one = any(v_pos)) then
        raise exception '부 포지션 값이 올바르지 않습니다.';
      end if;
      v_subs := v_subs || v_one;
    end loop;
    if coalesce(array_length(v_subs, 1), 0) > 4 then
      raise exception '부 포지션은 4개까지 선택할 수 있습니다.';
    end if;
  elsif p_player ? 'sub_pos' then
    v_subs_set := true;
    v_one := upper(nullif(trim(coalesce(p_player->>'sub_pos', '')), ''));
    if v_one is not null then
      if not (v_one = any(v_pos)) then
        raise exception '부 포지션 값이 올바르지 않습니다.';
      end if;
      if v_one = v_main then
        raise exception '부 포지션은 주 포지션과 달라야 합니다.';
      end if;
      v_subs := array[v_one];
    end if;
  end if;

  -- 소속: 등록된 소속만, 중복 제거, 최대 5개
  if jsonb_typeof(coalesce(p_player->'affiliations', 'null'::jsonb)) = 'array' then
    select coalesce(array_agg(s.nm order by s.nm), '{}'::text[])
      into v_affils
      from (
        select distinct btrim(e) as nm
          from jsonb_array_elements_text(p_player->'affiliations') e
         where btrim(e) <> ''
           and exists (select 1 from public.affiliations a where a.name = btrim(e))
      ) s;
  end if;
  if coalesce(array_length(v_affils, 1), 0) > 5 then
    raise exception '소속은 5개까지 선택할 수 있습니다.';
  end if;

  if v_id is null then
    insert into public.players (nickname, riot_id, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, sub_positions, affiliations)
    values (
      v_nick,
      v_riot,
      coalesce(p_player->>'peak_tier', 'SILVER'),
      nullif(p_player->>'peak_div', '')::int,
      coalesce(p_player->>'current_tier', 'SILVER'),
      nullif(p_player->>'current_div', '')::int,
      v_main,
      nullif(v_subs[1], ''),
      v_subs,
      v_affils
    )
    returning * into v_row;
  else
    update public.players set
      nickname      = v_nick,
      riot_id       = case when p_player ? 'riot_id' then v_riot else riot_id end,
      peak_tier     = coalesce(p_player->>'peak_tier', peak_tier),
      peak_div      = case when p_player ? 'peak_div' then nullif(p_player->>'peak_div','')::int else peak_div end,
      current_tier  = coalesce(p_player->>'current_tier', current_tier),
      current_div   = case when p_player ? 'current_div' then nullif(p_player->>'current_div','')::int else current_div end,
      main_pos      = v_main,
      sub_pos       = case when v_subs_set then nullif(v_subs[1], '') else sub_pos end,
      sub_positions = case when v_subs_set then v_subs else sub_positions end,
      affiliations  = case when p_player ? 'affiliations' then v_affils else affiliations end,
      updated_at    = now()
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

-- 누구나 선수 추가 — insert 만 수행합니다. (수정·삭제는 위 관리자 함수)
create or replace function public.add_player_public(p_player jsonb)
returns public.players
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row      public.players;
  v_tiers    text[] := array['IRON','BRONZE','SILVER','GOLD','PLATINUM','EMERALD','DIAMOND','MASTER','GRANDMASTER','CHALLENGER'];
  v_pos      text[] := array['TOP','JUNGLE','MID','ADC','SUPPORT'];
  v_nick     text := nullif(regexp_replace(trim(coalesce(p_player->>'nickname', '')), '\s+', ' ', 'g'), '');
  v_riot     text := nullif(trim(coalesce(p_player->>'riot_id', '')), '');
  v_peak     text := upper(nullif(trim(coalesce(p_player->>'peak_tier', '')), ''));
  v_cur      text := upper(nullif(trim(coalesce(p_player->>'current_tier', '')), ''));
  v_main     text := upper(nullif(trim(coalesce(p_player->>'main_pos', '')), ''));
  v_sub      text := upper(nullif(trim(coalesce(p_player->>'sub_pos', '')), ''));
  v_subs     text[] := '{}'::text[];
  v_one      text;
  v_affils   text[] := '{}'::text[];
  v_peak_div int  := nullif(regexp_replace(coalesce(p_player->>'peak_div', ''), '\D', '', 'g'), '')::int;
  v_cur_div  int  := nullif(regexp_replace(coalesce(p_player->>'current_div', ''), '\D', '', 'g'), '')::int;
begin
  if (select count(*) from public.players) >= 300 then
    raise exception '선수는 최대 300명까지 등록할 수 있습니다. 관리자에게 문의해 주세요.';
  end if;
  if v_nick is null then
    raise exception '닉네임을 입력하세요.';
  end if;
  if length(v_nick) > 24 then
    raise exception '닉네임은 24자까지 입력할 수 있습니다.';
  end if;
  if length(v_riot) > 40 then
    raise exception '롤 닉네임은 40자까지 입력할 수 있습니다.';
  end if;

  v_peak := coalesce(v_peak, 'SILVER');
  v_cur  := coalesce(v_cur, 'SILVER');
  v_main := coalesce(v_main, 'MID');

  if not (v_peak = any(v_tiers)) then
    raise exception '최고 티어 값이 올바르지 않습니다.';
  end if;
  if not (v_cur = any(v_tiers)) then
    raise exception '현재 티어 값이 올바르지 않습니다.';
  end if;
  if not (v_main = any(v_pos)) then
    raise exception '주 포지션 값이 올바르지 않습니다.';
  end if;
  if v_sub is not null and not (v_sub = any(v_pos)) then
    raise exception '부 포지션 값이 올바르지 않습니다.';
  end if;
  if v_sub is not null and v_sub = v_main then
    raise exception '부 포지션은 주 포지션과 달라야 합니다.';
  end if;

  -- 부 포지션 — 배열(최대 4개, 주 포지션 제외) 우선, 없으면 예전 단일 값(sub_pos)
  if jsonb_typeof(coalesce(p_player->'sub_positions', 'null'::jsonb)) = 'array' then
    for v_one in select upper(btrim(e)) from jsonb_array_elements_text(p_player->'sub_positions') e loop
      if v_one = '' or v_one = v_main or v_one = any(v_subs) then
        continue;
      end if;
      if not (v_one = any(v_pos)) then
        raise exception '부 포지션 값이 올바르지 않습니다.';
      end if;
      v_subs := v_subs || v_one;
    end loop;
    if coalesce(array_length(v_subs, 1), 0) > 4 then
      raise exception '부 포지션은 4개까지 선택할 수 있습니다.';
    end if;
  elsif v_sub is not null then
    v_subs := array[v_sub];
  end if;

  -- 소속: 등록된 소속만, 중복 제거, 최대 5개
  if jsonb_typeof(coalesce(p_player->'affiliations', 'null'::jsonb)) = 'array' then
    select coalesce(array_agg(s.nm order by s.nm), '{}'::text[])
      into v_affils
      from (
        select distinct btrim(e) as nm
          from jsonb_array_elements_text(p_player->'affiliations') e
         where btrim(e) <> ''
           and exists (select 1 from public.affiliations a where a.name = btrim(e))
      ) s;
  end if;
  if coalesce(array_length(v_affils, 1), 0) > 5 then
    raise exception '소속은 5개까지 선택할 수 있습니다.';
  end if;

  insert into public.players (nickname, riot_id, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, sub_positions, affiliations)
  values (
    v_nick,
    v_riot,
    v_peak,
    case when v_peak in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_peak_div, 4))) end,
    v_cur,
    case when v_cur in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_cur_div, 4))) end,
    v_main,
    nullif(v_subs[1], ''),
    v_subs,
    v_affils
  )
  returning * into v_row;

  return v_row;
exception
  when unique_violation then
    raise exception '이미 같은 닉네임의 선수가 있습니다.';
end;
$$;

-- 소속 관리 (관리자 전용)
create or replace function public.add_affiliation(p_passcode text, p_name text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := nullif(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception '소속 이름을 입력하세요.';
  end if;
  if length(v_name) > 20 then
    raise exception '소속 이름은 20자까지 입력할 수 있습니다.';
  end if;
  if exists (select 1 from public.affiliations where lower(name) = lower(v_name)) then
    raise exception '이미 있는 소속입니다.';
  end if;

  insert into public.affiliations (name) values (v_name);
end;
$$;

create or replace function public.delete_affiliation(p_passcode text, p_name text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_real text;
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_name is null then
    raise exception '삭제할 소속을 지정하세요.';
  end if;

  select name into v_real from public.affiliations where lower(name) = lower(v_name);
  if v_real is null then
    raise exception '해당 소속을 찾을 수 없습니다.';
  end if;

  -- 이 소속을 가진 선수에서는 소속만 빼고, 선수는 그대로 둡니다.
  update public.players
     set affiliations = array_remove(affiliations, v_real), updated_at = now()
   where affiliations @> array[v_real];

  delete from public.affiliations where name = v_real;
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
  if not public._check_host_or_admin(p_passcode) then
    raise exception '개최자 또는 관리자 암호가 올바르지 않습니다.' using errcode = '42501';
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

    insert into public.match_sets (match_id, set_no, fear_mode, blue_picks, red_picks, winner, swap)
    values (
      v_id,
      coalesce(nullif(v_set->>'set_no', '')::int, 1),
      coalesce(nullif(v_set->>'fear_mode', ''), nullif(p_payload->>'fear_mode', ''), 'fearless'),
      coalesce(v_set->'blue_picks', '{}'::jsonb),
      coalesce(v_set->'red_picks', '{}'::jsonb),
      v_win,
      coalesce((v_set->>'swap')::boolean, false)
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

-- 진행 중 저장 — 세트가 끝날 때마다 같은 경기에 세트를 추가/업데이트합니다.
--   · p_match_id 가 null 이면 새 경기를 만듭니다.
--   · 같은 경기면 match_sets 를 (match_id, set_no) 기준 upsert 해서 **세트 id 를 유지**합니다.
--     → Set 1 의 MVP 투표가 Set 2 를 저장해도 사라지지 않습니다.
create or replace function public.save_match_progress(p_passcode text, p_match_id uuid, p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id  uuid := p_match_id;
  v_set jsonb;
  v_win text;
begin
  if not public._check_host_or_admin(p_passcode) then
    raise exception '개최자 또는 관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_payload->'sets', 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(coalesce(p_payload->'sets', '[]'::jsonb)) = 0 then
    raise exception '세트 기록이 없습니다.';
  end if;

  if v_id is null then
    insert into public.matches (played_on, blue_team, red_team, note)
    values (
      coalesce(nullif(p_payload->>'played_on', '')::date, current_date),
      coalesce(p_payload->'blue_team', '[]'::jsonb),
      coalesce(p_payload->'red_team', '[]'::jsonb),
      nullif(p_payload->>'note', '')
    )
    returning id into v_id;
  else
    if not exists (select 1 from public.matches where id = v_id) then
      raise exception '해당 경기를 찾을 수 없습니다.';
    end if;
    update public.matches set
      played_on = coalesce(nullif(p_payload->>'played_on', '')::date, played_on),
      blue_team = coalesce(p_payload->'blue_team', blue_team),
      red_team  = coalesce(p_payload->'red_team', red_team),
      note      = nullif(p_payload->>'note', '')
    where id = v_id;
  end if;

  for v_set in select value from jsonb_array_elements(p_payload->'sets') loop
    v_win := nullif(v_set->>'winner', '');

    insert into public.match_sets (match_id, set_no, fear_mode, blue_picks, red_picks, winner, swap)
    values (
      v_id,
      coalesce(nullif(v_set->>'set_no', '')::int, 1),
      coalesce(nullif(v_set->>'fear_mode', ''), nullif(p_payload->>'fear_mode', ''), 'fearless'),
      coalesce(v_set->'blue_picks', '{}'::jsonb),
      coalesce(v_set->'red_picks', '{}'::jsonb),
      v_win,
      coalesce((v_set->>'swap')::boolean, false)
    )
    on conflict (match_id, set_no) do update set
      fear_mode  = excluded.fear_mode,
      blue_picks = excluded.blue_picks,
      red_picks  = excluded.red_picks,
      winner     = excluded.winner,
      swap       = excluded.swap;
  end loop;

  update public.matches m set
    blue_score = (select count(*) from public.match_sets s where s.match_id = m.id and s.winner = 'blue'),
    red_score  = (select count(*) from public.match_sets s where s.match_id = m.id and s.winner = 'red')
  where m.id = v_id;

  return v_id;
end;
$$;

-- 세트 MVP 투표 — 누구나. 브라우저 토큰(voter_token) 당 세트 1표,
-- 다시 던지면 그 표가 다른 선수로 옮겨갑니다. (insert/update 만, delete 없음)
create or replace function public.vote_set_mvp(p_set_id uuid, p_nickname text, p_voter_token text)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_match uuid;
  v_nick  text := nullif(trim(coalesce(p_nickname, '')), '');
  v_token text := nullif(trim(coalesce(p_voter_token, '')), '');
  v_canon text;
begin
  if v_token is null or length(v_token) < 8 or length(v_token) > 80 then
    raise exception '투표 식별자가 올바르지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.' using errcode = '22023';
  end if;
  if v_nick is null then
    raise exception 'MVP로 투표할 선수를 선택하세요.';
  end if;

  select s.match_id into v_match from public.match_sets s where s.id = p_set_id;
  if v_match is null then
    raise exception '해당 세트를 찾을 수 없습니다.';
  end if;

  -- 이 경기에 나온 선수만 후보가 됩니다. 저장돼 있는 표기를 그대로 씁니다.
  select e->>'nickname' into v_canon
    from public.matches m
    cross join lateral jsonb_array_elements(
      coalesce(m.blue_team, '[]'::jsonb) || coalesce(m.red_team, '[]'::jsonb)
    ) e
   where m.id = v_match
     and lower(trim(e->>'nickname')) = lower(v_nick)
   limit 1;

  if v_canon is null then
    raise exception '이 경기에 참가한 선수에게만 투표할 수 있습니다.';
  end if;

  insert into public.mvp_votes (set_id, candidate_nickname, voter_token)
  values (p_set_id, v_canon, v_token)
  on conflict (set_id, voter_token)
  do update set candidate_nickname = excluded.candidate_nickname, created_at = now();

  return v_canon;
end;
$$;

-- 세트별·후보별 득표수 (토큰 없이 집계만 돌려줍니다)
create or replace function public.list_mvp_tally()
returns table (set_id uuid, candidate_nickname text, votes int)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select v.set_id, v.candidate_nickname, count(*)::int
    from public.mvp_votes v
   group by v.set_id, v.candidate_nickname;
$$;

-- ------------------------------------------------------------
-- 5-1. 📅 내전 모집(예약)
--   · 모집 열기 / 마감·재개 : 개최자 또는 관리자
--   · 모집 삭제            : 관리자만
--   · 참가 신청 / 취소      : 누구나 (모집중일 때만)
-- ------------------------------------------------------------
create or replace function public.create_custom_event(
  p_pass   text,
  p_date   date,
  p_time   text,
  p_title  text,
  p_target int
)
returns public.custom_events
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row    public.custom_events;
  v_time   text := nullif(btrim(coalesce(p_time, '')), '');
  v_title  text := nullif(regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g'), '');
  v_target int  := coalesce(p_target, 10);
  v_role   text;
  v_open   int;
begin
  if not public._check_host_or_admin(p_pass) then
    raise exception '개최자 또는 관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;

  if p_date is null then
    raise exception '모집할 날짜를 선택하세요.';
  end if;
  if p_date < current_date - 1 or p_date > current_date + 366 then
    raise exception '모집 날짜는 오늘부터 1년 안에서 고를 수 있습니다.';
  end if;

  -- 시간 표기 정리 — '8:00' / '2000' / '20:00' 모두 '20:00' 으로
  if v_time ~ '^[0-9]{1,2}:[0-9]{2}$' then
    v_time := lpad(split_part(v_time, ':', 1), 2, '0') || ':' || split_part(v_time, ':', 2);
  elsif v_time ~ '^[0-9]{4}$' then
    v_time := substr(v_time, 1, 2) || ':' || substr(v_time, 3, 2);
  end if;
  if v_time is not null and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception '시간은 20:00 형식으로 입력하세요.';
  end if;

  if v_title is not null and length(v_title) > 60 then
    raise exception '제목·메모는 60자까지 입력할 수 있습니다.';
  end if;

  if v_target < 2 or v_target > 30 then
    raise exception '목표 인원은 2명에서 30명 사이로 정하세요.';
  end if;

  select count(*) into v_open from public.custom_events where status = 'open';
  if v_open >= 50 then
    raise exception '모집중인 내전은 동시에 50개까지 열 수 있습니다. 닫은 모집을 정리해 주세요.';
  end if;

  v_role := case when public._check_admin(p_pass) then 'admin' else 'host' end;

  insert into public.custom_events (event_date, event_time, title, target_count, status, created_by_role)
  values (p_date, v_time, v_title, v_target, 'open', v_role)
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.set_custom_event_status(
  p_pass     text,
  p_event_id uuid,
  p_status   text
)
returns public.custom_events
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row    public.custom_events;
  v_status text := lower(btrim(coalesce(p_status, '')));
begin
  if not public._check_host_or_admin(p_pass) then
    raise exception '개최자 또는 관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_status not in ('open', 'closed') then
    raise exception '상태 값이 올바르지 않습니다. (open / closed)';
  end if;
  if p_event_id is null then
    raise exception '바꿀 모집을 지정하세요.';
  end if;

  update public.custom_events
     set status = v_status
   where id = p_event_id
  returning * into v_row;

  if v_row.id is null then
    raise exception '해당 모집을 찾을 수 없습니다.';
  end if;

  return v_row;
end;
$$;

create or replace function public.delete_custom_event(p_pass text, p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public._check_admin(p_pass) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;

  delete from public.custom_events where id = p_event_id;
  if not found then
    raise exception '해당 모집을 찾을 수 없습니다.';
  end if;
end;
$$;

create or replace function public.join_custom_event(p_event_id uuid, p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_status text;
  v_count  int;
begin
  if p_event_id is null or p_player_id is null then
    raise exception '모집과 선수를 지정하세요.';
  end if;

  select status into v_status from public.custom_events where id = p_event_id;
  if v_status is null then
    raise exception '해당 모집을 찾을 수 없습니다.';
  end if;
  if v_status <> 'open' then
    raise exception '마감된 모집에는 참가 신청할 수 없습니다.';
  end if;

  if not exists (select 1 from public.players where id = p_player_id) then
    raise exception '등록된 선수만 참가 신청할 수 있습니다. 플레이어 탭에서 먼저 등록해 주세요.';
  end if;

  select count(*) into v_count from public.custom_event_signups where event_id = p_event_id;
  if v_count >= 60 then
    raise exception '한 모집의 참가 신청은 60명까지입니다.';
  end if;

  insert into public.custom_event_signups (event_id, player_id)
  values (p_event_id, p_player_id)
  on conflict (event_id, player_id) do nothing;
end;
$$;

create or replace function public.leave_custom_event(p_event_id uuid, p_player_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_status text;
begin
  if p_event_id is null or p_player_id is null then
    raise exception '모집과 선수를 지정하세요.';
  end if;

  select status into v_status from public.custom_events where id = p_event_id;
  if v_status is null then
    raise exception '해당 모집을 찾을 수 없습니다.';
  end if;
  if v_status <> 'open' then
    raise exception '마감된 모집에서는 참가를 취소할 수 없습니다.';
  end if;

  delete from public.custom_event_signups
   where event_id = p_event_id
     and player_id = p_player_id;
end;
$$;

-- ------------------------------------------------------------
-- 6. 실행 권한
-- ------------------------------------------------------------
grant execute on function public.verify_admin(text)               to anon, authenticated;
grant execute on function public.verify_role(text)                to anon, authenticated;
grant execute on function public.admin_configured()               to anon, authenticated;
grant execute on function public.change_admin_passcode(text,text) to anon, authenticated;
grant execute on function public.change_host_passcode(text,text)  to anon, authenticated;
grant execute on function public.upsert_player(text, jsonb)       to anon, authenticated;
grant execute on function public.delete_player(text, uuid)        to anon, authenticated;
grant execute on function public.save_match(text, jsonb)          to anon, authenticated;
grant execute on function public.save_match_progress(text, uuid, jsonb) to anon, authenticated;
grant execute on function public.delete_match(text, uuid)         to anon, authenticated;
-- 공개 기능: 선수 추가 · 세트 MVP 투표 · 득표 집계
grant execute on function public.add_player_public(jsonb)              to anon, authenticated;
grant execute on function public.vote_set_mvp(uuid, text, text)        to anon, authenticated;
grant execute on function public.list_mvp_tally()                      to anon, authenticated;
-- 소속 관리: 관리자 암호 확인 후 실행
grant execute on function public.add_affiliation(text, text)          to anon, authenticated;
grant execute on function public.delete_affiliation(text, text)       to anon, authenticated;
-- 📅 내전 모집: 열기·마감은 개최자/관리자, 삭제는 관리자, 신청·취소는 누구나 (함수 안에서 검사)
grant execute on function public.create_custom_event(text, date, text, text, int) to anon, authenticated;
grant execute on function public.set_custom_event_status(text, uuid, text)        to anon, authenticated;
grant execute on function public.delete_custom_event(text, uuid)                  to anon, authenticated;
grant execute on function public.join_custom_event(uuid, uuid)                    to anon, authenticated;
grant execute on function public.leave_custom_event(uuid, uuid)                   to anon, authenticated;

-- 내부 헬퍼와 '암호 설정' 함수는 API로 노출하지 않습니다. (SQL Editor에서만 실행)
-- 기존 암호가 없는 틈에 남이 암호를 선점하는 것을 막습니다.
revoke all on function public._hash_passcode(text)     from public, anon, authenticated;
revoke all on function public._check_admin(text)       from public, anon, authenticated;
revoke all on function public._check_host(text)        from public, anon, authenticated;
revoke all on function public._check_host_or_admin(text) from public, anon, authenticated;
revoke all on function public.set_admin_passcode(text) from public, anon, authenticated;
revoke all on function public.set_host_passcode(text)  from public, anon, authenticated;

-- ============================================================
--  7. 암호 설정 (딱 한 번)
--  아래 '1234' 를 원하는 암호(4자 이상)로 바꾼 뒤 실행하세요.
--  이미 설정했다면 이 줄은 건너뜁니다.
-- ============================================================
-- select public.set_admin_passcode('1234');
-- select public.set_host_passcode('5678');   -- 개최자(경기 진행·기록) 암호

-- ============================================================
--  8. 실시간 반영 (Realtime) — publication 등록
--  아래 블록은 patch-realtime.sql 과 같은 내용입니다.
--  여러 번 실행해도 안전합니다. (이미 추가된 테이블은 건너뜀)
-- ============================================================
do $$
declare
  tbl      text;
  realtime_tables text[] := array[
    'players',
    'affiliations',
    'matches',
    'match_sets',
    'mvp_votes',
    'custom_events',
    'custom_event_signups'
  ];
begin
  -- Realtime 이 꺼져 있는 프로젝트라면 publication 자체가 없습니다.
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'supabase_realtime publication 이 없습니다. Supabase 대시보드 → Database → Replication 에서 Realtime 을 켜 주세요. (앱은 4초 자동 동기화로 계속 동작합니다)';
    return;
  end if;

  foreach tbl in array realtime_tables loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
      raise notice '% 테이블을 실시간 구독에 추가했습니다.', tbl;
    exception
      when duplicate_object then
        raise notice '% 테이블은 이미 실시간 구독에 있습니다. (건너뜀)', tbl;
      when undefined_table then
        raise notice '% 테이블이 없습니다. schema.sql 을 먼저 실행한 뒤 다시 실행해 주세요. (건너뜀)', tbl;
    end;
  end loop;
end $$;

-- ------------------------------------------------------------
--  확인 (선택) — 아래 표에 7개 테이블이 모두 보이면 정상입니다.
-- ------------------------------------------------------------
-- select schemaname, tablename
--   from pg_publication_tables
--  where pubname = 'supabase_realtime'
--  order by tablename;
