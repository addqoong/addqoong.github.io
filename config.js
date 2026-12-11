/* ============================================================
   Supabase 연결 설정
   ------------------------------------------------------------
   아래 두 값을 채우면 공용 DB 모드로 바뀝니다. 비워 두면
   이 브라우저에만 저장되는 '로컬 미리보기' 모드로 동작합니다.

   · SUPABASE_URL      : Supabase 프로젝트 설정 → API → Project URL
   · SUPABASE_ANON_KEY : 같은 화면의 anon / public 키 (공개되어도 되는 키)

   ⚠️ service_role 키는 절대 여기에 넣지 마세요. anon 키만 씁니다.
   ============================================================ */
window.APP_CONFIG = {
  SUPABASE_URL: "https://tnwqjepgkhysrhkavpqc.supabase.co",  // 프로젝트 URL
  SUPABASE_ANON_KEY: "sb_publishable_6ghsxkvTuYtr2OeBwXUvKQ_VPbFRFMS"  // publishable(anon) 키 — 공개되어도 되는 키
};
