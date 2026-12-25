const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const WORLD_SIZE = 6400;
const HALF_WORLD = WORLD_SIZE / 2;
const BLACK_WATER_RADIUS = 420;
const SEA_WATER_RADIUS = 1040;
const WATER_REFILL_INTERVAL = 30.0;

const PONDS = [
  { id: 0, x: -1650, y: -1550, r: 215, level: 260, maxLevel: 260 },
  { id: 1, x: 1650, y: -1450, r: 225, level: 280, maxLevel: 280 },
  { id: 2, x: -1700, y: 1600, r: 210, level: 250, maxLevel: 250 },
  { id: 3, x: 1600, y: 1650, r: 230, level: 280, maxLevel: 280 },
  { id: 4, x: 0, y: -2000, r: 190, level: 240, maxLevel: 240 },
  { id: 5, x: 0, y: 2050, r: 185, level: 240, maxLevel: 240 },
  { id: 6, x: -2100, y: 0, r: 175, level: 220, maxLevel: 220 },
  { id: 7, x: 2150, y: 0, r: 180, level: 220, maxLevel: 220 },
  { id: 8, x: -1150, y: -1150, r: 155, level: 200, maxLevel: 200 },
  { id: 9, x: 1180, y: -1120, r: 160, level: 210, maxLevel: 210 },
  { id: 10, x: -1180, y: 1160, r: 150, level: 190, maxLevel: 190 },
  { id: 11, x: 1150, y: 1200, r: 155, level: 200, maxLevel: 200 },
  { id: 12, x: -650, y: -1650, r: 120, level: 160, maxLevel: 160 },
  { id: 13, x: 680, y: -1680, r: 125, level: 170, maxLevel: 170 },
  { id: 14, x: -690, y: 1640, r: 120, level: 160, maxLevel: 160 },
  { id: 15, x: 660, y: 1660, r: 125, level: 170, maxLevel: 170 },
  { id: 16, x: -1680, y: -620, r: 115, level: 150, maxLevel: 150 },
  { id: 17, x: 1690, y: -650, r: 120, level: 160, maxLevel: 160 },
  { id: 18, x: -1660, y: 650, r: 115, level: 150, maxLevel: 150 },
  { id: 19, x: 1680, y: 640, r: 120, level: 160, maxLevel: 160 },
  { id: 20, x: -2450, y: -2350, r: 130, level: 170, maxLevel: 170 },
  { id: 21, x: 2450, y: -2350, r: 130, level: 170, maxLevel: 170 },
  { id: 22, x: -2450, y: 2350, r: 130, level: 170, maxLevel: 170 },
  { id: 23, x: 2450, y: 2350, r: 130, level: 170, maxLevel: 170 },
  { id: 24, x: -1020, y: -120, r: 105, level: 140, maxLevel: 140 },
  { id: 25, x: 1040, y: 130, r: 105, level: 140, maxLevel: 140 },
  { id: 26, x: -120, y: -1120, r: 100, level: 130, maxLevel: 130 },
  { id: 27, x: 130, y: 1140, r: 100, level: 130, maxLevel: 130 }
];

const RIVERS = [
  { id: 0, x1: -HALF_WORLD, y1: 0, x2: -SEA_WATER_RADIUS, y2: 0, width: 160, fx: 1, fy: 0, level: 500, maxLevel: 500 },
  { id: 1, x1: HALF_WORLD, y1: 0, x2: SEA_WATER_RADIUS, y2: 0, width: 160, fx: -1, fy: 0, level: 500, maxLevel: 500 },
  { id: 2, x1: 0, y1: -HALF_WORLD, x2: 0, y2: -SEA_WATER_RADIUS, width: 160, fx: 0, fy: 1, level: 500, maxLevel: 500 },
  { id: 3, x1: 0, y1: HALF_WORLD, x2: 0, y2: SEA_WATER_RADIUS, width: 160, fx: 0, fy: -1, level: 500, maxLevel: 500 }
];

let nextId = 1;
const players = new Map();
const npcs = [];
const minions = [];
const turrets = [];
const shapes = [];
const pulses = [];
const supplyBeams = [];
let waterRefillTimer = WATER_REFILL_INTERVAL;

function getTerrainAt(x, y) {
  const dist = Math.hypot(x, y);
  if (dist < BLACK_WATER_RADIUS) return { type: 'black_water', speed: 0.72, drinkable: false };
  for (const p of PONDS) {
    if (Math.hypot(x - p.x, y - p.y) < p.r) return { type: 'pond', speed: 0.9, drinkable: true, source: p };
  }
  for (const r of RIVERS) {
    const isH = r.y1 === r.y2;
    if (isH && Math.abs(y - r.y1) < r.width / 2 && x >= Math.min(r.x1, r.x2) && x <= Math.max(r.x1, r.x2)) {
      return { type: 'river', speed: 0.85, fx: r.fx, fy: r.fy, drinkable: true, source: r };
    }
    if (!isH && Math.abs(x - r.x1) < r.width / 2 && y >= Math.min(r.y1, r.y2) && y <= Math.max(r.y1, r.y2)) {
      return { type: 'river', speed: 0.85, fx: r.fx, fy: r.fy, drinkable: true, source: r };
    }
  }
  if (dist < SEA_WATER_RADIUS) return { type: 'sea', speed: 0.78, drinkable: false };
  return { type: 'plains', speed: 1.0, drinkable: false };
}

function findNearestWater(x, y) {
  let best = null, bestD = Infinity;
  for (const p of PONDS) {
    if (p.level <= 0.5) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) { bestD = d; best = { x: p.x, y: p.y, dist: d, stopDist: p.r * 0.65, src: p }; }
  }
  for (const r of RIVERS) {
    if (r.level <= 0.5) continue;
    const cx = Math.max(Math.min(r.x1, r.x2), Math.min(Math.max(r.x1, r.x2), x));
    const cy = Math.max(Math.min(r.y1, r.y2), Math.min(Math.max(r.y1, r.y2), y));
    const d = Math.hypot(cx - x, cy - y);
    if (d < bestD) { bestD = d; best = { x: cx, y: cy, dist: d, stopDist: r.width * 0.35, src: r }; }
  }
  return best;
}

function recalcStats(e) {
  const growth = Math.max(0, e.age * 0.4 + e.waterDrunk * 0.12 + e.foodEaten * 0.08);
  const mult = e.sizeMult || 1;
  e.size = (24 + 4.8 * Math.sqrt(growth)) * mult + (e.flatSizeBonus || 0);
  const baseHp = e.variant === 'strong' ? 21 : (e.variant === 'fast' ? 14.5 : 10);
  const prevMax = e.maxHp || baseHp;
  e.maxHp = Math.max(10, Math.round(baseHp * Math.pow(e.size / 24, 1.55) * 10) / 10);
  if (e.maxHp > prevMax) e.hp = Math.min(e.maxHp, e.hp + (e.maxHp - prevMax));
  else e.hp = Math.min(e.maxHp, e.hp);
}

