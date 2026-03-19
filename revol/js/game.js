/**
 * РЕВОЛЮЦИЯ — Core Game Engine
 * Main game loop, state management, player actions, win/lose conditions
 */

const Game = (() => {
  'use strict';

  // =====================================================================
  // GAME STATE
  // =====================================================================
  let state = null;
  let tickTimer = null;
  let gameOver = false;
  let eventPaused = false;

  const ACTION_COOLDOWN = 15; // ticks for action cooldowns
  let actionCooldowns = {};

  // =====================================================================
  // INIT
  // =====================================================================
  function init(difficulty) {
    gameOver = false;
    eventPaused = false;
    actionCooldowns = {};
    Audio.setMusicState('calm');

    const diffSettings = DATA.difficulty[difficulty];
    const startRes = { ...diffSettings.startResources };

    // Deep copy provinces
    const provinces = DATA.provinces.map(p => ({ ...p }));

    state = {
      difficulty,
      tick: 0,
      speed: 1,
      lastSpeed: 1,
      paused: false,
      activeEvent: null,
      date: { day: 1, month: 0, year: 1920 },
      daysPassed: 0,
      resources: {
        support: startRes.support,
        morale: startRes.morale,
        military: startRes.military,
        industry: startRes.industry,
        international: startRes.international
      },
      provinces,
      activeEffects: []
    };

    // Init subsystems
    UI.init();
    MapRenderer.render(state.provinces);
    GovAI.init(difficulty);
    EventSystem.initQueue();
    if (typeof DevMode !== 'undefined') DevMode.applyCustomNames();

    // Initial UI update
    UI.updateResourceDisplay();
    UI.updateDate(state.date);
    UI.updateSpeedDisplay(state.speed);
    UI.addLog('Революция началась. Краснов свободен. Враг не дремлет.', 'event');
    UI.addLog('Управляйте провинциями, ресурсами и событиями чтобы победить.', '');

    // Start game loop
    startLoop();
  }

  // =====================================================================
  // GAME LOOP
  // =====================================================================
  function startLoop() {
    stopLoop();
    const interval = DATA.speeds[state.speed] || 1500;
    if (interval === 0) return; // Paused
    tickTimer = setInterval(gameTick, interval);
  }

  function stopLoop() {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function gameTick() {
    if (gameOver || eventPaused) return;

    state.tick++;
    advanceTime();
    updateResources();
    updateProvinces();
    GovAI.tick(state);
    checkEvents();
    checkWinConditions();
    updateMusicState();

    // UI Updates every tick
    UI.updateResourceDisplay();
    UI.updateDate(state.date);
    UI.updateActiveEffects(state.activeEffects);
    UI.updateActionButtons(state.resources, actionCooldowns);

    // Decrement action cooldowns
    for (const k in actionCooldowns) {
      if (actionCooldowns[k] > 0) actionCooldowns[k]--;
    }

    // Autosave every 50 ticks
    if (state.tick % 50 === 0) saveGame(true);
  }

  // =====================================================================
  // TIME
  // =====================================================================
  function advanceTime() {
    // Each tick = 3 days
    state.daysPassed++;
    let day = state.date.day + 3;
    let month = state.date.month;
    let year = state.date.year;

    const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    while (day > daysInMonth[month]) {
      day -= daysInMonth[month];
      month++;
      if (month > 11) { month = 0; year++; }
    }

    state.date = { day, month, year };
  }

  // =====================================================================
  // RESOURCE TICK UPDATES
  // =====================================================================
  function updateResources() {
    const r = state.resources;
    const provinces = state.provinces;
    const diff = state.difficulty;

    // Count province contributions
    let revProvinces = provinces.filter(p => p.control >= 55);
    let govProvinces = provinces.filter(p => p.control <= 45);
    let revPct = revProvinces.length / provinces.length;

    // Industry from controlled industrial/capital provinces
    let industryBonus = 0;
    revProvinces.forEach(p => { industryBonus += p.factories * 0.04; });
    govProvinces.forEach(p => { industryBonus -= p.factories * 0.015; });

    // Food bonus to morale
    let foodBonus = 0;
    revProvinces.forEach(p => { foodBonus += p.food * 0.01; });

    // Support natural drift based on success
    let supportDrift = (revPct - 0.5) * 0.5;   // positive if winning
    supportDrift -= (0.5 - Math.min(r.morale, 100) / 100) * 0.3; // morale affects support

    // Morale natural drift
    let moraleDrift = 0;
    if (r.support > 65) moraleDrift += 0.2;
    if (r.support < 30) moraleDrift -= 0.3;
    if (r.military < 50) moraleDrift -= 0.2;
    moraleDrift += foodBonus;

    // Military natural drift (recruitment from support)
    let militaryDrift = -0.1; // attrition
    if (r.support > 50) militaryDrift += 0.2;
    if (r.industry > 40) militaryDrift += 0.15;

    // International drift
    let intlDrift = 0;
    if (r.support > 60) intlDrift += 0.1;
    if (r.morale < 30) intlDrift -= 0.1;

    // Difficulty multiplier
    const dm = diff === 'casual' ? 0.7 : diff === 'hard' ? 1.3 : 1.0;

    // Apply active effects
    state.activeEffects = state.activeEffects.filter(e => e.remaining > 0);
    state.activeEffects.forEach(eff => {
      for (const [k, v] of Object.entries(eff.effects || {})) {
        if (k in r) r[k] += v;
      }
      eff.remaining--;
    });

    // Apply drifts
    r.support      = clamp(r.support + supportDrift, 0, 100);
    r.morale       = clamp(r.morale + moraleDrift, 0, 100);
    r.military     = clamp(r.military + militaryDrift, 0, 1000);
    r.industry     = clamp(r.industry + industryBonus, 0, 100);
    r.international = clamp(r.international + intlDrift, 0, 100);

    // Hard pressure: regime slowly recovers if not pressured
    if (diff === 'hard') {
      r.support = clamp(r.support - 0.05, 0, 100);
    }
  }

  // =====================================================================
  // PROVINCE CONTROL UPDATES
  // =====================================================================

  // Track city ownership for capture detection: cityId -> 'revolution'|'government'|'contested'
  const cityOwnership = {};

  /**
   * Determine which side controls a city based on its X position
   * relative to the front line within the province.
   * Falls back to province control value if the bbox is not yet available.
   * @param {object} city  - city data object with .x
   * @param {object} prov  - province data object
   * @param {number} [ctrlOverride] - use a specific control value instead of prov.control
   */
  function getCityOwner(city, prov, ctrlOverride) {
    const ctrl = (ctrlOverride !== undefined) ? ctrlOverride : prov.control;
    const bbox = MapRenderer.getProvinceBBox(prov.id);
    if (!bbox) {
      // Fallback before map is initialised
      return ctrl >= 60 ? 'revolution' : ctrl <= 40 ? 'government' : 'contested';
    }
    const frontX = bbox.x + (ctrl / 100) * bbox.width;
    const deadZone = 5; // px — prevents capture flickering right at the line
    if (city.x < frontX - deadZone) return 'revolution';
    if (city.x > frontX + deadZone) return 'government';
    return 'contested';
  }

  // Helper: apply a province control delta only when NOT paused
  function applyFrontDelta(prov, delta) {
    if (state.paused) return;
    const prev = prov.control;
    prov.control = clamp(prov.control + delta, 0, 100);
    prov.garrison = Math.max(0, prov.garrison - (delta > 0 ? 0.5 : -0.2));
    MapRenderer.updateProvince(prov);
    // City capture check after explicit change
    checkCityCapture(prov, prev);
  }

  function checkCityCapture(prov, prevControl) {
    if (!prov.cities || !prov.cities.length) return;
    prov.cities.forEach(city => {
      const newCityOwner  = getCityOwner(city, prov);
      const prevCityOwner = cityOwnership[city.id] !== undefined
        ? cityOwnership[city.id]
        : getCityOwner(city, prov, prevControl);
      if (prevCityOwner !== newCityOwner && newCityOwner !== 'contested') {
        cityOwnership[city.id] = newCityOwner;
        onCityCaptured(city, prov, newCityOwner);
      } else if (cityOwnership[city.id] === undefined) {
        cityOwnership[city.id] = newCityOwner;
      }
    });
  }

  function updateProvinces() {
    // NOTE: Province control no longer drifts automatically.
    // The front line ONLY moves from explicit player or AI actions.
    // This function handles map rendering AND detects city captures
    // from any source (player, AI, events) every tick.
    state.provinces.forEach(prov => {
      MapRenderer.updateProvince(prov);
      if (prov.cities) {
        prov.cities.forEach(city => {
          const newOwner = getCityOwner(city, prov);
          const prevOwner = cityOwnership[city.id];
          if (prevOwner === undefined) {
            // First tick — just record ownership
            cityOwnership[city.id] = newOwner;
          } else if (prevOwner !== newOwner && newOwner !== 'contested') {
            // Ownership changed — trigger capture event
            cityOwnership[city.id] = newOwner;
            onCityCaptured(city, prov, newOwner);
          }
        });
      }
    });
    MapRenderer.updateCityDotColors(state.provinces);
  }

  function onCityCaptured(city, prov, capturedBy) {
    const side = capturedBy === 'revolution' ? '🔴 Революция' : '🔵 Режим';
    const msg = `${side} захватила ${city.name} в провинции ${prov.name}!`;
    UI.addLog(msg, capturedBy === 'revolution' ? 'good' : 'bad');
    UI.showToast(msg, capturedBy === 'revolution' ? 'good' : 'bad');
    MapRenderer.showBattleIcon(prov.id, capturedBy === 'revolution' ? '🔴' : '🔵');

    // Transfer province resources to the capturing side
    const res = prov.resources || {};
    if (capturedBy === 'revolution') {
      // Resource bonuses to revolutionary faction
      state.resources.industry = clamp(state.resources.industry + (res.iron || 0) * 0.5 + (res.coal || 0) * 0.4, 0, 100);
      state.resources.military = clamp(state.resources.military + (res.manpower || 0) * 0.05, 0, 1000);
      state.resources.morale   = clamp(state.resources.morale + 3, 0, 100);
      state.resources.support  = clamp(state.resources.support + 2, 0, 100);
      if ((res.grain || 0) >= 6) state.resources.support = clamp(state.resources.support + 4, 0, 100);
      if ((res.oil || 0) >= 3)   state.resources.industry = clamp(state.resources.industry + 4, 0, 100);
    } else {
      // Government captures city — hurts revolution
      state.resources.industry = clamp(state.resources.industry - (res.iron || 0) * 0.3 - (res.coal || 0) * 0.25, 0, 100);
      state.resources.military = clamp(state.resources.military - (res.manpower || 0) * 0.03, 0, 1000);
      state.resources.morale   = clamp(state.resources.morale - 4, 0, 100);
    }

    // Fire a city-capture event if not paused
    if (!eventPaused && !gameOver) {
      EventSystem.scheduleEvent('ev_city_captured', 2);
      EventSystem._lastCapturedCity = { city, prov, capturedBy };
    }
  }

  // Province adjacency map — 25 provinces (seamless redesign)
  const adjacency = {
    byelov:         ['nordmark', 'westfeld'],
    nordmark:       ['byelov', 'steinmark', 'westfeld', 'valograd'],
    steinmark:      ['nordmark', 'galtstat', 'valograd', 'dalniya'],
    galtstat:       ['steinmark', 'grenzberg', 'dalniya', 'kiravsk'],
    grenzberg:      ['galtstat', 'ostburg', 'kiravsk', 'aginsk'],
    ostburg:        ['grenzberg', 'aginsk', 'vostochny'],
    westfeld:       ['byelov', 'nordmark', 'valograd', 'bergholm'],
    valograd:       ['nordmark', 'steinmark', 'westfeld', 'dalniya', 'valograd_south', 'krasnov'],
    dalniya:        ['steinmark', 'galtstat', 'valograd', 'kiravsk', 'stepnoye', 'valograd_south', 'polye'],
    kiravsk:        ['galtstat', 'grenzberg', 'dalniya', 'aginsk', 'raiso', 'stepnoye'],
    aginsk:         ['grenzberg', 'ostburg', 'kiravsk', 'vostochny', 'mezhgore', 'ustchye_north'],
    vostochny:      ['ostburg', 'aginsk', 'ustchye_north'],
    bergholm:       ['westfeld', 'krasnov', 'bergholm_south'],
    krasnov:        ['westfeld', 'valograd', 'valograd_south', 'polye', 'bergholm', 'krasnov_south', 'portgrad'],
    valograd_south: ['valograd', 'krasnov', 'polye', 'portgrad', 'portgrad_east'],
    polye:          ['valograd_south', 'dalniya', 'krasnov', 'stepnoye', 'portgrad_east', 'stepnoye_south'],
    stepnoye:       ['dalniya', 'kiravsk', 'polye', 'raiso', 'stepnoye_south'],
    raiso:          ['kiravsk', 'stepnoye', 'mezhgore', 'ustchye_north', 'ustchye'],
    mezhgore:       ['aginsk', 'raiso', 'ustchye_north', 'ustchye'],
    ustchye_north:  ['aginsk', 'vostochny', 'raiso', 'mezhgore', 'ustchye'],
    bergholm_south: ['bergholm', 'krasnov_south'],
    krasnov_south:  ['bergholm_south', 'krasnov', 'portgrad'],
    portgrad:       ['krasnov', 'krasnov_south', 'valograd_south', 'portgrad_east'],
    portgrad_east:  ['portgrad', 'polye', 'stepnoye_south'],
    stepnoye_south: ['polye', 'stepnoye', 'portgrad_east', 'ustchye'],
    ustchye:        ['raiso', 'mezhgore', 'ustchye_north', 'stepnoye_south']
  };

  function getNeighborIds(id) {
    return adjacency[id] || [];
  }

  // =====================================================================
  // EVENTS
  // =====================================================================
  function checkEvents() {
    EventSystem.checkEvents();
  }

  function pauseForEvent() {
    eventPaused = true;
    state.lastSpeed = state.speed;
    stopLoop();
  }

  function resumeAfterEvent() {
    eventPaused = false;
    if (!gameOver) startLoop();
  }

  // =====================================================================
  // PLAYER ACTIONS
  // =====================================================================
  function doAction(actionId) {
    if (gameOver) return;
    if (actionCooldowns[actionId] > 0) {
      UI.showToast('Действие на перезарядке!', 'info');
      return;
    }
    Audio.playClick();

    const r = state.resources;
    let success = false;
    let message = '';

    switch(actionId) {
      case 'recruit': {
        if (r.support < 8 || r.industry < 5) {
          UI.showToast('Недостаточно Поддержки или Промышленности', 'bad'); return;
        }
        const gain = 15 + Math.random() * 20 + r.support * 0.1;
        r.support   = clamp(r.support - 8, 0, 100);
        r.industry  = clamp(r.industry - 5, 0, 100);
        r.military  = clamp(r.military + gain, 0, 1000);
        r.morale    = clamp(r.morale + 3, 0, 100);
        message = `Завербовано +${Math.round(gain)} бойцов`;
        success = true;
        Audio.playCrowd(0.25);
        break;
      }
      case 'propaganda': {
        if (r.industry < 10) {
          UI.showToast('Недостаточно Промышленности', 'bad'); return;
        }
        const gain = 8 + Math.random() * 8 + r.morale * 0.05;
        r.industry  = clamp(r.industry - 10, 0, 100);
        r.support   = clamp(r.support + gain, 0, 100);
        r.international = clamp(r.international + 3, 0, 100);
        // Boost some province controls only if NOT paused
        if (!state.paused) {
          const lowCtrl = state.provinces.filter(p => p.control < 60).slice(0, 2);
          lowCtrl.forEach(p => {
            applyFrontDelta(p, 3 + Math.random() * 3);
          });
          GovAI.onPlayerAction('propaganda', 0.6);
        }
        message = state.paused
          ? `Пропаганда: +${Math.round(gain)} Поддержки (пауза — фронт не сдвигается)`
          : `Пропаганда: +${Math.round(gain)} Поддержки`;
        success = true;
        Audio.playRadio();
        break;
      }
      case 'raid': {
        if (r.military < 15) {
          UI.showToast('Недостаточно Военной Силы', 'bad'); return;
        }
        // Raid a contested province
        const target = state.provinces
          .filter(p => p.control < 65)
          .sort((a, b) => b.strategic - a.strategic)[0];
        if (!target) { UI.showToast('Нет подходящих целей', 'info'); return; }

        const gain = 5 + Math.random() * 10;
        const ml_cost = 15 + Math.random() * 5;
        r.military  = clamp(r.military - ml_cost, 0, 1000);
        r.support   = clamp(r.support - 5, 0, 100);
        r.morale    = clamp(r.morale + 5, 0, 100);
        if (!state.paused) {
          applyFrontDelta(target, gain);
          target.garrison = Math.max(0, target.garrison - 20);
          MapRenderer.showBattleIcon(target.id, '⚔');
          GovAI.onPlayerAction('assault', 0.5);
          Audio.playBoom(0.4);
          message = `Рейд в ${target.name}: +${Math.round(gain)}% контроля`;
        } else {
          message = `Рейд подготовлен (пауза — фронт не сдвигается)`;
        }
        success = true;
        break;
      }
      case 'negotiate': {
        if (r.support < 6) {
          UI.showToast('Недостаточно Поддержки', 'bad'); return;
        }
        const int_gain = 8 + Math.random() * 8;
        const sup_gain = 4 + Math.random() * 4;
        r.support = clamp(r.support - 6 + sup_gain, 0, 100);
        r.international = clamp(r.international + int_gain, 0, 100);
        r.morale = clamp(r.morale + 2, 0, 100);
        message = `Дипломатия: +${Math.round(int_gain)} Международной поддержки`;
        success = true;
        break;
      }
      case 'supply': {
        if (r.international < 12) {
          UI.showToast('Недостаточно Международной поддержки', 'bad'); return;
        }
        const ind_gain = 15 + Math.random() * 10;
        const mil_gain = 10 + Math.random() * 10;
        r.international = clamp(r.international - 12, 0, 100);
        r.industry   = clamp(r.industry + ind_gain, 0, 100);
        r.military   = clamp(r.military + mil_gain, 0, 1000);
        r.morale     = clamp(r.morale + 5, 0, 100);
        message = `Поставки прибыли: +${Math.round(ind_gain)} Пром-ть, +${Math.round(mil_gain)} Армия`;
        success = true;
        Audio.playMarching();
        break;
      }
      case 'sabotage': {
        if (r.military < 10 || r.international < 5) {
          UI.showToast('Недостаточно ресурсов для диверсии', 'bad'); return;
        }
        r.military = clamp(r.military - 10, 0, 1000);
        r.international = clamp(r.international - 5, 0, 100);
        GovAI.onPlayerAction('sabotage', 1);
        // Sabotage industrial provinces under regime control (no front movement)
        const govIndustrial = state.provinces.filter(p => p.control < 40 && p.factories >= 4);
        govIndustrial.slice(0, 1).forEach(p => {
          p.factories = Math.max(1, p.factories - 1);
          MapRenderer.showBattleIcon(p.id, '💣');
        });
        r.morale = clamp(r.morale + 5, 0, 100);
        Audio.playBoom(0.6);
        message = 'Диверсия проведена — заводы режима повреждены';
        success = true;
        break;
      }
      case 'strike': {
        if (r.support < 10) {
          UI.showToast('Недостаточно Народной поддержки', 'bad'); return;
        }
        r.support = clamp(r.support - 10, 0, 100);
        GovAI.onPlayerAction('strike', 1);
        // Increase international pressure
        r.international = clamp(r.international + 8, 0, 100);
        r.morale = clamp(r.morale + 6, 0, 100);
        message = 'Забастовки охватили заводы режима!';
        success = true;
        Audio.playCrowd(0.4);
        break;
      }
      case 'assault': {
        if (r.military < 30 || r.morale < 10) {
          UI.showToast('Недостаточно Армии или Морального духа', 'bad'); return;
        }
        // Major assault: target the most strategically important province
        const targets = state.provinces
          .filter(p => p.control < 70)
          .sort((a, b) => (b.strategic + (100 - b.control) / 10) - (a.strategic + (100 - a.control) / 10));

        if (targets.length === 0) { UI.showToast('Все провинции под контролем!', 'good'); return; }

        const target = targets[0];
        const successChance = Math.max(0.3, (r.military / 200) - 0.2);
        const roll = Math.random();

        r.military = clamp(r.military - 30, 0, 1000);
        r.morale   = clamp(r.morale - 10, 0, 100);

        if (state.paused) {
          message = `Наступление подготовлено (пауза — фронт не сдвигается)`;
          success = true;
        } else if (roll < successChance) {
          const gain = 15 + Math.random() * 20;
          applyFrontDelta(target, gain);
          target.garrison = Math.max(0, target.garrison - 50);
          MapRenderer.showBattleIcon(target.id, '🔴');
          r.morale = clamp(r.morale + 8, 0, 100);
          GovAI.onPlayerAction('assault', 1);
          Audio.playBoom(0.7);
          message = `Наступление на ${target.name}: захвачено +${Math.round(gain)}% территории!`;
          success = true;
        } else {
          r.military = clamp(r.military - 15, 0, 1000);
          r.morale   = clamp(r.morale - 8, 0, 100);
          MapRenderer.showBattleIcon(target.id, '💀');
          Audio.playBoom(0.5);
          message = `Наступление на ${target.name} отбито! Потери!`;
          success = false;
        }
        break;
      }
    }

    if (message) {
      UI.showToast(message, success ? 'good' : 'bad');
      UI.addLog(message, success ? 'good' : 'bad');
    }

    if (success) {
      actionCooldowns[actionId] = ACTION_COOLDOWN;
      UI.updateResourceDisplay();
    }
  }

  // =====================================================================
  // SPEED CONTROL
  // =====================================================================
  function setSpeed(speed) {
    if (gameOver) return;
    state.speed = speed;
    state.paused = (speed === 0);
    state.lastSpeed = speed > 0 ? speed : state.lastSpeed;
    stopLoop();
    if (speed > 0 && !eventPaused) startLoop();
    UI.updateSpeedDisplay(speed);

    // Adjust music intensity
    if (speed >= 3) Audio.setMusicState('tense');
    else Audio.setMusicState('calm');
  }

  // =====================================================================
  // MUSIC STATE BASED ON GAME STATE
  // =====================================================================
  function updateMusicState() {
    const r = state.resources;
    const ctrl = MapRenderer.getRevControlPercent(state.provinces);

    if (ctrl > 70 || r.military > 300) {
      Audio.setMusicState('battle');
    } else if (ctrl < 30 || r.morale < 30) {
      Audio.setMusicState('tense');
    } else {
      Audio.setMusicState('calm');
    }
  }

  // =====================================================================
  // WIN/LOSE CONDITIONS
  // =====================================================================
  function checkWinConditions() {
    if (gameOver) return;

    const r = state.resources;
    const ctrlPct = MapRenderer.getRevControlPercent(state.provinces);

    const context = {
      r,
      controlPercent: ctrlPct,
      daysPassed: state.daysPassed
    };

    // Check if Valograd (capital) is captured — major milestone
    const capital = state.provinces.find(p => p.id === 'valograd');
    if (capital && capital.control >= 70 && !state.capitalWarned) {
      state.capitalWarned = true;
      UI.showToast('⚡ Валоград почти под контролем революции!', 'info');
      Audio.playAlert();
    }

    // Check endings
    for (const ending of DATA.endings) {
      if (ending.condition(context)) {
        triggerEnding(ending);
        return;
      }
    }
  }

  function triggerEnding(ending) {
    gameOver = true;
    stopLoop();
    setTimeout(() => {
      UI.showEnding(ending, state);
    }, 1000);
  }

  // =====================================================================
  // SAVE / LOAD
  // =====================================================================
  function saveGame(auto = false) {
    try {
      const saveData = {
        state: JSON.parse(JSON.stringify(state)),
        version: '1.0',
        savedAt: Date.now()
      };
      localStorage.setItem('revol_save', JSON.stringify(saveData));
      if (!auto) UI.showToast('Игра сохранена', 'good');
    } catch(e) {
      UI.showToast('Ошибка сохранения', 'bad');
    }
  }

  function loadState(data) {
    if (!data || !data.state) throw new Error('Invalid save data');

    gameOver = false;
    eventPaused = false;
    actionCooldowns = {};

    state = data.state;
    state.activeEvent = null;

    UI.init();
    MapRenderer.render(state.provinces);
    GovAI.init(state.difficulty);
    EventSystem.initQueue();
    if (typeof DevMode !== 'undefined') DevMode.applyCustomNames();

    UI.updateResourceDisplay();
    UI.updateDate(state.date);
    UI.updateSpeedDisplay(state.speed);
    UI.addLog('Игра загружена. Продолжаем борьбу.', 'event');

    startLoop();
  }

  // =====================================================================
  // UTILITY
  // =====================================================================
  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  // =====================================================================
  // PUBLIC API
  // =====================================================================
  return {
    get state() { return state; },
    init,
    gameTick,
    setSpeed,
    doAction,
    pauseForEvent,
    resumeAfterEvent,
    saveGame,
    loadState
  };
})();
