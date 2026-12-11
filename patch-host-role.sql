-- ============================================================
--  LOL CUSTOM — 개최자(host) 역할 패치
--  Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--  여러 번 실행해도 안전합니다. (기존 선수·경기 기록은 건드리지 않습니다)
--
--  역할
--   · 구경   (암호 없음)   : 보기 · 선수 추가(add_player_public) · MVP 투표(vote_set_mvp)
--   · 개최자 (001122)      : 구경 + 팀 확정 · 세트 진행(피어리스·진영 교체)
--                           + 세트 저장(save_match_progress) · 경기 저장(save_match)
--                           ✗ 선수 수정·삭제, 경기 삭제, 소속 관리
--   · 관리자 (기존 암호)   : 전부 (개최자 기능 + 선수 수정·삭제 + 경기 삭제 + 소속 관리)
--
--  ※ 암호는 app_settings 에 SHA-256 해시로만 저장되고,
--    app_settings 는 anon/authenticated 조회 권한이 없어 API로 읽을 수 없습니다.
-- ============================================================

-- ------------------------------------------------------------
-- 0. 암호 해시 보관 테이블 — 공개 조회 차단 유지
-- ------------------------------------------------------------
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
-- app_settings 에는 정책(policy)을 만들지 않습니다 → anon SELECT 불가.

-- ------------------------------------------------------------
-- 1. 내부 헬퍼 — 개최자 / 개최자+관리자 확인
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

-- ------------------------------------------------------------
-- 2. 개최자 암호 관리
-- ------------------------------------------------------------
-- 개최자 암호가 아직 없을 때만 설정합니다. (이미 있으면 그대로 둡니다)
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

-- 개최자 암호 변경 — 기존 개최자 암호 또는 관리자 암호로만 바꿀 수 있습니다.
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

-- ------------------------------------------------------------
-- 3. 역할 확인 — 프런트엔드가 이 함수로 모드를 가릅니다
--    returns 'admin' | 'host' | 'none'
-- ------------------------------------------------------------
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
-- 4. 세트 저장 · 경기 저장 — 개최자 또는 관리자
--    (선수 수정·삭제 / 경기 삭제 / 소속 관리는 계속 관리자만입니다)
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 5. 실행 권한
-- ------------------------------------------------------------
grant execute on function public.verify_role(text)                       to anon, authenticated;
grant execute on function public.change_host_passcode(text, text)        to anon, authenticated;
grant execute on function public.save_match(text, jsonb)                 to anon, authenticated;
grant execute on function public.save_match_progress(text, uuid, jsonb)  to anon, authenticated;

-- 내부 헬퍼와 '암호 설정' 함수는 API로 노출하지 않습니다. (SQL Editor에서만 실행)
revoke all on function public._check_host(text)           from public, anon, authenticated;
revoke all on function public._check_host_or_admin(text)  from public, anon, authenticated;
revoke all on function public.set_host_passcode(text)     from public, anon, authenticated;

-- ------------------------------------------------------------
-- 6. 개최자 암호 설정 (딱 한 번)
--    이미 설정되어 있으면 그대로 둡니다 → 패치를 다시 실행해도 안전합니다.
--    암호를 바꾸려면: select public.change_host_passcode('001122', '새암호');
-- ------------------------------------------------------------
select public.set_host_passcode('001122');