function computeDamage(a) {
  const maxHp = Math.max(1, a.maxHp || 10);
  const hpRatio = Math.max(0, Math.min(1, a.hp / maxHp));
  const sizeFactor = Math.max(0.5, a.size / 24);
  const hpFactor = 0.6 + 0.4 * hpRatio;
  const maxHpFactor = Math.pow(maxHp / 10, 0.12);
  const dmgMult = a.dmgMult || 1;
  const ambush = (a.ambushTimer && a.ambushTimer > 0) ? 1.5 : 1.0;
  return Math.max(0.5, Math.round((a.baseDamage || 2.0) * dmgMult * ambush * Math.pow(sizeFactor, 1.15) * hpFactor * maxHpFactor * 10) / 10);
}

function spawnShape() {
  const x = (Math.random() * 2 - 1) * (HALF_WORLD - 120);
  const y = (Math.random() * 2 - 1) * (HALF_WORLD - 120);
  const roll = Math.random();
  let kind = 'tri', sides = 3, radius = 12, maxHp = 6, foodValue = 12;
  if (roll > 0.52 && roll <= 0.86) {
    kind = 'diamond'; sides = 4; radius = 15; maxHp = 11; foodValue = 20;
  } else if (roll > 0.86) {
    kind = 'pentagon'; sides = 5; radius = 21; maxHp = 22; foodValue = 36;
  }
  shapes.push({ id: nextId++, x, y, kind, sides, radius, hp: maxHp, maxHp, foodValue, angle: Math.random() * Math.PI * 2, trappedBy: null });
}

function spawnCorpse(e) {
  shapes.push({
    id: nextId++, x: e.x, y: e.y, kind: 'corpse', sides: 4,
    radius: Math.max(10, Math.min(44, e.size * 0.44)),
    hp: Math.max(6, e.size * 0.28), maxHp: Math.max(6, e.size * 0.28),
    foodValue: Math.max(22, e.size * 0.9), angle: Math.PI / 4, trappedBy: null
  });
}

function releaseAllTrapped(e) {
  if (!e || !e.trappedEntities) return;
  for (const v of e.trappedEntities) {
    if (v) v.trappedBy = null;
  }
  e.trappedEntities = [];
}

function spawnNpc() {
  let x = 0, y = 0, tries = 0;
  do {
    x = (Math.random() * 2 - 1) * (HALF_WORLD - 180);
    y = (Math.random() * 2 - 1) * (HALF_WORLD - 180);
    tries++;
  } while (Math.hypot(x, y) < BLACK_WATER_RADIUS + 180 && tries < 20);
  const variant = Math.random() < 0.52 ? 'fast' : 'strong';
  const npc = {
    id: nextId++, isNpc: true, variant, name: variant.toUpperCase(), classType: 'base',
    x, y, vx: 0, vy: 0, dirX: 1, dirY: 0,
    size: 24, age: 4 + Math.random() * 14, waterDrunk: 0, foodEaten: 0,
    water: 100, food: 100, fatigue: 0,
    hp: 15, maxHp: 15, baseDamage: 2.0,
    speedMult: variant === 'fast' ? 1.98 : 1.28,
    dmgMult: variant === 'strong' ? 2.35 : 1.75,
    sizeMult: 1, flatSizeBonus: 0,
    isSucking: false, wasSucking: false, splitGap: 0, atkCd: 0, atkCdBase: variant === 'fast' ? 0.34 : 0.44,
    aiAngle: Math.random() * Math.PI * 2, aiTimer: 1 + Math.random() * 2,
    trappedBy: null, trappedEntities: []
  };
  const desired = 28 + Math.random() * 44;
  const g = Math.pow(Math.max(0, desired - 24) / 4.8, 2);
  npc.foodEaten = Math.max(0, (g - npc.age * 0.4) / 0.08);
  recalcStats(npc);
  npc.hp = npc.maxHp;
  npcs.push(npc);
}

for (let i = 0; i < 320; i++) spawnShape();
for (let i = 0; i < 36; i++) spawnNpc();

function safeSpawnPos() {
  for (let i = 0; i < 25; i++) {
    const x = (Math.random() * 2 - 1) * 1500;
    const y = (Math.random() * 2 - 1) * 1500;
    if (Math.hypot(x, y) > SEA_WATER_RADIUS + 80) return { x, y };
  }
  return { x: -1200, y: 200 };
}

function createPlayer(id, name) {
  const pos = safeSpawnPos();
  return {
    id, name: (name || 'CUBE').slice(0, 14), isNpc: false, variant: 'player', classType: 'base',
    x: pos.x, y: pos.y, vx: 0, vy: 0, dirX: 1, dirY: 0,
    size: 24, age: 0, waterDrunk: 0, foodEaten: 0, thingsEaten: 0, spawnCharges: 0,
    water: 100, food: 100, fatigue: 0,
    hp: 10, maxHp: 10, baseDamage: 2.0,
    speedMult: 1.05, dmgMult: 1.0, sizeMult: 1, flatSizeBonus: 0,
    isSucking: false, wasSucking: false, splitGap: 0, atkCd: 0, atkCdBase: 0.44, dashCd: 0,
    isAnchored: false, disguiseKind: null, isParasite: false, ambushTimer: 0,
    minionPullOn: true, fusionTimer: 0,
    trappedBy: null, trappedEntities: [],
    input: { mx: 0, my: 0, suck: false },
    alive: true
  };
}

function spawnMinionFor(owner) {
  if (!owner || owner.classType !== 'mothership') return;
  const mine = minions.filter((m) => m.ownerId === owner.id);
  if (mine.length >= 30 || (owner.spawnCharges || 0) <= 0) return;
  owner.spawnCharges--;
  const ang = Math.random() * Math.PI * 2;
  const dist = owner.size * 0.72 + 16;
  minions.push({
    id: nextId++, ownerId: owner.id, variant: 'minion',
    x: owner.x + Math.cos(ang) * dist, y: owner.y + Math.sin(ang) * dist,
    size: 12, foodEaten: 0, carryFood: 0, carryWater: 0, maxCarry: 18,
    hp: 3.5, maxHp: 3.5, state: 'hunt', holdCommand: false,
    orbitAngle: ang, isSucking: false, splitGap: 0, atkCd: 0,
    lockedTargetId: null, trappedBy: null
  });
}

