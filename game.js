'use strict';
/* Stranded in Space — original PewPlay rescue game.
   Drift with real inertia, rescue every stranded passenger in the sector,
   blast coral raiders with the turrets, cut asteroids with the laser
   (bullets bounce off rock), then jump through the violet ring.
   Rescue-service identity: mint paper, deep teal ink, coral accents;
   zero bars, mode panel top-left, big score top-centre, hull/laser
   panel bottom-centre, red fullscreen top-right, floating stick +
   ghost LASER/BRAKE/JUMP on touch. */
(function () {
  var VIEW_W = 960, VIEW_H = 600, ZOOM = 1, DPR = 1;
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    var W = window.innerWidth, H = window.innerHeight;
    ZOOM = clamp(Math.min(W / 960, H / 600), 0.55, 1.15);
    VIEW_W = W / ZOOM; VIEW_H = H / ZOOM;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    cam.x = clamp(cam.x, 0, Math.max(0, WORLD_W - VIEW_W));
    cam.y = clamp(cam.y, 0, Math.max(0, WORLD_H - VIEW_H));
  }
  var WORLD_W = 2600, WORLD_H = 1800;
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function $(id) { return document.getElementById(id); }
  var el = {
    hud: $('hud'), start: $('start'), overlay: $('overlay'), banner: $('banner'),
    hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    sbScore: $('sb-score'), sbRescued: $('sb-rescued'), sbSector: $('sb-sector'),
    btnFs: $('btn-fullscreen'), stickZone: $('stick-zone'), hint: $('hint'),
    hullFill: $('hull-fill'), hullNum: $('hull-num'), heatFill: $('heat-fill'), heatNum: $('heat-num'),
    log: $('log'), record: $('record'),
    ovTitle: $('ov-title'), ovName: $('ov-name'), ovText: $('ov-text'), ovStats: $('ov-stats'),
    ovMain: $('ov-main'), btnPlay: $('btn-play'), btnContinue: $('btn-continue'),
    btnPause: $('btn-pause'), btnSound: $('btn-sound'),
    btnLaser: $('btn-laser'), btnBrake: $('btn-brake'), btnJump: $('btn-jump'),
    stick: $('stick'), stickKnob: $('stick-knob')
  };

  function lsGet(k, d) { try { var v = localStorage.getItem('stranded-in-space:' + k); return v === null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem('stranded-in-space:' + k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem('stranded-in-space:' + k); } catch (e) {} }

  var MODES = {
    gentle:    { label: 'Gentle',       hull: 130, raiderSpeed: 0.82, boltDmg: 6,  raiderHp: 2, spawnEvery: 8,  repairChance: 0.45, mult: 1 },
    classic:   { label: 'Classic',      hull: 100, raiderSpeed: 1,    boltDmg: 8,  raiderHp: 3, spawnEvery: 6.5, repairChance: 0.3,  mult: 1 },
    overdrive: { label: 'Overdrive ×1.5', hull: 100, raiderSpeed: 1.18, boltDmg: 10, raiderHp: 3, spawnEvery: 5.5, repairChance: 0.3, mult: 1.5 }
  };
  var mode = MODES[lsGet('mode', 'classic')] ? lsGet('mode', 'classic') : 'classic';
  var muted = lsGet('muted', '0') === '1';
  var best = { gentle: { score: 0, sector: 0 }, classic: { score: 0, sector: 0 }, overdrive: { score: 0, sector: 0 } };
  try { var b = JSON.parse(lsGet('best', '{}')); for (var k in best) if (b[k]) best[k] = b[k]; } catch (e) {}
  var savedRun = null;
  try { savedRun = JSON.parse(lsGet('run', 'null')); } catch (e) { savedRun = null; }
  if (!savedRun || !MODES[savedRun.mode]) savedRun = null;

  /* ---------- audio (all synthesized) ---------- */
  var AC = null;
  function audio() {
    if (muted) return null;
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    var ac = audio(); if (!ac) return;
    var t = ac.currentTime + (delay || 0);
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, delay) {
    var ac = audio(); if (!ac) return;
    var t = ac.currentTime + (delay || 0);
    var len = Math.max(1, (dur * ac.sampleRate) | 0);
    var buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ac.createBufferSource(); src.buffer = buf;
    var g = ac.createGain(); g.gain.value = vol || 0.15;
    var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start(t);
  }
  var sShoot = function () { tone(880, 0.09, 'square', 0.035, 420); };
  var sLaser = function () { tone(1400, 0.12, 'sawtooth', 0.03, 900); };
  var sBoom = function () { noise(0.35, 0.2); tone(120, 0.3, 'triangle', 0.14, 45); };
  var sRock = function () { noise(0.25, 0.14); tone(90, 0.25, 'triangle', 0.1, 40); };
  var sRescue = function () { tone(660, 0.14, 'sine', 0.12); tone(880, 0.14, 'sine', 0.12, null, 0.1); tone(1320, 0.22, 'sine', 0.12, null, 0.2); };
  var sHurt = function () { tone(180, 0.18, 'square', 0.1, 90); noise(0.15, 0.1); };
  var sPickup = function () { tone(990, 0.12, 'sine', 0.11); tone(1480, 0.16, 'sine', 0.11, null, 0.08); };
  var sJump = function () { tone(220, 0.7, 'sine', 0.14, 1760); tone(440, 0.7, 'triangle', 0.08, 3520, 0.05); };
  var sBounce = function () { tone(520, 0.06, 'triangle', 0.04, 700); };

  /* ---------- helpers ---------- */
  function rand(a, b) { return a + Math.random() * (b - a); }
  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  // deterministic starfield per sector
  function mulberry(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- game state ---------- */
  var state = 'start'; // start | play | pause | over
  var sector = 1, score = 0, rescuedTotal = 0, kills = 0;
  var ship, pods, raiders, rocks, bullets, bolts, pickups, parts, texts, stars, nebulae;
  var jumpRing, cam = { x: 0, y: 0 }, shake = 0, time = 0;
  var spawnTimer = 0, fireTimer = 0, laserTimer = 0, turretFlip = 0;
  var heat = 0, overheated = false, laserOn = false, laserEnd = null;
  var bannerTimer = null, lastLogAt = 0;

  function M() { return MODES[mode]; }
  function award(n) { score += Math.round(n * M().mult); }
  function log(msg, force) {
    var now = performance.now();
    if (!force && now - lastLogAt < 900) return;
    lastLogAt = now; el.log.textContent = msg;
  }
  function banner(msg) {
    el.banner.textContent = msg;
    el.banner.classList.remove('hidden');
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { el.banner.classList.add('hidden'); }, 2200);
  }

  function makeRock(x, y, r) {
    var pts = [], n = 9 + (Math.random() * 4 | 0);
    for (var i = 0; i < n; i++) pts.push(rand(0.72, 1.08));
    return { x: x, y: y, vx: rand(-16, 16), vy: rand(-16, 16), r: r,
      hp: r > 44 ? 3 : r > 28 ? 2 : 1, maxHp: r > 44 ? 3 : r > 28 ? 2 : 1,
      rot: rand(0, 6.28), vr: rand(-0.25, 0.25), pts: pts, flash: 0 };
  }
  function makeRaider(x, y) {
    return { x: x, y: y, vx: 0, vy: 0, r: 22, hp: M().raiderHp + (sector >= 4 ? 1 : 0),
      maxHp: M().raiderHp + (sector >= 4 ? 1 : 0), orbitDir: Math.random() < 0.5 ? 1 : -1,
      shootT: rand(1.4, 2.8), tele: 0, flash: 0, wob: rand(0, 6.28) };
  }
  function freeSpot(minFromShip, tries) {
    for (var i = 0; i < (tries || 40); i++) {
      var x = rand(140, WORLD_W - 140), y = rand(140, WORLD_H - 140);
      if (dist2(x, y, ship.x, ship.y) < minFromShip * minFromShip) continue;
      var ok = true;
      for (var j = 0; j < rocks.length; j++)
        if (dist2(x, y, rocks[j].x, rocks[j].y) < Math.pow(rocks[j].r + 90, 2)) { ok = false; break; }
      if (ok) return { x: x, y: y };
    }
    return { x: rand(200, WORLD_W - 200), y: rand(200, WORLD_H - 200) };
  }

  function genSector(n) {
    sector = n;
    ship.x = WORLD_W / 2; ship.y = WORLD_H / 2; ship.vx = 0; ship.vy = 0;
    ship.invuln = 1.2; heat = 0; overheated = false;
    pods = []; raiders = []; rocks = []; bullets = []; bolts = []; pickups = []; parts = []; texts = [];
    var rng = mulberry(1234 + n * 777);
    stars = []; nebulae = [];
    for (var i = 0; i < 340; i++) stars.push({ x: rng() * WORLD_W, y: rng() * WORLD_H, r: rng() * 1.8 + 0.5, p: rng() < 0.5 ? 0.45 : 0.75 });
    for (var j = 0; j < 7; j++) nebulae.push({ x: rng() * WORLD_W, y: rng() * WORLD_H, r: 220 + rng() * 320, hue: [174, 16, 42, 205][j % 4] });

    var nRocks = Math.min(10 + n * 2, 24);
    for (var a = 0; a < nRocks; a++) {
      var rp = { x: rand(120, WORLD_W - 120), y: rand(120, WORLD_H - 120) };
      if (dist2(rp.x, rp.y, ship.x, ship.y) < 340 * 340) { a--; continue; }
      rocks.push(makeRock(rp.x, rp.y, rand(34, 64)));
    }
    var nPods = Math.min(3 + n - 1, 7);
    for (var p = 0; p < nPods; p++) {
      var pp = freeSpot(520);
      pods.push({ x: pp.x, y: pp.y, vx: rand(-7, 7), vy: rand(-7, 7), r: 20, phase: rand(0, 6.28), saved: false });
    }
    var jp = freeSpot(900);
    jumpRing = { x: jp.x, y: jp.y, r: 74 };
    var nRaiders = Math.min(2 + n - 1, 5);
    for (var r2 = 0; r2 < nRaiders; r2++) {
      var sp = freeSpot(620);
      raiders.push(makeRaider(sp.x, sp.y));
    }
    spawnTimer = M().spawnEvery;
    cam.x = clamp(ship.x - VIEW_W / 2, 0, Math.max(0, WORLD_W - VIEW_W));
    cam.y = clamp(ship.y - VIEW_H / 2, 0, Math.max(0, WORLD_H - VIEW_H));
    saveRun();
    syncHud();
  }

  function saveRun() {
    savedRun = { mode: mode, sector: sector, score: score, hull: Math.round(ship.hull), rescued: rescuedTotal, kills: kills };
    lsSet('run', JSON.stringify(savedRun));
    syncContinue();
  }
  function clearRun() { savedRun = null; lsDel('run'); syncContinue(); }

  /* ---------- input ---------- */
  var keys = {};
  var aim = { x: VIEW_W / 2 + 200, y: VIEW_H / 2, active: false };
  var mouseFire = false, mouseLaser = false, touchFire = false, laserToggle = false, brakeTouch = false;
  var stickVec = { x: 0, y: 0, id: null };
  var aimTouchId = null;

  function aimWorld() { return { x: cam.x + aim.x, y: cam.y + aim.y }; }
  function nearest(list, maxD) {
    var bestE = null, bd = maxD * maxD;
    for (var i = 0; i < list.length; i++) {
      var d = dist2(list[i].x, list[i].y, ship.x, ship.y);
      if (d < bd) { bd = d; bestE = list[i]; }
    }
    return bestE;
  }
  function thrustVec() {
    var x = 0, y = 0;
    if (keys.ArrowLeft || keys.KeyA) x -= 1;
    if (keys.ArrowRight || keys.KeyD) x += 1;
    if (keys.ArrowUp || keys.KeyW) y -= 1;
    if (keys.ArrowDown || keys.KeyS) y += 1;
    if (stickVec.id !== null) { x += stickVec.x; y += stickVec.y; }
    var len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x: x, y: y };
  }
  function braking() { return !!(keys.Space || keys.ShiftLeft || keys.ShiftRight || brakeTouch); }
  function inRing() { return dist2(ship.x, ship.y, jumpRing.x, jumpRing.y) < jumpRing.r * jumpRing.r; }
  function allRescued() { return pods.every(function (p) { return p.saved; }); }

  /* ---------- effects ---------- */
  function burst(x, y, color, n, speed) {
    if (reduced) n = Math.min(n, 5);
    for (var i = 0; i < n; i++) {
      var a = rand(0, 6.283), s = rand(speed * 0.3, speed);
      parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.35, 0.8), t: 0, color: color, r: rand(2, 4.5) });
    }
  }
  function floatText(x, y, msg, color) { texts.push({ x: x, y: y, msg: msg, color: color, t: 0 }); }

  function dropPickup(x, y, forceKind) {
    var kind = forceKind;
    if (!kind) {
      var roll = Math.random();
      if (roll < M().repairChance) kind = 'repair';
      else if (roll < M().repairChance + 0.22) kind = 'star';
      else return;
    }
    pickups.push({ x: x, y: y, vx: rand(-24, 24), vy: rand(-24, 24), kind: kind, t: 0, r: 16 });
  }

  function hurtShip(dmg, why) {
    if (state !== 'play' || ship.invuln > 0) return;
    ship.hull -= dmg;
    ship.flash = 0.25;
    if (!reduced) shake = Math.max(shake, 7);
    sHurt();
    burst(ship.x, ship.y, '#ff6b5e', 10, 160);
    if (ship.hull <= 0) { ship.hull = 0; gameOver(); }
    else log('Hull hit! ' + Math.ceil(ship.hull / ship.maxHull * 100) + '% left' + (why ? ' — ' + why : '') + '.');
    syncHud();
  }

  function killRaider(r) {
    kills++;
    award(100);
    floatText(r.x, r.y - 26, '+' + Math.round(100 * M().mult), '#ffe45e');
    burst(r.x, r.y, '#ff6b5e', 22, 240);
    burst(r.x, r.y, '#ffe45e', 10, 170);
    sBoom();
    dropPickup(r.x, r.y);
    log('Raider destroyed! +' + Math.round(100 * M().mult));
  }
  function breakRock(rk) {
    award(rk.r > 44 ? 50 : 25);
    floatText(rk.x, rk.y - rk.r - 8, '+' + Math.round((rk.r > 44 ? 50 : 25) * M().mult), '#cfd6ff');
    burst(rk.x, rk.y, '#9aa1c7', 18, 190);
    sRock();
    if (rk.r > 44) {
      for (var i = 0; i < 2; i++) {
        var a = rand(0, 6.283);
        var child = makeRock(rk.x + Math.cos(a) * rk.r * 0.5, rk.y + Math.sin(a) * rk.r * 0.5, rk.r * 0.6);
        child.vx = rk.vx + Math.cos(a) * 42; child.vy = rk.vy + Math.sin(a) * 42;
        rocks.push(child);
      }
      log('Asteroid split in two — keep cutting!');
    } else {
      if (Math.random() < 0.4) dropPickup(rk.x, rk.y);
      log('Asteroid cleared.');
    }
  }

  /* ---------- simulation (fixed step) ---------- */
  function step(h) {
    time += h;
    var tv = thrustVec();
    var ACC = 300;
    ship.vx += tv.x * ACC * h;
    ship.vy += tv.y * ACC * h;
    var damp = braking() ? 2.4 : 0.14;
    var f = Math.exp(-damp * h);
    ship.vx *= f; ship.vy *= f;
    var spd = Math.hypot(ship.vx, ship.vy), MAXS = 360;
    if (spd > MAXS) { ship.vx *= MAXS / spd; ship.vy *= MAXS / spd; }
    ship.x += ship.vx * h; ship.y += ship.vy * h;
    ship.x = clamp(ship.x, 40, WORLD_W - 40);
    ship.y = clamp(ship.y, 40, WORLD_H - 40);
    if (spd > 24) ship.face = Math.atan2(ship.vy, ship.vx);
    ship.thrusting = (tv.x !== 0 || tv.y !== 0);
    ship.thrustAng = Math.atan2(tv.y, tv.x);
    if (ship.invuln > 0) ship.invuln -= h;
    if (ship.flash > 0) ship.flash -= h;
    if (shake > 0) shake = Math.max(0, shake - h * 26);

    /* camera follows with a soft lead */
    var tx = clamp(ship.x + ship.vx * 0.35 - VIEW_W / 2, 0, Math.max(0, WORLD_W - VIEW_W));
    var ty = clamp(ship.y + ship.vy * 0.35 - VIEW_H / 2, 0, Math.max(0, WORLD_H - VIEW_H));
    cam.x += (tx - cam.x) * Math.min(1, h * 5);
    cam.y += (ty - cam.y) * Math.min(1, h * 5);

    /* weapons */
    var aw = aimWorld();
    var wantFire = mouseFire || touchFire || keys.KeyF;
    var wantLaser = mouseLaser || laserToggle || keys.KeyG;
    if (keys.KeyF) { var nr = nearest(raiders, 760); if (nr) aw = { x: nr.x + nr.vx * 0.25, y: nr.y + nr.vy * 0.25 }; }
    if (keys.KeyG) { var nk = nearest(rocks, 640) || nearest(raiders, 640); if (nk) aw = { x: nk.x, y: nk.y }; }
    ship.aimAng = Math.atan2(aw.y - ship.y, aw.x - ship.x);

    fireTimer -= h;
    if (wantFire && !wantLaser && fireTimer <= 0) {
      fireTimer = 1 / 8;
      turretFlip = 1 - turretFlip;
      var side = turretFlip ? 1 : -1;
      var px = ship.x + Math.cos(ship.aimAng + side * 1.15) * 26;
      var py = ship.y + Math.sin(ship.aimAng + side * 1.15) * 26;
      bullets.push({ x: px, y: py, vx: Math.cos(ship.aimAng) * 700 + ship.vx * 0.35,
        vy: Math.sin(ship.aimAng) * 700 + ship.vy * 0.35, life: 1.15, bounces: 0 });
      sShoot();
    }

    laserOn = false; laserEnd = null;
    if (wantLaser && !overheated) {
      laserOn = true;
      heat += 34 * h;
      if (heat >= 100) { heat = 100; overheated = true; log('Laser overheated! Let it cool.', true); }
      laserTimer -= h;
      if (laserTimer <= 0) { laserTimer = 0.14; sLaser(); }
      /* trace the beam to the first hit */
      var RANGE = 540, dx = Math.cos(ship.aimAng), dy = Math.sin(ship.aimAng);
      var hitD = RANGE, hitRock = null, hitRaider = null;
      rocks.concat(raiders).forEach(function (e) {
        var ex = e.x - ship.x, ey = e.y - ship.y;
        var along = ex * dx + ey * dy;
        if (along < 0 || along > RANGE) return;
        var perp = Math.abs(ex * dy - ey * dx);
        if (perp < e.r && along < hitD) { hitD = along; hitRock = rocks.indexOf(e) >= 0 ? e : null; hitRaider = hitRock ? null : e; }
      });
      laserEnd = { x: ship.x + dx * hitD, y: ship.y + dy * hitD };
      if (hitRock) {
        hitRock.hp -= h * 1.15; hitRock.flash = 0.1;
        burst(laserEnd.x, laserEnd.y, '#ffe45e', 1, 90);
        if (hitRock.hp <= 0) { rocks.splice(rocks.indexOf(hitRock), 1); breakRock(hitRock); }
      } else if (hitRaider) {
        hitRaider.hp -= h * 1.6; hitRaider.flash = 0.1;
        if (hitRaider.hp <= 0) { raiders.splice(raiders.indexOf(hitRaider), 1); killRaider(hitRaider); }
      }
    } else {
      heat = Math.max(0, heat - 38 * h);
      if (overheated && heat < 35) { overheated = false; log('Laser ready again.'); }
    }

    /* bullets */
    for (var bi = bullets.length - 1; bi >= 0; bi--) {
      var bl = bullets[bi];
      bl.x += bl.vx * h; bl.y += bl.vy * h; bl.life -= h;
      var dead = bl.life <= 0 || bl.x < 0 || bl.x > WORLD_W || bl.y < 0 || bl.y > WORLD_H;
      if (!dead) for (var ri = 0; ri < raiders.length; ri++) {
        var rd = raiders[ri];
        if (dist2(bl.x, bl.y, rd.x, rd.y) < Math.pow(rd.r + 4, 2)) {
          dead = true; rd.hp -= 1; rd.flash = 0.12;
          burst(bl.x, bl.y, '#ffd166', 6, 150);
          if (rd.hp <= 0) { raiders.splice(ri, 1); killRaider(rd); }
          break;
        }
      }
      if (!dead) for (var ki = 0; ki < rocks.length; ki++) {
        var rk2 = rocks[ki];
        if (dist2(bl.x, bl.y, rk2.x, rk2.y) < rk2.r * rk2.r) {
          if (bl.bounces >= 2) { dead = true; burst(bl.x, bl.y, '#cfd6ff', 4, 110); break; }
          var nx = (bl.x - rk2.x) / rk2.r, ny = (bl.y - rk2.y) / rk2.r;
          var dot = bl.vx * nx + bl.vy * ny;
          bl.vx = (bl.vx - 2 * dot * nx) * 0.85;
          bl.vy = (bl.vy - 2 * dot * ny) * 0.85;
          bl.x = rk2.x + nx * (rk2.r + 3); bl.y = rk2.y + ny * (rk2.r + 3);
          bl.bounces++;
          burst(bl.x, bl.y, '#cfd6ff', 4, 110);
          sBounce();
          break;
        }
      }
      if (dead) bullets.splice(bi, 1);
    }

    /* raiders */
    for (var i2 = raiders.length - 1; i2 >= 0; i2--) {
      var r = raiders[i2];
      var ddx = ship.x - r.x, ddy = ship.y - r.y;
      var dd = Math.hypot(ddx, ddy) || 1;
      var ux = ddx / dd, uy = ddy / dd;
      var orbitR = 235;
      var radial = dd > orbitR + 30 ? 1 : dd < orbitR - 50 ? -0.7 : 0;
      var RS = 168 * M().raiderSpeed;
      var tvx = (ux * radial + -uy * r.orbitDir * 0.85) * RS;
      var tvy = (uy * radial + ux * r.orbitDir * 0.85) * RS;
      r.vx += (tvx - r.vx) * Math.min(1, h * 1.6);
      r.vy += (tvy - r.vy) * Math.min(1, h * 1.6);
      r.x += r.vx * h; r.y += r.vy * h;
      r.x = clamp(r.x, 40, WORLD_W - 40); r.y = clamp(r.y, 40, WORLD_H - 40);
      r.face = Math.atan2(ddy, ddx);
      if (r.flash > 0) r.flash -= h;
      /* shooting with a telegraph glow */
      if (dd < 560) {
        r.shootT -= h;
        r.tele = r.shootT < 0.45 ? 1 - Math.max(0, r.shootT) / 0.45 : 0;
        if (r.shootT <= 0) {
          r.shootT = rand(2.1, 3.3) / M().raiderSpeed;
          var lead = dd / 320;
          var bx = ship.x + ship.vx * lead * 0.55 - r.x, by = ship.y + ship.vy * lead * 0.55 - r.y;
          var bl2 = Math.hypot(bx, by) || 1;
          bolts.push({ x: r.x + bx / bl2 * 24, y: r.y + by / bl2 * 24, vx: bx / bl2 * 320, vy: by / bl2 * 320, life: 2.6 });
          tone(340, 0.14, 'sawtooth', 0.045, 170);
        }
      } else r.tele = 0;
      /* ram */
      if (dd < r.r + ship.r - 4) {
        var push = 190;
        ship.vx += -ux * push; ship.vy += -uy * push;
        r.vx += ux * push; r.vy += uy * push;
        hurtShip(12, 'raider rammed you');
        r.hp -= 1; r.flash = 0.15;
        if (r.hp <= 0) { raiders.splice(i2, 1); killRaider(r); }
      }
    }
    /* reinforcements while passengers remain */
    if (!allRescued()) {
      spawnTimer -= h;
      var cap = Math.min(2 + sector, 6);
      if (spawnTimer <= 0) {
        spawnTimer = M().spawnEvery;
        if (raiders.length < cap) {
          var sp2 = freeSpot(760);
          raiders.push(makeRaider(sp2.x, sp2.y));
          log('Another raider on the radar ▲');
        }
      }
    }

    /* enemy bolts */
    for (var bo = bolts.length - 1; bo >= 0; bo--) {
      var bolt = bolts[bo];
      bolt.x += bolt.vx * h; bolt.y += bolt.vy * h; bolt.life -= h;
      var bdead = bolt.life <= 0;
      if (!bdead && dist2(bolt.x, bolt.y, ship.x, ship.y) < Math.pow(ship.r - 2, 2)) {
        bdead = true; hurtShip(M().boltDmg, 'raider fire');
      }
      if (!bdead) for (var k2 = 0; k2 < rocks.length; k2++) {
        if (dist2(bolt.x, bolt.y, rocks[k2].x, rocks[k2].y) < rocks[k2].r * rocks[k2].r) {
          bdead = true; burst(bolt.x, bolt.y, '#ff9d8a', 4, 110); break;
        }
      }
      if (bdead) bolts.splice(bo, 1);
    }

    /* asteroids drift + ship collision */
    for (var a2 = 0; a2 < rocks.length; a2++) {
      var rock = rocks[a2];
      rock.x += rock.vx * h; rock.y += rock.vy * h; rock.rot += rock.vr * h;
      if (rock.flash > 0) rock.flash -= h;
      if (rock.x < rock.r || rock.x > WORLD_W - rock.r) rock.vx *= -1;
      if (rock.y < rock.r || rock.y > WORLD_H - rock.r) rock.vy *= -1;
      rock.x = clamp(rock.x, rock.r, WORLD_W - rock.r);
      rock.y = clamp(rock.y, rock.r, WORLD_H - rock.r);
      var cd = Math.hypot(ship.x - rock.x, ship.y - rock.y);
      if (cd < rock.r + ship.r - 6 && cd > 0) {
        var cnx = (ship.x - rock.x) / cd, cny = (ship.y - rock.y) / cd;
        ship.x = rock.x + cnx * (rock.r + ship.r - 6);
        ship.y = rock.y + cny * (rock.r + ship.r - 6);
        var rel = (ship.vx - rock.vx) * cnx + (ship.vy - rock.vy) * cny;
        if (rel < 0) {
          ship.vx -= 1.7 * rel * cnx; ship.vy -= 1.7 * rel * cny;
          if (rel < -95) hurtShip(10, 'asteroid impact — brake with Space');
          else if (rel < -40) { sBounce(); log('Scraped an asteroid. Careful!'); }
        }
      }
    }

    /* passenger pods */
    for (var p2 = 0; p2 < pods.length; p2++) {
      var pod = pods[p2];
      if (pod.saved) continue;
      pod.phase += h * 2.4;
      pod.x += pod.vx * h; pod.y += pod.vy * h;
      pod.x = clamp(pod.x, 60, WORLD_W - 60); pod.y = clamp(pod.y, 60, WORLD_H - 60);
      if (dist2(pod.x, pod.y, ship.x, ship.y) < Math.pow(ship.r + pod.r + 6, 2)) {
        pod.saved = true; rescuedTotal++;
        award(250);
        floatText(pod.x, pod.y - 34, '+' + Math.round(250 * M().mult) + ' rescued!', '#7dffce');
        burst(pod.x, pod.y, '#7dffce', 18, 170);
        sRescue();
        var left = pods.filter(function (q) { return !q.saved; }).length;
        if (left === 0) { banner('All rescued! Jump ring ◆ is open'); log('Everyone is aboard! Fly into the violet jump ring ◆ and press Space.', true); }
        else log('Passenger rescued! ' + left + ' still stranded ●');
        syncHud();
      }
    }

    /* pickups */
    for (var u = pickups.length - 1; u >= 0; u--) {
      var pk = pickups[u];
      pk.t += h;
      var pd = Math.hypot(ship.x - pk.x, ship.y - pk.y);
      if (pd < 110 && pd > 1) { pk.vx += (ship.x - pk.x) / pd * 340 * h; pk.vy += (ship.y - pk.y) / pd * 340 * h; }
      pk.vx *= Math.exp(-1.4 * h); pk.vy *= Math.exp(-1.4 * h);
      pk.x += pk.vx * h; pk.y += pk.vy * h;
      if (pd < ship.r + pk.r) {
        if (pk.kind === 'repair') {
          var healed = Math.min(ship.maxHull - ship.hull, 26);
          ship.hull += healed;
          floatText(ship.x, ship.y - 40, '+' + Math.round(healed) + ' hull', '#7dffce');
          log('Repair kit used: hull +' + Math.round(healed) + '.');
        } else {
          award(150);
          floatText(ship.x, ship.y - 40, '★ +' + Math.round(150 * M().mult), '#ffe45e');
          log('Bonus star collected ★');
        }
        burst(pk.x, pk.y, pk.kind === 'repair' ? '#7dffce' : '#ffe45e', 12, 150);
        sPickup(); syncHud();
        pickups.splice(u, 1);
      } else if (pk.t > 15) pickups.splice(u, 1);
    }

    /* particles + floating texts */
    for (var e2 = parts.length - 1; e2 >= 0; e2--) {
      var pt = parts[e2]; pt.t += h;
      pt.x += pt.vx * h; pt.y += pt.vy * h;
      pt.vx *= Math.exp(-2.2 * h); pt.vy *= Math.exp(-2.2 * h);
      if (pt.t > pt.life) parts.splice(e2, 1);
    }
    for (var t2 = texts.length - 1; t2 >= 0; t2--) {
      texts[t2].t += h; texts[t2].y -= 34 * h;
      if (texts[t2].t > 1.25) texts.splice(t2, 1);
    }

    el.btnJump.classList.toggle('hidden', !(allRescued() && inRing()));
    syncBars();
  }

  /* ---------- drawing ---------- */
  function isLight() { return false; } // deep-teal rescue night in both site themes
  function starPath(x, y, r) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
      var px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
  function drawShip(x, y, scale) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    if (ship.thrusting && state === 'play') {
      ctx.save(); ctx.rotate(ship.thrustAng + Math.PI);
      var fl = reduced ? 26 : 26 + Math.sin(time * 34) * 7;
      ctx.beginPath(); ctx.moveTo(20, -8); ctx.lineTo(20 + fl, 0); ctx.lineTo(20, 8); ctx.closePath();
      ctx.fillStyle = '#ffb347'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(20, -4.5); ctx.lineTo(20 + fl * 0.6, 0); ctx.lineTo(20, 4.5); ctx.closePath();
      ctx.fillStyle = '#ffe45e'; ctx.fill();
      ctx.restore();
    }
    /* turret nubs aim together */
    for (var i = 0; i < 4; i++) {
      var ta = ship.aimAng + (i - 1.5) * 0.5;
      var tx2 = Math.cos(i * Math.PI / 2 + 0.78) * 24, ty2 = Math.sin(i * Math.PI / 2 + 0.78) * 24;
      ctx.save(); ctx.translate(tx2, ty2); ctx.rotate(ta);
      ctx.fillStyle = '#3c4060'; ctx.fillRect(0, -3.5, 17, 7);
      ctx.fillStyle = '#ffe45e'; ctx.fillRect(14, -3.5, 3.5, 7);
      ctx.restore();
      ctx.beginPath(); ctx.arc(tx2, ty2, 7, 0, 6.283); ctx.fillStyle = '#565d8f'; ctx.fill();
    }
    ctx.beginPath(); ctx.arc(0, 0, 27, 0, 6.283);
    ctx.fillStyle = ship.flash > 0 ? '#ffd9d4' : '#2ee6c8'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#159a82'; ctx.stroke();
    /* coral scarf */
    ctx.beginPath();
    ctx.moveTo(-24, 13); ctx.quadraticCurveTo(0, 26, 24, 13);
    ctx.lineTo(20, 24); ctx.quadraticCurveTo(0, 33, -20, 24); ctx.closePath();
    ctx.fillStyle = '#ff6b5e'; ctx.fill();
    ctx.beginPath();
    var sway = reduced ? 0 : Math.sin(time * 5) * 3;
    ctx.moveTo(-20, 20); ctx.quadraticCurveTo(-36, 26 + sway, -40, 38 + sway);
    ctx.lineTo(-28, 40 + sway); ctx.quadraticCurveTo(-26, 30, -14, 26); ctx.closePath();
    ctx.fillStyle = '#e04a3e'; ctx.fill();
    /* glass dome + pilot */
    ctx.beginPath(); ctx.arc(0, -4, 16.5, 0, 6.283); ctx.fillStyle = '#b8fff2'; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#159a82'; ctx.stroke();
    ctx.beginPath(); ctx.arc(-1, -2, 7.5, 0, 6.283); ctx.fillStyle = '#9b6bff'; ctx.fill();
    ctx.beginPath(); ctx.arc(1.5, -4, 2.6, 0, 6.283); ctx.fillStyle = '#10142e'; ctx.fill();
    ctx.beginPath(); ctx.arc(2.4, -5, 0.9, 0, 6.283); ctx.fillStyle = '#fff'; ctx.fill();
    /* star antenna */
    ctx.strokeStyle = '#159a82'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(10, -22); ctx.lineTo(16, -34); ctx.stroke();
    starPath(17, -38, 6.5); ctx.fillStyle = '#ffe45e'; ctx.fill();
    if (ship.invuln > 0 && state === 'play') {
      ctx.beginPath(); ctx.arc(0, 0, 37, 0, 6.283);
      ctx.strokeStyle = 'rgba(184,255,242,.75)'; ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 6]); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }
  function drawPod(pod) {
    var pulse = reduced ? 0 : Math.sin(pod.phase) * 4;
    ctx.save(); ctx.translate(pod.x, pod.y);
    ctx.beginPath(); ctx.arc(0, 0, 30 + pulse, 0, 6.283);
    ctx.strokeStyle = 'rgba(125,255,206,.8)'; ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 6]); ctx.stroke(); ctx.setLineDash([]);
    ctx.rotate(Math.sin(pod.phase * 0.4) * 0.18);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-23, -14, 46, 28, 14); else ctx.rect(-23, -14, 46, 28);
    ctx.fillStyle = '#7dffce'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#159a82'; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 9.5, 0, 6.283); ctx.fillStyle = '#eafff6'; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 1, 4.6, 0, 6.283); ctx.fillStyle = '#9b6bff'; ctx.fill();
    ctx.beginPath(); ctx.arc(1.6, -0.5, 1.5, 0, 6.283); ctx.fillStyle = '#10142e'; ctx.fill();
    ctx.fillStyle = '#0b5c4c';
    ctx.beginPath(); ctx.arc(-16, 0, 2.6, 0, 6.283); ctx.fill();
    ctx.beginPath(); ctx.arc(16, 0, 2.6, 0, 6.283); ctx.fill();
    ctx.restore();
  }
  function drawRaider(r) {
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.face || 0);
    if (r.tele > 0) {
      ctx.beginPath(); ctx.arc(24, 0, 5 + r.tele * 7, 0, 6.283);
      ctx.fillStyle = 'rgba(255,107,94,' + (0.35 + r.tele * 0.55) + ')'; ctx.fill();
    }
    ctx.beginPath(); ctx.moveTo(26, 0); ctx.lineTo(-18, -19); ctx.lineTo(-10, 0); ctx.lineTo(-18, 19); ctx.closePath();
    ctx.fillStyle = r.flash > 0 ? '#ffe0da' : '#ff6b5e'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#a82e24'; ctx.stroke();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(16,20,46,.55)'; ctx.lineWidth = 5;
    for (var i = -2; i < 3; i++) { ctx.beginPath(); ctx.moveTo(i * 11 - 6, -22); ctx.lineTo(i * 11 + 6, 22); ctx.stroke(); }
    ctx.restore();
    ctx.beginPath(); ctx.arc(4, 0, 6.5, 0, 6.283); ctx.fillStyle = '#10142e'; ctx.fill();
    ctx.beginPath(); ctx.arc(6, -2, 2.2, 0, 6.283); ctx.fillStyle = '#ffe45e'; ctx.fill();
    ctx.restore();
    if (r.hp < r.maxHp) {
      ctx.fillStyle = 'rgba(10,6,28,.65)'; ctx.fillRect(r.x - 20, r.y - 34, 40, 6);
      ctx.fillStyle = '#ff6b5e'; ctx.fillRect(r.x - 19, r.y - 33, 38 * Math.max(0, r.hp / r.maxHp), 4);
    }
  }
  function drawRock(rk) {
    ctx.save(); ctx.translate(rk.x, rk.y); ctx.rotate(rk.rot);
    ctx.beginPath();
    for (var i = 0; i < rk.pts.length; i++) {
      var a = i / rk.pts.length * 6.283, rr = rk.r * rk.pts[i];
      var px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = rk.flash > 0 ? '#c9cdea' : '#5b5f7d'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#343856'; ctx.stroke();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(16,20,46,.4)'; ctx.lineWidth = 4;
    for (var j = -3; j < 4; j++) { ctx.beginPath(); ctx.moveTo(j * rk.r * 0.45 - rk.r, rk.r); ctx.lineTo(j * rk.r * 0.45 + rk.r * 0.4, -rk.r); ctx.stroke(); }
    ctx.restore();
    /* cracks grow as the laser cuts */
    var dmg = 1 - Math.max(0, rk.hp) / rk.maxHp;
    if (dmg > 0.12) {
      ctx.strokeStyle = '#ffe45e'; ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-rk.r * 0.5, -rk.r * 0.3);
      ctx.lineTo(-rk.r * 0.1, 0); ctx.lineTo(rk.r * 0.25, -rk.r * 0.2);
      if (dmg > 0.45) { ctx.moveTo(-rk.r * 0.1, 0); ctx.lineTo(rk.r * 0.1, rk.r * 0.45); }
      if (dmg > 0.72) { ctx.moveTo(rk.r * 0.25, -rk.r * 0.2); ctx.lineTo(rk.r * 0.55, rk.r * 0.25); }
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawRing() {
    var open = allRescued();
    var pulse = reduced ? 0 : Math.sin(time * 3.2) * 5;
    ctx.save(); ctx.translate(jumpRing.x, jumpRing.y);
    ctx.beginPath(); ctx.arc(0, 0, jumpRing.r + (open ? pulse : 0), 0, 6.283);
    ctx.strokeStyle = open ? '#c4a8ff' : 'rgba(155,107,255,.55)';
    ctx.lineWidth = open ? 6 : 4;
    if (!open) ctx.setLineDash([12, 10]);
    ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(0, 0, jumpRing.r - 16, 0, 6.283);
    ctx.strokeStyle = open ? 'rgba(196,168,255,.85)' : 'rgba(155,107,255,.35)';
    ctx.lineWidth = 3; ctx.stroke();
    /* chevrons pointing in */
    ctx.fillStyle = open ? '#c4a8ff' : 'rgba(155,107,255,.6)';
    for (var i = 0; i < 4; i++) {
      ctx.save(); ctx.rotate(i * Math.PI / 2 + (reduced ? 0 : time * 0.5));
      ctx.beginPath();
      ctx.moveTo(jumpRing.r - 34, -9); ctx.lineTo(jumpRing.r - 48, 0); ctx.lineTo(jumpRing.r - 34, 9);
      ctx.lineTo(jumpRing.r - 40, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.font = '800 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = open ? '#e9defc' : 'rgba(233,222,252,.75)';
    var left = pods.filter(function (p) { return !p.saved; }).length;
    ctx.fillText(open ? '◆ JUMP ◆' : '◆ ' + left + ' to rescue', 0, 6);
    ctx.restore();
  }
  function edgeArrow(x, y, color, glyph) {
    var sx = x - cam.x, sy = y - cam.y;
    if (sx > 46 && sx < VIEW_W - 46 && sy > 46 && sy < VIEW_H - 46) return;
    var cx = VIEW_W / 2, cy = VIEW_H / 2;
    var ang = Math.atan2(sy - cy, sx - cx);
    var ex = clamp(sx, 46, VIEW_W - 46), ey = clamp(sy, 46, VIEW_H - 46);
    /* keep the arrow on the screen edge along the direction */
    var tEdge = Math.min(
      Math.abs((VIEW_W / 2 - 46) / (Math.cos(ang) || 0.0001)),
      Math.abs((VIEW_H / 2 - 46) / (Math.sin(ang) || 0.0001)));
    ex = cx + Math.cos(ang) * tEdge; ey = cy + Math.sin(ang) * tEdge;
    ctx.save(); ctx.translate(ex, ey);
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, 6.283);
    ctx.fillStyle = 'rgba(10,6,28,.72)'; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = color; ctx.stroke();
    ctx.save(); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(2, -6); ctx.lineTo(2, 6); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.restore();
    ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = color; ctx.fillText(glyph, -6, 4.5);
    ctx.restore();
  }

  function draw() {
    var light = isLight();
    ctx.setTransform(DPR * ZOOM, 0, 0, DPR * ZOOM, 0, 0);
    ctx.fillStyle = '#0b2233';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.save();
    if (shake > 0) ctx.translate(rand(-shake, shake), rand(-shake, shake));
    /* nebulae + parallax stars */
    nebulae.forEach(function (nb) {
      var nx = nb.x - cam.x * 0.55, ny = nb.y - cam.y * 0.55;
      if (nx < -nb.r || nx > VIEW_W + nb.r || ny < -nb.r || ny > VIEW_H + nb.r) return;
      var g = ctx.createRadialGradient(nx, ny, 0, nx, ny, nb.r);
      g.addColorStop(0, 'hsla(' + nb.hue + ',85%,62%,' + (light ? 0.16 : 0.2) + ')');
      g.addColorStop(1, 'hsla(' + nb.hue + ',85%,62%,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(nx, ny, nb.r, 0, 6.283); ctx.fill();
    });
    stars.forEach(function (s) {
      var sx = s.x - cam.x * s.p, sy = s.y - cam.y * s.p;
      sx = ((sx % VIEW_W) + VIEW_W) % VIEW_W;
      sy = ((sy % VIEW_H) + VIEW_H) % VIEW_H;
      ctx.globalAlpha = 0.45 + s.p * 0.55;
      ctx.fillStyle = '#f4f7ff';
      ctx.beginPath(); ctx.arc(sx, sy, s.r, 0, 6.283); ctx.fill();
    });
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.translate(-cam.x, -cam.y);
    /* sector boundary */
    ctx.strokeStyle = 'rgba(125,255,206,.45)'; ctx.lineWidth = 4;
    ctx.setLineDash([18, 14]);
    ctx.strokeRect(24, 24, WORLD_W - 48, WORLD_H - 48);
    ctx.setLineDash([]);
    drawRing();
    pods.forEach(function (p) { if (!p.saved) drawPod(p); });
    pickups.forEach(function (pk) {
      if (pk.t > 12 && Math.floor(pk.t * 5) % 2 === 0) return;
      ctx.save(); ctx.translate(pk.x, pk.y);
      if (pk.kind === 'repair') {
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(-15, -15, 30, 30, 7); else ctx.rect(-15, -15, 30, 30);
        ctx.fillStyle = '#eafff6'; ctx.fill();
        ctx.lineWidth = 3; ctx.strokeStyle = '#159a82'; ctx.stroke();
        ctx.fillStyle = '#159a82';
        ctx.fillRect(-3.5, -10, 7, 20); ctx.fillRect(-10, -3.5, 20, 7);
      } else {
        starPath(0, 0, 17); ctx.fillStyle = '#ffe45e'; ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = '#c9930a'; ctx.stroke();
      }
      ctx.restore();
    });
    rocks.forEach(drawRock);
    raiders.forEach(drawRaider);
    /* bullets + bolts */
    bullets.forEach(function (bl) {
      ctx.strokeStyle = '#ffe45e'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bl.x - bl.vx * 0.022, bl.y - bl.vy * 0.022);
      ctx.lineTo(bl.x, bl.y); ctx.stroke();
    });
    bolts.forEach(function (bolt) {
      ctx.beginPath(); ctx.arc(bolt.x, bolt.y, 6, 0, 6.283);
      ctx.fillStyle = '#ff6b5e'; ctx.fill();
      ctx.beginPath(); ctx.arc(bolt.x, bolt.y, 2.6, 0, 6.283);
      ctx.fillStyle = '#fff'; ctx.fill();
    });
    /* laser beam */
    if (laserOn && laserEnd) {
      var flick = reduced ? 0 : rand(-1.5, 1.5);
      ctx.strokeStyle = 'rgba(255,228,94,.35)'; ctx.lineWidth = 11; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.lineTo(laserEnd.x, laserEnd.y + flick); ctx.stroke();
      ctx.strokeStyle = '#ffe45e'; ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.lineTo(laserEnd.x, laserEnd.y + flick); ctx.stroke();
      ctx.strokeStyle = '#fffbe8'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(ship.x, ship.y); ctx.lineTo(laserEnd.x, laserEnd.y + flick); ctx.stroke();
      ctx.beginPath(); ctx.arc(laserEnd.x, laserEnd.y, 8, 0, 6.283);
      ctx.fillStyle = 'rgba(255,228,94,.8)'; ctx.fill();
    }
    parts.forEach(function (pt) {
      ctx.globalAlpha = 1 - pt.t / pt.life;
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, 6.283); ctx.fill();
    });
    ctx.globalAlpha = 1;
    drawShip(ship.x, ship.y, 1);
    ctx.font = '800 17px system-ui, sans-serif'; ctx.textAlign = 'center';
    texts.forEach(function (t) {
      ctx.globalAlpha = 1 - t.t / 1.25;
      ctx.fillStyle = t.color;
      ctx.fillText(t.msg, t.x, t.y);
    });
    ctx.globalAlpha = 1;
    ctx.restore();

    /* radar edge arrows (screen space) */
    pods.forEach(function (p) { if (!p.saved) edgeArrow(p.x, p.y, '#7dffce', '●'); });
    raiders.slice().sort(function (a, b2) {
      return dist2(a.x, a.y, ship.x, ship.y) - dist2(b2.x, b2.y, ship.x, ship.y);
    }).slice(0, 6).forEach(function (r) { edgeArrow(r.x, r.y, '#ff8a7d', '▲'); });
    edgeArrow(jumpRing.x, jumpRing.y, '#c4a8ff', '◆');
    ctx.restore();
  }

  /* ---------- HUD / flow ---------- */
  function syncBars() {
    var hp = clamp(ship.hull / ship.maxHull * 100, 0, 100);
    el.hullFill.style.width = hp + '%';
    el.hullFill.classList.toggle('low', hp <= 30);
    el.hullNum.textContent = Math.ceil(hp) + '%';
    el.heatFill.style.width = heat + '%';
    el.heatFill.classList.toggle('hot', overheated);
    el.heatNum.textContent = overheated ? 'HOT!' : heat > 4 ? Math.round(heat) + '%' : 'ready';
  }
  function syncHud() {
    var saved = pods.filter(function (p) { return p.saved; }).length;
    el.sbScore.textContent = fmt(score);
    el.sbRescued.textContent = '● ' + saved + '/' + pods.length + ' rescued';
    el.sbSector.textContent = 'Sector ' + sector;
    el.hudModeName.textContent = M().label;
    var b = best[mode];
    el.hudModeSub.textContent = 'Rescue ● · jump ◆' + (b.score > 0 ? ' · Best ' + fmt(b.score) : '');
    syncBars();
  }
  function syncModeButtons() {
    var btns = document.querySelectorAll('[data-mode]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-mode') === mode;
      btns[i].classList.toggle('on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    syncRecord(); syncContinue();
  }
  function syncRecord() {
    var b = best[mode];
    el.record.textContent = b.score > 0
      ? 'Best (' + M().label + '): ' + fmt(b.score) + ' points · reached sector ' + b.sector
      : 'No rescues yet in ' + M().label + ' — the passengers are waiting.';
  }
  function syncContinue() {
    if (savedRun) {
      el.btnContinue.textContent = 'Continue sector ' + savedRun.sector + ' · ' + fmt(savedRun.score) + ' pts (' + MODES[savedRun.mode].label + ')';
      el.btnContinue.classList.remove('hidden');
    } else el.btnContinue.classList.add('hidden');
  }
  function syncSound() {
    el.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    el.btnSound.setAttribute('aria-pressed', muted ? 'false' : 'true');
    el.btnSound.style.opacity = muted ? '0.45' : '1';
  }
  function showOverlay(title, name, text, stats, mainLabel) {
    el.ovTitle.textContent = title;
    el.ovName.textContent = name;
    el.ovText.textContent = text;
    el.ovStats.innerHTML = stats.map(function (s) {
      return '<dt>' + s[0] + '</dt><dd>' + s[1] + '</dd>';
    }).join('');
    el.ovMain.textContent = mainLabel;
    el.overlay.classList.remove('hidden');
    el.ovMain.focus();
  }
  function hideOverlay() { el.overlay.classList.add('hidden'); }

  function newShip() {
    ship = { x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, r: 27,
      hull: M().hull, maxHull: M().hull, face: 0, aimAng: 0,
      thrusting: false, thrustAng: 0, invuln: 0, flash: 0 };
  }
  function startGame(fromRun) {
    if (fromRun && savedRun) {
      mode = savedRun.mode;
      score = savedRun.score; rescuedTotal = savedRun.rescued || 0; kills = savedRun.kills || 0;
      newShip();
      ship.hull = clamp(savedRun.hull, 1, ship.maxHull);
      genSector(savedRun.sector);
    } else {
      score = 0; rescuedTotal = 0; kills = 0;
      newShip();
      genSector(1);
    }
    state = 'play';
    el.start.classList.add('hidden');
    el.hud.classList.remove('hidden');
    el.btnPause.classList.remove('hidden');
    el.log.classList.remove('hidden');
    el.hint.classList.toggle('hidden', document.body.classList.contains('touch'));
    hideOverlay();
    syncModeButtons(); syncHud();
    banner('Sector ' + sector + ' — rescue ' + pods.length + ' passengers ●');
    log('Sector ' + sector + ': rescue ' + pods.length + ' stranded passengers ●, then jump ◆.', true);
    draw();
  }
  function toStart() {
    state = 'start';
    el.hud.classList.add('hidden');
    el.btnPause.classList.add('hidden');
    el.log.classList.add('hidden');
    el.hint.classList.add('hidden');
    el.banner.classList.add('hidden');
    el.start.classList.remove('hidden');
    hideOverlay();
    syncModeButtons();
  }
  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause';
    showOverlay('Paused', 'Holding position',
      'Sector ' + sector + ' · ' + pods.filter(function (p) { return p.saved; }).length + '/' + pods.length +
      ' rescued · hull ' + Math.ceil(ship.hull / ship.maxHull * 100) + '%. The drift will wait for you.',
      [['Score', fmt(score)], ['Sector', sector], ['Passengers rescued', rescuedTotal], ['Raiders destroyed', kills]],
      'Resume rescue');
  }
  function resumeGame() {
    if (state !== 'pause') return;
    state = 'play'; hideOverlay();
  }
  function gameOver() {
    state = 'over';
    burst(ship.x, ship.y, '#2ee6c8', 34, 300);
    burst(ship.x, ship.y, '#ff6b5e', 22, 220);
    sBoom();
    var isBest = score > best[mode].score;
    if (isBest) best[mode] = { score: score, sector: sector };
    else if (sector > best[mode].sector) best[mode].sector = sector;
    lsSet('best', JSON.stringify(best));
    clearRun();
    draw();
    showOverlay('Ship lost', 'Stranded… for now',
      'Your rescue ship broke up in sector ' + sector + ' with ' +
      pods.filter(function (p) { return p.saved; }).length + ' of ' + pods.length +
      ' passengers aboard. ' + (isBest ? 'A new best score for ' + M().label + '!' : 'The next crew is already launching.'),
      [['Score', fmt(score)], ['Sector reached', sector], ['Passengers rescued', rescuedTotal],
       ['Raiders destroyed', kills], ['Best (' + M().label + ')', fmt(best[mode].score)]],
      'Rescue again');
    log('Ship lost in sector ' + sector + '. Final score ' + fmt(score) + '.', true);
  }
  function doJump() {
    if (state !== 'play' || !allRescued() || !inRing()) return false;
    var bonus = 500 + Math.round(ship.hull) * 2;
    award(bonus);
    sJump();
    burst(ship.x, ship.y, '#c4a8ff', 30, 320);
    var cleared = sector;
    ship.hull = Math.min(ship.maxHull, ship.hull + 18);
    genSector(sector + 1);
    banner('Sector ' + cleared + ' clear! +' + fmt(Math.round(bonus * M().mult)) + ' — Sector ' + sector);
    log('Jump complete! Sector ' + sector + ': rescue ' + pods.length + ' passengers ●. Hull patched +18.', true);
    syncHud();
    return true;
  }

  /* ---------- events ---------- */
  var modeBtns = document.querySelectorAll('[data-mode]');
  for (var mb = 0; mb < modeBtns.length; mb++) {
    modeBtns[mb].addEventListener('click', function () {
      mode = this.getAttribute('data-mode');
      lsSet('mode', mode);
      syncModeButtons();
    });
  }
  el.btnPlay.addEventListener('click', function () { audio(); startGame(false); });
  el.btnContinue.addEventListener('click', function () { audio(); startGame(true); });
  el.btnPause.addEventListener('click', function () { state === 'pause' ? resumeGame() : pauseGame(); });
  el.btnSound.addEventListener('click', function () {
    muted = !muted; lsSet('muted', muted ? '1' : '0'); syncSound();
    if (!muted) sPickup();
  });
  el.ovMain.addEventListener('click', function () {
    if (state === 'pause') resumeGame(); else startGame(false);
  });
  $('ov-menu').addEventListener('click', toStart);
  el.btnJump.addEventListener('click', function () { doJump(); });
  el.btnLaser.addEventListener('click', function () {
    laserToggle = !laserToggle;
    el.btnLaser.setAttribute('aria-pressed', laserToggle ? 'true' : 'false');
    el.btnLaser.classList.toggle('on', laserToggle);
  });
  el.btnBrake.addEventListener('pointerdown', function (e) {
    e.preventDefault(); brakeTouch = true; el.btnBrake.classList.add('on');
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
    el.btnBrake.addEventListener(ev, function () {
      brakeTouch = false; el.btnBrake.classList.remove('on');
    });
  });
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var root = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (root.requestFullscreen || root.webkitRequestFullscreen));
  }
  function syncFs() { el.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) el.btnFs.classList.add('hidden'); // e.g. iPhone Safari
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  el.btnFs.addEventListener('click', function () {
    var root = document.documentElement, pr = null;
    try {
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else pr = root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen();
    } catch (err) { pr = null; }
    if (pr && pr.catch) pr.catch(function () { el.btnFs.classList.add('hidden'); });
  });

  document.addEventListener('keydown', function (e) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].indexOf(e.code) >= 0 &&
        state === 'play') e.preventDefault();
    if (e.repeat) { keys[e.code] = true; return; }
    keys[e.code] = true;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (state === 'play') pauseGame(); else if (state === 'pause') resumeGame();
    }
    if (e.code === 'KeyM') { muted = !muted; lsSet('muted', muted ? '1' : '0'); syncSound(); }
    if (e.code === 'Space' && state === 'play') doJump();
    if (e.code === 'Enter' && state === 'start') startGame(false);
  });
  document.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () {
    keys = {}; mouseFire = false; mouseLaser = false; touchFire = false;
    if (state === 'play') pauseGame();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'play') pauseGame();
  });

  function canvasPos(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / ZOOM,
             y: (e.clientY - rect.top) / ZOOM };
  }
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  canvas.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch' && e.pointerId !== aimTouchId) return;
    var p = canvasPos(e); aim.x = p.x; aim.y = p.y; aim.active = true;
  });
  canvas.addEventListener('pointerdown', function (e) {
    audio();
    var p = canvasPos(e); aim.x = p.x; aim.y = p.y; aim.active = true;
    if (e.pointerType === 'touch') {
      document.body.classList.add('touch'); el.hint.classList.add('hidden');
      if (aimTouchId === null) { aimTouchId = e.pointerId; touchFire = true; }
    } else if (e.button === 2) mouseLaser = true;
    else if (e.button === 0) mouseFire = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
  });
  function pointerEnd(e) {
    if (e.pointerType === 'touch') {
      if (e.pointerId === aimTouchId) { aimTouchId = null; touchFire = false; }
    } else if (e.button === 2) mouseLaser = false;
    else mouseFire = false;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);

  /* floating stick (touch thrust): appears where the left thumb lands */
  var stickCentre = { x: 0, y: 0 };
  function stickMove(e) {
    var dx = e.clientX - stickCentre.x;
    var dy = e.clientY - stickCentre.y;
    var len = Math.hypot(dx, dy), max = 46;
    if (len > max) { dx *= max / len; dy *= max / len; len = max; }
    stickVec.x = dx / max; stickVec.y = dy / max;
    if (Math.hypot(stickVec.x, stickVec.y) < 0.18) { stickVec.x = 0; stickVec.y = 0; }
    el.stickKnob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  }
  el.stickZone.addEventListener('pointerdown', function (e) {
    if (state !== 'play' || stickVec.id !== null) return;
    e.preventDefault(); audio();
    document.body.classList.add('touch'); el.hint.classList.add('hidden');
    stickVec.id = e.pointerId;
    stickCentre.x = e.clientX; stickCentre.y = e.clientY;
    el.stick.style.left = e.clientX + 'px';
    el.stick.style.top = e.clientY + 'px';
    el.stick.classList.add('active');
    try { el.stickZone.setPointerCapture(e.pointerId); } catch (err) { /* optional */ }
    stickMove(e);
  });
  el.stickZone.addEventListener('pointermove', function (e) {
    if (e.pointerId === stickVec.id) stickMove(e);
  });
  function stickEnd(e) {
    if (e.pointerId !== stickVec.id) return;
    stickVec.id = null; stickVec.x = 0; stickVec.y = 0;
    el.stickKnob.style.transform = '';
    el.stick.classList.remove('active');
    el.stick.style.left = ''; el.stick.style.top = '';
  }
  el.stickZone.addEventListener('pointerup', stickEnd);
  el.stickZone.addEventListener('pointercancel', stickEnd);

  /* ---------- main loop (fixed-step physics) ---------- */
  var last = performance.now(), acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (state === 'play') {
      acc += dt;
      var h = 1 / 120, guard = 0;
      while (acc >= h && guard < 24) { step(h); acc -= h; guard++; }
      if (guard >= 24) acc = 0;
    }
    if (state !== 'start') draw();
  }

  newShip();
  pods = []; raiders = []; rocks = []; bullets = []; bolts = []; pickups = []; parts = []; texts = [];
  stars = []; nebulae = []; jumpRing = { x: 0, y: 0, r: 74 };
  resize();
  window.addEventListener('resize', resize);
  syncModeButtons(); syncSound();
  requestAnimationFrame(frame);

  /* hooks for screenshots/tests */
  window.StrandedInSpace = {
    arrange: function (m) {
      if (m === 'gentle' || m === 'classic' || m === 'overdrive') { mode = m; syncModeButtons(); }
      startGame(false);
      ship.x = WORLD_W / 2; ship.y = WORLD_H / 2; ship.vx = 60; ship.vy = -30; ship.invuln = 0;
      cam.x = clamp(ship.x - VIEW_W / 2, 0, Math.max(0, WORLD_W - VIEW_W));
      cam.y = clamp(ship.y - VIEW_H / 2, 0, Math.max(0, WORLD_H - VIEW_H));
      rocks = [makeRock(ship.x + 330, ship.y - 130, 56), makeRock(ship.x - 360, ship.y + 150, 44),
               makeRock(ship.x + 180, ship.y + 230, 38), makeRock(ship.x - 240, ship.y - 230, 50)];
      pods = [
        { x: ship.x + 300, y: ship.y + 120, vx: 0, vy: 0, r: 20, phase: 1, saved: false },
        { x: ship.x - 330, y: ship.y - 90, vx: 0, vy: 0, r: 20, phase: 3, saved: false },
        { x: ship.x + 90, y: ship.y - 260, vx: 0, vy: 0, r: 20, phase: 5, saved: false }
      ];
      raiders = [makeRaider(ship.x - 300, ship.y + 210), makeRaider(ship.x + 390, ship.y - 230)];
      raiders[0].face = -0.6; raiders[1].face = 2.6;
      pickups = [{ x: ship.x - 150, y: ship.y + 190, vx: 0, vy: 0, kind: 'repair', t: 0, r: 16 },
                 { x: ship.x + 210, y: ship.y - 40, vx: 0, vy: 0, kind: 'star', t: 0, r: 16 }];
      jumpRing = { x: ship.x + 430, y: ship.y + 240, r: 74 };
      score = mode === 'overdrive' ? 2850 : mode === 'gentle' ? 640 : 1420;
      sector = mode === 'overdrive' ? 3 : 1;
      if (m === 'jump') {
        pods.forEach(function (p) { p.saved = true; });
        rescuedTotal = 3;
        jumpRing = { x: ship.x + 250, y: ship.y - 60, r: 74 };
        ship.x = jumpRing.x - 30; ship.y = jumpRing.y + 10; ship.vx = 0; ship.vy = 0;
        cam.x = clamp(ship.x - VIEW_W / 2, 0, Math.max(0, WORLD_W - VIEW_W));
        cam.y = clamp(ship.y - VIEW_H / 2, 0, Math.max(0, WORLD_H - VIEW_H));
        pickups = [];
        banner('All rescued! Jump ring ◆ is open');
        log('Everyone is aboard! Press Space to jump ◆', true);
      } else if (m === 'laser') {
        aim.x = VIEW_W / 2 + 330; aim.y = VIEW_H / 2 - 130;
        mouseLaser = true;
        setTimeout(function () { mouseLaser = false; }, 900);
        log('Laser cutting the asteroid — bullets would just bounce off.', true);
      } else {
        aim.x = VIEW_W / 2 - 300; aim.y = VIEW_H / 2 + 210;
        log('Rescue the mint capsules ● — mind the raiders ▲', true);
      }
      syncHud(); draw();
    },
    state: function () {
      return { state: state, mode: mode, sector: sector, score: score,
        hull: ship.hull, maxHull: ship.maxHull, heat: heat, overheated: overheated,
        ship: { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy },
        pods: pods.map(function (p) { return { x: p.x, y: p.y, saved: p.saved }; }),
        podsLeft: pods.filter(function (p) { return !p.saved; }).length,
        raiders: raiders.map(function (r) { return { x: r.x, y: r.y, vx: r.vx, vy: r.vy, hp: r.hp }; }),
        rocks: rocks.map(function (r) { return { x: r.x, y: r.y, r: r.r, hp: r.hp }; }),
        bullets: bullets.length, bolts: bolts.length, pickups: pickups.length,
        ring: { x: jumpRing.x, y: jumpRing.y, open: allRescued(), inside: inRing() },
        rescuedTotal: rescuedTotal, kills: kills, best: best[mode],
        cam: { x: cam.x, y: cam.y }, laserOn: laserOn };
    },
    start: function () { startGame(false); },
    hurt: function (n) { ship.invuln = 0; hurtShip(n, 'test'); },
    jump: doJump
  };
})();
