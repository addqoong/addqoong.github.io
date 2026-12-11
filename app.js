/* ============================================================
   LOL CUSTOM — 롤 내전 밸런서
   밸런싱 · 피어리스 세트 기록 · 전적
   ============================================================ */
(function () {
  'use strict';

  /* ---------------------------------------------------------
     1. 상수
     --------------------------------------------------------- */
  const POSITIONS = [
    { key: 'TOP', ko: '탑' },
    { key: 'JUNGLE', ko: '정글' },
    { key: 'MID', ko: '미드' },
    { key: 'ADC', ko: '원딜' },
    { key: 'SUPPORT', ko: '서폿' }
  ];
  const POS_KEYS = POSITIONS.map(p => p.key);
  const POS_KO = POSITIONS.reduce((a, p) => (a[p.key] = p.ko, a), {});

  const TIERS = [
    { key: 'IRON', ko: '아이언', cls: 'iron' },
    { key: 'BRONZE', ko: '브론즈', cls: 'bronze' },
    { key: 'SILVER', ko: '실버', cls: 'silver' },
    { key: 'GOLD', ko: '골드', cls: 'gold' },
    { key: 'PLATINUM', ko: '플래티넘', cls: 'platinum' },
    { key: 'EMERALD', ko: '에메랄드', cls: 'emerald' },
    { key: 'DIAMOND', ko: '다이아몬드', cls: 'diamond' },
    { key: 'MASTER', ko: '마스터', cls: 'master' },
    { key: 'GRANDMASTER', ko: '그랜드마스터', cls: 'grandmaster' },
    { key: 'CHALLENGER', ko: '챌린저', cls: 'challenger' }
  ];
  const TIER_MAP = {};
  TIERS.forEach((t, i) => { TIER_MAP[t.key] = Object.assign({}, t, { idx: i }); });
  const DIVISIONAL = new Set(['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND']);
  const TOP_TIER_PTS = { MASTER: 32, GRANDMASTER: 36, CHALLENGER: 40 };

  const FIT_PENALTY = { main: 0, sub: 1.5, off: 3.5 };
  const FIT_LABEL = { main: '주', sub: '부', off: '비주' };

  const DD = 'https://ddragon.leagueoflegends.com/cdn/16.20.1/img/champion/';
  const CHAMPS = Array.isArray(window.CHAMPIONS) ? window.CHAMPIONS : [];
  const CHAMP_BY_KO = new Map(CHAMPS.map(c => [c.ko, c]));
  const CHAMP_INDEX = CHAMPS.map(c => ({
    ko: c.ko, en: c.en, roles: c.roles || [],
    key: norm(c.ko + ' ' + c.en)
  }));

  const LS = 'lolcustom.v1.';

  /** 모집 기능이 아직 DB에 없을 때 안내할 SQL 파일 주소 */
  const PATCH_EVENTS_URL = 'https://github.com/addqoong/addqoong.github.io/blob/main/patch-events.sql';

  /* ---------------------------------------------------------
     2. 유틸
     --------------------------------------------------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDate(iso) {
    if (!iso) return '-';
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[0] + '.' + p[1] + '.' + p[2] : iso;
  }

  /* --- 한국 시간(Asia/Seoul) 표기 · MVP 투표 제한 시간 --- */
  const KST_MS = 9 * 60 * 60 * 1000;
  const VOTE_WINDOW_MS = 10 * 60 * 1000;
  const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토'];

  /** ISO 시각 → 한국 시간 조각 { date: '2026.12.11', week: '금', time: '17:18' } */
  function kstParts(iso) {
    const ms = Date.parse(iso || '');
    if (!ms) return null;
    const d = new Date(ms + KST_MS);
    return {
      date: d.getUTCFullYear() + '.' + pad2(d.getUTCMonth() + 1) + '.' + pad2(d.getUTCDate()),
      week: WEEK_KO[d.getUTCDay()],
      time: pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
    };
  }
  /** 'YYYY-MM-DD' 의 요일 */
  function weekOfDate(ymd) {
    const p = String(ymd || '').split('-');
    if (p.length !== 3) return '';
    const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return isNaN(d.getTime()) ? '' : WEEK_KO[d.getDay()];
  }
  /** 남은 시간(ms) → 'MM:SS' */
  function clockText(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
  }
  function uid() {
    return 'lc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function clampInt(v, lo, hi) {
    const n = parseInt(v, 10);
    if (isNaN(n)) return null;
    return Math.min(hi, Math.max(lo, n));
  }
  function tierPoints(tier, div) {
    const t = TIER_MAP[tier];
    if (!t) return 8;
    if (t.idx <= 6) {
      const d = clampInt(div, 1, 4) || 4;
      return t.idx * 4 + (4 - d) + 1;   // 아이언4 = 1 ... 다이아1 = 28
    }
    return TOP_TIER_PTS[tier] || 32;
  }
  function tierLabel(tier, div) {
    const t = TIER_MAP[tier];
    if (!t) return '-';
    const d = DIVISIONAL.has(tier) ? clampInt(div, 1, 4) : null;
    return d ? t.ko + ' ' + d : t.ko;
  }
  const TIER_SHORT = {
    IRON: '아이언', BRONZE: '브론즈', SILVER: '실버', GOLD: '골드', PLATINUM: '플래',
    EMERALD: '에메', DIAMOND: '다이아', MASTER: '마스터', GRANDMASTER: '그마', CHALLENGER: '챌린저'
  };
  /** 밸런싱 카드용 짧은 표기 — 금1 · 에메2 · 마스터 */
  function tierShort(tier, div) {
    const t = TIER_MAP[tier];
    if (!t) return '-';
    const d = DIVISIONAL.has(tier) ? clampInt(div, 1, 4) : null;
    return (TIER_SHORT[tier] || t.ko) + (d ? d : '');
  }
  function tierPairHtml(p) {
    return '<span class="tierpair"><i>최고</i><b class="' + tierClass(p.peak_tier) + '">' + esc(tierShort(p.peak_tier, p.peak_div)) + '</b></span>' +
      '<span class="tsep">·</span>' +
      '<span class="tierpair"><i>현재</i><b class="' + tierClass(p.current_tier) + '">' + esc(tierShort(p.current_tier, p.current_div)) + '</b></span>';
  }
  function tierClass(tier) { return TIER_MAP[tier] ? 't-' + TIER_MAP[tier].cls : ''; }
  function playerScore(p, w) {
    const cur = tierPoints(p.current_tier, p.current_div);
    const peak = tierPoints(p.peak_tier, p.peak_div);
    return cur * w + peak * (1 - w);
  }
  /** 부 포지션 목록 — 최대 4개. 예전 단일 값(sub_pos)만 있으면 그것을 씁니다. */
  function subsOf(p) {
    const arr = Array.isArray(p && p.sub_positions)
      ? p.sub_positions.filter(x => POS_KEYS.indexOf(x) >= 0)
      : [];
    if (arr.length) return arr.slice(0, 4);
    return (p && p.sub_pos && POS_KEYS.indexOf(p.sub_pos) >= 0) ? [p.sub_pos] : [];
  }
  function fitOf(p, pos) {
    if (p.main_pos === pos) return 'main';
    if (subsOf(p).indexOf(pos) >= 0) return 'sub';
    return 'off';
  }
  function champImg(ko, cls) {
    const c = CHAMP_BY_KO.get(ko);
    if (!c) return '';
    return '<img src="' + DD + encodeURIComponent(c.en) + '.png" alt="" width="24" height="24"' +
      ' loading="lazy" decoding="async" class="champ-ico ' + (cls || '') + '"' +
      ' onerror="this.style.visibility=\'hidden\'">';
  }
  function champChip(ko) {
    return '<span class="mini-champ">' + champImg(ko) + esc(ko) + '</span>';
  }

  /* --- 포지션 아이콘 (롤 공식 포지션 아이콘 · assets/pos-*.png) --- */
  const POS_ICON_FILE = {
    TOP: 'top', JUNGLE: 'jungle', MID: 'mid', ADC: 'adc', SUPPORT: 'support'
  };
  function posIcon(pos, cls) {
    const f = POS_ICON_FILE[pos];
    if (!f) return '';
    return '<img class="pos-ico ' + (cls || '') + '" src="assets/pos-' + f + '.png" alt=""' +
      ' width="16" height="16" loading="lazy" decoding="async" aria-hidden="true">';
  }
  function posLabel(pos) {
    return posIcon(pos) + '<span>' + esc(POS_KO[pos] || pos || '') + '</span>';
  }

  /** 포지션 배지 — 주 포지션은 진한 채움, 부 포지션은 옅은 톤. (글자 라벨 없이 색으로만 구분) */
  function posBadge(pos, isMain) {
    if (!pos) return '';
    return '<span class="pos-tag ' + (isMain ? 'pos-main' : 'pos-sub') + '">' + posLabel(pos) + '</span>';
  }
  function posBadgesHtml(p) {
    return [posBadge(p && p.main_pos, true)]
      .concat(subsOf(p).map(x => posBadge(x, false)))
      .filter(Boolean).join('');
  }
  /** 참가자 칩용 — 글자 라벨 없이 아이콘만 남긴 포지션 배지 (주=진한 채움 / 부=옅은 톤) */
  function posMiniBadge(pos, isMain) {
    if (!pos) return '';
    const label = (isMain ? '주 포지션 ' : '부 포지션 ') + (POS_KO[pos] || pos);
    return '<span class="pos-tag pos-mini ' + (isMain ? 'pos-main' : 'pos-sub') + '"' +
      ' title="' + esc(label) + '" aria-label="' + esc(label) + '">' + posIcon(pos) + '</span>';
  }
  /** 주 포지션 + 부 포지션 전부 (최대 4개) */
  function posMiniHtml(p) {
    if (!p) return '';
    return [posMiniBadge(p.main_pos, true)]
      .concat(subsOf(p).map(x => posMiniBadge(x, false)))
      .filter(Boolean).join('');
  }

  /* --- 라이트 / 다크 테마 --- */
  const THEME_COLOR = { dark: '#070912', light: '#f6f2ea' };
  /** 저장된 테마 — 저장 값이 'dark' 일 때만 다크, 저장 값이 없으면 라이트(크림)가 기본입니다. */
  function savedTheme() {
    let raw = '';
    try { raw = String(localStorage.getItem(LS + 'theme') || ''); } catch (e) { raw = ''; }
    return raw.indexOf('dark') >= 0 ? 'dark' : 'light';
  }
  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }
  function applyTheme(theme, persist) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    const btn = $('#themeBtn');
    if (btn) {
      btn.textContent = t === 'light' ? '🌙' : '☀️';
      const label = t === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환';
      btn.setAttribute('aria-label', label);
      btn.title = label;
      btn.setAttribute('aria-pressed', t === 'light' ? 'true' : 'false');
    }
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[t]);
    if (persist) lsSet('theme', t);
  }
  function toggleTheme() {
    const next = currentTheme() === 'light' ? 'dark' : 'light';
    applyTheme(next, true);
    toast(next === 'light' ? '라이트 모드(크림)로 바꿨습니다.' : '다크 모드로 바꿨습니다.');
  }

  /* --- 클립보드 복사 --- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fallback below */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  /** 롤 닉네임#태그 (초대용) — 없으면 '' */
  function riotOf(p) {
    return String((p && p.riot_id) || '').trim();
  }

  /** 초대용 닉네임 — 최신 선수 정보의 riot_id → 저장된 스냅샷 → 이름 순서 */
  function inviteNameOf(mem) {
    if (!mem) return '';
    const lv = state.players.find(x => x.id && x.id === mem.id) ||
      state.players.find(x => norm(x.nickname) === norm(mem.nickname));
    return riotOf(lv) || riotOf(mem) || String(mem.nickname || '').trim();
  }

  /** 로비 초대용 목록 — 블루/레드 순서 그대로. riot_id 가 없으면 이름으로 채웁니다. */
  function inviteTextOf(d) {
    const team = (label, list) =>
      label + ': ' + (list || []).map(inviteNameOf).filter(Boolean).join(', ');
    return ['[LOL CUSTOM] 초대용 롤 닉네임', team('블루', d.blue), team('레드', d.red)].join('\n');
  }

  function memberLine(mem, live) {
    if (!mem) return '';
    const pos = mem.pos ? (POS_KO[mem.pos] || mem.pos) : '';
    let tier = mem.tier || '';
    if (live) {
      const lv = state.players.find(x => x.id && x.id === mem.id) ||
        state.players.find(x => norm(x.nickname) === norm(mem.nickname));
      if (lv) tier = '최고 ' + tierShort(lv.peak_tier, lv.peak_div) + ' · 현재 ' + tierShort(lv.current_tier, lv.current_div);
    }
    return (pos ? pos + ' ' : '') + mem.nickname + (tier ? ' (' + tier + ')' : '');
  }

  /** 카톡·디코에 붙여넣을 경기 요약 텍스트 */
  function matchSummaryText(src, opts) {
    opts = opts || {};
    const live = !!opts.live;
    const blue = src.blue_team || src.blue || [];
    const red = src.red_team || src.red || [];
    const sets = (src.sets || []).slice().sort((a, b) => a.set_no - b.set_no);
    const bScore = src.blue_score != null ? src.blue_score : sets.filter(s => s.winner === 'blue').length;
    const rScore = src.red_score != null ? src.red_score : sets.filter(s => s.winner === 'red').length;
    const hasWinner = sets.some(s => s.winner === 'blue' || s.winner === 'red');
    const nameByKey = {};
    blue.concat(red).forEach(m => { if (m && m.nickname) nameByKey[norm(m.nickname)] = m.nickname; });

    const lines = [];
    lines.push('[LOL CUSTOM] ' + fmtDate(src.played_on) + (src.note ? ' · ' + src.note : ''));
    if (hasWinner) lines.push('블루 ' + bScore + ' : ' + rScore + ' 레드');
    lines.push('');

    const teamBlock = (label, team, avg) => {
      lines.push('▶ ' + label + (avg != null ? ' (팀 점수 ' + Number(avg).toFixed(1) + ')' : ''));
      team.forEach(mem => lines.push('  ' + memberLine(mem, live)));
      lines.push('');
    };
    teamBlock('블루', blue, opts.blueAvg);
    teamBlock('레드', red, opts.redAvg);

    const usedSets = sets.filter(s => s.winner || POS_KEYS.some(p => (s.blue_picks || {})[p] || (s.red_picks || {})[p]));
    if (usedSets.length) {
      lines.push('▶ 세트');
      usedSets.forEach(s => {
        lines.push('Set ' + s.set_no + (s.winner === 'blue' ? ' · 블루 승' : s.winner === 'red' ? ' · 레드 승' : '') + (s.swap ? ' · 진영 교체' : ''));
        ['blue', 'red'].forEach(side => {
          const picks = s[side + '_picks'] || {};
          const txt = POS_KEYS.map(pos => (picks[pos] ? POS_KO[pos] + ' ' + picks[pos] : '')).filter(Boolean).join(' · ');
          lines.push('  ' + (side === 'blue' ? '블루' : '레드') + ': ' + (txt || '기록 없음'));
        });
        if (s.id) {
          const L = setLeaders(s.id);
          if (L.keys.length) {
            lines.push('  👑 MVP ' + L.keys.map(k => nameByKey[k] || k).join(', ') + ' (' + L.votes + '표)');
          }
        }
      });
    }
    return lines.join('\n').trim();
  }

  async function copySummary(text) {
    const ok = await copyText(text);
    toast(ok ? '복사했습니다. 카톡·디코에 붙여넣으세요.' : '복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', ok ? 'ok' : 'err');
  }

  /** 세트 진행 화면의 「📋 초대용 롤닉 복사」 */
  async function copyInviteRiot() {
    if (!state.draft) { toast('진행 중인 경기가 없습니다.', 'err'); return; }
    const ok = await copyText(inviteTextOf(state.draft));
    toast(ok ? '초대용 롤 닉네임을 복사했습니다. 로비에서 붙여넣어 초대하세요.'
             : '복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', ok ? 'ok' : 'err');
  }

  /** 선수 추가·수정 폼의 「롤 닉네임」 값 검증 (선택 입력 · 최대 40자) */
  function riotInputError(v) {
    if (v.length > 40) return '롤 닉네임#태그는 40자까지 입력할 수 있습니다.';
    return '';
  }

  /* ---------------------------------------------------------
     3. 저장소 · API (로컬 ↔ Supabase)
     --------------------------------------------------------- */
  const CFG = window.APP_CONFIG || {};
  const REMOTE = !!(CFG.SUPABASE_URL && /^https?:\/\//.test(CFG.SUPABASE_URL) && CFG.SUPABASE_ANON_KEY &&
    window.supabase && typeof window.supabase.createClient === 'function');
  let sb = null;
  if (REMOTE) {
    try { sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); }
    catch (e) { console.warn('Supabase 초기화 실패', e); }
  }
  const USE_REMOTE = !!(REMOTE && sb);

  function lsGet(k, def) {
    try {
      const v = localStorage.getItem(LS + k);
      return v == null ? def : JSON.parse(v);
    } catch (e) { return def; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) { /* 저장 불가 */ }
  }

  /* --- MVP 투표 · 공개 선수 추가 공통 --- */
  function voterToken() {
    let t = lsGet('voterToken', '');
    if (typeof t !== 'string' || t.length < 8) {
      t = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID()
        : 'vt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      lsSet('voterToken', t);
    }
    return t;
  }

  function myVoteOf(setId) {
    return (state.myVotes && state.myVotes[setId]) || '';
  }

  function rememberMyVote(setId, nickname) {
    if (!state.myVotes || typeof state.myVotes !== 'object') state.myVotes = {};
    if (nickname) state.myVotes[setId] = nickname;
    else delete state.myVotes[setId];
    lsSet('myVotes', state.myVotes);
  }

  function errMsg(e) {
    if (!e) return '알 수 없는 오류입니다.';
    const raw = e.message || e.details || e.hint || String(e);
    if (e.code === 'PGRST202' || e.code === '42P01' || e.code === '42883' ||
        /could not find the (function|table)|does not exist|schema cache/i.test(raw)) {
      return '서버에 아직 새 기능이 없습니다. Supabase SQL Editor에서 schema.sql 패치를 실행한 뒤 다시 시도해 주세요.';
    }
    return raw;
  }

  const localApi = {
    async listPlayers() { return lsGet('players', []); },
    async listMatches() {
      return lsGet('matches', []).map(m => Object.assign({}, m, {
        sets: (m.sets || []).map((s, i) => Object.assign({}, s, {
          id: s.id || ('local-' + m.id + '-s' + (s.set_no || i + 1))
        }))
      }));
    },
    async verifyAdmin() { return true; },
    async verifyRole() { return 'admin'; },
    async adminConfigured() { return false; },
    async upsertPlayer(_pass, p) {
      const list = lsGet('players', []);
      const i = list.findIndex(x => p.id && x.id === p.id);
      const base = i >= 0 ? list[i] : { id: uid(), created_at: new Date().toISOString() };
      const row = Object.assign({}, base, p, { id: base.id, created_at: base.created_at });
      if (i >= 0) list[i] = row;
      else list.push(row);
      lsSet('players', list);
      return row;
    },
    async deletePlayer(_pass, id) {
      lsSet('players', lsGet('players', []).filter(x => x.id !== id));
    },
    async saveMatch(_pass, payload) {
      const list = lsGet('matches', []);
      const blue = payload.sets.filter(s => s.winner === 'blue').length;
      const red = payload.sets.filter(s => s.winner === 'red').length;
      const row = Object.assign({}, payload, {
        id: uid(),
        blue_score: blue, red_score: red,
        created_at: new Date().toISOString(),
        sets: (payload.sets || []).map(s => Object.assign({}, s, { id: uid() }))
      });
      list.unshift(row);
      lsSet('matches', list);
      return row.id;
    },
    /** 진행 중 저장 — matchId 가 있으면 그 경기를 업데이트합니다. (세트 id 유지 = 투표 유지) */
    async saveMatchProgress(_pass, matchId, payload) {
      const list = lsGet('matches', []);
      const idx = matchId ? list.findIndex(m => m.id === matchId) : -1;
      if (idx < 0) return localApi.saveMatch(_pass, payload);
      const prev = list[idx];
      const byNo = {};
      (prev.sets || []).forEach(s => { byNo[s.set_no] = s; });
      const sets = (prev.sets || []).slice();
      (payload.sets || []).forEach(s => {
        const old = byNo[s.set_no];
        const row = Object.assign({}, s, { id: old && old.id ? old.id : uid() });
        const at = sets.findIndex(x => x.set_no === s.set_no);
        if (at >= 0) sets[at] = row; else sets.push(row);
      });
      sets.sort((a, b) => a.set_no - b.set_no);
      const row = Object.assign({}, prev, payload, {
        id: prev.id, created_at: prev.created_at,
        blue_score: sets.filter(s => s.winner === 'blue').length,
        red_score: sets.filter(s => s.winner === 'red').length,
        sets: sets
      });
      list[idx] = row;
      lsSet('matches', list);
      return row.id;
    },
    async deleteMatch(_pass, id) {
      lsSet('matches', lsGet('matches', []).filter(x => x.id !== id));
    },
    /* 누구나 선수 추가 — 수정·삭제는 관리자용 함수만 씁니다. */
    async addPlayer(p) {
      const list = lsGet('players', []);
      const nick = String((p && p.nickname) || '').trim();
      if (!nick) throw new Error('이름(표시용)을 입력하세요.');
      if (list.some(x => norm(x.nickname) === norm(nick))) {
        throw new Error('이미 같은 닉네임의 선수가 있습니다.');
      }
      const row = Object.assign({}, p, { nickname: nick, id: uid(), created_at: new Date().toISOString() });
      list.push(row);
      lsSet('players', list);
      return row;
    },
    async listVotes() {
      return lsGet('mvp_votes', []).map(r => ({
        set_id: r.set_id,
        candidate_nickname: r.candidate_nickname,
        votes: 1
      }));
    },    async voteMvp(setId, nickname, token) {
      const rows = lsGet('mvp_votes', []);
      const i = rows.findIndex(r => r.set_id === setId && r.voter_token === token);
      const row = {
        set_id: setId, candidate_nickname: nickname,
        voter_token: token, created_at: new Date().toISOString()
      };
      if (i >= 0) rows[i] = row; else rows.push(row);
      lsSet('mvp_votes', rows);
      return nickname;
    },
    /* 소속 목록 (로컬 모드) */
    async listAffiliations() {
      return lsGet('affiliations', ['석화고', 'Newplay']).slice();
    },
    async addAffiliation(_pass, name) {
      const list = lsGet('affiliations', ['석화고', 'Newplay']).slice();
      const n = String(name || '').trim();
      if (!n) throw new Error('소속 이름을 입력하세요.');
      if (list.some(a => norm(a) === norm(n))) throw new Error('이미 있는 소속입니다.');
      list.push(n);
      lsSet('affiliations', list);
      return n;
    },
    async deleteAffiliation(_pass, name) {
      const n = String(name || '').trim();
      lsSet('affiliations', lsGet('affiliations', []).filter(a => a !== n));
      const players = lsGet('players', []).map(p => {
        const list = Array.isArray(p.affiliations) ? p.affiliations : [];
        return list.indexOf(n) >= 0
          ? Object.assign({}, p, { affiliations: list.filter(a => a !== n) })
          : p;
      });
      lsSet('players', players);
    },
    /* --- 📅 내전 모집 (로컬 미리보기) --- */
    async listEvents() {
      const events = lsGet('custom_events', []);
      const signups = lsGet('custom_event_signups', []);
      return events.map(e => Object.assign({}, e, {
        signups: signups
          .filter(s => s && s.event_id === e.id)
          .sort((a, b) => (String(a.created_at) < String(b.created_at) ? -1 : 1))
          .map(s => ({ player_id: s.player_id, created_at: s.created_at }))
      }));
    },
    async createEvent(_pass, p) {
      const date = String((p && p.date) || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('모집할 날짜를 선택하세요.');
      const target = Number(p && p.target) || 10;
      if (target < 2 || target > 30) throw new Error('목표 인원은 2명에서 30명 사이로 정하세요.');
      const row = {
        id: uid(),
        event_date: date,
        event_time: String((p && p.time) || '').trim() || null,
        title: String((p && p.title) || '').trim() || null,
        target_count: target,
        status: 'open',
        created_by_role: state.role === 'admin' ? 'admin' : 'host',
        created_at: new Date().toISOString()
      };
      const list = lsGet('custom_events', []);
      list.push(row);
      lsSet('custom_events', list);
      return row;
    },
    async setEventStatus(_pass, id, status) {
      const st = String(status || '') === 'closed' ? 'closed' : 'open';
      const list = lsGet('custom_events', []);
      const i = list.findIndex(e => e.id === id);
      if (i < 0) throw new Error('해당 모집을 찾을 수 없습니다.');
      list[i] = Object.assign({}, list[i], { status: st });
      lsSet('custom_events', list);
      return list[i];
    },
    async deleteEvent(_pass, id) {
      lsSet('custom_events', lsGet('custom_events', []).filter(e => e.id !== id));
      lsSet('custom_event_signups', lsGet('custom_event_signups', []).filter(s => s.event_id !== id));
    },
    async joinEvent(eventId, playerId) {
      const ev = lsGet('custom_events', []).find(e => e.id === eventId);
      if (!ev) throw new Error('해당 모집을 찾을 수 없습니다.');
      if (ev.status !== 'open') throw new Error('마감된 모집에는 참가 신청할 수 없습니다.');
      const rows = lsGet('custom_event_signups', []);
      if (rows.some(s => s.event_id === eventId && s.player_id === playerId)) return;
      rows.push({ id: uid(), event_id: eventId, player_id: playerId, created_at: new Date().toISOString() });
      lsSet('custom_event_signups', rows);
    },
    async leaveEvent(eventId, playerId) {
      const ev = lsGet('custom_events', []).find(e => e.id === eventId);
      if (!ev) throw new Error('해당 모집을 찾을 수 없습니다.');
      if (ev.status !== 'open') throw new Error('마감된 모집에서는 참가를 취소할 수 없습니다.');
      lsSet('custom_event_signups', lsGet('custom_event_signups', [])
        .filter(s => !(s.event_id === eventId && s.player_id === playerId)));
    }
  };

  const remoteApi = {
    async listPlayers() {
      const res = await sb.from('players').select('*').order('created_at', { ascending: true });
      if (res.error) throw res.error;
      return res.data || [];
    },
    async listMatches() {
      const res = await sb.from('matches')
        .select('*, match_sets(*)')
        .order('played_on', { ascending: false })
        .order('created_at', { ascending: false });
      if (res.error) throw res.error;
      return (res.data || []).map(m => ({
        id: m.id,
        played_on: m.played_on,
        note: m.note,
        blue_team: m.blue_team || [],
        red_team: m.red_team || [],
        blue_score: m.blue_score,
        red_score: m.red_score,
        created_at: m.created_at,
        sets: (m.match_sets || []).slice().sort((a, b) => a.set_no - b.set_no).map(s => ({
          id: s.id,
          set_no: s.set_no,
          fear_mode: s.fear_mode,
          blue_picks: s.blue_picks || {},
          red_picks: s.red_picks || {},
          winner: s.winner,
          swap: !!s.swap,
          created_at: s.created_at || m.created_at
        }))
      }));
    },
    async verifyAdmin(pass) {
      const res = await sb.rpc('verify_admin', { p_passcode: pass });
      if (res.error) throw res.error;
      return !!res.data;
    },
    /* 역할 확인 — 'admin' | 'host' | 'none'. (patch-host-role.sql 이전이면 PGRST202) */
    async verifyRole(pass) {
      const res = await sb.rpc('verify_role', { p_passcode: pass });
      if (res.error) throw res.error;
      const v = String(res.data == null ? 'none' : res.data).trim().toLowerCase();
      return (v === 'admin' || v === 'host') ? v : 'none';
    },
    async adminConfigured() {
      const res = await sb.rpc('admin_configured');
      if (res.error) throw res.error;
      return !!res.data;
    },
    async upsertPlayer(pass, p) {
      const res = await sb.rpc('upsert_player', { p_passcode: pass, p_player: p });
      if (res.error) throw res.error;
      return res.data;
    },
    async deletePlayer(pass, id) {
      const res = await sb.rpc('delete_player', { p_passcode: pass, p_id: id });
      if (res.error) throw res.error;
    },
    async saveMatch(pass, payload) {
      const res = await sb.rpc('save_match', { p_passcode: pass, p_payload: payload });
      if (res.error) throw res.error;
      return res.data;
    },
    /** 진행 중 저장 — 같은 경기는 그대로 업데이트하고 세트 id(=MVP 투표)를 지킵니다. */
    async saveMatchProgress(pass, matchId, payload) {
      const res = await sb.rpc('save_match_progress', {
        p_passcode: pass, p_match_id: matchId || null, p_payload: payload
      });
      if (res.error) throw res.error;
      return res.data;
    },
    async deleteMatch(pass, id) {
      const res = await sb.rpc('delete_match', { p_passcode: pass, p_id: id });
      if (res.error) throw res.error;
    },
    /* 누구나 선수 추가 — 서버 함수(add_player_public)가 insert 만 수행합니다. */
    async addPlayer(p) {
      const res = await sb.rpc('add_player_public', { p_player: p });
      if (res.error) throw res.error;
      return res.data;
    },
    async listVotes() {
      const res = await sb.rpc('list_mvp_tally');
      if (res.error) throw res.error;
      return res.data || [];
    },
    async voteMvp(setId, nickname, token) {
      const res = await sb.rpc('vote_set_mvp', {
        p_set_id: setId, p_nickname: nickname, p_voter_token: token
      });
      if (res.error) throw res.error;
      return res.data;
    },
    async listAffiliations() {
      const res = await sb.from('affiliations').select('name').order('name', { ascending: true });
      if (res.error) throw res.error;
      return (res.data || []).map(r => r.name);
    },
    async addAffiliation(pass, name) {
      const res = await sb.rpc('add_affiliation', { p_passcode: pass, p_name: name });
      if (res.error) throw res.error;
    },
    async deleteAffiliation(pass, name) {
      const res = await sb.rpc('delete_affiliation', { p_passcode: pass, p_name: name });
      if (res.error) throw res.error;
    },
    /* --- 📅 내전 모집 --- */
    async listEvents() {
      const ev = await sb.from('custom_events').select('*')
        .order('event_date', { ascending: true })
        .order('event_time', { ascending: true, nullsFirst: true })
        .order('created_at', { ascending: true });
      if (ev.error) throw ev.error;
      const sg = await sb.from('custom_event_signups')
        .select('event_id, player_id, created_at')
        .order('created_at', { ascending: true });
      if (sg.error) throw sg.error;
      const by = new Map();
      (sg.data || []).forEach(r => {
        if (!by.has(r.event_id)) by.set(r.event_id, []);
        by.get(r.event_id).push({ player_id: r.player_id, created_at: r.created_at });
      });
      return (ev.data || []).map(e => Object.assign({}, e, { signups: by.get(e.id) || [] }));
    },
    async createEvent(pass, p) {
      const res = await sb.rpc('create_custom_event', {
        p_pass: pass, p_date: p.date, p_time: p.time || null, p_title: p.title || null, p_target: p.target
      });
      if (res.error) throw res.error;
      return res.data;
    },
    async setEventStatus(pass, id, status) {
      const res = await sb.rpc('set_custom_event_status', { p_pass: pass, p_event_id: id, p_status: status });
      if (res.error) throw res.error;
      return res.data;
    },
    async deleteEvent(pass, id) {
      const res = await sb.rpc('delete_custom_event', { p_pass: pass, p_event_id: id });
      if (res.error) throw res.error;
    },
    async joinEvent(eventId, playerId) {
      const res = await sb.rpc('join_custom_event', { p_event_id: eventId, p_player_id: playerId });
      if (res.error) throw res.error;
    },
    async leaveEvent(eventId, playerId) {
      const res = await sb.rpc('leave_custom_event', { p_event_id: eventId, p_player_id: playerId });
      if (res.error) throw res.error;
    }
  };

  const api = USE_REMOTE ? remoteApi : localApi;

  /* ---------------------------------------------------------
     4. 상태
     --------------------------------------------------------- */
  const state = {
    view: 'balance',
    players: [],
    matches: [],
    selected: new Set(),
    weight: 0.5,
    results: null,
    draft: null,
    activeSet: 0,
    role: 'viewer',          // 'viewer' | 'host' | 'admin'
    passcode: '',
    loading: true,
    loadError: '',
    playerSort: 'score',
    stats: new Map(),
    votes: new Map(),
    voteError: '',
    mvpCounts: new Map(),
    openMatches: new Set(),
    addOpen: false,
    affiliations: [],
    affError: false,
    playerAff: '',
    poolAff: '',
    pins: {},
    resultsError: '',
    nextUp: new Set(),
    waitOpen: false,
    events: [],
    eventsError: '',
    eventsMissing: false,
    eventForm: null,       // 모집 열기 폼 값 (탭을 오가도 유지)
    eventPick: {},         // 모집별로 고른 선수 (참가 신청 드롭다운)
    eventAff: {},          // 모집별 소속 필터
    myVotes: (function () {
      const v = lsGet('myVotes', {});
      return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    })()
  };

  /* ---------------------------------------------------------
     4-1. 역할 — 구경 / 개최자(host) / 관리자(admin)
     --------------------------------------------------------- */
  const ROLE_KO = { viewer: '구경 모드', host: '개최자 모드', admin: '관리자 모드' };
  function isAdmin() { return state.role === 'admin'; }
  /** 개최자 또는 관리자 — 경기 진행·기록(팀 확정, 세트 저장, 경기 저장) */
  function canHost() { return state.role === 'host' || state.role === 'admin'; }
  function roleText() { return ROLE_KO[state.role] || ROLE_KO.viewer; }
  /** 개최자 권한이 없으면 안내만 하고 false */
  function requireHost(what) {
    if (canHost()) return true;
    toast('🎮 ' + (what || '이 작업') + ' — 개최자 모드에서 할 수 있습니다. 헤더의 🔒 버튼으로 잠금을 풀어 주세요.', 'err');
    return false;
  }
  function requireAdmin(what) {
    if (isAdmin()) return true;
    toast('🔓 ' + (what || '이 작업') + ' — 관리자 모드에서만 할 수 있습니다.', 'err');
    return false;
  }

  function saveDraft() { lsSet('draft', state.draft); }
  function restoreDraft() {
    const d = lsGet('draft', null);
    if (d && Array.isArray(d.blue) && Array.isArray(d.red) && Array.isArray(d.sets) && d.sets.length) {
      state.draft = d;
    }
  }

  /* ---------------------------------------------------------
     5. 계산 — 밸런싱
     --------------------------------------------------------- */
  function pinOf(id) {
    return (state.pins && state.pins[id]) || { team: '', pos: '' };
  }

  function setPin(id, kind, value) {
    const pin = Object.assign({ team: '', pos: '' }, state.pins[id] || {});
    pin[kind] = value || '';
    if (!pin.team && !pin.pos) delete state.pins[id];
    else state.pins[id] = pin;
    state.results = null;
    state.resultsError = '';
    renderBalance();
  }

  function bestAssignment(team) {
    // team: [{p, score}] (5명). 포지션 고정 핀을 지키면서 손실이 최소인 배치를 찾습니다.
    const locks = {};
    for (let i = 0; i < team.length; i++) {
      const pin = pinOf(team[i].p.id);
      if (pin.pos) {
        if (locks[pin.pos] !== undefined) return null;   // 같은 팀에 같은 포지션 고정 둘
        locks[pin.pos] = i;
      }
    }

    let best = null;
    const used = new Array(team.length).fill(false);
    const pick = new Array(5);

    const dfs = (posIdx, pen) => {
      if (posIdx === 5) {
        if (!best || pen < best.pen - 1e-9) best = { perm: pick.slice(), pen: pen };
        return;
      }
      if (best && pen >= best.pen - 1e-9) return;
      const pos = POS_KEYS[posIdx];
      if (locks[pos] !== undefined) {
        const idx = locks[pos];
        if (used[idx]) return;
        used[idx] = true; pick[posIdx] = idx;
        dfs(posIdx + 1, pen + FIT_PENALTY[fitOf(team[idx].p, pos)]);
        used[idx] = false;
        return;
      }
      for (let i = 0; i < team.length; i++) {
        if (used[i]) continue;
        if (pinOf(team[i].p.id).pos) continue;   // 포지션 고정 선수는 자기 자리에만
        used[i] = true; pick[posIdx] = i;
        dfs(posIdx + 1, pen + FIT_PENALTY[fitOf(team[i].p, pos)]);
        used[i] = false;
      }
    };
    dfs(0, 0);
    if (!best) return null;

    const assign = best.perm.map((idx, posIdx) => {
      const pos = POS_KEYS[posIdx];
      const fit = fitOf(team[idx].p, pos);
      return { p: team[idx].p, score: team[idx].score, pos: pos, fit: fit, pen: FIT_PENALTY[fit], pinned: !!pinOf(team[idx].p.id).pos };
    });
    const rawSum = assign.reduce((s, x) => s + x.score, 0);
    const strength = (rawSum - best.pen) / 5;
    return { assign: assign, penalty: best.pen, strength: strength, rawAvg: rawSum / 5 };
  }

  function computeSplits(players, w) {
    const scored = players.map(p => ({ p: p, score: playerScore(p, w) }));
    let bluePinned = 0, redPinned = 0;
    scored.forEach(x => {
      const t = pinOf(x.p.id).team;
      if (t === 'blue') bluePinned += 1;
      else if (t === 'red') redPinned += 1;
    });
    if (bluePinned > 5 || redPinned > 5) {
      return { error: '한쪽으로 고정할 수 있는 선수는 5명까지입니다.' };
    }

    const n = scored.length;
    const seen = {};
    const out = [];

    for (let a = 0; a < n - 4; a++)
      for (let b = a + 1; b < n - 3; b++)
        for (let c = b + 1; c < n - 2; c++)
          for (let dd = c + 1; dd < n - 1; dd++)
            for (let e = dd + 1; e < n; e++) {
              const blue = [scored[a], scored[b], scored[c], scored[dd], scored[e]];
              const blueIds = {};
              blue.forEach(x => { blueIds[x.p.id] = true; });
              const red = scored.filter(x => !blueIds[x.p.id]);

              let ok = true;
              blue.forEach(x => { if (pinOf(x.p.id).team === 'red') ok = false; });
              red.forEach(x => { if (pinOf(x.p.id).team === 'blue') ok = false; });
              if (!ok) continue;

              const bk = blue.map(x => x.p.id).sort().join(',');
              const rk = red.map(x => x.p.id).sort().join(',');
              const key = bk < rk ? bk + '|' + rk : rk + '|' + bk;
              if (seen[key]) continue;
              seen[key] = true;

              const bt = bestAssignment(blue);
              const rt = bestAssignment(red);
              if (!bt || !rt) continue;

              out.push({
                blue: bt, red: rt,
                diff: Math.abs(bt.strength - rt.strength),
                pen: bt.penalty + rt.penalty
              });
            }

    if (!out.length) {
      return { error: '포지션·팀 고정이 서로 부딪혀 조합을 찾지 못했습니다. 고정을 하나 풀어 주세요.' };
    }

    out.sort((x, y) => (x.diff - y.diff) || (x.pen - y.pen) ||
      (Math.abs(x.blue.rawAvg - x.red.rawAvg) - Math.abs(y.blue.rawAvg - y.red.rawAvg)));
    return out.slice(0, 3);
  }

  /* ---------------------------------------------------------
     6. 통계 (승/패/승률/최근 챔피언)
     --------------------------------------------------------- */
  function computeStats() {
    const stats = new Map();
    const ensure = (id, nickname) => {
      if (!stats.has(id)) stats.set(id, {
        id: id, nickname: nickname, w: 0, l: 0, champs: [],
        champStat: new Map()
      });
      return stats.get(id);
    };
    const matches = state.matches.slice().sort((a, b) => (String(a.played_on) < String(b.played_on) ? 1 : -1));

    matches.forEach(m => {
      (m.sets || []).forEach(s => {
        if (s.winner !== 'blue' && s.winner !== 'red') return;
        ['blue', 'red'].forEach(side => {
          const team = rosterForSide(m, side, s);
          team.forEach(mem => {
            if (!mem) return;
            const key = mem.id || ('name:' + (mem.nickname || ''));
            const st = ensure(key, mem.nickname);
            if (s.winner === side) st.w += 1; else st.l += 1;
            const picks = s[side + '_picks'] || {};
            const ch = picks[mem.pos];
            if (ch) {
              st.champs.push(ch);
              let cs = st.champStat.get(ch);
              if (!cs) { cs = { w: 0, l: 0 }; st.champStat.set(ch, cs); }
              if (s.winner === side) cs.w += 1; else cs.l += 1;
            }
          });
        });
      });
    });

    stats.forEach(st => {
      const seen = [];
      st.champs.forEach(ch => { if (seen.indexOf(ch) < 0) seen.push(ch); });
      st.recent = seen.slice(0, 3);
      st.games = st.w + st.l;
      st.rate = st.games ? Math.round((st.w / st.games) * 100) : null;
    });
    return stats;
  }
  function statFor(player) {
    return state.stats.get(player.id) || { w: 0, l: 0, games: 0, rate: null, recent: [], champs: [], champStat: new Map() };
  }

  /* ---------------------------------------------------------
     6-1. MVP 투표 (세트별 집계 + 화면)
     --------------------------------------------------------- */
  function tallyFor(setId) { return state.votes.get(setId) || null; }

  /** 세트가 저장된 시각(ms) — 세트에 created_at 이 없으면 경기 저장 시각을 씁니다. */
  function setSavedAt(match, set) {
    const ms = Date.parse((set && set.created_at) || (match && match.created_at) || '');
    return isNaN(ms) ? 0 : ms;
  }
  /** MVP 투표 남은 시간(ms). 저장 시각을 모르면 열어 둡니다. */
  function voteLeftMs(match, set) {
    const at = setSavedAt(match, set);
    if (!at) return Infinity;
    return at + VOTE_WINDOW_MS - Date.now();
  }
  /** 저장된 지 10분이 지나면 투표를 닫습니다. */
  function voteClosed(match, set) {
    return voteLeftMs(match, set) <= 0;
  }

  /** 가장 최근에 저장된 세트 하나 (created_at 내림차순 · 같은 시각이면 마지막 세트) */
  function latestSavedSet() {
    let best = null;
    state.matches.forEach(m => {
      (m.sets || []).forEach(s => {
        if (!s.id) return;
        const at = setSavedAt(m, s);
        const no = Number(s.set_no) || 0;
        if (!best || at > best.at || (at === best.at && no > best.no)) {
          best = { match: m, set: s, at: at, no: no };
        }
      });
    });
    return best;
  }

  function voteCount(setId, nickname) {
    const t = tallyFor(setId);
    return t ? (t.get(norm(nickname)) || 0) : 0;
  }

  function setVoteTotal(setId) {
    const t = tallyFor(setId);
    if (!t) return 0;
    let n = 0;
    t.forEach(v => { n += v; });
    return n;
  }

  /** 득표 1위(동률 포함) — 표가 없으면 빈 배열 */
  function setLeaders(setId) {
    const t = tallyFor(setId);
    const out = { keys: [], votes: 0 };
    if (!t) return out;
    t.forEach((v, k) => {
      if (v > out.votes) { out.votes = v; out.keys = [k]; }
      else if (v === out.votes && v > 0) out.keys.push(k);
    });
    if (out.votes <= 0) out.keys = [];
    return out;
  }

  function buildTally(rows) {
    const map = new Map();
    (rows || []).forEach(r => {
      if (!r || !r.set_id || !r.candidate_nickname) return;
      const n = Number(r.votes);
      const add = (isNaN(n) || n < 1) ? 1 : n;
      let m = map.get(r.set_id);
      if (!m) { m = new Map(); map.set(r.set_id, m); }
      const k = norm(r.candidate_nickname);
      m.set(k, (m.get(k) || 0) + add);
    });
    return map;
  }

  /** 세트 MVP 획득 횟수 (동률 1위도 각각 1회로 집계) */
  function computeMvpCounts() {
    const counts = new Map();
    state.matches.forEach(m => {
      (m.sets || []).forEach(s => {
        if (!s.id) return;
        setLeaders(s.id).keys.forEach(k => counts.set(k, (counts.get(k) || 0) + 1));
      });
    });
    return counts;
  }

  function mvpCountOf(player) {
    if (!player || !player.nickname) return 0;
    return state.mvpCounts.get(norm(player.nickname)) || 0;
  }

  function findMatchBySet(setId) {
    for (let i = 0; i < state.matches.length; i++) {
      const sets = state.matches[i].sets || [];
      for (let j = 0; j < sets.length; j++) {
        if (sets[j].id === setId) return { match: state.matches[i], set: sets[j] };
      }
    }
    return null;
  }

  async function loadVotes(opts) {
    const silent = !!(opts && opts.silent);
    try {
      const rows = await api.listVotes();
      state.votes = buildTally(rows);
      state.voteError = '';
    } catch (e) {
      console.warn('MVP 투표를 불러오지 못했습니다.', e);
      if (!silent) {                      // 조용한 동기화 실패는 기존 집계를 유지
        state.votes = new Map();
        state.voteError = errMsg(e);
      }
    }
    state.mvpCounts = computeMvpCounts();
  }

  async function loadAffiliations(opts) {
    const silent = !!(opts && opts.silent);
    try {
      const list = await api.listAffiliations();
      state.affiliations = (list || []).filter(Boolean);
      state.affError = false;
    } catch (e) {
      console.warn('소속 목록을 불러오지 못했습니다.', e);
      if (!silent) {                      // 조용한 동기화 실패는 기존 목록을 유지
        state.affiliations = ['석화고', 'Newplay'];
        state.affError = true;
      }
    }
    if (state.playerAff && state.affiliations.indexOf(state.playerAff) < 0) state.playerAff = '';
    if (state.poolAff && state.affiliations.indexOf(state.poolAff) < 0) state.poolAff = '';
  }

  /** 선수의 소속 배열 */
  function affOf(p) {
    if (!p) return [];
    const v = p.affiliations;
    if (Array.isArray(v)) return v.filter(Boolean);
    if (typeof v === 'string' && v) return [v];
    return [];
  }

  const MAX_AFF_PER_PLAYER = 5;

  /** 이 경기에 나온 10명 (닉네임 기준 중복 제거) */
  function mvpCandidates(match) {
    const out = [];
    const seen = {};
    const push = (side, team) => {
      (team || []).forEach(mem => {
        if (!mem || !mem.nickname) return;
        const k = norm(mem.nickname);
        if (seen[k]) return;
        seen[k] = true;
        out.push({ nickname: mem.nickname, pos: mem.pos || '', side: side });
      });
    };
    push('blue', match.blue_team);
    push('red', match.red_team);
    return out;
  }

  function voteWidgetHtml(match, set, compact) {
    if (!set || !set.id) return '';
    const closed = voteClosed(match, set);
    const at = setSavedAt(match, set);
    const title = '\ud83d\udc51 Set ' + esc(set.set_no) + ' MVP';
    const timer = !at
      ? '<span class="mvp-timer open">\u23f1\ufe0f 투표 열림</span>'
      : (closed
        ? '<span class="mvp-timer done">\ud83d\udd12 투표 마감 (10분 경과)</span>'
        : '<span class="mvp-timer live" data-at="' + at + '">\u23f1\ufe0f ' + clockText(voteLeftMs(match, set)) + ' 남음</span>');
    const wrapOpen = '<div class="mvp-box' + (compact ? ' compact' : '') + (closed ? ' closed' : '') +
      '" data-set="' + esc(set.id) + '" data-compact="' + (compact ? '1' : '0') + '">';

    if (state.voteError) {
      return wrapOpen +
        '<div class="mvp-head"><span class="mvp-title">' + title + '</span></div>' +
        '<p class="mvp-note">투표 기능이 아직 서버에 없습니다. Supabase SQL Editor에서 <code>schema.sql</code> 패치를 실행하면 이 자리에 투표가 켜집니다.</p>' +
        '</div>';
    }

    const cands = mvpCandidates(match);
    if (!cands.length) return '';

    const mine = myVoteOf(set.id);
    const total = setVoteTotal(set.id);
    const L = setLeaders(set.id);
    const leaderNames = cands
      .filter(c => L.keys.indexOf(norm(c.nickname)) >= 0)
      .map(c => c.nickname);

    const head = '<div class="mvp-head">' +
      '<span class="mvp-title">' + title + '</span>' +
      timer +
      '<span class="mvp-meta">' +
      (total ? total + '표' : '아직 표 없음') +
      (leaderNames.length ? ' \u00b7 \ud83d\udc51 MVP ' + esc(leaderNames.join(', ')) + ' ' + L.votes + '표' : '') +
      (mine && !closed ? ' \u00b7 내 선택 ' + esc(mine) : '') +
      '</span></div>';

    const rows = cands.map(c => {
      const n = voteCount(set.id, c.nickname);
      const isMine = !!mine && norm(mine) === norm(c.nickname);
      const isLeader = n > 0 && n === L.votes;
      const pct = total ? Math.max(4, Math.round((n / total) * 100)) : 0;
      const cls = 'mvp-cand ' + c.side + (isMine ? ' mine' : '') + (isLeader ? ' leader' : '');
      const inner = '<span class="mvp-bar" style="width:' + pct + '%"></span>' +
        '<span class="mvp-name">' + (isLeader ? '<span class="crown">\ud83d\udc51</span>' : '') + esc(c.nickname) +
        (POS_KO[c.pos] ? '<small>' + esc(POS_KO[c.pos]) + '</small>' : '') + '</span>' +
        '<span class="mvp-cnt">' + n + '</span>';
      if (closed) {
        return '<button type="button" class="' + cls + ' locked" disabled aria-disabled="true" title="10분 투표가 마감되었습니다">' + inner + '</button>';
      }
      return '<button type="button" class="' + cls + '"' +
        ' data-action="vote-mvp" data-set="' + esc(set.id) + '" data-nick="' + esc(c.nickname) + '"' +
        ' aria-pressed="' + (isMine ? 'true' : 'false') + '"' +
        ' title="' + esc(c.nickname) + '에게 투표">' +
        inner + '</button>';
    }).join('');

    const note = closed
      ? '<p class="mvp-note">10분 투표가 마감되었습니다. 위 집계가 최종 결과입니다.</p>'
      : '<p class="mvp-note">이름을 누르면 그 선수에게 투표합니다. 한 세트에 1표이고, 다른 선수를 누르면 표가 옮겨집니다.</p>';

    return wrapOpen + head +
      '<div class="mvp-cands">' + rows + '</div>' +
      (compact ? '' : note) +
      '</div>';
  }

  async function castVote(setId, nickname) {
    const found = findMatchBySet(setId);
    if (!found) { toast('세트 정보를 찾을 수 없습니다. 새로고침해 주세요.', 'err'); return; }
    if (voteClosed(found.match, found.set)) {
      toast('10분 투표가 마감되었습니다. 최종 집계만 볼 수 있습니다.', 'err');
      refreshVotes();
      return;
    }
    if (state.voteError) { toast('투표 기능이 아직 서버에 없습니다. SQL 패치를 실행해 주세요.', 'err'); return; }
    const token = voterToken();
    const prev = myVoteOf(setId);
    try {
      await api.voteMvp(setId, nickname, token);
      rememberMyVote(setId, nickname);
      await loadVotes();
      refreshVotes();
      toast((prev && norm(prev) !== norm(nickname))
        ? nickname + ' 님으로 표를 옮겼습니다.'
        : nickname + ' 님에게 MVP 투표했습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast('투표 실패: ' + errMsg(e), 'err');
    }
  }

  /** 투표 직후 — 히스토리·세트 진행의 투표칸만 새로 그림 */
  function refreshVotes() {
    state.mvpCounts = computeMvpCounts();
    $$('.mvp-box[data-set]').forEach(box => {
      const found = findMatchBySet(box.dataset.set);
      if (!found) return;
      const tmp = document.createElement('div');
      tmp.innerHTML = voteWidgetHtml(found.match, found.set, box.dataset.compact === '1');
      const next = tmp.firstElementChild;
      if (next) box.replaceWith(next);
    });
    renderMvp();
    renderPlayers();
  }

  function setVoteCard(match, set) {
    const sideHtml = (sd, label) => {
      const team = (sd === 'blue' ? match.blue_team : match.red_team) || [];
      const picks = set[sd + '_picks'] || {};
      const items = team.map(mem =>
        '<li><span class="p">' + posLabel(mem.pos) + '</span><b>' + esc(mem.nickname) + '</b>' +
        (picks[mem.pos] ? '<span class="ch">' + champImg(picks[mem.pos]) + esc(picks[mem.pos]) + '</span>' : '') + '</li>'
      ).join('');
      return '<div class="scteam ' + sd + '"><h5>' + label + '</h5><ul>' +
        (items || '<li><b>\u2014</b></li>') + '</ul></div>';
    };
    const cls = set.winner === 'blue' ? ' blue' : set.winner === 'red' ? ' red' : '';
    const txt = set.winner === 'blue' ? '블루 승' : set.winner === 'red' ? '레드 승' : '미정';
    return '<article class="setcard">' +
      '<div class="setcard-head">' +
      '<span class="sno">SET ' + esc(set.set_no) + '</span>' +
      '<span class="res' + cls + '">' + txt + '</span>' +
      '<span class="grow"></span>' +
      '<span class="small">' + (set.fear_mode === 'hard' ? '하드 피어리스' : '피어리스') + '</span>' +
      '</div>' +
      '<div class="setcard-body">' + sideHtml('blue', '블루') + sideHtml('red', '레드') + '</div>' +
      voteWidgetHtml(match, set, false) +
      '</article>';
  }

  function renderMvp() {
    const root = $('#mvpRoot');
    if (!root) return;
    const meta = $('#mvpMeta');
    const latest = latestSavedSet();

    if (meta) {
      meta.textContent = latest
        ? (voteClosed(latest.match, latest.set) ? '최근 세트 · 투표 마감' : '최근 세트 · 투표 중')
        : '경기 없음';
    }

    const warn = state.voteError
      ? '<div class="banner"><span>\u26a0\ufe0f</span><div><b>MVP 투표가 아직 서버에 없습니다.</b><br>' +
        'Supabase 대시보드 → SQL Editor 에서 <code>patch-2026-12-11.sql</code> 내용을 붙여넣고 RUN 하면 이 화면에서 바로 투표할 수 있습니다.</div></div>'
      : '';

    if (!state.matches.length) {
      root.innerHTML = warn +
        '<div class="empty"><div class="big">\ud83d\udc51</div><h3>아직 저장된 경기가 없습니다</h3>' +
        '<p>관리자가 경기를 저장하면 마지막 세트의 MVP 투표가 10분 동안 열립니다.</p>' +
        '<div class="row"><button class="btn ghost small" data-action="go-sets">세트 진행으로</button></div></div>';
      syncVoteTicker();
      return;
    }

    if (!latest) {
      root.innerHTML = warn +
        '<div class="empty"><div class="big">\u23f1\ufe0f</div><h3>아직 저장된 세트가 없습니다</h3>' +
        '<p>관리자가 세트를 저장하면 그 세트의 MVP 투표가 10분 동안 열립니다.</p>' +
        '<div class="row"><button class="btn ghost small" data-action="go-sets">세트 진행으로</button></div></div>';
      syncVoteTicker();
      return;
    }

    const m = latest.match;
    const set = latest.set;
    const when = kstParts(set.created_at || m.created_at || '');
    const closed = voteClosed(m, set);
    const L = setLeaders(set.id);
    const leaderNames = mvpCandidates(m)
      .filter(c => L.keys.indexOf(norm(c.nickname)) >= 0)
      .map(c => c.nickname);
    const total = setVoteTotal(set.id);

    const head = '<div class="mvpnow-head">' +
      '<span class="mvpnow-tag">가장 최근 세트</span>' +
      '<b class="mvpnow-when">Set ' + esc(set.set_no) +
        (when ? ' · ' + when.date + ' (' + when.week + ') ' + when.time : '') + '</b>' +
      (m.note ? '<span class="mvpnow-note">' + esc(m.note) + '</span>' : '') +
      '<span class="grow"></span>' +
      (closed
        ? '<span class="mvpnow-final">\ud83d\udc51 MVP ' +
            (leaderNames.length ? esc(leaderNames.join(', ')) + ' · ' + L.votes + '표' : '없음') + '</span>'
        : '<span class="mvpnow-total">' + (total ? '총 ' + total + '표' : '아직 표 없음') + '</span>') +
      '</div>';

    const foot = closed
      ? '<p class="mvpnow-foot">이 세트의 투표는 마감되었습니다. 다음 세트가 저장되면 새 투표가 10분 동안 열립니다.</p>'
      : '<p class="mvpnow-foot">이 세트가 저장된 뒤 <b>10분 동안만</b> 투표할 수 있습니다. 이름을 누르면 그 선수에게 투표됩니다.</p>';

    root.innerHTML = warn + '<div class="mvpnow' + (closed ? ' closed' : '') + '">' + head +
      setVoteCard(m, set) + foot + '</div>';
    syncVoteTicker();
  }

  /* --- 10분 투표 타이머 (화면에 보이는 카운트다운만 1초마다 갱신) --- */
  let voteTicker = null;

  function timerShown(el) {
    if (!el || el.closest('[hidden]')) return false;
    const view = el.closest('.view');
    return !view || !view.hidden;
  }

  function syncVoteTicker() {
    const need = $$('.mvp-timer.live').some(timerShown);
    if (need && !voteTicker) {
      voteTicker = window.setInterval(tickVoteTimers, 1000);
    } else if (!need && voteTicker) {
      window.clearInterval(voteTicker);
      voteTicker = null;
    }
  }

  function tickVoteTimers() {
    let expired = false;
    $$('.mvp-timer.live').forEach(el => {
      if (!timerShown(el)) return;
      const at = Number(el.dataset.at || 0);
      const left = at ? (at + VOTE_WINDOW_MS - Date.now()) : 0;
      if (left > 0) {
        el.textContent = '\u23f1\ufe0f ' + clockText(left) + ' 남음';
        el.classList.toggle('urgent', left <= 60000);
      } else {
        el.textContent = '\ud83d\udd12 투표 마감 (10분 경과)';
        el.classList.remove('live', 'urgent');
        el.classList.add('done');
        expired = true;
      }
    });
    if (expired) { refreshVotes(); return; }
    if (!$$('.mvp-timer.live').some(timerShown)) syncVoteTicker();
  }

  /* ---------------------------------------------------------
     6-2. 📅 내전 모집 (예약)
     날짜별 모집을 열고, 등록된 선수가 자기 이름으로 참가 신청/취소합니다.
     --------------------------------------------------------- */
  /** 모집 기능(테이블·함수)이 아직 DB에 없는 오류인지 */
  function isMissingEventsDb(e) {
    if (!e) return false;
    if (e.code === '42501') return false;                  // 권한 오류는 패치 문제가 아닙니다
    const raw = String(e.message || e.details || e.hint || '');
    return e.code === '42P01' || e.code === '42883' || e.code === 'PGRST202' || e.code === 'PGRST205' ||
      /custom_event/i.test(raw);
  }
  function eventErrText(e) {
    if (state.eventsMissing || isMissingEventsDb(e)) {
      return 'DB에 아직 모집 기능이 없습니다. Supabase SQL Editor에서 patch-events.sql 을 실행한 뒤 다시 시도해 주세요.';
    }
    return errMsg(e);
  }

  function eventTimeText(ev) { return String((ev && ev.event_time) || '').trim(); }
  /** 모집 시각(ms) — 시간이 없으면 그날 23:59 로 봅니다. */
  function eventAt(ev) {
    const t = eventTimeText(ev) || '23:59';
    const ms = Date.parse(String((ev && ev.event_date) || '') + 'T' + t + ':00+09:00');
    return isNaN(ms) ? 0 : ms;
  }
  function eventPast(ev) {
    const at = eventAt(ev);
    return !!at && at < Date.now();
  }
  /** '2026-12-17' → '12.17' */
  function eventWhenLabel(ev) {
    const p = String((ev && ev.event_date) || '').slice(0, 10).split('-');
    return p.length === 3 ? Number(p[1]) + '.' + Number(p[2]) : String((ev && ev.event_date) || '');
  }
  /** 오늘 / 내일 / D-3 */
  function eventDayTag(ev) {
    const ymd = String((ev && ev.event_date) || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
    const today = todayISO();
    if (ymd === today) return '오늘';
    const t = new Date();
    t.setDate(t.getDate() + 1);
    const tom = t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
    if (ymd === tom) return '내일';
    const days = Math.round((Date.parse(ymd + 'T00:00:00+09:00') - Date.parse(today + 'T00:00:00+09:00')) / 86400000);
    return (days > 1 && days <= 30) ? 'D-' + days : '';
  }
  /** 가까운 모집이 위로, 지난 모집은 아래로 (최근 날짜부터) */
  function cmpEventRows(a, b) {
    const pa = eventPast(a) ? 1 : 0, pb = eventPast(b) ? 1 : 0;
    if (pa !== pb) return pa - pb;
    const ka = String(a.event_date) + ' ' + (eventTimeText(a) || '99:99');
    const kb = String(b.event_date) + ' ' + (eventTimeText(b) || '99:99');
    if (ka !== kb) return pa ? (ka < kb ? 1 : -1) : (ka < kb ? -1 : 1);
    return String(a.created_at || '') < String(b.created_at || '') ? -1 : 1;
  }
  /** 신청 순서(선착순) 그대로의 선수 목록 */
  function eventSignupPlayers(ev) {
    const rows = ((ev && ev.signups) || []).slice().sort((a, b) =>
      (String(a.created_at || '') < String(b.created_at || '') ? -1 : 1));
    return rows.map(r => state.players.find(p => p && p.id === r.player_id)).filter(Boolean);
  }
  function eventCounts(ev) {
    const n = ((ev && ev.signups) || []).length;
    const target = Number(ev && ev.target_count) || 10;
    return { n: n, target: target, wait: Math.max(0, n - target) };
  }
  /** 모집 열기 폼 기본값 — 저녁 8시가 지났으면 내일을 기본으로 */
  function defaultEventDate() {
    const d = new Date();
    if (d.getHours() >= 20) d.setDate(d.getDate() + 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function eventFormValues() {
    if (!state.eventForm) state.eventForm = { date: defaultEventDate(), time: '20:00', title: '', target: 10 };
    return state.eventForm;
  }

  async function loadEvents(opts) {
    const silent = !!(opts && opts.silent);
    try {
      const rows = await api.listEvents();
      state.events = (rows || []).map(e => Object.assign({}, e, { signups: e.signups || [] }));
      state.eventsError = '';
      state.eventsMissing = false;
    } catch (e) {
      console.warn('모집 목록을 불러오지 못했습니다.', e);
      if (!silent) {                      // 조용한 동기화 실패는 기존 목록을 유지
        state.events = [];
        state.eventsMissing = isMissingEventsDb(e);
        state.eventsError = String((e && (e.message || e.details || e.hint)) || e);
      }
    }
  }

  function eventFormHtml() {
    const f = eventFormValues();
    return '<div class="panel enew">' +
      '<div class="panel-head">' +
      '<h2>모집 열기 <span class="count">개최자 · 관리자</span></h2>' +
      '<span class="ehint">날짜를 정해 열면 참가자가 자기 이름으로 신청합니다.</span>' +
      '</div>' +
      '<div class="enew-grid">' +
      '<div class="field"><label for="evDate">날짜</label>' +
      '<input type="date" id="evDate" value="' + esc(f.date || '') + '"></div>' +
      '<div class="field"><label for="evTime">시간</label>' +
      '<input type="time" id="evTime" value="' + esc(f.time || '') + '"></div>' +
      '<div class="field"><label for="evTarget">목표 인원</label>' +
      '<input type="number" id="evTarget" min="2" max="30" step="1" value="' + esc(f.target || 10) + '"></div>' +
      '<div class="field"><label for="evTitle">제목 · 메모 <span class="hint-inline">(선택)</span></label>' +
      '<input type="text" id="evTitle" maxlength="60" placeholder="예: 5판 3선 내전" value="' + esc(f.title || '') + '"></div>' +
      '</div>' +
      '<div class="enew-foot">' +
      '<button type="button" class="btn primary small" data-action="event-create">모집 열기</button>' +
      '<span class="ehint">목표 인원을 넘겨 신청하면 <b>대기</b>로 표시됩니다.</span>' +
      '<span class="err" id="evErr"></span>' +
      '</div>' +
      '</div>';
  }

  function eventCardHtml(ev) {
    const players = eventSignupPlayers(ev);
    const c = eventCounts(ev);
    const open = ev.status === 'open';
    const past = eventPast(ev);
    const host = canHost();
    const week = weekOfDate(ev.event_date);
    const dayTag = past ? '' : eventDayTag(ev);

    const chipHtml = (p, idx) => {
      const isWait = idx >= c.target;
      const aff = affOf(p)[0] || '';
      const posHtml = posMiniHtml(p);
      return '<span class="echip' + (isWait ? ' wait' : '') + '">' +
        (posHtml ? '<span class="echip-pos">' + posHtml + '</span>' : '') +
        '<b>' + esc(p.nickname) + '</b>' +
        (aff ? '<small class="echip-aff">' + esc(aff) + '</small>' : '') +
        (isWait ? '<small class="echip-wait">대기</small>' : '') +
        (open
          ? '<button type="button" class="echip-x" data-action="event-leave" data-event="' + esc(ev.id) + '"' +
            ' data-player="' + esc(p.id) + '" title="' + esc(p.nickname) + ' 참가 취소"' +
            ' aria-label="' + esc(p.nickname) + ' 참가 취소">✕</button>'
          : '') +
        '</span>';
    };

    const head = '<div class="ecard-top">' +
      '<span class="edate"><b>' + esc(eventWhenLabel(ev)) + '</b>' +
      (week ? '<span class="eweek">(' + esc(week) + ')</span>' : '') +
      (eventTimeText(ev) ? '<span class="etime">' + esc(eventTimeText(ev)) + '</span>' : '') +
      (dayTag ? '<span class="edaytag">' + esc(dayTag) + '</span>' : '') +
      (past ? '<span class="edaytag past">지난 날짜</span>' : '') +
      '</span>' +
      '<span class="etitle">' + esc(ev.title || '내전 모집') + '</span>' +
      '<span class="grow"></span>' +
      '<span class="ebadge ' + (open ? 'open' : 'closed') + '">' + (open ? '모집중' : '마감') + '</span>' +
      '<span class="ecount">' + c.n + ' / ' + c.target + '명' +
      (c.wait ? '<em>대기 ' + c.wait + '명</em>' : '') + '</span>' +
      '</div>';

    /* 참가 신청 — 등록된 선수 중 아직 이 모집에 없는 사람 */
    const inEvent = {};
    players.forEach(p => { inEvent[p.id] = true; });
    const affSel = state.eventAff[ev.id] || '';
    const pool = state.players
      .filter(p => p && !inEvent[p.id] && (!affSel || affOf(p).indexOf(affSel) >= 0))
      .slice()
      .sort((a, b) => String(a.nickname).localeCompare(String(b.nickname), 'ko'));
    const pickOpts = '<option value="">— 선수 선택 —</option>' + pool.map(p =>
      '<option value="' + esc(p.id) + '"' + (state.eventPick[ev.id] === p.id ? ' selected' : '') + '>' +
      esc(p.nickname) + ' · ' + esc(POS_KO[p.main_pos] || '') +
      (affOf(p).length ? ' · ' + esc(affOf(p).join('/')) : '') +
      '</option>').join('');

    const signup = open
      ? '<div class="esignup">' +
        (state.affiliations.length
          ? '<select class="select esel" data-event-aff="' + esc(ev.id) + '" aria-label="소속 필터">' +
            '<option value="">소속 전체</option>' +
            state.affiliations.map(a => '<option value="' + esc(a) + '"' +
              (affSel === a ? ' selected' : '') + '>' + esc(a) + '</option>').join('') +
            '</select>'
          : '') +
        '<select class="select esel esel-player" data-event-pick="' + esc(ev.id) + '"' +
        ' aria-label="참가할 선수 선택"' + (pool.length ? '' : ' disabled') + '>' +
        (pool.length ? pickOpts : '<option value="">신청할 선수가 없습니다</option>') +
        '</select>' +
        '<button type="button" class="btn primary small" data-action="event-join"' +
        ' data-event="' + esc(ev.id) + '"' + (pool.length ? '' : ' disabled') + '>참가 신청</button>' +
        '</div>' +
        (pool.length ? '' : '<p class="esignup-none">' +
          (state.players.length
            ? (affSel ? esc(affSel) + ' 소속 선수는 모두 신청했습니다.' : '등록된 선수가 모두 신청했습니다.')
            : '등록된 선수가 없습니다. 플레이어 탭에서 먼저 등록해 주세요.') + '</p>')
      : '<p class="esignup-none">마감된 모집입니다. 다시 열면 참가 신청·취소를 할 수 있습니다.</p>';

    const acts = [];
    if (host) {
      acts.push('<button type="button" class="btn ghost small" data-action="event-balance" data-event="' + esc(ev.id) + '"' +
        (players.length ? '' : ' disabled') + '>⚡ 이 인원으로 팀 짜기</button>');
      acts.push(open
        ? '<button type="button" class="btn ghost small" data-action="event-status" data-event="' + esc(ev.id) + '" data-status="closed">모집 마감</button>'
        : '<button type="button" class="btn ghost small" data-action="event-status" data-event="' + esc(ev.id) + '" data-status="open">다시 열기</button>');
    } else {
      acts.push('<span class="ehint">🎮 모집 마감·팀 짜기는 개최자 모드에서</span>');
    }
    if (isAdmin()) {
      acts.push('<span class="grow"></span>');
      acts.push('<button type="button" class="btn danger small" data-action="event-delete" data-event="' + esc(ev.id) + '">삭제</button>');
    }

    return '<article class="ecard' + (open ? ' is-open' : ' is-closed') + (past ? ' is-past' : '') + '">' +
      head +
      '<div class="echips">' +
      (players.length
        ? players.map(chipHtml).join('')
        : '<span class="echip none">아직 신청한 선수가 없습니다 — 첫 번째로 신청해 보세요</span>') +
      '</div>' +
      signup +
      '<div class="eactions">' + acts.join('') + '</div>' +
      '</article>';
  }

  function renderEvents() {
    const root = $('#eventsRoot');
    if (!root) return;
    const meta = $('#eventsMeta');
    const list = state.events.slice().sort(cmpEventRows);
    const openCount = state.events.filter(e => e.status === 'open' && !eventPast(e)).length;
    if (meta) {
      meta.textContent = state.eventsMissing ? 'DB 패치 필요' : (openCount ? '모집중 ' + openCount + '개' : '모집 없음');
    }

    const warn = state.eventsMissing
      ? '<div class="banner"><span>⚠️</span><div><b>모집 기능이 아직 DB에 없습니다.</b><br>' +
        'Supabase 대시보드 → SQL Editor 에서 <code>patch-events.sql</code> 내용을 붙여넣고 RUN 하면 이 화면에서 바로 모집을 열 수 있습니다. ' +
        '<a href="' + PATCH_EVENTS_URL + '" target="_blank" rel="noopener">patch-events.sql 보기</a>' +
        (state.eventsError ? '<br><small style="opacity:.72">' + esc(state.eventsError) + '</small>' : '') +
        '</div></div>'
      : '';

    if (state.eventsMissing) { root.innerHTML = warn; return; }

    const top = canHost()
      ? eventFormHtml()
      : '<div class="role-banner">🔒 <b>구경 모드</b> — 참가 신청·취소는 누구나 할 수 있습니다. ' +
        '모집 <b>열기·마감·팀 짜기</b>는 개최자 모드, 모집 <b>삭제</b>는 관리자 모드에서 열립니다.</div>';

    const body = list.length
      ? '<div class="event-list">' + list.map(eventCardHtml).join('') + '</div>'
      : '<div class="empty"><div class="big">📅</div><h3>아직 열린 모집이 없습니다</h3>' +
        '<p>' + (canHost()
          ? '위에서 날짜와 인원을 정해 <b>모집 열기</b>를 누르면, 참가자가 자기 이름으로 신청합니다.'
          : '개최자·관리자가 모집을 열면 여기에서 참가 신청할 수 있습니다.') + '</p></div>';

    root.innerHTML = warn + top + body;
    bindEventForm();
  }

  /** 모집 열기 폼 — 입력값을 state 에 저장해 다른 조작 뒤에도 남깁니다. */
  function bindEventForm() {
    const pairs = [['#evDate', 'date'], ['#evTime', 'time'], ['#evTarget', 'target'], ['#evTitle', 'title']];
    pairs.forEach(pair => {
      const el = $(pair[0]);
      if (!el) return;
      el.addEventListener('input', () => {
        const f = eventFormValues();
        f[pair[1]] = pair[1] === 'target' ? Number(el.value) : el.value;
      });
    });
  }

  async function createEvent() {
    if (!requireHost('모집 열기')) return;
    const f = eventFormValues();
    const dateEl = $('#evDate'), timeEl = $('#evTime'), titleEl = $('#evTitle'), targetEl = $('#evTarget');
    const date = (dateEl ? dateEl.value : f.date) || '';
    const time = ((timeEl ? timeEl.value : f.time) || '').trim();
    const title = ((titleEl ? titleEl.value : f.title) || '').trim();
    const target = Number((targetEl ? targetEl.value : f.target) || 10);
    const err = $('#evErr');

    if (!date) { if (err) err.textContent = '날짜를 선택하세요.'; return; }
    if (!target || target < 2 || target > 30) { if (err) err.textContent = '목표 인원은 2 ~ 30명으로 정하세요.'; return; }
    if (title.length > 60) { if (err) err.textContent = '제목·메모는 60자까지입니다.'; return; }
    if (err) err.textContent = '';

    state.eventForm = { date: date, time: time, title: title, target: target };
    try {
      const row = await api.createEvent(state.passcode, { date: date, time: time, title: title, target: target });
      await loadEvents();
      renderEvents();
      const when = row && row.event_date ? eventWhenLabel(row) : eventWhenLabel({ event_date: date });
      toast(when + (time ? ' ' + time : '') + ' 모집을 열었습니다.', 'ok');
    } catch (e) {
      console.error(e);
      if (isMissingEventsDb(e)) { state.eventsMissing = true; renderEvents(); }
      toast('모집 열기 실패: ' + eventErrText(e), 'err');
    }
  }

  async function joinEvent(eventId) {
    const sel = document.querySelector('[data-event-pick="' + eventId + '"]');
    const playerId = sel ? sel.value : '';
    if (!playerId) { toast('참가할 선수를 먼저 선택하세요.', 'err'); return; }
    const p = state.players.find(x => x.id === playerId);
    try {
      await api.joinEvent(eventId, playerId);
      state.eventPick[eventId] = '';
      await loadEvents();
      renderEvents();
      toast((p ? p.nickname + ' 님을 ' : '') + '참가 명단에 올렸습니다.', 'ok');
    } catch (e) {
      console.error(e);
      if (isMissingEventsDb(e)) { state.eventsMissing = true; renderEvents(); }
      toast('참가 신청 실패: ' + eventErrText(e), 'err');
    }
  }

  async function leaveEvent(eventId, playerId) {
    const p = state.players.find(x => x.id === playerId);
    try {
      await api.leaveEvent(eventId, playerId);
      await loadEvents();
      renderEvents();
      toast((p ? p.nickname + ' 님을 ' : '') + '참가 명단에서 뺐습니다.', 'ok');
    } catch (e) {
      console.error(e);
      if (isMissingEventsDb(e)) { state.eventsMissing = true; renderEvents(); }
      toast('참가 취소 실패: ' + eventErrText(e), 'err');
    }
  }

  async function setEventStatus(eventId, status) {
    if (!requireHost(status === 'closed' ? '모집 마감' : '모집 다시 열기')) return;
    try {
      await api.setEventStatus(state.passcode, eventId, status);
      await loadEvents();
      renderEvents();
      toast(status === 'closed' ? '모집을 마감했습니다.' : '모집을 다시 열었습니다.', 'ok');
    } catch (e) {
      console.error(e);
      if (isMissingEventsDb(e)) { state.eventsMissing = true; renderEvents(); }
      toast('상태 변경 실패: ' + eventErrText(e), 'err');
    }
  }

  async function deleteEvent(eventId) {
    if (!requireAdmin('모집 삭제')) return;
    const ev = state.events.find(e => e.id === eventId);
    const ok = await confirmDialog({
      title: '모집 삭제', danger: true, okText: '삭제',
      message: (ev ? '<b>' + esc(eventWhenLabel(ev)) + (eventTimeText(ev) ? ' ' + esc(eventTimeText(ev)) : '') + '</b> 모집' : '이 모집') +
        '과 참가 신청 명단이 함께 지워집니다.<br>지난 경기 기록은 그대로 남습니다. 계속할까요?'
    });
    if (!ok) return;
    try {
      await api.deleteEvent(state.passcode, eventId);
      await loadEvents();
      renderEvents();
      toast('모집을 삭제했습니다.', 'ok');
    } catch (e) {
      console.error(e);
      if (isMissingEventsDb(e)) { state.eventsMissing = true; renderEvents(); }
      toast('삭제 실패: ' + eventErrText(e), 'err');
    }
  }

  /** 모집된 선수(선착순 최대 10명)를 밸런싱 탭의 선택 인원으로 옮깁니다. */
  function eventToBalance(eventId) {
    if (!requireHost('이 인원으로 팀 짜기')) return;
    const ev = state.events.find(e => e.id === eventId);
    if (!ev) { toast('모집을 찾을 수 없습니다. 새로고침해 주세요.', 'err'); return; }
    const players = eventSignupPlayers(ev).slice(0, 10);
    if (!players.length) { toast('아직 신청한 선수가 없습니다.', 'err'); return; }

    state.selected = new Set(players.map(p => p.id));
    state.pins = {};
    state.nextUp = new Set();
    state.poolAff = '';
    state.results = null;
    state.resultsError = '';
    setView('balance');
    renderBalance();

    if (players.length < 10) {
      toast('신청 ' + players.length + '명을 선택했습니다. 10명이 모이면 밸런싱할 수 있습니다.', 'err');
      return;
    }
    runBalance(true);
    toast('선착순 10명을 선택해 밸런싱했습니다.', 'ok');
  }

  /* ---------------------------------------------------------
     7. 렌더 — 헤더
     --------------------------------------------------------- */
  function renderHeader() {
    const badge = $('#connBadge');
    const btn = $('#adminBtn');
    const foot = $('#footerState');

    if (USE_REMOTE) {
      badge.textContent = '공용 DB';
      badge.className = 'conn-badge remote';
      badge.title = 'Supabase에 연결되어 모두가 같은 기록을 봅니다.';
      if (foot) foot.textContent = 'Supabase 연결됨 · 모두 같은 기록';
    } else {
      badge.textContent = '로컬';
      badge.className = 'conn-badge local';
      badge.title = '이 브라우저에만 저장되는 미리보기 모드입니다.';
      if (foot) foot.textContent = '로컬 미리보기 · 이 브라우저에만 저장';
    }

    btn.textContent = state.role === 'admin' ? '🔓 관리자 모드' : state.role === 'host' ? '🎮 개최자 모드' : '🔒 구경 모드';
    btn.className = 'admin-btn role-' + state.role;
    btn.title = state.role === 'viewer'
      ? (USE_REMOTE
          ? '암호를 넣으면 🎮 개최자 모드(경기 진행·기록) 또는 🔓 관리자 모드(수정·삭제)로 바뀝니다.'
          : '로컬 미리보기에서는 바로 편집할 수 있습니다.')
      : roleText() + ' — 클릭하면 구경 모드로 돌아갑니다.';
    btn.setAttribute('aria-label', '현재 ' + roleText() + ' · 클릭해서 전환');
    document.body.classList.toggle('is-host', canHost());
    document.body.classList.toggle('is-admin', isAdmin());
  }

  /* ---------------------------------------------------------
     8. 렌더 — 밸런싱
     --------------------------------------------------------- */
  function poolPlayers() {
    const aff = state.poolAff;
    if (!aff) return state.players.slice();
    return state.players.filter(p => affOf(p).indexOf(aff) >= 0);
  }

  function renderPoolAff() {
    const el = $('#poolAff');
    if (!el) return;
    const cur = state.poolAff || '';
    let html = '<span class="aff-filter-label">소속</span>' +
      '<button type="button" class="aff-chip-btn' + (!cur ? ' on' : '') + '" data-action="pool-aff" data-name="">전체' +
      '<small>' + state.players.length + '</small></button>' +
      state.affiliations.map(a =>
        '<button type="button" class="aff-chip-btn' + (cur === a ? ' on' : '') + '" data-action="pool-aff" data-name="' + esc(a) + '">' +
        esc(a) + '<small>' + state.players.filter(p => affOf(p).indexOf(a) >= 0).length + '</small></button>'
      ).join('');
    if (!state.affiliations.length) html += '<span class="aff-filter-empty">아직 소속이 없습니다</span>';
    el.innerHTML = html;
  }

  function setPoolAff(name) {
    state.poolAff = name || '';
    const allowed = {};
    poolPlayers().forEach(p => { allowed[p.id] = true; });
    Array.from(state.selected).forEach(id => { if (!allowed[id]) state.selected.delete(id); });
    state.results = null;
    renderBalance();
  }

  function renderPool() {
    const pool = $('#pool');
    const players = poolPlayers().sort((a, b) =>
      playerScore(b, state.weight) - playerScore(a, state.weight));

    if (!state.players.length) {
      pool.innerHTML =
        '<div class="empty" style="grid-column:1/-1">' +
        '<div class="big">👥</div>' +
        '<h3>아직 등록된 선수가 없습니다</h3>' +
        '<p>플레이어 탭에서 내전 인원을 등록하면 밸런싱을 시작할 수 있습니다.' +
        (USE_REMOTE ? '' : '<br>먼저 예시 데이터로 화면을 둘러볼 수 있어요.') + '</p>' +
        '<div class="row">' +
        (USE_REMOTE ? '' : '<button class="btn primary small" data-action="demo">예시 데이터 넣기</button>') +
        '<button class="btn ghost small" data-action="go-players">플레이어 탭으로</button>' +
        '</div></div>';
      return;
    }

    if (!players.length) {
      pool.innerHTML =
        '<div class="empty" style="grid-column:1/-1">' +
        '<div class="big">🔎</div>' +
        '<h3>' + esc(state.poolAff) + ' 소속 선수가 없습니다</h3>' +
        '<p>다른 소속을 고르거나 <b>전체</b>를 선택해 주세요.</p>' +
        '<div class="row"><button class="btn ghost small" data-action="pool-aff" data-name="">전체 보기</button>' +
        '<button class="btn ghost small" data-action="go-players">플레이어 탭으로</button></div></div>';
      return;
    }

    pool.innerHTML = players.map(p => {
      const on = state.selected.has(p.id);
      const score = playerScore(p, state.weight);
      const pin = pinOf(p.id);
      return '<button type="button" class="pcard' + (on ? ' on' : '') + '" data-action="toggle-player" data-id="' + esc(p.id) + '">' +
        '<span class="av">' + esc((p.nickname || '?').slice(0, 1)) + '</span>' +
        '<span class="who">' +
        '<span class="nick">' + esc(p.nickname) + '</span>' +
        '<span class="meta">' +
        '<span class="tierline">' + tierPairHtml(p) + '</span>' +
        posBadgesHtml(p) +
        '<span class="pos-tag">' + score.toFixed(1) + 'p</span>' +
        (pin.team ? '<span class="pos-tag pin ' + pin.team + '">' + (pin.team === 'blue' ? '블루 고정' : '레드 고정') + '</span>' : '') +
        (pin.pos ? '<span class="pos-tag pin">' + posLabel(pin.pos) + ' 고정</span>' : '') +
        '</span></span>' +
        '<span class="check" aria-hidden="true">✓</span>' +
        '</button>';
    }).join('');
  }

  function updatePickCount() {
    const n = state.selected.size;
    const el = $('#pickCount');
    if (el) {
      el.textContent = n + ' / 10';
      el.classList.toggle('full', n === 10);
    }
    const btn = $('#runBalance');
    if (btn) btn.disabled = n !== 10;
    const meta = $('#poolMeta');
    if (meta) {
      meta.textContent = state.poolAff
        ? state.poolAff + ' ' + poolPlayers().length + '명 / 전체 ' + state.players.length + '명'
        : '등록 선수 ' + state.players.length + '명';
    }
  }

  function statLine(p) {
    const st = statFor(p);
    if (!st.games) return '전적 없음';
    return st.w + '승 ' + st.l + '패 · ' + st.rate + '%';
  }

  function renderResults() {
    const root = $('#balanceResults');
    if (state.resultsError) {
      root.innerHTML = '<div class="banner"><span>⚠️</span><div><b>조합을 만들 수 없습니다.</b><br>' + esc(state.resultsError) + '</div></div>';
      return;
    }
    if (!state.results || !state.results.length) { root.innerHTML = ''; return; }

    const header =
      '<div class="results-head"><h2>가장 공정한 조합 3개</h2>' +
      '<span class="sub">점수 차이가 작은 순서 · ' +
      (state.weight === 0.5 ? '최고/현재 50:50' : '최고 ' + Math.round((1 - state.weight) * 100) + '% · 현재 ' + Math.round(state.weight * 100) + '%') +
      '</span></div>';

    const cards = state.results.map((r, idx) => {
      const diffTxt = r.diff < 0.005 ? '완벽 균형' : '차이 ' + r.diff.toFixed(2);
      const side = (t, cls, label) =>
        '<div class="team ' + cls + '">' +
        '<div class="team-head"><span class="team-name">' + label + '</span>' +
        '<span class="team-avg"><b>' + t.strength.toFixed(1) + '</b> 팀 점수</span></div>' +
        t.assign.slice().sort((a, b) => POS_KEYS.indexOf(a.pos) - POS_KEYS.indexOf(b.pos)).map(a =>
          '<div class="trow">' +
          '<span class="pchip ' + cls + '">' + posLabel(a.pos) + '</span>' +
          '<span class="p">' + esc(a.p.nickname) + '</span>' +
          '<span class="fit ' + a.fit + '">' + FIT_LABEL[a.fit] + '</span>' +
          '<span class="ttier">' + tierPairHtml(a.p) + '</span>' +
          '</div>'
        ).join('') +
        '</div>';

      return '<article class="split' + (idx === 0 ? ' best' : '') + '">' +
        '<div class="split-top">' +
        '<span class="rank">' + (idx === 0 ? 'BEST' : '#' + (idx + 1)) + '</span>' +
        '<div class="diff-wrap"><span class="diff-badge' + (r.diff > 1 ? ' warn' : '') + '">' + diffTxt + '</span></div>' +
        '<span class="pen">포지션 손실 ' + (r.pen).toFixed(1) + '점</span>' +
        '</div>' +
        '<div class="teams">' +
        side(r.blue, 'blue', '블루 진영') +
        side(r.red, 'red', '레드 진영') +
        '</div>' +
        '<div class="split-foot">' +
        '<span class="hint">' + (r.pen === 0 ? '전원 주 포지션 배치' : '포지션 손실이 가장 적은 배치로 자동 정렬') + '</span>' +
        '<button class="btn primary small host-only" data-action="apply" data-idx="' + idx + '">이 조합으로 확정 →</button>' +
        '<span class="hint viewer-hint">🎮 개최자 모드에서 확정</span>' +
        '</div>' +
        '</article>';
    }).join('');

    root.innerHTML = header + cards;
  }

  function renderPins() {
    const box = $('#pinPanel');
    if (!box) return;
    const ids = Array.from(state.selected);
    if (!ids.length) {
      box.innerHTML = '<p class="hint-text" style="margin:0">선수를 고르면 <b>팀·포지션 고정 핀</b>을 설정할 수 있습니다.</p>';
      return;
    }
    box.innerHTML = '<div class="pin-head">고정 핀 <span>선수를 블루/레드에 묶거나 포지션을 고정하면 그대로 반영합니다.</span></div>' +
      ids.map(id => {
        const p = state.players.find(x => x.id === id);
        if (!p) return '';
        const pin = pinOf(id);
        const seg = [['', '자유'], ['blue', '블루'], ['red', '레드']].map(t =>
          '<button type="button" class="pin-btn ' + (t[0] || 'free') + (pin.team === t[0] ? ' on' : '') + '"' +
          ' data-action="pin-team" data-id="' + esc(id) + '" data-team="' + t[0] + '">' + t[1] + '</button>').join('');
        return '<div class="pin-row">' +
          '<span class="pin-name">' + posIcon(p.main_pos) + esc(p.nickname) + '</span>' +
          '<span class="pin-seg">' + seg + '</span>' +
          '<select class="select pin-pos" data-pin-pos="' + esc(id) + '" aria-label="' + esc(p.nickname) + ' 포지션 고정">' +
          '<option value="">포지션 자유</option>' +
          POSITIONS.map(x => '<option value="' + x.key + '"' + (pin.pos === x.key ? ' selected' : '') + '>' + x.ko + ' 고정</option>').join('') +
          '</select>' +
          '</div>';
      }).join('');
  }

  /* ---------- 소속 랭킹 · 듀오 케미 · 천적 ---------- */
  function rosterForSide(m, side, set) {
    const swapped = !!(set && set.swap);
    const isA = (side === 'blue') !== swapped;
    return (isA ? m.blue_team : m.red_team) || [];
  }

  function boardStats(aff) {
    const inScope = (p) => !aff || affOf(p).indexOf(aff) >= 0;
    const players = state.players.filter(inScope);
    const idSet = {};
    players.forEach(p => { if (p.id) idSet[p.id] = p; });
    const nameKey = (mem) => (mem && mem.id) ? mem.id : ('name:' + norm(mem && mem.nickname));

    let best = null;
    players.forEach(p => {
      const st = statFor(p);
      if (!st.games) return;
      const rate = st.w / st.games;
      if (!best || rate > best.rate + 1e-9 || (Math.abs(rate - best.rate) < 1e-9 && st.games > best.games)) {
        best = { p: p, rate: rate, w: st.w, l: st.l, games: st.games };
      }
    });

    let king = null;
    players.forEach(p => {
      const n = mvpCountOf(p);
      if (!n) return;
      if (!king || n > king.n) king = { p: p, n: n };
    });

    const champAgg = new Map();
    players.forEach(p => {
      const st = statFor(p);
      if (!st.champStat) return;
      st.champStat.forEach((v, ch) => {
        const cur = champAgg.get(ch) || { w: 0, l: 0 };
        cur.w += v.w; cur.l += v.l;
        champAgg.set(ch, cur);
      });
    });
    const pickChamp = (minGames) => {
      let out = null;
      champAgg.forEach((v, ch) => {
        const g = v.w + v.l;
        if (g < minGames) return;
        const rate = v.w / g;
        if (!out || rate > out.rate + 1e-9 || (Math.abs(rate - out.rate) < 1e-9 && g > out.games)) {
          out = { ch: ch, rate: rate, w: v.w, l: v.l, games: g };
        }
      });
      return out;
    };
    const bestChamp = pickChamp(2) || pickChamp(1);

    const duo = new Map();
    const rival = new Map();
    state.matches.forEach(m => {
      (m.sets || []).forEach(s => {
        if (s.winner !== 'blue' && s.winner !== 'red') return;
        const sides = { blue: rosterForSide(m, 'blue', s), red: rosterForSide(m, 'red', s) };
        ['blue', 'red'].forEach(side => {
          const other = side === 'blue' ? 'red' : 'blue';
          const win = s.winner === side;
          const t = sides[side] || [];
          for (let i = 0; i < t.length; i++) {
            for (let j = i + 1; j < t.length; j++) {
              const a = t[i], b = t[j];
              if (!a || !b) continue;
              const ka = nameKey(a), kb = nameKey(b);
              if (!idSet[ka] || !idSet[kb]) continue;
              const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
              const cur = duo.get(key) || { a: a.nickname, b: b.nickname, w: 0, l: 0 };
              if (win) cur.w += 1; else cur.l += 1;
              duo.set(key, cur);
            }
          }
          t.forEach(a => {
            if (!a) return;
            const ka = nameKey(a);
            if (!idSet[ka]) return;
            (sides[other] || []).forEach(b => {
              if (!b) return;
              const kb = nameKey(b);
              const key = ka + '>' + kb;
              const cur = rival.get(key) || { a: a.nickname, b: b.nickname, w: 0, l: 0 };
              if (win) cur.w += 1; else cur.l += 1;
              rival.set(key, cur);
            });
          });
        });
      });
    });

    const pickDuo = (minGames) => {
      let out = null;
      duo.forEach(v => {
        const g = v.w + v.l;
        if (g < minGames) return;
        const rate = v.w / g;
        if (!out || rate > out.rate + 1e-9 || (Math.abs(rate - out.rate) < 1e-9 && g > out.games)) {
          out = { a: v.a, b: v.b, rate: rate, w: v.w, l: v.l, games: g };
        }
      });
      return out;
    };
    const bestDuo = pickDuo(2) || pickDuo(1);

    let nemesis = null;
    rival.forEach(v => {
      if (!v.l) return;
      if (!nemesis || v.l > nemesis.l || (v.l === nemesis.l && (v.w / (v.w + v.l)) < (nemesis.w / (nemesis.w + nemesis.l)))) {
        nemesis = { a: v.a, b: v.b, w: v.w, l: v.l };
      }
    });

    return { scope: aff || '전체', best: best, king: king, champ: bestChamp, duo: bestDuo, nemesis: nemesis };
  }

  function boardHtml() {
    const B = boardStats(state.playerAff);
    const rec = (w, l) => w + '승 ' + l + '패';
    const pct = (w, l) => (w + l) ? Math.round((w / (w + l)) * 100) + '%' : '—';
    const card = (label, main, sub, gold) =>
      '<div class="lb-card' + (gold ? ' gold' : '') + '">' +
      '<span class="lb-t">' + label + '</span>' +
      '<b>' + (main || '—') + '</b>' +
      '<span class="lb-s">' + (sub || '기록 없음') + '</span>' +
      '</div>';

    return '<div class="lb-board">' +
      '<div class="lb-head">소속 랭킹 <span>' + esc(B.scope) + '</span></div>' +
      '<div class="lb-cards">' +
      card('승률 1위', B.best ? esc(B.best.p.nickname) : '',
        B.best ? rec(B.best.w, B.best.l) + ' · ' + pct(B.best.w, B.best.l) : '') +
      card('👑 MVP 왕', B.king ? esc(B.king.p.nickname) : '', B.king ? B.king.n + '회' : '') +
      card('최고 승률 챔피언', B.champ ? esc(B.champ.ch) : '',
        B.champ ? rec(B.champ.w, B.champ.l) + ' · ' + pct(B.champ.w, B.champ.l) : '') +
      card('베스트 듀오', B.duo ? esc(B.duo.a) + ' + ' + esc(B.duo.b) : '',
        B.duo ? rec(B.duo.w, B.duo.l) + ' · ' + pct(B.duo.w, B.duo.l) : '', true) +
      card('천적', B.nemesis ? esc(B.nemesis.b) : '',
        B.nemesis ? esc(B.nemesis.a) + ' 기준 ' + B.nemesis.l + '패' : '') +
      '</div></div>';
  }

  /* ---------- 다음 판 우선 (접힌 보조 기능) ----------
     대기/관전 박스를 늘 띄우지 않습니다. 필요할 때만 「다음 판 우선」 버튼으로 열어
     남은 인원 중 누구를 다음 판에 먼저 넣을지 표시합니다. */
  function renderWaitlist() {
    const box = $('#waitPanel');
    const btn = $('#waitToggle');
    if (!box) return;

    const rest = poolPlayers().filter(p => !state.selected.has(p.id));
    const marked = state.nextUp.size;

    if (btn) {
      const show = rest.length > 0;
      btn.hidden = !show;
      if (!show) state.waitOpen = false;
      btn.classList.toggle('on', !!state.waitOpen && show);
      btn.setAttribute('aria-expanded', state.waitOpen && show ? 'true' : 'false');
      btn.innerHTML = '⭐ 다음 판 우선' + (marked ? ' <span class="wait-badge">' + marked + '</span>' : '');
    }

    if (!state.waitOpen || !rest.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }

    box.hidden = false;
    box.innerHTML =
      '<div class="wait-head">⭐ 다음 판 우선 <span>' + marked + '명</span>' +
      '<em>표시한 사람부터 「10명 채우기」가 넣습니다. (선택은 위에서 그대로 하면 됩니다)</em></div>' +
      '<div class="wait-chips">' +
      rest.map(p => {
        const on = state.nextUp.has(p.id);
        return '<button type="button" class="wait-chip' + (on ? ' on' : '') + '"' +
          ' data-action="next-up" data-id="' + esc(p.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          (on ? '✓ ' : '') + posIcon(p.main_pos) + esc(p.nickname) + '</button>';
      }).join('') +
      '</div>';
  }

  function renderBalance() {
    renderPoolAff();
    renderPool();
    renderPins();
    renderWaitlist();
    updatePickCount();
    renderResults();
  }

  /* ---------------------------------------------------------
     9. 렌더 — 세트 진행
     --------------------------------------------------------- */
  function emptySet(no) {
    const picks = () => ({ TOP: '', JUNGLE: '', MID: '', ADC: '', SUPPORT: '' });
    return { set_no: no, blue_picks: picks(), red_picks: picks(), winner: null, swap: false };
  }

  /* 진영(사이드) ↔ 팀 매핑. 팀 A = d.blue, 팀 B = d.red */
  function teamForSide(side, set) {
    const swapped = !!(set && set.swap);
    return (side === 'blue') === !swapped ? 'A' : 'B';
  }
  function sideOfTeam(team, set) {
    const swapped = !!(set && set.swap);
    return (team === 'A') === !swapped ? 'blue' : 'red';
  }
  function rosterOf(team) {
    const d = state.draft;
    if (!d) return [];
    return team === 'A' ? d.blue : d.red;
  }

  function swapSides() {
    if (!requireHost('진영 교체')) return;
    if (!state.draft) return;
    const set = state.draft.sets[Math.min(Math.max(0, state.activeSet), state.draft.sets.length - 1)];
    set.swap = !set.swap;
    const tmp = set.blue_picks;
    set.blue_picks = set.red_picks;
    set.red_picks = tmp;
    if (set.winner === 'blue') set.winner = 'red';
    else if (set.winner === 'red') set.winner = 'blue';
    saveDraft();
    renderDraft();
    toast('Set ' + set.set_no + ' — ' + (set.swap ? '블루 ↔ 레드 진영을 바꿨습니다.' : '원래 진영으로 돌렸습니다.'), 'ok');
  }

  function draftFromResult(r) {
    const toTeam = (t) => t.assign.slice()
      .sort((a, b) => POS_KEYS.indexOf(a.pos) - POS_KEYS.indexOf(b.pos))
      .map(a => ({
        id: a.p.id,
        nickname: a.p.nickname,
        riot_id: riotOf(a.p),
        pos: a.pos,
        tier: tierLabel(a.p.current_tier, a.p.current_div)
      }));
    return {
      played_on: todayISO(),
      mode: 'fearless',
      blue: toTeam(r.blue),
      red: toTeam(r.red),
      blueAvg: r.blue.strength,
      redAvg: r.red.strength,
      sets: [emptySet(1)],
      note: ''
    };
  }

  function memberOf(team, pos) {
    for (let i = 0; i < team.length; i++) if (team[i].pos === pos) return team[i];
    return null;
  }

  function setWins(d) {
    let b = 0, r = 0;
    d.sets.forEach(s => { if (s.winner === 'blue') b++; else if (s.winner === 'red') r++; });
    return { b: b, r: r };
  }

  /** 챔피언 선택 가능 여부 — 잠금은 '팀' 기준으로 따라감 (세트마다 진영이 바뀔 수 있음) */
  function champBlock(champ, side, setIdx, slotPos) {
    const d = state.draft;
    if (!d) return { blocked: false };
    const cur = d.sets[setIdx];
    const team = teamForSide(side, cur);

    // 이번 세트: 양 팀 통틀어 중복 금지 (지금 채우려는 자리는 제외)
    for (const sd of ['blue', 'red']) {
      for (const pos of POS_KEYS) {
        if (cur[sd + '_picks'][pos] !== champ) continue;
        if (sd === side && pos === slotPos) continue;
        return { blocked: true, reason: sd === side ? '이번 세트 선택됨' : '이번 세트 상대 선택' };
      }
    }

    // 앞 세트 누적: 같은 팀 / 상대 팀 각각 가장 이른 세트 번호를 모음
    let selfSet = null, oppSet = null;
    for (let i = 0; i < setIdx; i++) {
      const prev = d.sets[i];
      const selfSide = sideOfTeam(team, prev);
      const oppSide = selfSide === 'blue' ? 'red' : 'blue';
      for (const pos of POS_KEYS) {
        if (prev[selfSide + '_picks'][pos] === champ && selfSet == null) selfSet = prev.set_no;
        if (prev[oppSide + '_picks'][pos] === champ && oppSet == null) oppSet = prev.set_no;
      }
    }
    if (d.mode === 'hard') {
      if (selfSet != null) return { blocked: true, reason: 'Set ' + selfSet + ' 사용' };
      if (oppSet != null) return { blocked: true, reason: 'Set ' + oppSet + ' 사용' };
      return { blocked: false };
    }
    if (selfSet != null) return { blocked: true, reason: 'Set ' + selfSet + ' 우리 팀 사용' };
    if (oppSet != null) return { blocked: false, note: 'Set ' + oppSet + ' 상대 사용' };
    return { blocked: false };
  }

  function lockedList(side, setIdx) {
    const d = state.draft;
    const out = [];
    const team = teamForSide(side, d.sets[setIdx]);
    for (let i = 0; i < setIdx; i++) {
      const prev = d.sets[i];
      const sideForTeam = sideOfTeam(team, prev);
      const sides = d.mode === 'hard' ? ['blue', 'red'] : [sideForTeam];
      sides.forEach(sd => {
        POS_KEYS.forEach(pos => {
          const ch = prev[sd + '_picks'][pos];
          if (ch) out.push({ champ: ch, setNo: prev.set_no, side: sd });
        });
      });
    }
    return out;
  }

  function renderDraft() {
    const root = $('#draftRoot');
    const d = state.draft;

    if (!d) {
      root.innerHTML =
        '<div class="empty">' +
        '<div class="big">⚔️</div>' +
        '<h3>진행 중인 경기가 없습니다</h3>' +
        '<p>밸런싱 탭에서 10명을 골라 조합을 확정하면 여기서 세트별 챔피언을 기록할 수 있습니다.</p>' +
        '<div class="row"><button class="btn primary small" data-action="go-balance">밸런싱 하러 가기</button></div>' +
        '</div>';
      return;
    }

    const idx = Math.min(Math.max(0, state.activeSet), d.sets.length - 1);
    state.activeSet = idx;
    const set = d.sets[idx];
    const score = setWins(d);
    const host = canHost();

    // 세트 탭
    const setTabs = d.sets.map((s, i) =>
      '<button class="set-tab' + (i === idx ? ' on' : '') + '" data-action="set-tab" data-i="' + i + '">' +
      (s.winner ? '<span class="w ' + s.winner + '"></span>' : '<span class="w"></span>') +
      'Set ' + s.set_no + '</button>'
    ).join('') +
      (host ? '<button class="set-tab add" data-action="add-set">＋ 세트 추가</button>' : '');

    // 모드 — 구경 모드는 현재 모드만 보여 줍니다
    const modeSeg =
      '<div class="seg" role="group" aria-label="피어리스 모드">' +
      '<button type="button" data-action="mode" data-mode="fearless" class="' + (d.mode !== 'hard' ? 'on' : '') + '"' + (host ? '' : ' disabled') + '>피어리스</button>' +
      '<button type="button" data-action="mode" data-mode="hard" class="' + (d.mode === 'hard' ? 'on hard' : '') + '"' + (host ? '' : ' disabled') + '>하드 피어리스</button>' +
      '</div>';

    const modeNote = d.mode === 'hard'
      ? '<b>하드 피어리스</b> — 앞 세트에서 <b>양 팀이 쓴 챔피언 전부</b>가 잠깁니다.'
      : '<b>피어리스</b> — 앞 세트에서 <b>우리 팀이 쓴 챔피언만</b> 잠깁니다. 상대 팀 챔피언은 다시 쓸 수 있습니다.';

    const col = (side, label) => {
      const team = rosterOf(teamForSide(side, set));
      const rows = POS_KEYS.map(pos => {
        const mem = memberOf(team, pos);
        const ch = set[side + '_picks'][pos] || '';
        return '<div class="pick-row">' +
          '<span class="pchip ' + side + '">' + posLabel(pos) + '</span>' +
          '<span class="pick-info"><b>' + esc(mem ? mem.nickname : '—') + '</b><small>' + esc(mem ? mem.tier : '') + '</small></span>' +
          '<button type="button" class="champ-btn' + (ch ? ' filled' : '') + '" data-action="pick" data-side="' + side + '" data-pos="' + pos + '" data-set="' + idx + '"' + (host ? '' : ' disabled') + '>' +
          (ch ? champImg(ch) + '<span class="nm">' + esc(ch) + '</span>'
              : (host ? '<span class="ph">＋</span><span class="nm">챔피언 선택</span>'
                      : '<span class="ph">—</span><span class="nm">미기록</span>')) +
          '</button>' +
          '</div>';
      }).join('');
      const picked = POS_KEYS.filter(p => set[side + '_picks'][p]).length;
      return '<div class="side-col ' + side + '">' +
        '<h4><span>' + label + '</span><span>' + picked + '/5</span></h4>' + rows + '</div>';
    };

    const winBtn = (side, text) =>
      '<button type="button" class="win-btn ' + side + (set.winner === side ? ' on' : '') + '" data-action="winner" data-side="' + side + '" data-set="' + idx + '"' + (host ? '' : ' disabled') + '>' + text + '</button>';

    const blueRoster = rosterOf(teamForSide('blue', set));
    const inviteReady = d.blue.concat(d.red).some(m => {
      const lv = state.players.find(x => m.id && x.id === m.id) ||
        state.players.find(x => norm(x.nickname) === norm(m.nickname));
      return !!riotOf(lv) || !!riotOf(m);
    });
    const tools = '<div class="board-tools">' +
      '<span class="bt-info">Set ' + set.set_no + ' · 블루 진영 <b>' + esc((blueRoster[0] || {}).nickname || '—') + '</b> 팀' +
      (set.swap ? ' <span class="swapped">진영 교체</span>' : '') + '</span>' +
      (host ? '<button type="button" class="btn ghost small" data-action="swap-sides">🔄 블루 ↔ 레드 진영 바꾸기</button>' : '') +
      '</div>';

    const board = tools + '<div class="board">' +
      col('blue', '블루') +
      '<div class="vs-col">' +
      '<span class="label">SCORE</span>' +
      '<span class="score"><span class="b">' + score.b + '</span><span class="c">:</span><span class="r">' + score.r + '</span></span>' +
      '<span class="state">Set ' + set.set_no + (set.winner ? '<br>' + (set.winner === 'blue' ? '블루 승' : '레드 승') : '<br>승리 팀 선택') + '</span>' +
      '</div>' +
      col('red', '레드') +
      '</div>' +
      '<div class="set-foot">' +
      winBtn('blue', '블루 승리') +
      '<span class="mid">' + (host ? '세트 승리 팀을 눌러 주세요' : '🔒 세트 승리 기록은 개최자 모드에서') + '</span>' +
      winBtn('red', '레드 승리') +
      '</div>';

    // 잠긴 챔피언
    const lockHtml = (() => {
      if (d.mode === 'hard') {
        const list = lockedList('blue', idx);
        const uniq = [];
        list.forEach(x => { if (!uniq.some(y => y.champ === x.champ)) uniq.push(x); });
        return '<div class="lock-panel"><h4>🔒 하드 피어리스 — 양 팀 누적 잠금 (' + uniq.length + ')</h4><div class="chip-row">' +
          (uniq.length ? uniq.map(x => '<span class="lchip">' + champImg(x.champ) + esc(x.champ) + ' <span style="opacity:.65">S' + x.setNo + '</span></span>').join('')
            : '<span class="lchip none">아직 없음 — 첫 세트입니다</span>') +
          '</div></div>';
      }
      const mk = (side, label) => {
        const list = lockedList(side, idx);
        const uniq = [];
        list.forEach(x => { if (!uniq.some(y => y.champ === x.champ)) uniq.push(x); });
        return '<h4>' + label + ' 잠금 (' + uniq.length + ')</h4><div class="chip-row" style="margin-bottom:10px">' +
          (uniq.length ? uniq.map(x => '<span class="lchip ' + side + '">' + champImg(x.champ) + esc(x.champ) + ' <span style="opacity:.65">S' + x.setNo + '</span></span>').join('')
            : '<span class="lchip none">아직 없음</span>') +
          '</div>';
      };
      return '<div class="lock-panel"><h4>🔒 피어리스 — 우리 팀 누적 잠금</h4>' +
        mk('blue', '블루') + mk('red', '레드') + '</div>';
    })();

    const liveMvp = (() => {
      const saved = savedSetFor(set);
      if (saved) {
        return '<div class="live-mvp">' +
          '<div class="live-bar">' +
          '<span class="live-dot" aria-hidden="true"></span>' +
          '<b>Set ' + esc(set.set_no) + ' 저장됨</b>' +
          '<span>이 세트 MVP 투표가 열려 있습니다. 관전자는 「MVP 투표」 탭에서도 투표할 수 있습니다.</span>' +
          '<span class="grow"></span>' +
          '<button class="btn ghost tiny" data-action="go-mvp">MVP 투표 탭</button>' +
          (host ? '<button class="btn ghost tiny" data-action="save-progress">세트 내용 다시 저장</button>' : '') +
          '</div>' +
          voteWidgetHtml(saved.match, saved.set, false) +
          '</div>';
      }
      if (!host || !set.winner) return '';
      return '<div class="live-mvp">' +
        '<div class="live-bar">' +
        '<span class="live-dot" aria-hidden="true"></span>' +
        '<b>Set ' + esc(set.set_no) + ' · ' + (set.winner === 'blue' ? '블루 승' : '레드 승') + '</b>' +
        '<span>지금 저장하면 이 세트 MVP 투표가 바로 열립니다.</span>' +
        '<span class="grow"></span>' +
        '<button class="btn primary small" data-action="save-progress">이 세트 저장 · MVP 투표 열기</button>' +
        '</div></div>';
    })();

    root.innerHTML =
      (host ? '' :
        '<div class="role-banner">🔒 <b>구경 모드</b> — 지금은 보기만 됩니다. 헤더의 <b>🔒 구경 모드</b> 버튼에 <b>개최자 암호</b>를 넣으면 팀 확정·세트 기록·경기 저장을 할 수 있습니다.</div>') +
      '<div class="draft-head">' +
      '<div class="matchup">' +
      '<span class="side blue">' + esc(d.blue.map(m => m.nickname).join(' · ')) + '</span>' +
      '<span class="vs">VS</span>' +
      '<span class="side red">' + esc(d.red.map(m => m.nickname).join(' · ')) + '</span>' +
      '</div>' +
      '<div class="draft-controls">' +
      (inviteReady ? '<button type="button" class="btn ghost small" data-action="copy-invite" title="블루·레드 롤 닉네임#태그를 한 번에 복사합니다. (없는 선수는 이름으로)">📋 초대용 롤닉 복사</button>' : '') +
      modeSeg +
      '<input type="date" id="draftDate" value="' + esc(d.played_on || todayISO()) + '" aria-label="경기 날짜"' + (host ? '' : ' disabled') + '>' +
      '<input type="text" id="draftNote" value="' + esc(d.note || '') + '" placeholder="메모 (선택)" maxlength="60" aria-label="메모"' + (host ? '' : ' disabled') + '>' +
      '</div>' +
      '</div>' +
      '<p class="mode-note">' + modeNote + '</p>' +
      '<div class="set-tabs">' + setTabs + '</div>' +
      board +
      liveMvp +
      lockHtml +
      '<div class="draft-foot">' +
      '<div class="left">' +
      '<button class="btn ghost small" data-action="copy-draft">📋 카톡/디코 복사</button>' +
      (host ? '<button class="btn ghost small" data-action="reset-draft">초안 비우기</button>' : '') +
      (host && d.sets.length > 1 ? '<button class="btn ghost small" data-action="remove-set">이 세트 삭제</button>' : '') +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end">' +
      (host ?
        '<span class="draft-note host-hint">' + (d.matchId
          ? '이미 서버에 저장된 경기입니다. 「경기 저장」은 같은 경기를 업데이트합니다.'
          : '세트 승리까지 정하면 저장할 수 있습니다.') + '</span>' +
        '<button class="btn primary" data-action="save-match">경기 저장</button>'
        : '<span class="draft-note">🔒 구경 모드 — 저장은 개최자 모드에서 열립니다.</span>') +
      '</div>' +
      '</div>';

    const dateEl = $('#draftDate');
    if (dateEl) {
      dateEl.addEventListener('change', () => {
        if (!state.draft) return;
        state.draft.played_on = dateEl.value || todayISO();
        saveDraft();
      });
    }
    const noteEl = $('#draftNote');
    if (noteEl) {
      noteEl.addEventListener('input', () => {
        if (!state.draft) return;
        state.draft.note = noteEl.value.trim();
        saveDraft();
      });
    }
  }

  /* ---------------------------------------------------------
     10. 렌더 — 기록
     --------------------------------------------------------- */
  function renderHistory() {
    const root = $('#historyRoot');
    const meta = $('#historyMeta');
    const list = state.matches;

    if (meta) meta.textContent = '총 ' + list.length + '경기';

    if (!list.length) {
      root.innerHTML =
        '<div class="empty"><div class="big">📜</div>' +
        '<h3>아직 기록이 없습니다</h3>' +
        '<p>세트 진행 탭에서 경기를 저장하면 여기에 쌓입니다.</p>' +
        '<div class="row"><button class="btn ghost small" data-action="go-sets">세트 진행으로</button></div></div>';
      syncVoteTicker();
      return;
    }

    root.innerHTML = list.map(m => {
      const sets = m.sets || [];
      const mode = (sets[0] && sets[0].fear_mode) || m.fear_mode || 'fearless';
      const blue = m.blue_team || [];
      const red = m.red_team || [];
      const bScore = m.blue_score != null ? m.blue_score : sets.filter(s => s.winner === 'blue').length;
      const rScore = m.red_score != null ? m.red_score : sets.filter(s => s.winner === 'red').length;

      const when = kstParts(m.created_at);
      const dateLabel = m.played_on ? fmtDate(m.played_on) : (when ? when.date : '-');
      const week = m.played_on ? weekOfDate(m.played_on) : (when ? when.week : '');
      const timeLabel = when ? when.time : '';
      const title = m.note || '내전';
      const open = state.openMatches.has(m.id);

      const teamUl = (team) => '<ul>' + team.map(mem =>
        '<li>' + esc(mem.nickname) + ' <span>' + posLabel(mem.pos) + (mem.tier ? ' · ' + esc(mem.tier) : '') + '</span></li>'
      ).join('') + '</ul>';

      const setRows = sets.map(s => {
        const picks = (side) => POS_KEYS.map(pos => {
          const ch = (s[side + '_picks'] || {})[pos];
          return ch ? '<span class="hpick">' + champImg(ch) + '<b>' + posLabel(pos) + '</b> ' + esc(ch) + '</span>' : '';
        }).filter(Boolean).join('') || '<span style="color:#4a5b7d">기록 없음</span>';
        return '<div class="hset-wrap">' +
          '<div class="hset">' +
          '<div class="sno">Set ' + s.set_no + (s.swap ? ' <span class="swapbadge" title="이 세트는 진영을 바꿔 진행">🔄</span>' : '') + '</div>' +
          '<div class="picks">' + picks('blue') + '</div>' +
          '<div class="picks">' + picks('red') + '</div>' +
          '<div class="res ' + (s.winner || '') + '">' + (s.winner === 'blue' ? '블루 승' : s.winner === 'red' ? '레드 승' : '미정') + '</div>' +
          '</div>' +
          '<div class="hset-mvp">' + voteWidgetHtml(m, s, true) + '</div>' +
          '</div>';
      }).join('');

      const detail = '<div class="hdetail-inner">' +
        '<div class="hmeta">' +
        '<span class="hscore"><span class="b">' + bScore + '</span><span class="c">:</span><span class="r">' + rScore + '</span></span>' +
        '<span class="hmode' + (mode === 'hard' ? ' hard' : '') + '">' + (mode === 'hard' ? '하드 피어리스' : '피어리스') + '</span>' +
        '<span class="hmeta-note">' + esc(dateLabel) + (week ? ' (' + week + ')' : '') + (timeLabel ? ' ' + timeLabel : '') + ' 저장</span>' +
        '</div>' +
        '<div class="hbody">' +
        '<div class="col blue"><h5>블루</h5>' + teamUl(blue) + '</div>' +
        '<div class="col red"><h5>레드</h5>' + teamUl(red) + '</div>' +
        '</div>' +
        (sets.length ? '<div class="hsets-list">' + setRows + '</div>' : '<p class="hdetail-empty">저장된 세트가 없습니다.</p>') +
        '</div>';

      return '<article class="hcard' + (open ? ' open' : '') + '" data-id="' + esc(m.id) + '">' +
        '<div class="hsum">' +
        '<span class="hwhen"><b>' + esc(dateLabel) + '</b>' +
        (week ? '<span class="hweek">(' + week + ')</span>' : '') +
        (timeLabel ? '<span class="htime">' + timeLabel + '</span>' : '') + '</span>' +
        '<span class="htitle">' + esc(title) + '</span>' +
        '<span class="grow"></span>' +
        '<button class="btn tiny ghost" type="button" data-action="copy-match" data-id="' + esc(m.id) + '">📋 복사</button>' +
        '<button class="btn tiny danger admin-only" type="button" data-action="del-match" data-id="' + esc(m.id) + '">삭제</button>' +
        '<button class="btn small htoggle" type="button" data-action="match-detail" data-id="' + esc(m.id) + '"' +
        ' aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="hdetail-' + esc(m.id) + '">' +
        (open ? '접기' : '상세보기') + '</button>' +
        '</div>' +
        '<div class="hdetail" id="hdetail-' + esc(m.id) + '"' + (open ? '' : ' hidden') + '>' + detail + '</div>' +
        '</article>';
    }).join('');
    syncVoteTicker();
  }

  /** 기록 카드의 상세보기 접기/펼치기 — 펼친 카드는 다시 그려도 그대로 둡니다. */
  function toggleMatchDetail(id) {
    if (!id) return;
    const open = !state.openMatches.has(id);
    if (open) state.openMatches.add(id); else state.openMatches.delete(id);
    const card = document.querySelector('.hcard[data-id="' + id + '"]');
    if (card) {
      card.classList.toggle('open', open);
      const body = card.querySelector('.hdetail');
      if (body) body.hidden = !open;
      const btn = card.querySelector('[data-action="match-detail"]');
      if (btn) {
        btn.textContent = open ? '접기' : '상세보기';
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
    }
    syncVoteTicker();
  }

  /* ---------------------------------------------------------
     11. 렌더 — 플레이어
     --------------------------------------------------------- */
  function renderPlayers() {
    const root = $('#playersRoot');
    const affSel = $('#playerAff');
    if (affSel) {
      affSel.innerHTML = '<option value="">소속 전체</option>' +
        state.affiliations.map(a => '<option value="' + esc(a) + '">' + esc(a) + '</option>').join('');
      affSel.value = state.playerAff || '';
    }

    const affPanel = affPanelHtml();
    const addPanel = playerAddPanelHtml();
    const players = state.players.filter(p => !state.playerAff || affOf(p).indexOf(state.playerAff) >= 0);
    const sort = state.playerSort;

    players.sort((a, b) => {
      if (sort === 'name') return String(a.nickname).localeCompare(String(b.nickname), 'ko');
      if (sort === 'winrate') {
        const ra = statFor(a).rate == null ? -1 : statFor(a).rate;
        const rb = statFor(b).rate == null ? -1 : statFor(b).rate;
        return rb - ra;
      }
      if (sort === 'games') return statFor(b).games - statFor(a).games;
      if (sort === 'mvp') return (mvpCountOf(b) - mvpCountOf(a)) || (playerScore(b, state.weight) - playerScore(a, state.weight));
      return playerScore(b, state.weight) - playerScore(a, state.weight);
    });

    if (!state.players.length) {
      root.innerHTML = affPanel + addPanel +
        '<div class="empty"><div class="big">👥</div><h3>등록된 선수가 없습니다</h3>' +
        '<p>선수 이름과 티어, 포지션을 등록하면 밸런싱과 전적 집계가 시작됩니다.</p>' +
        '<div class="row">' +
        '<button class="btn primary small" data-action="add-player">＋ 선수 추가</button>' +
        (USE_REMOTE ? '' : '<button class="btn ghost small" data-action="demo">예시 데이터 넣기</button>') +
        '</div></div>';
      if (state.addOpen) mountAddPanel();
      return;
    }

    if (!players.length) {
      root.innerHTML = affPanel + addPanel +
        '<div class="empty"><div class="big">🔎</div><h3>' + esc(state.playerAff) + ' 소속 선수가 없습니다</h3>' +
        '<p>다른 소속을 고르거나 <b>소속 전체</b>를 선택해 주세요.</p>' +
        '<div class="row"><button class="btn ghost small" data-action="player-aff" data-name="">전체 보기</button></div></div>';
      if (state.addOpen) mountAddPanel();
      return;
    }

    const head = '<div class="tr th">' +
      '<div>이름</div><div>롤 닉네임</div><div>최고 티어</div><div>현재 티어</div><div>포지션</div><div>전적</div><div>승률</div><div>MVP</div><div>최근 챔피언</div><div></div>' +
      '</div>';
    const rows = players.map(p => {
      const st = statFor(p);
      const wrCls = st.rate == null ? '' : st.rate >= 60 ? ' hi' : st.rate < 40 ? ' lo' : ' mid';
      const champs = st.recent.length
        ? st.recent.map(c => champChip(c)).join('')
        : '<span style="font-size:11.5px;color:#4a5b7d">—</span>';
      return '<div class="tr">' +
        '<div class="nick"><span class="av">' + esc((p.nickname || '?').slice(0, 1)) + '</span><span>' + esc(p.nickname) + '</span>' +
        affOf(p).map(a => '<span class="aff">' + esc(a) + '</span>').join('') + '</div>' +
        '<div class="cell riot" data-label="롤 닉네임">' + (riotOf(p)
          ? '<button type="button" class="riot-chip" data-action="copy-riot" data-copy="' + esc(riotOf(p)) + '" title="' + esc(riotOf(p)) + ' — 눌러서 복사" aria-label="' + esc(riotOf(p)) + ' 복사">' + esc(riotOf(p)) + '</button>'
          : '') + '</div>' +
        '<div class="cell tier ' + tierClass(p.peak_tier) + '" data-label="최고">' + esc(tierLabel(p.peak_tier, p.peak_div)) + '</div>' +
        '<div class="cell tier ' + tierClass(p.current_tier) + '" data-label="현재">' + esc(tierLabel(p.current_tier, p.current_div)) + '</div>' +
        '<div class="cell pos" data-label="포지션">' + posBadgesHtml(p) + '</div>' +
        '<div class="cell wl" data-label="전적">' + (st.games ? st.w + '승 ' + st.l + '패' : '—') + '</div>' +
        '<div class="cell wr' + wrCls + '" data-label="승률">' + (st.rate == null ? '—' : st.rate + '%') + '</div>' +
        '<div class="cell mvpcount" data-label="MVP">' + (mvpCountOf(p) ? '<span class="crown">👑</span> ' + mvpCountOf(p) : '—') + '</div>' +
        '<div class="cell champs" data-label="최근">' + champs + '</div>' +
        '<div class="acts admin-only">' +
        '<button class="btn tiny ghost" data-action="edit-player" data-id="' + esc(p.id) + '">수정</button>' +
        '<button class="btn tiny danger" data-action="del-player" data-id="' + esc(p.id) + '">삭제</button>' +
        '</div>' +
        '</div>';
    }).join('');

    root.innerHTML = affPanel + addPanel + boardHtml() + '<div class="table">' + head + rows + '</div>' +
      '<p class="hint-text" style="margin-top:15px">누구나 <b>선수를 추가</b>할 수 있습니다.' +
      '<span class="admin-hint"> 선수 <b>수정·삭제</b>, 경기 <b>삭제</b>, <b>소속 관리</b>는 관리자 모드에서만 가능합니다.</span>' +
      '<span class="host-hint"> 팀 확정·세트 기록·경기 저장은 <b>개최자</b> 모드에서 가능합니다.</span></p>';
    if (state.addOpen) mountAddPanel();
  }

  function posChipsInner(selected, allowEmpty) {
    const sel = selected || '';
    const items = POSITIONS.map(p => ({ key: p.key, ko: p.ko }));
    if (allowEmpty) items.unshift({ key: '', ko: '없음' });
    return items.map(it =>
      '<button type="button" class="pos-chip' + (it.key === sel ? ' on' : '') + '" data-pos-pick="' + it.key + '">' +
      (it.key ? posIcon(it.key) : '') + '<span>' + esc(it.ko) + '</span></button>').join('');
  }
  /** 부 포지션 다중 선택 칩 — 주 포지션은 고를 수 없게 막습니다 */
  function posChipsMultiInner(selected, exclude) {
    const sel = selected || [];
    return POSITIONS.map(p => {
      const blocked = p.key === exclude;
      const on = !blocked && sel.indexOf(p.key) >= 0;
      return '<button type="button" class="pos-chip' + (on ? ' on' : '') + '"' +
        ' data-sub-pick="' + p.key + '"' + (blocked ? ' disabled aria-disabled="true"' : '') +
        ' aria-pressed="' + (on ? 'true' : 'false') + '">' + posIcon(p.key) + '<span>' + esc(p.ko) + '</span></button>';
    }).join('');
  }
  function posChipsHtml(kind, selected, allowEmpty) {
    return '<div class="pos-chips" data-kind="' + kind + '">' + posChipsInner(selected, allowEmpty) + '</div>';
  }

  function affChipsInner(selected) {
    const sel = selected || [];
    return state.affiliations.map(a =>
      '<button type="button" class="aff-chip-btn' + (sel.indexOf(a) >= 0 ? ' on' : '') + '" data-aff="' + esc(a) + '">' +
      (sel.indexOf(a) >= 0 ? '✓ ' : '') + esc(a) + '</button>'
    ).join('');
  }

  function affPanelHtml() {
    const chips = state.affiliations.length
      ? state.affiliations.map(a =>
          '<span class="aff-chip">' + esc(a) +
          '<button type="button" class="aff-x" data-action="aff-del" data-name="' + esc(a) + '" aria-label="' + esc(a) + ' 소속 삭제">✕</button></span>'
        ).join('')
      : '<span class="aff-chip none">아직 없음</span>';
    return '<div class="aff-panel admin-block">' +
      '<div class="aff-panel-head">소속 관리<span>선수 추가·수정에서 고를 수 있는 소속입니다. 한 선수가 여러 소속을 가질 수 있습니다.</span></div>' +
      '<div class="aff-panel-row">' +
      '<input id="affInput" type="text" placeholder="새 소속 이름 (예: 석화고)" maxlength="20" aria-label="새 소속 이름">' +
      '<button type="button" class="btn primary small" data-action="aff-add">＋ 소속 추가</button>' +
      '</div>' +
      '<div class="chip-row aff-chiplist">' + chips + '</div>' +
      (state.affError ? '<p class="hint-text">소속 목록을 서버에서 불러오지 못했습니다. SQL 패치를 실행하면 저장됩니다.</p>' : '') +
      '</div>';
  }

  function renderAll() {
    state.stats = computeStats();
    state.mvpCounts = computeMvpCounts();
    renderHeader();
    renderLoadError();
    renderBalance();
    renderDraft();
    renderHistory();
    renderMvp();
    renderPlayers();
    renderEvents();
    syncVoteTicker();
  }

  function renderLoadError() {
    const box = $('#loadError');
    if (!box) return;
    if (!state.loadError) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '<span>\u26a0\ufe0f</span><div><b>Supabase에서 데이터를 불러오지 못했습니다.</b><br>' +
      esc(String(state.loadError)) +
      '<br>프로젝트 SQL Editor에서 <code>schema.sql</code> 전체를 실행했는지 확인해 주세요.</div>';
  }

  /* ---------------------------------------------------------
     12. 모달
     --------------------------------------------------------- */
  let pendingConfirm = null;
  let pendingPrompt = null;
  let picker = null;

  function openModal(opts) {
    const root = $('#modalRoot');
    if (opts.titleHtml) $('#modalTitle').innerHTML = opts.titleHtml;
    else $('#modalTitle').textContent = opts.title || '';
    $('#modalBody').innerHTML = opts.body || '';
    $('#modalFoot').innerHTML = opts.foot || '';
    root.querySelector('.modal').classList.toggle('wide', !!opts.wide);
    root.hidden = false;
    document.body.style.overflow = 'hidden';
    const first = root.querySelector('input,select,button.btn.primary');
    if (first && opts.focus !== false) setTimeout(() => { try { first.focus(); } catch (e) {} }, 30);
  }

  function closeModal() {
    const root = $('#modalRoot');
    if (root.hidden) return;
    root.hidden = true;
    $('#modalBody').innerHTML = '';
    $('#modalFoot').innerHTML = '';
    document.body.style.overflow = '';
    picker = null;
    if (pendingConfirm) { const r = pendingConfirm; pendingConfirm = null; r(false); }
    if (pendingPrompt) { const r = pendingPrompt; pendingPrompt = null; r(null); }
    // 모달이 닫히면 미뤄 둔 실시간 반영을 실행합니다.
    setTimeout(flushPendingSync, 0);
  }

  function confirmDialog(opts) {
    return new Promise(resolve => {
      pendingConfirm = resolve;
      openModal({
        title: opts.title || '확인',
        body: '<p style="font-size:13.5px;color:var(--text-dim);line-height:1.7">' + opts.message + '</p>',
        foot: '<button class="btn ghost small" data-close="1">취소</button>' +
          '<button class="btn ' + (opts.danger ? 'danger' : 'primary') + ' small" id="modalOk">' + (opts.okText || '확인') + '</button>'
      });
      $('#modalOk').addEventListener('click', () => {
        const r = pendingConfirm; pendingConfirm = null;
        closeModal();
        if (r) r(true);
      });
    });
  }

  function promptPasscode(title, hint) {
    return new Promise(resolve => {
      pendingPrompt = resolve;
      openModal({
        title: title || '암호 입력',
        body: '<div class="field"><label for="passInput">암호</label>' +
          '<input id="passInput" type="password" autocomplete="current-password" placeholder="암호 입력"></div>' +
          '<div class="err" id="passErr"></div>' +
          (hint ? '<p class="hint-text">' + hint + '</p>' : ''),
        foot: '<button class="btn ghost small" data-close="1">취소</button>' +
          '<button class="btn primary small" id="modalOk">확인</button>'
      });
      const input = $('#passInput');
      const submit = () => {
        const v = input.value;
        if (!v) { $('#passErr').textContent = '암호를 입력하세요.'; return; }
        const r = pendingPrompt; pendingPrompt = null;
        closeModal();
        if (r) r(v);
      };
      $('#modalOk').addEventListener('click', submit);
      input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    });
  }

  /* ------- 챔피언 선택기 ------- */
  function openPicker(side, pos, setIdx) {
    if (!requireHost('챔피언 기록')) return;
    const d = state.draft;
    if (!d) return;
    const set = d.sets[setIdx];
    const cur = set[side + '_picks'][pos] || '';
    picker = { side: side, pos: pos, set: setIdx, focus: -1 };

    openModal({
      title: POS_KO[pos] + ' · ' + (side === 'blue' ? '블루' : '레드') + ' · Set ' + set.set_no,
      titleHtml: posIcon(pos) + ' ' + esc(POS_KO[pos]) + ' · ' + (side === 'blue' ? '블루' : '레드') + ' · Set ' + esc(set.set_no),
      wide: true,
      body:
        '<div class="pick-search"><span class="ico">🔍</span>' +
        '<input id="pickSearch" type="text" placeholder="챔피언 검색 (한글 / 영문)" autocomplete="off" spellcheck="false"></div>' +
        '<div class="champ-list" id="champList"></div>' +
        '<div class="hint-text" id="pickHint">' +
        (d.mode === 'hard'
          ? '🔒 하드 피어리스 — 앞 세트에서 양 팀이 쓴 챔피언은 선택할 수 없습니다.'
          : '🔒 피어리스 — 앞 세트에서 우리 팀이 쓴 챔피언은 선택할 수 없습니다. (상대 팀 챔피언은 가능)') +
        '</div>',
      foot: '<button class="btn ghost small" data-close="1">닫기</button>' +
        (cur ? '<button class="btn danger small" data-action="clear-pick">선택 해제</button>' : '')
    });

    const input = $('#pickSearch');
    input.addEventListener('input', () => { renderChampList(input.value); picker.focus = -1; });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeModal(); return; }
      const rows = $$('#champList .crow').filter(r => !r.classList.contains('locked'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!rows.length) return;
        picker.focus = e.key === 'ArrowDown'
          ? Math.min(rows.length - 1, picker.focus + 1)
          : Math.max(0, picker.focus - 1);
        rows.forEach(r => r.classList.remove('focus'));
        rows[picker.focus].classList.add('focus');
        rows[picker.focus].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        const row = rows[picker.focus] || rows[0];
        if (row) chooseChamp(row.dataset.ko);
      }
    });
    renderChampList('');
  }

  function renderChampList(query) {
    if (!picker) return;
    const list = $('#champList');
    const q = norm(query);

    let items = CHAMP_INDEX;
    if (q) items = items.filter(c => c.key.indexOf(q) >= 0);
    items = items.slice().sort((a, b) => {
      const ra = a.roles.indexOf(picker.pos) >= 0 ? 0 : 1;
      const rb = b.roles.indexOf(picker.pos) >= 0 ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.ko.localeCompare(b.ko, 'ko');
    });

    if (!items.length) {
      list.innerHTML = '<div class="list-empty">“' + esc(query) + '” 와 일치하는 챔피언이 없습니다.</div>';
      return;
    }

    list.innerHTML = items.slice(0, 200).map(c => {
      const blk = champBlock(c.ko, picker.side, picker.set, picker.pos);
      const rec = c.roles.indexOf(picker.pos) >= 0;
      return '<button type="button" class="crow' + (blk.blocked ? ' locked' : '') + '"' +
        (blk.blocked ? ' disabled' : '') + ' data-action="pick-champ" data-ko="' + esc(c.ko) + '">' +
        champImg(c.ko) +
        '<span class="n"><b>' + esc(c.ko) + '</b><small>' + esc(c.en) + '</small></span>' +
        (blk.blocked ? '<span class="lk">🔒 ' + esc(blk.reason) + '</span>'
          : (blk.note ? '<span class="tag">' + esc(blk.note) + '</span>' : '')) +
        (rec ? '<span class="tag rec">' + esc(POS_KO[picker.pos]) + ' 추천</span>' : '') +
        '</button>';
    }).join('');
  }

  function chooseChamp(ko) {
    if (!picker) return;
    if (!requireHost('챔피언 기록')) return;
    const blk = champBlock(ko, picker.side, picker.set, picker.pos);
    if (blk.blocked) { toast(blk.reason + ' — 선택할 수 없는 챔피언입니다.', 'err'); return; }
    const d = state.draft;
    d.sets[picker.set][picker.side + '_picks'][picker.pos] = ko;
    saveDraft();
    closeModal();
    renderDraft();
  }

  /* ---------------------------------------------------------
     13. 액션
     --------------------------------------------------------- */
  function toast(msg, kind) {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'err' ? ' err' : kind === 'ok' ? ' ok' : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .25s, transform .25s';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  function setView(name) {
    if (['balance', 'sets', 'history', 'players', 'mvp', 'events'].indexOf(name) < 0) name = 'balance';
    state.view = name;
    $$('.view').forEach(el => { el.hidden = el.dataset.view !== name; });
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    if (location.hash !== '#' + name) {
      try { history.replaceState(null, '', '#' + name); } catch (e) { location.hash = name; }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'mvp') renderMvp();   // 쉬는 동안 10분이 지났을 수 있어 다시 그림
    if (name === 'events') renderEvents();
    syncVoteTicker();
  }

  /* ---------------------------------------------------------
     10. 데이터 새로고침 — 실시간 반영의 공통 통로
     · refreshAll()                 : 전체 새로고침 + 화면 다시 그리기
     · refreshAll({ silent: true }) : 4초 백업·Realtime·포커스 복귀용.
       받아온 데이터가 직전과 같으면 DOM 을 건드리지 않고,
       입력 중이면 포커스가 빠진 뒤 반영합니다.
     --------------------------------------------------------- */

  /** 화면에 영향을 주는 데이터만 모아 지문(문자열)을 만듭니다. */
  function dataSignature() {
    const tally = Array.from(state.votes.entries())
      .map(([setId, inner]) => [setId, Array.from(inner.entries()).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return JSON.stringify({
      p: state.players,
      m: state.matches,
      v: tally,
      a: state.affiliations,
      e: state.events
    });
  }

  async function refreshAll(opts) {
    const silent = !!(opts && opts.silent);
    // 동시 요청 중복 방지 — 4초 백업과 Realtime 이 겹쳐도 1번만 돕니다.
    if (sync.inFlight) return;
    sync.inFlight = true;
    try {
      const before = dataSignature();          // 지금 화면에 그려진 데이터
      try {
        const res = await Promise.all([api.listPlayers(), api.listMatches()]);
        state.players = res[0] || [];
        state.matches = res[1] || [];
        state.loadError = '';
      } catch (e) {
        if (silent) {
          // 조용한 동기화는 실패해도 기존 화면을 그대로 둡니다. (에러 토스트 없음)
          console.warn('자동 동기화 중 데이터를 불러오지 못했습니다.', e);
        } else {
          console.error(e);
          state.loadError = (e && (e.message || e.details || e.hint)) || String(e);
          state.players = state.players || [];
          state.matches = state.matches || [];
        }
      }
      await Promise.all([
        loadVotes({ silent: silent }),
        loadAffiliations({ silent: silent }),
        loadEvents({ silent: silent })
      ]);
      state.loading = false;

      if (!silent) { renderAll(); return; }
      if (dataSignature() === before) return;   // 바뀐 게 없으면 DOM 그대로 (깜빡임 0)
      if (isEditingNow()) {                      // 입력 중 → 포커스가 빠진 뒤 반영
        sync.pending = true;
        setSyncLabel();
        return;
      }
      renderAll();
    } finally {
      sync.inFlight = false;
    }
  }

  /* ---------------------------------------------------------
     10-1. 실시간 반영 — Supabase Realtime + 4초 자동 동기화
     --------------------------------------------------------- */
  /** Realtime 으로 구독할 테이블 (patch-realtime.sql 의 목록과 같습니다) */
  const SYNC_TABLES = [
    'players', 'affiliations', 'matches', 'match_sets',
    'mvp_votes', 'custom_events', 'custom_event_signups'
  ];
  const SYNC_POLL_MS = 4000;      // 4초 자동 동기화 (백업)
  const SYNC_DEBOUNCE_MS = 250;   // 한 번의 저장 = 여러 행 변경 → 1번만 새로고침

  const sync = {
    inFlight: false,    // 새로고침 요청 락
    pending: false,     // 입력/모달 때문에 미뤄 둔 반영
    debounce: null,     // Realtime 디바운스 타이머
    poll: null,         // 4초 백업 타이머
    channel: null,      // Supabase Realtime 채널
    channelId: 0,       // 채널 세대 (이전 채널 콜백 무시)
    realtimeError: '',  // 구독 거절 사유 (patch-realtime.sql 미실행 등)
    lastTry: 0,         // 마지막 재구독 시도 시각
    mode: 'off'         // 'live'(실시간) | 'poll'(자동 동기화) | 'off'(로컬)
  };

  /** 지금 다시 그리면 사용자가 입력 중인 값이 날아갈 수 있는 순간인지 */
  function isEditingNow() {
    const modal = $('#modalRoot');
    if (modal && !modal.hidden) return true;   // 모달(선수 추가·수정 등)이 열려 있음
    const el = document.activeElement;
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!el.isContentEditable;
  }

  /** 헤더의 작은 상태 표시 — ● 실시간 / ● 자동 동기화 */
  function setSyncLabel(mode) {
    if (mode) sync.mode = mode;
    const el = $('#liveBadge');
    if (!el) return;
    if (sync.mode === 'off') { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    const live = sync.mode === 'live';
    el.className = 'live-badge ' + (live ? 'on' : 'sync');
    el.textContent = live ? '실시간' : '자동 동기화';
    el.title = live
      ? (sync.pending ? '다른 사람의 변경이 새로고침 없이 바로 반영됩니다. 지금은 입력 중이라, 입력이 끝나면 반영합니다.'
                      : '다른 사람의 변경이 새로고침 없이 바로 반영됩니다.')
      : (sync.pending ? '4초마다 새로고침해 최신 상태를 유지합니다. 지금은 입력 중이라, 입력이 끝나면 반영합니다.'
                      : '4초마다 조용히 새로고침해 최신 상태를 유지합니다.');
  }

  /** 미뤄 둔 반영 실행 — 입력이 끝났거나 모달이 닫혔을 때 */
  function flushPendingSync() {
    if (!sync.pending) return;
    if (isEditingNow()) return;
    sync.pending = false;
    renderAll();
    setSyncLabel();
  }

  /** Realtime 이벤트 → 250ms 디바운스 후 조용한 새로고침 1번 */
  function scheduleRealtimeRefresh() {
    if (sync.debounce) clearTimeout(sync.debounce);
    sync.debounce = setTimeout(() => {
      sync.debounce = null;
      refreshAll({ silent: true });
    }, SYNC_DEBOUNCE_MS);
  }

  function startRealtime() {
    if (!USE_REMOTE || !sb || typeof sb.channel !== 'function') return false;
    if (sync.channel) {                         // 이전 채널 정리 (재구독)
      const old = sync.channel;
      sync.channel = null;
      try {
        const p = sb.removeChannel(old);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) { /* 이미 닫힌 채널 */ }
    }
    const mine = ++sync.channelId;
    sync.realtimeError = '';
    let channel = null;
    try {
      channel = sb.channel('lol-custom-live');
      // 테이블이 publication 에 없으면 서버가 이 시스템 메시지로 거절합니다.
      // → 거절되면 ● 자동 동기화 로 표시하고, 다시 시도합니다.
      channel.on('system', {}, payload => {
        if (mine !== sync.channelId) return;
        if (payload && payload.status === 'error') {
          sync.realtimeError = String(payload.message || 'error');
          setSyncLabel('poll');
          console.info('실시간 구독이 거절되어 4초 자동 동기화로 동작합니다. ' +
            'Realtime 을 켜려면 SQL Editor에서 patch-realtime.sql 을 실행하세요.', sync.realtimeError);
        }
      });
      SYNC_TABLES.forEach(table => {
        channel = channel.on('postgres_changes',
          { event: '*', schema: 'public', table: table },
          () => scheduleRealtimeRefresh());
      });
      channel.subscribe(status => {
        if (mine !== sync.channelId) return;
        if (status !== 'SUBSCRIBED') {
          setSyncLabel('poll');
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            console.info('실시간 연결이 끊겨(' + status + ') 4초 자동 동기화로 계속 진행합니다.');
          }
          return;
        }
        // SUBSCRIBED 직후에 거절 메시지가 올 수 있어서, 잠깐 기다렸다가 ● 실시간 으로 바꿉니다.
        setTimeout(() => {
          if (mine === sync.channelId && !sync.realtimeError) setSyncLabel('live');
        }, 900);
      });
      sync.channel = channel;
      return true;
    } catch (e) {
      console.warn('실시간 구독을 열지 못했습니다. 4초 자동 동기화로 최신 상태를 유지합니다.', e);
      sync.channel = null;
      return false;
    }
  }

  /** 자동 동기화로 돌고 있을 때만, 이따금 다시 구독해 본다 (patch 를 실행한 뒤 재로그인 없이). */
  function retryRealtime() {
    if (!USE_REMOTE || sync.mode === 'live') return;
    const now = Date.now();
    if (now - sync.lastTry < 60000) return;   // 1분에 한 번만
    sync.lastTry = now;
    startRealtime();
  }

  function startAutoSync() {
    if (!USE_REMOTE) { setSyncLabel('off'); return; }
    setSyncLabel(sync.mode === 'live' ? 'live' : 'poll');

    // 1) 4초 백업 — 탭이 보이는 동안만
    if (sync.poll) clearInterval(sync.poll);
    sync.poll = setInterval(() => {
      if (document.visibilityState === 'visible') refreshAll({ silent: true });
    }, SYNC_POLL_MS);

    // 2) 탭이 다시 보이거나 창에 포커스가 돌아올 때 즉시 1회
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { refreshAll({ silent: true }); retryRealtime(); }
      else if (sync.pending) setSyncLabel();
    });
    window.addEventListener('focus', () => { refreshAll({ silent: true }); retryRealtime(); });

    // 3) 입력이 끝나면 미뤄 둔 반영
    document.addEventListener('focusout', () => setTimeout(flushPendingSync, 80));
  }

  /** 암호를 역할로 바꿉니다. patch 이전이면 verify_admin 으로 되돌아갑니다. */
  async function roleFromPasscode(pass) {
    try {
      return { role: await api.verifyRole(pass), fallback: false };
    } catch (e) {
      const raw = (e && (e.message || e.details || e.hint)) || '';
      const missing = (e && (e.code === 'PGRST202' || e.code === '42883')) ||
        /verify_role|could not find the function|schema cache/i.test(raw);
      if (!missing) throw e;
      const ok = await api.verifyAdmin(pass);
      return { role: ok ? 'admin' : 'none', fallback: true };
    }
  }

  async function toggleRole() {
    if (state.role !== 'viewer') {
      state.role = 'viewer';
      state.passcode = '';
      try { sessionStorage.removeItem(LS + 'pass'); } catch (e) {}
      if (!USE_REMOTE) lsSet('localAdmin', false);
      renderAll();
      toast('구경 모드로 전환했습니다.');
      return;
    }
    if (!USE_REMOTE) {
      state.role = 'admin';
      lsSet('localAdmin', true);
      renderAll();
      toast('로컬 미리보기 — 이 브라우저에만 저장됩니다.', 'ok');
      return;
    }
    const pass = await promptPasscode('모드 잠금 해제',
      '🎮 <b>개최자 암호</b> — 팀 확정·세트 진행·MVP 투표 열기·경기 저장<br>' +
      '🔓 <b>관리자 암호</b> — 개최자 기능 + 선수 수정·삭제, 경기 삭제, 소속 관리<br>' +
      '암호를 잊었다면 SQL Editor에서 <code>change_host_passcode(기존, 새)</code> / <code>change_admin_passcode(기존, 새)</code>.');
    if (pass == null) return;

    let res;
    try {
      res = await roleFromPasscode(pass);
    } catch (e) {
      toast('확인 중 오류: ' + ((e && (e.message || e.details || e.hint)) || e), 'err');
      return;
    }
    if (res.role === 'none') {
      toast(res.fallback
        ? '암호가 올바르지 않습니다. 개최자 역할은 아직 서버에 없으니 SQL Editor에서 patch-host-role.sql 을 실행해 주세요.'
        : '암호가 올바르지 않습니다.', 'err');
      return;
    }

    state.role = res.role;
    state.passcode = pass;
    try { sessionStorage.setItem(LS + 'pass', pass); } catch (e) {}
    renderAll();
    toast(res.role === 'admin' ? '🔓 관리자 모드로 전환했습니다.' : '🎮 개최자 모드로 전환했습니다.', 'ok');
  }

  async function restoreRole() {
    if (!USE_REMOTE) return;
    let pass = '';
    try { pass = sessionStorage.getItem(LS + 'pass') || ''; } catch (e) {}
    if (!pass) return;
    try {
      const res = await roleFromPasscode(pass);
      if (res.role === 'host' || res.role === 'admin') {
        state.role = res.role;
        state.passcode = pass;
        renderAll();
      } else {
        try { sessionStorage.removeItem(LS + 'pass'); } catch (e) {}
      }
    } catch (e) { /* 무시 */ }
  }

  function togglePlayer(id) {
    if (state.selected.has(id)) {
      state.selected.delete(id);
      delete state.pins[id];
    } else {
      if (state.selected.size >= 10) { toast('10명까지만 선택할 수 있습니다.', 'err'); return; }
      state.selected.add(id);
      state.nextUp.delete(id);
    }
    state.results = null;
    state.resultsError = '';
    renderBalance();
  }

  function runBalance(scroll) {
    if (state.selected.size !== 10) { toast('10명을 선택하세요.', 'err'); return; }
    const players = [];
    state.selected.forEach(id => {
      const p = state.players.find(x => x.id === id);
      if (p) players.push(p);
    });
    if (players.length !== 10) { toast('선수 정보를 다시 불러와 주세요.', 'err'); return; }
    state.results = computeSplits(players, state.weight);
    if (state.results && state.results.error) {
      state.resultsError = state.results.error;
      state.results = [];
      renderResults();
      toast(state.resultsError, 'err');
      return;
    }
    state.resultsError = '';
    renderResults();
    if (scroll !== false) {
      const el = $('#balanceResults');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function applyResult(idx) {
    if (!requireHost('팀 확정')) return;
    const r = state.results && state.results[idx];
    if (!r) return;
    state.draft = draftFromResult(r);
    state.activeSet = 0;
    saveDraft();
    renderAll();
    setView('sets');
    toast('조합을 확정했습니다. 세트별 챔피언을 기록하세요.', 'ok');
  }

  function addSet() {
    if (!requireHost('세트 추가')) return;
    if (!state.draft) return;
    const no = state.draft.sets.length + 1;
    if (no > 20) { toast('세트는 20개까지입니다.', 'err'); return; }
    state.draft.sets.push(emptySet(no));
    state.activeSet = state.draft.sets.length - 1;
    saveDraft();
    renderDraft();
  }

  async function removeSet() {
    if (!requireHost('세트 삭제')) return;
    if (!state.draft || state.draft.sets.length <= 1) return;
    const idx = state.activeSet;
    const set = state.draft.sets[idx];
    const hasPicks = POS_KEYS.some(p => set.blue_picks[p] || set.red_picks[p]);
    if (hasPicks) {
      const ok = await confirmDialog({
        title: '세트 삭제', danger: true, okText: '삭제',
        message: 'Set ' + set.set_no + '에 입력한 챔피언이 함께 지워집니다. 계속할까요?'
      });
      if (!ok) return;
    }
    state.draft.sets.splice(idx, 1);
    state.draft.sets.forEach((s, i) => { s.set_no = i + 1; });
    state.activeSet = Math.max(0, idx - 1);
    saveDraft();
    renderDraft();
  }

  function setWinner(side, setIdx) {
    if (!requireHost('세트 승리 기록')) return;
    if (!state.draft) return;
    const s = state.draft.sets[setIdx];
    s.winner = s.winner === side ? null : side;
    saveDraft();
    renderDraft();
  }

  function setMode(mode) {
    if (!requireHost('피어리스 모드 변경')) return;
    if (!state.draft) return;
    if (state.draft.mode === mode) return;
    state.draft.mode = mode;
    saveDraft();
    renderDraft();
    toast(mode === 'hard' ? '하드 피어리스 — 양 팀 누적 잠금' : '피어리스 — 팀별 잠금', 'ok');
  }

  /** 초안 → 저장 payload (승리가 기록된 세트만) */
  function draftPayload(d) {
    const sets = d.sets.filter(s => s.winner === 'blue' || s.winner === 'red');
    return {
      played_on: d.played_on || todayISO(),
      note: d.note || null,
      fear_mode: d.mode,
      blue_team: d.blue.map(m => ({ id: m.id, nickname: m.nickname, pos: m.pos, tier: m.tier })),
      red_team: d.red.map(m => ({ id: m.id, nickname: m.nickname, pos: m.pos, tier: m.tier })),
      sets: sets.map(s => ({
        set_no: s.set_no,
        winner: s.winner,
        fear_mode: d.mode,
        swap: !!s.swap,
        blue_picks: s.blue_picks,
        red_picks: s.red_picks
      }))
    };
  }

  /** 서버에 진행 상황 저장. 세트별 저장 함수(save_match_progress)가 아직 없으면
      첫 저장만 예전 save_match 로 대신하고, 이후에는 SQL 패치를 안내합니다. */
  async function persistProgress(matchId, payload) {
    try {
      return await api.saveMatchProgress(state.passcode, matchId || null, payload);
    } catch (e) {
      const raw = (e && (e.message || e.details || e.hint)) || '';
      const missing = (e && e.code === 'PGRST202') || /save_match_progress|could not find the function/i.test(raw);
      if (!missing) throw e;
      if (!matchId) {
        const id = await api.saveMatch(state.passcode, payload);
        toast('세트별 저장 함수가 아직 서버에 없습니다. SQL 패치를 실행하면 다음 세트부터 바로 열립니다.', 'err');
        return id;
      }
      const err = new Error('세트별 저장 함수(save_match_progress)가 서버에 없습니다. Supabase SQL Editor에서 patch SQL을 실행해 주세요.');
      err.code = 'NEED_PATCH';
      throw err;
    }
  }

  /** 지금 세트가 서버에 저장돼 있으면 그 경기/세트를 찾아줍니다 (실시간 MVP 투표용) */
  function savedSetFor(set) {
    const d = state.draft;
    if (!d || !d.matchId || !set) return null;
    const match = state.matches.filter(m => m.id === d.matchId)[0];
    if (!match) return null;
    const s = (match.sets || []).filter(x => x.set_no === set.set_no)[0];
    return (s && s.id) ? { match: match, set: s } : null;
  }

  async function saveSetProgress() {
    if (!requireHost('세트 저장')) return;
    const d = state.draft;
    if (!d) return;
    const set = d.sets[Math.min(Math.max(0, state.activeSet), d.sets.length - 1)];
    if (!set || (set.winner !== 'blue' && set.winner !== 'red')) {
      toast('먼저 이 세트의 승리 팀을 선택하세요.', 'err');
      return;
    }
    const payload = draftPayload(d);
    if (!payload.sets.length) { toast('저장할 세트가 없습니다.', 'err'); return; }
    try {
      const id = await persistProgress(d.matchId || null, payload);
      d.matchId = id;
      saveDraft();
      await refreshAll();
      toast('Set ' + set.set_no + ' 저장 완료 — MVP 투표가 열렸습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast(e.code === 'NEED_PATCH'
        ? '세트별 저장 함수가 아직 서버에 없습니다. Supabase SQL Editor에서 patch SQL을 실행해 주세요.'
        : '저장 실패: ' + errMsg(e), 'err');
    }
  }

  async function saveMatch() {
    if (!requireHost('경기 저장')) return;
    const d = state.draft;
    if (!d) return;

    const payload = draftPayload(d);
    if (!payload.sets.length) { toast('세트 승리 팀을 먼저 선택하세요.', 'err'); return; }

    const incomplete = payload.sets.filter(s => POS_KEYS.some(p => !(s.blue_picks[p] && s.red_picks[p])));
    if (incomplete.length) {
      const ok = await confirmDialog({
        title: '챔피언이 비어 있습니다',
        message: '승리가 기록된 세트 ' + incomplete.map(s => s.set_no).join(', ') + '에 비어 있는 챔피언 칸이 있습니다. 이대로 저장할까요?',
        okText: '저장'
      });
      if (!ok) return;
    }

    try {
      await persistProgress(d.matchId || null, payload);
      state.draft = null;
      lsSet('draft', null);
      await refreshAll();
      setView('history');
      toast('경기 기록을 저장했습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast(e.code === 'NEED_PATCH'
        ? '세트별 저장 함수가 아직 서버에 없습니다. Supabase SQL Editor에서 patch SQL을 실행해 주세요.'
        : '저장 실패: ' + errMsg(e), 'err');
    }
  }

  async function resetDraft() {
    if (!requireHost('초안 비우기')) return;
    if (!state.draft) return;
    const ok = await confirmDialog({ title: '초안 비우기', danger: true, okText: '비우기', message: '진행 중인 경기 초안과 입력한 챔피언이 모두 사라집니다. 계속할까요?' });
    if (!ok) return;
    state.draft = null;
    state.activeSet = 0;
    lsSet('draft', null);
    renderDraft();
    toast('초안을 비웠습니다.');
  }

  /* ------- 선수 등록/수정 ------- */
  function tierSelect(id, value, allowEmpty) {
    return '<select id="' + id + '">' +
      (allowEmpty ? '<option value="">—</option>' : '') +
      TIERS.map(t => '<option value="' + t.key + '"' + (t.key === value ? ' selected' : '') + '>' + t.ko + '</option>').join('') +
      '</select>';
  }
  function divSelect(id, value) {
    return '<select id="' + id + '">' +
      [4, 3, 2, 1].map(d => '<option value="' + d + '"' + (Number(value) === d ? ' selected' : '') + '>' + d + '</option>').join('') +
      '</select>';
  }
  function posSelect(id, value, allowEmpty) {
    return '<select id="' + id + '">' +
      (allowEmpty ? '<option value="">—</option>' : '') +
      POSITIONS.map(p => '<option value="' + p.key + '"' + (p.key === value ? ' selected' : '') + '>' + p.ko + '</option>').join('') +
      '</select>';
  }

  /** 선수 추가·수정 폼 본문 — 모달(수정)과 플레이어 탭 인라인 패널(추가)이 같은 마크업을 씁니다. */
  function playerFormBody(p, isEdit) {
    return '<div class="field"><label for="fNick">이름 (표시용) *</label><input id="fNick" type="text" value="' + esc(p.nickname || '') + '" placeholder="예: 홍길동 · 상밋" maxlength="24">' +
        '<p class="hint-text" style="margin-top:5px">밸런싱 · 세트 · MVP 투표 · 기록 화면에는 이 이름만 보입니다.</p></div>' +
      '<div class="field"><label for="fRiot">롤 닉네임#태그 <span class="hint-inline">(초대용 · 선택)</span></label>' +
        '<input id="fRiot" type="text" value="' + esc(riotOf(p)) + '" placeholder="예: 닉네임#KR1" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false">' +
        '<p class="hint-text" style="margin-top:5px">게임 로비에서 초대할 때만 쓰는 값입니다. 비워 두어도 됩니다.</p></div>' +
      '<div class="fgrid">' +
      '<div class="field"><label for="fPeakTier">최고 티어</label><div class="fgrid" style="gap:6px">' + tierSelect('fPeakTier', p.peak_tier || 'SILVER') + divSelect('fPeakDiv', p.peak_div || 4) + '</div></div>' +
      '<div class="field"><label for="fCurTier">현재 티어</label><div class="fgrid" style="gap:6px">' + tierSelect('fCurTier', p.current_tier || 'SILVER') + divSelect('fCurDiv', p.current_div || 4) + '</div></div>' +
      '</div>' +
      '<div class="field"><label>주 포지션</label>' + posChipsHtml('main', p.main_pos || 'MID', false) + '</div>' +
      '<div class="field"><label>부 포지션 <span class="hint-inline">(최대 4개 · 여러 개 선택)</span></label>' +
      '<div class="pos-chips multi" data-kind="sub">' + posChipsMultiInner(subsOf(p), p.main_pos || 'MID') + '</div>' +
      '<p class="hint-text" style="margin-top:6px">1~4개까지 고를 수 있습니다. 주 포지션은 부 포지션에서 자동으로 빠집니다.</p></div>' +
      '<div class="field"><label>소속 <span class="hint-inline">(여러 개 선택 가능)</span></label>' +
      (state.affiliations.length
        ? '<div class="aff-chips" id="affChips">' + affChipsInner(Array.isArray(p.affiliations) ? p.affiliations : []) + '</div>'
        : '<p class="hint-text">등록된 소속이 없습니다. 관리자 모드 → 플레이어 탭에서 소속을 추가할 수 있습니다.</p>') +
      '</div>' +
      '<p class="hint-text">마스터 이상은 세부 단계가 없습니다. (선택 값은 무시됩니다)</p>' +
      (isEdit
        ? '<p class="hint-text admin-hint-block">선수 수정은 관리자만 할 수 있습니다.</p>'
        : '<p class="hint-text">누구나 선수를 추가할 수 있습니다. 추가한 뒤 수정·삭제는 관리자만 할 수 있습니다.</p>') +
      '<div class="err" id="fErr"></div>';
  }

  function playerFormFoot(isEdit, inline) {
    return (inline
      ? '<button class="btn ghost small" type="button" data-action="add-player-cancel">취소</button>'
      : '<button class="btn ghost small" type="button" data-close="1">취소</button>') +
      '<button class="btn primary small" type="button" id="fSave">' + (isEdit ? '수정' : '추가') + '</button>';
  }

  /** 폼 입력·칩·저장 버튼을 묶습니다 (scope 안에서만 찾습니다). */
  function bindPlayerForm(scope, p, isEdit, onDone) {
    const q = sel => scope.querySelector(sel);

    const syncDiv = () => {
      ['fPeak', 'fCur'].forEach(pre => {
        const t = q('#' + pre + 'Tier').value;
        const div = q('#' + pre + 'Div');
        div.disabled = !DIVISIONAL.has(t);
        div.style.opacity = div.disabled ? '.4' : '1';
      });
    };
    ['fPeakTier', 'fCurTier'].forEach(id => q('#' + id).addEventListener('change', syncDiv));
    syncDiv();

    /* 포지션 칩 — 주 포지션 1개 / 부 포지션 최대 4개 (주 포지션 제외) */
    let mainSel = p.main_pos || 'MID';
    let subSel = subsOf(p).filter(x => x !== mainSel);
    const mainBox = q('.pos-chips[data-kind="main"]');
    const subBox = q('.pos-chips[data-kind="sub"]');
    const drawMain = () => { if (mainBox) mainBox.innerHTML = posChipsInner(mainSel, false); };
    const drawSub = () => { if (subBox) subBox.innerHTML = posChipsMultiInner(subSel, mainSel); };
    if (mainBox) {
      mainBox.addEventListener('click', e => {
        const b = e.target.closest('[data-pos-pick]');
        if (!b) return;
        mainSel = b.dataset.posPick;
        subSel = subSel.filter(x => x !== mainSel);
        drawMain();
        drawSub();
      });
    }
    if (subBox) {
      subBox.addEventListener('click', e => {
        const b = e.target.closest('[data-sub-pick]');
        if (!b || b.disabled) return;
        const k = b.dataset.subPick;
        if (k === mainSel) return;
        const i = subSel.indexOf(k);
        if (i >= 0) subSel.splice(i, 1);
        else if (subSel.length >= 4) { toast('부 포지션은 4개까지 고를 수 있습니다.', 'err'); return; }
        else subSel.push(k);
        drawSub();
      });
    }
    drawMain();
    drawSub();

    /* 소속 칩 선택 */
    const selAff = new Set(Array.isArray(p.affiliations) ? p.affiliations : []);
    const chipsBox = q('#affChips');
    if (chipsBox) {
      chipsBox.addEventListener('click', e => {
        const b = e.target.closest('[data-aff]');
        if (!b) return;
        const name = b.dataset.aff;
        if (selAff.has(name)) selAff.delete(name);
        else if (selAff.size >= MAX_AFF_PER_PLAYER) {
          toast('소속은 ' + MAX_AFF_PER_PLAYER + '개까지 고를 수 있습니다.', 'err');
          return;
        } else selAff.add(name);
        chipsBox.innerHTML = affChipsInner(Array.from(selAff));
      });
    }

    q('#fSave').addEventListener('click', async () => {
      const nickname = q('#fNick').value.trim();
      const riot = q('#fRiot').value.trim();
      const err = q('#fErr');
      if (!nickname) { err.textContent = '이름(표시용)을 입력하세요.'; return; }
      const dup = state.players.some(x => norm(x.nickname) === norm(nickname) && x.id !== p.id);
      if (dup) { err.textContent = '이미 같은 이름의 선수가 있습니다.'; return; }
      const riotErr = riotInputError(riot);
      if (riotErr) { err.textContent = riotErr; return; }

      const peakTier = q('#fPeakTier').value;
      const curTier = q('#fCurTier').value;
      const main = mainSel;
      const sub = subSel.filter(x => x !== main).slice(0, 4);

      const row = {
        nickname: nickname,
        riot_id: riot || null,
        peak_tier: peakTier,
        peak_div: DIVISIONAL.has(peakTier) ? Number(q('#fPeakDiv').value) : null,
        current_tier: curTier,
        current_div: DIVISIONAL.has(curTier) ? Number(q('#fCurDiv').value) : null,
        main_pos: main,
        sub_pos: sub[0] || null,
        sub_positions: sub,
        affiliations: Array.from(selAff)
      };
      if (isEdit) {
        row.id = p.id;
        row.created_at = p.created_at;
      }

      try {
        let saved = null;
        if (isEdit) {
          if (!isAdmin()) { err.textContent = '선수 수정은 관리자 모드에서만 할 수 있습니다.'; return; }
          saved = await api.upsertPlayer(state.passcode, row);
        } else {
          saved = await api.addPlayer(row);
        }
        onDone();
        await refreshAll();
        // 서버 패치 전이면 riot_id / sub_positions 칼럼이 없어 조용히 버려집니다 → 알려 줍니다.
        if (riot && saved && typeof saved === 'object' && !('riot_id' in saved)) {
          toast('롤 닉네임·부 포지션 여러 개는 Supabase에서 patch-riot-id.sql 을 실행한 뒤에 저장됩니다.', 'err');
        }
        toast(isEdit ? '선수 정보를 수정했습니다.' : '선수를 추가했습니다.', 'ok');
      } catch (e) {
        err.textContent = errMsg(e);
      }
    });
  }

  function openPlayerForm(player) {
    const p = player || {};
    const isEdit = !!player;
    openModal({
      title: isEdit ? '선수 수정' : '선수 추가',
      body: playerFormBody(p, isEdit),
      foot: playerFormFoot(isEdit, false)
    });
    bindPlayerForm($('#modalRoot'), p, isEdit, closeModal);
  }

  /** 플레이어 탭 인라인 ‘선수 추가’ 패널 (기본은 접혀 있고 ＋ 선수 추가로 엽니다) */
  function playerAddPanelHtml() {
    if (!state.addOpen) return '';
    return '<div class="addpanel" id="addPlayerBox">' +
      '<div class="addpanel-head"><b>선수 추가</b><span>이름·롤 닉네임·티어·포지션을 정하고 「추가」를 누르면 바로 등록됩니다.</span>' +
      '<button class="btn ghost tiny" type="button" data-action="add-player-cancel">닫기</button></div>' +
      '<div class="addpanel-body">' + playerFormBody({}, false) + '</div>' +
      '<div class="addpanel-foot">' + playerFormFoot(false, true) + '</div>' +
      '</div>';
  }

  function mountAddPanel() {
    const box = $('#addPlayerBox');
    if (!box) return;
    bindPlayerForm(box, {}, false, () => { state.addOpen = false; });
  }

  function openAddPlayer() {
    if (state.addOpen) {
      const nick = $('#fNick');
      if (nick) { nick.focus({ preventScroll: true }); nick.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      return;
    }
    state.addOpen = true;
    renderPlayers();
    const box = $('#addPlayerBox');
    if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const nick = $('#fNick');
    if (nick) nick.focus({ preventScroll: true });
  }

  function closeAddPlayer() {
    if (!state.addOpen) return;
    state.addOpen = false;
    renderPlayers();
  }

  /* ------- 복사 · 고정 핀 ------- */
  function copyDraft() {
    if (!state.draft) { toast('진행 중인 경기가 없습니다.', 'err'); return; }
    copySummary(matchSummaryText(state.draft, {
      live: true,
      blueAvg: state.draft.blueAvg,
      redAvg: state.draft.redAvg
    }));
  }

  function copyMatch(id) {
    const m = state.matches.find(x => x.id === id);
    if (!m) return;
    copySummary(matchSummaryText(m, {}));
  }

  /* ------- 소속 관리 ------- */
  async function addAffiliation() {
    if (!requireAdmin('소속 관리')) return;
    const input = $('#affInput');
    const name = (input ? input.value : '').trim();
    if (!name) { toast('소속 이름을 입력하세요.', 'err'); return; }
    if (name.length > 20) { toast('소속 이름은 20자까지 가능합니다.', 'err'); return; }
    if (state.affiliations.some(a => norm(a) === norm(name))) {
      toast('이미 있는 소속입니다.', 'err');
      return;
    }
    try {
      await api.addAffiliation(state.passcode, name);
      if (input) input.value = '';
      await loadAffiliations();
      renderPlayers();
      renderBalance();
      toast('소속을 추가했습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast('소속 추가 실패: ' + errMsg(e), 'err');
    }
  }

  async function deleteAffiliation(name) {
    if (!requireAdmin('소속 관리')) return;
    if (!name) return;
    const ok = await confirmDialog({
      title: '소속 삭제', danger: true, okText: '삭제',
      message: '<b>' + esc(name) + '</b> 소속을 목록에서 지웁니다.<br>이 소속을 가진 선수는 그 소속만 빠지고, 선수는 그대로 남습니다. 계속할까요?'
    });
    if (!ok) return;
    try {
      await api.deleteAffiliation(state.passcode, name);
      await refreshAll();
      toast('소속을 삭제했습니다.', 'ok');
    } catch (e) {
      console.error(e);
      toast('소속 삭제 실패: ' + errMsg(e), 'err');
    }
  }

  async function deletePlayer(id) {
    if (!requireAdmin('선수 삭제')) return;
    const p = state.players.find(x => x.id === id);
    if (!p) return;
    const ok = await confirmDialog({
      title: '선수 삭제', danger: true, okText: '삭제',
      message: '<b>' + esc(p.nickname) + '</b> 님을 풀에서 삭제할까요? 지난 경기 기록은 그대로 남습니다.'
    });
    if (!ok) return;
    try {
      await api.deletePlayer(state.passcode, id);
      state.selected.delete(id);
      await refreshAll();
      toast('삭제했습니다.');
    } catch (e) { toast('삭제 실패: ' + (e.message || e), 'err'); }
  }

  async function deleteMatch(id) {
    if (!requireAdmin('경기 삭제')) return;
    const ok = await confirmDialog({ title: '경기 삭제', danger: true, okText: '삭제', message: '이 경기 기록과 세트 픽이 함께 삭제됩니다. 계속할까요?' });
    if (!ok) return;
    try {
      await api.deleteMatch(state.passcode, id);
      await refreshAll();
      toast('경기를 삭제했습니다.');
    } catch (e) { toast('삭제 실패: ' + (e.message || e), 'err'); }
  }

  /* ------- 예시 데이터 ------- */
  function seedDemo() {
    if (state.players.length) { toast('이미 선수가 있습니다.', 'err'); return; }
    const demo = [
      ['탑신병자', 'DIAMOND', 2, 'PLATINUM', 1, 'TOP', 'JUNGLE'],
      ['정글차이', 'MASTER', null, 'DIAMOND', 3, 'JUNGLE', 'MID'],
      ['미드왕', 'GRANDMASTER', null, 'DIAMOND', 1, 'MID', 'ADC'],
      ['원딜유저', 'PLATINUM', 1, 'GOLD', 2, 'ADC', 'SUPPORT'],
      ['서폿입니다', 'DIAMOND', 4, 'PLATINUM', 3, 'SUPPORT', 'MID'],
      ['즐겜러', 'GOLD', 3, 'SILVER', 1, 'TOP', 'SUPPORT'],
      ['한타장인', 'EMERALD', 2, 'PLATINUM', 4, 'MID', 'TOP'],
      ['시야장악', 'SILVER', 1, 'BRONZE', 2, 'SUPPORT', 'ADC'],
      ['카정러', 'PLATINUM', 3, 'GOLD', 1, 'JUNGLE', 'TOP'],
      ['폭딜충', 'GOLD', 1, 'SILVER', 4, 'ADC', 'MID'],
      ['브론즈탈출', 'BRONZE', 1, 'IRON', 2, 'TOP', 'MID'],
      ['챌린저꿈나무', 'EMERALD', 4, 'GOLD', 3, 'ADC', 'JUNGLE']
    ];
    const rows = demo.map(d => ({
      id: uid(),
      nickname: d[0],
      peak_tier: d[1], peak_div: d[2],
      current_tier: d[3], current_div: d[4],
      main_pos: d[5], sub_pos: d[6],
      created_at: new Date().toISOString()
    }));
    lsSet('players', rows);
    state.players = rows;
    state.selected.clear();
    state.results = null;
    renderAll();
    toast('예시 선수 ' + rows.length + '명을 넣었습니다. (이 브라우저에만)', 'ok');
  }

  /* ---------------------------------------------------------
     14. 이벤트
     --------------------------------------------------------- */
  function onClick(e) {
    const closeEl = e.target.closest('[data-close]');
    if (closeEl) { closeModal(); return; }

    const tab = e.target.closest('.tab');
    if (tab) { setView(tab.dataset.view); return; }

    if (e.target.closest('#adminBtn')) { toggleRole(); return; }

    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;

    switch (a) {
      case 'toggle-player': togglePlayer(el.dataset.id); break;
      case 'go-players': setView('players'); break;
      case 'go-balance': setView('balance'); break;
      case 'go-events': setView('events'); break;
      case 'go-sets': setView('sets'); break;
      case 'apply': applyResult(Number(el.dataset.idx)); break;
      case 'set-tab': state.activeSet = Number(el.dataset.i); renderDraft(); break;
      case 'add-set': addSet(); break;
      case 'remove-set': removeSet(); break;
      case 'mode': setMode(el.dataset.mode); break;
      case 'winner': setWinner(el.dataset.side, Number(el.dataset.set)); break;
      case 'pick': openPicker(el.dataset.side, el.dataset.pos, Number(el.dataset.set)); break;
      case 'pick-champ': chooseChamp(el.dataset.ko); break;
      case 'clear-pick':
        if (picker && requireHost('챔피언 기록')) {
          state.draft.sets[picker.set][picker.side + '_picks'][picker.pos] = '';
          saveDraft(); closeModal(); renderDraft();
        }
        break;
      case 'save-match': saveMatch(); break;
      case 'reset-draft': if (requireHost('초안 비우기')) resetDraft(); break;
      case 'add-player': openAddPlayer(); break;
      case 'add-player-cancel': closeAddPlayer(); break;
      case 'vote-mvp': castVote(el.dataset.set, el.dataset.nick); break;
      case 'match-detail': toggleMatchDetail(el.dataset.id); break;
      case 'edit-player': {
        const p = state.players.find(x => x.id === el.dataset.id);
        if (p) openPlayerForm(p);
        break;
      }
      case 'del-player': deletePlayer(el.dataset.id); break;
      case 'del-match': deleteMatch(el.dataset.id); break;
      case 'pool-aff': setPoolAff(el.dataset.name); break;
      case 'player-aff': state.playerAff = el.dataset.name || ''; renderPlayers(); break;
      case 'pin-team': setPin(el.dataset.id, 'team', el.dataset.team); break;
      case 'next-up': {
        const id = el.dataset.id;
        if (state.nextUp.has(id)) state.nextUp.delete(id); else state.nextUp.add(id);
        renderWaitlist();
        break;
      }
      case 'save-progress': saveSetProgress(); break;
      case 'go-mvp': setView('mvp'); break;
      case 'copy-draft': copyDraft(); break;
      case 'copy-invite': copyInviteRiot(); break;
      case 'copy-riot': {
        const v = el.dataset.copy || '';
        copyText(v).then(ok => toast(ok ? '복사했습니다: ' + v : '복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', ok ? 'ok' : 'err'));
        break;
      }
      case 'copy-match': copyMatch(el.dataset.id); break;
      case 'swap-sides': swapSides(); break;
      case 'aff-add': addAffiliation(); break;
      case 'aff-del': deleteAffiliation(el.dataset.name); break;
      case 'demo': seedDemo(); break;
      default: break;
      case 'event-create': createEvent(); break;
      case 'event-join': joinEvent(el.dataset.event); break;
      case 'event-leave': leaveEvent(el.dataset.event, el.dataset.player); break;
      case 'event-status': setEventStatus(el.dataset.event, el.dataset.status); break;
      case 'event-delete': deleteEvent(el.dataset.event); break;
      case 'event-balance': eventToBalance(el.dataset.event); break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', onClick);

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('#modalRoot').hidden) { closeModal(); }
      if (e.key === 'Enter' && e.target && e.target.id === 'affInput') { e.preventDefault(); addAffiliation(); }
    });

    const clear = $('#clearPick');
    if (clear) clear.addEventListener('click', () => {
      state.selected.clear();
      state.results = null;
      renderBalance();
    });

    const fill = $('#fillPick');
    const waitBtn = $('#waitToggle');
    if (waitBtn) waitBtn.addEventListener('click', () => {
      state.waitOpen = !state.waitOpen;
      renderWaitlist();
    });
    const themeBtn = $('#themeBtn');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);
    if (fill) fill.addEventListener('click', () => {
      const list = poolPlayers().sort((a, b) => playerScore(b, state.weight) - playerScore(a, state.weight));
      if (list.length < 10) {
        toast((state.poolAff ? state.poolAff + ' 소속 ' : '') + '선수가 10명 미만입니다.', 'err');
        return;
      }
      const chosen = [];
      const used = {};
      state.nextUp.forEach(id => {
        const p = list.find(x => x.id === id);
        if (p && chosen.length < 10) { chosen.push(p); used[p.id] = true; }
      });
      list.forEach(p => {
        if (chosen.length < 10 && !used[p.id]) { chosen.push(p); used[p.id] = true; }
      });
      state.selected = new Set(chosen.map(p => p.id));
      state.nextUp.clear();
      state.results = null;
      state.resultsError = '';
      renderBalance();
      toast('상위 10명을 선택했습니다.');
    });

    const w = $('#weightInput');
    if (w) {
      w.addEventListener('input', () => {
        state.weight = Number(w.value) / 100;
        $('#weightLabel').textContent = '최고 ' + Math.round((1 - state.weight) * 100) + '% · 현재 ' + Math.round(state.weight * 100) + '%';
        renderPool();
        if (state.results) runBalance(false);
      });
    }

    const run = $('#runBalance');
    if (run) run.addEventListener('click', () => runBalance(true));

    const sort = $('#playerSort');
    if (sort) sort.addEventListener('change', () => { state.playerSort = sort.value; renderPlayers(); });

    const affFilter = $('#playerAff');
    if (affFilter) affFilter.addEventListener('change', () => { state.playerAff = affFilter.value; renderPlayers(); });

    document.addEventListener('change', e => {
      const t = e.target;
      if (!t || !t.getAttribute) return;
      if (t.getAttribute('data-pin-pos')) {
        setPin(t.getAttribute('data-pin-pos'), 'pos', t.value);
        return;
      }
      const affFor = t.getAttribute('data-event-aff');
      if (affFor) {
        state.eventAff[affFor] = t.value || '';
        state.eventPick[affFor] = '';
        renderEvents();
        return;
      }
      const pickFor = t.getAttribute('data-event-pick');
      if (pickFor) state.eventPick[pickFor] = t.value || '';
    });

    const addP = $('#addPlayer');
    if (addP) addP.addEventListener('click', () => openAddPlayer());

    /* ⚙️ 세부 설정 (티어 비중 · 팀/포지션 고정) — 기본은 접힌 상태 */
    const advBtn = $('#advToggle');
    if (advBtn) advBtn.addEventListener('click', () => {
      const box = $('#advPanel');
      if (!box) return;
      const open = box.hidden;
      box.hidden = !open;
      advBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      advBtn.classList.toggle('on', open);
      advBtn.textContent = open ? '⚙️ 세부 설정 닫기' : '⚙️ 세부 설정';
    });

    window.addEventListener('hashchange', () => setView(location.hash.replace('#', '')));
  }

  /* ---------------------------------------------------------
     15. 시작
     --------------------------------------------------------- */
  function init() {
    applyTheme(savedTheme(), false);
    if (!window.CHAMPIONS) console.warn('챔피언 목록을 불러오지 못했습니다.');
    if (window.supabase && window.supabase.version) console.info('supabase-js', window.supabase.version);
    restoreDraft();
    bindEvents();
    if (!USE_REMOTE && lsGet('localAdmin', false)) state.role = 'admin';

    // 무게 슬라이더 초기 표시
    const w = $('#weightInput');
    if (w) {
      w.value = String(Math.round(state.weight * 100));
      $('#weightLabel').textContent = '최고 50% · 현재 50%';
    }

    renderAll();
    setView(location.hash.replace('#', '') || 'balance');
    refreshAll().then(restoreRole);
    // 실시간 반영 — Realtime(즉시) + 4초 자동 동기화(백업)
    sync.lastTry = Date.now();
    startRealtime();
    startAutoSync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
