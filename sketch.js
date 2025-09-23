/*  Siklus Air — p5.js (no-pause transition + glossy water + runoff merge)
    - Evaporasi: partikel uap naik lebih lambat; auto-spawn lambat & MAKS 3x per masuk stage
                 partikel yang mencapai awan DISERAP (tidak respawn tanpa batas)
    - Kondensasi: TIDAK respawn; awan membesar; partikel tetap bergerak (tanpa pause/teleport)
    - Presipitasi: awan menurunkan hujan ∝ mass; mass berkurang
    - Kumpulan/Runoff: partikel menyatu ke air (fade, tenggelam halus), TANPA respawn
    - Air: gradasi biru + permukaan glossy (dua garis) + garis kedalaman
    - Info: callout 4 detik
*/
let STAGES = ["Evaporasi", "Kondensasi", "Presipitasi", "Kumpulan"];
let currentStage = 0,
  playing = true;

let particles = [],
  raindrops = [],
  ripples = [],
  clouds = [];
let sun,
  ui,
  lakeY,
  sunIntensity = 0.6;
let calloutFrames = 0,
  calloutMax = 240;

// Awan tambahan saat kondensasi (sekali per reset)
let condensationCloudsAdded = false;
const MAX_TOTAL_CLOUDS = 6;

// Debounce ganti stage (hindari double-trigger)
let lastStageSwitchAt = 0;
const STAGE_SWITCH_COOLDOWN_MS = 150;

/* ====== Evaporasi: kontrol auto-spawn lambat & dibatasi 3x ====== */
let evapAutoSpawns = 0; // sudah berapa batch auto-spawn
let evapLastSpawnAt = -1e9; // frame terakhir auto-spawn
const EVAP_MAX_AUTO_SPAWNS = 3; // MAKS 3x
const EVAP_SPAWN_COOLDOWN_FR = 180; // jeda antar batch (≈3 detik @60fps)
const EVAP_BATCH_SIZE = 18; // jumlah partikel tiap batch auto-spawn

function setup() {
  const holder = document.querySelector(".canvas-holder");
  const w = holder ? holder.clientWidth : window.innerWidth - 32;
  const h = Math.max(620, Math.min(700, Math.round(window.innerHeight * 0.64)));
  createCanvas(w, h).parent(holder || document.body);
  lakeY = height * 0.82;

  sun = new Sun(width * 0.12, height * 0.2, 48);

  // 3 awan awal
  clouds = [];
  for (let i = 0; i < 3; i++) {
    const cx = width * 0.38 + i * 180;
    const cy = height * 0.25 + (i % 2 ? 8 : -8);
    clouds.push(new Cloud(cx, cy, 95 + random(6)));
  }

  // seed awal separuh dari sebelumnya agar efek auto-spawn terasa
  spawnParticles(40);

  ui = new UI();
  ui.buildStageChips();
  bindControls();
}

function windowResized() {
  const holder = document.querySelector(".canvas-holder");
  const w = holder ? holder.clientWidth : window.innerWidth - 32;
  const h = Math.max(620, Math.min(700, Math.round(window.innerHeight * 0.64)));
  resizeCanvas(w, h);
  lakeY = height * 0.82;
}

function draw() {
  drawBackground();
  sun.update(playing ? 0.01 + sunIntensity * 0.02 : 0);
  sun.display(sunIntensity);

  // Tambah awan saat Kondensasi (sekali)
  if (currentStage === 1 && !condensationCloudsAdded) {
    addCondensationClouds();
    condensationCloudsAdded = true;
  }

  for (const c of clouds) {
    c.preFrame();
    c.update(playing ? 0.18 : 0);
  }

  // ===== Evaporasi: auto-spawn batch lambat & dibatasi 3x =====
  if (playing && currentStage === 0 && evapAutoSpawns < EVAP_MAX_AUTO_SPAWNS) {
    if (frameCount - evapLastSpawnAt >= EVAP_SPAWN_COOLDOWN_FR) {
      spawnParticles(EVAP_BATCH_SIZE);
      evapAutoSpawns++;
      evapLastSpawnAt = frameCount;
    }
  }

  // UPDATE partikel
  for (let i = particles.length - 1; i >= 0; i--) {
    particles[i].update();
    if (particles[i].dead) particles.splice(i, 1);
  }

  // Presipitasi → hujan
  if (currentStage === 2 && playing) {
    for (const c of clouds) {
      const rate = map(c.mass, 0, c.massMax, 0, 0.8);
      if (random() < rate) {
        const drop = c.emitRaindrop();
        if (drop) raindrops.push(drop);
      }
    }
  }

  for (const r of raindrops) r.update();

  // Gambar awan → partikel → hujan → riak → air
  for (const c of clouds) {
    c.applySwelling();
    c.display();
  }
  for (const p of particles) p.display();

  for (let i = raindrops.length - 1; i >= 0; i--) {
    raindrops[i].display();
    if (raindrops[i].dead) raindrops.splice(i, 1);
  }

  for (let i = ripples.length - 1; i >= 0; i--) {
    ripples[i].update();
    ripples[i].display();
    if (ripples[i].dead) ripples.splice(i, 1);
  }

  drawLake();
  drawCallout();
}

