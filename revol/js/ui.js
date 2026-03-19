/**
 * РЕВОЛЮЦИЯ — UI Manager
 * Handles all DOM updates, panels, toasts, and screen navigation
 */

const UI = (() => {
  'use strict';

  let toastContainer = null;
  let journalEntries = [];
  let logEntries = [];

  function init() {
    // Create toast container (guard against duplicates on load)
    if (!document.getElementById('toast-container')) {
      toastContainer = document.createElement('div');
      toastContainer.id = 'toast-container';
      document.body.appendChild(toastContainer);
    } else {
      toastContainer = document.getElementById('toast-container');
    }

    // Create gov spirits container (guard duplicates)
    if (!document.getElementById('gov-spirits')) {
      const spiritsDiv = document.createElement('div');
      spiritsDiv.className = 'gov-spirits';
      spiritsDiv.id = 'gov-spirits';
      document.getElementById('game-screen').appendChild(spiritsDiv);
    }
  }

  // ---- Screen navigation ----
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const target = document.getElementById(id);
    if (target) target.classList.add('active');
  }

  function showDifficultyScreen() {
    Audio.resume();
    showScreen('difficulty-screen');
  }

  function startGame(difficulty) {
    showScreen('game-screen');
    Audio.resume();
    setTimeout(() => {
      Audio.startMusic();
      Game.init(difficulty);
    }, 300);
  }

  function loadGame() {
    const saved = localStorage.getItem('revol_save');
    if (saved) {
      try {
        const data = JSON.parse(saved);
        showScreen('game-screen');
        Audio.resume();
        setTimeout(() => {
          Audio.startMusic();
          Game.loadState(data);
        }, 300);
        showToast('Игра загружена', 'good');
      } catch(e) {
        showToast('Ошибка загрузки сохранения', 'bad');
      }
    } else {
      showToast('Сохранение не найдено', 'info');
    }
  }

  // ---- Resource display ----
  function updateResourceDisplay() {
    const r = Game.state.resources;

    setValue('val-support', Math.round(r.support));
    setValue('val-morale', Math.round(r.morale));
    setValue('val-military', Math.round(r.military));
    setValue('val-industry', Math.round(r.industry));
    setValue('val-international', Math.round(r.international));

    setBar('bar-support', r.support, 100);
    setBar('bar-morale', r.morale, 100);
    setBar('bar-military', r.military, 1000, 300);
    setBar('bar-industry', r.industry, 100);
    setBar('bar-international', r.international, 100);

    // Warning states
    setWarning('res-support', r.support, 20, 35);
    setWarning('res-morale', r.morale, 20, 35);
    setWarning('res-military', r.military, 30, 60);
    setWarning('res-industry', r.industry, 15, 25);
    setWarning('res-international', r.international, 15, 25);
  }

  function setValue(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function setBar(id, val, max, visMax) {
    const el = document.getElementById(id);
    if (!el) return;
    const pct = Math.min(100, (val / (visMax || max)) * 100);
    el.style.width = pct + '%';
  }

  function setWarning(id, val, dangerThresh, warningThresh) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('warning', 'danger');
    if (val <= dangerThresh) el.classList.add('danger');
    else if (val <= warningThresh) el.classList.add('warning');
  }

  function flashResource(key, delta) {
    const map = {
      support: 'res-support', morale: 'res-morale',
      military: 'res-military', industry: 'res-industry',
      international: 'res-international'
    };
    const el = document.getElementById(map[key]);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 600);
  }

  // ---- Date display ----
  function updateDate(date) {
    const months = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                    'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    const d = document.getElementById('game-date');
    if (d) d.textContent = `${date.day} ${months[date.month]} ${date.year}`;
  }

  // ---- Speed buttons ----
  function updateSpeedDisplay(speed) {
    document.querySelectorAll('.sp-btn').forEach((btn, i) => {
      btn.classList.toggle('active', i === speed);
    });
  }

  // ---- Events list (left panel) ----
  function addEventToList(ev) {
    const list = document.getElementById('events-list');
    if (!list) return;

    const item = document.createElement('div');
    item.className = 'event-item';
    item.innerHTML = `
      <div class="ev-cat">${ev.catLabel}</div>
      <div class="ev-title">${ev.title}</div>
    `;
    item.addEventListener('click', () => {
      if (Game.state.activeEvent && Game.state.activeEvent.id === ev.id) {
        EventSystem.triggerEvent(ev);
      }
    });
    list.insertBefore(item, list.firstChild);

    // Keep only last 5
    while (list.children.length > 5) list.removeChild(list.lastChild);
  }

  // ---- Active effects display ----
  function updateActiveEffects(effects) {
    const container = document.getElementById('active-effects');
    if (!container) return;
    container.innerHTML = '';
    effects.forEach(eff => {
      const div = document.createElement('div');
      div.className = 'effect-item ' + (eff.positive ? 'positive' : 'negative');
      div.textContent = `${eff.name} (${eff.remaining}т)`;
      container.appendChild(div);
    });
  }

  // ---- Journal / Log ----
  function addJournalEntry(eventTitle, choiceLabel, effects, category) {
    const date = Game.state.date;
    const months = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                    'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    const dateStr = `${date.day} ${months[date.month]}.${date.year}`;

    journalEntries.unshift({ dateStr, eventTitle, choiceLabel, effects, category });

    // Build a summary
    const effSummary = Object.entries(effects || {})
      .filter(([k]) => k !== 'provinceControl')
      .map(([k, v]) => `${v > 0 ? '+' : ''}${v} ${k}`)
      .join(', ');

    addLog(`[${dateStr}] ${eventTitle}: "${choiceLabel}"${effSummary ? ' → ' + effSummary : ''}`, 'event');
  }

  function addLog(message, type = '') {
    const log = document.getElementById('journal-log');
    if (!log) return;

    const entry = document.createElement('div');
    entry.className = 'log-entry' + (type ? ' log-' + type : '');
    const date = Game.state ? Game.state.date : { day: 1, month: 0, year: 1920 };
    const months = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн',
                    'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    entry.innerHTML = `
      <span class="log-date">[${date.day} ${months[date.month]}] </span>
      <span class="log-msg">${message}</span>
    `;
    log.insertBefore(entry, log.firstChild);

    // Keep last 50 entries
    while (log.children.length > 50) log.removeChild(log.lastChild);
  }

  // ---- Province detail panel ----
  function showProvincePanel(id) {
    const prov = Game.state.provinces.find(p => p.id === id);
    if (!prov) return;

    MapRenderer.selectProvince(id);

    document.getElementById('province-detail').style.display = 'block';
    document.getElementById('journal-log').style.display = 'none';
    document.getElementById('prov-name-detail').textContent = prov.name;

    const controlLabel = prov.control > 70 ? '🔴 Революция' :
                         prov.control < 30 ? '🔵 Режим' : '⚔ Оспаривается';

    document.getElementById('prov-info').innerHTML = `
      <div class="pi-row"><span class="pi-label">Контроль</span><span class="pi-val">${prov.control}% ${controlLabel}</span></div>
      <div class="pi-row"><span class="pi-label">Тип</span><span class="pi-val">${prov.typeLabel}</span></div>
      <div class="pi-row"><span class="pi-label">Население</span><span class="pi-val">${prov.population}k чел.</span></div>
      <div class="pi-row"><span class="pi-label">Заводы</span><span class="pi-val">${prov.factories}</span></div>
      <div class="pi-row"><span class="pi-label">Провиант</span><span class="pi-val">${prov.food}</span></div>
      <div class="pi-row"><span class="pi-label">Укрепления</span><span class="pi-val">${prov.fortification}/10</span></div>
      <div class="pi-row"><span class="pi-label">Гарнизон</span><span class="pi-val">${prov.garrison} ед.</span></div>
      <div class="pi-row"><span class="pi-label">Стратег.знач.</span><span class="pi-val">${prov.strategic}/10</span></div>
      <div style="margin-top:8px;font-size:10px;color:#888;line-height:1.5">${prov.desc}</div>
    `;
  }

  function closeProvincePanel() {
    document.getElementById('province-detail').style.display = 'none';
    document.getElementById('journal-log').style.display = 'flex';
    MapRenderer.deselectProvince();
  }

  // ---- Toast notifications ----
  function showToast(message, type = '') {
    if (!toastContainer) return;
    const toast = document.createElement('div');
    toast.className = 'toast ' + type;
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  // ---- Ending screen ----
  function showEnding(ending, state) {
    Audio.stopMusic();
    if (ending.type === 'victory') Audio.playVictory();
    else if (ending.type === 'defeat') Audio.playDefeat();

    const modal = document.getElementById('ending-modal');
    const typeEl = document.getElementById('ending-type');
    const titleEl = document.getElementById('ending-title');
    const textEl = document.getElementById('ending-text');
    const statsEl = document.getElementById('ending-stats');

    const typeLabels = { victory: '★ ПОБЕДА РЕВОЛЮЦИИ ★', defeat: '✕ РЕВОЛЮЦИЯ РАЗГРОМЛЕНА', neutral: '◆ ПАТ — ГРАЖДАНСКАЯ ВОЙНА' };
    typeEl.textContent = typeLabels[ending.type] || ending.type;
    typeEl.className = 'ending-type ' + ending.type;
    titleEl.textContent = ending.title;
    textEl.textContent = ending.text;

    const r = state.resources;
    const days = state.daysPassed;
    const ctrlPct = MapRenderer.getRevControlPercent(state.provinces);

    statsEl.innerHTML = `
      <div class="end-stat"><div class="end-stat-val">${ctrlPct}%</div><div class="end-stat-label">КОНТРОЛЬ КАРТЫ</div></div>
      <div class="end-stat"><div class="end-stat-val">${Math.round(r.support)}</div><div class="end-stat-label">ПОДДЕРЖКА</div></div>
      <div class="end-stat"><div class="end-stat-val">${Math.round(r.morale)}</div><div class="end-stat-label">МОРАЛЬ</div></div>
      <div class="end-stat"><div class="end-stat-val">${days}</div><div class="end-stat-label">ДНЕЙ БОРЬБЫ</div></div>
      <div class="end-stat"><div class="end-stat-val">${Math.round(r.military)}</div><div class="end-stat-label">АРМИЯ</div></div>
    `;

    modal.style.display = 'flex';
  }

  // ---- Menu ----
  function showMenu() {
    Game.setSpeed(0);
    document.getElementById('menu-overlay').style.display = 'flex';
  }

  function hideMenu() {
    document.getElementById('menu-overlay').style.display = 'none';
    Game.setSpeed(Game.state.lastSpeed || 1);
  }

  function toggleMusic() {
    const on = Audio.toggleMusic();
    document.getElementById('music-label').textContent = 'Музыка: ' + (on ? 'ВКЛ' : 'ВЫКЛ');
  }

  function toggleSFX() {
    const on = Audio.toggleSFX();
    document.getElementById('sfx-label').textContent = 'Звук: ' + (on ? 'ВКЛ' : 'ВЫКЛ');
  }

  // ---- Gov spirits display ----
  function updateGovSpirits(spirits) {
    const el = document.getElementById('gov-spirits');
    if (!el) return;
    el.innerHTML = spirits.map(s =>
      `<div class="spirit-badge">🔵 ${s.name}</div>`
    ).join('');
  }

  // ---- Action buttons state ----
  function updateActionButtons(resources, cooldowns) {
    const checks = {
      'act-recruit':   () => resources.support >= 8 && resources.industry >= 5,
      'act-propaganda':() => resources.industry >= 10,
      'act-raid':      () => resources.military >= 15,
      'act-negotiate': () => resources.support >= 6,
      'act-supply':    () => resources.international >= 12,
      'act-sabotage':  () => resources.military >= 10 && resources.international >= 5,
      'act-strike':    () => resources.support >= 10,
      'act-assault':   () => resources.military >= 30 && resources.morale >= 10
    };

    for (const [id, check] of Object.entries(checks)) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      const enabled = check();
      const cd = cooldowns && cooldowns[id.replace('act-', '')];
      btn.classList.toggle('disabled', !enabled || cd > 0);

      // Update cooldown bar
      let bar = btn.querySelector('.cooldown-bar');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'cooldown-bar';
        btn.appendChild(bar);
      }
      if (cd > 0) {
        const maxCd = 15;
        bar.style.width = (cd / maxCd * 100) + '%';
      } else {
        bar.style.width = '0%';
      }
    }
  }

  // ---- Faction info panel ----
  function showFactionPanel(factionId) {
    const fac = DATA.factions && DATA.factions[factionId];
    if (!fac) return;

    // Remove existing
    const existing = document.getElementById('faction-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'faction-modal';
    modal.className = 'faction-modal-overlay';

    // Build SVG flag
    const flagSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 120" width="180" height="120">
      <rect width="180" height="120" fill="${fac.flagBg}"/>
      ${fac.flagStripes ? fac.flagStripes.map((s, i) =>
        `<rect y="${i * 30}" width="180" height="30" fill="${s}" opacity="0.25"/>`
      ).join('') : ''}
      <text x="90" y="72" font-size="48" text-anchor="middle" fill="rgba(255,255,255,0.9)"
        font-family="serif">${fac.flagSymbol}</text>
      <rect width="180" height="120" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="3"/>
    </svg>`;

    const spiritsHtml = (fac.nationalSpirits || []).map(s => `
      <div class="ns-spirit">
        <span class="ns-icon">${s.icon}</span>
        <div class="ns-content">
          <div class="ns-name">${s.name}</div>
          <div class="ns-desc">${s.desc}</div>
        </div>
      </div>
    `).join('');

    const sideColor = fac.color || '#888';
    modal.innerHTML = `
      <div class="faction-panel" style="border-top:3px solid ${sideColor}">
        <button class="faction-panel-close" onclick="this.closest('#faction-modal').remove()">✕</button>
        <div class="fp-header">
          <div class="fp-flag">${flagSvg}</div>
          <div class="fp-info">
            <div class="fp-shortname" style="color:${sideColor}">${fac.shortName}</div>
            <div class="fp-name">${fac.name}</div>
            <div class="fp-meta">
              <span>👤 ${fac.leader}</span>
              <span>🗓 Осн. ${fac.founded}</span>
            </div>
            <div class="fp-ideology">${fac.ideology}</div>
          </div>
        </div>
        <div class="fp-desc">${fac.description}</div>
        <div class="fp-spirits-title">НАЦИОНАЛЬНЫЕ ДУХИ</div>
        <div class="fp-spirits">${spiritsHtml}</div>
      </div>
    `;

    modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);
  }

  // ---- Stats Panel ----
  function showStatsPanel() {
    const panel = document.getElementById('stats-panel');
    if (!panel) return;
    renderStatsContent();
    panel.style.display = 'flex';
  }

  function hideStatsPanel() {
    const panel = document.getElementById('stats-panel');
    if (panel) panel.style.display = 'none';
  }

  function renderStatsContent() {
    const container = document.getElementById('stats-content');
    if (!container || !Game.state) return;
    const r = Game.state.resources;
    const provinces = Game.state.provinces;
    const date = Game.state.date;
    const months = ['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
    const devMode = typeof DevMode !== 'undefined' && DevMode.active;

    // Province statistics
    const revProvinces = provinces.filter(p => p.control >= 60);
    const govProvinces = provinces.filter(p => p.control <= 40);
    const totalFactories = provinces.reduce((s, p) => s + (p.factories || 0), 0);
    const revFactories   = revProvinces.reduce((s, p) => s + (p.factories || 0), 0);
    const totalPop       = provinces.reduce((s, p) => s + (p.population || 0), 0);
    const revPop         = revProvinces.reduce((s, p) => s + (p.population || 0), 0);
    const totalFood      = provinces.reduce((s, p) => s + (p.food || 0), 0);
    const revFood        = revProvinces.reduce((s, p) => s + (p.food || 0), 0);

    // Resource totals
    let totalOil = 0, totalCoal = 0, totalIron = 0, totalGrain = 0, totalManpower = 0;
    let revOil = 0, revCoal = 0, revIron = 0, revGrain = 0, revManpower = 0;
    provinces.forEach(p => {
      const rs = p.resources || {};
      totalOil += rs.oil || 0; totalCoal += rs.coal || 0; totalIron += rs.iron || 0;
      totalGrain += rs.grain || 0; totalManpower += rs.manpower || 0;
      if (p.control >= 60) {
        revOil += rs.oil || 0; revCoal += rs.coal || 0; revIron += rs.iron || 0;
        revGrain += rs.grain || 0; revManpower += rs.manpower || 0;
      }
    });

    // Cities
    let totalCities = 0, revCities = 0;
    provinces.forEach(p => {
      (p.cities || []).forEach(() => {
        totalCities++;
        if (p.control >= 60) revCities++;
      });
    });

    const ctrlPct = Math.round(revProvinces.length / provinces.length * 100);

    function statRow(label, revVal, totalVal, unit='') {
      return `<tr>
        <td class="st-label">${label}</td>
        <td class="st-rev">🔴 ${revVal}${unit}</td>
        <td class="st-total">/ ${totalVal}${unit}</td>
      </tr>`;
    }

    function resEditRow(key, label, val, max) {
      if (devMode) {
        return `<tr>
          <td class="st-label">${label}</td>
          <td class="st-rev" colspan="2">
            <input class="dev-stat-input" type="number" min="0" max="${max}" value="${Math.round(val)}"
              onchange="UI.devSetResource('${key}', this.value)"/>
            <span class="st-max"> / ${max}</span>
          </td>
        </tr>`;
      }
      const pct = Math.min(100, (val / max) * 100).toFixed(1);
      return `<tr>
        <td class="st-label">${label}</td>
        <td class="st-rev" colspan="2">${Math.round(val)} <span class="st-bar-wrap"><span class="st-bar" style="width:${pct}%"></span></span> <span class="st-pct">${Math.round(val)}/${max}</span></td>
      </tr>`;
    }

    container.innerHTML = `
      <div class="stats-date">📅 ${date.day} ${months[date.month]} ${date.year} — День ${Game.state.daysPassed}</div>
      ${devMode ? '<div class="dev-mode-badge">⚙ РЕЖИМ РАЗРАБОТЧИКА: редактирование активно</div>' : ''}

      <div class="stats-section-title">⚔ РЕСУРСЫ РЕВОЛЮЦИИ</div>
      <table class="stats-table">
        ${resEditRow('support',       '✊ Народная поддержка',       r.support,       100)}
        ${resEditRow('morale',        '🔥 Моральный дух',            r.morale,        100)}
        ${resEditRow('military',      '⚔ Военная сила',              r.military,      1000)}
        ${resEditRow('industry',      '⚙ Промышленность',            r.industry,      100)}
        ${resEditRow('international', '🌍 Межд. поддержка',          r.international, 100)}
      </table>

      <div class="stats-section-title">🗺 ТЕРРИТОРИАЛЬНЫЙ КОНТРОЛЬ</div>
      <table class="stats-table">
        <tr><td class="st-label">Провинции</td><td class="st-rev">🔴 ${revProvinces.length}</td><td class="st-total">/ ${provinces.length} (${ctrlPct}%)</td></tr>
        <tr><td class="st-label">Провинции режима</td><td class="st-rev" style="color:#4090d0">🔵 ${govProvinces.length}</td><td class="st-total">/ ${provinces.length}</td></tr>
        ${statRow('Города', revCities, totalCities)}
        ${statRow('Население', revPop + 'k', totalPop + 'k')}
        ${statRow('Заводы', revFactories, totalFactories)}
        ${statRow('Пропитание', revFood, totalFood)}
      </table>

      <div class="stats-section-title">🏭 ПРИРОДНЫЕ РЕСУРСЫ (в руках революции)</div>
      <table class="stats-table">
        ${statRow('🛢 Нефть',     revOil,      totalOil)}
        ${statRow('🪨 Уголь',    revCoal,     totalCoal)}
        ${statRow('⚙ Железо',    revIron,     totalIron)}
        ${statRow('🌾 Зерно',    revGrain,    totalGrain)}
        ${statRow('👥 Людской ресурс', revManpower + 'k', totalManpower + 'k')}
      </table>

      <div class="stats-section-title">🏆 ПРОГРЕСС</div>
      <table class="stats-table">
        <tr><td class="st-label">Скорость игры</td><td class="st-rev" colspan="2">${['ПАУЗА','МЕДЛЕННО','СРЕДНЕ','БЫСТРО','⚡'][Game.state.speed]}</td></tr>
        <tr><td class="st-label">Дней прошло</td><td class="st-rev" colspan="2">${Game.state.daysPassed}</td></tr>
        <tr><td class="st-label">Тиков</td><td class="st-rev" colspan="2">${Game.state.tick}</td></tr>
        <tr><td class="st-label">Сложность</td><td class="st-rev" colspan="2">${Game.state.difficulty}</td></tr>
      </table>
    `;
  }

  function devSetResource(key, value) {
    if (!Game.state) return;
    const val = parseFloat(value);
    if (isNaN(val)) return;
    if (key === 'military') Game.state.resources.military = Math.max(0, Math.min(1000, val));
    else Game.state.resources[key] = Math.max(0, Math.min(100, val));
    updateResourceDisplay();
    renderStatsContent(); // refresh
  }

  return {
    init,
    showScreen,
    showDifficultyScreen,
    startGame,
    loadGame,
    updateResourceDisplay,
    flashResource,
    updateDate,
    updateSpeedDisplay,
    addEventToList,
    updateActiveEffects,
    addJournalEntry,
    addLog,
    showProvincePanel,
    closeProvincePanel,
    showToast,
    showEnding,
    showMenu,
    hideMenu,
    toggleMusic,
    toggleSFX,
    updateGovSpirits,
    updateActionButtons,
    showFactionPanel,
    showStatsPanel,
    hideStatsPanel,
    renderStatsContent,
    devSetResource
  };
})();
