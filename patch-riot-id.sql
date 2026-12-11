-- ============================================================
--  LOL CUSTOM — 롤 닉네임#태그(초대용) 패치
--  Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--  여러 번 실행해도 안전합니다. (기존 선수·경기 기록은 건드리지 않습니다)
--
--  추가되는 것
--   · players.riot_id  — 롤 닉네임#태그 (로비 초대용, 선택 입력, 최대 40자)
--   · add_player_public / upsert_player 가 riot_id 를 함께 저장
--
--  화면 표시는 그대로 players.nickname(이름)만 씁니다.
--  riot_id 는 플레이어 표의 복사 칩과, 세트 진행 화면의
--  「📋 초대용 롤닉 복사」 버튼에만 쓰입니다.
-- ============================================================

-- ------------------------------------------------------------
-- 1. 칼럼 추가 — 없을 때만
-- ------------------------------------------------------------
alter table public.players add column if not exists riot_id text;

-- ------------------------------------------------------------
-- 2. 선수 저장 함수 — riot_id 함께 저장 (없던 칼럼이라 패치 전 값은 null)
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
  v_riot text := nullif(trim(coalesce(p_player->>'riot_id', '')), '');
  v_affils text[] := '{}'::text[];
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
    insert into public.players (nickname, riot_id, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, affiliations)
    values (
      v_nick,
      v_riot,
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
      riot_id      = case when p_player ? 'riot_id' then v_riot else riot_id end,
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
  v_riot     text := nullif(trim(coalesce(p_player->>'riot_id', '')), '');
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

  insert into public.players (nickname, riot_id, peak_tier, peak_div, current_tier, current_div, main_pos, sub_pos, affiliations)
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

-- ------------------------------------------------------------
-- 3. 실행 권한 (이미 있으면 그대로)
-- ------------------------------------------------------------
grant execute on function public.upsert_player(text, jsonb) to anon, authenticated;
grant execute on function public.add_player_public(jsonb)   to anon, authenticated;

-- ------------------------------------------------------------
-- 4. 확인 — riot_id 칼럼이 생겼는지
-- ------------------------------------------------------------
-- select id, nickname, riot_id from public.players order by created_at limit 20;