function deployTurretFor(owner) {
  if (!owner || owner.classType !== 'tower') return;
  const mine = turrets.filter((t) => t.ownerId === owner.id);
  if (mine.length >= 12 || (owner.spawnCharges || 0) <= 0) return;
  owner.spawnCharges--;
  const ang = Math.atan2(owner.dirY || 0, owner.dirX || 1);
  const dist = owner.size * 0.78 + 22;
  turrets.push({
    id: nextId++, ownerId: owner.id,
    x: Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, owner.x + Math.cos(ang) * dist)),
    y: Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, owner.y + Math.sin(ang) * dist)),
    size: 20, hp: 24, maxHp: 24, isSucking: false, splitGap: 0, atkCd: 0
  });
}

function firePulseFor(owner) {
  if (!owner || owner.classType !== 'tower' || owner.trappedBy) return;
  const isOmni = !!owner.isAnchored;
  const ang = Math.atan2(owner.dirY || 0, owner.dirX || 1);
  const maxR = isOmni ? (owner.size * 2.1 + 170) : (owner.size * 1.9 + 150);
  const ox = isOmni ? owner.x : owner.x + Math.cos(ang) * (owner.size * 0.55);
  const oy = isOmni ? owner.y : owner.y + Math.sin(ang) * (owner.size * 0.55);
  pulses.push({ x: ox, y: oy, r: owner.size * 0.45, maxR, life: 0.34, maxLife: 0.34 });
  const dmg = Math.max(1.5, computeDamage(owner) * 0.42);
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.trappedBy) continue;
    const dx = s.x - ox, dy = s.y - oy, d = Math.hypot(dx, dy);
    if (d < maxR && d > 1) {
      const push = (1 - d / maxR) * 260 + 90;
      s.x += (dx / d) * push * 0.22;
      s.y += (dy / d) * push * 0.22;
      s.hp -= dmg * 0.6;
      if (s.hp <= 0) shapes.splice(i, 1);
    }
  }
  const allTargets = [...players.values(), ...npcs];
  for (const n of allTargets) {
    if (!n || n === owner || n.trappedBy || n.hp <= 0 || n.alive === false) continue;
    const dx = n.x - ox, dy = n.y - oy, d = Math.hypot(dx, dy);
    if (d < maxR && d > 1) {
      const push = ((1 - d / maxR) * 340 + 140) * Math.max(0.45, owner.size / Math.max(24, n.size));
      n.vx += (dx / d) * push;
      n.vy += (dy / d) * push;
      n.hp -= dmg;
      if (n.hp <= 0) {
        releaseAllTrapped(n);
        spawnCorpse(n);
        if (n.isNpc) {
          const idx = npcs.indexOf(n);
          if (idx >= 0) npcs.splice(idx, 1);
        } else {
          n.alive = false;
        }
      }
    }
  }
}

function releaseShelteredMinions(owner) {
  for (let i = owner.trappedEntities.length - 1; i >= 0; i--) {
    const e = owner.trappedEntities[i];
    if (e && e.variant === 'minion') {
      e.trappedBy = null;
      const a = Math.random() * Math.PI * 2;
      e.x = owner.x + Math.cos(a) * (owner.size * 0.68 + e.size + 10);
      e.y = owner.y + Math.sin(a) * (owner.size * 0.68 + e.size + 10);
      owner.trappedEntities.splice(i, 1);
    }
  }
}

function exitHostParasite(p) {
  if (!p || !p.trappedBy) return;
  const host = p.trappedBy;
  const idx = host.trappedEntities.indexOf(p);
  if (idx >= 0) host.trappedEntities.splice(idx, 1);
  p.trappedBy = null;
  p.isParasite = false;
  p.x = host.x + (p.dirX || 1) * (host.size * 0.78 + p.size * 0.6);
  p.y = host.y + (p.dirY || 0) * (host.size * 0.78 + p.size * 0.6);
  host.vx -= (p.dirX || 1) * 90;
  host.vy -= (p.dirY || 0) * 90;
}

function closeAndTrapInside(captor) {
  if (!captor || captor.trappedBy || captor.hp <= 0) return;
  const catchR = captor.size * 0.65 + 14;
  for (const s of shapes) {
    if (s.trappedBy || s.radius * 1.8 >= captor.size) continue;
    if (Math.hypot(s.x - captor.x, s.y - captor.y) <= catchR) {
      s.trappedBy = captor;
      captor.trappedEntities.push(s);
    }
  }
  const cands = [...players.values(), ...npcs, ...minions];
  for (const t of cands) {
    if (!t || t === captor || t.hp <= 0 || t.trappedBy || t.alive === false) continue;
    if (t.variant === 'minion') {
      if (!captor.isNpc && t.ownerId === captor.id && captor.classType === 'mothership' && captor.minionPullOn) {
        if (Math.hypot(t.x - captor.x, t.y - captor.y) <= catchR + t.size * 0.25) {
          t.trappedBy = captor;
          t.isSucking = false;
          t.splitGap = 0;
          captor.trappedEntities.push(t);
          captor.fusionTimer = 0; // Sheltered minions do NOT count toward 10s fusion!
        }
      }
      continue;
    }
    const isMirageDisguised = !t.isNpc && t.classType === 'mirage' && !!t.disguiseKind;
    const isMirageParasite = !t.isNpc && t.classType === 'mirage' && !!t.isParasite;
    const effSize = (isMirageDisguised || isMirageParasite) ? t.size * 0.42 : t.size;
    if (effSize >= captor.size * 0.98) continue;
    if (t.trappedEntities && t.trappedEntities.includes(captor)) continue;
    if (Math.hypot(t.x - captor.x, t.y - captor.y) <= catchR + effSize * 0.2) {
      if (isMirageDisguised && t.size > captor.size) {
        t.disguiseKind = null;
        t.ambushTimer = 4.0;
        releaseAllTrapped(captor);
        captor.trappedBy = t;
        captor.isSucking = false;
        captor.splitGap = 0;
        t.trappedEntities.push(captor);
        continue;
      }
      releaseAllTrapped(t);
      t.trappedBy = captor;
      t.isSucking = false;
      t.splitGap = 0;
      captor.trappedEntities.push(t);
    }
  }
}

