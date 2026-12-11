-- ============================================================
--  LOL CUSTOM — 추가 패치 (2026-12-11)
--  · 선수 소속(affiliations 테이블 + players.affiliations 배열, 한 선수가 여러 소속 가능)
--  · 누구나 선수 추가 (add_player_public)
--  · 세트별 MVP 투표 (mvp_votes · vote_set_mvp · list_mvp_tally)
--  · 세트별 진영 교체 (match_sets.swap)
--
--  이미 쓰고 있는 DB에 그대로 실행하면 됩니다.
--  기존 데이터는 건드리지 않습니다. 여러 번 실행해도 안전합니다.
--
--  Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 RUN.
--
--  ⚠️ 이 파일은 2026-12-11 시점의 패치입니다. 나중에 실행한 patch-live-mvp.sql,
--     patch-host-role.sql, patch-riot-id.sql 이 바꿍 선수 저장 함수를 이 파일이
--     다시 옛 버전으로 덮어씁니다. 새 DB라면 schema.sql 전체를 쓰고,
--     꼭 이 파일을 다시 돌렸다면 그 뒤에 위 패치들을 다시 실행해 주세요.
-- ============================================================

-- ------------------------------------------------------------
-- 1) 소속
-- ------------------------------------------------------------
create table if not exists public.affiliations (
  name       text primary key,
  created_at timestamptz not null default now()
);

insert into public.affiliations (name) values ('석화고'), ('Newplay')
  on conflict (name) do nothing;

-- 선수는 소속을 여러 개 가질 수 있습니다. (예: {석화고,Newplay})
alter table public.players add column if not exists affiliations text[] not null default '{}'::text[];

alter table public.affiliations enable row level security;

drop policy if exists "affiliations public read" on public.affiliations;
create policy "affiliations public read" on public.affiliations
  for select to anon, authenticated using (true);

revoke all on public.affiliations from anon, authenticated;
grant select on public.affiliations to anon, authenticated;

-- ------------------------------------------------------------
-- 2) 세트별 MVP 투표 테이블 + 진영 교체 칼럼
-- ------------------------------------------------------------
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

alter table public.mvp_votes enable row level security;

drop policy if exists "mvp_votes public read" on public.mvp_votes;
create policy "mvp_votes public read" on public.mvp_votes
  for select to anon, authenticated using (true);

-- 투표자 토큰(voter_token)은 API로 읽을 수 없게 컬럼 단위로만 공개합니다.
revoke all on public.mvp_votes from anon, authenticated;
grant select (id, set_id, candidate_nickname, created_at) on public.mvp_votes to anon, authenticated;

-- 세트마다 블루/레드 진영을 바꿔 진행할 수 있습니다.
alter table public.match_sets add column if not exists swap boolean not null default false;

-- ------------------------------------------------------------
-- 3) 함수
--    · upsert_player / add_player_public : 소속 배열 저장
--    · add_affiliation / delete_affiliation : 소속 관리(관리자 전용)
--    · save_match : 세트별 swap(진영 교체) 저장
--    · vote_set_mvp / list_mvp_tally : 세트 MVP 투표(누구나)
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
  v_affils text[] := '{}'::text[];
begin
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
  end if;
  if v_nick is null then
    raise exception '닉네임을 입력하세요.';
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

  v_id := nullif(p_player->>'id', '')::uuid;

  if v_id is null then
    insert into public.players (nickname, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, affiliations)
    values (
      v_nick,
      coalesce(p_player->>'peak_tier', 'SILVER'),
      nullif(p_player->>'peak_div', '')::int,
      coalesce(p_player->>'current_tier', 'SILVER'),
      nullif(p_player->>'current_div', '')::int,
      coalesce(p_player->>'main_pos', 'MID'),
      nullif(p_player->>'sub_pos', ''),
      v_affils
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
      affiliations = case when p_player ? 'affiliations' then v_affils else affiliations end,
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
  v_peak     text := upper(nullif(trim(coalesce(p_player->>'peak_tier', '')), ''));
  v_cur      text := upper(nullif(trim(coalesce(p_player->>'current_tier', '')), ''));
  v_main     text := upper(nullif(trim(coalesce(p_player->>'main_pos', '')), ''));
  v_sub      text := upper(nullif(trim(coalesce(p_player->>'sub_pos', '')), ''));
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

  insert into public.players (nickname, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, affiliations)
  values (
    v_nick,
    v_peak,
    case when v_peak in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_peak_div, 4))) end,
    v_cur,
    case when v_cur in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_cur_div, 4))) end,
    v_main,
    v_sub,
    v_affils
  )
  returning * into v_row;

  return v_row;
exception
  when unique_violation then
    raise exception '이미 같은 닉네임의 선수가 있습니다.';
end;
$$;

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
-- 4) 실행 권한
-- ------------------------------------------------------------
grant execute on function public.upsert_player(text, jsonb)      to anon, authenticated;
grant execute on function public.add_player_public(jsonb)        to anon, authenticated;
grant execute on function public.add_affiliation(text, text)     to anon, authenticated;
grant execute on function public.delete_affiliation(text, text)  to anon, authenticated;
grant execute on function public.save_match(text, jsonb)         to anon, authenticated;
grant execute on function public.vote_set_mvp(uuid, text, text)  to anon, authenticated;
grant execute on function public.list_mvp_tally()                to anon, authenticated;

-- ------------------------------------------------------------
-- 5) (선택) 기존 선수 소속 한 번에 지정하기
--    이미 등록된 선수를 모두 '석화고'로 채우고 싶을 때만 아래 두 줄의
--    맨 앞 '-- ' 를 지우고 실행하세요. (지금은 주석 처리)
-- ------------------------------------------------------------
-- update public.players set affiliations = array['석화고'] where coalesce(array_length(affiliations,1),0) = 0;
-- select nickname, affiliations from public.players order by nickname;
