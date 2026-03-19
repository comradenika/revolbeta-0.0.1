/**
 * РЕВОЛЮЦИЯ — Government AI
 *
 * Authoritarian-capitalist regime. Always plays at maximum pressure
 * regardless of the difficulty setting chosen by the player.
 * The AI can perform assault, raids, propaganda, crackdowns, economic
 * blockades, martial law, supply-line attacks, repression and foreign aid —
 * multiple actions per tick whenever their individual cooldowns allow it.
 */

const GovAI = (() => {
  'use strict';

  // ── Government resource pool ─────────────────────────────────────────
  // These represent the regime's internal capacity, separate from the
  // player's resource pool (state.resources).
  let g = {
    military:     450,
    industry:      75,
    support:       55,   // civilian loyalty to the regime
    morale:        80,
    international: 60   // foreign-backer approval
  };

  // Active buffs (national spirits)
  let spirits = [];

  // Per-action cooldowns (in game ticks)
  const CD = {
    assault:          0,
    tacticalRaid:     0,
    crackdown:        0,
    economicBlockade: 0,
    martialLaw:       0,
    foreignAid:       0,
    mediaBlitz:       0,
    supplyPressure:   0,
    repression:       0,
    reinforce:        0
  };

  // ── Init ─────────────────────────────────────────────────────────────
  function init(/* diff — intentionally ignored, AI is always maximum */) {
    g = { military: 450, industry: 75, support: 55, morale: 80, international: 60 };
    spirits = [];
    for (const k in CD) CD[k] = 0;
    // Permanent foreign-adviser spirit gives steady military recovery
    spirits.push({ name: 'Иностранные советники', bonus: { military: 4 }, duration: 99999 });
  }

  // ── Main tick ────────────────────────────────────────────────────────
  // Called every game tick by the game loop (only when NOT paused).
  function tick(state) {
    const r      = state.resources;
    const provs  = state.provinces;
    const revPct = MapRenderer.getRevControlPercent(provs);

    // Tick down cooldowns
    for (const k in CD) if (CD[k] > 0) CD[k]--;

    // ── Natural recovery ──────────────────────────────────────────────
    g.industry = Math.min(100, g.industry + 0.6);
    g.morale   = Math.min(100, g.morale   + 0.3);
    g.support  = Math.min(85,  g.support  + 0.2);

    // Apply national spirits
    spirits.forEach(s => {
      for (const [k, v] of Object.entries(s.bonus || {})) {
        g[k] = Math.min(2000, g[k] + v);
      }
      s.duration--;
    });
    spirits = spirits.filter(s => s.duration > 0);

    // Military drain from contested provinces
    const contested = provs.filter(p => p.control > 25 && p.control < 75).length;
    g.military = Math.max(0, g.military - contested * 0.4);

    // Crisis penalty — low morale compounds resource drain
    if (g.morale < 35) {
      g.military -= 3;
      g.industry -= 1.5;
    }

    // ── Decision tree (always-hard, multi-action per tick) ─────────────

    // 1. Full military assault — triggered when revolution is spreading
    if (revPct > 50 && g.military > 120 && CD.assault <= 0) {
      doAssault(state);
      CD.assault = 12;
    }

    // 2. Tactical raid — constant low-level pressure on the weakest flank
    if (g.military > 70 && CD.tacticalRaid <= 0) {
      doTacticalRaid(state);
      CD.tacticalRaid = 8;
    }

    // 3. Media blitz — state propaganda when player support is growing
    if (r.support > 50 && g.industry > 15 && CD.mediaBlitz <= 0) {
      doMediaBlitz(state);
      CD.mediaBlitz = 20;
    }

    // 4. Ideological crackdown — suppress leaders when support is very high
    if (r.support > 68 && CD.crackdown <= 0) {
      doCrackdown(state);
      CD.crackdown = 25;
    }

    // 5. Supply-line attack — disrupt player military when it is strong
    if (r.military > 160 && CD.supplyPressure <= 0) {
      doSupplyPressure(state);
      CD.supplyPressure = 18;
    }

    // 6. Economic blockade — sanctions when player industry is thriving
    if (r.industry > 50 && CD.economicBlockade <= 0) {
      doEconomicBlockade(state);
      CD.economicBlockade = 30;
    }

    // 7. Political repression — secret police when player morale is high
    if (r.morale > 58 && CD.repression <= 0) {
      doRepression(state);
      CD.repression = 35;
    }

    // 8. Martial law on the most threatened province
    if (revPct > 42 && CD.martialLaw <= 0) {
      doMartialLaw(state);
      CD.martialLaw = 40;
    }

    // 9. Seek foreign aid when own military pool runs low
    if (g.military < 200 && CD.foreignAid <= 0) {
      doForeignAid(state);
      CD.foreignAid = 45;
    }

    // 10. Routine reinforcement — keep government provinces fortified
    if (g.military > 90 && CD.reinforce <= 0) {
      doReinforce(state);
      CD.reinforce = 10;
    }
  }

  // ── Action implementations ────────────────────────────────────────────

  /**
   * Full military assault — heavy push on the most strategically valuable
   * province that is under significant revolutionary control.
   */
  function doAssault(state) {
    const target = state.provinces
      .filter(p => p.control > 38)
      .sort((a, b) => (b.strategic * 2 + b.control) - (a.strategic * 2 + a.control))[0];
    if (!target) return;

    const power = 7 + Math.random() * 13;
    const delta = -(power * Math.min(1, g.military / 300));
    target.control    = Math.max(0, Math.min(100, target.control + delta));
    target.garrison   = Math.max(0, target.garrison - 5);
    MapRenderer.updateProvince(target);

    g.military                 -= 20;
    state.resources.military    = Math.max(0, state.resources.military - 6);
    state.resources.morale      = Math.max(0, state.resources.morale   - (Math.abs(delta) > 5 ? 3 : 1));

    MapRenderer.showBattleIcon(target.id, '🔵');
    Audio.playBoom(0.35);
    UI.addLog(`Силовой штурм режима в провинции ${target.name}!`, 'bad');
  }

  /**
   * Tactical raid — quick, targeted strike against an exposed province
   * with low fortification relative to its current revolutionary control.
   */
  function doTacticalRaid(state) {
    const target = state.provinces
      .filter(p => p.control > 28)
      .sort((a, b) =>
        (b.control - b.fortification * 6) - (a.control - a.fortification * 6)
      )[0];
    if (!target) return;

    const power = 3 + Math.random() * 7;
    const delta = -(power * Math.min(1, g.military / 400));
    target.control = Math.max(0, Math.min(100, target.control + delta));
    MapRenderer.updateProvince(target);

    g.military -= 8;
    if (Math.random() < 0.35) {
      UI.addLog(`Карательный рейд в провинции ${target.name}`, 'bad');
    }
  }

  /**
   * State media blitz — regime broadcasts reduce revolutionary support
   * in all partially-contested provinces simultaneously.
   */
  function doMediaBlitz(state) {
    const targets = state.provinces.filter(p => p.control > 15 && p.control < 75);
    targets.forEach(p => {
      const shift = 0.6 + Math.random() * 1.5;
      p.control = Math.max(0, p.control - shift);
      MapRenderer.updateProvince(p);
    });

    g.industry -= 8;
    state.resources.support = Math.max(0, state.resources.support - (5 + Math.random() * 5));
    if (targets.length > 0) {
      UI.addLog(`Режим развернул медиавойну (${targets.length} провинций)`, 'bad');
    }
  }

  /**
   * Ideological crackdown — arrests leaders and silences dissent.
   * Damages player support and morale; boosts regime's own loyalty.
   */
  function doCrackdown(state) {
    state.resources.support = Math.max(0, state.resources.support - (6 + Math.random() * 6));
    state.resources.morale  = Math.max(0, state.resources.morale  - (4 + Math.random() * 5));
    g.morale  = Math.min(100, g.morale  + 6);
    g.support = Math.min(100, g.support + 4);
    UI.addLog('Режим проводит идеологические репрессии', 'bad');
  }

  /**
   * Supply-line attack — regime saboteurs disrupt revolutionary logistics,
   * reducing the player's military resource pool.
   */
  function doSupplyPressure(state) {
    const loss = 9 + Math.random() * 13;
    state.resources.military = Math.max(0, state.resources.military - loss);
    g.military = Math.min(2000, g.military + 10);
    UI.addLog('Режим атакует линии снабжения революции', 'bad');
  }

  /**
   * Economic blockade — international sanctions and trade embargo
   * weaken revolutionary industry and foreign support.
   */
  function doEconomicBlockade(state) {
    state.resources.industry      = Math.max(0, state.resources.industry      - (5 + Math.random() * 7));
    state.resources.international = Math.max(0, state.resources.international - (5 + Math.random() * 9));
    g.industry = Math.min(100, g.industry + 5);
    UI.addLog('Режим ввёл экономическую блокаду', 'bad');
  }

  /**
   * Political repression — secret-police operations erode revolutionary
   * morale and civilian support for the movement.
   */
  function doRepression(state) {
    state.resources.support = Math.max(0, state.resources.support - (8 + Math.random() * 7));
    state.resources.morale  = Math.max(0, state.resources.morale  - (6 + Math.random() * 6));
    g.support = Math.min(100, g.support + 5);
    UI.addLog('Тайная полиция режима преследует активистов', 'bad');
  }

  /**
   * Martial law — declares a state of emergency in the most threatened
   * province: massive garrison reinforcement and fortification upgrade.
   */
  function doMartialLaw(state) {
    const target = state.provinces
      .filter(p => p.control > 30)
      .sort((a, b) => b.control - a.control)[0];
    if (!target) return;

    target.garrison      = Math.min(1500, target.garrison    + 80 + Math.random() * 70);
    target.fortification = Math.min(10,   target.fortification + 2);
    target.control       = Math.max(0, target.control - (3 + Math.random() * 5));
    MapRenderer.updateProvince(target);

    g.military -= 25;
    UI.addLog(`Военное положение введено в провинции ${target.name}`, 'bad');
  }

  /**
   * Foreign military aid — regime lobbies allied authoritarian states
   * for military and industrial support. Has a 75 % success rate.
   */
  function doForeignAid(state) {
    if (Math.random() < 0.75) {
      const milGain = 55 + Math.random() * 55;
      const indGain = 15 + Math.random() * 20;
      g.military = Math.min(2000, g.military + milGain);
      g.industry = Math.min(100,  g.industry + indGain);
      state.resources.international = Math.max(0, state.resources.international - (6 + Math.random() * 6));
      spirits.push({
        name: 'Иностранная военная помощь режиму',
        bonus: { military: 5 },
        duration: 25
      });
      UI.addLog('Режим получил крупную иностранную военную помощь!', 'bad');
      UI.updateGovSpirits(spirits);
    }
  }

  /**
   * Routine reinforcement — sends troops to the most strategically
   * valuable government province whose control is slipping.
   */
  function doReinforce(state) {
    const target = state.provinces
      .filter(p => p.control < 32)
      .sort((a, b) => b.strategic - a.strategic)[0];
    if (!target) return;

    target.garrison  = Math.min(1500, target.garrison + 15 + Math.random() * 20);
    target.control   = Math.max(0, target.control - (1 + Math.random() * 3));
    MapRenderer.updateProvince(target);
    g.military -= 12;
  }

  // ── Reaction to player actions ────────────────────────────────────────

  /**
   * Called by the game engine when the player uses an action,
   * so the regime can respond proportionally.
   */
  function onPlayerAction(actionId, magnitude) {
    const mag = magnitude || 1;
    switch (actionId) {
      case 'sabotage':
        g.industry -= mag * 10;
        g.morale   -= mag * 5;
        break;
      case 'strike':
        g.industry -= mag * 12;
        break;
      case 'propaganda':
        g.support -= mag * 8;
        break;
      case 'assault':
        g.military -= mag * 15;
        g.morale   -= mag * 8;
        break;
      case 'raid':
        g.military -= mag * 8;
        break;
    }
    g.industry  = Math.max(0, g.industry);
    g.military  = Math.max(0, g.military);
    g.morale    = Math.max(0, g.morale);
    g.support   = Math.max(0, g.support);
  }

  // ── Public API ────────────────────────────────────────────────────────

  function getResources() { return { ...g }; }

  function isDefeated() { return g.military < 15 && g.morale < 15; }

  return { init, tick, onPlayerAction, getResources, isDefeated };
})();