/* ========== World ========== */
function drawBackground() {
  // langit gradasi
  for (let y = 0; y < height; y++) {
    stroke(lerpColor(color(12, 18, 42), color(7, 12, 28), y / height));
    line(0, y, width, y);
  }
  // siluet daratan
  noStroke();
  fill(22, 36, 72);
  beginShape();
  vertex(0, height * 0.62);
  for (let x = 0; x <= width; x += 40) {
    vertex(
      x,
      height * 0.62 -
        noise(x * 0.002, frameCount * 0.005) * 45 -
        sin(x * 0.01) * 5
    );
  }
  vertex(width, height);
  vertex(0, height);
  endShape(CLOSE);
}

function drawLake() {
  const topY = lakeY;
  const c1 = color(30, 100, 170),
    c2 = color(18, 60, 120);

  // gradasi air
  for (let y = topY; y < height; y++) {
    stroke(lerpColor(c1, c2, map(y, topY, height, 0, 1)));
    line(0, y, width, y);
  }

  // garis dasar kolam
  stroke(25, 32, 58);
  line(0, height - 1, width, height - 1);

  // permukaan glossy (dua garis)
  const amp = 10,
    freq = TWO_PI / (width * 0.75),
    phase = frameCount * 0.02;
  noFill();

  // highlight tipis
  stroke(210, 235, 255, 170);
  strokeWeight(2);
  beginShape();
  for (let x = 0; x <= width; x += 6) {
    const y = topY - 2 + sin(x * freq + phase) * (amp * 0.35);
    vertex(x, y);
  }
  endShape();

  // gelombang utama
  stroke(210, 215, 225, 160);
  strokeWeight(2);
  beginShape();
  for (let x = 0; x <= width; x += 6) {
    const y = topY + sin(x * freq + phase) * (amp * 0.55);
    vertex(x, y);
  }
  endShape();

  // garis kedalaman
  stroke(200, 230, 255, 50);
  strokeWeight(1);
  const steps = 8;
  let len = width * 0.42;
  for (let i = 0; i < steps; i++) {
    const yy = topY + 18 + i * 16;
    line(24, yy, 24 + len, yy);
    len *= 0.88;
  }
}

/* ========== Entities ========== */
class Sun {
  constructor(x, y, r) {
    this.x = x;
    this.y = y;
    this.r = r;
    this.a = 0;
  }
  update(s) {
    if (playing) this.a += s;
  }
  display(intensity) {
    noStroke();
    for (let i = 7; i >= 1; i--) {
      let rr = this.r + i * 12,
        alpha = 8 + i * 7 + intensity * 22;
      fill(255, 210, 110, alpha);
      circle(this.x, this.y, rr * 2);
    }
    fill(255, 225, 130);
    circle(this.x, this.y, this.r * 2);
    push();
    translate(this.x, this.y);
    rotate(this.a);
    stroke(255, 225, 130, 140 + intensity * 80);
    strokeWeight(3);
    for (let i = 0; i < 12; i++) {
      let a = (TWO_PI / 12) * i;
      line(
        cos(a) * (this.r + 8),
        sin(a) * (this.r + 8),
        cos(a) * (this.r + 26),
        sin(a) * (this.r + 26)
      );
    }
    pop();
  }
}

