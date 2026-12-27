/* 🥂 حالت گالای طلایی — لایه‌ی نوری لاکچری روی کل صحنه، مستقل از موتور اصلی */
(function () {
  "use strict";
  let on = false;
  let overlay = null, frame = null, banner = null, bannerTimer = 0;
  let audioCtx = null;

  function injectStyle() {
    const st = document.createElement("style");
    st.textContent = `
      #gala-tint{position:fixed;inset:0;z-index:4;pointer-events:none;opacity:0;transition:opacity .9s ease;
        background:radial-gradient(ellipse at 50% 35%, rgba(253,224,71,0.10) 0%, rgba(202,138,4,0.14) 55%, rgba(69,26,3,0.36) 100%);
        mix-blend-mode:soft-light;}
      #gala-tint.on{opacity:1;}
      #gala-frame{position:fixed;inset:6px;z-index:4;pointer-events:none;opacity:0;transition:opacity .9s ease;
        border:1.5px solid rgba(250,204,21,0.75);border-radius:18px;
        box-shadow:inset 0 0 0 1px rgba(253,230,138,0.25), inset 0 0 60px rgba(250,204,21,0.18), 0 0 26px rgba(250,204,21,0.25);}
      #gala-frame.on{opacity:1;}
      #gala-banner{position:fixed;top:44%;left:50%;transform:translate(-50%,-10px);z-index:24;pointer-events:none;
        font-family:Georgia,'Times New Roman',serif;letter-spacing:.14em;font-size:clamp(16px,2.6vw,26px);font-weight:700;
        color:#fef3c7;text-shadow:0 0 18px rgba(250,204,21,0.9),0 2px 6px rgba(0,0,0,0.6);
        background:linear-gradient(90deg,transparent,rgba(120,53,15,0.55),transparent);padding:10px 28px;
        opacity:0;transition:opacity .6s ease,transform .6s ease;white-space:nowrap;}
      #gala-banner.show{opacity:1;transform:translate(-50%,0);}
      #btn-gala.on{background:linear-gradient(135deg,#ca8a04,#a16207) !important;border-color:#fde68a !important;color:#fffbeb !important;box-shadow:0 0 14px rgba(250,204,21,0.6);}
    `;
    document.head.appendChild(st);
  }

  function build() {
    injectStyle();
    overlay = document.createElement("div"); overlay.id = "gala-tint";
    frame = document.createElement("div"); frame.id = "gala-frame";
    banner = document.createElement("div"); banner.id = "gala-banner";
    banner.textContent = "✦ شب گالای طلایی ✦";
    document.body.appendChild(overlay); document.body.appendChild(frame); document.body.appendChild(banner);
  }

  // آکورد پیانوی ملایم (C · E · G · B) با پوشش صدای نرم
  function chord() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx) audioCtx = new AC();
      const now = audioCtx.currentTime;
      [261.63, 329.63, 392.0, 493.88].forEach((f, i) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = "triangle"; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, now + i * 0.06);
        g.gain.exponentialRampToValueAtTime(0.05, now + i * 0.06 + 0.25);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(now + i * 0.06); o.stop(now + 2.7);
      });
    } catch (e) {}
  }

  function setOn(v) {
    on = v;
    overlay.classList.toggle("on", on);
    frame.classList.toggle("on", on);
    const btn = document.getElementById("btn-gala");
    if (btn) {
      btn.classList.toggle("on", on);
      btn.textContent = on ? "🥂 خاموش کردن گالا" : "🥂 حالت گالا";
    }
    clearTimeout(bannerTimer);
    if (on) {
      chord();
      banner.classList.add("show");
      bannerTimer = setTimeout(() => banner.classList.remove("show"), 3200);
    } else {
      banner.classList.remove("show");
    }
  }

  function toggle() {
    if (!overlay) build();
    setOn(!on);
  }

  let bound = false;
  function bindBtn() {
    const btn = document.getElementById("btn-gala");
    if (btn && !bound) { bound = true; btn.addEventListener("click", toggle); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindBtn);
  else bindBtn();
  window.GalaMode = { toggle, isOn: () => on };
})();
