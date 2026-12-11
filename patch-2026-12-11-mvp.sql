-- ============================================================
--  LOL CUSTOM — 추가 패치 (2026-12-11)
--  · 누구나 선수 추가 (add_player_public)
--  · 세트별 MVP 투표 (mvp_votes · vote_set_mvp · list_mvp_tally)
--
--  이미 쓰고 있는 DB에 그대로 실행하면 됩니다.
--  players / matches / match_sets / app_settings 는 건드리지 않습니다.
--  여러 번 실행해도 안전합니다.
--
--  Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 RUN.
-- ============================================================

-- ------------------------------------------------------------
-- 1) 세트별 MVP 투표 테이블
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
-- (토큰을 알면 남의 표를 바꿀 수 있으니 노출하면 안 됩니다.)
revoke all on public.mvp_votes from anon, authenticated;
grant select (id, set_id, candidate_nickname, created_at) on public.mvp_votes to anon, authenticated;

-- ------------------------------------------------------------
-- 2) 누구나 선수 추가 — insert 만 수행 (수정·삭제는 기존 관리자 함수)
-- ------------------------------------------------------------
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

  insert into public.players (nickname, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos)
  values (
    v_nick,
    v_peak,
    case when v_peak in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_peak_div, 4))) end,
    v_cur,
    case when v_cur in ('MASTER','GRANDMASTER','CHALLENGER') then null
         else least(4, greatest(1, coalesce(v_cur_div, 4))) end,
    v_main,
    v_sub
  )
  returning * into v_row;

  return v_row;
exception
  when unique_violation then
    raise exception '이미 같은 닉네임의 선수가 있습니다.';
end;
$$;

-- ------------------------------------------------------------
-- 3) 세트 MVP 투표 — 누구나. 브라우저 토큰 당 세트 1표, 표는 옮길 수 있음
-- ------------------------------------------------------------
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

  -- 이 경기에 나온 선수만 후보가 됩니다. 저장된 표기를 그대로 씁니다.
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

-- ------------------------------------------------------------
-- 4) 세트별·후보별 득표수 (토큰 없이 집계만)
-- ------------------------------------------------------------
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
-- 5) 실행 권한
-- ------------------------------------------------------------
grant execute on function public.add_player_public(jsonb)       to anon, authenticated;
grant execute on function public.vote_set_mvp(uuid, text, text) to anon, authenticated;
grant execute on function public.list_mvp_tally()               to anon, authenticated;