function handleSuction(e, dt) {
  e.isSucking = true;
  e.vx = 0;
  e.vy = 0;
  const terrain = getTerrainAt(e.x, e.y);
  if (terrain.drinkable && terrain.source && terrain.source.level > 0.1) {
    const take = Math.min(terrain.source.level, 24 * dt);
    terrain.source.level = Math.max(0, terrain.source.level - take);
    e.water = Math.min(100, e.water + take * 1.25);
    e.waterDrunk += take * 0.42;
    recalcStats(e);
  }
  const boost = e.classType === 'tower' ? (e.isAnchored ? 1.55 : 1.38) : 1.0;
  const pullMult = e.classType === 'tower' ? (e.isAnchored ? 1.85 : 1.25) : 1.0;
  const range = (e.size * 2.2 + 56) * boost;
  const gapW = Math.max(10, e.splitGap * 0.65);
  const gapH = e.size * 0.56;
  const canAtk = e.atkCd <= 0;
  let hitAny = false;

  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.trappedBy) continue;
    const dx = e.x - s.x, dy = e.y - s.y, d = Math.hypot(dx, dy);
    if (d < range && d > 1) {
      const pull = ((1 - d / range) * 280 + 70) * pullMult;
      s.x += (dx / d) * pull * dt;
      s.y += (dy / d) * pull * dt;
    }
    if (Math.abs(s.x - e.x) <= gapW + s.radius * 0.6 && Math.abs(s.y - e.y) <= gapH + s.radius * 0.6 && canAtk) {
      s.hp -= computeDamage(e);
      hitAny = true;
      if (s.hp <= 0) {
        e.food = Math.min(100, e.food + s.foodValue);
        e.foodEaten += s.foodValue * 0.65;
        e.thingsEaten = (e.thingsEaten || 0) + 1;
        e.spawnCharges = (e.spawnCharges || 0) + 1;
        e.hp = Math.min(e.maxHp, e.hp + 0.6);
        recalcStats(e);
        shapes.splice(i, 1);
      }
    }
  }

  const targets = [...players.values(), ...npcs, ...minions];
  for (const t of targets) {
    if (!t || t === e || t.hp <= 0 || t.trappedBy || t.alive === false) continue;
    if (t.variant === 'minion' && !e.isNpc && t.ownerId === e.id) continue; // Handled in Mothership block below
    const dx = e.x - t.x, dy = e.y - t.y, d = Math.hypot(dx, dy);
    if (d >= range || d <= 0.5) continue;
    const similar = t.variant !== 'minion' && Math.abs(e.size - t.size) / Math.max(e.size, t.size) <= 0.28;
    if (t.isSucking && similar) {
      const push = (1 - d / range) * 300 + 90;
      e.x += (dx / d) * push * dt; e.y += (dy / d) * push * dt;
      t.x -= (dx / d) * push * dt; t.y -= (dy / d) * push * dt;
      continue;
    }
    const isMirageDisguised = !t.isNpc && t.classType === 'mirage' && !!t.disguiseKind;
    const isMirageParasite = !t.isNpc && t.classType === 'mirage' && !!t.isParasite;
    const effSize = (isMirageDisguised || isMirageParasite) ? t.size * 0.42 : t.size;
    if (effSize >= e.size * 0.98) continue;
    const pull = ((1 - d / range) * 245 + 95) * pullMult * Math.pow(e.size / Math.max(18, t.size), 0.35);
    t.x += (dx / d) * pull * dt;
    t.y += (dy / d) * pull * dt;
    if (e.classType === 'tower' && e.isAnchored) {
      const damp = Math.pow(0.18, dt);
      t.vx = (t.vx || 0) * damp;
      t.vy = (t.vy || 0) * damp;
    }
    if (Math.abs(t.x - e.x) <= gapW + t.size * 0.35 && Math.abs(t.y - e.y) <= gapH + t.size * 0.35) {
      if (isMirageDisguised && t.size > e.size) {
        t.disguiseKind = null;
        t.ambushTimer = 4.0;
        releaseAllTrapped(e);
        e.trappedBy = t;
        e.isSucking = false;
        e.splitGap = 0;
        t.trappedEntities.push(e);
        continue;
      }
      if (canAtk) {
        let dmg = computeDamage(e);
        if (t.classType === 'tower' && t.isAnchored) dmg *= 0.62;
        t.hp -= dmg;
        hitAny = true;
        if (t.hp <= 0) {
          releaseAllTrapped(t);
          e.food = Math.min(100, e.food + 32);
          e.foodEaten += 28;
          e.thingsEaten = (e.thingsEaten || 0) + 1;
          e.spawnCharges = (e.spawnCharges || 0) + 1;
          e.hp = Math.min(e.maxHp, e.hp + 1.5);
          recalcStats(e);
          if (t.variant === 'minion') {
            const idx = minions.indexOf(t);
            if (idx >= 0) minions.splice(idx, 1);
          } else if (t.isNpc) {
            const idx = npcs.indexOf(t);
            if (idx >= 0) npcs.splice(idx, 1);
          } else {
            t.alive = false;
          }
        }
      }
    }
  }

  // Mothership minion gravity pull & 10s fusion (ONLY free minions!)
  if (!e.isNpc && e.classType === 'mothership' && e.minionPullOn) {
    const momR = e.size * 2.5 + 85;
    const inside = [];
    for (const m of minions) {
      if (m.ownerId !== e.id || m.trappedBy || m.hp <= 0) continue;
      const dx = e.x - m.x, dy = e.y - m.y, d = Math.hypot(dx, dy);
      if (d < momR && d > 1) {
        const pull = (1 - d / momR) * 320 + 95;
        m.x += (dx / d) * pull * dt;
        m.y += (dy / d) * pull * dt;
      }
      if (Math.abs(m.x - e.x) <= gapW + m.size * 0.65 && Math.abs(m.y - e.y) <= gapH + m.size * 0.65) {
        inside.push(m);
      }
    }
    if (inside.length >= 2) {
      e.fusionTimer = (e.fusionTimer || 0) + dt;
      if (e.fusionTimer >= 10.0) {
        let sumSize = 0, sumFood = 0, sumMaxHp = 0, sumHp = 0;
        for (const fm of inside) { sumSize += fm.size; sumFood += fm.foodEaten; sumMaxHp += fm.maxHp; sumHp += fm.hp; }
        const surv = inside[0];
        surv.foodEaten = sumFood;
        surv.size = Math.min(96, 12 + 2.4 * Math.sqrt(Math.max(0, sumFood)) + (sumSize - inside.length * 12) * 0.35);
        surv.maxHp = sumMaxHp;
        surv.hp = sumHp;
        surv.maxCarry = 18 + (surv.size - 12) * 1.15;
        surv.x = e.x; surv.y = e.y;
        for (let k = 1; k < inside.length; k++) {
          const idx = minions.indexOf(inside[k]);
          if (idx >= 0) minions.splice(idx, 1);
        }
        e.fusionTimer = 0;
      }
    } else {
      e.fusionTimer = Math.max(0, (e.fusionTimer || 0) - dt * 2.5);
    }
  }

  if (hitAny) e.atkCd = e.atkCdBase;
}

