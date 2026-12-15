'use strict';

/* ============================================================
   YUEL — vanilla JS frontend
   Fetches data/proxies.json (written by the GitHub Actions
   pipeline) and renders the dashboard, table and country cards.
   All colors are injected from assets/tokens.json at runtime.
   ============================================================ */

const RAW_BASE = 'https://raw.githubusercontent.com/EPODONIOSz/YUEL/main';
const PROTOCOLS = ['http', 'https', 'socks4', 'socks5'];
const REFRESH_MS = 15 * 60 * 1000;

const COUNTRY_NAMES = {
  AE: 'United Arab Emirates', AL: 'Albania', AM: 'Armenia', AR: 'Argentina', AT: 'Austria',
  AU: 'Australia', AZ: 'Azerbaijan', BA: 'Bosnia and Herzegovina', BD: 'Bangladesh', BE: 'Belgium',
  BG: 'Bulgaria', BH: 'Bahrain', BO: 'Bolivia', BR: 'Brazil', BY: 'Belarus',
  CA: 'Canada', CH: 'Switzerland', CL: 'Chile', CN: 'China', CO: 'Colombia',
  CR: 'Costa Rica', CU: 'Cuba', CZ: 'Czechia', DE: 'Germany', DK: 'Denmark',
  DO: 'Dominican Republic', DZ: 'Algeria', EC: 'Ecuador', EE: 'Estonia', EG: 'Egypt',
  ES: 'Spain', FI: 'Finland', FR: 'France', GB: 'United Kingdom', GE: 'Georgia',
  GH: 'Ghana', GR: 'Greece', GT: 'Guatemala', HK: 'Hong Kong', HN: 'Honduras',
  HR: 'Croatia', HU: 'Hungary', ID: 'Indonesia', IE: 'Ireland', IL: 'Israel',
  IN: 'India', IQ: 'Iraq', IR: 'Iran', IS: 'Iceland', IT: 'Italy',
  JM: 'Jamaica', JO: 'Jordan', JP: 'Japan', KE: 'Kenya', KH: 'Cambodia',
  KR: 'South Korea', KW: 'Kuwait', KZ: 'Kazakhstan', LB: 'Lebanon', LK: 'Sri Lanka',
  LT: 'Lithuania', LU: 'Luxembourg', LV: 'Latvia', LY: 'Libya', MA: 'Morocco',
  MD: 'Moldova', MK: 'North Macedonia', MM: 'Myanmar', MN: 'Mongolia', MO: 'Macao',
  MT: 'Malta', MX: 'Mexico', MY: 'Malaysia', MZ: 'Mozambique', NG: 'Nigeria',
  NL: 'Netherlands', NO: 'Norway', NP: 'Nepal', NZ: 'New Zealand', OM: 'Oman',
  PA: 'Panama', PE: 'Peru', PH: 'Philippines', PK: 'Pakistan', PL: 'Poland',
  PR: 'Puerto Rico', PT: 'Portugal', PY: 'Paraguay', QA: 'Qatar', RO: 'Romania',
  RS: 'Serbia', RU: 'Russia', RW: 'Rwanda', SA: 'Saudi Arabia', SC: 'Seychelles',
  SD: 'Sudan', SE: 'Sweden', SG: 'Singapore', SI: 'Slovenia', SK: 'Slovakia',
  SN: 'Senegal', SY: 'Syria', TH: 'Thailand', TJ: 'Tajikistan', TM: 'Turkmenistan',
  TN: 'Tunisia', TR: 'Turkey', TW: 'Taiwan', UA: 'Ukraine', UG: 'Uganda',
  US: 'United States', UY: 'Uruguay', UZ: 'Uzbekistan', VE: 'Venezuela', VN: 'Vietnam',
  YE: 'Yemen', ZA: 'South Africa', ZW: 'Zimbabwe'
};

const state = {
  data: null,
  filtered: [],
  filters: { type: 'all', country: 'all', q: '', per: 50, page: 1 }
};

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));

/* ---------------- tokens ---------------- */

async function loadTokens() {
  try {
    const res = await fetch('assets/tokens.json', { cache: 'no-store' });
    if (!res.ok) return;
    const t = await res.json();
    const root = document.documentElement;
    const colorMap = {
      bg: '--bg', bgDeep: '--bg-deep', surface: '--surface', surfaceAlt: '--surface-alt',
      border: '--border', borderSoft: '--border-soft', grid: '--grid',
      text: '--text', textDim: '--text-dim', textFaint: '--text-faint',
      primary: '--primary', primaryDeep: '--primary-deep', accent: '--accent',
      accent2: '--accent-2', success: '--success', warning: '--warning', danger: '--danger'
    };
    Object.entries(colorMap).forEach(([key, cssVar]) => {
      if (t.color && t.color[key]) root.style.setProperty(cssVar, t.color[key]);
    });
    Object.entries(t.protocolColor || {}).forEach(([key, val]) => {
      root.style.setProperty('--p-' + key, val);
    });
    if (t.font) {
      if (t.font.sans) root.style.setProperty('--font-sans', t.font.sans);
      if (t.font.mono) root.style.setProperty('--font-mono', t.font.mono);
    }
  } catch (_) {
    /* CSS fallback vars already match tokens.json */
  }
}

