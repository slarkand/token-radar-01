// Token Radar dashboard — a static page with no framework and no network.
//
// It reads the single global main.ts writes, window.TOKEN_RADAR (see
// lib/model.ts dataScript), and renders the ranked board, the watchlist, a
// detail view per protocol, the category multiples, the live comparables and a
// model sandbox that re-ranks the board live.
//
// The page builds its own DOM: it mounts into #app when the page provides one
// and into document.body otherwise, and it injects its own styles under the
// tr- prefix, so it renders the same whatever shell surrounds it.

(function () {
  'use strict';

  var DATA = (typeof window !== 'undefined' && window.TOKEN_RADAR) || null;

  // ------------------------------------------------------------ formatting

  /** $557.8M, $12.4K, $842 — the same compact dollars the model uses. */
  function usd(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(1) + 'M';
    if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + value.toFixed(0);
  }

  /** 1.03x or 0.96x. */
  function times(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    return value.toFixed(2) + 'x';
  }

  /** +5.6% or -2.2%. */
  function pct(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    return (value >= 0 ? '+' : '') + value.toFixed(1) + '%';
  }

  /** Escape text before it is placed into HTML. */
  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ------------------------------------------------------------ state

  var state = {
    tab: 'board', // board | watchlist | multiples | live | sandbox
    query: '',
    category: '',
    minTvl: 0,
    selected: null, // slug of the row open in the detail panel
    sandbox: { growth: 1, maturity: 1, breadth: 1 }, // weight on each factor's deviation
  };

  // ------------------------------------------------------------ styles

  var CSS = [
    '.tr-wrap{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1c2430;max-width:1180px;margin:0 auto;padding:18px}',
    '.tr-wrap h1{font-size:26px;margin:0 0 4px}',
    '.tr-meta{color:#5a6472;font-size:13px;margin:0 0 14px}',
    '.tr-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 14px}',
    '.tr-tab{border:1px solid #c8d0dc;background:#f4f6f9;border-radius:999px;padding:6px 13px;cursor:pointer;font-size:13px}',
    '.tr-tab.on{background:#17324f;color:#fff;border-color:#17324f}',
    '.tr-controls{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px}',
    '.tr-controls input,.tr-controls select{border:1px solid #c8d0dc;border-radius:6px;padding:7px 9px;font-size:13px}',
    '.tr-table{width:100%;border-collapse:collapse;font-size:13px}',
    '.tr-table th{text-align:left;border-bottom:2px solid #17324f;padding:7px 8px;white-space:nowrap}',
    '.tr-table td{border-bottom:1px solid #e3e7ec;padding:7px 8px;vertical-align:top}',
    '.tr-table tr.row{cursor:pointer}',
    '.tr-table tr.row:hover{background:#f2f6fa}',
    '.tr-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}',
    '.tr-badge{display:inline-block;background:#e7f0fa;color:#17324f;border-radius:4px;padding:1px 6px;font-size:11px;margin-left:6px}',
    '.tr-detail{border:1px solid #c8d0dc;border-radius:10px;padding:16px;margin:0 0 16px;background:#fbfcfe}',
    '.tr-detail h2{margin:0 0 6px;font-size:19px}',
    '.tr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:12px 0}',
    '.tr-cell{background:#fff;border:1px solid #e3e7ec;border-radius:8px;padding:10px}',
    '.tr-cell b{display:block;font-size:16px;margin-top:2px}',
    '.tr-cell span{font-size:11px;color:#5a6472;text-transform:uppercase;letter-spacing:.04em}',
    '.tr-farm{margin:8px 0 0;padding-left:20px}',
    '.tr-farm li{margin:5px 0;font-size:13px;line-height:1.45}',
    '.tr-note{color:#5a6472;font-size:12px}',
    '.tr-sandbox label{display:block;font-size:13px;margin:10px 0 4px}',
    '.tr-sandbox input[type=range]{width:100%}',
    '.tr-empty{color:#5a6472;padding:22px 0;text-align:center}',
  ].join('\n');

  function injectStyles() {
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  // ------------------------------------------------------------ filtering

  /** Rows of the current tab after the search, category and TVL filters. */
  function visibleRows() {
    var rows = DATA.rows.slice();
    if (state.tab === 'watchlist') rows = rows.filter(function (r) { return r.watchlist; });
    if (state.query) {
      var q = state.query.toLowerCase();
      rows = rows.filter(function (r) {
        return r.name.toLowerCase().indexOf(q) !== -1 || r.slug.indexOf(q) !== -1;
      });
    }
    if (state.category) rows = rows.filter(function (r) { return r.category === state.category; });
    if (state.minTvl > 0) rows = rows.filter(function (r) { return r.tvl >= state.minTvl; });
    return rows;
  }

  /** The distinct categories on the board, for the filter dropdown. */
  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  // ------------------------------------------------------------ rendering

  var mount = null;

  function rowHtml(r) {
    return '<tr class="row" data-slug="' + esc(r.slug) + '">' +
      '<td class="tr-num">' + r.rank + '</td>' +
      '<td><b>' + esc(r.name) + '</b>' +
      (r.watchlist ? '<span class="tr-badge">watchlist</span>' : '') +
      (r.early ? '<span class="tr-badge">early</span>' : '') +
      '<br><span class="tr-note">' + esc(r.slug) + '</span></td>' +
      '<td>' + esc(r.category) + '</td>' +
      '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
      '<td class="tr-num">' + usd(r.tvl) + '</td>' +
      '<td class="tr-num">' + times(r.multiple) + '</td>' +
      '<td class="tr-num">' + pct(r.change7d) + '</td>' +
      '<td class="tr-num"><b>' + usd(r.implied) + '</b></td>' +
      '</tr>';
  }

  function boardHtml(rows) {
    if (rows.length === 0) return '<p class="tr-empty">No protocols match these filters.</p>';
    var head = '<table class="tr-table"><thead><tr>' +
      '<th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="tr-num">TVL</th><th class="tr-num">Multiple</th>' +
      '<th class="tr-num">7d</th><th class="tr-num">Implied value</th>' +
      '</tr></thead><tbody>';
    return head + rows.map(rowHtml).join('') + '</tbody></table>';
  }

  function detailHtml(r) {
    var cells = [
      ['Implied value', usd(r.implied)],
      ['TVL', usd(r.tvl)],
      ['Category multiple', times(r.multiple) + ' · ' + r.multiplePeers + ' peers' + (r.multipleFallback ? ' (market)' : '')],
      ['Growth', times(r.growth) + ' · ' + pct(r.change7d) + ' / 7d'],
      ['Maturity', times(r.maturity) + ' · ' + r.ageYears.toFixed(1) + ' yrs'],
      ['Breadth', times(r.breadth) + ' · ' + r.chains.length + ' chains'],
    ];
    var grid = cells.map(function (c) {
      return '<div class="tr-cell"><span>' + c[0] + '</span><b>' + c[1] + '</b></div>';
    }).join('');
    var farm = r.farm.map(function (step) { return '<li>' + esc(step) + '</li>'; }).join('');
    return '<div class="tr-detail"><h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<p class="tr-meta">' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) +
      ' · listed ' + esc(r.listedAt || 'unknown') + '</p>' +
      '<div class="tr-grid">' + grid + '</div>' +
      '<p class="tr-note">implied = TVL × multiple × growth × maturity × breadth</p>' +
      '<h3>Farm plan — six steps</h3><ol class="tr-farm">' + farm + '</ol></div>';
  }

  function multiplesHtml() {
    var rows = DATA.multiples.map(function (m) {
      return '<tr><td>' + esc(m.category) + '</td><td class="tr-num">' + m.peers + '</td>' +
        '<td class="tr-num"><b>' + times(m.multiple) + '</b></td>' +
        '<td>' + (m.fallback ? 'market median (fewer than 3 peers)' : 'category median') + '</td></tr>';
    }).join('');
    return '<table class="tr-table"><thead><tr><th>Category</th>' +
      '<th class="tr-num">Traded peers</th><th class="tr-num">Multiple</th><th>Source</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function liveHtml() {
    var rows = DATA.live.map(function (p) {
      return '<tr><td><b>' + esc(p.name) + '</b></td><td>' + esc(p.category) + '</td>' +
        '<td class="tr-num">' + usd(p.tvl) + '</td><td class="tr-num">' + usd(p.mcap) + '</td>' +
        '<td class="tr-num">' + times(p.ratio) + '</td></tr>';
    }).join('');
    return '<p class="tr-note">Live-token protocols are comparables: they price the ' +
      'categories, they are never ranked on the board.</p>' +
      '<table class="tr-table"><thead><tr><th>Protocol</th><th>Category</th>' +
      '<th class="tr-num">TVL</th><th class="tr-num">Market cap</th><th class="tr-num">mcap / TVL</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table>';
  }

  /** Re-rank the board with the sandbox weights on each factor's deviation. */
  function sandboxRows() {
    var w = state.sandbox;
    return DATA.rows.map(function (r) {
      var growth = 1 + w.growth * (r.growth - 1);
      var maturity = 1 + w.maturity * (r.maturity - 1);
      var breadth = 1 + w.breadth * (r.breadth - 1);
      return { row: r, implied: r.tvl * r.multiple * growth * maturity * breadth };
    }).sort(function (a, b) { return b.implied - a.implied; }).slice(0, 10);
  }

  function sandboxHtml() {
    function slider(key, label) {
      return '<label>' + label + ': <b>' + state.sandbox[key].toFixed(1) + 'x</b></label>' +
        '<input type="range" min="0" max="2" step="0.1" value="' + state.sandbox[key] +
        '" data-sandbox="' + key + '">';
    }
    var top = sandboxRows().map(function (item, i) {
      return '<tr><td class="tr-num">' + (i + 1) + '</td><td><b>' + esc(item.row.name) + '</b></td>' +
        '<td class="tr-num">' + usd(item.implied) + '</td>' +
        '<td class="tr-num">' + usd(item.row.implied) + '</td></tr>';
    }).join('');
    return '<div class="tr-sandbox"><p class="tr-note">Each slider scales one factor\'s ' +
      'deviation from 1: at 0x the factor is ignored, at 2x it counts double. ' +
      'The table re-ranks the board live.</p>' +
      slider('growth', 'Growth weight') + slider('maturity', 'Maturity weight') +
      slider('breadth', 'Breadth weight') +
      '<table class="tr-table"><thead><tr><th>#</th><th>Protocol</th>' +
      '<th class="tr-num">Sandbox implied</th><th class="tr-num">Model implied</th>' +
      '</tr></thead><tbody>' + top + '</tbody></table></div>';
  }

  function controlsHtml() {
    var options = ['<option value="">All categories</option>'].concat(
      categories().map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }),
    ).join('');
    return '<div class="tr-controls">' +
      '<input type="search" placeholder="Search name or slug…" value="' + esc(state.query) + '" data-control="query">' +
      '<select data-control="category">' + options + '</select>' +
      '<input type="number" min="0" step="1000000" placeholder="Min TVL ($)" value="' +
      (state.minTvl || '') + '" data-control="minTvl">' +
      '</div>';
  }

  function tabsHtml() {
    var tabs = [
      ['board', 'Board (' + DATA.rows.length + ')'],
      ['watchlist', 'Watchlist (' + DATA.rows.filter(function (r) { return r.watchlist; }).length + ')'],
      ['multiples', 'Multiples'],
      ['live', 'Live (' + DATA.live.length + ')'],
      ['sandbox', 'Sandbox'],
    ];
    return '<div class="tr-tabs">' + tabs.map(function (t) {
      return '<button class="tr-tab' + (state.tab === t[0] ? ' on' : '') +
        '" data-tab="' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div>';
  }

  function render() {
    if (!mount) return;
    var selected = null;
    if (state.selected) {
      selected = DATA.rows.find(function (r) { return r.slug === state.selected; }) || null;
    }
    var body = '';
    if (state.tab === 'multiples') body = multiplesHtml();
    else if (state.tab === 'live') body = liveHtml();
    else if (state.tab === 'sandbox') body = sandboxHtml();
    else body = controlsHtml() + boardHtml(visibleRows());
    mount.innerHTML =
      '<div class="tr-wrap"><h1>Token Radar</h1>' +
      '<p class="tr-meta">Snapshot ' + esc(DATA.as_of) + ' · floor ' + usd(DATA.floor_usd) +
      ' · ' + esc(DATA.source) + '</p>' +
      tabsHtml() +
      (selected ? detailHtml(selected) : '') +
      body + '</div>';
  }

  // ------------------------------------------------------------ events

  function wireEvents() {
    mount.addEventListener('click', function (ev) {
      var tab = ev.target.closest('[data-tab]');
      if (tab) {
        state.tab = tab.getAttribute('data-tab');
        render();
        return;
      }
      var row = ev.target.closest('tr.row');
      if (row) {
        var slug = row.getAttribute('data-slug');
        state.selected = state.selected === slug ? null : slug;
        render();
      }
    });
    mount.addEventListener('input', function (ev) {
      var el = ev.target;
      var kind = el.getAttribute('data-control');
      if (kind === 'query') { state.query = el.value; render(); restoreFocus(el, 'query'); }
      else if (kind === 'category') { state.category = el.value; render(); }
      else if (kind === 'minTvl') { state.minTvl = Number(el.value) || 0; render(); restoreFocus(el, 'minTvl'); }
      else if (el.getAttribute('data-sandbox')) {
        state.sandbox[el.getAttribute('data-sandbox')] = Number(el.value);
        render();
      }
    });
  }

  /** Keep the caret where the user left it after a re-render of the controls. */
  function restoreFocus(oldEl, kind) {
    var next = mount.querySelector('[data-control="' + kind + '"]');
    if (!next) return;
    next.focus();
    if (kind === 'query' || kind === 'minTvl') {
      var len = next.value.length;
      try { next.setSelectionRange(len, len); } catch (e) { /* number inputs */ }
    }
  }

  // ------------------------------------------------------------ boot

  function boot() {
    injectStyles();
    mount = document.getElementById('app') || document.body;
    // The data must be the radar object main.ts wrote: rows, live and
    // multiples arrays. Anything else means data.js did not load.
    if (!DATA || !Array.isArray(DATA.rows) || !Array.isArray(DATA.live) || !Array.isArray(DATA.multiples)) {
      mount.innerHTML = '<div class="tr-wrap"><h1>Token Radar</h1>' +
        '<p class="tr-empty">No radar data found — data.js did not load.</p></div>';
      return;
    }
    wireEvents();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