function processTrapped(captor, dt) {
  if (!captor.trappedEntities || captor.trappedEntities.length === 0) return;
  for (let i = captor.trappedEntities.length - 1; i >= 0; i--) {
    const v = captor.trappedEntities[i];
    if (!v || v.hp <= 0 || v.trappedBy !== captor || v.alive === false) {
      captor.trappedEntities.splice(i, 1);
      continue;
    }
    v.x = captor.x;
    v.y = captor.y;
    if (captor.classType === 'mothership' && v.variant === 'minion') continue; // Safe shelter!
    if (!v.isNpc && v.classType === 'mirage' && v.isParasite) {
      const sf = Math.min(11 * dt, Math.max(0.5 * dt, (captor.food || 0) * 0.08 * dt));
      const sw = Math.min(11 * dt, Math.max(0.5 * dt, (captor.water || 0) * 0.08 * dt));
      captor.food = Math.max(10, (captor.food || 100) - sf * 0.45);
      captor.water = Math.max(10, (captor.water || 100) - sw * 0.45);
      captor.hp = Math.max(1, captor.hp - 0.9 * dt);
      v.food = Math.min(100, v.food + 11 * dt);
      v.water = Math.min(100, v.water + 11 * dt);
      v.foodEaten += 2.2 * dt;
      v.waterDrunk += 2.2 * dt;
      v.hp = Math.min(v.maxHp, v.hp + 1.4 * dt);
      recalcStats(v);
      continue;
    }
    const isShape = v.sides !== undefined;
    const anchorCrush = (captor.classType === 'tower' && captor.isAnchored) ? 1.35 : 1.0;
    const ambushCrush = (captor.ambushTimer && captor.ambushTimer > 0) ? 1.5 : 1.0;
    v.hp -= computeDamage(captor) * 0.72 * anchorCrush * ambushCrush * dt;
    if (v.hp <= 0) {
      captor.trappedEntities.splice(i, 1);
      if (isShape) {
        captor.food = Math.min(100, captor.food + v.foodValue);
        captor.foodEaten += v.foodValue * 0.65;
        captor.thingsEaten = (captor.thingsEaten || 0) + 1;
        captor.spawnCharges = (captor.spawnCharges || 0) + 1;
        const si = shapes.indexOf(v);
        if (si >= 0) shapes.splice(si, 1);
      } else {
        releaseAllTrapped(v);
        captor.food = Math.min(100, captor.food + 36);
        captor.foodEaten += 30;
        captor.thingsEaten = (captor.thingsEaten || 0) + 1;
        captor.spawnCharges = (captor.spawnCharges || 0) + 1;
        if (v.variant === 'minion') {
          const mi = minions.indexOf(v);
          if (mi >= 0) minions.splice(mi, 1);
        } else if (v.isNpc) {
          const ni = npcs.indexOf(v);
          if (ni >= 0) npcs.splice(ni, 1);
        } else {
          v.alive = false;
        }
      }
      recalcStats(captor);
    }
  }
}