/* ---------------- helpers ---------------- */

function countUp(el, target, suffix = '', duration = 1300) {
  const t0 = performance.now();
  const fmt = n => n.toLocaleString('en-US');
  const step = now => {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(target * eased)) + suffix;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function timeAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return iso;
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.floor(min / 60);
  if (h < 24) return h + 'h ' + (min % 60) + 'm ago';
  return Math.floor(h / 24) + 'd ago';
}

function countryName(cc) {
  return COUNTRY_NAMES[cc] || cc;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function setLoading(on) {
  $('#progress').classList.toggle('on', on);
}

/* ---------------- data ---------------- */

async function loadData() {
  setLoading(true);
  $('#error-panel').hidden = true;
  renderSkeleton();
  try {
    const res = await fetch('data/proxies.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' — data/proxies.json not found');
    state.data = await res.json();
    hydrate();
  } catch (err) {
    showError(err);
  } finally {
    setLoading(false);
  }
}

function renderSkeleton() {
  const tbody = $('#tbody');
  tbody.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < 5; c++) {
      const td = document.createElement('td');
      const div = document.createElement('div');
      div.className = 'skel-cell';
      div.style.width = c === 1 ? '150px' : '64px';
      td.appendChild(div);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function showError(err) {
  $('#err-msg').textContent = String(err && err.message ? err.message : err);
  $('#error-panel').hidden = false;
  const tbody = $('#tbody');
  tbody.innerHTML = '<tr class="empty-row"><td colspan="5">no data loaded — see the message above</td></tr>';
  $('#page-info').textContent = '—';
}

function hydrate() {
  const d = state.data;
  const counts = d.counts || {};
  const maxCount = Math.max(1, ...PROTOCOLS.map(p => counts[p] || 0));

  countUp($('#stat-total'), d.total || 0);
  countUp($('#stat-countries'), d.countries_count || 0);
  countUp($('#stat-latency'), d.latency_median_ms || 0);

  PROTOCOLS.forEach(p => {
    countUp($('#count-' + p), counts[p] || 0, '', 1100);
    const bar = $('#bar-' + p);
    requestAnimationFrame(() => {
      bar.style.width = Math.round(((counts[p] || 0) / maxCount) * 100) + '%';
    });
  });

  $('#hero-updated').textContent =
    'last refresh ' + timeAgo(d.updated_at) + ' · ' + (d.updated_at || '') +
    ' · sources ' + (d.sources_ok || 0) + '/' + (d.sources_total || 0) + ' ok' +
    (d.latency_checked ? ' · ' + d.latency_checked + '/' + (d.latency_sampled || 400) + ' latency checks ok' : '');

  $('#dash-note').textContent =
    'updated_at ' + (d.updated_at || '—') + ' · latency median ' +
    (d.latency_median_ms != null ? d.latency_median_ms + ' ms (' + d.latency_checked + '/' + (d.latency_sampled || 400) + ' reachable)' : 'not sampled') +
    ' · feeds ok ' + (d.sources_ok || 0) + '/' + (d.sources_total || 0);

  buildCountrySelect(d);
  buildCountryGrid(d);
  applyFilters();
}

function buildCountrySelect(d) {
  const sel = $('#country-sel');
  const current = state.filters.country;
  const entries = Object.entries(d.countries_index || {});
  sel.innerHTML = '<option value="all">all countries</option>' + entries
    .sort((a, b) => b[1].total - a[1].total)
    .map(([cc]) => '<option value="' + cc + '">' + cc + ' — ' + escapeHtml(countryName(cc)) + '</option>')
    .join('');
  if (entries.some(([cc]) => cc === current)) sel.value = current; else state.filters.country = 'all';
}

function buildCountryGrid(d) {
  const grid = $('#country-grid');
  const entries = Object.entries(d.countries_index || {})
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 24);
  if (!entries.length) {
    grid.innerHTML = '<div class="dash-note">no country splits yet — the next pipeline run will create them</div>';
    return;
  }
  grid.innerHTML = entries.map(([cc, info], i) => {
    const links = Object.keys(info.types || {}).map(p =>
      '<a href="' + RAW_BASE + '/data/countries/' + cc + '/' + p + '.txt" target="_blank" rel="noopener">' + p + ' (' + info.types[p] + ')</a>'
    ).join('');
    return '<div class="country-card" style="--i:' + i + '">' +
      '<div class="cc-row"><span class="cc-big">' + cc + '</span><span class="cc-total">' + info.total.toLocaleString('en-US') + '</span></div>' +
      '<div class="cc-name">' + escapeHtml(countryName(cc)) + '</div>' +
      '<div class="cc-links" style="margin-top:8px">' + links + '</div></div>';
  }).join('');
}

/* ---------------- filters + table ---------------- */

function applyFilters() {
  const d = state.data;
  if (!d) return;
  const f = state.filters;
  const q = f.q.trim().toLowerCase();

  state.filtered = (d.proxies || []).filter(p => {
    if (f.type !== 'all' && p.type !== f.type) return false;
    if (f.country !== 'all' && p.country !== f.country) return false;
    if (q) {
      const hay = (p.ip + ' ' + (p.country || '') + ' ' + countryName(p.country || '')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  f.page = 1;
  render();
}

function render() {
  const f = state.filters;
  const tbody = $('#tbody');
  const rows = state.filtered;
  const pages = Math.max(1, Math.ceil(rows.length / f.per));
  if (f.page > pages) f.page = pages;
  const start = (f.page - 1) * f.per;
  const slice = rows.slice(start, start + f.per);

  if (!rows.length) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="5">no proxies match the current filters</td></tr>';
  } else {
    tbody.innerHTML = slice.map((p, i) => {
      const addr = p.type + '://' + p.ip + ':' + p.port;
      const lat = p.latency_ms;
      const latClass = lat == null ? '' : (lat <= 300 ? ' fast' : lat >= 1200 ? ' slow' : '');
      return '<tr class="row-anim" style="--i:' + i + '">' +
        '<td><span class="badge badge-' + p.type + '">' + p.type.toUpperCase() + '</span></td>' +
        '<td class="addr">' + escapeHtml(addr) + '</td>' +
        '<td>' + (p.country ? '<span class="cc">' + p.country + '</span>' : '<span class="lat">—</span>') + '</td>' +
        '<td><span class="lat' + latClass + '">' + (lat != null ? lat + ' ms' : '—') + '</span></td>' +
        '<td style="text-align:right"><button class="copy-btn row-copy" data-copy="' + escapeHtml(addr) + '">copy</button></td>' +
        '</tr>';
    }).join('');
  }

  $('#page-info').textContent = rows.length
    ? 'page ' + f.page + ' / ' + pages + ' · ' + rows.length.toLocaleString('en-US') + ' shown'
    : '—';
  $('#prev-btn').disabled = f.page <= 1;
  $('#next-btn').disabled = f.page >= pages;
}

/* ---------------- ui bindings ---------------- */

function bindUI() {
  $('#type-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    $$('#type-chips .chip').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    state.filters.type = btn.dataset.type;
    applyFilters();
  });

  $('#country-sel').addEventListener('change', e => {
    state.filters.country = e.target.value;
    applyFilters();
  });

  let deb;
  $('#search').addEventListener('input', e => {
    clearTimeout(deb);
    deb = setTimeout(() => {
      state.filters.q = e.target.value;
      applyFilters();
    }, 250);
  });

  $('#per-sel').addEventListener('change', e => {
    state.filters.per = parseInt(e.target.value, 10) || 50;
    applyFilters();
  });

  $('#prev-btn').addEventListener('click', () => {
    if (state.filters.page > 1) { state.filters.page--; render(); }
  });
  $('#next-btn').addEventListener('click', () => {
    const pages = Math.max(1, Math.ceil(state.filtered.length / state.filters.per));
    if (state.filters.page < pages) { state.filters.page++; render(); }
  });

  $('#retry-btn').addEventListener('click', loadData);

  document.addEventListener('click', e => {
    const btn = e.target.closest('.row-copy, .js-copy');
    if (!btn) return;
    const text = btn.dataset.copy || '';
    const done = () => {
      const old = btn.textContent;
      btn.textContent = 'copied';
      btn.classList.add('ok');
      setTimeout(() => { btn.textContent = old; btn.classList.remove('ok'); }, 1300);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  });

  window.addEventListener('scroll', () => {
    $('#hdr').classList.toggle('scrolled', window.scrollY > 8);
  }, { passive: true });
}

function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (_) {}
  document.body.removeChild(ta);
}

/* ---------------- reveal + boot ---------------- */

function initReveal() {
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1 });
  $$('.reveal').forEach(el => io.observe(el));
}

function updateUpdatedChip() {
  const d = state.data;
  if (!d || !d.updated_at) return;
  $('#hero-updated').textContent =
    'last refresh ' + timeAgo(d.updated_at) + ' · ' + d.updated_at +
    ' · sources ' + (d.sources_ok || 0) + '/' + (d.sources_total || 0) + ' ok' +
    (d.latency_checked ? ' · ' + d.latency_checked + '/' + (d.latency_sampled || 400) + ' latency checks ok' : '');
}

async function boot() {
  await loadTokens();
  bindUI();
  initReveal();
  await loadData();
  setInterval(updateUpdatedChip, 60000);
  setInterval(() => {
    if (!document.hidden) loadData();
  }, REFRESH_MS);
}

boot();
