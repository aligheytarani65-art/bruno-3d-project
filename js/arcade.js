/* 🕹 بازی آرکید نئونی روی مانیتورهای اتاق گیمینگ — مستقل از موتور اصلی */
(function () {
  "use strict";
  const W = 480, H = 360;
  const COLS = 10, ROWS = 5;
  const ROW_COLORS = ["#22d3ee", "#a855f7", "#f472b6", "#facc15", "#4ade80"];
  let overlay = null, canvas = null, ctx = null;
  let isOpen = false, raf = 0, lastT = 0;
  let best = 0;
  try { best = Number(localStorage.getItem("arcadeBest") || 0) || 0; } catch (e) {}

  let S = null; // حالت بازی
  function newBricks() {
    const gap = 4, x0 = 20, top = 46;
    const bw = (W - 40 - (COLS - 1) * gap) / COLS, bh = 16;
    const list = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      list.push({ x: x0 + c * (bw + gap), y: top + r * (bh + gap), w: bw, h: bh, row: r, alive: true });
    }
    return list;
  }
  function resetBall() {
    S.ball.stuck = true;
    S.ball.x = S.paddle.x + S.paddle.w / 2; S.ball.y = S.paddle.y - 8;
    S.ball.vx = 0; S.ball.vy = 0;
  }
  function newGame(keepBest) {
    S = {
      paddle: { x: W / 2 - 45, y: H - 22, w: 90, h: 10 },
      ball: { x: 0, y: 0, vx: 0, vy: 0, r: 6, stuck: true },
      bricks: newBricks(), score: 0, lives: 3, level: 1, combo: 0,
      over: false, flash: 0, t: 0
    };
    resetBall();
  }
  function speed() { return 260 * (1 + 0.08 * (S.level - 1)); }
  function beep(f, d) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!beep.ctx) beep.ctx = new AC();
      const o = beep.ctx.createOscillator(), g = beep.ctx.createGain();
      o.type = "square"; o.frequency.value = f; g.gain.value = 0.05;
      o.connect(g); g.connect(beep.ctx.destination);
      o.start(); o.stop(beep.ctx.currentTime + d);
    } catch (e) {}
  }
  function launch() {
    if (S.over) { newGame(true); return; }
    if (!S.ball.stuck) return;
    S.ball.stuck = false;
    const a = (-Math.PI / 2) + (Math.random() - 0.5) * 0.5;
    S.ball.vx = Math.cos(a) * speed(); S.ball.vy = Math.sin(a) * speed();
    beep(520, 0.08);
  }
  function loseLife() {
    S.lives--; S.combo = 0; beep(140, 0.25);
    if (S.lives <= 0) {
      S.over = true;
      if (S.score > best) { best = S.score; try { localStorage.setItem("arcadeBest", String(best)); } catch (e) {} }
      return;
    }
    resetBall();
  }
  function update(dt) {
    S.t += dt;
    if (S.flash > 0) S.flash -= dt;
    if (S.over) return;
    const b = S.ball, p = S.paddle;
    if (b.stuck) { b.x = p.x + p.w / 2; b.y = p.y - 8; return; }
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x - b.r < 0) { b.x = b.r; b.vx = Math.abs(b.vx); beep(330, 0.03); }
    if (b.x + b.r > W) { b.x = W - b.r; b.vx = -Math.abs(b.vx); beep(330, 0.03); }
    if (b.y - b.r < 0) { b.y = b.r; b.vy = Math.abs(b.vy); beep(330, 0.03); }
    // پدل
    if (b.vy > 0 && b.y + b.r >= p.y && b.y + b.r <= p.y + p.h + 8 && b.x >= p.x - b.r && b.x <= p.x + p.w + b.r) {
      const t = Math.max(-1, Math.min(1, (b.x - (p.x + p.w / 2)) / (p.w / 2)));
      const sp = speed();
      b.vx = t * sp * 0.95;
      b.vy = -Math.sqrt(Math.max(sp * sp - b.vx * b.vx, 0.25 * sp * sp));
      b.y = p.y - b.r;
      beep(440, 0.04);
    }
    // آجرها
    for (const br of S.bricks) {
      if (!br.alive) continue;
      if (b.x + b.r > br.x && b.x - b.r < br.x + br.w && b.y + b.r > br.y && b.y - b.r < br.y + br.h) {
        const ox = Math.min(b.x + b.r - br.x, br.x + br.w - (b.x - b.r));
        const oy = Math.min(b.y + b.r - br.y, br.y + br.h - (b.y - b.r));
        if (ox < oy) b.vx = -b.vx; else b.vy = -b.vy;
        br.alive = false;
        S.combo++;
        const mult = 1 + Math.floor(S.combo / 5);
        S.score += (10 + (ROWS - 1 - br.row) * 5) * mult;
        beep(660 + S.combo * 25, 0.05);
        break;
      }
    }
    if (!S.bricks.some((x) => x.alive)) {
      S.level++; S.bricks = newBricks(); S.flash = 1.4; resetBall(); beep(880, 0.3);
      return;
    }
    if (b.y - b.r > H) loseLife();
  }
  function draw() {
    const g = ctx;
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#05010f"); bg.addColorStop(1, "#0b1026");
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(34,211,238,0.07)"; g.lineWidth = 1;
    for (let x = 0; x <= W; x += 24) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    for (let y = 0; y <= H; y += 24) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
    // آجرها
    for (const br of S.bricks) {
      if (!br.alive) continue;
      const c = ROW_COLORS[br.row % ROW_COLORS.length];
      g.shadowColor = c; g.shadowBlur = 12; g.fillStyle = c;
      g.fillRect(br.x, br.y, br.w, br.h);
    }
    g.shadowBlur = 0;
    // پدل
    const p = S.paddle;
    const pg = g.createLinearGradient(p.x, 0, p.x + p.w, 0);
    pg.addColorStop(0, "#22d3ee"); pg.addColorStop(1, "#f472b6");
    g.shadowColor = "#22d3ee"; g.shadowBlur = 16; g.fillStyle = pg;
    g.fillRect(p.x, p.y, p.w, p.h);
    // توپ
    g.shadowColor = "#ffffff"; g.shadowBlur = 14; g.fillStyle = "#ffffff";
    g.beginPath(); g.arc(S.ball.x, S.ball.y, S.ball.r, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    // HUD
    g.font = "bold 14px Tahoma, sans-serif"; g.textBaseline = "top";
    g.fillStyle = "#e0f2fe"; g.textAlign = "left";
    g.fillText("امتیاز: " + S.score, 12, 10);
    g.textAlign = "right";
    g.fillText("رکورد: " + Math.max(best, S.score), W - 12, 10);
    g.textAlign = "center";
    g.fillStyle = "#facc15";
    g.fillText("مرحله " + S.level + "   ·   جان: " + "●".repeat(Math.max(0, S.lives)), W / 2, 26);
    if (S.combo >= 5) {
      g.fillStyle = "#f472b6"; g.font = "bold 13px Tahoma, sans-serif";
      g.fillText("کامبو x" + (1 + Math.floor(S.combo / 5)) + "  (" + S.combo + ")", W / 2, H - 52);
    }
    // پیام‌ها
    g.textBaseline = "middle"; g.font = "bold 16px Tahoma, sans-serif";
    if (S.over) {
      g.fillStyle = "rgba(0,0,0,0.6)"; g.fillRect(0, H / 2 - 40, W, 80);
      g.fillStyle = "#f87171"; g.fillText("باختی! امتیاز نهایی: " + S.score, W / 2, H / 2 - 12);
      g.fillStyle = "#e0f2fe"; g.fillText("Space یا کلیک برای بازی دوباره", W / 2, H / 2 + 14);
    } else if (S.ball.stuck && S.flash <= 0) {
      g.fillStyle = "#86efac"; g.fillText("Space یا کلیک برای شروع", W / 2, H - 80);
    }
    if (S.flash > 0) {
      g.globalAlpha = Math.min(1, S.flash);
      g.fillStyle = "#facc15"; g.font = "bold 26px Tahoma, sans-serif";
      g.fillText("مرحله " + S.level + " 🔥", W / 2, H / 2);
      g.globalAlpha = 1;
    }
  }
  function movePaddleTo(clientX) {
    const r = canvas.getBoundingClientRect();
    const x = (clientX - r.left) / r.width * W;
    S.paddle.x = Math.max(0, Math.min(W - S.paddle.w, x - S.paddle.w / 2));
    if (S.ball.stuck) resetBall();
  }
  const KEYS = { ArrowLeft: "L", KeyA: "L", ArrowRight: "R", KeyD: "R", Space: "S", Escape: "X" };
  let held = { L: false, R: false };
  function onKeyDown(e) {
    if (!isOpen) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const k = KEYS[e.code];
    if (!k) return;
    if (k === "X") { close(); return; }
    if (k === "S") { if (!e.repeat) { if (S.over) newGame(true); else launch(); } return; }
    held[k] = true;
  }
  function onKeyUp(e) {
    if (!isOpen) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const k = KEYS[e.code];
    if (k === "L" || k === "R") held[k] = false;
  }
  // حرکت پدل با کیبورد (در هر فریم)
  function keyboardStep(dt) {
    if (!S || S.over) return;
    const v = 420 * dt;
    if (held.L) S.paddle.x = Math.max(0, S.paddle.x - v);
    if (held.R) S.paddle.x = Math.min(W - S.paddle.w, S.paddle.x + v);
    if (S.ball.stuck) resetBall();
  }
  function frame2(t) {
    if (!isOpen) return;
    const dt = Math.min(1 / 30, (t - lastT) / 1000 || 0); lastT = t;
    keyboardStep(dt);
    update(dt); draw();
    raf = requestAnimationFrame(frame2);
  }

  function injectStyle() {
    const st = document.createElement("style");
    st.textContent = `
      #arcade-overlay{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;background:rgba(2,6,23,0.72);backdrop-filter:blur(3px);}
      #arcade-overlay.open{display:flex;}
      #arcade-box{background:#0b1026;border:2px solid #22d3ee;border-radius:16px;padding:12px;box-shadow:0 0 30px rgba(34,211,238,0.45);display:flex;flex-direction:column;gap:8px;align-items:center;max-width:96vw;}
      #arcade-head{width:100%;display:flex;justify-content:space-between;align-items:center;color:#e0f2fe;font-weight:800;font-size:14px;}
      #arcade-close{background:#1e293b;color:#fca5a5;border:1px solid #ef4444;border-radius:10px;padding:5px 10px;cursor:pointer;font-weight:800;}
      #arcade-canvas{width:min(92vw,640px);height:auto;aspect-ratio:4/3;border-radius:10px;background:#05010f;touch-action:none;cursor:none;}
      #arcade-help{color:#94a3b8;font-size:12px;text-align:center;line-height:1.7;}
    `;
    document.head.appendChild(st);
  }
  function build() {
    injectStyle();
    overlay = document.createElement("div");
    overlay.id = "arcade-overlay";
    overlay.innerHTML = `
      <div id="arcade-box">
        <div id="arcade-head"><span>🕹 آرکید نئونی · اتاق گیمینگ</span><button id="arcade-close">✖ بستن (Esc)</button></div>
        <canvas id="arcade-canvas" width="${W}" height="${H}"></canvas>
        <div id="arcade-help">← → یا A D برای حرکت · Space یا کلیک برای شلیک · موس/لمس هم کار می‌کنه<br>آجرها رو بشکن، کامبو بساز و رکورد رو بزن!</div>
      </div>`;
    document.body.appendChild(overlay);
    canvas = document.getElementById("arcade-canvas");
    ctx = canvas.getContext("2d");
    document.getElementById("arcade-close").addEventListener("click", close);
    canvas.addEventListener("mousemove", (e) => movePaddleTo(e.clientX));
    canvas.addEventListener("click", () => { if (S.over) newGame(true); else launch(); });
    canvas.addEventListener("touchmove", (e) => { e.preventDefault(); movePaddleTo(e.touches[0].clientX); }, { passive: false });
    canvas.addEventListener("touchstart", (e) => { e.preventDefault(); movePaddleTo(e.touches[0].clientX); if (S.over) newGame(true); else launch(); }, { passive: false });
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
  }
  function open() {
    if (!overlay) build();
    newGame(true);
    held = { L: false, R: false };
    isOpen = true;
    overlay.classList.add("open");
    lastT = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame2);
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    cancelAnimationFrame(raf);
    if (overlay) overlay.classList.remove("open");
  }
  window.ArcadeGame = { open, close, isOpen: () => isOpen };
  let bound = false;
  function bindBtn() {
    const btn = document.getElementById("house-game-btn");
    if (btn && !bound) { bound = true; btn.addEventListener("click", open); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindBtn);
  else bindBtn();
})();
