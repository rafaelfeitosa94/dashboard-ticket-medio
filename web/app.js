/* Dashboard de Ticket Médio — lógica de filtros, cálculos, temas e gráficos. */
(function () {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- sessão ----------
  // Toda chamada à API exige a sessão criada na tela de login. Se ela expirar
  // (401), volta para /login lembrando a página atual.
  const irParaLogin = () => location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search));
  const fetchNativo = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    const r = await fetchNativo(url, opts);
    if (r.status === 401 && String(url).startsWith('/api/')) irParaLogin();
    return r;
  };
  async function sair() {
    try { await fetchNativo('/api/logout', { method: 'POST' }); } catch (e) { /* segue para o login mesmo assim */ }
    location.replace('/login');
  }

  // ---------- formatação (pt-BR) ----------
  const nf = {
    brl: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }),
    brl0: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }),
    int: new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }),
    dec1: new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }),
    dec2: new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }),
  };
  const fmt = {
    tm: (v) => (v == null || !isFinite(v) ? '—' : nf.brl.format(v)),
    brl0: (v) => (v == null ? '—' : nf.brl0.format(v)),
    int: (v) => (v == null ? '—' : nf.int.format(v)),
    moedaCompacta(v) {
      if (v == null) return '—';
      const a = Math.abs(v);
      if (a >= 1e9) return 'R$ ' + nf.dec2.format(v / 1e9) + ' bi';
      if (a >= 1e6) return 'R$ ' + nf.dec2.format(v / 1e6) + ' mi';
      if (a >= 1e4) return 'R$ ' + nf.dec1.format(v / 1e3) + ' mil';
      return nf.brl0.format(v);
    },
    numCompacto(v) {
      if (v == null) return '—';
      const a = Math.abs(v);
      if (a >= 1e6) return nf.dec2.format(v / 1e6) + ' mi';
      if (a >= 1e4) return nf.dec1.format(v / 1e3) + ' mil';
      return nf.int.format(v);
    },
    pct(v) { if (v == null || !isFinite(v)) return '—'; const s = (v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 }); return (v > 0 ? '+' : '') + s + '%'; },
    dataBR: (iso) => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '',
    dataCurta: (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7),
  };
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const isoDate = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const parseISO = (s) => new Date(s + 'T00:00:00');
  const addDias = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoDate(d); };

  // ---------- estado ----------
  const state = {
    dados: null, rows: [], lojaInfo: new Map(), marcasNome: {},
    tema: localStorage.getItem('tm_tema') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
    marca: 'IMPETTUS',
    f: { de: null, ate: null, marca: null, loja: null, mun: null, uf: null, cupMin: null, cupMax: null, tcMin: null, tcMax: null, spreadPor: 'loja', valMin: null, valMax: null },
    // Filtro "Valor do cupom": cupons com valor em [valMin, valMax], por loja/dia (vem do servidor).
    faixa: { chave: null, mapa: new Map(), carregando: false, erro: null },
    gran: 'semana', medida: 'tc', rankMode: 'top', tabSort: { col: 'tmTC', dir: -1 }, tabBusca: '',
  };
  const charts = {};        // id -> {inst, tabela(): {cols, rows}}
  const ms = {};            // multi-selects

  // ---------- multi-select ----------
  class MultiSelect {
    constructor(root, { onChange, placeholder = 'Todas', sub = null }) {
      this.root = root; this.onChange = onChange; this.placeholder = placeholder; this.sub = sub;
      this.sel = new Set(); this.options = []; this.busca = '';
      root.classList.add('ms');
      root.innerHTML = '<button type="button" class="ms-btn" aria-haspopup="listbox"><span class="ms-val vazio"></span><span class="ms-caret">▾</span></button>'
        + '<div class="ms-panel" hidden><input type="search" class="ms-search" placeholder="Buscar…"><div class="ms-actions"><button type="button" data-act="all">Selecionar listadas</button><button type="button" data-act="none">Limpar</button></div><div class="ms-list" role="listbox"></div></div>';
      this.btn = $('.ms-btn', root); this.panel = $('.ms-panel', root); this.list = $('.ms-list', root); this.val = $('.ms-val', root);
      this.btn.addEventListener('click', () => this.toggle());
      $('.ms-search', root).addEventListener('input', (e) => { this.busca = e.target.value.toLowerCase(); this.renderList(); });
      $('.ms-actions', root).addEventListener('click', (e) => {
        const act = e.target.dataset.act; if (!act) return;
        if (act === 'none') this.sel.clear();
        else this.visiveis().forEach((o) => this.sel.add(o.v));
        this.renderList(); this.renderVal(); this.onChange();
      });
      this.list.addEventListener('change', (e) => {
        const v = e.target.value; if (e.target.checked) this.sel.add(v); else this.sel.delete(v);
        this.renderVal(); this.onChange();
      });
      document.addEventListener('click', (e) => { if (!root.contains(e.target)) this.close(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); });
      this.renderVal();
    }
    toggle() { this.panel.hidden ? this.open() : this.close(); }
    open() { $$('.ms').forEach((m) => { if (m !== this.root) $('.ms-panel', m).hidden = true; }); this.panel.hidden = false; this.renderList(); $('.ms-search', this.root).focus(); }
    close() { this.panel.hidden = true; }
    visiveis() { return this.options.filter((o) => !this.busca || o.v.toLowerCase().includes(this.busca) || (o.sub || '').toLowerCase().includes(this.busca)); }
    setOptions(opts) {
      this.options = opts; const disp = new Set(opts.map((o) => o.v));
      let mudou = false;
      for (const v of Array.from(this.sel)) if (!disp.has(v)) { this.sel.delete(v); mudou = true; }
      this.renderList(); this.renderVal(); return mudou;
    }
    renderList() {
      const vis = this.visiveis();
      this.list.textContent = '';
      if (!vis.length) { const d = document.createElement('div'); d.className = 'ms-vazio'; d.textContent = 'Nenhuma opção.'; this.list.appendChild(d); return; }
      const frag = document.createDocumentFragment();
      for (const o of vis) {
        const lab = document.createElement('label'); lab.className = 'ms-item';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = o.v; cb.checked = this.sel.has(o.v);
        const t = document.createElement('span'); t.className = 'ms-txt'; t.textContent = o.label || o.v;
        lab.append(cb, t);
        if (o.sub) { const s = document.createElement('span'); s.className = 'ms-sub'; s.textContent = o.sub; lab.appendChild(s); }
        frag.appendChild(lab);
      }
      this.list.appendChild(frag);
    }
    renderVal() {
      const n = this.sel.size;
      if (!n) { this.val.textContent = this.placeholder; this.val.classList.add('vazio'); return; }
      this.val.classList.remove('vazio');
      if (n === 1) { const v = Array.from(this.sel)[0]; const o = this.options.find((x) => x.v === v); this.val.textContent = o ? (o.label || o.v) : v; }
      else this.val.textContent = n + ' selecionadas';
    }
    get value() { return this.sel.size ? this.sel : null; }
    clear() { this.sel.clear(); this.renderList(); this.renderVal(); }
  }

  // ---------- tema / marca ----------
  function tokens() { const th = BRAND_THEMES[state.marca] || BRAND_THEMES.IMPETTUS; return { th, tk: th[state.tema] }; }

  function aplicarTema() {
    const { th, tk } = tokens();
    const r = document.documentElement.style;
    for (const k of ['bg', 'card', 'ink', 'ink2', 'muted', 'line', 'grid', 'accent', 'accent2', 's1', 's2', 'head', 'chip']) r.setProperty('--' + k, tk[k]);
    r.setProperty('--good', STATUS[state.tema].good); r.setProperty('--bad', STATUS[state.tema].bad);
    r.setProperty('--font-titulo', th.fontes.titulo); r.setProperty('--font-corpo', th.fontes.corpo);
    document.documentElement.dataset.theme = state.tema;
    document.body.dataset.brand = state.marca;
    $('#btnTema').textContent = state.tema === 'dark' ? '☀' : '☾';
    $('#marcaNome').textContent = th.nome;
    aplicarArtes(th);
    const faixa = $('#faixaMarca'); faixa.textContent = '';
    th.paleta.forEach((c) => { const s = document.createElement('span'); s.style.background = c; faixa.appendChild(s); });
    document.title = 'Ticket Médio — ' + th.nome;
  }

  // Logo e arte do manual da marca ativa. O badge com iniciais fica como reserva
  // caso a imagem não exista/carregue.
  function aplicarArtes(th) {
    const badge = $('#marcaBadge'), img = $('#marcaLogo');
    badge.textContent = th.nome.replace(/^(Grupo|Momento|Buteco)\s+/i, '').slice(0, 2).toUpperCase();
    const src = th.logo && th.logo[state.tema];
    if (src) {
      document.documentElement.style.setProperty('--logo-h', (th.logo.altura || 44) + 'px');
      img.onload = () => { img.hidden = false; badge.hidden = true; };
      img.onerror = () => { img.hidden = true; badge.hidden = false; };
      if (img.getAttribute('src') !== src) { img.hidden = true; badge.hidden = false; img.src = src; }
      else { img.hidden = false; badge.hidden = true; }
    } else { img.hidden = true; badge.hidden = false; img.removeAttribute('src'); }
    const arte = $('#topoArte');
    if (th.arte) {
      const a = th.arte[state.tema] || {};
      arte.style.backgroundImage = 'url("' + th.arte.src + '")';
      arte.style.opacity = a.opacity ?? .3; arte.style.filter = a.filter || '';
      arte.classList.toggle('contain', !!th.arte.contain);
    } else { arte.style.backgroundImage = ''; }
    const grupo = $('#rodapeGrupo');
    if (state.marca !== 'IMPETTUS') { $('#rodapeGrupoLogo').src = BRAND_THEMES.IMPETTUS.logo[state.tema]; grupo.hidden = false; }
    else grupo.hidden = true;
  }

  function marcaAtiva() {
    const lojas = state.f.loja;
    if (lojas && lojas.size) {
      const ms = new Set(Array.from(lojas).map((l) => state.lojaInfo.get(l)?.marca).filter(Boolean));
      if (ms.size === 1) return Array.from(ms)[0];
    }
    if (state.f.marca && state.f.marca.size === 1) return Array.from(state.f.marca)[0];
    return 'IMPETTUS';
  }

  // ---------- cálculos ----------
  // Totais do recorte. Os TMs usam só os dias loja/dia em que faturamento E a base
  // (TC ou cupons) existem — um dia com cupons mas sem faturamento carregado ainda
  // (ex.: o dia de hoje) não derruba o TM a zero.
  function agg(rows) {
    let fat = 0, tc = 0, cup = 0, tcTm = 0, cupTm = 0, fatTc = 0, fatCup = 0, dias = new Set(), lojas = new Set();
    for (const r of rows) {
      fat += r.fat; tc += r.tc; cup += r.cup; dias.add(r.data); if (r.fat > 0) lojas.add(r.loja);
      if (r.tc > 0 && r.fat > 0) { tcTm += r.tc; fatTc += r.fat; }
      if (r.cup > 0 && r.fat > 0) { cupTm += r.cup; fatCup += r.fat; }
    }
    return { fat, tc, cup, tmTC: tcTm > 0 ? fatTc / tcTm : null, tmCup: cupTm > 0 ? fatCup / cupTm : null, dias: dias.size, lojas: lojas.size, n: rows.length };
  }
  function groupAgg(rows, keyFn) {
    const m = new Map();
    for (const r of rows) { const k = keyFn(r); let a = m.get(k); if (!a) { a = []; m.set(k, a); } a.push(r); }
    const out = new Map();
    for (const [k, rs] of m) out.set(k, agg(rs));
    return out;
  }
  const inRange = (v, min, max) => { if (min == null && max == null) return true; if (v == null) return false; return (min == null || v >= min) && (max == null || v <= max); };
  const temSpread = (f) => [f.cupMin, f.cupMax, f.tcMin, f.tcMax].some((v) => v != null);

  function filtrarDim(rows, f, { ignorar = null } = {}) {
    return rows.filter((r) =>
      (ignorar === 'marca' || !f.marca || f.marca.has(r.marca)) &&
      (ignorar === 'loja' || !f.loja || f.loja.has(r.loja)) &&
      (ignorar === 'mun' || !f.mun || f.mun.has(r.mun)) &&
      (ignorar === 'uf' || !f.uf || f.uf.has(r.uf)));
  }
  const filtrarData = (rows, de, ate) => rows.filter((r) => r.data >= de && r.data <= ate);

  function aplicarSpread(rows, f, lojasOkPrev = null) {
    if (!temSpread(f)) return { rows, lojasOk: null };
    if (f.spreadPor === 'loja') {
      let ok = lojasOkPrev;
      if (!ok) {
        ok = new Set();
        for (const [l, a] of groupAgg(rows, (r) => r.loja)) if (inRange(a.tmCup, f.cupMin, f.cupMax) && inRange(a.tmTC, f.tcMin, f.tcMax)) ok.add(l);
      }
      return { rows: rows.filter((r) => ok.has(r.loja)), lojasOk: ok };
    }
    return { rows: rows.filter((r) => { const a = agg([r]); return inRange(a.tmCup, f.cupMin, f.cupMax) && inRange(a.tmTC, f.tcMin, f.tcMax); }), lojasOk: null };
  }

  function periodoAnterior(de, ate) {
    const dias = Math.round((parseISO(ate) - parseISO(de)) / 864e5) + 1;
    const atePrev = addDias(de, -1); const dePrev = addDias(atePrev, -(dias - 1));
    return { de: dePrev, ate: atePrev, dias };
  }

  function bucket(iso, gran) {
    if (gran === 'dia') return iso;
    if (gran === 'mes') return iso.slice(0, 7);
    const d = parseISO(iso); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return isoDate(d);
  }
  function bucketLabel(k, gran) {
    if (gran === 'mes') return MESES[+k.slice(5, 7) - 1] + '/' + k.slice(2, 4);
    if (gran === 'dia') return fmt.dataCurta(k);
    return 'sem. ' + fmt.dataCurta(k);
  }

  // ---------- valor do cupom (faixa de – até) ----------
  const temFaixa = (f) => f.valMin != null || f.valMax != null;
  const chaveFaixa = (f) => (f.valMin ?? '') + '|' + (f.valMax ?? '');
  // Soma os cupons na faixa (e o valor deles) nas linhas loja/dia do recorte.
  function aggFaixa(rows) {
    const m = state.faixa.mapa; let n = 0, v = 0, cup = 0;
    for (const r of rows) { const x = m.get(r.loja + '|' + r.data); if (x) { n += x[0]; v += x[1]; } cup += r.cup; }
    return { n, v, cup, tm: n ? v / n : null, share: cup ? n / cup : null };
  }
  async function carregarFaixa() {
    const f = state.f, fx = state.faixa, chave = temFaixa(f) ? chaveFaixa(f) : null;
    if (fx.chave === chave) return;
    fx.chave = chave; fx.mapa = new Map(); fx.erro = null;
    if (!chave) { render(); return; }
    fx.carregando = true; render();
    try {
      const qs = new URLSearchParams(); if (f.valMin != null) qs.set('de', f.valMin); if (f.valMax != null) qs.set('ate', f.valMax);
      const r = await fetch('/api/cupons/faixa?' + qs, { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || ('HTTP ' + r.status));
      const j = await r.json();
      if (fx.chave !== chave) return; // o filtro mudou enquanto carregava
      fx.mapa = new Map(j.linhas.map((l) => [l[0] + '|' + l[1], [l[2], l[3]]]));
    } catch (e) { if (fx.chave === chave) fx.erro = e.message; }
    finally { if (fx.chave === chave) { fx.carregando = false; render(); } }
  }

  // Recorte atual: calculado uma vez por render e compartilhado pelos gráficos
  function recorte() {
    const f = state.f;
    const semData = filtrarDim(state.rows, f);
    const atual0 = filtrarData(semData, f.de, f.ate);
    const { rows: atual, lojasOk } = aplicarSpread(atual0, f);
    const pa = periodoAnterior(f.de, f.ate);
    const prev0 = filtrarData(semData, pa.de, pa.ate);
    const prev = aplicarSpread(prev0, f, lojasOk).rows;
    return { atual, prev, pa, lojasOk, lojasAntesSpread: new Set(atual0.map((r) => r.loja)).size };
  }

  // ---------- opções de filtros (cascata) ----------
  function atualizarOpcoes() {
    const f = state.f;
    const nome = (m) => state.marcasNome[m] || m;
    const base = filtrarData(state.rows, f.de, f.ate);
    const uniq = (rows, fn) => Array.from(new Set(rows.map(fn))).filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    let mudou = false;
    mudou |= ms.marca.setOptions(uniq(filtrarDim(base, f, { ignorar: 'marca' }), (r) => r.marca).map((v) => ({ v, label: nome(v) })));
    mudou |= ms.uf.setOptions(uniq(filtrarDim(base, f, { ignorar: 'uf' }), (r) => r.uf).map((v) => ({ v })));
    mudou |= ms.mun.setOptions(uniq(filtrarDim(base, f, { ignorar: 'mun' }), (r) => r.mun).map((v) => ({ v })));
    const lojas = filtrarDim(base, f, { ignorar: 'loja' });
    mudou |= ms.loja.setOptions(uniq(lojas, (r) => r.loja).map((v) => ({ v, sub: nome(state.lojaInfo.get(v)?.marca) })));
    f.marca = ms.marca.value; f.loja = ms.loja.value; f.mun = ms.mun.value; f.uf = ms.uf.value;
    return mudou;
  }

  // ---------- echarts: base ----------
  function baseOption() {
    const { th, tk } = tokens();
    return {
      textStyle: { fontFamily: th.fontes.corpo, color: tk.ink2 },
      animationDuration: 350, animationDurationUpdate: 350,
      tooltip: {
        backgroundColor: tk.card, borderColor: tk.line, borderWidth: 1, padding: [10, 12],
        textStyle: { color: tk.ink, fontFamily: th.fontes.corpo, fontSize: 13 },
        extraCssText: 'box-shadow:0 10px 30px -10px rgba(0,0,0,.35);border-radius:10px;',
      },
      grid: { left: 8, right: 20, top: 36, bottom: 6, containLabel: true },
    };
  }
  function eixoVal({ axisLabel = {}, ...extra } = {}) {
    const { tk } = tokens();
    return { type: 'value', axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: tk.muted, fontSize: 11, ...axisLabel }, splitLine: { lineStyle: { color: tk.grid, width: 1, type: 'solid' } }, ...extra };
  }
  function eixoCat(data, { axisLabel = {}, ...extra } = {}) {
    const { tk } = tokens();
    return { type: 'category', data, axisLine: { lineStyle: { color: tk.grid } }, axisTick: { show: false }, axisLabel: { color: tk.muted, fontSize: 11, ...axisLabel }, splitLine: { show: false }, ...extra };
  }
  function legenda(extra = {}) { const { tk } = tokens(); return { top: 0, right: 0, icon: 'roundRect', itemWidth: 14, itemHeight: 4, textStyle: { color: tk.ink2, fontSize: 12 }, ...extra }; }
  const marcador = (cor) => ({ symbol: 'circle', symbolSize: 8, itemStyle: { color: cor, borderColor: tokens().tk.card, borderWidth: 2 }, lineStyle: { width: 2, color: cor }, emphasis: { focus: 'none', lineStyle: { width: 2 } } });
  function tip(titulo, itens) {
    return '<div class="tip-t">' + esc(titulo) + '</div>' + itens.map((i) => '<div class="tip-r"><span class="tip-k' + (i.sq ? ' sq' : '') + '" style="background:' + esc(i.cor) + '"></span><span class="tip-v">' + esc(i.valor) + '</span><span class="tip-n">' + esc(i.nome) + '</span></div>').join('');
  }
  function chart(id) {
    if (!charts[id]) {
      const el = $('[data-chart="' + id + '"]');
      charts[id] = { el, inst: echarts.init(el, null, { renderer: 'canvas' }), tabela: null };
    }
    return charts[id];
  }
  function vazio(id, msg) {
    const c = chart(id); c.inst.clear();
    c.inst.setOption({ ...baseOption(), graphic: { type: 'text', left: 'center', top: 'middle', style: { text: msg, fill: tokens().tk.muted, fontSize: 13, fontFamily: tokens().th.fontes.corpo } } });
    c.tabela = () => ({ cols: [], rows: [] });
  }
  const medidaNome = () => (state.medida === 'tc' ? 'TM por TC' : 'TM por cupom');
  const medidaVal = (a) => (state.medida === 'tc' ? a.tmTC : a.tmCup);
  const medidaCor = () => (state.medida === 'tc' ? tokens().tk.s1 : tokens().tk.s2);

  // ---------- gráficos ----------
  function gEvolucao(rec) {
    const { tk } = tokens(); const g = state.gran;
    const grupos = groupAgg(rec.atual, (r) => bucket(r.data, g));
    const keys = Array.from(grupos.keys()).sort();
    if (!keys.length) return vazio('evolucao', 'Sem dados no recorte.');
    const labels = keys.map((k) => bucketLabel(k, g));
    const sTc = keys.map((k) => grupos.get(k).tmTC), sCup = keys.map((k) => grupos.get(k).tmCup);
    const c = chart('evolucao');
    const showSym = g !== 'dia' || keys.length <= 60;
    const endLabel = { show: true, formatter: (p) => (p.value == null ? '' : fmt.tm(p.value)), color: tk.ink, fontSize: 11, fontWeight: 600, distance: 6 };
    c.inst.setOption({
      ...baseOption(),
      legend: legenda(),
      tooltip: { ...baseOption().tooltip, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: tk.muted, width: 1 } },
        formatter: (ps) => { const k = keys[ps[0].dataIndex]; const a = grupos.get(k);
          return tip(labelPeriodo(k, g), [{ cor: tk.s1, nome: 'TM por TC', valor: fmt.tm(a.tmTC) }, { cor: tk.s2, nome: 'TM por cupom', valor: fmt.tm(a.tmCup) },
            { cor: tk.grid, nome: 'faturamento · ' + fmt.int(a.tc) + ' pessoas · ' + fmt.int(a.cup) + ' cupons', valor: fmt.moedaCompacta(a.fat) }]); } },
      grid: { left: 8, right: 76, top: 36, bottom: 6, containLabel: true },
      xAxis: eixoCat(labels, { boundaryGap: false, axisLabel: { interval: 'auto', hideOverlap: true } }),
      yAxis: eixoVal({ scale: true, axisLabel: { formatter: (v) => fmt.brl0(v) } }),
      series: [
        { name: 'TM por TC', type: 'line', data: sTc, ...marcador(tk.s1), showSymbol: showSym, connectNulls: false, endLabel, labelLayout: { moveOverlap: 'shiftY' } },
        { name: 'TM por cupom', type: 'line', data: sCup, ...marcador(tk.s2), showSymbol: showSym, connectNulls: false, endLabel, labelLayout: { moveOverlap: 'shiftY' } },
      ],
    }, true);
    c.tabela = () => ({ cols: ['Período', 'TM por TC', 'TM por cupom', 'Faturamento', 'TC', 'Cupons'], rows: keys.map((k) => { const a = grupos.get(k); return [labelPeriodo(k, g), fmt.tm(a.tmTC), fmt.tm(a.tmCup), fmt.brl0(a.fat), fmt.int(a.tc), fmt.int(a.cup)]; }), num: [1, 2, 3, 4, 5] });
  }
  function labelPeriodo(k, g) { if (g === 'dia') return fmt.dataBR(k); if (g === 'mes') return MESES[+k.slice(5, 7) - 1] + '/' + k.slice(0, 4); return 'Semana de ' + fmt.dataBR(k) + ' a ' + fmt.dataBR(addDias(k, 6)); }

  function gPorMarca(rec) {
    const { tk } = tokens();
    const marcas = new Set(rec.atual.map((r) => r.marca));
    const porMarca = marcas.size > 1;
    const grupos = porMarca ? groupAgg(rec.atual, (r) => r.marca) : groupAgg(rec.atual, (r) => r.mun);
    let itens = Array.from(grupos.entries()).map(([k, a]) => ({ k, nome: porMarca ? (state.marcasNome[k] || k) : k, a }));
    if (!porMarca) itens = itens.sort((x, y) => y.a.fat - x.a.fat).slice(0, 10);
    itens.sort((x, y) => (x.a.tmTC ?? -1) - (y.a.tmTC ?? -1));
    $('#cPorMarca .card-titulo').textContent = porMarca ? 'TM por marca' : 'TM por município';
    $('#cPorMarca .card-sub').textContent = porMarca ? 'ordenado por TM por TC' : (marcas.size ? (state.marcasNome[Array.from(marcas)[0]] || '') + ' · 10 maiores municípios por faturamento, ordenados por TM por TC' : '');
    if (!itens.length) return vazio('porMarca', 'Sem dados no recorte.');
    const c = chart('porMarca');
    const lab = { show: true, position: 'right', color: tk.ink2, fontSize: 11, formatter: (p) => fmt.tm(p.value) };
    c.inst.setOption({
      ...baseOption(), legend: legenda(),
      tooltip: { ...baseOption().tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: tk.grid, opacity: .5 } },
        formatter: (ps) => { const it = itens[ps[0].dataIndex];
          return tip(it.nome, [{ cor: tk.s1, nome: 'TM por TC', valor: fmt.tm(it.a.tmTC) }, { cor: tk.s2, nome: 'TM por cupom', valor: fmt.tm(it.a.tmCup) }, { cor: tk.grid, nome: 'faturamento · ' + it.a.lojas + ' lojas', valor: fmt.moedaCompacta(it.a.fat) }]); } },
      grid: { left: 8, right: 70, top: 36, bottom: 6, containLabel: true },
      xAxis: eixoVal({ axisLabel: { formatter: (v) => fmt.brl0(v) } }),
      yAxis: eixoCat(itens.map((i) => i.nome), { axisLabel: { color: tk.ink2, width: 140, overflow: 'truncate' } }),
      series: [
        { name: 'TM por TC', type: 'bar', data: itens.map((i) => i.a.tmTC), itemStyle: { color: tk.s1, borderRadius: [0, 4, 4, 0] }, barMaxWidth: 18, barGap: '12%', barCategoryGap: '35%', label: lab },
        { name: 'TM por cupom', type: 'bar', data: itens.map((i) => i.a.tmCup), itemStyle: { color: tk.s2, borderRadius: [0, 4, 4, 0] }, barMaxWidth: 18, label: lab },
      ],
    }, true);
    c.tabela = () => ({ cols: [porMarca ? 'Marca' : 'Município', 'TM por TC', 'TM por cupom', 'Faturamento', 'Lojas'], rows: itens.slice().reverse().map((i) => [i.nome, fmt.tm(i.a.tmTC), fmt.tm(i.a.tmCup), fmt.brl0(i.a.fat), i.a.lojas]), num: [1, 2, 3, 4] });
  }

  function gHist(rec) {
    const { tk } = tokens(); const f = state.f;
    const porLoja = groupAgg(rec.atual, (r) => r.loja);
    const vals = Array.from(porLoja.entries()).map(([l, a]) => ({ l, v: medidaVal(a) })).filter((x) => x.v != null && isFinite(x.v));
    $('#cHist .card-sub').textContent = 'quantas lojas caem em cada faixa de ' + medidaNome() + ' · faixas dentro do spread em destaque';
    if (vals.length < 2) return vazio('hist', 'Lojas insuficientes para a distribuição.');
    const min = Math.min(...vals.map((x) => x.v)), max = Math.max(...vals.map((x) => x.v));
    const nb = Math.min(14, Math.max(6, Math.round(Math.sqrt(vals.length) * 1.4)));
    const passoBruto = (max - min) / nb || 1;
    const mag = Math.pow(10, Math.floor(Math.log10(passoBruto)));
    const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= passoBruto) || passoBruto;
    const ini = Math.floor(min / passo) * passo;
    const bins = []; for (let x = ini; x <= max; x += passo) bins.push({ de: x, ate: x + passo, lojas: [] });
    for (const x of vals) { let i = Math.min(bins.length - 1, Math.floor((x.v - ini) / passo)); bins[i].lojas.push(x.l); }
    const lo = state.medida === 'tc' ? f.tcMin : f.cupMin, hi = state.medida === 'tc' ? f.tcMax : f.cupMax;
    const spreadAtivo = lo != null || hi != null;
    const dentro = (b) => !spreadAtivo || ((lo == null || b.ate > lo) && (hi == null || b.de <= hi));
    const c = chart('hist');
    const cor = medidaCor();
    c.inst.setOption({
      ...baseOption(),
      tooltip: { ...baseOption().tooltip, trigger: 'item', formatter: (p) => { const b = bins[p.dataIndex]; const nomes = b.lojas.slice(0, 8).join(', ') + (b.lojas.length > 8 ? ' e mais ' + (b.lojas.length - 8) : '');
        return tip(fmt.brl0(b.de) + ' a ' + fmt.brl0(b.ate), [{ cor: dentro(b) ? cor : tk.muted, sq: true, nome: b.lojas.length === 1 ? 'loja' : 'lojas', valor: String(b.lojas.length) }]) + (nomes ? '<div class="tip-t" style="margin-top:6px;max-width:320px;white-space:normal">' + esc(nomes) + '</div>' : ''); } },
      grid: { left: 8, right: 16, top: 24, bottom: 6, containLabel: true },
      xAxis: eixoCat(bins.map((b) => fmt.brl0(b.de)), { axisLabel: { interval: 0, rotate: bins.length > 9 ? 35 : 0 } }),
      yAxis: eixoVal({ minInterval: 1, name: 'lojas', nameTextStyle: { color: tk.muted, fontSize: 11, align: 'right' } }),
      series: [{ type: 'bar', data: bins.map((b) => ({ value: b.lojas.length, itemStyle: { color: dentro(b) ? cor : tk.grid, borderRadius: [4, 4, 0, 0] } })), barMaxWidth: 24, barCategoryGap: '20%',
        label: { show: true, position: 'top', color: tk.ink2, fontSize: 11, formatter: (p) => (p.value ? p.value : '') } }],
    }, true);
    c.tabela = () => ({ cols: ['Faixa (' + medidaNome() + ')', 'Lojas', 'No spread', 'Quais'], rows: bins.map((b) => [fmt.brl0(b.de) + ' a ' + fmt.brl0(b.ate), b.lojas.length, dentro(b) ? 'sim' : 'não', b.lojas.join(', ')]), num: [1] });
  }

  // Cupons por faixa de valor: o histograma vem do servidor (valor por cupom fica em
  // data/cupons_valor.parquet). Pedido com debounce; respostas antigas são descartadas.
  let cupValTimer = null, cupValSeq = 0, cupValCache = { chave: null, resp: null };
  function gCupVal(rec) {
    const f = state.f;
    const lojasRec = Array.from(new Set(rec.atual.map((r) => r.loja))).sort();
    const todas = lojasRec.length === state.lojaInfo.size;
    const pedido = { lojas: todas ? null : lojasRec, de: f.de, ate: f.ate };
    const chave = JSON.stringify(pedido);
    if (cupValCache.chave === chave && cupValCache.resp) { desenharCupVal(cupValCache.resp); return; }
    const seq = ++cupValSeq;
    clearTimeout(cupValTimer);
    if (!cupValCache.resp) vazio('cupVal', 'Consultando o valor dos cupons…');
    cupValTimer = setTimeout(async () => {
      try {
        const r = await fetch('/api/cupons/hist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pedido) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || ('HTTP ' + r.status));
        const resp = await r.json();
        if (seq !== cupValSeq) return;
        cupValCache = { chave, resp }; desenharCupVal(resp);
      } catch (e) { if (seq === cupValSeq) vazio('cupVal', 'Valor por cupom indisponível: ' + e.message); }
    }, 150);
  }
  function desenharCupVal(h) {
    const { tk } = tokens(); const f = state.f;
    const bins = h.bins || [];
    const sub = $('#cCupVal .card-sub');
    if (!h.total || !bins.length) { sub.textContent = 'quantidade de cupons por valor do cupom'; return vazio('cupVal', 'Sem cupons com valor no recorte.'); }
    sub.textContent = fmt.int(h.total) + ' cupons · mediana ' + fmt.tm(h.p50) + ' · 90% até ' + fmt.tm(h.p90) + ' · faixas de ' + fmt.brl0(h.passo) + (temFaixa(f) ? ' · faixa filtrada em destaque' : '');
    const lo = f.valMin, hi = f.valMax, ativo = temFaixa(f);
    const dentro = (b) => !ativo || ((lo == null || b.ate == null || b.ate > lo) && (hi == null || b.de <= hi));
    const rotulo = (b) => (b.ate == null ? '≥ ' + fmt.brl0(b.de) : fmt.brl0(b.de));
    const faixaTxt = (b) => (b.ate == null ? fmt.brl0(b.de) + ' ou mais' : fmt.brl0(b.de) + ' a ' + fmt.brl0(b.ate));
    const cor = tk.s2;
    const nDentro = bins.filter(dentro).length, maxCup = Math.max(...bins.map((x) => x.cupons));
    const c = chart('cupVal');
    c.inst.setOption({
      ...baseOption(),
      tooltip: { ...baseOption().tooltip, trigger: 'item', formatter: (p) => { const b = bins[p.dataIndex];
        return tip(faixaTxt(b), [{ cor: dentro(b) ? cor : tk.muted, sq: true, nome: 'cupons', valor: fmt.int(b.cupons) + ' (' + fmt.pct(b.cupons / h.total).replace('+', '') + ')' }, { cor: 'transparent', nome: 'valor', valor: fmt.moedaCompacta(b.valor) }, { cor: 'transparent', nome: 'TM da faixa', valor: fmt.tm(b.cupons ? b.valor / b.cupons : null) }]); } },
      grid: { left: 8, right: 16, top: 24, bottom: 6, containLabel: true },
      xAxis: eixoCat(bins.map(rotulo), { axisLabel: { interval: bins.length > 14 ? 1 : 0, rotate: bins.length > 9 ? 35 : 0 } }),
      yAxis: eixoVal({ minInterval: 1, name: 'cupons', nameTextStyle: { color: tk.muted, fontSize: 11, align: 'right' }, axisLabel: { formatter: (v) => fmt.numCompacto(v) } }),
      series: [{ type: 'bar', data: bins.map((b) => ({ value: b.cupons, itemStyle: { color: dentro(b) ? cor : tk.grid, borderRadius: [4, 4, 0, 0] } })), barMaxWidth: 24, barCategoryGap: '20%',
        label: { show: true, position: 'top', color: tk.ink2, fontSize: 10, formatter: (p) => { const b = bins[p.dataIndex]; return (ativo && dentro(b) && nDentro <= 4) || b.cupons === maxCup ? fmt.numCompacto(b.cupons) : ''; } } }],
    }, true);
    c.tabela = () => ({ cols: ['Faixa de valor', 'Cupons', '% dos cupons', 'Valor', 'TM da faixa', 'Na faixa filtrada'], rows: bins.map((b) => [faixaTxt(b), fmt.int(b.cupons), fmt.pct(b.cupons / h.total).replace('+', ''), fmt.brl0(b.valor), fmt.tm(b.cupons ? b.valor / b.cupons : null), ativo ? (dentro(b) ? 'sim' : 'não') : '—']), num: [1, 2, 3, 4] });
  }

  function gEvolMarcas(rec) {
    const { tk } = tokens(); const g = state.gran;
    const marcas = Array.from(new Set(rec.atual.map((r) => r.marca)));
    const porMarca = marcas.length > 1;
    let series, nomeSerie, corSerie;
    if (porMarca) {
      series = BRAND_SERIES_ORDER.filter((m) => marcas.includes(m)).concat(marcas.filter((m) => !BRAND_SERIES_ORDER.includes(m)));
      nomeSerie = (m) => state.marcasNome[m] || m;
      corSerie = (m, i) => (BRAND_SERIES[m] ? BRAND_SERIES[m][state.tema] : STORE_SERIES[state.tema][i % 8]);
      $('#cEvolMarcas .card-titulo').textContent = 'Evolução por marca';
      $('#cEvolMarcas .card-sub').textContent = medidaNome() + ' por ' + (g === 'dia' ? 'dia' : g === 'mes' ? 'mês' : 'semana') + ' · a cor de cada marca é fixa';
    } else {
      const porLoja = Array.from(groupAgg(rec.atual, (r) => r.loja).entries()).sort((a, b) => b[1].fat - a[1].fat);
      series = porLoja.slice(0, 8).map(([l]) => l);
      nomeSerie = (l) => l;
      corSerie = (l, i) => STORE_SERIES[state.tema][i % 8];
      $('#cEvolMarcas .card-titulo').textContent = 'Evolução por loja';
      $('#cEvolMarcas .card-sub').textContent = medidaNome() + ' · ' + (porLoja.length > 8 ? '8 maiores lojas por faturamento (clique na legenda para isolar)' : porLoja.length + ' lojas');
    }
    if (!series.length) return vazio('evolMarcas', 'Sem dados no recorte.');
    const keyFn = porMarca ? (r) => r.marca : (r) => r.loja;
    const grupos = groupAgg(rec.atual, (r) => keyFn(r) + '|' + bucket(r.data, g));
    const keys = Array.from(new Set(rec.atual.map((r) => bucket(r.data, g)))).sort();
    const labels = keys.map((k) => bucketLabel(k, g));
    const dados = series.map((s) => keys.map((k) => { const a = grupos.get(s + '|' + k); return a ? medidaVal(a) : null; }));
    const c = chart('evolMarcas');
    const showSym = g !== 'dia';
    c.inst.setOption({
      ...baseOption(),
      legend: legenda({ type: 'scroll', right: 0, left: 'auto', width: '70%' }),
      tooltip: { ...baseOption().tooltip, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: tk.muted, width: 1 } },
        formatter: (ps) => { const k = keys[ps[0].dataIndex]; const itens = ps.filter((p) => p.value != null).sort((a, b) => b.value - a.value).map((p) => ({ cor: p.color, nome: p.seriesName, valor: fmt.tm(p.value) })); return tip(labelPeriodo(k, g) + ' · ' + medidaNome(), itens); } },
      grid: { left: 8, right: 20, top: 40, bottom: 6, containLabel: true },
      xAxis: eixoCat(labels, { boundaryGap: false, axisLabel: { hideOverlap: true } }),
      yAxis: eixoVal({ scale: true, axisLabel: { formatter: (v) => fmt.brl0(v) } }),
      series: series.map((s, i) => ({ name: nomeSerie(s), type: 'line', data: dados[i], ...marcador(corSerie(s, i)), showSymbol: showSym, connectNulls: false })),
    }, true);
    c.tabela = () => ({ cols: ['Período', ...series.map(nomeSerie)], rows: keys.map((k, j) => [labelPeriodo(k, g), ...series.map((s, i) => fmt.tm(dados[i][j]))]), num: series.map((_, i) => i + 1) });
  }

  function gRanking(rec) {
    const { tk } = tokens();
    const porLoja = Array.from(groupAgg(rec.atual, (r) => r.loja).entries()).map(([l, a]) => ({ l, a, v: medidaVal(a) })).filter((x) => x.v != null);
    porLoja.sort((a, b) => b.v - a.v);
    let itens = porLoja;
    if (state.rankMode === 'top') itens = porLoja.slice(0, 20); else if (state.rankMode === 'bottom') itens = porLoja.slice(-20);
    $('#cRanking .card-sub').textContent = medidaNome() + ' por loja no período · ' + (state.rankMode === 'all' ? porLoja.length + ' lojas' : (state.rankMode === 'top' ? '20 maiores' : '20 menores') + ' de ' + porLoja.length);
    const c = chart('ranking');
    if (!itens.length) { c.el.style.height = '200px'; c.inst.resize(); return vazio('ranking', 'Sem dados no recorte.'); }
    const asc = itens.slice().reverse();
    c.el.style.height = Math.max(200, asc.length * 26 + 50) + 'px'; c.inst.resize();
    const cor = medidaCor();
    const marcaDe = (l) => state.lojaInfo.get(l)?.marca;
    const multiMarca = new Set(asc.map((x) => marcaDe(x.l))).size > 1;
    c.inst.setOption({
      ...baseOption(),
      tooltip: { ...baseOption().tooltip, trigger: 'item', formatter: (p) => { const it = asc[p.dataIndex]; return tip(it.l + ' · ' + (state.marcasNome[marcaDe(it.l)] || ''), [{ cor: tk.s1, nome: 'TM por TC', valor: fmt.tm(it.a.tmTC) }, { cor: tk.s2, nome: 'TM por cupom', valor: fmt.tm(it.a.tmCup) }, { cor: tk.grid, nome: 'faturamento · ' + it.a.dias + ' dias', valor: fmt.moedaCompacta(it.a.fat) }]); } },
      grid: { left: 8, right: 80, top: 8, bottom: 6, containLabel: true },
      xAxis: eixoVal({ axisLabel: { formatter: (v) => fmt.brl0(v) }, position: 'top' }),
      yAxis: eixoCat(asc.map((x) => x.l), { axisLabel: { color: tk.ink2, width: 190, overflow: 'truncate', fontSize: 12 } }),
      series: [{ type: 'bar', data: asc.map((x) => ({ value: x.v, itemStyle: { color: multiMarca && BRAND_SERIES[marcaDe(x.l)] ? BRAND_SERIES[marcaDe(x.l)][state.tema] : cor, borderRadius: [0, 4, 4, 0] } })), barMaxWidth: 18, barCategoryGap: '30%',
        label: { show: true, position: 'right', color: tk.ink2, fontSize: 11, formatter: (p) => fmt.tm(p.value) } }],
    }, true);
    c.tabela = () => ({ cols: ['#', 'Loja', 'Marca', medidaNome(), 'TM por TC', 'TM por cupom', 'Faturamento'], rows: itens.map((x, i) => [porLoja.indexOf(x) + 1, x.l, state.marcasNome[marcaDe(x.l)] || '', fmt.tm(x.v), fmt.tm(x.a.tmTC), fmt.tm(x.a.tmCup), fmt.brl0(x.a.fat)]), num: [0, 3, 4, 5, 6] });
  }

  // ---------- KPIs ----------
  function delta(cur, prev) { if (cur == null || prev == null || !prev) return null; return cur / prev - 1; }
  function renderDelta(el, d, { upGood = true, label = 'vs. período anterior' } = {}) {
    el.textContent = '';
    if (d == null) { el.textContent = 'sem base de comparação'; return; }
    const span = document.createElement('span'); const up = d >= 0;
    span.className = (up === upGood) ? 'up' : 'down'; span.textContent = (up ? '▲ ' : '▼ ') + fmt.pct(d);
    el.append(span, ' ' + label);
  }
  function sparkline(svg, vals, cor) {
    svg.textContent = ''; const v = vals.filter((x) => x != null); if (v.length < 2) return;
    const min = Math.min(...v), max = Math.max(...v), W = 120, H = 32, pad = 3;
    const pts = vals.map((y, i) => y == null ? null : [pad + (i * (W - 2 * pad)) / (vals.length - 1), max === min ? H / 2 : H - pad - ((y - min) / (max - min)) * (H - 2 * pad)]).filter(Boolean);
    const ns = 'http://www.w3.org/2000/svg';
    const area = document.createElementNS(ns, 'polygon'); area.setAttribute('class', 'spark-area'); area.setAttribute('fill', cor);
    area.setAttribute('points', [pts[0][0] + ',' + (H - 1), ...pts.map((p) => p.join(',')), pts[pts.length - 1][0] + ',' + (H - 1)].join(' '));
    const pl = document.createElementNS(ns, 'polyline'); pl.setAttribute('points', pts.map((p) => p.join(',')).join(' ')); pl.setAttribute('stroke', cor);
    const last = pts[pts.length - 1]; const dot = document.createElementNS(ns, 'circle'); dot.setAttribute('cx', last[0]); dot.setAttribute('cy', last[1]); dot.setAttribute('r', 3); dot.setAttribute('fill', cor); dot.setAttribute('stroke', tokens().tk.card);
    svg.append(area, pl, dot);
  }
  function renderKpis(rec) {
    const a = agg(rec.atual), p = agg(rec.prev); const { tk } = tokens();
    const set = (id, valor) => { $('#' + id + ' .tile-valor').textContent = valor; };
    set('kTmTc', fmt.tm(a.tmTC)); renderDelta($('#kTmTc .tile-delta'), delta(a.tmTC, p.tmTC));
    set('kTmCup', fmt.tm(a.tmCup)); renderDelta($('#kTmCup .tile-delta'), delta(a.tmCup, p.tmCup));
    set('kFat', fmt.moedaCompacta(a.fat)); renderDelta($('#kFat .tile-delta'), delta(a.fat, p.fat));
    set('kTc', fmt.numCompacto(a.tc)); renderDelta($('#kTc .tile-delta'), delta(a.tc, p.tc));
    set('kCup', fmt.numCompacto(a.cup)); renderDelta($('#kCup .tile-delta'), delta(a.cup, p.cup));
    set('kLojas', fmt.int(a.lojas));
    const dl = $('#kLojas .tile-delta'); dl.textContent = temSpread(state.f) && state.f.spreadPor === 'loja' ? 'de ' + rec.lojasAntesSpread + ' antes do spread' : (a.dias + ' dias com venda');
    // sparkline: últimas 12 semanas do recorte
    const sem = groupAgg(rec.atual, (r) => bucket(r.data, 'semana')); const ks = Array.from(sem.keys()).sort().slice(-12);
    sparkline($('#kTmTc .tile-spark'), ks.map((k) => sem.get(k).tmTC), tk.s1);
    sparkline($('#kTmCup .tile-spark'), ks.map((k) => sem.get(k).tmCup), tk.s2);
    renderKpiFaixa(rec);
  }
  const faixaLabel = (f) => (f.valMin != null ? fmt.brl0(f.valMin) : 'R$ 0') + ' – ' + (f.valMax != null ? fmt.brl0(f.valMax) : '…');
  function renderKpiFaixa(rec) {
    const f = state.f, fx = state.faixa;
    const def = $('#kFaixaDef'), val = $('#kFaixa .tile-valor'), dl = $('#kFaixa .tile-delta'), sub = $('#kFaixaSub');
    if (!temFaixa(f)) { def.textContent = 'informe o valor do cupom (de – até)'; val.textContent = '—'; dl.textContent = ''; sub.textContent = ''; return; }
    def.textContent = 'valor do cupom ' + faixaLabel(f);
    if (fx.carregando) { val.textContent = '…'; dl.textContent = 'consultando o servidor'; sub.textContent = ''; return; }
    if (fx.erro) { val.textContent = '—'; dl.textContent = fx.erro; sub.textContent = ''; return; }
    const a = aggFaixa(rec.atual), p = aggFaixa(rec.prev);
    val.textContent = fmt.numCompacto(a.n);
    renderDelta(dl, delta(a.n, p.n));
    sub.textContent = (a.share != null ? fmt.pct(a.share).replace('+', '') + ' dos cupons' : '') + (a.n ? ' · ' + fmt.moedaCompacta(a.v) + ' · TM ' + fmt.tm(a.tm) : '');
  }

  // ---------- tabela de lojas ----------
  let tabRows = [];
  function renderTabela(rec) {
    const cur = groupAgg(rec.atual, (r) => r.loja), prev = groupAgg(rec.prev, (r) => r.loja);
    const comFaixa = temFaixa(state.f) && !state.faixa.carregando && !state.faixa.erro;
    const porLojaRows = new Map(); for (const r of rec.atual) { let a = porLojaRows.get(r.loja); if (!a) { a = []; porLojaRows.set(r.loja, a); } a.push(r); }
    tabRows = Array.from(cur.entries()).map(([l, a]) => { const p = prev.get(l); const info = state.lojaInfo.get(l) || {};
      const fx = comFaixa ? aggFaixa(porLojaRows.get(l) || []) : null;
      return { loja: l, marca: state.marcasNome[info.marca] || info.marca || '', mun: info.mun || '', uf: info.uf || '', dias: a.dias, fat: a.fat, tc: a.tc, cup: a.cup, tmTC: a.tmTC, tmCup: a.tmCup, dTC: delta(a.tmTC, p?.tmTC), dCup: delta(a.tmCup, p?.tmCup),
        cupF: fx ? fx.n : null, pctF: fx ? fx.share : null, tmF: fx ? fx.tm : null }; });
    desenharTabela();
  }
  const COLS_BASE = [
    { k: 'marca', t: 'Marca' }, { k: 'loja', t: 'Loja' }, { k: 'mun', t: 'Município' }, { k: 'uf', t: 'UF' },
    { k: 'dias', t: 'Dias', num: true, f: fmt.int }, { k: 'fat', t: 'Faturamento', num: true, f: fmt.brl0 }, { k: 'tc', t: 'TC', num: true, f: fmt.int }, { k: 'cup', t: 'Cupons', num: true, f: fmt.int },
    { k: 'tmTC', t: 'TM por TC', num: true, f: fmt.tm }, { k: 'dTC', t: 'Δ TM TC', num: true, f: fmt.pct, delta: true }, { k: 'tmCup', t: 'TM por cupom', num: true, f: fmt.tm }, { k: 'dCup', t: 'Δ TM cupom', num: true, f: fmt.pct, delta: true },
  ];
  const COLS_FAIXA = [
    { k: 'cupF', t: 'Cupons na faixa', num: true, f: fmt.int }, { k: 'pctF', t: '% na faixa', num: true, f: (v) => (v == null ? '—' : fmt.pct(v).replace('+', '')) }, { k: 'tmF', t: 'TM na faixa', num: true, f: fmt.tm },
  ];
  let COLS = COLS_BASE;
  function desenharTabela() {
    COLS = temFaixa(state.f) ? COLS_BASE.concat(COLS_FAIXA) : COLS_BASE;
    const { col, dir } = state.tabSort; const q = state.tabBusca.toLowerCase();
    const rows = tabRows.filter((r) => !q || r.loja.toLowerCase().includes(q) || r.mun.toLowerCase().includes(q) || r.marca.toLowerCase().includes(q))
      .sort((a, b) => { const x = a[col], y = b[col]; if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR')) * dir; });
    const thead = $('#tabLojas thead'); thead.textContent = '';
    const trh = document.createElement('tr');
    for (const c of COLS) { const th = document.createElement('th'); th.textContent = c.t + (c.k === col ? (dir > 0 ? ' ▲' : ' ▼') : ''); if (c.num) th.classList.add('num'); if (c.k === col) th.classList.add('sorted'); th.addEventListener('click', () => { state.tabSort = { col: c.k, dir: c.k === col ? -dir : (c.num ? -1 : 1) }; desenharTabela(); }); trh.appendChild(th); }
    thead.appendChild(trh);
    const tbody = $('#tabLojas tbody'); tbody.textContent = '';
    const frag = document.createDocumentFragment();
    for (const r of rows) {
      const tr = document.createElement('tr');
      for (const c of COLS) {
        const td = document.createElement('td'); const v = r[c.k];
        if (c.num) td.classList.add('num');
        if (c.k === 'marca') { const info = state.lojaInfo.get(r.loja); const dot = document.createElement('span'); dot.className = 'marca-dot'; dot.style.background = (BRAND_SERIES[info?.marca] || {})[state.tema] || 'transparent'; td.append(dot, v); }
        else if (c.delta) { if (v == null) td.textContent = '—'; else { const s = document.createElement('span'); s.className = v >= 0 ? 'up' : 'down'; s.textContent = (v >= 0 ? '▲ ' : '▼ ') + fmt.pct(v); td.appendChild(s); } }
        else td.textContent = v == null ? '—' : (c.f ? c.f(v) : v);
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    tbody.appendChild(frag);
    $('#cTabela .card-titulo').textContent = 'Lojas no recorte (' + rows.length + ')';
  }
  function exportarCsv() {
    const linhas = [COLS.map((c) => c.t).join(';')];
    for (const r of tabRows) linhas.push(COLS.map((c) => { const v = r[c.k]; if (v == null) return ''; if (typeof v === 'number') return (c.delta ? (v * 100).toFixed(2) : v.toFixed(2)).replace('.', ','); return '"' + String(v).replace(/"/g, '""') + '"'; }).join(';'));
    const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'ticket_medio_lojas_' + state.f.de + '_' + state.f.ate + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------- vista em tabela dos gráficos ----------
  function toggleTabela(btn) {
    const id = btn.dataset.tab; const card = btn.closest('.card'); const view = $('.tabela-view', card); const ch = chart(id);
    const abrir = view.hidden;
    if (abrir) { const t = ch.tabela ? ch.tabela() : { cols: [], rows: [] }; renderTabelaView(view, t); }
    view.hidden = !abrir; ch.el.style.display = abrir ? 'none' : ''; btn.classList.toggle('ativo', abrir); btn.textContent = abrir ? 'Gráfico' : 'Tabela';
    if (!abrir) ch.inst.resize();
  }
  function renderTabelaView(view, t) {
    view.textContent = ''; const table = document.createElement('table'); const num = new Set(t.num || []);
    const thead = document.createElement('thead'); const tr = document.createElement('tr');
    t.cols.forEach((c, i) => { const th = document.createElement('th'); th.textContent = c; if (num.has(i)) th.classList.add('num'); tr.appendChild(th); }); thead.appendChild(tr);
    const tbody = document.createElement('tbody');
    for (const r of t.rows) { const trr = document.createElement('tr'); r.forEach((v, i) => { const td = document.createElement('td'); td.textContent = v; if (num.has(i)) td.classList.add('num'); trr.appendChild(td); }); tbody.appendChild(trr); }
    table.append(thead, tbody); view.appendChild(table);
  }

  // ---------- render geral ----------
  function resumo(rec) {
    const f = state.f; const partes = [];
    partes.push('<b>' + esc(fmt.dataBR(f.de)) + '</b> a <b>' + esc(fmt.dataBR(f.ate)) + '</b> (' + rec.pa.dias + ' dias; anterior: ' + esc(fmt.dataBR(rec.pa.de)) + ' a ' + esc(fmt.dataBR(rec.pa.ate)) + ')');
    const nome = (m) => state.marcasNome[m] || m;
    if (f.marca) partes.push('marca: <b>' + esc(Array.from(f.marca).map(nome).join(', ')) + '</b>');
    if (f.loja) partes.push('lojas: <b>' + f.loja.size + '</b>');
    if (f.mun) partes.push('município: <b>' + esc(Array.from(f.mun).join(', ')) + '</b>');
    if (f.uf) partes.push('UF: <b>' + esc(Array.from(f.uf).join(', ')) + '</b>');
    if (f.cupMin != null || f.cupMax != null) partes.push('TM por cupom <b>' + esc(f.cupMin != null ? fmt.brl0(f.cupMin) : '…') + ' – ' + esc(f.cupMax != null ? fmt.brl0(f.cupMax) : '…') + '</b>');
    if (f.tcMin != null || f.tcMax != null) partes.push('TM por TC <b>' + esc(f.tcMin != null ? fmt.brl0(f.tcMin) : '…') + ' – ' + esc(f.tcMax != null ? fmt.brl0(f.tcMax) : '…') + '</b>');
    if (temSpread(f)) partes.push('spread por <b>' + (f.spreadPor === 'loja' ? 'loja' : 'dia') + '</b>');
    if (temFaixa(f)) partes.push('valor do cupom <b>' + esc(faixaLabel(f)) + '</b> (conta os cupons na faixa; não restringe os demais indicadores)');
    $('#resumoFiltro').innerHTML = partes.join(' · ');
  }
  let renderPendente = null;
  function render() {
    if (renderPendente) return; renderPendente = requestAnimationFrame(() => { renderPendente = null; renderAgora(); });
  }
  function renderAgora() {
    const novaMarca = marcaAtiva();
    if (novaMarca !== state.marca) { state.marca = novaMarca; aplicarTema(); }
    const rec = recorte();
    resumo(rec); renderKpis(rec);
    gEvolucao(rec); gPorMarca(rec); gHist(rec); gEvolMarcas(rec); gRanking(rec); renderTabela(rec); gCupVal(rec);
    $$('.btn-tab.ativo').forEach((b) => { const card = b.closest('.card'); const ch = chart(b.dataset.tab); renderTabelaView($('.tabela-view', card), ch.tabela ? ch.tabela() : { cols: [], rows: [] }); });
  }
  function onFiltroDim() { atualizarOpcoes(); render(); }

  // ---------- carga de dados ----------
  function carregar(d) {
    state.dados = d; state.marcasNome = d.marcas || {};
    state.rows = d.linhas.map((l) => ({ loja: l[0], data: l[1], marca: l[2], mun: l[3], uf: l[4], fat: l[5], tc: l[6], cup: l[7] }));
    state.lojaInfo = new Map();
    for (const r of state.rows) if (!state.lojaInfo.has(r.loja)) state.lojaInfo.set(r.loja, { marca: r.marca, mun: r.mun, uf: r.uf });
    const datas = state.rows.map((r) => r.data); const minD = d.data_inicio || datas.reduce((a, b) => (a < b ? a : b)); const maxD = datas.reduce((a, b) => (a > b ? a : b));
    state.dataMin = minD; state.dataMax = maxD;
    const de = $('#fDe'), ate = $('#fAte'); de.min = minD; de.max = maxD; ate.min = minD; ate.max = maxD;
    if (!state.f.de) { state.f.de = minD; state.f.ate = maxD; de.value = minD; ate.value = maxD; }
    $('#atualizadoEm').textContent = 'Dados atualizados em ' + (d.atualizado_em || '—') + ' · até ' + fmt.dataBR(maxD);
    const av = d.avisos || {}; const avisos = [];
    if (av.lojas_sem_cupons?.length) avisos.push(av.lojas_sem_cupons.length + ' loja(s) sem cupons no período (TM por cupom indisponível): ' + av.lojas_sem_cupons.join(', '));
    if (av.lojas_sem_faturamento?.length) avisos.push(av.lojas_sem_faturamento.length + ' loja(s) só com cupons: ' + av.lojas_sem_faturamento.join(', '));
    if (av.lojas_sem_tc_pag?.length) avisos.push(av.lojas_sem_tc_pag.length + ' loja(s) sem TC P/ PAG (TC só das vendas): ' + av.lojas_sem_tc_pag.join(', '));
    if (av.lojas_sem_valor_cupom?.length) avisos.push(av.lojas_sem_valor_cupom.length + ' loja(s) sem valor por cupom (ficam fora do filtro de valor do cupom): ' + av.lojas_sem_valor_cupom.join(', '));
    cupValCache = { chave: null, resp: null }; state.faixa.chave = undefined; carregarFaixa();
    $('#rodapeInfo').textContent = 'Dados a partir de ' + fmt.dataBR(minD) + ' · mesmas queries e regras do Panorama do ERP · TC = clientes (o maior entre o TC das vendas e a TC P/ PAG, por loja e dia) · TM por TC = faturamento ÷ clientes · TM por cupom = faturamento ÷ comandas.' + (avisos.length ? ' · ' + avisos.join(' · ') : '');
    atualizarOpcoes(); render();
  }
  async function buscarDados(silencioso) {
    const ov = $('#overlay');
    if (!silencioso) { ov.hidden = false; $('#overlayMsg').textContent = 'Carregando dados…'; }
    try {
      const r = await fetch('/api/dados', { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || ('HTTP ' + r.status));
      carregar(await r.json()); ov.hidden = true;
    } catch (e) {
      if (silencioso) return;
      $('#overlayMsg').textContent = 'Não foi possível carregar os dados: ' + e.message + '. Rode "python extract.py" ou clique em Atualizar dados.'; $('.spinner', ov).style.display = 'none';
    }
  }
  // Os dados são republicados periodicamente (extração agendada): a cada 5 min confere
  // /api/status e, se "atualizado_em" mudou, recarrega sem piscar a tela.
  async function vigiarAtualizacao() {
    try {
      const s = await statusColeta();
      if (!s.rodando && s.atualizado_em && state.dados && s.atualizado_em !== state.dados.atualizado_em) await buscarDados(true);
    } catch (_) { /* servidor fora: tenta de novo no próximo ciclo */ }
  }
  setInterval(vigiarAtualizacao, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) vigiarAtualizacao(); });
  // ---------- atualização dos dados (coletor no servidor) ----------
  // O botão só pede ao servidor (POST /api/atualizar); quem roda as consultas é o
  // coletor extract.py dentro do próprio processo do servidor. O front acompanha
  // o progresso por /api/status e recarrega os dados ao final.
  const fmtTempo = (s) => { if (s == null) return ''; const m = Math.floor(s / 60), r = s % 60; return (m ? m + ' min ' : '') + String(r).padStart(m ? 2 : 1, '0') + ' s'; };
  let acompanhando = false;
  function mostrarColeta(s, estado) {
    const box = $('#coleta'); box.hidden = false; box.classList.remove('ok', 'erro');
    const pct = s.total ? Math.round(100 * (s.feito || 0) / s.total) : 0;
    $('#coletaBarraFill').style.width = (estado === 'ok' ? 100 : pct) + '%';
    $('#coletaBarra').setAttribute('aria-valuenow', estado === 'ok' ? 100 : pct);
    $('#coletaMsg').textContent = s.mensagem || (s.rodando ? 'Aguardando o coletor…' : '');
    $('#coletaTempo').textContent = s.decorrido_s != null ? fmtTempo(s.decorrido_s) : '';
    $('#coletaLog').textContent = (s.log || []).join('\n');
    const log = $('#coletaLog'); if (!log.hidden) log.scrollTop = log.scrollHeight;
    $('#coletaFechar').hidden = !estado;
    if (estado === 'ok') { box.classList.add('ok'); $('#coletaTitulo').textContent = 'Dados atualizados'; $('#coletaMsg').textContent = s.mensagem || ''; }
    else if (estado === 'erro') { box.classList.add('erro'); $('#coletaTitulo').textContent = 'Falha na atualização'; $('#coletaMsg').textContent = s.ultimo_erro || 'erro desconhecido'; $('#coletaLog').hidden = false; $('#coletaLogBtn').setAttribute('aria-expanded', 'true'); $('#coletaLogBtn').textContent = 'Ocultar log'; }
    else $('#coletaTitulo').textContent = 'Atualizando dados' + (s.total ? ' · ' + (s.feito || 0) + '/' + s.total + ' etapas' : '') + '…';
  }
  async function statusColeta() { return (await fetch('/api/status', { cache: 'no-store' })).json(); }
  async function acompanharColeta() {
    if (acompanhando) return; acompanhando = true;
    const btn = $('#btnAtualizar'); btn.disabled = true;
    try {
      for (;;) {
        const s = await statusColeta();
        if (!s.rodando) {
          if (s.ultimo_erro) { mostrarColeta(s, 'erro'); break; }
          mostrarColeta(s, 'ok'); await buscarDados(); break;
        }
        mostrarColeta(s); btn.textContent = '↻ Atualizando… ' + (s.total ? Math.round(100 * (s.feito || 0) / s.total) + '%' : '');
        await new Promise((res) => setTimeout(res, 2000));
      }
    } catch (e) { mostrarColeta({ ultimo_erro: e.message, log: [] }, 'erro'); }
    finally { acompanhando = false; btn.disabled = false; btn.textContent = '↻ Atualizar dados'; }
  }
  async function atualizarDados() {
    const btn = $('#btnAtualizar'); btn.disabled = true; btn.textContent = '↻ Solicitando…';
    try {
      const r = await fetch('/api/atualizar', { method: 'POST' }); const j = await r.json().catch(() => ({}));
      if (!r.ok && r.status !== 409) throw new Error(j.msg || j.detail || ('HTTP ' + r.status));
      mostrarColeta({ rodando: true, mensagem: r.status === 409 ? 'Já havia uma atualização em andamento; acompanhando.' : 'Pedido enviado ao coletor do servidor.', log: [] });
      await acompanharColeta();
    } catch (e) { mostrarColeta({ ultimo_erro: e.message, log: [] }, 'erro'); btn.disabled = false; btn.textContent = '↻ Atualizar dados'; }
  }
  // Se a página abrir com uma coleta já em andamento no servidor, retoma o acompanhamento.
  // Na publicação (Vercel) a coleta não existe: o botão fica desativado com a explicação.
  async function checarPublicado() {
    try {
      const s = await statusColeta();
      if (s.publicado) { const b = $('#btnAtualizar'); b.disabled = true; b.title = 'Versão publicada: os dados são atualizados automaticamente pela extração agendada na máquina interna (publicar.py). A tela recarrega sozinha quando há dados novos.'; }
    } catch (e) { /* sem status, segue normal */ }
  }
  async function retomarColeta() { try { const s = await statusColeta(); if (s.rodando) { mostrarColeta(s); acompanharColeta(); } } catch (_) { /* servidor fora */ } }

  // ---------- eventos ----------
  function initEventos() {
    ms.marca = new MultiSelect($('#fMarca'), { onChange: onFiltroDim });
    ms.loja = new MultiSelect($('#fLoja'), { onChange: onFiltroDim });
    ms.mun = new MultiSelect($('#fMun'), { onChange: onFiltroDim, placeholder: 'Todos' });
    ms.uf = new MultiSelect($('#fUf'), { onChange: onFiltroDim, placeholder: 'Todas' });

    const de = $('#fDe'), ate = $('#fAte');
    const onData = () => { if (!de.value || !ate.value) return; if (de.value > ate.value) [de.value, ate.value] = [ate.value, de.value]; state.f.de = de.value; state.f.ate = ate.value; $('#fPreset').value = ''; onFiltroDim(); };
    de.addEventListener('change', onData); ate.addEventListener('change', onData);
    $('#fPreset').addEventListener('change', (e) => {
      const v = e.target.value; if (!v) return; const max = state.dataMax, min = state.dataMin; let d1, d2 = max;
      if (v === 'ano') d1 = min;
      else if (v === 'mes') d1 = max.slice(0, 8) + '01';
      else if (v === 'mes-1') { const m = parseISO(max.slice(0, 8) + '01'); m.setDate(0); d2 = isoDate(m); d1 = d2.slice(0, 8) + '01'; }
      else d1 = addDias(max, -(+v - 1));
      if (d1 < min) d1 = min; de.value = d1; ate.value = d2; state.f.de = d1; state.f.ate = d2; onFiltroDim();
    });
    const num = (id) => { const v = $('#' + id).value; return v === '' ? null : +v; };
    for (const id of ['fCupMin', 'fCupMax', 'fTcMin', 'fTcMax']) $('#' + id).addEventListener('change', () => { state.f.cupMin = num('fCupMin'); state.f.cupMax = num('fCupMax'); state.f.tcMin = num('fTcMin'); state.f.tcMax = num('fTcMax'); render(); });
    for (const id of ['fValMin', 'fValMax']) $('#' + id).addEventListener('change', () => { state.f.valMin = num('fValMin'); state.f.valMax = num('fValMax'); if (state.f.valMin != null && state.f.valMax != null && state.f.valMin > state.f.valMax) { [state.f.valMin, state.f.valMax] = [state.f.valMax, state.f.valMin]; $('#fValMin').value = state.f.valMin; $('#fValMax').value = state.f.valMax; } carregarFaixa(); });
    const seg = (id, cb) => $('#' + id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', e.currentTarget).forEach((x) => x.classList.toggle('ativo', x === b)); cb(b.dataset.v); });
    seg('fSpreadPor', (v) => { state.f.spreadPor = v; render(); });
    seg('gran', (v) => { state.gran = v; render(); });
    seg('medida', (v) => { state.medida = v; render(); });
    seg('rankMode', (v) => { state.rankMode = v; render(); });
    $('#btnLimpar').addEventListener('click', () => {
      Object.values(ms).forEach((m) => m.clear());
      for (const id of ['fCupMin', 'fCupMax', 'fTcMin', 'fTcMax', 'fValMin', 'fValMax']) $('#' + id).value = '';
      Object.assign(state.f, { marca: null, loja: null, mun: null, uf: null, cupMin: null, cupMax: null, tcMin: null, tcMax: null, valMin: null, valMax: null, de: state.dataMin, ate: state.dataMax });
      carregarFaixa();
      de.value = state.dataMin; ate.value = state.dataMax; $('#fPreset').value = '';
      onFiltroDim();
    });
    $('#btnTema').addEventListener('click', () => { state.tema = state.tema === 'dark' ? 'light' : 'dark'; localStorage.setItem('tm_tema', state.tema); aplicarTema(); render(); });
    $('#btnAtualizar').addEventListener('click', atualizarDados);
    $('#btnSair').addEventListener('click', sair);
    $('#coletaLogBtn').addEventListener('click', (e) => { const log = $('#coletaLog'); log.hidden = !log.hidden; e.currentTarget.setAttribute('aria-expanded', String(!log.hidden)); e.currentTarget.textContent = log.hidden ? 'Ver log' : 'Ocultar log'; if (!log.hidden) log.scrollTop = log.scrollHeight; });
    $('#coletaFechar').addEventListener('click', () => { $('#coleta').hidden = true; });
    $$('.btn-tab[data-tab]').forEach((b) => b.addEventListener('click', () => toggleTabela(b)));
    $('#tabBusca').addEventListener('input', (e) => { state.tabBusca = e.target.value; desenharTabela(); });
    $('#btnCsv').addEventListener('click', exportarCsv);
    const ro = new ResizeObserver(() => Object.values(charts).forEach((c) => c.inst.resize()));
    $$('.card').forEach((c) => ro.observe(c));
  }

  aplicarTema();
  initEventos();
  buscarDados();
  retomarColeta();
  checarPublicado();
})();
