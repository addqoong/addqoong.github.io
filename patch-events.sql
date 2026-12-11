-- ============================================================
--  LOL CUSTOM — 📅 내전 모집(예약) 패치
--  Supabase 대시보드 → SQL Editor 에 이 파일 전체를 붙여넣고 RUN.
--  여러 번 실행해도 안전합니다. (기존 선수·경기·투표 기록은 건드리지 않습니다)
--
--  추가되는 것
--   · custom_events         — 날짜별 내전 모집 (예: 12.17 20:00 · 5판 3선 내전 · 10명)
--   · custom_event_signups  — 모집별 참가 신청 (선수 1명 = 모집당 1건)
--   · 함수 5개
--       create_custom_event       개최자·관리자  모집 열기
--       set_custom_event_status   개최자·관리자  모집 마감 / 다시 열기
--       delete_custom_event       관리자만       모집 삭제
--       join_custom_event         누구나         참가 신청 (모집중일 때만)
--       leave_custom_event        누구나         참가 취소 (모집중일 때만)
--
--  두 테이블 모두 SELECT 만 공개(RLS)이고, INSERT/UPDATE/DELETE 는
--  위 SECURITY DEFINER 함수로만 가능합니다.
-- ============================================================

-- ------------------------------------------------------------
-- 0. 테이블
-- ------------------------------------------------------------
create table if not exists public.custom_events (
  id              uuid primary key default gen_random_uuid(),
  event_date      date not null,                       -- 내전 날짜 (예: 2026-12-17)
  event_time      text,                                -- 시작 시간 '20:00' (선택)
  title           text,                                -- 제목·메모 (선택, 예: 5판 3선 내전)
  target_count    int  not null default 10,            -- 목표 인원
  status          text not null default 'open'
                  check (status in ('open', 'closed')),-- 모집중 / 마감
  created_by_role text,                                -- 'admin' | 'host'
  created_at      timestamptz not null default now()
);

create index if not exists custom_events_date_idx on public.custom_events (event_date, event_time);

create table if not exists public.custom_event_signups (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.custom_events(id) on delete cascade,
  player_id  uuid not null references public.players(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (event_id, player_id)                         -- 같은 선수는 모집당 1번
);

create index if not exists custom_event_signups_event_idx
  on public.custom_event_signups (event_id, created_at);

-- ------------------------------------------------------------
-- 1. RLS — 읽기는 공개, 쓰기는 함수로만
-- ------------------------------------------------------------
alter table public.custom_events        enable row level security;
alter table public.custom_event_signups enable row level security;

drop policy if exists "custom_events public read"        on public.custom_events;
drop policy if exists "custom_event_signups public read" on public.custom_event_signups;

create policy "custom_events public read"
  on public.custom_events for select to anon, authenticated using (true);
create policy "custom_event_signups public read"
  on public.custom_event_signups for select to anon, authenticated using (true);

-- 직접 INSERT/UPDATE/DELETE 는 막습니다. (SELECT 만 부여)
revoke all on public.custom_events        from anon, authenticated;
revoke all on public.custom_event_signups from anon, authenticated;
grant select on public.custom_events, public.custom_event_signups to anon, authenticated;

-- ------------------------------------------------------------
-- 2. 모집 열기 — 개최자 또는 관리자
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

-- ------------------------------------------------------------
-- 3. 모집 마감 / 다시 열기 — 개최자 또는 관리자
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 4. 모집 삭제 — 관리자만 (참가 신청도 함께 지워집니다: on delete cascade)
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 5. 참가 신청 — 누구나 (모집중일 때만)
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 6. 참가 취소 — 누구나 (모집중일 때만)
-- ------------------------------------------------------------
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
-- 7. 실행 권한
-- ------------------------------------------------------------
grant execute on function public.create_custom_event(text, date, text, text, int)  to anon, authenticated;
grant execute on function public.set_custom_event_status(text, uuid, text)         to anon, authenticated;
grant execute on function public.delete_custom_event(text, uuid)                   to anon, authenticated;
grant execute on function public.join_custom_event(uuid, uuid)                     to anon, authenticated;
grant execute on function public.leave_custom_event(uuid, uuid)                    to anon, authenticated;

-- ------------------------------------------------------------
-- 8. PostgREST 스키마 캐시 새로고침 — 새 테이블·함수를 바로 인식
-- ------------------------------------------------------------
notify pgrst, 'reload schema';

-- ------------------------------------------------------------
-- 9. 확인 (선택)
-- ------------------------------------------------------------
-- select id, event_date, event_time, title, target_count, status, created_by_role from public.custom_events order by event_date;
-- select event_id, player_id, created_at from public.custom_event_signups order by created_at;