class Cloud {
  constructor(x, y, w) {
    this.x = x;
    this.y = y;
    this.base = w;
    this.sw = 0;
    this.off = random(1000);
    this.mass = 60;
    this.massMax = 240;
    this.condensedThisFrame = 0;
  }
  preFrame() {
    this.condensedThisFrame = 0;
  }
  update(speed) {
    if (playing) this.x += sin(frameCount * 0.005 + this.off) * 0.05 * speed;
  }
  addCondensed() {
    this.condensedThisFrame++;
    this.mass = constrain(this.mass + 0.45, 0, this.massMax);
  }
  applySwelling() {
    const target =
      map(this.mass, 0, this.massMax, 0, 46) + this.condensedThisFrame * 0.25;
    this.sw = lerp(this.sw, target, 0.12);
  }
  get radius() {
    return (this.base + this.sw) * 0.46;
  }
  emitRaindrop() {
    if (this.mass < 6) return null;
    const w = this.base + this.sw;
    const ox = random(-w * 0.35, w * 0.35),
      oy = random(w * 0.1, w * 0.18);
    this.mass -= 1.35;
    return new RainDrop(this.x + ox, this.y + oy);
  }
  display() {
    const w = this.base + this.sw;
    noStroke();
    fill(220, 230, 255, 200);
    ellipse(this.x, this.y, w * 0.8, w * 0.5);
    fill(208, 216, 248, 185);
    ellipse(this.x - w * 0.28, this.y + 6, w * 0.56, w * 0.36);
    fill(208, 216, 248, 185);
    ellipse(this.x + w * 0.28, this.y + 6, w * 0.56, w * 0.36);
    fill(230, 238, 255, 170);
    ellipse(this.x, this.y - 10, w * 0.7, w * 0.42);
  }
}

class RainDrop {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.vx = random(-0.15, 0.15);
    this.vy = random(3.2, 4.8);
    this.len = random(10, 16);
    this.dead = false;
  }
  update() {
    if (!playing) return;
    this.x += this.vx;
    this.y += this.vy;
    this.vy += 0.08;
    if (this.y > lakeY - 1) {
      ripples.push(new Ripple(this.x, lakeY));
      this.dead = true;
      particles.push(new WaterParticle(this.x, lakeY - 3, 3));
    }
  }
  display() {
    stroke(160, 205, 255, 220);
    strokeWeight(2);
    line(this.x, this.y - this.len, this.x, this.y);
    noStroke();
    fill(155, 205, 255, 230);
    ellipse(this.x, this.y, 3, 6);
  }
}

class Ripple {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.r = 2;
    this.alpha = 170;
    this.dead = false;
  }
  update() {
    if (!playing) return;
    this.r += 1.8;
    this.alpha -= 3;
    if (this.alpha <= 0) this.dead = true;
  }
  display() {
    noFill();
    stroke(190, 220, 255, this.alpha);
    ellipse(this.x, this.y + 1, this.r * 2, this.r * 0.55);
  }
}