const server = http.createServer((req, res) => {
  const safePath = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const filePath = path.join(PUBLIC_DIR, path.normalize(safePath).replace(/^(\.\.[/\\])+/, ''));
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': ext === '.html' ? 'text/html; charset=utf-8' : 'text/plain' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const id = nextId++;
  const player = createPlayer(id, 'CUBE-' + id);
  players.set(id, player);
  ws.send(JSON.stringify({ type: 'welcome', id, worldSize: WORLD_SIZE, ponds: PONDS, rivers: RIVERS }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'join' && msg.name) {
        player.name = String(msg.name).trim().slice(0, 14) || ('CUBE-' + id);
      } else if (msg.type === 'input') {
        player.input.mx = Math.max(-1, Math.min(1, Number(msg.mx) || 0));
        player.input.my = Math.max(-1, Math.min(1, Number(msg.my) || 0));
        player.input.suck = !!msg.suck;
      } else if (msg.type === 'dash' && player.alive) {
        if (player.classType === 'mirage' && player.trappedBy) {
          exitHostParasite(player);
        } else if (!player.trappedBy && player.dashCd <= 0 && player.fatigue < 94) {
          player.dashCd = 2.2;
          player.fatigue = Math.min(100, player.fatigue + 20);
          const l = Math.hypot(player.dirX, player.dirY) || 1;
          player.vx += (player.dirX / l) * 520;
          player.vy += (player.dirY / l) * 520;
        }
      } else if (msg.type === 'pulse' && player.alive && player.classType === 'tower') {
        firePulseFor(player);
      } else if (msg.type === 'class' && player.classType === 'base' && player.age >= 25) {
        if (msg.value === 'mothership') {
          player.classType = 'mothership';
          const cg = Math.max(0, player.age * 0.4 + player.waterDrunk * 0.12 + player.foodEaten * 0.08);
          const cb = 24 + 4.8 * Math.sqrt(cg);
          player.sizeMult = 1;
          player.flatSizeBonus = Math.max(0, 200 - cb);
          player.speedMult = 0.37;
          player.spawnCharges = Math.max(player.spawnCharges || 0, player.thingsEaten || 0);
          recalcStats(player);
          player.hp = player.maxHp;
        } else if (msg.value === 'tower') {
          player.classType = 'tower';
          player.sizeMult = 1.45;
          player.speedMult = 0.68;
          player.spawnCharges = Math.max(player.spawnCharges || 0, player.thingsEaten || 0);
          recalcStats(player);
          player.hp = player.maxHp;
        } else if (msg.value === 'mirage') {
          player.classType = 'mirage';
          player.sizeMult = 1.18;
          player.speedMult = 1.12;
          recalcStats(player);
          player.hp = player.maxHp;
        }
      } else if (msg.type === 'action' && player.alive) {
        if (msg.which === 'q') {
          if (player.classType === 'mothership') spawnMinionFor(player);
          else if (player.classType === 'tower') deployTurretFor(player);
          else if (player.classType === 'mirage') {
            player.disguiseKind = !player.disguiseKind ? 'pentagon' : (player.disguiseKind === 'pentagon' ? 'corpse' : null);
          }
        } else if (msg.which === 'r' && player.classType === 'mothership') {
          for (const m of minions) if (m.ownerId === player.id) m.holdCommand = true;
        } else if (msg.which === 'f') {
          if (player.classType === 'mothership') {
            for (const m of minions) if (m.ownerId === player.id) m.holdCommand = false;
          } else if (player.classType === 'tower') {
            player.isAnchored = !player.isAnchored;
          } else if (player.classType === 'mirage') {
            if (player.trappedBy) exitHostParasite(player);
            else player.isParasite = !player.isParasite;
          }
        } else if (msg.which === 'g' && player.classType === 'mothership') {
          player.minionPullOn = !player.minionPullOn;
          if (!player.minionPullOn) {
            player.fusionTimer = 0;
            releaseShelteredMinions(player);
          }
        }
      } else if (msg.type === 'respawn') {
        for (let i = minions.length - 1; i >= 0; i--) if (minions[i].ownerId === id) minions.splice(i, 1);
        for (let i = turrets.length - 1; i >= 0; i--) if (turrets[i].ownerId === id) turrets.splice(i, 1);
        const fresh = createPlayer(id, player.name);
        Object.assign(player, fresh);
      }
    } catch (_) {}
  });

  ws.on('close', () => {
    releaseAllTrapped(player);
    for (let i = minions.length - 1; i >= 0; i--) if (minions[i].ownerId === id) minions.splice(i, 1);
    for (let i = turrets.length - 1; i >= 0; i--) if (turrets[i].ownerId === id) turrets.splice(i, 1);
    players.delete(id);
  });
});

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.05, Math.max(0.005, (now - lastTick) / 1000));
  lastTick = now;

  waterRefillTimer -= dt;
  if (waterRefillTimer <= 0) {
    waterRefillTimer = WATER_REFILL_INTERVAL;
    for (const p of PONDS) p.level = p.maxLevel;
    for (const r of RIVERS) r.level = r.maxLevel;
  }

  for (const p of players.values()) {
    if (!p.alive) continue;
    p.age += dt * 0.35;
    p.atkCd = Math.max(0, p.atkCd - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.ambushTimer = Math.max(0, (p.ambushTimer || 0) - dt);
    p.water = Math.max(0, p.water - 1.15 * dt);
    p.food = Math.max(0, p.food - 0.8 * dt);
    recalcStats(p);
    processTrapped(p, dt);

    if (p.trappedBy) {
      p.isSucking = false; p.wasSucking = false; p.splitGap = 0;
      continue;
    }

    const t = getTerrainAt(p.x, p.y);
    if (p.input.suck) {
      if (p.disguiseKind) { p.disguiseKind = null; p.ambushTimer = 3.5; }
      if (p.isParasite) p.isParasite = false;
      handleSuction(p, dt);
      p.wasSucking = true;
      p.fatigue = Math.min(100, p.fatigue + 2.2 * dt);
    } else {
      if (p.wasSucking) { closeAndTrapInside(p); p.fusionTimer = 0; }
      p.wasSucking = false;
      p.isSucking = false;
      const locked = (p.classType === 'tower' && p.isAnchored) || (p.classType === 'mirage' && (p.disguiseKind || p.isParasite));
      const spd = locked ? 0 : (205 * t.speed * (p.speedMult || 1) * (p.fatigue > 85 ? 0.62 : 1));
      const mx = p.input.mx, my = p.input.my, len = Math.hypot(mx, my);
      if (len > 0.05) {
        p.dirX = mx / len; p.dirY = my / len;
        p.vx += (p.dirX * spd - p.vx) * Math.min(1, 8 * dt);
        p.vy += (p.dirY * spd - p.vy) * Math.min(1, 8 * dt);
        p.fatigue = Math.min(100, p.fatigue + 2.8 * dt);
      } else {
        p.vx *= Math.pow(0.06, dt); p.vy *= Math.pow(0.06, dt);
        p.fatigue = Math.max(0, p.fatigue - 12 * dt);
      }
    }
    if (t.type === 'river') { p.vx += t.fx * 90 * dt; p.vy += t.fy * 90 * dt; }
    else if (t.type === 'black_water') {
      const r = p.classType === 'mirage' ? 0.3 : 1.0;
      p.hp -= Math.max(1.2, p.maxHp * 0.035) * r * dt;
      p.fatigue = Math.min(100, p.fatigue + 9 * r * dt);
    }
    if (p.water <= 0 || p.food <= 0) p.hp -= Math.max(0.75, p.maxHp * 0.02) * dt;
    else if (p.water > 60 && p.food > 60 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + Math.max(0.18, p.maxHp * 0.012) * dt);

    p.x = Math.max(-HALF_WORLD + p.size / 2, Math.min(HALF_WORLD - p.size / 2, p.x + p.vx * dt));
    p.y = Math.max(-HALF_WORLD + p.size / 2, Math.min(HALF_WORLD - p.size / 2, p.y + p.vy * dt));
    const tg = p.isSucking ? p.size * 0.55 : 0;
    p.splitGap += (tg - p.splitGap) * Math.min(1, dt * 14);
    if (p.hp <= 0) { releaseAllTrapped(p); spawnCorpse(p); p.alive = false; }
  }

  // Minions AI (smart target, fear bigger cubes, water/food return, hold command)
  for (let i = minions.length - 1; i >= 0; i--) {
    const m = minions[i];
    const owner = players.get(m.ownerId);
    if (!owner || !owner.alive || m.hp <= 0) { minions.splice(i, 1); continue; }
    if (m.trappedBy) continue;
    m.atkCd = Math.max(0, m.atkCd - dt);
    m.maxCarry = 18 + Math.max(0, m.size - 12) * 1.15;
    m.maxHp = 3.5 + Math.max(0, m.size - 12) * 0.25;
    const totalCarry = m.carryFood + m.carryWater;
    const distMom = Math.hypot(owner.x - m.x, owner.y - m.y);

    if (m.holdCommand) {
      m.isSucking = false;
      m.orbitAngle += dt * 0.65;
      const tx = owner.x + Math.cos(m.orbitAngle) * (owner.size * 0.68 + m.size + 18);
      const ty = owner.y + Math.sin(m.orbitAngle) * (owner.size * 0.68 + m.size + 18);
      const d = Math.hypot(tx - m.x, ty - m.y);
      if (d > 4 && !owner.isSucking) {
        m.x += ((tx - m.x) / d) * Math.min(240, d * 5) * dt;
        m.y += ((ty - m.y) / d) * Math.min(240, d * 5) * dt;
      }
      continue;
    }

    // Mild survival fear of bigger NPCs
    let scary = null, scaryD = Infinity;
    for (const n of npcs) {
      if (n.trappedBy || n.hp <= 0) continue;
      const d = Math.hypot(n.x - m.x, n.y - m.y);
      const ratio = n.size / Math.max(1, m.size);
      const range = m.hp < m.maxHp * 0.45 ? (ratio > 1.05 ? 240 : 160) : (ratio >= 1.35 ? 155 + n.size * 0.8 : 0);
      if (range > 0 && d < range && d < scaryD) { scaryD = d; scary = n; }
    }
    if (scary) {
      m.isSucking = false;
      const ax = (m.x - scary.x) / Math.max(1, scaryD), ay = (m.y - scary.y) / Math.max(1, scaryD);
      const tx = (owner.x - m.x) / Math.max(1, distMom), ty = (owner.y - m.y) / Math.max(1, distMom);
      const fx = ax * 0.68 + tx * 0.32, fy = ay * 0.68 + ty * 0.32, fl = Math.hypot(fx, fy) || 1;
      m.x += (fx / fl) * 240 * dt; m.y += (fy / fl) * 240 * dt;
    } else if (totalCarry >= m.maxCarry) {
      m.isSucking = false;
      const a = Math.atan2(owner.y - m.y, owner.x - m.x);
      m.x += Math.cos(a) * 235 * dt; m.y += Math.sin(a) * 235 * dt;
      if (distMom <= owner.size * 0.62 + m.size + 10) {
        if (m.carryFood > 0) { owner.food = Math.min(100, owner.food + m.carryFood); owner.foodEaten += m.carryFood * 0.35; m.carryFood = 0; }
        if (m.carryWater > 0) { owner.water = Math.min(100, owner.water + m.carryWater); owner.waterDrunk += m.carryWater * 0.35; m.carryWater = 0; }
        recalcStats(owner);
      }
    } else if (owner.water < 88 && m.carryFood < m.maxCarry * 0.5 && i % 3 === 0) {
      const ws = findNearestWater(m.x, m.y);
      if (ws) {
        if (ws.dist > ws.stopDist) {
          m.isSucking = false;
          const a = Math.atan2(ws.y - m.y, ws.x - m.x);
          m.x += Math.cos(a) * 210 * dt; m.y += Math.sin(a) * 210 * dt;
        } else {
          m.isSucking = true;
          const take = Math.min(ws.src.level, 18 * dt, m.maxCarry - totalCarry);
          ws.src.level = Math.max(0, ws.src.level - take);
          m.carryWater += take;
        }
      }
    } else {
      let best = null, bestD = 550;
      for (const s of shapes) {
        if (s.trappedBy) continue;
        const d = Math.hypot(s.x - m.x, s.y - m.y);
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best) {
        const a = Math.atan2(best.y - m.y, best.x - m.x);
        if (bestD > m.size + best.radius + 4) {
          m.isSucking = false;
          m.x += Math.cos(a) * 225 * dt; m.y += Math.sin(a) * 225 * dt;
        } else {
          m.isSucking = true;
          if (m.atkCd <= 0) {
            m.atkCd = 0.5;
            best.hp -= 0.8 + m.size * 0.04;
            if (best.hp <= 0) {
              const tf = best.foodValue || 12;
              m.foodEaten += tf * 0.3;
              m.size = Math.min(96, 12 + 2.4 * Math.sqrt(Math.max(0, m.foodEaten)));
              m.carryFood += tf * 0.7;
              owner.thingsEaten = (owner.thingsEaten || 0) + 1;
              owner.spawnCharges = (owner.spawnCharges || 0) + 1;
              const si = shapes.indexOf(best);
              if (si >= 0) shapes.splice(si, 1);
            }
          }
        }
      }
    }
    m.x = Math.max(-HALF_WORLD + 30, Math.min(HALF_WORLD - 30, m.x));
    m.y = Math.max(-HALF_WORLD + 30, Math.min(HALF_WORLD - 30, m.y));
    m.splitGap += ((m.isSucking ? m.size * 0.52 : 0) - m.splitGap) * Math.min(1, dt * 14);
  }

  // Tower mini-turrets
  for (let i = turrets.length - 1; i >= 0; i--) {
    const t = turrets[i];
    const owner = players.get(t.ownerId);
    if (!owner || !owner.alive || t.hp <= 0) { turrets.splice(i, 1); continue; }
    t.atkCd = Math.max(0, t.atkCd - dt);
    let found = false;
    for (let j = shapes.length - 1; j >= 0; j--) {
      const s = shapes[j];
      if (s.trappedBy) continue;
      const dx = t.x - s.x, dy = t.y - s.y, d = Math.hypot(dx, dy);
      if (d < 135) {
        found = true;
        if (d > 2) { const pull = (1 - d / 135) * 230 + 60; s.x += (dx / d) * pull * dt; s.y += (dy / d) * pull * dt; }
        if (d < t.size * 0.85 + s.radius && t.atkCd <= 0) {
          s.hp -= 3.2; t.atkCd = 0.48;
          if (s.hp <= 0) {
            owner.food = Math.min(100, owner.food + s.foodValue * 0.65);
            owner.foodEaten += s.foodValue * 0.25;
            owner.water = Math.min(100, owner.water + 4.5);
            owner.thingsEaten = (owner.thingsEaten || 0) + 1;
            owner.spawnCharges = (owner.spawnCharges || 0) + 1;
            recalcStats(owner);
            supplyBeams.push({ x1: t.x, y1: t.y, x2: owner.x, y2: owner.y, life: 0.45, maxLife: 0.45 });
            shapes.splice(j, 1);
          }
        }
      }
    }
    t.isSucking = found;
    t.splitGap += ((found ? t.size * 0.55 : 0) - t.splitGap) * Math.min(1, dt * 14);
  }

  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i]; p.life -= dt; p.r = p.maxR * (1 - p.life / p.maxLife);
    if (p.life <= 0) pulses.splice(i, 1);
  }
  for (let i = supplyBeams.length - 1; i >= 0; i--) {
    supplyBeams[i].life -= dt;
    if (supplyBeams[i].life <= 0) supplyBeams.splice(i, 1);
  }

  // NPCs AI (fight EACH OTHER + minions + players + shapes, drain water/food, drink at ponds/rivers!)
  for (let i = npcs.length - 1; i >= 0; i--) {
    const n = npcs[i];
    if (n.hp <= 0) { releaseAllTrapped(n); spawnCorpse(n); npcs.splice(i, 1); continue; }
    n.age += dt * 0.28;
    n.atkCd = Math.max(0, n.atkCd - dt);
    n.water = Math.max(0, (n.water !== undefined ? n.water : 100) - 0.95 * dt);
    n.food = Math.max(0, (n.food !== undefined ? n.food : 100) - 0.65 * dt);
    recalcStats(n);
    processTrapped(n, dt);
    if (n.trappedBy) { n.isSucking = false; n.splitGap = 0; continue; }

    const nt = getTerrainAt(n.x, n.y);
    if (nt.type === 'black_water') {
      n.hp -= Math.max(1.2, n.maxHp * 0.03) * dt;
    }
    if (n.water <= 0 || n.food <= 0) {
      n.hp -= Math.max(0.7, n.maxHp * 0.02) * dt;
    } else if (n.water > 60 && n.food > 60 && n.hp < n.maxHp) {
      n.hp = Math.min(n.maxHp, n.hp + Math.max(0.15, n.maxHp * 0.01) * dt);
    }

    n.aiTimer -= dt;
    let drank = false;
    // 1. Thirst priority: go drink at nearest pond or river when water < 55
    if (n.water < 55 || (n.drinking && n.water < 92)) {
      n.drinking = true;
      const ws = findNearestWater(n.x, n.y);
      if (ws) {
        if (ws.dist > ws.stopDist) {
          n.isSucking = false;
          const a = Math.atan2(ws.y - n.y, ws.x - n.x);
          n.x += Math.cos(a) * 102 * n.speedMult * dt;
          n.y += Math.sin(a) * 102 * n.speedMult * dt;
        } else {
          handleSuction(n, dt);
        }
        drank = true;
      }
    } else {
      n.drinking = false;
    }

    if (!drank) {
      // 2. Fierce free-for-all targeting: other NPCs, minions, players, and nearby corpses/shapes
      let target = null, bestScore = 560, targetIsShape = false;
      const allCubes = [...npcs, ...minions, ...players.values()];
      for (const c of allCubes) {
        if (!c || c === n || c.hp <= 0 || c.trappedBy || c.alive === false) continue;
        const d = Math.hypot(c.x - n.x, c.y - n.y);
        if (d > 560) continue;
        const effS = (!c.isNpc && c.classType === 'mirage' && (c.disguiseKind || c.isParasite)) ? c.size * 0.42 : c.size;
        if (effS > n.size * 1.18 && n.hp < n.maxHp * 0.35) continue;
        // Prefer slightly smaller cubes & other NPCs so fights break out everywhere!
        let score = d;
        if (c.isNpc) score *= 0.85;
        if (effS < n.size * 0.98) score *= 0.8;
        if (score < bestScore) { bestScore = score; target = c; targetIsShape = false; }
      }
      if (!target) {
        for (const s of shapes) {
          if (s.trappedBy) continue;
          const d = Math.hypot(s.x - n.x, s.y - n.y);
          if (d < 360) {
            const score = s.kind === 'corpse' ? d * 0.6 : d;
            if (score < bestScore) { bestScore = score; target = s; targetIsShape = true; }
          }
        }
      }

      if (target) {
        const a = Math.atan2(target.y - n.y, target.x - n.x);
        const d = Math.hypot(target.x - n.x, target.y - n.y);
        const effS = targetIsShape ? target.radius * 1.6 : ((!target.isNpc && target.classType === 'mirage' && (target.disguiseKind || target.isParasite)) ? target.size * 0.42 : target.size);
        n.aiAngle = a;
        if (d < n.size * 1.45 + effS * 0.7 && effS < n.size * 1.05) {
          handleSuction(n, dt);
          if (!targetIsShape && Math.random() < 0.015) {
            closeAndTrapInside(n);
          }
        } else {
          n.isSucking = false;
          n.x += Math.cos(a) * 100 * n.speedMult * dt;
          n.y += Math.sin(a) * 100 * n.speedMult * dt;
        }
      } else {
        n.isSucking = false;
        if (n.aiTimer <= 0) { n.aiAngle = Math.random() * Math.PI * 2; n.aiTimer = 1.5 + Math.random() * 2.5; }
        n.x += Math.cos(n.aiAngle) * 74 * n.speedMult * dt;
        n.y += Math.sin(n.aiAngle) * 74 * n.speedMult * dt;
      }
    }
    n.x = Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, n.x));
    n.y = Math.max(-HALF_WORLD + 40, Math.min(HALF_WORLD - 40, n.y));
    n.splitGap += ((n.isSucking ? n.size * 0.55 : 0) - n.splitGap) * Math.min(1, dt * 14);
  }

  if (shapes.length < 380 && Math.random() < 0.4) spawnShape();
  if (npcs.length < 36 && Math.random() < 0.06) spawnNpc();
}, 1000 / 30);

