/**
 * РЕВОЛЮЦИЯ — Map Renderer v2
 * Irregular province polygons with dynamic front line system.
 * Front lines are jagged polylines at the battle edge within each province.
 */

const MapRenderer = (() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  let selectedProvince = null;

  // Province bounding boxes (computed once per render)
  const boundingBoxes = {};
  // Front line jag seeds per province (random, fixed after first render)
  const frontSeeds = {};

  /**
   * Convert a mouse ClientX/Y to SVG viewBox coordinates (800×520 space).
   * Works with CSS-scaled SVG elements.
   */
  function svgCoords(svg, e) {
    const rect = svg.getBoundingClientRect();
    const vb   = svg.viewBox.baseVal;          // respects current zoom/pan
    return {
      x: vb.x + (e.clientX - rect.left) * (vb.width  / rect.width),
      y: vb.y + (e.clientY - rect.top)  * (vb.height / rect.height)
    };
  }

  // Gov colors (blue) — Rev colors (red)
  const GOV_DEEP = [12, 28, 72];
  const GOV_MID  = [28, 70, 140];
  const REV_DEEP = [90, 10, 10];
  const REV_MID  = [185, 40, 40];

  function lerpColor(c1, c2, t) {
    return `rgb(${Math.round(c1[0]+(c2[0]-c1[0])*t)},${Math.round(c1[1]+(c2[1]-c1[1])*t)},${Math.round(c1[2]+(c2[2]-c1[2])*t)})`;
  }

  function computeBBox(pointsStr) {
    const pts = pointsStr.trim().split(' ').map(p => {
      const [x, y] = p.split(',').map(Number);
      return { x, y };
    });
    const xs = pts.map(p => p.x);
    const ys = pts.map(p => p.y);
    return {
      x: Math.min(...xs), y: Math.min(...ys),
      width:  Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      pts
    };
  }

  function getSeed(provId) {
    if (!frontSeeds[provId])
      frontSeeds[provId] = Array.from({length: 14}, () => Math.random() * 2 - 1);
    return frontSeeds[provId];
  }

  function buildFrontLinePath(prov, bbox, control) {
    const frontX = bbox.x + (control / 100) * bbox.width;
    const seed   = getSeed(prov.id);
    const steps  = 12;
    const stepH  = bbox.height / steps;
    const jagMax = Math.min(bbox.width * 0.11, 20);
    let d = '';
    for (let i = 0; i <= steps; i++) {
      const y = bbox.y + i * stepH;
      const jag = seed[i % seed.length] * jagMax;
      const x = Math.max(bbox.x + 3, Math.min(bbox.x + bbox.width - 3, frontX + jag));
      d += i === 0 ? `M ${x},${y}` : ` L ${x},${y}`;
    }
    return d;
  }

  function ensureDefs(svg) {
    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS(SVG_NS, 'defs');
      svg.insertBefore(defs, svg.firstChild);
    }
    if (!defs.querySelector('#terrain-pattern')) {
      const pat = document.createElementNS(SVG_NS, 'pattern');
      pat.setAttribute('id', 'terrain-pattern');
      pat.setAttribute('x', '0'); pat.setAttribute('y', '0');
      pat.setAttribute('width', '40'); pat.setAttribute('height', '40');
      pat.setAttribute('patternUnits', 'userSpaceOnUse');
      for (let i = -1; i < 4; i++) {
        const l = document.createElementNS(SVG_NS, 'line');
        l.setAttribute('x1', i * 12); l.setAttribute('y1', '0');
        l.setAttribute('x2', (i * 12) - 40); l.setAttribute('y2', '40');
        l.setAttribute('stroke', '#ffffff'); l.setAttribute('stroke-width', '0.4');
        pat.appendChild(l);
      }
      defs.appendChild(pat);
    }
    // World-boundary clip — prevents any territory fill from leaking outside 800×520
    if (!defs.querySelector('#clip-world')) {
      const worldClip = document.createElementNS(SVG_NS, 'clipPath');
      worldClip.setAttribute('id', 'clip-world');
      const worldRect = document.createElementNS(SVG_NS, 'rect');
      worldRect.setAttribute('x', '0'); worldRect.setAttribute('y', '0');
      worldRect.setAttribute('width', '800'); worldRect.setAttribute('height', '520');
      worldClip.appendChild(worldRect);
      defs.appendChild(worldClip);
    }
    return defs;
  }

  // frontFrac: 0-1, where the front crosses this province (from global front line).
  // Left of frontFrac = red (revolution), right = blue (government).
  function createOrUpdateGradient(defs, prov, bbox, frontFrac) {
    const gid = 'grad-' + prov.id;
    let grad = defs.querySelector('#' + gid);
    if (!grad) {
      grad = document.createElementNS(SVG_NS, 'linearGradient');
      grad.setAttribute('id', gid);
      grad.setAttribute('gradientUnits', 'userSpaceOnUse');
      defs.appendChild(grad);
    }
    grad.setAttribute('x1', bbox.x); grad.setAttribute('x2', bbox.x + bbox.width);
    grad.setAttribute('y1', bbox.y); grad.setAttribute('y2', bbox.y);

    // Use provided front fraction; fall back to province control if unavailable
    const t  = (frontFrac !== undefined) ? frontFrac : (prov.control / 100);
    const lo = Math.max(0.01, t - 0.028).toFixed(3);
    const hi = Math.min(0.99, t + 0.028).toFixed(3);

    // Left = Revolutionary (red), Right = Government (blue)
    grad.innerHTML = `
      <stop offset="0%"         stop-color="${lerpColor(REV_DEEP, REV_MID, 0.3)}"/>
      <stop offset="${(lo*100).toFixed(1)}%" stop-color="${lerpColor(REV_DEEP, REV_MID, 0.8)}"/>
      <stop offset="${(hi*100).toFixed(1)}%" stop-color="${lerpColor(GOV_DEEP, GOV_MID, 0.3)}"/>
      <stop offset="100%"       stop-color="${lerpColor(GOV_DEEP, GOV_MID, 0.7)}"/>
    `;
    return gid;
  }

  function createOrUpdateClip(defs, prov) {
    const cid = 'clip-' + prov.id;
    if (!defs.querySelector('#' + cid)) {
      const clip = document.createElementNS(SVG_NS, 'clipPath');
      clip.setAttribute('id', cid);
      const cpPoly = document.createElementNS(SVG_NS, 'polygon');
      cpPoly.setAttribute('points', prov.points);
      clip.appendChild(cpPoly);
      defs.appendChild(clip);
    }
    return cid;
  }

  // ---------------------------------------------------------------
  // Territory clip-path system
  //
  // Two global clipPaths live in <defs>:
  //   #clip-rev-side  — the area LEFT  of the front (revolution)
  //   #clip-gov-side  — the area RIGHT of the front (government)
  //
  // Both are built from the SAME bezier curve as the visible line,
  // closed off on their respective left/right edge of the viewport.
  // Every province renders two filled polygons — one per clip —
  // so colour always matches the line exactly at every Y position.
  // ---------------------------------------------------------------
  function buildAreaPaths(pts) {
    if (!pts || pts.length < 2) return { rev: '', gov: '' };
    const T = 0.4;
    let body = '';
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const cp1x = (p1.x + (p2.x - p0.x) * T).toFixed(2);
      const cp1y = (p1.y + (p2.y - p0.y) * T).toFixed(2);
      const cp2x = (p2.x - (p3.x - p1.x) * T).toFixed(2);
      const cp2y = (p2.y - (p3.y - p1.y) * T).toFixed(2);
      body += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
    }
    const x0 = pts[0].x.toFixed(2),           y0 = pts[0].y.toFixed(2);
    const xl = pts[pts.length-1].x.toFixed(2), yl = pts[pts.length-1].y.toFixed(2);
    // Use exact world boundaries (0,0 → 800,520) — no overflow outside the map edge
    return {
      rev: `M 0,0 L ${x0},${y0}${body} L ${xl},${yl} L 0,520 Z`,
      gov: `M 800,0 L ${x0},${y0}${body} L ${xl},${yl} L 800,520 Z`
    };
  }

  function ensureAndUpdateTerritoryClips(defs, pts) {
    // Create clipPaths on first call
    if (!defs.querySelector('#clip-rev-side')) {
      ['rev','gov'].forEach(side => {
        const cp = document.createElementNS(SVG_NS, 'clipPath');
        cp.setAttribute('id', `clip-${side}-side`);
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('id', `clip-${side}-path`);
        cp.appendChild(p);
        defs.appendChild(cp);
      });
    }
    if (!pts || pts.length < 2) return;
    const { rev, gov } = buildAreaPaths(pts);
    defs.querySelector('#clip-rev-path').setAttribute('d', rev);
    defs.querySelector('#clip-gov-path').setAttribute('d', gov);
  }

  // rAF animation loop
  // Each frame: lerp currentFrontPts → target, update BOTH the
  // visual front line AND the two territory clipPaths (same curve).
  let frontAnimFrame = null;
  const LERP_SPEED   = 0.06;

  function startFrontAnimation() {
    if (frontAnimFrame) cancelAnimationFrame(frontAnimFrame);

    function frame() {
      const provinces =
        (typeof Game !== 'undefined' && Game.state) ? Game.state.provinces : null;

      if (provinces) {
        const target = computeTargetFrontPoints(provinces);
        if (!currentFrontPts) currentFrontPts = target.map(p => ({ ...p }));

        let moved = false;
        currentFrontPts = currentFrontPts.map((cur, i) => {
          const dx = target[i].x - cur.x;
          if (Math.abs(dx) < 0.05) return cur;
          moved = true;
          return { x: cur.x + dx * LERP_SPEED, y: cur.y };
        });

        if (moved) {
          // Update territory fill clips and the stroke line from the same points
          const defs = document.getElementById('game-map')?.querySelector('defs');
          if (defs) ensureAndUpdateTerritoryClips(defs, currentFrontPts);
          updateGlobalFrontLine(provinces);
        }
      }

      frontAnimFrame = requestAnimationFrame(frame);
    }

    frontAnimFrame = requestAnimationFrame(frame);
  }

  // ================================================================
  // GLOBAL FRONT LINE
  // Single smooth curve spanning the full map height.
  // Position is driven ONLY by province control values — no noise,
  // no random jitter.  The rAF loop lerps the displayed points
  // toward the data target so the line follows military changes
  // with a natural ease-in-out feel.
  // Gradients and line ALWAYS use the same interpolated positions
  // so they are perfectly in sync.
  // ================================================================

  // Y levels at which we sample the front across the map (top → bottom).
  // Aligned to the rectangular grid row boundaries (0,130,260,390,520) plus
  // mid-row sample points for smooth interpolation.
  const FRONT_Y_STOPS = [0, 32, 65, 98, 130, 162, 195, 228, 260, 292, 325, 358, 390, 422, 455, 488, 520];

  // Currently displayed front positions — lerped smoothly toward target
  let currentFrontPts = null;

  /**
   * Pure data-driven target: no noise, no time dependency.
   * For each Y stop find all provinces that span that band and compute
   * a province-width-weighted average of their individual front X.
   * front X of a province = bbox.x + (control/100) * bbox.width
   */
  function computeTargetFrontPoints(provinces) {
    return FRONT_Y_STOPS.map((y, idx) => {
      const atY = provinces.filter(p => {
        const bb = boundingBoxes[p.id];
        return bb && y >= bb.y - 14 && y <= bb.y + bb.height + 14;
      });
      if (!atY.length) {
        const fallback = currentFrontPts ? currentFrontPts[idx].x : 400;
        return { x: fallback, y };
      }
      let totalW = 0, sumFX = 0;
      atY.forEach(p => {
        const bb = boundingBoxes[p.id];
        const fx = bb.x + (p.control / 100) * bb.width;
        totalW += bb.width;
        sumFX  += fx * bb.width;
      });
      return { x: Math.max(14, Math.min(784, sumFX / totalW)), y };
    });
  }

  /**
   * Interpolate currentFrontPts[i].x at an arbitrary Y using linear
   * interpolation between the two enclosing Y stops.
   * Used by gradient computation so gradients always track the line exactly.
   */
  function getFrontXAtY(y) {
    if (!currentFrontPts) return 400;
    const pts = currentFrontPts;
    if (y <= pts[0].y) return pts[0].x;
    if (y >= pts[pts.length - 1].y) return pts[pts.length - 1].x;
    for (let i = 0; i < pts.length - 1; i++) {
      if (y >= pts[i].y && y <= pts[i + 1].y) {
        const t = (y - pts[i].y) / (pts[i + 1].y - pts[i].y);
        return pts[i].x + (pts[i + 1].x - pts[i].x) * t;
      }
    }
    return 400;
  }

  /** Catmull-Rom spline → SVG cubic bezier path string */
  function buildSmoothPath(pts) {
    if (pts.length < 2) return '';
    const T = 0.4;
    let d = `M ${pts[0].x.toFixed(2)},${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const cp1x = (p1.x + (p2.x - p0.x) * T).toFixed(2);
      const cp1y = (p1.y + (p2.y - p0.y) * T).toFixed(2);
      const cp2x = (p2.x - (p3.x - p1.x) * T).toFixed(2);
      const cp2y = (p2.y - (p3.y - p1.y) * T).toFixed(2);
      d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
    }
    return d;
  }

  /**
   * Redraw the front line SVG using the already-lerped currentFrontPts.
   * Reuses existing path elements and only updates the 'd' attribute
   * so there is no DOM churn between frames.
   */
  function updateGlobalFrontLine(provinces) {
    const svg = document.getElementById('game-map');
    if (!svg) return;

    let fg = document.getElementById('front-global');
    if (!fg) {
      fg = document.createElementNS(SVG_NS, 'g');
      fg.setAttribute('id', 'front-global');
      const iconsG = document.getElementById('icons-group');
      if (iconsG) svg.insertBefore(fg, iconsG);
      else         svg.appendChild(fg);
    }

    // First call — build the DOM structure once
    if (!fg.querySelector('.fg-atmo')) {
      const make = (cls, sw) => {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('fill', 'none');
        p.setAttribute('stroke-linecap', 'round');
        p.setAttribute('stroke-linejoin', 'round');
        p.setAttribute('class', cls);
        p.setAttribute('stroke-width', sw);
        fg.appendChild(p);
        return p;
      };
      make('fg-atmo front-glow', '34');
      make('fg-inner front-glow', '10');
      make('fg-line front-line-global', '2.5');
    }

    const d = buildSmoothPath(currentFrontPts || []);
    if (!d) return;

    const avgCtrl  = provinces.reduce((s, p) => s + p.control, 0) / provinces.length;
    const revWins  = avgCtrl >= 50;
    const dominance = Math.abs(avgCtrl - 50) / 50;
    const color    = avgCtrl > 58 ? '#e04040' : avgCtrl < 42 ? '#4090e0' : '#d4a017';

    const atmo  = fg.querySelector('.fg-atmo');
    const inner = fg.querySelector('.fg-inner');
    const line  = fg.querySelector('.fg-line');

    [atmo, inner, line].forEach(el => el.setAttribute('d', d));

    atmo.setAttribute('stroke', color);
    atmo.setAttribute('stroke-opacity', (0.05 + dominance * 0.07).toFixed(3));

    inner.setAttribute('stroke', color);
    inner.setAttribute('stroke-opacity', (0.17 + dominance * 0.13).toFixed(3));

    line.setAttribute('stroke', color);
    // Dash: solid when one side dominates, dashed when contested
    const dash = dominance > 0.35 ? 'none' : '6,4';
    line.setAttribute('stroke-dasharray', dash);
    line.setAttribute('class',
      `fg-line front-line-global ${revWins ? 'front-rev' : 'front-gov'}`);
  }

  function render(provinces) {
    const svg    = document.getElementById('game-map');
    const group  = document.getElementById('provinces-group');
    const labels = document.getElementById('labels-group');
    const defs   = ensureDefs(svg);

    group.innerHTML  = '';
    labels.innerHTML = '';

    // Pre-compute all bboxes
    provinces.forEach(p => { boundingBoxes[p.id] = computeBBox(p.points); });

    // Initialise territory clipPaths immediately (rAF will keep them updated)
    if (!currentFrontPts) currentFrontPts = computeTargetFrontPoints(provinces);
    ensureAndUpdateTerritoryClips(defs, currentFrontPts);

    // Province fills: clip-based, never use per-province gradients
    const revColor = `rgb(${REV_DEEP.join(',')})`;
    const govColor = `rgb(${GOV_DEEP.join(',')})`;

    // ── Full-canvas background rects ──────────────────────────────────
    // The entire group is masked by the world boundary clip so nothing
    // can ever render outside the 0,0 → 800,520 viewBox.
    group.setAttribute('clip-path', 'url(#clip-world)');

    // 1) Solid base rect (no clip) fills the entire canvas so no dark
    //    HTML background ever shows through province seams.
    const baseBg = document.createElementNS(SVG_NS, 'rect');
    baseBg.setAttribute('x', '0');        baseBg.setAttribute('y', '0');
    baseBg.setAttribute('width', '800'); baseBg.setAttribute('height', '520');
    baseBg.setAttribute('fill', govColor);
    baseBg.setAttribute('pointer-events', 'none');
    group.appendChild(baseBg);

    // 2) Covers every pixel of the 800×520 canvas with the correct faction
    // colour, eliminating any grey gaps between province polygons.
    // These use the same global clip-paths as provinces so they update
    // automatically when the front line moves.
    ['rev', 'gov'].forEach(side => {
      const bg = document.createElementNS(SVG_NS, 'rect');
      bg.setAttribute('x', '0');        bg.setAttribute('y', '0');
      bg.setAttribute('width', '800'); bg.setAttribute('height', '520');
      bg.setAttribute('fill', side === 'rev' ? revColor : govColor);
      bg.setAttribute('clip-path', `url(#clip-${side}-side)`);
      bg.setAttribute('pointer-events', 'none');
      group.appendChild(bg);
    });

    // ── Gap-filler click / hover catcher ────────────────────────────────
    // A transparent rect spanning the full canvas inserted RIGHT AFTER the
    // coloured background fills but BEFORE any province hit polygon.
    // Province hit polygons (added later = higher DOM z-order) still
    // intercept all clicks inside their shapes.  This rect only fires when
    // a click/hover lands in a seam between polygons where no hit poly
    // exists — it then routes to the nearest province centroid.
    const gapCatcher = document.createElementNS(SVG_NS, 'rect');
    gapCatcher.setAttribute('x', '0');        gapCatcher.setAttribute('y', '0');
    gapCatcher.setAttribute('width', '800'); gapCatcher.setAttribute('height', '520');
    gapCatcher.setAttribute('fill', 'transparent');
    gapCatcher.setAttribute('id', 'map-gap-catcher');

    const findNearest = pt => {
      let nearest = null, minD2 = Infinity;
      provinces.forEach(p => {
        const dx = p.cx - pt.x, dy = p.cy - pt.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) { minD2 = d2; nearest = p; }
      });
      return { prov: nearest, dist2: minD2 };
    };

    gapCatcher.addEventListener('click', e => {
      const pt = svgCoords(svg, e);
      const { prov } = findNearest(pt);
      if (prov) { UI.showProvincePanel(prov.id); selectProvince(prov.id); }
    });
    gapCatcher.addEventListener('mousemove', e => {
      const pt = svgCoords(svg, e);
      const { prov, dist2 } = findNearest(pt);
      if (prov && dist2 < 70 * 70) { showTooltip(prov, e); moveTooltip(e); }
      else hideTooltip();
    });
    gapCatcher.addEventListener('mouseleave', hideTooltip);
    group.appendChild(gapCatcher);

    provinces.forEach(prov => {
      createOrUpdateClip(defs, prov);

      // Revolution half — left-of-front area
      const revFill = document.createElementNS(SVG_NS, 'polygon');
      revFill.setAttribute('points', prov.points);
      revFill.setAttribute('fill', revColor);
      revFill.setAttribute('stroke', 'none');
      revFill.setAttribute('clip-path', 'url(#clip-rev-side)');
      revFill.setAttribute('pointer-events', 'none');

      // Government half — right-of-front area
      const govFill = document.createElementNS(SVG_NS, 'polygon');
      govFill.setAttribute('points', prov.points);
      govFill.setAttribute('fill', govColor);
      govFill.setAttribute('stroke', 'none');
      govFill.setAttribute('clip-path', 'url(#clip-gov-side)');
      govFill.setAttribute('pointer-events', 'none');

      // Province border (stroke only, on top of fills)
      const poly = document.createElementNS(SVG_NS, 'polygon');
      poly.setAttribute('points', prov.points);
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', '#0a0d14');
      poly.setAttribute('stroke-width', '1.5');
      poly.setAttribute('stroke-linejoin', 'miter');
      poly.setAttribute('class', 'province');
      poly.setAttribute('id', 'prov-' + prov.id);

      // (terrain texture overlay removed — caused internal lines inside provinces)

      // Transparent hit-area polygon
      const hit = document.createElementNS(SVG_NS, 'polygon');
      hit.setAttribute('points', prov.points);
      hit.setAttribute('fill', 'transparent');
      hit.setAttribute('stroke', 'none');
      hit.setAttribute('id', 'prov-hit-' + prov.id);
      hit.setAttribute('class', 'province-hit');

      hit.addEventListener('mouseenter', e => showTooltip(prov, e));
      hit.addEventListener('mousemove',  e => moveTooltip(e));
      hit.addEventListener('mouseleave', hideTooltip);
      hit.addEventListener('click', () => {
        UI.showProvincePanel(prov.id);
        selectProvince(prov.id);
      });

      group.appendChild(revFill);
      group.appendChild(govFill);
      group.appendChild(poly);
      group.appendChild(hit);

      // Labels
      const iconTxt = document.createElementNS(SVG_NS, 'text');
      iconTxt.setAttribute('x', prov.cx);
      iconTxt.setAttribute('y', prov.cy - 10);
      iconTxt.setAttribute('class', 'prov-type-icon');
      iconTxt.setAttribute('pointer-events', 'none');
      iconTxt.textContent = prov.emoji || '';

      const nameTxt = document.createElementNS(SVG_NS, 'text');
      nameTxt.setAttribute('x', prov.cx);
      nameTxt.setAttribute('y', prov.cy + 5);
      nameTxt.setAttribute('class', 'prov-label');
      nameTxt.setAttribute('pointer-events', 'none');
      nameTxt.textContent = prov.name;

      labels.appendChild(iconTxt);
      labels.appendChild(nameTxt);
    });

    // Start smooth rAF animation loop
    startFrontAnimation();
    // Draw the stroke line immediately (rAF only redraws on movement)
    updateGlobalFrontLine(provinces);
    // Draw city dots on top
    renderCityDots(provinces);
    // Activate scroll-wheel zoom (no-op on repeated calls)
    initZoom();
  }

  function updateProvince(prov) {
    // Province coloring is driven by global territory clipPaths — no per-province
    // gradient needed.  The rAF loop keeps everything in sync automatically.
    // We still need to trigger a rAF clip update when game data changes fast.
    const defs = document.getElementById('game-map')?.querySelector('defs');
    if (defs && currentFrontPts) ensureAndUpdateTerritoryClips(defs, currentFrontPts);
  }

  // ---- Battle icons ----
  function showBattleIcon(provId, icon) {
    icon = icon || '⚔';
    const prov = Game.state.provinces.find(p => p.id === provId);
    if (!prov) return;
    const iconsGroup = document.getElementById('icons-group');
    const existing = document.getElementById('icon-' + provId);
    if (existing) existing.remove();

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('id', 'icon-' + provId);

    const circle = document.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', prov.cx); circle.setAttribute('cy', prov.cy);
    circle.setAttribute('r', '13');
    circle.setAttribute('fill', 'rgba(0,0,0,0.65)');
    circle.setAttribute('stroke', '#d4a017');
    circle.setAttribute('stroke-width', '1.5');
    g.appendChild(circle);

    const txt = document.createElementNS(SVG_NS, 'text');
    txt.setAttribute('x', prov.cx); txt.setAttribute('y', prov.cy + 5);
    txt.setAttribute('font-size', '13');
    txt.setAttribute('class', 'battle-icon');
    txt.setAttribute('pointer-events', 'none');
    txt.textContent = icon;
    g.appendChild(txt);
    iconsGroup.appendChild(g);

    const t0 = Date.now();
    function fade() {
      const elapsed = Date.now() - t0;
      if (elapsed > 3500) { g.remove(); return; }
      g.setAttribute('opacity', 1 - elapsed / 3500);
      requestAnimationFrame(fade);
    }
    requestAnimationFrame(fade);
  }

  function clearBattleIcons() {
    const ig = document.getElementById('icons-group');
    if (ig) ig.innerHTML = '';
  }

  // ---- Tooltip ----
  let tooltip = null;

  function showTooltip(prov, event) {
    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.id = 'prov-tooltip';
      tooltip.style.cssText = [
        'position:fixed;z-index:600;background:rgba(6,8,14,0.97);',
        'border:1px solid #232630;border-left:3px solid #d4a017;',
        'padding:10px 14px;pointer-events:none;border-radius:2px;',
        'font-family:"Courier New",monospace;font-size:11px;color:#cdd0d8;',
        'max-width:230px;line-height:1.7;box-shadow:0 6px 24px rgba(0,0,0,0.8);'
      ].join('');
      document.body.appendChild(tooltip);
    }

    const ctrl = prov.control;
    const side = ctrl > 70 ? '🔴 Революция' : ctrl < 30 ? '🔵 Режим' : '⚔ Линия фронта';
    const barR  = Math.round(ctrl / 10);
    const barB  = 10 - barR;
    const barStr = '<span style="color:#e04040">' + '█'.repeat(barR) + '</span>' +
                   '<span style="color:#4080d0">' + '█'.repeat(barB) + '</span>';

    tooltip.innerHTML = `
      <div style="color:#f0f4ff;font-weight:bold;font-size:13px;margin-bottom:1px">${prov.emoji || ''} ${prov.name}</div>
      <div style="color:#555;font-size:9px;letter-spacing:.15em;margin-bottom:8px;border-bottom:1px solid #1e2128;padding-bottom:5px">${prov.typeLabel}</div>
      <div style="margin-bottom:7px">
        <div style="font-size:9px;color:#666;margin-bottom:2px;letter-spacing:.1em">КОНТРОЛЬ</div>
        <div style="font-size:12px;font-weight:bold;color:${ctrl>50?'#e04040':'#4090d0'}">${side}</div>
        <div style="font-size:9px;margin-top:3px">${barStr} ${ctrl}%</div>
      </div>
      <div style="display:grid;grid-template-columns:auto auto;gap:2px 12px;font-size:10px;color:#99a">
        <span style="color:#555">Население</span><span>${prov.population}k</span>
        <span style="color:#555">Заводы</span><span>${prov.factories}</span>
        <span style="color:#555">Гарнизон</span><span>${prov.garrison}</span>
        <span style="color:#555">Укреплений</span><span>${prov.fortification}/10</span>
      </div>
      <div style="color:#484848;font-size:9px;margin-top:7px">Клик — подробнее</div>
    `;
    tooltip.style.display = 'block';
    moveTooltip(event);
  }

  function moveTooltip(e) {
    if (!tooltip || tooltip.style.display === 'none') return;
    const x = e.clientX + 18;
    const y = e.clientY - 14;
    tooltip.style.left = Math.min(x, window.innerWidth  - 250) + 'px';
    tooltip.style.top  = Math.min(y, window.innerHeight - 200) + 'px';
  }

  function hideTooltip() {
    if (tooltip) tooltip.style.display = 'none';
  }

  // ---- Control percent helpers ----
  function getRevControlPercent(provinces) {
    return Math.round(provinces.filter(p => p.control >= 60).length / provinces.length * 100);
  }
  function getGovControlPercent(provinces) {
    return Math.round(provinces.filter(p => p.control <= 40).length / provinces.length * 100);
  }

  // ---- Select highlight ----
  function selectProvince(id) {
    if (selectedProvince) {
      const prev = document.getElementById('prov-hit-' + selectedProvince);
      if (prev) { prev.setAttribute('stroke', 'none'); prev.setAttribute('stroke-width', '0'); }
    }
    selectedProvince = id;
    const el = document.getElementById('prov-hit-' + id);
    if (el) { el.setAttribute('stroke', '#ffffff'); el.setAttribute('stroke-width', '2.5'); }
  }

  function deselectProvince() {
    if (selectedProvince) {
      const el = document.getElementById('prov-hit-' + selectedProvince);
      if (el) { el.setAttribute('stroke', 'none'); el.setAttribute('stroke-width', '0'); }
      selectedProvince = null;
    }
  }

  // ---- City dots & panel ----
  let cityPanelEl = null;

  function renderCityDots(provinces) {
    const svg = document.getElementById('game-map');
    if (!svg) return;

    let cg = document.getElementById('cities-group');
    if (cg) cg.innerHTML = '';
    else {
      cg = document.createElementNS(SVG_NS, 'g');
      cg.setAttribute('id', 'cities-group');
      svg.appendChild(cg);
    }

    provinces.forEach(prov => {
      if (!prov.cities || !prov.cities.length) return;
      prov.cities.forEach(city => {
        // City color: determined by city X position vs. front line X within province
        // (matches the same logic used by getCityOwner in game.js)
        const bbox = boundingBoxes[prov.id];
        let dotColor, glowColor;
        if (bbox) {
          const frontX = bbox.x + (prov.control / 100) * bbox.width;
          const dz = 5; // dead-zone pixels — same as getCityOwner
          if (city.x < frontX - dz) {
            dotColor = '#e04040'; glowColor = 'rgba(224,64,64,0.25)';
          } else if (city.x > frontX + dz) {
            dotColor = '#4090d0'; glowColor = 'rgba(64,144,208,0.25)';
          } else {
            dotColor = '#d4a017'; glowColor = 'rgba(212,160,23,0.22)';
          }
        } else {
          // Fallback before bbox is computed
          const ctrl = prov.control;
          if (ctrl >= 60) { dotColor = '#e04040'; glowColor = 'rgba(224,64,64,0.25)'; }
          else if (ctrl <= 40) { dotColor = '#4090d0'; glowColor = 'rgba(64,144,208,0.25)'; }
          else { dotColor = '#d4a017'; glowColor = 'rgba(212,160,23,0.22)'; }
        }

        // Glow halo
        const glow = document.createElementNS(SVG_NS, 'circle');
        glow.setAttribute('cx', city.x);
        glow.setAttribute('cy', city.y);
        glow.setAttribute('r', '9');
        glow.setAttribute('fill', glowColor);
        glow.setAttribute('pointer-events', 'none');
        cg.appendChild(glow);

        // Main dot
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('cx', city.x);
        dot.setAttribute('cy', city.y);
        dot.setAttribute('r', '4');
        dot.setAttribute('fill', dotColor);
        dot.setAttribute('stroke', '#07090d');
        dot.setAttribute('stroke-width', '1.5');
        dot.setAttribute('class', 'city-dot');
        dot.setAttribute('id', 'city-dot-' + city.id);
        dot.style.cursor = 'pointer';

        dot.addEventListener('click', e => {
          e.stopPropagation();
          showCityPanel(city, prov, e);
        });
        dot.addEventListener('mouseenter', () => {
          dot.setAttribute('r', '6');
          dot.setAttribute('fill', '#f8f0a0');
        });
        dot.addEventListener('mouseleave', () => {
          dot.setAttribute('r', '4');
          dot.setAttribute('fill', dotColor);
        });
        cg.appendChild(dot);

        // City name label — offset below dot, not overlapping province name (cx/cy)
        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', city.x);
        lbl.setAttribute('y', city.y + 14);
        lbl.setAttribute('class', 'city-label');
        lbl.setAttribute('pointer-events', 'none');
        lbl.textContent = city.name;
        cg.appendChild(lbl);
      });
    });
  }

  // Called every tick to refresh city dot colors as front line moves
  function updateCityDotColors(provinces) {
    provinces.forEach(prov => {
      if (!prov.cities) return;
      const bbox = boundingBoxes[prov.id];
      prov.cities.forEach(city => {
        let dotColor;
        if (bbox) {
          const frontX = bbox.x + (prov.control / 100) * bbox.width;
          const dz = 5;
          if (city.x < frontX - dz)      dotColor = '#e04040';
          else if (city.x > frontX + dz) dotColor = '#4090d0';
          else                            dotColor = '#d4a017';
        } else {
          const ctrl = prov.control;
          dotColor = ctrl >= 60 ? '#e04040' : ctrl <= 40 ? '#4090d0' : '#d4a017';
        }
        const dot = document.getElementById('city-dot-' + city.id);
        if (dot) dot.setAttribute('fill', dotColor);
      });
    });
  }

  function showCityPanel(city, prov, event) {
    if (!cityPanelEl) {
      cityPanelEl = document.createElement('div');
      cityPanelEl.id = 'city-panel';
      document.body.appendChild(cityPanelEl);
    }

    cityPanelEl.innerHTML = `
      <div class="cp-header">
        <div class="cp-title">${city.name}</div>
        <button class="cp-close" id="city-panel-close">✕</button>
      </div>
      <div class="cp-type">${city.typeLabel || ''}</div>
      <div class="cp-province">📍 ${prov.name}</div>
      <div class="cp-desc">${city.desc}</div>
      <div class="cp-stats">
        <div class="cp-stat">
          <span class="cp-stat-label">НАСЕЛЕНИЕ</span>
          <span class="cp-stat-val">${city.population}тыс.</span>
        </div>
      </div>
    `;

    const px = Math.min(event.clientX + 14, window.innerWidth  - 262);
    const py = Math.min(event.clientY - 10, window.innerHeight - 200);
    cityPanelEl.style.left    = px + 'px';
    cityPanelEl.style.top     = py + 'px';
    cityPanelEl.style.display = 'block';

    document.getElementById('city-panel-close').onclick = () => {
      cityPanelEl.style.display = 'none';
    };
  }

  /** Returns the pre-computed bounding box for a province, or null. */
  function getProvinceBBox(provId) {
    return boundingBoxes[provId] || null;
  }

  // ================================================================
  // MAP ZOOM — mouse-wheel zoom centred on cursor position.
  // Manipulates the SVG viewBox; svgCoords() reads it back so
  // all click / hover routing stays correct at any zoom level.
  // ================================================================
  const ZOOM_MIN = 1;      // 1× = full map visible
  const ZOOM_MAX = 5;      // 5× = maximum zoom
  const ZOOM_STEP = 1.18;  // multiplier per wheel tick
  let   zoomInitialised = false;

  // Pan state (for drag-to-pan)
  let panActive = false, panStart = null, panVBStart = null;

  function getVB(svg) {
    const vb = svg.viewBox.baseVal;
    return { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  }

  function setVB(svg, x, y, w, h) {
    // clamp so the viewport never shows outside the 800×520 canvas
    w = Math.max(800 / ZOOM_MAX, Math.min(800, w));
    h = w * (520 / 800);
    x = Math.max(0, Math.min(800 - w, x));
    y = Math.max(0, Math.min(520 - h, y));
    svg.setAttribute('viewBox', `${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`);
  }

  function resetZoom(svg) {
    svg.setAttribute('viewBox', '0 0 800 520');
  }

  function initZoom() {
    if (zoomInitialised) return;
    zoomInitialised = true;

    const container = document.getElementById('map-container');
    const svg       = document.getElementById('game-map');
    if (!container || !svg) return;

    // ---- Wheel → zoom ----
    container.addEventListener('wheel', e => {
      e.preventDefault();
      const rect  = svg.getBoundingClientRect();
      const vb    = getVB(svg);
      // Mouse position in SVG viewBox space
      const mx = vb.x + (e.clientX - rect.left) * (vb.w / rect.width);
      const my = vb.y + (e.clientY - rect.top)  * (vb.h / rect.height);
      // New viewport size
      const factor = e.deltaY > 0 ? ZOOM_STEP : (1 / ZOOM_STEP);
      const newW   = vb.w * factor;
      const newH   = newW * (520 / 800);
      // Keep the point under the cursor stationary
      const ratio  = newW / vb.w;
      const newX   = mx - (mx - vb.x) * ratio;
      const newY   = my - (my - vb.y) * ratio;
      setVB(svg, newX, newY, newW, newH);
    }, { passive: false });

    // ---- Middle-click / right-click drag → pan ----
    container.addEventListener('mousedown', e => {
      if (e.button !== 1 && e.button !== 2) return;
      e.preventDefault();
      panActive   = true;
      panStart    = { x: e.clientX, y: e.clientY };
      panVBStart  = getVB(svg);
      container.style.cursor = 'grabbing';
    });
    window.addEventListener('mousemove', e => {
      if (!panActive) return;
      const rect  = svg.getBoundingClientRect();
      const vb    = getVB(svg);
      const dx    = (e.clientX - panStart.x) * (vb.w / rect.width);
      const dy    = (e.clientY - panStart.y) * (vb.h / rect.height);
      setVB(svg, panVBStart.x - dx, panVBStart.y - dy, panVBStart.w, panVBStart.h);
    });
    window.addEventListener('mouseup', e => {
      if (!panActive) return;
      panActive = false;
      container.style.cursor = '';
    });
    container.addEventListener('contextmenu', e => {
      if (panActive) e.preventDefault();
    });

    // ---- Double-click → reset zoom ----
    container.addEventListener('dblclick', e => {
      resetZoom(svg);
    });

    // ---- Zoom indicator tooltip ----
    const zoomHint = document.createElement('div');
    zoomHint.id = 'map-zoom-hint';
    zoomHint.style.cssText = [
      'position:absolute;bottom:32px;right:8px;z-index:500;',
      'background:rgba(6,8,14,0.82);color:#888;font-size:10px;',
      'font-family:"Courier New",monospace;letter-spacing:.08em;',
      'padding:3px 8px;border-radius:2px;pointer-events:none;',
      'border:1px solid #1e2230;opacity:0;transition:opacity .3s;'
    ].join('');
    container.appendChild(zoomHint);

    let hintTimer;
    function showZoomHint() {
      const vb  = getVB(svg);
      const pct = Math.round((800 / vb.w) * 100);
      zoomHint.textContent = `${pct}% (2× ЛКМ — сброс)`;
      zoomHint.style.opacity = '1';
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { zoomHint.style.opacity = '0'; }, 1400);
    }
    container.addEventListener('wheel', showZoomHint, { passive: true });
  }

  return {
    render,
    updateProvince,
    updateGlobalFrontLine,
    showBattleIcon,
    clearBattleIcons,
    getRevControlPercent,
    getGovControlPercent,
    selectProvince,
    deselectProvince,
    renderCityDots,
    updateCityDotColors,
    getProvinceBBox
  };
})();