class WaterParticle {
  // kind: 0=uap, 3=runoff
  constructor(x, y, kind = 0) {
    this.x = x;
    this.y = y;
    this.kind = kind;
    this.vx = random(-0.2, 0.2);
    this.vy = random(-0.5, -0.25);
    this.size = random(3, 6);
    this.a = random(TWO_PI);
    this.alpha = 160;
    this.dead = false;
    this.sink = 0;
  }
  nearestCloud() {
    let best = null,
      dmin = 1e9;
    for (const c of clouds) {
      const d = dist(this.x, this.y, c.x, c.y);
      if (d < dmin) {
        dmin = d;
        best = c;
      }
    }
    return best;
  }
  update() {
    if (!playing) return;

    if (currentStage === 0) {
      // EVAPORASI
      this.kind = 0;
      this.vy += map(sunIntensity, 0, 1, -0.002, -0.004);
      this.y += this.vy + sin((this.a += 0.05)) * 0.05;
      this.x += this.vx + sin(this.a) * 0.02;

      // ilangin pas sampe awan
      if (this.y < height * 0.3) {
        const c = this.nearestCloud();
        if (c) c.addCondensed();
        this.dead = true;
      }
    } else if (currentStage === 1) {
      // KONDENSASI
      const c = this.nearestCloud();
      if (c && frameCount % 4 === 0) c.addCondensed();
      this.x += sin((this.a += 0.03)) * 0.06;
      const targetY = lakeY - 120;
      if (this.y > targetY) this.y = lerp(this.y, targetY, 0.06);
      else this.y += sin(this.a * 0.7) * 0.03;
    } else if (currentStage === 2) {
      // PRESIPITASI
      if (this.kind === 3) {
        this.y = lerp(this.y, lakeY - 3, 0.12);
        this.x += 0.52;
        if (this.x > width + 12) this.x = -12;
      } else {
        this.x += sin((this.a += 0.03)) * 0.08;
        this.y += sin(this.a * 0.7) * 0.04;
        if (this.y < height * 0.26) this.y = height * 0.26;
      }
    } else if (currentStage === 3) {
      // KUMPULAN/RUNOFF
      this.kind = 3;
      this.x += 0.55;
      if (this.x > width + 12) this.x = -12;
      const surface = lakeY - 3;
      this.y = lerp(this.y, surface, 0.12);
      if (abs(this.y - surface) < 1.5) {
        this.sink = min(1, this.sink + 0.02);
        this.y = surface + this.sink * 6;
        this.alpha = max(0, this.alpha - 6);
        if (this.sink >= 1 || this.alpha <= 0) this.dead = true;
      }
    }

    // batas horizontal
    if (this.x < -12) this.x = width + 12;
    if (this.x > width + 12) this.x = -12;
  }
  display() {
    if (this.kind === 0) {
      noStroke();
      fill(150, 205, 255, 60 * (this.alpha / 160));
      circle(this.x, this.y, this.size * 2.0);
      fill(150, 205, 255, this.alpha);
      circle(this.x, this.y, this.size * 0.95);
    } else if (this.kind === 3) {
      noStroke();
      fill(120, 200, 255, this.alpha);
      circle(this.x, this.y, this.size * 0.9);
    }
  }
}

/* ========== UI & Controls ========== */
class ButtonChip {
  constructor(i, label) {
    this.i = i;
    this.el = document.createElement("button");
    this.el.className = "chip";
    this.el.textContent = label;
    this.el.onclick = () => setStage(i);
  }
  mount(p) {
    p.appendChild(this.el);
  }
  setActive(b) {
    this.el.classList.toggle("active", !!b);
  }
}
class UI {
  constructor() {
    this.chips = [];
  }
  buildStageChips() {
    const cont = document.getElementById("stageChips");
    if (!cont) return;
    cont.innerHTML = "";
    this.chips = [];
    STAGES.forEach((nm, i) => {
      const c = new ButtonChip(i, nm);
      c.mount(cont);
      this.chips.push(c);
    });
    this.updateStageChips();
  }
  updateStageChips() {
    this.chips.forEach((c, i) => c.setActive(i === currentStage));
  }
}

function canSwitchStageNow() {
  return performance.now() - lastStageSwitchAt >= STAGE_SWITCH_COOLDOWN_MS;
}
function setStage(i) {
  if (!canSwitchStageNow()) return;
  currentStage = i;
  lastStageSwitchAt = performance.now();
  ui && ui.updateStageChips();

  // Reset kuota auto-spawn setiap kali MASUK Evaporasi
  if (i === 0) {
    evapAutoSpawns = 0;
    evapLastSpawnAt = -1e9;
  }
}

function nextStage() {
  setStage((currentStage + 1) % STAGES.length);
}
function prevStage() {
  setStage((currentStage - 1 + STAGES.length) % STAGES.length);
}

function bindControls() {
  const g = (id) => document.getElementById(id);
  const btnPlay = g("btnPlay");
  if (btnPlay) btnPlay.onclick = () => (playing = !playing);
  const btnSpawn = g("btnSpawn");
  if (btnSpawn) btnSpawn.onclick = () => spawnParticles(25);
  const btnPrev = g("btnPrev");
  if (btnPrev) btnPrev.onclick = prevStage;
  const btnNext = g("btnNext");
  if (btnNext) btnNext.onclick = nextStage;
  const btnReset = g("btnReset");
  if (btnReset) btnReset.onclick = resetSimulation;

  const slider = g("sunSlider");
  if (slider) {
    sunIntensity = slider.value / 100;
    slider.oninput = (e) => (sunIntensity = +e.target.value / 100);
  }

  const btnInfo = g("btnInfo");
  if (btnInfo)
    btnInfo.onclick = () => {
      calloutFrames = calloutMax;
    };

  // Keyboard (single handler)
  window.addEventListener("keydown", (e) => {
    if (e.code === "Space") {
      playing = !playing;
      e.preventDefault();
    }
    if (e.key === "+") spawnParticles(25);
    if (e.key === "r" || e.key === "R") resetSimulation();
    if (e.key >= "1" && e.key <= "4") setStage(parseInt(e.key) - 1);
    if (e.key === "ArrowRight") nextStage();
    if (e.key === "ArrowLeft") prevStage();
  });
}