setInterval(() => {
  if (wss.clients.size === 0) return;
  const payload = JSON.stringify({
    type: 'state',
    waterTimer: Math.ceil(waterRefillTimer),
    ponds: PONDS.map((p) => Math.ceil(p.level)),
    players: [...players.values()].map((p) => ({
      id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y),
      size: Math.round(p.size * 10) / 10, hp: Math.round(p.hp * 10) / 10, maxHp: Math.round(p.maxHp * 10) / 10,
      age: Math.round(p.age * 10) / 10, water: Math.round(p.water), food: Math.round(p.food), fatigue: Math.round(p.fatigue),
      eaten: p.thingsEaten || 0, charges: p.spawnCharges || 0,
      classType: p.classType, splitGap: Math.round(p.splitGap * 10) / 10,
      isAnchored: !!p.isAnchored, disguiseKind: p.disguiseKind, isParasite: !!p.isParasite,
      minionPullOn: !!p.minionPullOn, trapped: (p.trappedEntities || []).length,
      trappedBy: !!p.trappedBy, fusion: Math.round((p.fusionTimer || 0) * 10) / 10,
      alive: p.alive
    })),
    npcs: npcs.filter((n) => !n.trappedBy).map((n) => ({
      id: n.id, x: Math.round(n.x), y: Math.round(n.y), size: Math.round(n.size),
      variant: n.variant, splitGap: Math.round(n.splitGap * 10) / 10, trapped: (n.trappedEntities || []).length
    })),
    minions: minions.filter((m) => !m.trappedBy).map((m) => ({
      x: Math.round(m.x), y: Math.round(m.y), s: Math.round(m.size),
      g: Math.round(m.splitGap), h: m.holdCommand ? 1 : 0,
      cp: Math.min(1, (m.carryFood + m.carryWater) / Math.max(1, m.maxCarry))
    })),
    turrets: turrets.map((t) => ({ x: Math.round(t.x), y: Math.round(t.y), s: t.size, g: Math.round(t.splitGap) })),
    pulses: pulses.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), r: Math.round(p.r), a: Math.round((p.life / p.maxLife) * 100) / 100 })),
    beams: supplyBeams.map((b) => ({ x1: Math.round(b.x1), y1: Math.round(b.y1), x2: Math.round(b.x2), y2: Math.round(b.y2), a: Math.round((b.life / b.maxLife) * 100) / 100 })),
    shapes: shapes.filter((s) => !s.trappedBy).map((s) => ({
      x: Math.round(s.x), y: Math.round(s.y), k: s.kind, r: s.radius, a: Math.round(s.angle * 100) / 100
    }))
  });
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(payload);
}, 1000 / 15);

server.listen(PORT, () => console.log('Cube Evolution Online (FULL) running on port ' + PORT));
