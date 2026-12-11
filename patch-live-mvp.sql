-- ============================================================
--  LOL CUSTOM — 세트마다 바로 MVP 투표 (2026-12-11 추가 패치)
--  · 함수 1개만 추가합니다. (save_match_progress)
--  · 기존 데이터·투표는 건드리지 않습니다. 여러 번 실행해도 안전합니다.
--
--  Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 RUN.
-- ============================================================

-- 진행 중 저장 — 세트가 끝날 때마다 같은 경기에 세트를 추가/업데이트합니다.
--   · p_match_id 가 null 이면 새 경기를 만듭니다.
--   · 같은 경기면 match_sets 를 (match_id, set_no) 기준 upsert 해서 세트 id 를 유지합니다.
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
  if not public._check_admin(p_passcode) then
    raise exception '관리자 암호가 올바르지 않습니다.' using errcode = '42501';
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

grant execute on function public.save_match_progress(text, uuid, jsonb) to anon, authenticated;