function spawnParticles(n = 15) {
  for (let i = 0; i < n; i++) {
    particles.push(
      new WaterParticle(
        random(20, width - 20),
        random(lakeY - 2, lakeY + 10),
        0
      )
    );
  }
}

function resetSimulation() {
  particles = [];
  raindrops = [];
  ripples = [];
  condensationCloudsAdded = false;

  // reset awan ke tiga awal
  clouds = [];
  for (let i = 0; i < 3; i++) {
    const cx = width * 0.38 + i * 180;
    const cy = height * 0.25 + (i % 2 ? 8 : -8);
    clouds.push(new Cloud(cx, cy, 95 + random(6)));
  }

  // reset kuota auto-spawn Evaporasi
  evapAutoSpawns = 0;
  evapLastSpawnAt = -1e9;

  spawnParticles(40);
  setStage(0);
}

/* ========== Kondensasi: tambah awan (2–3) ========== */
function addCondensationClouds() {
  const canAdd = max(0, MAX_TOTAL_CLOUDS - clouds.length);
  if (canAdd <= 0) return;
  const addN = constrain(floor(random(2, 4)), 1, canAdd); // 2..3, hormati batas
  for (let i = 0; i < addN; i++) {
    const spread = width * 0.7;
    const cx = width * 0.15 + random(spread);
    const cy = height * 0.22 + random(-12, 12);
    clouds.push(new Cloud(cx, cy, 80 + random(12)));
  }
}

/* ========== Callout (panah + kotak info) ========== */
function drawCallout() {
  if (calloutFrames <= 0) return;
  calloutFrames--;
  let text = "",
    from,
    to;
  if (currentStage === 0) {
    text = "Evaporasi: uap muncul perlahan (maks 3 batch), lalu naik ke awan.";
    from = createVector(width / 2 - 180, height * 0.44);
    to = createVector(width / 2, lakeY - 70);
  } else if (currentStage === 1) {
    const c = clouds[Math.floor(clouds.length / 2)];
    text = "Kondensasi: uap menyatu ke awan, massa awan bertambah.";
    from = createVector(c.x - 220, c.y - 110);
    to = createVector(c.x, c.y - 10);
  } else if (currentStage === 2) {
    const c = clouds[Math.floor(clouds.length / 2)];
    text = "Presipitasi: awan melepas tetes air (hujan).";
    from = createVector(c.x + 140, c.y - 80);
    to = createVector(c.x + 10, c.y + 40);
  } else {
    text = "Runoff/Kumpulan: air mengalir & menyatu kembali ke laut.";
    from = createVector(width - 360, lakeY - 120);
    to = createVector(width - 120, lakeY - 6);
  }
  calloutBox(text, from, to);
}
function calloutBox(txt, pos, target) {
  stroke(180, 205, 255, 220);
  strokeWeight(2);
  const mid = createVector(
    lerp(pos.x + 260, target.x, 0.5),
    lerp(pos.y + 28, target.y, 0.5)
  );
  noFill();
  beginShape();
  vertex(pos.x + 260, pos.y + 28);
  vertex(mid.x, mid.y);
  vertex(target.x, target.y);
  endShape();
  push();
  translate(target.x, target.y);
  const ang = atan2(mid.y - target.y, mid.x - target.x);
  rotate(ang);
  fill(180, 205, 255, 220);
  noStroke();
  triangle(0, 0, -10, 4, -10, -4);
  pop();

  const w = 260,
    h = 60;
  fill(14, 21, 48, 220);
  stroke(36, 50, 88, 220);
  rect(pos.x, pos.y, w, h, 12);
  noStroke();
  fill(220, 235, 255);
  textSize(13.5);
  textAlign(LEFT, TOP);
  text(txt, pos.x + 10, pos.y + 10, w - 20, h - 20);
}
