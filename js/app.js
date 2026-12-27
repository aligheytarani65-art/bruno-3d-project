/* js/app.js — موتور WebGL 1.0 و منطق کامل بازی */

(() => {
  "use strict";

  // ---------- 1. راه‌اندازی WebGL ----------
  const canvas = document.getElementById("gl-canvas");
  const gl = canvas.getContext("webgl", { antialias: true, alpha: false, powerPreference: "high-performance" })
          || canvas.getContext("experimental-webgl");

  if (!gl) {
    const err = document.createElement("div");
    err.className = "webgl-error";
    err.innerHTML = "<h2>مرورگر شما از WebGL پشتیبانی نمی‌کند</h2><p>لطفاً با نسخه جدید Chrome، Firefox یا Edge باز کنید.</p>";
    document.body.appendChild(err);
    return;
  }

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  const SEA_Y = -0.35;

  // ---------- 2. ابزارهای ریاضی ----------
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstepJS(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function hexToRgb(hex) {
    const n = parseInt(hex.replace("#", ""), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function mat4Mul(a, b, out = new Float32Array(16)) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1 / (near - far);
    const m = new Float32Array(16);
    m[0] = f / aspect; m[5] = f;
    m[10] = (far + near) * nf; m[11] = -1;
    m[14] = (2 * far * near) * nf;
    return m;
  }

  function mat4LookAt(eye, target, up = [0, 1, 0]) {
    let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;
    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    const m = new Float32Array(16);
    m[0] = xx; m[1] = yx; m[2] = zx;
    m[4] = xy; m[5] = yy; m[6] = zy;
    m[8] = xz; m[9] = yz; m[10] = zz;
    m[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    m[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    m[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    m[15] = 1;
    return m;
  }

  function mat4FromTRS(tx, ty, tz, rx, ry, rz, sx, sy, sz, out = new Float32Array(16)) {
    const cx = Math.cos(rx), sxr = Math.sin(rx);
    const cy = Math.cos(ry), syr = Math.sin(ry);
    const cz = Math.cos(rz), szr = Math.sin(rz);
    const r00 = cy * cz + syr * sxr * szr;
    const r01 = cz * syr * sxr - cy * szr;
    const r02 = cx * syr;
    const r10 = cx * szr;
    const r11 = cx * cz;
    const r12 = -sxr;
    const r20 = cy * sxr * szr - cz * syr;
    const r21 = syr * szr + cy * cz * sxr;
    const r22 = cy * cx;
    out[0] = r00 * sx; out[1] = r10 * sx; out[2] = r20 * sx; out[3] = 0;
    out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0;
    out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0;
    out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
    return out;
  }

  // ---------- 3. تابع مشترک ارتفاع‌نگار زمین (همسان در JS و GLSL دریا!) ----------
  function getTerrainHeight(x, z) {
    const eastExt = smoothstepJS(8.0, 42.0, x) * 34.0;
    const westExt = smoothstepJS(-16.0, -48.0, x) * 28.0;
    const rx = x / (68.0 + eastExt + westExt);
    const northExt = smoothstepJS(-4.0, -36.0, z) * 76.0;
    const rz = (z + 4.0) / (62.0 + northExt);
    const islandDist = Math.hypot(rx, rz);
    const coastWave = 0.06 * Math.sin(x * 0.10 + z * 0.07) + 0.05 * Math.cos(x * 0.06 - z * 0.11);
    const edgeD = islandDist + coastWave;

    let h = 0.18 - smoothstepJS(0.76, 1.07, edgeD) * 3.1;

    // خلیج شنی جنوبی برای ورود نرم ماشین داخل دریا
    const coveDist = Math.hypot((x + 3.0) / 34.0, (z - 46.5) / 22.0);
    const coveCarve = 1.0 - smoothstepJS(0.32, 1.05, coveDist);
    h -= coveCarve * 1.05;

    // صاف نگه‌داشتن مرکز جزیره (اسپاون + میدان بزرگ و باز برای رانندگی!)
    const hubFlat = 1.0 - smoothstepJS(10.0, 22.0, Math.hypot(x, z + 1.0));

    // وزن تپه‌های کویر (شرق)
    const desertW = smoothstepJS(12.0, 28.0, x) * (1.0 - smoothstepJS(0.72, 0.98, edgeD));
    const dunes = Math.sin(x * 0.16 + z * 0.07) * 1.15
                + Math.cos(z * 0.20 - x * 0.09) * 0.85
                + Math.sin((x + z) * 0.11) * 0.65;
    h += desertW * (0.68 + Math.max(-0.35, dunes * 0.72)) * (1.0 - hubFlat);

    // وزن تپه‌های جنگل (شمال غرب)
    const forestW = (1.0 - smoothstepJS(-10.0, 8.0, x))
                  * (1.0 - smoothstepJS(8.0, 22.0, z))
                  * (1.0 - smoothstepJS(0.72, 0.98, edgeD));
    const hills = Math.sin(x * 0.13 - 0.5) * Math.cos(z * 0.14 + 0.4) * 1.05
                + 0.35 * Math.sin(x * 0.27 + z * 0.23);
    h += forestW * (0.58 + Math.max(-0.22, hills)) * (1.0 - hubFlat);

    // واحه آب شیرین در کویر (38.0, 15.0)
    const oasisD = Math.hypot(x - 38.0, z - 15.0);
    const oasisW = 1.0 - smoothstepJS(2.8, 7.6, oasisD);
    h = h * (1.0 - oasisW) + (-0.78) * oasisW;

    // صاف کردن محوطه هرم (38.0, -20.0)
    const pyrFlat = 1.0 - smoothstepJS(6.5, 11.8, Math.hypot(x - 38.0, z + 20.0));
    h = h * (1.0 - pyrFlat) + 0.92 * pyrFlat;

    // صاف کردن دماغه فانوس دریایی (22.0, 33.0)
    const lhFlat = 1.0 - smoothstepJS(4.4, 8.6, Math.hypot(x - 22.0, z - 33.0));
    h = h * (1.0 - lhFlat) + 1.05 * lhFlat;

    // صاف کردن کف کلبه جنگلی (-30.0, -20.0)
    const cabFlat = 1.0 - smoothstepJS(4.5, 9.0, Math.hypot(x + 30.0, z + 20.0));
    h = h * (1.0 - cabFlat) + 1.15 * cabFlat;

    // فلات بزرگ و دلباز مرکز
    h = h * (1.0 - hubFlat * 0.92);
    // صاف کردن محوطه پارکینگ ۵ جایگاهی (-13.0, 4.0)
    const parkD = Math.hypot((x + 13.0) * 1.15, (z - 4.0) * 0.86);
    const parkFlat = 1.0 - smoothstepJS(9.2, 12.6, parkD);
    h = h * (1.0 - parkFlat) + 0.24 * parkFlat;

    // صاف کردن محوطه ویلای مدرن (-34.5, 9.5) با فاصله زیاد از پارکینگ
    const houseD = Math.hypot((x + 34.5) * 0.72, (z - 9.5) * 0.76);
    const houseFlat = 1.0 - smoothstepJS(7.8, 11.4, houseD);
    h = h * (1.0 - houseFlat) + 0.38 * houseFlat;

    // صاف کردن محوطه پمپ بنزین (22.0, 3.5)
    const gasD = Math.hypot((x - 22.0) * 0.92, (z - 3.5) * 0.96);
    const gasFlat = 1.0 - smoothstepJS(5.8, 9.2, gasD);
    h = h * (1.0 - gasFlat) + 0.20 * gasFlat;
    // صاف کردن محوطه بازرگانی محسن جعفری (مغازه بزرگ پیچ و مهره) (22.0, -10.5)
    const cafeD = Math.hypot((x - 22.0) * 0.96, (z + 10.5) * 1.12);
    const cafeFlat = 1.0 - smoothstepJS(5.8, 9.0, cafeD);
    h = h * (1.0 - cafeFlat) + 0.20 * cafeFlat;
    // صاف کردن محوطه کارواش اتوماتیک (11.0, 17.5)
    const washD = Math.hypot((x - 11.0) * 0.94, (z - 17.5) * 1.25);
    const washFlat = 1.0 - smoothstepJS(5.0, 8.0, washD);
    h = h * (1.0 - washFlat) + 0.19 * washFlat;
    // صاف کردن محوطه تعمیرگاه و تیونینگ‌شاپ (-1.0, -23.5)
    const tuneD = Math.hypot((x + 1.0) * 0.92, (z + 23.5) * 1.12);
    const tuneFlat = 1.0 - smoothstepJS(5.6, 8.8, tuneD);
    h = h * (1.0 - tuneFlat) + 0.22 * tuneFlat;
    // صاف کردن محوطه سالن اختصاصی بولینگ VIP (-16.5, -29.5)
    const bowlD = Math.hypot((x + 16.5) * 0.82, (z + 29.5) * 0.95);
    const bowlFlat = 1.0 - smoothstepJS(6.8, 10.8, bowlD);
    h = h * (1.0 - bowlFlat) + 0.24 * bowlFlat;
    // صاف کردن محوطه گالری طلافروشی سلطنتی نزدیک مرکز جزیره (-1.0, -23.5) — جایگزین تیونینگ‌شاپ!
    const goldD = Math.hypot((x + 1.0) * 0.85, (z + 23.5) * 0.92);
    const goldFlat = 1.0 - smoothstepJS(6.8, 10.6, goldD);
    h = h * (1.0 - goldFlat) + 0.24 * goldFlat;
    // صاف کردن بلوار لاکچری داون‌تاون: بانک مرکزی (-20,-56)، باشگاه گلف سلطنتی (26.5,-54) و میدان مرکزی!
    // صاف کردن محوطه نمایشگاه VIP هوندا CB1300 (16.5, -26.5)
    const bikeFlat = 1.0 - smoothstepJS(6.4, 9.8, Math.hypot((x - 16.5) * 0.86, (z + 26.5) * 0.98));
    h = h * (1.0 - bikeFlat) + 0.24 * bikeFlat;
    const bankFlat = 1.0 - smoothstepJS(8.2, 13.0, Math.hypot((x + 20.0) * 0.82, (z + 55.0) * 0.90));
    h = h * (1.0 - bankFlat) + 0.24 * bankFlat;
    const dtEastFlat = 1.0 - smoothstepJS(8.0, 12.8, Math.hypot((x - 21.0) * 0.85, (z + 54.0) * 0.85));
    h = h * (1.0 - dtEastFlat) + 0.24 * dtEastFlat;
    // صاف کردن زمین وسیع و هم‌سطح باشگاه گلف سلطنتی (26.5, -54.0)!
    const golfFlat = 1.0 - smoothstepJS(13.8, 18.2, Math.hypot((x - 26.5) * 0.86, (z + 54.0) * 1.38));
    h = h * (1.0 - golfFlat) + 0.24 * golfFlat;
    // صاف کردن محوطه اتاق پرو و زره بتمن VIP در مرکز میدان شمالی (0.0, -44.8)
    const wdFlat = 1.0 - smoothstepJS(6.4, 10.6, Math.hypot(x * 0.82, (z + 44.8) * 1.05));
    h = h * (1.0 - wdFlat) + 0.24 * wdFlat;
    // صاف کردن محوطه وسیع و دلباز استخر و رختکن کارتی VIP در شمال جزیره (0.0, -84.0)
    const poolFlat = 1.0 - smoothstepJS(17.8, 23.5, Math.hypot(x * 0.82, (z + 84.0) * 1.06));
    h = h * (1.0 - poolFlat) + 0.24 * poolFlat;
    // صاف کردن محوطه وسیع باشگاه بوکس VIP در غرب جزیره (-50.0, -46.0)
    const boxFlat = 1.0 - smoothstepJS(12.0, 16.8, Math.hypot((x + 50.0) * 0.88, (z + 46.0) * 1.02));
    h = h * (1.0 - boxFlat) + 0.24 * boxFlat;
    // صاف کردن محوطه کلوب پینگ‌پنگ رویال (دو میز طلایی و سبز زمردی) در شمال شرق (42.0, -80.0)
    const ppFlat = 1.0 - smoothstepJS(17.5, 23.0, Math.hypot((x - 46.0) * 0.86, (z + 80.0) * 1.08));
    h = h * (1.0 - ppFlat) + 0.24 * ppFlat;
    return h;
  }

  // تشخیص منطقه فعلی (برای HUD، صدا و نوع گردوغبار/پاشش آب!)
  function getBiomeAt(x, z, y) {
    if (y <= SEA_Y + 0.20) return "water";
    if (x >= -17.4 && x <= -8.8 && z >= -5.2 && z <= 13.2) return "parking";
    if (x >= 17.2 && x <= 26.8 && z >= -0.4 && z <= 7.4) return "gas";
    if (x >= 18.6 && x <= 25.4 && z >= -12.7 && z <= -8.3) return "cafe";
    if (x >= 6.6 && x <= 15.4 && z >= 14.9 && z <= 20.1) return "carwash";
    if (x >= -23.5 && x <= -9.5 && z >= -34.8 && z <= -24.2) return "bowl";
    if (x >= -6.8 && x <= 4.8 && z >= -27.5 && z <= -19.5) return "gold";
    if (x >= -27.5 && x <= -12.5 && z >= -61.5 && z <= -48.5) return "bank";
    if (x >= 13.0 && x <= 40.0 && z >= -62.0 && z <= -46.0) return "golf";
    if (x >= -6.2 && x <= 6.2 && z >= -49.2 && z <= -40.4) return "wardrobe";
    if (x >= -17.5 && x <= 17.5 && z >= -95.5 && z <= -72.5) return "pool";
    if (x >= -61.5 && x <= -38.5 && z >= -55.5 && z <= -36.5) return "boxing";
    if (x >= 29.0 && x <= 63.0 && z >= -89.0 && z <= -71.0) return "pingpong";
    if (x >= -16.0 && x <= 8.0 && z >= 44.5 && z <= 53.5) return "yacht";
    if (x >= -40.5 && x <= -27.5 && z >= 3.5 && z <= 15.5) return "house";
    if (z > 21.0 && x < 26.0) return "sea";
    if (x > 14.0 && z < 28.0) return "desert";
    if (x < -8.0 && z < 16.0) return "forest";
    return "hub";
  }

  const BIOME_LABELS = {
    hub:     "🧭 مرکز جزیره",
    parking: "🅿️ پارکینگ اختصاصی",
    gas:     "⛽ جایگاه ۱۱۰",
    cafe:    "🔩 بازرگانی محسن جعفری",
    carwash: "🧼 کارواش اتوماتیک",
    tuning:  "🔧 تیونینگ‌شاپ",
    bowl:    "🎳 سالن بولینگ VIP",
    gold:    "💍 طلافروشی سلطنتی",
    bank:    "🏦 بانک مرکزی و ۲ عابر بانک",
    golf:    "⛳ باشگاه گلف سلطنتی VIP",
    wardrobe:"🦇 اتاق پرو و زره بتمن VIP",
    pool:    "🏊 استخر و رختکن VIP",
    boxing:  "🥊 باشگاه بوکس VIP",
    yacht:   "🛥️ ابرکشتی لاکچری",
    house:   "🏠 محوطه ویلا",
    forest:  "🌲 جنگل سرسبز",
    desert:  "🏜 کویر و تپه‌های شنی",
    sea:     "🌊 ساحل و دریا",
    water:   "💦 داخل آب دریا!"
  };

  // ---------- 4. کامپایل شیدرهای GLSL ----------
  function compileShader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error("Shader error:", gl.getShaderInfoLog(s));
    }
    return s;
  }

  function createProgram(vsSrc, fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, compileShader(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compileShader(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error("Program link error:", gl.getProgramInfoLog(p));
    }
    return p;
  }

  // شیدر مشترک GLSL برای محاسبه دقیق ارتفاع (همسان با JS) جهت فوم ساحلی و عمق آب
  const GLSL_TERRAIN_FN = `
    float terrainH(vec2 p) {
      float x = p.x;
      float z = p.y;
      float eastExt = smoothstep(8.0, 42.0, x) * 34.0;
      float westExt = smoothstep(-16.0, -48.0, x) * 28.0;
      float northExt = smoothstep(-4.0, -36.0, z) * 76.0;
      float islandDist = length(vec2(x / (68.0 + eastExt + westExt), (z + 4.0) / (62.0 + northExt)));
      float coastWave = 0.06 * sin(x * 0.10 + z * 0.07) + 0.05 * cos(x * 0.06 - z * 0.11);
      float edgeD = islandDist + coastWave;
      float h = 0.18 - smoothstep(0.76, 1.07, edgeD) * 3.1;

      float coveDist = length(vec2((x + 3.0) / 34.0, (z - 46.5) / 22.0));
      h -= (1.0 - smoothstep(0.32, 1.05, coveDist)) * 1.05;

      float hubFlat = 1.0 - smoothstep(10.0, 22.0, length(vec2(x, z + 1.0)));

      float desertW = smoothstep(12.0, 28.0, x) * (1.0 - smoothstep(0.72, 0.98, edgeD));
      float dunes = sin(x * 0.16 + z * 0.07) * 1.15 + cos(z * 0.20 - x * 0.09) * 0.85 + sin((x + z) * 0.11) * 0.65;
      h += desertW * (0.68 + max(-0.35, dunes * 0.72)) * (1.0 - hubFlat);

      float forestW = (1.0 - smoothstep(-10.0, 8.0, x)) * (1.0 - smoothstep(8.0, 22.0, z)) * (1.0 - smoothstep(0.72, 0.98, edgeD));
      float hills = sin(x * 0.13 - 0.5) * cos(z * 0.14 + 0.4) * 1.05 + 0.35 * sin(x * 0.27 + z * 0.23);
      h += forestW * (0.58 + max(-0.22, hills)) * (1.0 - hubFlat);

      float oasisW = 1.0 - smoothstep(2.8, 7.6, length(vec2(x - 38.0, z - 15.0)));
      h = mix(h, -0.78, oasisW);

      float pyrFlat = 1.0 - smoothstep(6.5, 11.8, length(vec2(x - 38.0, z + 20.0)));
      h = mix(h, 0.92, pyrFlat);

      float lhFlat = 1.0 - smoothstep(4.4, 8.6, length(vec2(x - 22.0, z - 33.0)));
      h = mix(h, 1.05, lhFlat);

      float cabFlat = 1.0 - smoothstep(4.5, 9.0, length(vec2(x + 30.0, z + 20.0)));
      h = mix(h, 1.15, cabFlat);

      h = h * (1.0 - hubFlat * 0.92);
      float parkD = length(vec2((x + 13.0) * 1.15, (z - 4.0) * 0.86));
      float parkFlat = 1.0 - smoothstep(9.2, 12.6, parkD);
      h = mix(h, 0.24, parkFlat);

      float houseD = length(vec2((x + 34.5) * 0.72, (z - 9.5) * 0.76));
      float houseFlat = 1.0 - smoothstep(7.8, 11.4, houseD);
      h = mix(h, 0.38, houseFlat);

      float gasD = length(vec2((x - 22.0) * 0.92, (z - 3.5) * 0.96));
      float gasFlat = 1.0 - smoothstep(5.8, 9.2, gasD);
      h = mix(h, 0.20, gasFlat);
      float cafeD = length(vec2((x - 22.0) * 0.96, (z + 10.5) * 1.12));
      float cafeFlat = 1.0 - smoothstep(5.8, 9.0, cafeD);
      h = mix(h, 0.20, cafeFlat);
      float washD = length(vec2((x - 11.0) * 0.94, (z - 17.5) * 1.25));
      float washFlat = 1.0 - smoothstep(5.0, 8.0, washD);
      h = mix(h, 0.19, washFlat);
      float tuneD = length(vec2((x + 1.0) * 0.92, (z + 23.5) * 1.12));
      float tuneFlat = 1.0 - smoothstep(5.6, 8.8, tuneD);
      h = mix(h, 0.22, tuneFlat);
      float bowlD = length(vec2((x + 16.5) * 0.82, (z + 29.5) * 0.95));
      float bowlFlat = 1.0 - smoothstep(6.8, 10.8, bowlD);
      h = mix(h, 0.24, bowlFlat);
      float goldD = length(vec2((x + 1.0) * 0.85, (z + 23.5) * 0.92));
      float goldFlat = 1.0 - smoothstep(6.8, 10.6, goldD);
      h = mix(h, 0.24, goldFlat);
      float bankFlat = 1.0 - smoothstep(8.2, 13.0, length(vec2((x + 20.0) * 0.82, (z + 55.0) * 0.90)));
      h = mix(h, 0.24, bankFlat);
      float dtEastFlat = 1.0 - smoothstep(8.0, 12.8, length(vec2((x - 21.0) * 0.85, (z + 54.0) * 0.85)));
      h = mix(h, 0.24, dtEastFlat);
      float golfFlat = 1.0 - smoothstep(13.8, 18.2, length(vec2((x - 26.5) * 0.86, (z + 54.0) * 1.38)));
      h = mix(h, 0.24, golfFlat);
      float wdFlat = 1.0 - smoothstep(6.4, 10.6, length(vec2(x * 0.82, (z + 44.8) * 1.05)));
      h = mix(h, 0.24, wdFlat);
      return h;
    }
  `;

  // شیدر اصلی اشیا (ماشین آفرود، درختان، هرم، کاکتوس، کلبه، فانوس، قایق و...)
  const mainVS = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec3 aColor;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform mat4 uModel;
    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec3 vColor;
    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vNorm = normalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNorm);
      vColor = aColor;
      gl_Position = uProj * uView * wp;
    }
  `;

  const mainFS = `
    precision mediump float;
    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec3 vColor;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uSkyColor;
    uniform vec3 uGroundBounce;
    uniform vec3 uFogColor;
    uniform vec3 uCamPos;
    uniform float uFogNear;
    uniform float uFogFar;
    uniform float uAlpha;
    uniform float uEmissive;
    uniform vec3 uTint;

    void main() {
      vec3 n = normalize(vNorm);
      vec3 sd = normalize(uSunDir);
      float ndl = max(dot(n, sd), 0.0);
      float hemi = n.y * 0.5 + 0.5;
      vec3 ambient = mix(uGroundBounce, uSkyColor, hemi);

      vec3 viewDir = normalize(uCamPos - vWorldPos);
      vec3 halfVec = normalize(sd + viewDir);
      float spec = pow(max(dot(n, halfVec), 0.0001), 30.0) * 0.24;

      vec3 base = vColor * uTint;
      vec3 lit = base * (ambient * 0.72 + uSunColor * ndl * 0.88) + uSunColor * spec;
      lit = mix(lit, base * 1.32, uEmissive);

      float dist = length(vWorldPos - uCamPos);
      float fog = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
      gl_FragColor = vec4(mix(lit, uFogColor, fog * fog), uAlpha);
    }
  `;

  // شیدر زمین سه منطقه‌ای (رنگ‌آمیزی هوشمند جنگل، کویر، ریپل شن، جاده خاکی و ساحل مرطوب!)
  const terrainVS = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    uniform mat4 uProj;
    uniform mat4 uView;
    varying vec3 vWorldPos;
    varying vec3 vNorm;
    void main() {
      vWorldPos = aPos;
      vNorm = aNorm;
      gl_Position = uProj * uView * vec4(aPos, 1.0);
    }
  `;

  const terrainFS = `
    precision mediump float;
    varying vec3 vWorldPos;
    varying vec3 vNorm;

    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uSkyColor;
    uniform vec3 uGroundBounce;
    uniform vec3 uFogColor;
    uniform vec3 uCamPos;
    uniform float uFogNear;
    uniform float uFogFar;
    uniform float uSeaY;
    uniform float uDayMix;
    uniform vec3 uCarPos;
    uniform float uHeadBoost;

    float roadSeg(vec2 p, float dist, float hw, float inside) {
      return (1.0 - smoothstep(hw - 0.15, hw + 0.15, dist)) * inside;
    }

    void main() {
      vec2 p = vWorldPos.xz;
      float h = vWorldPos.y;
      vec3 n = normalize(vNorm);

      // وزن رنگ هر منطقه
      float desertW = smoothstep(-2.0, 13.0, p.x);
      float forestW = (1.0 - smoothstep(-5.0, 9.0, p.x)) * (1.0 - smoothstep(2.0, 17.0, p.y));
      float hubW    = 1.0 - smoothstep(6.0, 13.5, length(p - vec2(0.0, -1.0)));

      // --- پالت زمین هر منطقه ---
      // جنگل: سبز زمردی + خزه‌ای + لکه‌های برگ
      float fNoise = sin(p.x * 0.45) * cos(p.y * 0.42) * 0.5 + 0.5;
      vec3 forestCol = mix(vec3(0.24, 0.49, 0.24), vec3(0.39, 0.65, 0.30), fNoise);

      // کویر: شن طلایی گرم + موج باد روی رمل‌ها
      float ripple = sin(p.x * 2.1 + p.y * 0.7 + sin(p.y * 0.35) * 1.4) * 0.5 + 0.5;
      vec3 desertCol = mix(vec3(0.87, 0.66, 0.38), vec3(0.95, 0.78, 0.48), ripple * 0.65 + 0.2);

      // خاک گرم مرکز
      vec3 hubCol = vec3(0.83, 0.63, 0.44);

      // ترکیب نرم سه منطقه
      vec3 col = mix(vec3(0.90, 0.77, 0.54), forestCol, forestW);
      col = mix(col, desertCol, desertW * (1.0 - forestW * 0.45));
      col = mix(col, hubCol, hubW * 0.72);

      // شبکه عریض و دلباز خیابان‌های آسفالته شهری
      float rw = 2.05;
      float rN = roadSeg(p, abs(p.y + 15.5), rw, step(-25.0, p.x) * (1.0 - step(27.0, p.x)));
      float rS = roadSeg(p, abs(p.y - 21.5), rw, step(-25.0, p.x) * (1.0 - step(19.0, p.x)));
      float rW = roadSeg(p, abs(p.x + 20.6), rw, step(-17.5, p.y) * (1.0 - step(23.5, p.y)));
      float rC = roadSeg(p, abs(p.x + 4.0),  rw, step(-17.5, p.y) * (1.0 - step(23.5, p.y)));
      float rE = roadSeg(p, abs(p.x - 11.8), rw, step(-17.5, p.y) * (1.0 - step(23.5, p.y)));
      float rTune = roadSeg(p, abs(p.x + 1.0), 2.1, step(-23.5, p.y) * (1.0 - step(-14.5, p.y)));
      float rWash = roadSeg(p, abs(p.y - 17.5), 2.1, step(3.0, p.x) * (1.0 - step(16.0, p.x)));
      float rBike = roadSeg(p, abs(p.x - 16.5), 2.05, step(-26.5, p.y) * (1.0 - step(-15.0, p.y)));
      // بلوار و میدان وسیع شمالی (اتصال دلباز بولینگ VIP و طلافروشی سلطنتی!)
      float rGoldBlvd = roadSeg(p, abs(p.y + 38.2), 2.15, step(-20.5, p.x) * (1.0 - step(21.5, p.x)));
      float rGoldSpur = roadSeg(p, abs(p.x), 2.6, step(-42.5, p.y) * (1.0 - step(-27.0, p.y)));
      float rGoldW = roadSeg(p, abs(p.x + 16.5), 2.0, step(-39.5, p.y) * (1.0 - step(-33.5, p.y)));
      float rGoldE = roadSeg(p, abs(p.x - 18.0), 2.0, step(-39.5, p.y) * (1.0 - step(-34.8, p.y)));
      float rDtBlvd = roadSeg(p, abs(p.y + 52.0), 2.35, step(-26.5, p.x) * (1.0 - step(26.5, p.x)));
      float rDtMid  = roadSeg(p, abs(p.x), 2.3, step(-62.0, p.y) * (1.0 - step(-48.5, p.y)));
      float rDtW    = roadSeg(p, abs(p.x + 20.0), 2.1, step(-55.5, p.y) * (1.0 - step(-38.0, p.y)));
      float rDtE    = roadSeg(p, abs(p.x - 21.0), 2.1, step(-53.5, p.y) * (1.0 - step(-38.0, p.y)));
      float rPool   = roadSeg(p, abs(p.x), 2.6, step(-74.0, p.y) * (1.0 - step(-48.5, p.y)));
      float rBox    = roadSeg(p, abs(p.y + 46.0), 2.35, step(-41.0, p.x) * (1.0 - step(-22.0, p.x)));
      float rPP     = roadSeg(p, abs(p.y + 80.0), 2.25, step(17.5, p.x) * (1.0 - step(32.0, p.x)));
      float rMask = max(max(max(rN, rS), max(rW, rC)), max(max(rE, max(rTune, max(rWash, max(rBike, max(rPool, max(rBox, rPP)))))), max(max(max(rGoldBlvd, rGoldSpur), max(rGoldW, rGoldE)), max(max(rDtBlvd, rDtMid), max(rDtW, rDtE))))) * step(uSeaY + 0.14, h);
      // سنگ‌فرش لاکچری میدان داون‌تاون شمالی (بانک مرکزی، باشگاه گلف و اتاق پرو بتمن)
      float dtPlaza = (1.0 - smoothstep(26.0, 31.5, max(abs(p.x), abs(p.y + 56.5) * 1.65))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.82, 0.84, 0.86), dtPlaza * 0.65);
      // سنگ‌فرش روشن و مجلل میدان طلافروشی سلطنتی در (0, -46) — جدا از جنگل و کویر و دور از دریا!
      float goldPlaza = (1.0 - smoothstep(9.0, 12.6, max(abs(p.x) * 0.88, abs(p.y + 44.5) * 1.15))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.84, 0.81, 0.74), goldPlaza * 0.88);
      // سنگ‌فرش مشکی-ذغالی شیک دور نمایشگاه VIP هوندا CB1300
      float poolPlaza = (1.0 - smoothstep(17.5, 21.0, max(abs(p.x) * 0.84, abs(p.y + 84.0) * 1.06))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.86, 0.84, 0.78), poolPlaza * 0.86);
      float boxPlaza = (1.0 - smoothstep(11.6, 14.6, max(abs(p.x + 50.0) * 0.88, abs(p.y + 46.0) * 1.04))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.18, 0.18, 0.20), boxPlaza * 0.84);
      float ppPlaza = (1.0 - smoothstep(16.8, 20.5, max(abs(p.x - 46.0) * 0.88, abs(p.y + 80.0) * 1.10))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.11, 0.22, 0.19), ppPlaza * 0.90);
      float bikePlaza = (1.0 - smoothstep(5.4, 7.2, max(abs(p.x - 16.5) * 0.86, abs(p.y + 26.5) * 1.05))) * step(uSeaY + 0.15, h);
      col = mix(col, vec3(0.22, 0.24, 0.29), bikePlaza * 0.82);
      vec3 asphalt = vec3(0.19, 0.21, 0.25) + 0.02 * sin(p.x * 6.0) * cos(p.y * 6.0);
      // خط زرد خط‌چین وسط خیابان‌ها
      float dashH = step(0.45, fract(p.x * 0.38));
      float dashV = step(0.45, fract(p.y * 0.38));
      float yLine = max(
        max(roadSeg(p, abs(p.y + 15.5), 0.12, step(-23.0, p.x) * (1.0 - step(25.0, p.x)) * dashH),
            roadSeg(p, abs(p.y - 21.5), 0.12, step(-23.0, p.x) * (1.0 - step(17.0, p.x)) * dashH)),
        max(roadSeg(p, abs(p.x + 20.6), 0.12, step(-15.0, p.y) * (1.0 - step(20.5, p.y)) * dashV),
            max(roadSeg(p, abs(p.x + 4.0),  0.12, step(-15.0, p.y) * (1.0 - step(21.5, p.y)) * dashV),
                roadSeg(p, abs(p.x - 11.8), 0.12, step(-15.0, p.y) * (1.0 - step(20.5, p.y)) * dashV)))
      ) * rMask;
      // خط‌کشی عابر پیاده (Zebra Crosswalks) در تقاطع‌های اصلی
      float z1 = step(0.45, fract(p.y * 1.45)) * step(abs(p.x - 11.8), 1.8) * step(abs(p.y + 12.8), 0.65);
      float z2 = step(0.45, fract(p.x * 1.45)) * step(abs(p.y - 21.5), 1.8) * step(abs(p.x + 1.0), 0.65);
      float z3 = step(0.45, fract(p.y * 1.45)) * step(abs(p.x + 4.0),  1.8) * step(abs(p.y + 12.8), 0.65);
      float zebra = max(z1, max(z2, z3)) * rMask;
      col = mix(col, asphalt, rMask * 0.94);
      col = mix(col, vec3(0.98, 0.80, 0.14), yLine * 0.92);
      col = mix(col, vec3(0.94, 0.96, 0.99), zebra * 0.85);

      // خط‌های لطیف زمین برای درک سرعت (سبک Bruno Simon)
      vec2 g = abs(fract(p * 0.35 - 0.5) - 0.5);
      float gLine = 1.0 - smoothstep(0.0, 0.032, min(g.x, g.y));
      col = mix(col, col * 0.94, gLine * 0.35);

      // ساحل شنی و شن مرطوب نزدیک آب دریا و واحه
      float beachMask = 1.0 - smoothstep(uSeaY + 0.25, uSeaY + 0.92, h);
      vec3 drySand = vec3(0.93, 0.82, 0.59);
      vec3 wetSand = vec3(0.66, 0.54, 0.37);
      float wetMask = 1.0 - smoothstep(uSeaY - 0.05, uSeaY + 0.32, h);
      col = mix(col, drySand, beachMask * 0.86);
      col = mix(col, wetSand, wetMask * 0.72);

      // بستر فیروزه‌ای زیر آب کم‌عمق
      float underwater = 1.0 - smoothstep(uSeaY - 0.9, uSeaY + 0.05, h);
      col = mix(col, vec3(0.45, 0.62, 0.58), underwater * 0.55);

      // حلقه نقطه شروع
      float ringD = length(p - vec2(0.0, 0.0));
      float startRing = smoothstep(2.6, 2.8, ringD) * (1.0 - smoothstep(3.0, 3.2, ringD));
      col = mix(col, vec3(1.0, 0.94, 0.82), startRing * 0.7);

      // نورپردازی
      vec3 sd = normalize(uSunDir);
      float ndl = max(dot(n, sd), 0.0);
      float hemi = n.y * 0.5 + 0.5;
      vec3 amb = mix(uGroundBounce, uSkyColor, hemi);

      // هاله چراغ آفرود و نوربالا در شب
      float carD = length(p - uCarPos.xz);
      float headGlow = ((1.0 - uDayMix) * 0.35 + uHeadBoost * 0.42) * exp(-carD * (uHeadBoost > 0.5 ? 0.085 : 0.13));

      vec3 lit = col * (amb * 0.68 + uSunColor * ndl * 0.86) + vec3(1.0, 0.92, 0.72) * headGlow;

      float dist = length(vWorldPos - uCamPos);
      float fog = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
      gl_FragColor = vec4(mix(lit, uFogColor, fog * fog), 1.0);
    }
  `;

  // شیدر دریا و واحه (امواج متحرک، فوم سفید دور ساحل و درخشش آفتاب!)
  const waterVS = `
    precision mediump float;
    attribute vec2 aPos;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform float uTime;
    uniform float uSeaY;
    varying vec3 vWorldPos;
    void main() {
      float wave = sin(aPos.x * 0.28 + uTime * 1.6) * 0.055 + cos(aPos.y * 0.24 - uTime * 1.35) * 0.045;
      vec3 wp = vec3(aPos.x, uSeaY + wave, aPos.y);
      vWorldPos = wp;
      gl_Position = uProj * uView * vec4(wp, 1.0);
    }
  `;

  const waterFS = `
    precision mediump float;
    varying vec3 vWorldPos;
    uniform float uTime;
    uniform float uSeaY;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uFogColor;
    uniform vec3 uCamPos;
    uniform float uFogNear;
    uniform float uFogFar;
    uniform float uDayMix;
    ${GLSL_TERRAIN_FN}

    void main() {
      vec2 p = vWorldPos.xz;
      float bedH = terrainH(p);
      float depth = max(0.0, uSeaY - bedH);

      // موج‌های ریز برای انعکاس نور
      float w1 = sin(p.x * 0.75 + uTime * 2.1 + cos(p.y * 0.4));
      float w2 = cos(p.y * 0.68 - uTime * 1.7 + sin(p.x * 0.45));
      vec3 n = normalize(vec3((w1 - w2) * 0.075, 1.0, (w1 + w2) * 0.075));

      // گرادیان فیروزه‌ای کم‌عمق تا آبی اقیانوسی
      vec3 shallow = mix(vec3(0.08, 0.36, 0.44), vec3(0.16, 0.80, 0.79), uDayMix);
      vec3 mid     = mix(vec3(0.05, 0.20, 0.36), vec3(0.07, 0.56, 0.78), uDayMix);
      vec3 deep    = mix(vec3(0.03, 0.09, 0.20), vec3(0.04, 0.34, 0.64), uDayMix);

      vec3 col = mix(shallow, mid, smoothstep(0.0, 0.9, depth));
      col = mix(col, deep, smoothstep(0.8, 2.8, depth));

      // فوم سفید متحرک کنار ساحل و دور واحه
      float foamWave = sin(depth * 22.0 - uTime * 3.4 + w1 * 1.2);
      float shoreFoam = (1.0 - smoothstep(0.0, 0.24, depth)) * 0.85;
      float ringFoam = smoothstep(0.75, 0.96, foamWave) * (1.0 - smoothstep(0.12, 0.62, depth)) * 0.45;
      col = mix(col, vec3(0.95, 0.99, 1.0), clamp(shoreFoam + ringFoam, 0.0, 0.9));

      // درخشش آفتاب/ماه روی موج‌ها
      vec3 viewDir = normalize(uCamPos - vWorldPos);
      vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
      float spec = pow(max(dot(n, halfVec), 0.0001), 64.0) * 0.85;
      col += uSunColor * spec;

      float alpha = clamp(0.45 + smoothstep(0.0, 0.85, depth) * 0.48 + shoreFoam * 0.35, 0.32, 0.94);

      float dist = length(vWorldPos - uCamPos);
      float fog = clamp((dist - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
      gl_FragColor = vec4(mix(col, uFogColor, fog * fog), mix(alpha, 1.0, fog * fog));
    }
  `;

  // شیدر سایه دایره‌ای نرم
  const shadowVS = `
    attribute vec2 aPos;
    uniform mat4 uProj;
    uniform mat4 uView;
    uniform vec3 uCenter;
    uniform float uScaleX;
    uniform float uScaleZ;
    uniform float uRotY;
    varying vec2 vUv;
    void main() {
      vUv = aPos;
      float lx = aPos.x * uScaleX, lz = aPos.y * uScaleZ;
      float c = cos(uRotY), s = sin(uRotY);
      vec3 wp = vec3(uCenter.x + lx * c + lz * s, uCenter.y, uCenter.z - lx * s + lz * c);
      gl_Position = uProj * uView * vec4(wp, 1.0);
    }
  `;

  const shadowFS = `
    precision mediump float;
    varying vec2 vUv;
    uniform float uOpacity;
    void main() {
      float d = length(vUv);
      float a = smoothstep(1.0, 0.15, d) * uOpacity;
      if (a < 0.01) discard;
      gl_FragColor = vec4(0.08, 0.06, 0.10, a);
    }
  `;

  const mainProg = createProgram(mainVS, mainFS);
  const terrainProg = createProgram(terrainVS, terrainFS);
  const waterProg = createProgram(waterVS, waterFS);
  const shadowProg = createProgram(shadowVS, shadowFS);

  // شیدر سبک تکسچر برای سردر «جایگاه ۱۱۰» و نمایشگر سه‌بعدی کارتخوان POS
  const signVS = `
    attribute vec3 aPos;
    attribute vec2 aUv;
    uniform mat4 uProj, uView, uModel;
    varying vec2 vUv;
    varying vec3 vWorld;
    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorld = wp.xyz;
      vUv = aUv;
      gl_Position = uProj * uView * wp;
    }
  `;
  const signFS = `
    precision mediump float;
    varying vec2 vUv;
    varying vec3 vWorld;
    uniform sampler2D uTex;
    uniform vec3 uFogColor, uCamPos;
    uniform float uFogNear, uFogFar, uEmissive;
    void main() {
      vec4 c = texture2D(uTex, vUv);
      vec3 col = c.rgb * mix(0.94, 1.14, uEmissive);
      float d = length(vWorld - uCamPos);
      float f = clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
      gl_FragColor = vec4(mix(col, uFogColor, f * 0.50), c.a);
    }
  `;
  const signProg = createProgram(signVS, signFS);
  // شیدر اختصاصی سه‌بعدی تکسچردار برای پرینت واقعی مینی‌فیگور لگو (با براقیت پلاستیک ABS و نور نرم روبه‌رو!)
  const legoTexVS = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec2 aUv;
    uniform mat4 uProj, uView, uModel;
    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec2 vUv;
    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vNorm = normalize(mat3(uModel) * aNorm);
      vUv = aUv;
      gl_Position = uProj * uView * wp;
    }
  `;
  const legoTexFS = `
    precision mediump float;
    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec3 uSunDir, uSunColor, uSkyColor, uGroundBounce, uFogColor, uCamPos;
    uniform float uFogNear, uFogFar, uGloss;
    void main() {
      vec4 tc = texture2D(uTex, vUv);
      vec3 n = normalize(vNorm);
      vec3 sd = normalize(uSunDir);
      vec3 vd = normalize(uCamPos - vWorldPos);
      float ndl = max(dot(n, sd), 0.0);
      float camFill = max(dot(n, vd), 0.0);
      float hemi = n.y * 0.5 + 0.5;
      vec3 amb = mix(uGroundBounce, uSkyColor, hemi);
      vec3 hv = normalize(sd + vd);
      vec3 hvCam = normalize(vd + vec3(0.25, 0.55, 0.78));
      float spec = pow(max(dot(n, hv), 0.0001), 44.0) * 0.34 * uGloss
                 + pow(max(dot(n, hvCam), 0.0001), 52.0) * 0.24 * uGloss;
      vec3 lit = tc.rgb * (0.44 + amb * 0.24 + uSunColor * ndl * 0.36 + camFill * 0.30) + vec3(1.0) * spec;
      float d = length(vWorldPos - uCamPos);
      float f = clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
      gl_FragColor = vec4(mix(lit, uFogColor, f * f), tc.a);
    }
  `;
  const legoTexProg = createProgram(legoTexVS, legoTexFS);
  const ltLoc = {
    aPos: gl.getAttribLocation(legoTexProg, "aPos"),
    aNorm: gl.getAttribLocation(legoTexProg, "aNorm"),
    aUv: gl.getAttribLocation(legoTexProg, "aUv"),
    uProj: gl.getUniformLocation(legoTexProg, "uProj"),
    uView: gl.getUniformLocation(legoTexProg, "uView"),
    uModel: gl.getUniformLocation(legoTexProg, "uModel"),
    uTex: gl.getUniformLocation(legoTexProg, "uTex"),
    uSunDir: gl.getUniformLocation(legoTexProg, "uSunDir"),
    uSunColor: gl.getUniformLocation(legoTexProg, "uSunColor"),
    uSkyColor: gl.getUniformLocation(legoTexProg, "uSkyColor"),
    uGroundBounce: gl.getUniformLocation(legoTexProg, "uGroundBounce"),
    uFogColor: gl.getUniformLocation(legoTexProg, "uFogColor"),
    uCamPos: gl.getUniformLocation(legoTexProg, "uCamPos"),
    uFogNear: gl.getUniformLocation(legoTexProg, "uFogNear"),
    uFogFar: gl.getUniformLocation(legoTexProg, "uFogFar"),
    uGloss: gl.getUniformLocation(legoTexProg, "uGloss"),
  };
  let _ltState = null;
  function makeLegoTexGeo(pos, norm, uv) {
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), gl.STATIC_DRAW);
    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
    return { posBuf, normBuf, uvBuf, count: pos.length / 3 };
  }
  function drawLegoTex(geo, tex, modelMat, gloss = 1.0) {
    if (!_ltState || !geo || !tex) return;
    gl.useProgram(legoTexProg);
    gl.uniformMatrix4fv(ltLoc.uProj, false, _ltState.proj);
    gl.uniformMatrix4fv(ltLoc.uView, false, _ltState.view);
    gl.uniformMatrix4fv(ltLoc.uModel, false, modelMat);
    gl.uniform3fv(ltLoc.uSunDir, _ltState.theme.sunDir);
    gl.uniform3fv(ltLoc.uSunColor, _ltState.theme.sunCol);
    gl.uniform3fv(ltLoc.uSkyColor, _ltState.theme.skyTop);
    gl.uniform3fv(ltLoc.uGroundBounce, _ltState.theme.groundBounce);
    gl.uniform3fv(ltLoc.uFogColor, _ltState.theme.skyFog);
    gl.uniform3fv(ltLoc.uCamPos, _ltState.eye);
    gl.uniform1f(ltLoc.uFogNear, _ltState.fogNear);
    gl.uniform1f(ltLoc.uFogFar, _ltState.fogFar);
    gl.uniform1f(ltLoc.uGloss, gloss);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, (tex && tex.tex) ? tex.tex : tex);
    gl.uniform1i(ltLoc.uTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.posBuf);
    gl.enableVertexAttribArray(ltLoc.aPos);
    gl.vertexAttribPointer(ltLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.normBuf);
    gl.enableVertexAttribArray(ltLoc.aNorm);
    gl.vertexAttribPointer(ltLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.uvBuf);
    gl.enableVertexAttribArray(ltLoc.aUv);
    gl.vertexAttribPointer(ltLoc.aUv, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, geo.count);
    if (ltLoc.aUv >= 0) gl.disableVertexAttribArray(ltLoc.aUv);
    gl.useProgram(mainProg);
  }
  const sgLoc = {
    aPos: gl.getAttribLocation(signProg, "aPos"),
    aUv: gl.getAttribLocation(signProg, "aUv"),
    uProj: gl.getUniformLocation(signProg, "uProj"),
    uView: gl.getUniformLocation(signProg, "uView"),
    uModel: gl.getUniformLocation(signProg, "uModel"),
    uTex: gl.getUniformLocation(signProg, "uTex"),
    uFogColor: gl.getUniformLocation(signProg, "uFogColor"),
    uCamPos: gl.getUniformLocation(signProg, "uCamPos"),
    uFogNear: gl.getUniformLocation(signProg, "uFogNear"),
    uFogFar: gl.getUniformLocation(signProg, "uFogFar"),
    uEmissive: gl.getUniformLocation(signProg, "uEmissive"),
  };
  const signQuad = (() => {
    const p = new Float32Array([
      -0.5,  0.5, 0,  -0.5, -0.5, 0,   0.5, -0.5, 0,
      -0.5,  0.5, 0,   0.5, -0.5, 0,   0.5,  0.5, 0,
    ]);
    const uv = new Float32Array([
      0, 0,  0, 1,  1, 1,
      0, 0,  1, 1,  1, 0,
    ]);
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, p, gl.STATIC_DRAW);
    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    return { posBuf, uvBuf, count: 6 };
  })();
  function makeCanvasTex(w, h, drawFn) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    drawFn(ctx, w, h);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    return { tex, canvas: c, ctx };
  }
  function makeDataUriTex(dataUri, fallbackHex) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    const fc = hexToRgb(fallbackHex || "#ece2e6");
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([Math.round(fc[0]*255), Math.round(fc[1]*255), Math.round(fc[2]*255), 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    };
    img.src = dataUri;
    return tex;
  }
  const gasSignTex = makeCanvasTex(512, 128, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#b91c1c"); gr.addColorStop(0.5, "#dc2626"); gr.addColorStop(1, "#991b1b");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = "#fef08a"; ctx.lineWidth = 4; ctx.strokeRect(8, 16, w - 16, h - 32);
    ctx.fillStyle = "#0f172a"; ctx.fillRect(102, 22, 308, 84);
    ctx.strokeStyle = "#facc15"; ctx.lineWidth = 3; ctx.strokeRect(102, 22, 308, 84);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 58px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a";
    ctx.fillText("جایگاه ۱۱۰", w / 2, h / 2 + 2);
    // نشانگر دو طرف بنر
    ctx.font = '900 44px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText("⛽", 56, h / 2 + 3);
    ctx.fillText("⛽", w - 56, h / 2 + 3);
  }).tex;
  const gasTotemTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#991b1b"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#f8fafc"; ctx.fillRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = "#dc2626"; ctx.fillRect(14, 14, w - 28, 76);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 44px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("جایگاه", w / 2, 54);
    ctx.font = '900 94px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#0f172a"; ctx.fillText("۱۱۰", w / 2, 148);
    ctx.font = '800 30px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#16a34a"; ctx.fillText("بنزین · کارتخوان", w / 2, 214);
  }).tex;
  const makeBannerTex = (bg1, bg2, border, title, icon) => makeCanvasTex(512, 128, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, bg1); gr.addColorStop(1, bg2);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = border; ctx.fillRect(0, 0, w, 10); ctx.fillRect(0, h - 10, w, 10);
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 3; ctx.strokeRect(10, 16, w - 20, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 46px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(title, w / 2, h / 2 + 2);
    ctx.font = '900 42px Tahoma, Arial, sans-serif';
    ctx.fillText(icon, 52, h / 2 + 2);
    ctx.fillText(icon, w - 52, h / 2 + 2);
  }).tex;
  const cafeSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#1e293b"); gr.addColorStop(1, "#0f172a");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = "#facc15"; ctx.lineWidth = 4; ctx.strokeRect(12, 18, w - 24, h - 36);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 48px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a";
    ctx.fillText("بازرگانی محسن جعفری", w / 2, h / 2 - 12);
    ctx.font = '800 24px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText("بورس انواع پیچ و مهره صنعتی و خودرو", w / 2, h / 2 + 32);
    ctx.font = '900 44px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#facc15";
    ctx.fillText("🔩", 54, h / 2);
    ctx.fillText("🔩", w - 54, h / 2);
  }).tex;
  const washSignTex = makeBannerTex("#0284c7", "#0c4a6e", "#67e8f9", "کارواش اتوماتیک", "🧼");
  const tuneSignTex = makeBannerTex("#ea580c", "#7c2d12", "#fde047", "تیونینگ‌شاپ", "🔧");
  const bowlSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#020617"); gr.addColorStop(0.5, "#0c4a6e"); gr.addColorStop(1, "#020617");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#38bdf8"; ctx.fillRect(0, 0, w, 10); ctx.fillRect(0, h - 10, w, 10);
    ctx.strokeStyle = "#facc15"; ctx.lineWidth = 4; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 48px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("سالن بولینگ VIP", w / 2, h / 2 - 12);
    ctx.font = '800 24px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#7dd3fc"; ctx.fillText("۳ لاین حرفه‌ای · سیستم امتیازدهی خودکار", w / 2, h / 2 + 32);
    ctx.font = '900 44px Tahoma, Arial, sans-serif';
    ctx.fillText("🎳", 54, h / 2); ctx.fillText("🎳", w - 54, h / 2);
  }).tex;
  const yachtSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#0f172a"); gr.addColorStop(1, "#1e293b");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 11); ctx.fillRect(0, h - 11, w, 11);
    ctx.strokeStyle = "#fde047"; ctx.lineWidth = 4; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 42px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("ابرکشتی ۲ طبقه لاکچری", w / 2, h / 2 - 12);
    ctx.font = '800 22px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#86efac"; ctx.fillText("طبقه ۱: دلار، طلا و الماس · طبقه ۲: اتاق مستر", w / 2, h / 2 + 32);
    ctx.font = '900 40px Tahoma, Arial, sans-serif';
    ctx.fillText("💎", 50, h / 2); ctx.fillText("💵", w - 50, h / 2);
  }).tex;
  const goldSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#1c1917"); gr.addColorStop(0.5, "#422006"); gr.addColorStop(1, "#1c1917");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = "#fde047"; ctx.lineWidth = 4; ctx.strokeRect(12, 18, w - 24, h - 36);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 44px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("گالری طلافروشی سلطنتی", w / 2, h / 2 - 12);
    ctx.font = '800 23px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#fde68a"; ctx.fillText("ویترین طلا · سکه · شمش · گاوصندوق امنیتی", w / 2, h / 2 + 32);
    ctx.font = '900 40px Tahoma, Arial, sans-serif';
    ctx.fillText("💍", 52, h / 2); ctx.fillText("🪙", w - 52, h / 2);
  }).tex;
  const bankSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#052e16"); gr.addColorStop(0.5, "#14532d"); gr.addColorStop(1, "#052e16");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 12); ctx.fillRect(0, h - 12, w, 12);
    ctx.strokeStyle = "#fde047"; ctx.lineWidth = 4; ctx.strokeRect(12, 18, w - 24, h - 36);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 44px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("بانک مرکزی سلطنتی", w / 2, h / 2 - 12);
    ctx.font = '800 22px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#86efac"; ctx.fillText("۲ دستگاه عابر بانک شبانه‌روزی · خزانه دایره‌ای طلا", w / 2, h / 2 + 32);
    ctx.font = '900 40px Tahoma, Arial, sans-serif';
    ctx.fillText("🏦", 50, h / 2); ctx.fillText("🏧", w - 50, h / 2);
  }).tex;
  const golfSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#052e16"); gr.addColorStop(0.5, "#047857"); gr.addColorStop(1, "#052e16");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 10); ctx.fillRect(0, h - 10, w, 10);
    ctx.strokeStyle = "#fef08a"; ctx.lineWidth = 4; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 44px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("باشگاه گلف سلطنتی VIP", w / 2, h / 2 - 12);
    ctx.font = '800 22px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#bbf7d0"; ctx.fillText("گلف‌کارت طلایی · ۳ حفره · برکه آینه‌ای", w / 2, h / 2 + 32);
    ctx.font = '900 40px Tahoma, Arial, sans-serif';
    ctx.fillText("⛳", 52, h / 2); ctx.fillText("🏆", w - 52, h / 2);
  }).tex;
  const wardrobeSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#020617"); gr.addColorStop(0.5, "#0f172a"); gr.addColorStop(1, "#020617");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#38bdf8"; ctx.fillRect(0, 0, w, 9);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, h - 9, w, 9);
    ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 3; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 42px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("اتاق پرو و زره بتمن VIP", w / 2, h / 2 - 12);
    ctx.font = '800 22px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#7dd3fc"; ctx.fillText("۱۰ لباس سه‌بعدی · بتمن · جوکر و رابین لگویی", w / 2, h / 2 + 32);
    ctx.font = '900 40px Tahoma, Arial, sans-serif';
    ctx.fillText("🦇", 52, h / 2); ctx.fillText("⚡", w - 52, h / 2);
  }).tex;
  const cb1300PosterTex = makeDataUriTex("data:image/jpeg;base64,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", "#d8d8d8");
  const poolSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#062030"); gr.addColorStop(0.5, "#0b3a4f"); gr.addColorStop(1, "#0f293b");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#22d3ee"; ctx.fillRect(0, 0, w, 9);
    ctx.fillStyle = "#eab308"; ctx.fillRect(0, h - 9, w, 9);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "900 40px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#fef08a"; ctx.fillText("استخر و رختکن VIP", w / 2, h / 2 - 14);
    ctx.font = "800 20px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#67e8f9"; ctx.fillText("اسپای مرمر · دوش بارانی · آبشار نورانی · شنای واقعی", w / 2, h / 2 + 30);
    ctx.font = "900 36px Tahoma, Arial, sans-serif";
    ctx.fillText("🏊", 52, h / 2); ctx.fillText("🚿", w - 52, h / 2);
  }).tex;
  const pingpongSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#072720"); gr.addColorStop(0.5, "#0e4538"); gr.addColorStop(1, "#0a2e26");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#e5b842"; ctx.fillRect(0, 0, w, 10);
    ctx.fillStyle = "#e5b842"; ctx.fillRect(0, h - 10, w, 10);
    ctx.strokeStyle = "#f5d061"; ctx.lineWidth = 3; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "900 40px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#fef08a"; ctx.fillText("کلوب پینگ‌پنگ رویال", w / 2, h / 2 - 14);
    ctx.font = "800 18px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#6ee7b7"; ctx.fillText("۳ میز (طلایی · زمردی · آبی رویال) · کاپ افتخارات و مدال", w / 2, h / 2 + 29);
    ctx.font = "900 36px Tahoma, Arial, sans-serif";
    ctx.fillText("🟡", 50, h / 2); ctx.fillText("🟢", w - 50, h / 2);
  }).tex;
  const boxingSignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, "#140b0a"); gr.addColorStop(0.5, "#2b1012"); gr.addColorStop(1, "#0f0e14");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 9);
    ctx.fillStyle = "#dc2626"; ctx.fillRect(0, h - 9, w, 9);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "900 42px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#fef08a"; ctx.fillText("باشگاه بوکس VIP", w / 2, h / 2 - 14);
    ctx.font = "800 20px Tahoma, Arial, sans-serif";
    ctx.fillStyle = "#fca5a5"; ctx.fillText("رینگ حرفه‌ای · کیسه چرم متحرک · کمربند قهرمانی طلا", w / 2, h / 2 + 30);
    ctx.font = "900 36px Tahoma, Arial, sans-serif";
    ctx.fillText("🥊", 52, h / 2); ctx.fillText("🏆", w - 52, h / 2);
  }).tex;
  const cb1300SignTex = makeCanvasTex(640, 144, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#18181b"); gr.addColorStop(0.5, "#0b0f1a"); gr.addColorStop(1, "#2a0a0a");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#facc15"; ctx.fillRect(0, 0, w, 9); ctx.fillRect(0, h - 9, w, 9);
    ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 3.5; ctx.strokeRect(12, 16, w - 24, h - 32);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '900 40px Tahoma, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("نمایشگاه VIP · هوندا CB1300", w / 2, h / 2 - 14);
    ctx.font = '800 20px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#fca5a5"; ctx.fillText("HONDA CB1300 SUPER FOUR · 1284cc INLINE-4", w / 2, h / 2 + 30);
    ctx.font = '900 38px Tahoma, Arial, sans-serif';
    ctx.fillText("🏍", 54, h / 2); ctx.fillText("🏍", w - 54, h / 2);
  }).tex;
  const posScreenObj = makeCanvasTex(256, 128, () => {});
  const posScreenTex = posScreenObj.tex;
  let lastPosTexKey = "";
  function updatePosScreenTex(cost, statusStr, okFlag) {
    const key = `${cost}|${statusStr}|${okFlag}`;
    if (key === lastPosTexKey) return;
    lastPosTexKey = key;
    const { ctx, canvas } = posScreenObj;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = okFlag ? "#052e16" : "#0c4a6e";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = okFlag ? "#4ade80" : "#38bdf8";
    ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = '800 22px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#fef08a"; ctx.fillText("کارتخوان جایگاه ۱۱۰", w / 2, 28);
    ctx.font = '900 32px Tahoma, Arial, sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(cost > 0 ? `${cost.toLocaleString("fa-IR")} ت` : "آماده پرداخت", w / 2, 68);
    ctx.font = '700 18px Tahoma, Arial, sans-serif';
    ctx.fillStyle = okFlag ? "#86efac" : "#bae6fd";
    ctx.fillText(statusStr, w / 2, 102);
    gl.bindTexture(gl.TEXTURE_2D, posScreenTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }
  updatePosScreenTex(0, "کارت بکشید (P)", true);

  const mLoc = {
    aPos: gl.getAttribLocation(mainProg, "aPos"),
    aNorm: gl.getAttribLocation(mainProg, "aNorm"),
    aColor: gl.getAttribLocation(mainProg, "aColor"),
    uProj: gl.getUniformLocation(mainProg, "uProj"),
    uView: gl.getUniformLocation(mainProg, "uView"),
    uModel: gl.getUniformLocation(mainProg, "uModel"),
    uSunDir: gl.getUniformLocation(mainProg, "uSunDir"),
    uSunColor: gl.getUniformLocation(mainProg, "uSunColor"),
    uSkyColor: gl.getUniformLocation(mainProg, "uSkyColor"),
    uGroundBounce: gl.getUniformLocation(mainProg, "uGroundBounce"),
    uFogColor: gl.getUniformLocation(mainProg, "uFogColor"),
    uCamPos: gl.getUniformLocation(mainProg, "uCamPos"),
    uFogNear: gl.getUniformLocation(mainProg, "uFogNear"),
    uFogFar: gl.getUniformLocation(mainProg, "uFogFar"),
    uAlpha: gl.getUniformLocation(mainProg, "uAlpha"),
    uEmissive: gl.getUniformLocation(mainProg, "uEmissive"),
    uTint: gl.getUniformLocation(mainProg, "uTint"),
  };

  const tLoc = {
    aPos: gl.getAttribLocation(terrainProg, "aPos"),
    aNorm: gl.getAttribLocation(terrainProg, "aNorm"),
    uProj: gl.getUniformLocation(terrainProg, "uProj"),
    uView: gl.getUniformLocation(terrainProg, "uView"),
    uSunDir: gl.getUniformLocation(terrainProg, "uSunDir"),
    uSunColor: gl.getUniformLocation(terrainProg, "uSunColor"),
    uSkyColor: gl.getUniformLocation(terrainProg, "uSkyColor"),
    uGroundBounce: gl.getUniformLocation(terrainProg, "uGroundBounce"),
    uFogColor: gl.getUniformLocation(terrainProg, "uFogColor"),
    uCamPos: gl.getUniformLocation(terrainProg, "uCamPos"),
    uFogNear: gl.getUniformLocation(terrainProg, "uFogNear"),
    uFogFar: gl.getUniformLocation(terrainProg, "uFogFar"),
    uSeaY: gl.getUniformLocation(terrainProg, "uSeaY"),
    uDayMix: gl.getUniformLocation(terrainProg, "uDayMix"),
    uCarPos: gl.getUniformLocation(terrainProg, "uCarPos"),
    uHeadBoost: gl.getUniformLocation(terrainProg, "uHeadBoost"),
  };

  const wLoc = {
    aPos: gl.getAttribLocation(waterProg, "aPos"),
    uProj: gl.getUniformLocation(waterProg, "uProj"),
    uView: gl.getUniformLocation(waterProg, "uView"),
    uTime: gl.getUniformLocation(waterProg, "uTime"),
    uSeaY: gl.getUniformLocation(waterProg, "uSeaY"),
    uSunDir: gl.getUniformLocation(waterProg, "uSunDir"),
    uSunColor: gl.getUniformLocation(waterProg, "uSunColor"),
    uFogColor: gl.getUniformLocation(waterProg, "uFogColor"),
    uCamPos: gl.getUniformLocation(waterProg, "uCamPos"),
    uFogNear: gl.getUniformLocation(waterProg, "uFogNear"),
    uFogFar: gl.getUniformLocation(waterProg, "uFogFar"),
    uDayMix: gl.getUniformLocation(waterProg, "uDayMix"),
  };

  const sLoc = {
    aPos: gl.getAttribLocation(shadowProg, "aPos"),
    uProj: gl.getUniformLocation(shadowProg, "uProj"),
    uView: gl.getUniformLocation(shadowProg, "uView"),
    uCenter: gl.getUniformLocation(shadowProg, "uCenter"),
    uScaleX: gl.getUniformLocation(shadowProg, "uScaleX"),
    uScaleZ: gl.getUniformLocation(shadowProg, "uScaleZ"),
    uRotY: gl.getUniformLocation(shadowProg, "uRotY"),
    uOpacity: gl.getUniformLocation(shadowProg, "uOpacity"),
  };

  // ---------- 5. سازنده مش‌های سه‌بعدی ----------
  class GeoBuilder {
    constructor() { this.pos = []; this.norm = []; this.col = []; }

    tri(a, b, c, colorHex) {
      const rgb = typeof colorHex === "string" ? hexToRgb(colorHex) : colorHex;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      this.pos.push(...a, ...b, ...c);
      this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.col.push(...rgb, ...rgb, ...rgb);
    }

    quad(a, b, c, d, colorHex) {
      this.tri(a, b, c, colorHex);
      this.tri(a, c, d, colorHex);
    }

    box(w, h, d, cx, cy, cz, colorHex) {
      const x0 = cx - w / 2, x1 = cx + w / 2;
      const y0 = cy - h / 2, y1 = cy + h / 2;
      const z0 = cz - d / 2, z1 = cz + d / 2;
      this.quad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1], colorHex);
      this.quad([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0], colorHex);
      this.quad([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1], colorHex);
      this.quad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0], colorHex);
      this.quad([x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0], colorHex);
      this.quad([x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1], colorHex);
    }

    cylinder(rTop, rBot, h, segs, cx, cy, cz, colorHex, axis = "y") {
      const y0 = -h / 2, y1 = h / 2;
      const mapPt = (px, py, pz) => {
        if (axis === "x") return [cx + py, cy + px, cz + pz];
        if (axis === "z") return [cx + px, cy + pz, cz + py];
        return [cx + px, cy + py, cz + pz];
      };
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const b0 = mapPt(Math.cos(a0)*rBot, y0, Math.sin(a0)*rBot);
        const b1 = mapPt(Math.cos(a1)*rBot, y0, Math.sin(a1)*rBot);
        const t0 = mapPt(Math.cos(a0)*rTop, y1, Math.sin(a0)*rTop);
        const t1 = mapPt(Math.cos(a1)*rTop, y1, Math.sin(a1)*rTop);
        this.quad(b0, b1, t1, t0, colorHex);
        if (rTop > 0.001) this.tri(mapPt(0, y1, 0), t0, t1, colorHex);
        if (rBot > 0.001) this.tri(mapPt(0, y0, 0), b1, b0, colorHex);
      }
    }

    icosa(radius, cx, cy, cz, colorHex) {
      const top = [cx, cy + radius * 1.15, cz];
      const bot = [cx, cy - radius * 1.15, cz];
      const segs = 6;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const p0 = [cx + Math.cos(a0) * radius, cy, cz + Math.sin(a0) * radius];
        const p1 = [cx + Math.cos(a1) * radius, cy, cz + Math.sin(a1) * radius];
        this.tri(top, p1, p0, colorHex);
        this.tri(bot, p0, p1, colorHex);
      }
    }

    ring(rIn, rOut, segs, y, colorHex) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        this.quad(
          [Math.cos(a0)*rIn, y, Math.sin(a0)*rIn],
          [Math.cos(a1)*rIn, y, Math.sin(a1)*rIn],
          [Math.cos(a1)*rOut, y, Math.sin(a1)*rOut],
          [Math.cos(a0)*rOut, y, Math.sin(a0)*rOut],
          colorHex
        );
      }
    }

    ramp(w, l, h, colorSide, colorTop) {
      const hw = w / 2, hl = l / 2;
      this.quad([-hw,0,-hl],[hw,0,-hl],[hw,h,hl],[-hw,h,hl], colorTop);
      this.quad([hw,0,hl],[-hw,0,hl],[-hw,h,hl],[hw,h,hl], colorSide);
      this.tri([hw,0,-hl],[hw,0,hl],[hw,h,hl], colorSide);
      this.tri([-hw,0,hl],[-hw,0,-hl],[-hw,h,hl], colorSide);
    }

    build() {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.pos), gl.STATIC_DRAW);
      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.norm), gl.STATIC_DRAW);
      const colBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.col), gl.STATIC_DRAW);
      return { posBuf, normBuf, colBuf, count: this.pos.length / 3 };
    }
  }

  // مش ارتفاع‌نگار سه‌بعدی جزیره (Indexed 74x74 = نرم و پرسرعت!)
  function buildTerrainMesh(segs = 112, halfSize = 128) {
    const n = segs + 1;
    const pos = new Float32Array(n * n * 3);
    const norm = new Float32Array(n * n * 3);
    const eps = 0.6;
    for (let iz = 0; iz < n; iz++) {
      const z = -halfSize + (iz / segs) * halfSize * 2;
      for (let ix = 0; ix < n; ix++) {
        const x = -halfSize + (ix / segs) * halfSize * 2;
        const y = getTerrainHeight(x, z);
        const idx = (iz * n + ix) * 3;
        pos[idx] = x; pos[idx + 1] = y; pos[idx + 2] = z;

        const hx = getTerrainHeight(x + eps, z) - getTerrainHeight(x - eps, z);
        const hz = getTerrainHeight(x, z + eps) - getTerrainHeight(x, z - eps);
        let nx = -hx, ny = 2 * eps, nz = -hz;
        const len = Math.hypot(nx, ny, nz) || 1;
        norm[idx] = nx / len; norm[idx + 1] = ny / len; norm[idx + 2] = nz / len;
      }
    }
    const indices = new Uint16Array(segs * segs * 6);
    let ptr = 0;
    for (let iz = 0; iz < segs; iz++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
        indices[ptr++] = a; indices[ptr++] = c; indices[ptr++] = b;
        indices[ptr++] = b; indices[ptr++] = c; indices[ptr++] = d;
      }
    }
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    const normBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, norm, gl.STATIC_DRAW);
    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    return { posBuf, normBuf, idxBuf, count: indices.length };
  }

  // مش اقیانوس بزرگ با تراکم موج خوب
  function buildWaterMesh(segs = 68, halfSize = 180) {
    const n = segs + 1;
    const pos = new Float32Array(n * n * 2);
    for (let iz = 0; iz < n; iz++) {
      const z = -halfSize + (iz / segs) * halfSize * 2;
      for (let ix = 0; ix < n; ix++) {
        const x = -halfSize + (ix / segs) * halfSize * 2;
        const idx = (iz * n + ix) * 2;
        pos[idx] = x; pos[idx + 1] = z;
      }
    }
    const indices = new Uint16Array(segs * segs * 6);
    let ptr = 0;
    for (let iz = 0; iz < segs; iz++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
        indices[ptr++] = a; indices[ptr++] = c; indices[ptr++] = b;
        indices[ptr++] = b; indices[ptr++] = c; indices[ptr++] = d;
      }
    }
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    return { posBuf, idxBuf, count: indices.length };
  }

  function buildShadowQuad() {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, -1,1, 1,1, -1,-1, 1,1, 1,-1]), gl.STATIC_DRAW);
    return { buf, count: 6 };
  }

  const terrainMesh = buildTerrainMesh();
  const waterMesh = buildWaterMesh();
  const shadowQuad = buildShadowQuad();

  // ---------- 6. ماشین ۴×۴ آفرود حرفه‌ای (Lifted Off-Road Rig) ----------
  // ---------- 6a. ماشین اول: آفرود قرمز برونو سیمون ۲۰۲۵ (دقیقاً مطابق عکس!) ----------
  const carBodyMesh = (() => {
    const g = new GeoBuilder();
    const RED  = "#e61d34";
    const REDH = "#f42a41";
    const TRIM = "#3c322f";
    const DARK = "#2d2523";
    const GLASS = "#342a28";

    // شاسی تقویت‌شده و اکسل‌ها
    g.box(1.78, 0.24, 3.30, 0, 0.58, 0, DARK);
    g.box(2.14, 0.16, 0.20, 0, 0.56,  1.08, TRIM); // اکسل جلو
    g.box(2.14, 0.16, 0.20, 0, 0.56, -1.08, TRIM); // اکسل عقب

    // بدنه اصلی قرمز درخشان (بدون نوار کرم!)
    g.box(1.86, 0.58, 3.36, 0, 1.00, 0, RED);
    g.box(1.78, 0.10, 3.16, 0, 1.29, 0.04, REDH); // لبه‌های برجسته بالا

    // سپر جلو زرهی پهن + سینی محافظ زیرین + گوشه‌های گلگیر پهن
    g.box(2.38, 0.24, 0.44, 0, 0.66,  1.66, TRIM);
    g.box(1.04, 0.44, 0.28, 0, 0.64,  1.78, TRIM); // گارد و سینی وسط سپر
    g.box(0.88, 0.28, 0.34, 0, 0.48,  1.76, DARK); // زیرسپر
    g.box(0.46, 0.44, 0.34, -0.96, 0.80, 1.66, TRIM); // گونه چپ جلو
    g.box(0.46, 0.44, 0.34,  0.96, 0.80, 1.66, TRIM); // گونه راست جلو
    // قاب تیره اطراف نوار نورانی جلو
    g.box(1.42, 0.28, 0.14, 0, 0.96, 1.68, DARK);

    // گلگیرهای ذوزنقه‌ای پهن آفرود (جلو و عقب)
    for (const sx of [-1.02, 1.02]) {
      g.box(0.42, 0.24, 1.22, sx, 1.04,  1.06, TRIM); // بالای گلگیر جلو
      g.box(0.40, 0.30, 0.22, sx, 0.86,  1.56, TRIM); // لبه جلویی گلگیر جلو
      g.box(0.40, 0.30, 0.22, sx, 0.86,  0.54, TRIM); // لبه عقبی گلگیر جلو
      g.box(0.42, 0.24, 1.22, sx, 1.04, -1.08, TRIM); // بالای گلگیر عقب
      g.box(0.40, 0.30, 0.22, sx, 0.86, -0.56, TRIM); // لبه جلویی گلگیر عقب
      g.box(0.40, 0.30, 0.22, sx, 0.86, -1.58, TRIM); // لبه عقبی گلگیر عقب
      // رکاب جانبی آج‌دار بین چرخ‌های جلو و عقب
      g.box(0.32, 0.12, 1.08, sx * 0.98, 0.62, -0.01, TRIM);
      for (const tz of [-0.36, -0.18, 0.0, 0.18, 0.36]) {
        g.box(0.28, 0.05, 0.07, sx * 1.01, 0.69, tz, DARK);
      }
    }

    // کاپوت قرمز برجسته با اسکوپ وسط تیره + شیارهای هواکش چپ و راست
    g.box(1.68, 0.16, 1.18, 0, 1.32, 1.06, REDH);
    // اسکوپ هوای برجسته وسط کاپوت (مطابق عکس)
    g.box(0.66, 0.16, 0.68, 0, 1.44, 1.02, TRIM);
    g.box(0.54, 0.08, 0.72, 0, 1.48, 1.00, DARK);
    g.box(0.58, 0.08, 0.10, 0, 1.38, 1.36, DARK); // دهانه ورودی جلو اسکوپ
    // بستر تیره دو ردیف هواکش صورتی چپ و راست کاپوت
    g.box(0.22, 0.07, 0.88, -0.60, 1.40, 1.04, DARK);
    g.box(0.22, 0.07, 0.88,  0.60, 1.40, 1.04, DARK);

    // کابین قرمز جعبه‌ای + شیشه دودی قهوه‌ای-ذغالی
    g.box(1.74, 0.68, 1.56, 0, 1.64, -0.20, RED);
    g.box(1.50, 0.46, 0.10, 0, 1.64,  0.56, GLASS); // شیشه جلو
    g.box(1.42, 0.42, 0.10, 0, 1.64, -0.96, GLASS); // شیشه عقب
    g.box(0.10, 0.40, 1.12,  0.85, 1.64, -0.20, GLASS); // شیشه راست
    g.box(0.10, 0.40, 1.12, -0.85, 1.64, -0.20, GLASS); // شیشه چپ

    // سقف قرمز با پنجره/سانروف تیره مستطیلی وسط
    g.box(1.72, 0.12, 1.56, 0, 2.00, -0.20, REDH);
    g.box(1.08, 0.08, 0.92, 0, 2.06, -0.22, DARK);

    // رول‌کیج بیرونی (Exo-Roll Cage) ضخیم دور سقف و ستون‌ها!
    for (const rx of [-0.88, 0.88]) {
      g.box(0.13, 0.13, 1.72, rx, 2.08, -0.20, TRIM); // ریل جانبی سقف
      g.box(0.12, 0.80, 0.12, rx, 1.68,  0.58, TRIM); // ستون جلو
      g.box(0.12, 0.80, 0.12, rx, 1.68, -0.98, TRIM); // ستون عقب
    }
    g.box(1.86, 0.13, 0.13, 0, 2.09,  0.56, TRIM); // تیرک بالای شیشه جلو (جای ۴ پروژکتور!)
    g.box(1.86, 0.13, 0.13, 0, 2.08, -0.98, TRIM); // تیرک عقب سقف

    // آینه‌های بغل درشت و زاویه‌دار
    for (const mx of [-1, 1]) {
      g.box(0.18, 0.08, 0.10, mx * 0.94, 1.44, 0.56, DARK);
      g.box(0.32, 0.19, 0.18, mx * 1.12, 1.48, 0.54, TRIM);
    }

    // اسنورکل عمودی کنار ستون چپ (سمت راست بیننده در نمای جلو، دقیقاً مطابق عکس!)
    g.box(0.14, 0.86, 0.18, -0.96, 1.56,  0.34, TRIM);
    g.box(0.16, 0.24, 0.30, -0.98, 1.98,  0.22, DARK);
    g.box(0.14, 0.14, 0.44, -0.96, 1.24,  0.54, TRIM);

    // سپر عقب سنگین
    g.box(2.26, 0.26, 0.34, 0, 0.72, -1.72, TRIM);
    return g.build();
  })();

  const headlightMesh = (() => {
    const g = new GeoBuilder();
    // نوار نورانی کهربایی-زرد سراسری جلو + ۲ چراغ مربعی کنار آن (دقیقاً مطابق عکس، کاملاً بیرون از قاب!)
    g.box(1.06, 0.16, 0.09, 0, 0.97, 1.76, "#ffdf6b");
    g.box(0.28, 0.20, 0.09, -0.74, 0.96, 1.75, "#ffe885");
    g.box(0.28, 0.20, 0.09,  0.74, 0.96, 1.75, "#ffe885");
    // ۴ پروژکتور کهربایی درشت روی تیرک بالای شیشه جلو
    for (const lx of [-0.54, -0.18, 0.18, 0.54]) {
      g.box(0.24, 0.16, 0.12, lx, 2.09, 0.65, "#ffe066");
    }
    return g.build();
  })();

  // ردیف دوتایی هواکش‌های صورتی-بنفش درخشان روی کاپوت (۶ تا در هر طرف!) + نشانگر گوشه رول‌کیج
  const jeepAccentMesh = (() => {
    const g = new GeoBuilder();
    for (let i = 0; i < 6; i++) {
      const vz = 0.68 + i * 0.135;
      g.box(0.14, 0.04, 0.055, -0.60, 1.445, vz, "#f0abfc");
      g.box(0.14, 0.04, 0.055,  0.60, 1.445, vz, "#f0abfc");
    }
    // نشانگرهای کوچک صورتی گوشه‌های بالای رول‌کیج
    g.box(0.08, 0.11, 0.14, -0.94, 2.02, 0.42, "#e879f9");
    g.box(0.08, 0.11, 0.14,  0.94, 2.02, -0.62, "#e879f9");
    return g.build();
  })();

  const taillightMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.32, 0.18, 0.08, -0.64, 1.02, -1.70, "#ff2a2a");
    g.box(0.32, 0.18, 0.08,  0.64, 1.02, -1.70, "#ff2a2a");
    return g.build();
  })();

  // تایر خیلی پهن و آج‌دار آفرود با رینگ قرمز هم‌رنگ بدنه (مطابق عکس!)
  const wheelMesh = (() => {
    const g = new GeoBuilder();
    const R = 0.58, W = 0.56;
    g.cylinder(R, R, W, 14, 0, 0, 0, "#2f2725", "x");
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const y = Math.cos(a) * (R + 0.02);
      const z = Math.sin(a) * (R + 0.02);
      g.box(W * 0.96, 0.11, 0.13, 0, y, z, "#3c322f");
    }
    // رینگ قرمز پررنگ مطابق عکس
    g.cylinder(0.31, 0.31, W + 0.03, 10, 0, 0, 0, "#e61d34", "x");
    g.cylinder(0.13, 0.13, W + 0.06, 8,  0, 0, 0, "#2d2523", "x");
    return g.build();
  })();

  // ---------- 6b. ماشین دوم: سوپراسپرت مسابقه‌ای شیک (سفید صدفی + کربن مشکی + طلایی شامپاینی) ----------
  const raceBodyMesh = (() => {
    const g = new GeoBuilder();
    // کف کربنی کم‌ارتفاع + لیپ اسپلیتر جلو با نوار طلایی لوکس
    g.box(2.04, 0.12, 3.92, 0, 0.27, 0.0, "#14161c");
    g.box(2.10, 0.07, 0.42, 0, 0.24, 1.96, "#101216");
    g.box(2.12, 0.04, 0.10, 0, 0.25, 2.16, "#d4af37"); // لبه طلایی ظریف جلو
    // رکاب جانبی کربن با خط طلایی باریک
    g.box(2.12, 0.08, 1.62, 0, 0.28, 0.0, "#14161c");
    g.box(2.15, 0.03, 1.56, 0, 0.30, 0.0, "#d4af37");
    // بدنه کشیده و صیقلی سفید صدفی
    g.box(1.94, 0.38, 3.58, 0, 0.48, 0.02, "#f1f5f9");
    g.box(1.88, 0.22, 1.08, 0, 0.40, 1.46, "#ffffff"); // دماغه شیب‌دار تمیز
    // نوار مرکزی مشکی ساتن + دو خط باریک طلایی شامپاینی
    g.box(0.56, 0.40, 3.60, 0, 0.49, 0.02, "#171920");
    g.box(0.06, 0.41, 3.62, -0.31, 0.49, 0.02, "#d4af37");
    g.box(0.06, 0.41, 3.62,  0.31, 0.49, 0.02, "#d4af37");
    g.box(0.54, 0.24, 1.06, 0, 0.41, 1.46, "#171920");
    g.box(0.06, 0.25, 1.08, -0.30, 0.41, 1.46, "#d4af37");
    g.box(0.06, 0.25, 1.08,  0.30, 0.41, 1.46, "#d4af37");
    // گلگیرهای برجسته جلو و عضلانی عقب (Haunches)
    g.box(2.10, 0.28, 1.02, 0, 0.56,  1.14, "#f8fafc");
    g.box(2.18, 0.33, 1.18, 0, 0.59, -1.10, "#f1f5f9");
    // ورودی هوای جانبی تمیز مشکی ساتن با تیغه طلایی
    g.box(0.14, 0.26, 0.86,  0.96, 0.52, -0.22, "#111318");
    g.box(0.14, 0.26, 0.86, -0.96, 0.52, -0.22, "#111318");
    g.box(0.16, 0.04, 0.72,  0.97, 0.52, -0.22, "#d4af37");
    g.box(0.16, 0.04, 0.72, -0.97, 0.52, -0.22, "#d4af37");
    // کابین قطره‌ای کم‌ارتفاع با شیشه دودی مشکی یک‌تکه
    g.box(1.40, 0.34, 1.54, 0, 0.83, -0.04, "#0f172a");
    g.box(1.26, 0.12, 1.14, 0, 1.03, -0.08, "#171920"); // سقف کربنی مشکی شیک
    g.box(0.06, 0.13, 1.16, -0.63, 1.03, -0.08, "#e2e8f0"); // قوس نقره‌ای کنار سقف
    g.box(0.06, 0.13, 1.16,  0.63, 1.03, -0.08, "#e2e8f0");
    // درپوش موتور شیشه‌ای-کربنی فست‌بک
    g.box(1.06, 0.22, 0.90, 0, 0.76, -1.10, "#14161c");
    g.box(0.10, 0.20, 0.92, -0.58, 0.76, -1.10, "#f1f5f9");
    g.box(0.10, 0.20, 0.92,  0.58, 0.76, -1.10, "#f1f5f9");
    // آینه‌های ظریف آیرودینامیک
    g.box(0.24, 0.08, 0.14,  0.94, 0.76, 0.42, "#171920");
    g.box(0.24, 0.08, 0.14, -0.94, 0.76, 0.42, "#171920");
    // بال عقب GT شیک و متناسب (کم‌ضخامت با سرهای طلایی)
    g.box(0.07, 0.42, 0.22, -0.54, 0.90, -1.62, "#14161c");
    g.box(0.07, 0.42, 0.22,  0.54, 0.90, -1.62, "#14161c");
    g.box(2.08, 0.07, 0.44,  0,    1.12, -1.70, "#14161c");
    g.box(0.06, 0.20, 0.48, -1.04, 1.10, -1.70, "#d4af37");
    g.box(0.06, 0.20, 0.48,  1.04, 1.10, -1.70, "#d4af37");
    // دیفیوزر عقب کربنی + ۴ اگزوز مرکزی استیل-طلایی (سبک بوگاتی / پاگانی)
    g.box(1.96, 0.20, 0.36, 0, 0.33, -1.90, "#101216");
    for (const fx of [-0.66, -0.38, 0.38, 0.66]) {
      g.box(0.06, 0.22, 0.40, fx, 0.32, -1.94, "#262933");
    }
    for (const ex of [-0.24, -0.08, 0.08, 0.24]) {
      g.cylinder(0.06, 0.06, 0.38, 8, ex, 0.38, -1.96, "#e5c16c", "z");
    }
    return g.build();
  })();

  const raceHeadMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.46, 0.08, 0.07, -0.66, 0.50, 1.92, "#f8fafc");
    g.box(0.46, 0.08, 0.07,  0.66, 0.50, 1.92, "#f8fafc");
    g.box(0.48, 0.04, 0.07, -0.66, 0.55, 1.90, "#fde68a"); // ابروی LED لوکس گرم
    g.box(0.48, 0.04, 0.07,  0.66, 0.55, 1.90, "#fde68a");
    return g.build();
  })();

  const raceTailMesh = (() => {
    const g = new GeoBuilder();
    // نوار باریک یاقوتی سرتاسری عقب
    g.box(1.92, 0.08, 0.07, 0, 0.60, -1.80, "#ef4444");
    return g.build();
  })();

  const raceWheelMesh = (() => {
    const g = new GeoBuilder();
    const R = 0.42, W = 0.46;
    g.cylinder(R, R, W, 16, 0, 0, 0, "#14161b", "x");
    g.cylinder(0.29, 0.29, W + 0.02, 12, 0, 0, 0, "#d4af37", "x"); // رینگ طلایی شامپاینی
    g.cylinder(0.22, 0.22, W + 0.03, 12, 0, 0, 0, "#181a20", "x");
    g.box(W + 0.04, 0.06, 0.54, 0, 0, 0, "#e5c16c");
    g.box(W + 0.04, 0.54, 0.06, 0, 0, 0, "#e5c16c");
    g.box(W + 0.04, 0.40, 0.06, 0, 0, 0, "#d4af37"); // پره‌های ظریف
    g.cylinder(0.09, 0.09, W + 0.06, 8,  0, 0, 0, "#111318", "x"); // قفل مرکزی مشکی
    return g.build();
  })();

  // ---------- 6c. ماشین سوم: ماشین بتمن MK-II فوق‌خفن (زرهی تامبلر + بت‌موبیل ۱۹۸۹!) ----------
  const batBodyMesh = (() => {
    const g = new GeoBuilder();
    // شاسی و دامن زرهی فوق‌عریض و کم‌ارتفاع (Obsidian Stealth)
    g.box(2.08, 0.28, 4.30, 0, 0.42, -0.08, "#0a0c10");
    g.box(2.26, 0.14, 3.80, 0, 0.32, -0.10, "#141720");
    // اسپلیتر شکافنده جلو + دوتا تیغه رم‌شکن زرهی استیل!
    g.box(2.44, 0.18, 0.46, 0, 0.32, 2.02, "#191c26");
    g.box(0.24, 0.34, 0.62, -1.08, 0.40, 2.06, "#2b303e");
    g.box(0.24, 0.34, 0.62,  1.08, 0.40, 2.06, "#2b303e");
    g.box(0.08, 0.28, 0.56, -1.08, 0.40, 2.12, "#475569");
    g.box(0.08, 0.28, 0.56,  1.08, 0.40, 2.12, "#475569");
    // دماغه بلند و عضلانی با توربین هواکش جلویی معروف بت‌موبیل ۱۹۸۹
    g.box(1.12, 0.44, 2.22, 0, 0.58, 1.12, "#0d0f15");
    g.box(0.92, 0.16, 2.08, 0, 0.80, 1.05, "#191d27");
    g.box(0.14, 0.12, 1.85, -0.44, 0.86, 1.08, "#2a2f3d"); // لبه زرهی چپ دماغه
    g.box(0.14, 0.12, 1.85,  0.44, 0.86, 1.08, "#2a2f3d"); // لبه زرهی راست دماغه
    // لوله توربین و تیغه‌های هواکش داخل دماغه
    g.cylinder(0.32, 0.28, 0.42, 14, 0, 0.58, 2.14, "#2d3342", "z");
    g.cylinder(0.23, 0.21, 0.46, 12, 0, 0.58, 2.16, "#08090c", "z");
    g.box(0.42, 0.05, 0.10, 0, 0.58, 2.34, "#475569");
    g.box(0.05, 0.42, 0.10, 0, 0.58, 2.34, "#475569");
    // دوتا توپ / لوله تسلیحاتی تاکتیکی روی دماغه (Bat-Pod Style)
    g.cylinder(0.06, 0.07, 0.72, 8, -0.40, 0.76, 1.98, "#3f4656", "z");
    g.cylinder(0.06, 0.07, 0.72, 8,  0.40, 0.76, 1.98, "#3f4656", "z");
    // نشان برجسته طلایی بتمن روی کاپوت (Double-Layer Bat Crest!)
    g.box(0.70, 0.05, 0.24, 0, 0.90, 1.48, "#0f1117");
    g.box(0.62, 0.06, 0.22, 0, 0.91, 1.48, "#f59e0b");
    g.box(0.30, 0.07, 0.34, 0, 0.91, 1.48, "#f59e0b");
    g.box(0.14, 0.08, 0.16, 0, 0.92, 1.48, "#0a0c10");
    g.box(0.22, 0.06, 0.10, -0.26, 0.91, 1.38, "#f59e0b");
    g.box(0.22, 0.06, 0.10,  0.26, 0.91, 1.38, "#f59e0b");
    // گلگیرهای زرهی عظیم جلو (Armored Front Sponsons) + دریچه‌های خنک‌کننده
    for (const s of [-1, 1]) {
      g.box(0.74, 0.56, 1.54, s * 1.00, 0.62, 1.20, "#12151e");
      g.box(0.80, 0.11, 1.48, s * 1.00, 0.91, 1.20, "#2b303e");
      g.box(0.10, 0.08, 0.50, s * 1.39, 0.72, 1.18, "#f59e0b"); // نوار تاکتیکی روی گلگیر
      // نشان کوچک بتمن روی درها
      g.box(0.06, 0.16, 0.42, s * 1.06, 0.66, 0.0, "#f59e0b");
      g.box(0.07, 0.22, 0.18, s * 1.06, 0.66, 0.0, "#f59e0b");
      // گلگیرهای پهن‌تر عقب با ۳ دریچه هواکش توربین
      g.box(0.86, 0.64, 1.88, s * 1.04, 0.68, -1.16, "#10121a");
      g.box(0.92, 0.11, 1.82, s * 1.04, 1.00, -1.16, "#2c3242");
      for (const vz of [-0.72, -1.04, -1.36]) {
        g.box(0.10, 0.36, 0.14, s * 1.48, 0.72, vz, "#2a3040");
      }
      // دوتا لوله اگزوز و تقویت‌کننده کناری زرهی (Side Booster Pods)
      g.cylinder(0.11, 0.13, 1.52, 8, s * 1.12, 0.44, -0.05, "#333846", "z");
      g.cylinder(0.14, 0.12, 0.42, 8, s * 0.76, 0.56, -2.06, "#2d3342", "z");
    }
    g.box(2.58, 0.22, 1.56, 0, 0.58, -1.28, "#0c0e13");
    // کابین حبابی جنگنده با فریم دنده‌دار زرهی و باله پشتی ستون فقرات (Dorsal Bat-Spine)
    g.box(1.48, 0.46, 1.66, 0, 0.98, -0.18, "#141720");
    g.box(1.30, 0.30, 0.10, 0, 1.01,  0.66, "#1f2937");
    g.box(0.08, 0.28, 1.14,  0.75, 1.01, -0.18, "#1e293b");
    g.box(0.08, 0.28, 1.14, -0.75, 1.01, -0.18, "#1e293b");
    g.box(1.50, 0.10, 1.50, 0, 1.24, -0.20, "#232733");
    g.box(0.13, 0.13, 1.72, -0.36, 1.25, -0.20, "#0a0b0f");
    g.box(0.13, 0.13, 1.72,  0.36, 1.25, -0.20, "#0a0b0f");
    g.box(0.14, 0.24, 1.10,  0,    1.30, -0.96, "#272c3a"); // تیغه پشتی
    g.box(1.32, 0.28, 1.02,  0,    0.96, -1.32, "#171a23");
    // دریچه‌های پشتی موتور (Armor Louvers)
    for (const lz of [-0.98, -1.24, -1.50]) {
      g.box(1.18, 0.08, 0.14, 0, 1.14 + (lz + 0.98) * 0.22, lz, "#2e3446");
    }
    // بال‌های غول‌پیکر و دندانه‌دار خفاشی (Triple-Spike Scalloped Bat-Wings!)
    for (const s of [-1, 1]) {
      const xIn = s * 0.98, xOut = s * 1.26, xMid = s * 1.12;
      // سطح بیرونی و داخلی بال اصلی فوق‌العاده بلند
      g.tri([xOut, 0.96, -0.24], [xOut, 0.96, -2.42], [xOut, 2.24, -2.44], "#0d0f15");
      g.tri([xOut, 0.96, -0.24], [xOut, 2.24, -2.44], [xOut, 1.62, -1.22], "#1b1f2b");
      g.tri([xIn,  0.96, -0.24], [xIn,  2.24, -2.44], [xIn,  0.96, -2.42], "#0d0f15");
      g.tri([xIn,  0.96, -0.24], [xIn,  1.62, -1.22], [xIn,  2.24, -2.44], "#1b1f2b");
      // تیغه دوم دندانه‌دار پایین‌تر
      g.tri([xOut, 1.24, -1.28], [xOut, 1.64, -2.50], [xOut, 1.00, -2.42], "#252a38");
      g.tri([xIn,  1.24, -1.28], [xIn,  1.00, -2.42], [xIn,  1.64, -2.50], "#252a38");
      // لبه زرهی براق و ستون عمودی بال عقب
      g.box(0.28, 0.14, 2.22, xMid, 1.04, -1.32, "#191c25");
      g.box(0.09, 1.28, 0.18, xMid, 1.58, -2.40, "#33394a");
      g.box(0.07, 0.12, 0.45, xMid, 2.24, -2.28, "#f59e0b"); // نوار طلایی نوک بال!
    }
    // توربین جت غول‌پیکر مرکزی عقب + حلقه‌های خنک‌کننده
    g.cylinder(0.45, 0.39, 0.72, 16, 0, 0.68, -2.02, "#323745", "z");
    g.cylinder(0.35, 0.32, 0.78, 14, 0, 0.68, -2.06, "#14161d", "z");
    g.cylinder(0.47, 0.47, 0.10, 16, 0, 0.68, -2.24, "#4b5563", "z");
    g.box(2.38, 0.18, 0.34, 0, 0.40, -2.02, "#151822");
    return g.build();
  })();

  const batHeadMesh = (() => {
    const g = new GeoBuilder();
    // ۴ چراغ تیز تاکتیکی + درخشش داخلی راکتور دماغه
    g.box(0.42, 0.11, 0.08, -0.88, 0.68, 1.98, "#fef3c7");
    g.box(0.42, 0.11, 0.08,  0.88, 0.68, 1.98, "#fef3c7");
    g.box(0.28, 0.08, 0.08, -0.88, 0.36, 2.26, "#f59e0b");
    g.box(0.28, 0.08, 0.08,  0.88, 0.36, 2.26, "#f59e0b");
    g.cylinder(0.14, 0.14, 0.08, 10, 0, 0.58, 2.34, "#f59e0b", "z"); // درخشش هسته دماغه
    return g.build();
  })();

  const batTailMesh = (() => {
    const g = new GeoBuilder();
    // نوارهای قرمز لیزری دوتایی زیر بال‌های بتمن
    g.box(0.64, 0.08, 0.08, -1.00, 0.90, -2.14, "#ef4444");
    g.box(0.64, 0.08, 0.08,  1.00, 0.90, -2.14, "#ef4444");
    g.box(0.56, 0.06, 0.08, -1.00, 0.78, -2.16, "#dc2626");
    g.box(0.56, 0.06, 0.08,  1.00, 0.78, -2.16, "#dc2626");
    return g.build();
  })();

  // پس‌سوز مرکزی + دوتا میکرو-جت جانبی!
  const batJetMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.30, 0.27, 0.14, 14, 0, 0.68, -2.38, "#ff6b00", "z");
    g.cylinder(0.19, 0.16, 0.18, 12, 0, 0.68, -2.42, "#fde047", "z");
    g.cylinder(0.09, 0.08, 0.12, 8, -0.76, 0.56, -2.28, "#ff7b00", "z");
    g.cylinder(0.09, 0.08, 0.12, 8,  0.76, 0.56, -2.28, "#ff7b00", "z");
    return g.build();
  })();

  // شعله ۲ مرحله‌ای الماس‌شوک (Shock-Diamond Afterburner) مرکز حول (0,0,0) -> کشیده به عقب (-Z)
  const batFlameMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.30, 0.02, 1.55, 12, 0, 0, -0.775, "#ff5500", "z");
    g.cylinder(0.20, 0.01, 1.05, 10, 0, 0, -0.525, "#ffbe0b", "z");
    g.cylinder(0.11, 0.01, 0.62, 8,  0, 0, -0.31,  "#fff8cc", "z");
    return g.build();
  })();

  // نور تاکتیکی کهربایی زیر بت‌موبیل فقط هنگام روشن کردن جت توربو!
  const batGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.75, 0.04, 4.45, 0, 0.08, -0.1, "#ff7b00");
    return g.build();
  })();

  const batWheelMesh = (() => {
    const g = new GeoBuilder();
    const R = 0.56, W = 0.60;
    g.cylinder(R, R, W, 16, 0, 0, 0, "#0d0f14", "x");
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.box(W * 0.96, 0.12, 0.11, 0, Math.cos(a)*(R+0.02), Math.sin(a)*(R+0.02), "#1d212c");
    }
    g.cylinder(0.33, 0.33, W + 0.03, 12, 0, 0, 0, "#333949", "x");
    g.cylinder(0.24, 0.24, W + 0.04, 10, 0, 0, 0, "#101218", "x");
    g.box(W + 0.05, 0.07, 0.56, 0, 0, 0, "#475569");
    g.box(W + 0.05, 0.56, 0.07, 0, 0, 0, "#475569");
    g.cylinder(0.11, 0.11, W + 0.07, 8,  0, 0, 0, "#f59e0b", "x"); // نشان طلایی وسط رینگ
    return g.build();
  })();

  // ---------- 6c-2. ماشین چهارم: بنز لوکس AMG (قرمز متالیک + جلوپنجره Panamericana + ستاره سه‌پر) ----------
  const benzBodyMesh = (() => {
    const g = new GeoBuilder();
    // شاسی و دامن کم‌ارتفاع مشکی براق
    g.box(2.00, 0.14, 4.18, 0, 0.30, 0.0, "#151921");
    g.box(2.06, 0.08, 4.22, 0, 0.25, 0.0, "#1f2430");
    g.box(2.08, 0.04, 1.95, 0, 0.29, 0.0, "#e2e8f0"); // زه کروم رکاب جانبی
    // بدنه کشیده سدان لوکس بنز (قرمز متالیک درخشان!)
    g.box(1.94, 0.44, 4.02, 0, 0.56, 0.0, "#dc2626");
    g.box(1.98, 0.12, 3.86, 0, 0.54, 0.0, "#b91c1c");
    // کاپوت کشیده و برجسته AMG (Power Domes)
    g.box(1.82, 0.16, 1.56, 0, 0.80, 1.18, "#dc2626");
    g.box(0.42, 0.05, 1.24, -0.34, 0.89, 1.12, "#ef4444");
    g.box(0.42, 0.05, 1.24,  0.34, 0.89, 1.12, "#ef4444");
    // گلگیرهای متناسب و شیک جلو و عقب
    g.box(2.08, 0.28, 1.06, 0, 0.62,  1.24, "#b91c1c");
    g.box(2.10, 0.30, 1.10, 0, 0.64, -1.24, "#b91c1c");
    // جلوپنجره مشهور Panamericana با تیغه‌های عمودی کروم + نشان ستاره بنز!
    g.box(1.06, 0.28, 0.12, 0, 0.56, 2.02, "#0f172a");
    for (const gx of [-0.42, -0.28, -0.14, 0.14, 0.28, 0.42]) {
      g.box(0.04, 0.25, 0.14, gx, 0.56, 2.03, "#e2e8f0");
    }
    g.cylinder(0.14, 0.14, 0.08, 12, 0, 0.56, 2.07, "#e2e8f0", "z");
    g.cylinder(0.10, 0.10, 0.09, 12, 0, 0.56, 2.08, "#1e293b", "z");
    g.box(0.03, 0.22, 0.10, 0, 0.56, 2.09, "#ffffff"); // ستاره سه‌پر
    g.box(0.20, 0.03, 0.10, 0, 0.53, 2.09, "#ffffff");
    // نشان کوچک ستاره روی لبه کاپوت
    g.cylinder(0.06, 0.06, 0.02, 8, 0, 0.94, 1.92, "#f8fafc", "z");
    g.cylinder(0.015, 0.015, 0.08, 6, 0, 0.89, 1.92, "#cbd5e1");
    // هواکش‌های پایین سپر اسپرت AMG
    g.box(0.46, 0.16, 0.10, -0.68, 0.38, 2.02, "#0f172a");
    g.box(0.46, 0.16, 0.10,  0.68, 0.38, 2.02, "#0f172a");
    g.box(1.94, 0.05, 0.12, 0, 0.28, 2.05, "#e2e8f0"); // لیپ کرومی
    // کابین ۴ در لوکس با سقف پانورامای شیشه‌ای مشکی و زه کروم
    g.box(1.66, 0.46, 1.94, 0, 1.00, -0.14, "#0f172a");
    g.box(1.56, 0.10, 1.56, 0, 1.26, -0.14, "#11151d"); // سقف پانوراما
    g.box(0.07, 0.12, 1.62, -0.78, 1.24, -0.14, "#e2e8f0"); // کمان کروم چپ
    g.box(0.07, 0.12, 1.62,  0.78, 1.24, -0.14, "#e2e8f0"); // کمان کروم راست
    g.box(0.07, 0.38, 0.12, -0.84, 1.00, -0.14, "#1e293b"); // ستون B
    g.box(0.07, 0.38, 0.12,  0.84, 1.00, -0.14, "#1e293b");
    // آینه‌های بغل قرمز
    g.box(0.24, 0.10, 0.14,  0.96, 0.86, 0.46, "#dc2626");
    g.box(0.24, 0.10, 0.14, -0.96, 0.86, 0.46, "#dc2626");
    // صندوق عقب کشیده + اسپویلر لبه‌ای کوچک مشکی + ۴ اگزوز کرومی AMG
    g.box(1.86, 0.22, 0.96, 0, 0.80, -1.48, "#dc2626");
    g.box(1.78, 0.06, 0.18, 0, 0.93, -1.94, "#141820");
    g.box(1.94, 0.20, 0.20, 0, 0.34, -1.98, "#11151d"); // دیفیوزر
    for (const ex of [-0.72, -0.52, 0.52, 0.72]) {
      g.box(0.16, 0.10, 0.18, ex, 0.34, -2.06, "#e2e8f0");
    }
    // ستاره نقره‌ای کوچک روی در صندوق
    g.cylinder(0.08, 0.08, 0.06, 10, 0, 0.72, -2.02, "#f8fafc", "z");
    return g.build();
  })();

  const benzHeadMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.42, 0.09, 0.07, -0.72, 0.66, 2.02, "#f8fafc");
    g.box(0.42, 0.09, 0.07,  0.72, 0.66, 2.02, "#f8fafc");
    g.box(0.44, 0.04, 0.08, -0.72, 0.72, 2.00, "#dbeafe");
    g.box(0.44, 0.04, 0.08,  0.72, 0.72, 2.00, "#dbeafe");
    return g.build();
  })();

  const benzTailMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.56, 0.11, 0.08, -0.64, 0.68, -2.02, "#ef4444");
    g.box(0.56, 0.11, 0.08,  0.64, 0.68, -2.02, "#ef4444");
    return g.build();
  })();

  const benzWheelMesh = (() => {
    const g = new GeoBuilder();
    const R = 0.44, W = 0.44;
    g.cylinder(R, R, W, 16, 0, 0, 0, "#14161c", "x");
    g.cylinder(0.30, 0.30, W + 0.02, 12, 0, 0, 0, "#e2e8f0", "x");
    g.cylinder(0.24, 0.24, W + 0.03, 12, 0, 0, 0, "#1f2430", "x");
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      g.box(W + 0.04, 0.06, 0.28, 0, Math.cos(a) * 0.14, Math.sin(a) * 0.14, "#cbd5e1");
    }
    g.cylinder(0.08, 0.08, W + 0.06, 8, 0, 0, 0, "#dc2626", "x"); // کالیپر/مرکز AMG
    return g.build();
  })();

  // ---------- 6c-3. ماشین پنجم: مرسدس جی‌کلاس G63 (سبز زمردی متالیک + اگزوز جانبی + زاپاس عقب!) ----------
  const gclassBodyMesh = (() => {
    const g = new GeoBuilder();
    // شاسی بلند و مستحکم آفرود لوکس
    g.box(1.94, 0.26, 3.82, 0, 0.56, 0.0, "#13151b");
    // گلگیرهای پهن مکعبی G-Wagon
    g.box(2.30, 0.26, 1.08, 0, 0.80,  1.20, "#14532d");
    g.box(2.30, 0.26, 1.08, 0, 0.80, -1.16, "#14532d");
    // رکاب‌های استیل جانبی (Side Running Boards)
    g.box(2.26, 0.10, 1.56, 0, 0.54, 0.02, "#94a3b8");
    // اگزوزهای دوتایی جانبی کرومی مشهور G63 زیر درهای عقب!
    for (const s of [-1, 1]) {
      g.cylinder(0.075, 0.075, 0.36, 8, s * 1.12, 0.48, -0.52, "#e2e8f0", "x");
      g.cylinder(0.075, 0.075, 0.36, 8, s * 1.12, 0.48, -0.72, "#e2e8f0", "x");
    }
    // بدنه اصلی کاملاً جعبه‌ای سبز زمردی جی‌کلاس
    g.box(1.98, 0.72, 3.74, 0, 1.10, -0.02, "#15803d");
    g.box(2.04, 0.09, 3.78, 0, 1.16, -0.02, "#cbd5e1"); // زه استیل معروف سرتاسر درها!
    // کاپوت صاف و مکعبی + دوتا راهنمای برجسته روی گوشه‌های گلگیر جلو (امضای جی‌کلاس!)
    g.box(1.88, 0.14, 1.38, 0, 1.48, 1.18, "#16a34a");
    g.box(0.14, 0.14, 0.26, -0.82, 1.62, 1.68, "#14532d");
    g.box(0.14, 0.14, 0.26,  0.82, 1.62, 1.68, "#14532d");
    g.box(0.16, 0.09, 0.20, -0.82, 1.64, 1.72, "#f59e0b"); // چراغ راهنمای نارنجی روی گلگیر
    g.box(0.16, 0.09, 0.20,  0.82, 1.64, 1.72, "#f59e0b");
    // گارد فولادی جلو (Bull Bar) و سینی محافظ نقره‌ای
    g.box(2.14, 0.28, 0.28, 0, 0.80, 1.96, "#1b1f29");
    g.box(1.26, 0.20, 0.16, 0, 0.62, 2.02, "#cbd5e1");
    g.box(1.36, 0.08, 0.08, 0, 1.24, 2.02, "#2a303f");
    g.box(0.08, 0.46, 0.08, -0.66, 1.04, 2.02, "#2a303f");
    g.box(0.08, 0.46, 0.08,  0.66, 1.04, 2.02, "#2a303f");
    // جلوپنجره عمودی کرومی AMG + ستاره مرکزی
    g.box(1.06, 0.42, 0.10, 0, 1.18, 1.88, "#0d0f14");
    for (const gx of [-0.42, -0.28, -0.14, 0.14, 0.28, 0.42]) {
      g.box(0.04, 0.36, 0.12, gx, 1.18, 1.89, "#cbd5e1");
    }
    g.cylinder(0.15, 0.15, 0.08, 12, 0, 1.18, 1.93, "#e2e8f0", "z");
    g.cylinder(0.10, 0.10, 0.09, 10, 0, 1.18, 1.94, "#14171f", "z");
    g.box(0.03, 0.24, 0.10, 0, 1.18, 1.95, "#ffffff");
    // کابین بلند و عمودی جی‌کلاس + شیشه‌های بزرگ دودی
    g.box(1.90, 0.78, 2.38, 0, 1.82, -0.66, "#166534");
    g.box(1.74, 0.56, 0.08, 0, 1.82,  0.53, "#1f2937"); // شیشه جلوی عمودی
    g.box(1.66, 0.52, 0.08, 0, 1.82, -1.86, "#1f2937"); // شیشه عقب
    for (const s of [-1, 1]) {
      g.box(0.08, 0.52, 1.96, s * 0.95, 1.82, -0.66, "#1f2937");
      g.box(0.10, 0.56, 0.12, s * 0.96, 1.82, -0.45, "#14532d");
      g.box(0.10, 0.56, 0.12, s * 0.96, 1.82, -1.18, "#14532d");
    }
    // سقف تخت + ریل سقفی مشکی لوکس
    g.box(1.94, 0.12, 2.44, 0, 2.24, -0.66, "#14532d");
    g.box(0.08, 0.12, 2.18, -0.82, 2.34, -0.68, "#334155");
    g.box(0.08, 0.12, 2.18,  0.82, 2.34, -0.68, "#334155");
    // کاور لاستیک زاپاس استوانه‌ای مشهور روی در صندوق عقب + حلقه کرومی!
    g.cylinder(0.49, 0.49, 0.34, 14, 0, 1.38, -2.02, "#cbd5e1", "z");
    g.cylinder(0.44, 0.44, 0.37, 14, 0, 1.38, -2.03, "#15803d", "z");
    g.cylinder(0.13, 0.13, 0.40, 10, 0, 1.38, -2.05, "#e2e8f0", "z");
    // سپر عقب
    g.box(2.14, 0.24, 0.24, 0, 0.74, -1.94, "#1b1f29");
    return g.build();
  })();

  const gclassHeadMesh = (() => {
    const g = new GeoBuilder();
    // چراغ‌های گرد حلقه‌ای معروف جی‌کلاس (Circular Halo LEDs!)
    g.cylinder(0.19, 0.19, 0.08, 12, -0.70, 1.20, 1.89, "#fffbeb", "z");
    g.cylinder(0.19, 0.19, 0.08, 12,  0.70, 1.20, 1.89, "#fffbeb", "z");
    g.cylinder(0.11, 0.11, 0.10, 10, -0.70, 1.20, 1.90, "#dbeafe", "z");
    g.cylinder(0.11, 0.11, 0.10, 10,  0.70, 1.20, 1.90, "#dbeafe", "z");
    return g.build();
  })();

  const gclassTailMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.36, 0.16, 0.08, -0.76, 1.00, -1.92, "#ef4444");
    g.box(0.36, 0.16, 0.08,  0.76, 1.00, -1.92, "#ef4444");
    return g.build();
  })();

  const gclassWheelMesh = (() => {
    const g = new GeoBuilder();
    const R = 0.54, W = 0.48;
    g.cylinder(R, R, W, 16, 0, 0, 0, "#12141a", "x");
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      g.box(W * 0.96, 0.11, 0.10, 0, Math.cos(a)*(R+0.02), Math.sin(a)*(R+0.02), "#1f2430");
    }
    g.cylinder(0.33, 0.33, W + 0.02, 12, 0, 0, 0, "#cbd5e1", "x");
    g.cylinder(0.28, 0.28, W + 0.03, 12, 0, 0, 0, "#151821", "x");
    g.box(W + 0.05, 0.07, 0.54, 0, 0, 0, "#94a3b8");
    g.box(W + 0.05, 0.54, 0.07, 0, 0, 0, "#94a3b8");
    g.cylinder(0.11, 0.11, W + 0.07, 8,  0, 0, 0, "#dc2626", "x"); // کالیپر قرمز G63!
    return g.build();
  })();

  // ---------- 6d. پارکینگ ۵ جایگاهی مسقف با تابلوی آبی P ----------
  const PARKING = {
    x: -13.0, z: 4.0,
    y: 0.24, deckY: 0.29,
    halfW: 4.2, halfL: 9.2,
    bays: [
      { id: 0, x: -13.0, z: -3.10, color: "#ff5e3a", label: "جایگاه جیپ" },
      { id: 1, x: -13.0, z:  0.45, color: "#e5c16c", label: "جایگاه مسابقه‌ای" },
      { id: 2, x: -13.0, z:  4.00, color: "#f59e0b", label: "جایگاه بتمن" },
      { id: 3, x: -13.0, z:  7.55, color: "#ef4444", label: "جایگاه بنز قرمز" },
      { id: 4, x: -13.0, z: 11.10, color: "#22c55e", label: "جایگاه جی‌کلاس سبز" },
    ]
  };

  const parkingMesh = (() => {
    const g = new GeoBuilder();
    // کف بتنی صاف پارکینگ ۵ جایگاهی
    g.box(8.4, 0.14, 18.4, 0, -0.02, 0, "#4b5260");
    g.box(8.6, 0.06, 18.6, 0, -0.06, 0, "#373d47");
    // خط‌کشی زرد بین ۵ جایگاه
    for (const lz of [-8.88, -5.32, -1.78, 1.78, 5.32, 8.88]) {
      g.box(6.6, 0.03, 0.16, -0.4, 0.06, lz, "#facc15");
    }
    // جدول توقف چرخ‌ها عقب هر ۵ جایگاه
    for (const bz of [-7.10, -3.55, 0.0, 3.55, 7.10]) {
      g.box(0.32, 0.22, 2.3, -2.95, 0.15, bz, "#e2e8f0");
      g.box(0.34, 0.08, 2.3, -2.95, 0.22, bz, "#f59e0b");
    }
    // ۶ ستون فولادی (بدون هیچ ستونی جلوی ورودی شرقی!)
    const posts = [
      [-3.85, -8.8], [-3.85, -2.9], [-3.85, 2.9], [-3.85, 8.8],
      [ 3.75, -8.8],                               [ 3.75, 8.8]
    ];
    for (const [px, pz] of posts) {
      g.box(0.36, 3.85, 0.36, px, 1.92, pz, "#1e293b");
      g.box(0.56, 0.28, 0.56, px, 0.14, pz, "#facc15");
    }
    // سقف سایه‌بان مدرن پارکینگ
    g.box(8.5, 0.32, 18.4, -0.05, 3.92, 0, "#1f2937");
    g.box(8.65, 0.14, 18.55, -0.05, 4.10, 0, "#334155");
    // نوار نارنجی روی پیشانی ورودی
    g.box(0.14, 0.26, 18.55, 4.24, 3.92, 0, "#ff5e3a");
    // تابلوی آبی بزرگ P در گوشه جلو-راست (دید کامل از مرکز و ساحل!)
    g.cylinder(0.11, 0.13, 5.4, 7, 3.95, 2.7, 9.25, "#475569");
    g.box(0.24, 1.85, 1.85, 3.95, 5.45, 9.25, "#0284c7");
    g.box(0.26, 1.65, 1.65, 3.95, 5.45, 9.25, "#0369a1");
    // حرف P سفید سه‌بعدی
    g.box(0.34, 1.15, 0.22, 3.95, 5.45, 9.65, "#ffffff");
    g.box(0.34, 0.22, 0.65, 3.95, 5.91, 9.30, "#ffffff");
    g.box(0.34, 0.22, 0.65, 3.95, 5.40, 9.30, "#ffffff");
    g.box(0.34, 0.62, 0.22, 3.95, 5.65, 8.98, "#ffffff");

    // قاب، رول‌درام بالا، ریل‌های جانبی و جعبه‌کلید کرکره برقی پارکینگ (ورودی شرقی!)
    g.box(0.54, 0.44, 17.08, 3.96, 3.60, 0, "#1e293b");      // محفظه رول کرکره بالا
    g.box(0.12, 0.10, 17.16, 4.22, 3.44, 0, "#facc15");      // نوار هشدار زرد زیر محفظه
    g.box(0.62, 0.50, 0.22,  3.96, 3.60, -8.56, "#334155");  // درپوش سر چپ درام
    g.box(0.62, 0.50, 0.22,  3.96, 3.60,  8.56, "#334155");  // درپوش سر راست درام
    for (const rz of [-8.56, 8.56]) {
      g.box(0.18, 3.46, 0.16, 3.96, 1.73, rz, "#475569");    // ریل راهنمای عمودی فولادی
      g.box(0.10, 3.42, 0.08, 3.96, 1.73, rz + (rz < 0 ? 0.08 : -0.08), "#0f172a"); // شیار داخلی ریل
    }
    // جعبه کلید دیواری کرکره برقی کنار ستون ورودی راست
    g.box(0.20, 0.42, 0.26, 4.02, 1.50, 8.80, "#1e293b");
    g.box(0.06, 0.09, 0.09, 4.13, 1.57, 8.80, "#4ade80");    // دکمه سبز باز
    g.box(0.06, 0.09, 0.09, 4.13, 1.43, 8.80, "#ef4444");    // دکمه قرمز بسته
    return g.build();
  })();

  // تیغه‌های متحرک کرکره برقی آلومینیومی پارکینگ
  const shutterSlatMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.09, 0.17, 17.0, 0, 0, 0, "#cbd5e1");     // تیغه اصلی آلومینیوم روشن
    g.box(0.11, 0.04, 17.0, 0, 0.075, 0, "#64748b"); // شیار سایه بین تیغه‌ها
    return g.build();
  })();
  const shutterBottomMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.13, 0.15, 17.02, 0, 0.01, 0, "#1e293b"); // نوار سنگین کف کرکره + لاستیک آب‌بندی
    for (let z = -7.6; z <= 7.6; z += 1.9) {
      g.box(0.15, 0.09, 0.90, 0, 0.03, z, "#facc15"); // خط‌کشی هشدار زرد و مشکی
    }
    return g.build();
  })();
  const shutterLedMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.10, 0.10, 0.10, 0, 0, 0, "#ffffff");
    return g.build();
  })();

  const parkingGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(6.4, 0.04, 3.05, 0, 0.06, 0, "#ffffff");
    return g.build();
  })();

  const parkingLampMesh = (() => {
    const g = new GeoBuilder();
    g.box(5.4, 0.10, 0.32, -0.2, 3.72, 0, "#fff8d6");
    return g.build();
  })();

  // ---------- 6e. دوربین‌های مداربسته سه‌بعدی پارکینگ و داخل ویلا (CCTV) ----------
  const CCTV_CAMS = [
    { id: 0, indoor: 0, label: "CAM-01 · ورودی پارکینگ",           pos: [PARKING.x + 3.85, PARKING.y + 3.68, PARKING.z - 8.55], look: [PARKING.x - 1.5, PARKING.y + 0.9, PARKING.z + 2.5], sweepZ: 2.8, sweepSpd: 0.42 },
    { id: 1, indoor: 0, label: "CAM-02 · نمای بالا و ۵ جایگاه",    pos: [PARKING.x - 3.55, PARKING.y + 3.68, PARKING.z - 8.20], look: [PARKING.x + 0.5, PARKING.y + 0.7, PARKING.z + 3.0], sweepZ: 2.4, sweepSpd: 0.34 },
    { id: 2, indoor: 0, label: "CAM-03 · گوشه جنوبی پارکینگ",      pos: [PARKING.x + 3.85, PARKING.y + 3.68, PARKING.z + 8.55], look: [PARKING.x - 1.5, PARKING.y + 0.9, PARKING.z - 2.2], sweepZ: 2.8, sweepSpd: 0.38 },
    { id: 3, indoor: 1, label: "CAM-04 · داخل ویلا (حال، آشپزخانه و پیانو)", pos: [-32.10, 3.10, 5.20], look: [-36.10, 1.25, 10.80], sweepZ: 1.5, sweepSpd: 0.34 },
    { id: 4, indoor: 2, label: "CAM-05 · داخل ویلا (اتاق گیمینگ RGB بزرگ)", pos: [-31.95, 5.65, 5.30], look: [-36.45, 3.90, 9.20], sweepZ: 1.3, sweepSpd: 0.32 },
    { id: 5, indoor: 3, label: "CAM-06 · جایگاه ۱۱۰ (پمپ و کارتخوان)", pos: [25.65, 3.80, 0.55], look: [20.85, 1.25, 4.15], sweepZ: 1.9, sweepSpd: 0.36 },
    { id: 6, indoor: 4, label: "CAM-07 · بازرگانی محسن جعفری (داخل مغازه و مدیریت)", pos: [18.10, 3.45, -13.15], look: [23.80, 1.15, -9.85], sweepZ: 1.65, sweepSpd: 0.34 },
    { id: 7, indoor: 5, label: "CAM-08 · سالن بولینگ VIP (۳ لاین حرفه‌ای)", pos: [-10.8, 3.95, -25.4], look: [-17.0, 0.95, -31.8], sweepZ: 1.9, sweepSpd: 0.32 },
    { id: 8, indoor: 6, label: "CAM-09 · ابرکشتی لاکچری (اتاق خواب و خزانه الماس و دلار)", pos: [-4.0, 4.85, 42.6], look: [-3.2, 1.25, 49.4], sweepZ: 2.2, sweepSpd: 0.25 },
    { id: 9, indoor: 7, label: "CAM-10 · طلافروشی سلطنتی (ویترین طلا، در کوچک و گاوصندوق)", pos: [3.8, 3.65, -26.7], look: [-1.8, 1.15, -22.9], sweepZ: 1.55, sweepSpd: 0.30 },
    { id: 10, indoor: 8, label: "CAM-11 · بانک مرکزی (۲ عابر بانک و خزانه دایره‌ای)", pos: [-14.2, 4.4, -49.0], look: [-20.2, 1.4, -56.4], sweepZ: 1.8, sweepSpd: 0.28 },
    { id: 11, indoor: 9, label: "CAM-12 · باشگاه گلف سلطنتی (چمن، برکه و گلف‌کارت طلایی)", pos: [14.8, 10.6, -42.2], look: [28.2, 0.7, -54.2], sweepZ: 2.0, sweepSpd: 0.25 },
    { id: 12, indoor: 10, label: "CAM-13 · اتاق پرو و زره بتمن VIP (پلتفرم گردان ۳۶۰°)", pos: [2.4, 2.5, -39.6], look: [0.0, 1.35, -44.3], sweepZ: 0.6, sweepSpd: 0.35 },
    { id: 13, indoor: 11, label: "CAM-14 · نمایشگاه VIP هوندا CB1300 Super Four", pos: [12.9, 2.02, -21.6], look: [16.5, 0.88, -26.5], sweepZ: 0.30, sweepSpd: 0.22 },
    { id: 14, indoor: 12, label: "CAM-15 · مجموعه وسیع استخر مرمر، رختکن کارتی و آبشار VIP", pos: [17.8, 10.6, -66.5], look: [0.0, 1.0, -84.2], sweepZ: 0.85, sweepSpd: 0.18 },
    { id: 15, indoor: 13, label: "CAM-16 · رختکن کارتی واقعی VIP (۸ کمد قفل‌دار، پذیرش و دوش بارانی)", pos: [-6.4, 3.10, -76.5], look: [-11.8, 1.35, -86.8], sweepZ: 0.40, sweepSpd: 0.18 },
    { id: 16, indoor: 14, label: "CAM-17 · باشگاه بوکس دلباز VIP (رینگ، کیسه چرم و کمربند طلا)", pos: [-40.6, 4.35, -38.4], look: [-50.8, 1.85, -46.8], sweepZ: 0.65, sweepSpd: 0.20 },
    { id: 17, indoor: 15, label: "CAM-18 · کلوب پینگ‌پنگ رویال (۳ میز طلایی/زمردی/آبی + ویترین کاپ و مدال)", pos: [44.0, 10.6, -53.5], look: [46.0, 1.75, -80.2], sweepZ: 1.0, sweepSpd: 0.16 },
  ];

  const cctvMountMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.14, 0.32, 0.14, 0, 0.12, 0, "#334155");
    g.box(0.24, 0.08, 0.24, 0, 0.28, 0, "#1e293b");
    return g.build();
  })();

  const cctvBodyMesh = (() => {
    const g = new GeoBuilder();
    // بدنه دوربین بولت سفید + سایه‌بان مشکی + لنز شیشه‌ای (رو به +Z محلی)
    g.box(0.26, 0.22, 0.56, 0, 0, 0.08, "#f1f5f9");
    g.box(0.30, 0.07, 0.28, 0, 0.13, 0.26, "#1e293b"); // سایه‌بان
    g.cylinder(0.09, 0.10, 0.10, 10, 0, 0, 0.38, "#0f172a", "z"); // لنز تیره
    g.cylinder(0.06, 0.06, 0.12, 8,  0, 0, 0.39, "#38bdf8", "z"); // انعکاس شیشه لنز
    return g.build();
  })();

  const cctvLedMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.06, 0.06, 0.06, 0.09, 0.07, 0.37, "#ef4444"); // چراغ قرمز REC
    return g.build();
  })();

  // ---------- 6f. ویلای بزرگ مدرن ۲ طبقه (همکف: حال بزرگ + آشپزخانه بزرگ + پیانوی متوسط واقعی / بالا: اتاق گیمینگ RGB!) ----------
  const HOUSE = {
    x: -34.5, z: 9.5, y: 0.38,
    minX: -40.2, maxX: -31.5,
    minZ: 4.5,   maxZ: 13.8,
    // موقعیت محلی پیانوی استودیویی متوسط (کنار حال!)
    pianoX: 0.90, pianoZ: 1.95
  };

  // لایه ۱: حیاط دلباز، استخر جانبی، دیوارهای دائمی پشت (غرب) و شمال همکف + قاب در ورودی و کارتخوان
  const houseMesh = (() => {
    const g = new GeoBuilder();
    // محوطه سنگ‌فرش و چمن دلباز ویلا
    g.box(14.8, 0.18, 11.8, 0.0, 0.05, -0.2, "#475569");
    g.box(15.2, 0.08, 12.2, 0.0, 0.0,  -0.2, "#334155");
    g.box(14.4, 0.06, 1.3,  0.0, 0.15, -5.3, "#3f8c4a");
    g.box(14.4, 0.06, 1.3,  0.0, 0.15,  4.9, "#3f8c4a");
    g.box(14.2, 0.72, 0.55, 0.0, 0.50, -5.65, "#2d6a4f");
    g.box(0.55, 0.72, 10.6, -6.95, 0.50, -0.2, "#2d6a4f");
    // سنگ‌های راهروی ورودی جلو
    for (const sx of [6.0, 7.5, 9.0]) g.box(0.95, 0.10, 1.95, sx, 0.03, -1.25, "#cbd5e1");
    // پله‌های ورودی جلو (شرق، x=+2.80)
    g.box(1.25, 0.20, 2.75, 4.18, 0.18, -1.25, "#64748b");
    g.box(0.68, 0.12, 2.55, 4.82, 0.12, -1.25, "#94a3b8");

    // دیوارهای دائمی همکف (پشت غربی x=-5.40 + شمالی z=-4.60 کاملاً بسته و ضخیم!)
    g.box(0.30, 3.00, 9.10, -5.40, 1.58, -0.20, "#e2ddd5");
    g.box(0.34, 0.20, 9.16, -5.40, 0.22, -0.20, "#334155");
    g.box(8.50, 3.00, 0.30, -1.30, 1.58, -4.60, "#e2ddd5");
    g.box(8.56, 0.20, 0.34, -1.30, 0.22, -4.60, "#334155");

    // قاب فولادی ثابت ورودی شرقی (x=+2.80، دهانه z=-2.02 تا -0.48)
    g.box(0.32, 3.00, 0.16, 2.80, 1.58, -2.02, "#1e293b");
    g.box(0.32, 3.00, 0.16, 2.80, 1.58, -0.48, "#1e293b");
    g.box(0.32, 0.50, 1.70, 2.80, 2.82, -1.25, "#1e293b");
    // ریل بالا و پایین آکاردیونی بیرون در
    g.box(0.10, 0.08, 1.52, 3.00, 2.50, -1.25, "#475569");
    g.box(0.10, 0.06, 1.52, 3.00, 0.17, -1.25, "#475569");
    // کارتخوان هوشمند رمزی کنار در
    g.box(0.16, 0.40, 0.24, 3.00, 1.44, -2.26, "#0f172a");
    g.box(0.05, 0.14, 0.16, 3.09, 1.38, -2.26, "#1e293b");

    // استخر فیروزه‌ای کنار تراس شرقی-جنوبی + ۲ تخت آفتاب‌گیر روی عرشه شمالی (بدون تداخل با آب و در!)
    g.box(3.5, 0.28, 3.9, 5.55, 0.16, 2.35, "#f8fafc");
    for (const lz of [-3.95, -2.95]) {
      g.box(1.50, 0.22, 0.68, 5.10, 0.32, lz, "#f8fafc");
      g.box(0.45, 0.42, 0.66, 4.55, 0.56, lz, "#ff5e3a");
    }
    for (const lz of [-2.85, 0.35]) g.box(0.22, 1.18, 0.22, 6.20, 0.62, lz, "#1e293b");
    return g.build();
  })();

  // لایه ۱ب: دیوارهای بیرونی شرق و جنوب همکف + سایه‌بان ورودی (هنگام ورود کنار می‌روند تا بتمن و داخل ویلا کامل پیدا باشد!)
  const houseFrontWallsMesh = (() => {
    const g = new GeoBuilder();
    // سایه‌بان ورودی مدرن (فقط در نمای بیرونی نشان داده می‌شود!)
    g.box(2.30, 0.24, 3.25, 3.76, 3.02, -1.25, "#1e293b");
    g.box(0.18, 2.90, 0.18, 4.70, 1.56, -2.68, "#1e293b");
    g.box(0.18, 2.90, 0.18, 4.70, 1.56,  0.18, "#1e293b");
    // دیوار شرقی شمالِ در
    g.box(0.26, 3.00, 2.66, 2.80, 1.58, -3.35, "#2b2f38");
    g.box(0.29, 2.80, 0.38, 2.82, 1.58, -2.30, "#8b5a2b");
    // دیوار شرقی جنوبِ در (پنجره پانوراما کنار پیانو!)
    g.box(0.26, 0.86, 4.78, 2.80, 0.52,  1.88, "#e2ddd5");
    g.box(0.26, 0.58, 4.78, 2.80, 2.78,  1.88, "#e2ddd5");
    g.box(0.26, 1.64, 0.86, 2.80, 1.68, -0.08, "#e2ddd5");
    g.box(0.26, 1.64, 0.86, 2.80, 1.68,  3.82, "#e2ddd5");
    g.box(0.08, 1.60, 3.04, 2.80, 1.68,  1.88, "#1e3a5f");
    // دیوار جنوبی کامل همکف (۲ پنجره بزرگ حال و پیانو)
    g.box(8.30, 0.86, 0.26, -1.30, 0.52, 4.20, "#e2ddd5");
    g.box(8.30, 0.58, 0.26, -1.30, 2.78, 4.20, "#e2ddd5");
    g.box(1.30, 1.64, 0.26, -4.80, 1.68, 4.20, "#e2ddd5");
    g.box(1.35, 1.64, 0.26, -1.30, 1.68, 4.20, "#e2ddd5");
    g.box(1.30, 1.64, 0.26,  2.20, 1.68, 4.20, "#e2ddd5");
    g.box(2.18, 1.60, 0.08, -3.05, 1.68, 4.20, "#1e3a5f");
    g.box(2.18, 1.60, 0.08,  0.48, 1.68, 4.20, "#1e3a5f");
    // ازاره سنگی
    g.box(0.30, 0.20, 4.82, 2.80, 0.20, 1.88, "#334155");
    g.box(8.34, 0.20, 0.30, -1.30, 0.20, 4.20, "#334155");
    return g.build();
  })();

  // درب آکاردیونی فولادی کشویی
  const accPicketMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.055, 2.30, 0.055, 0, 1.32, 0, "#cbd5e1");
    g.box(0.070, 0.08, 0.070, 0, 2.44, 0, "#475569");
    g.box(0.070, 0.08, 0.070, 0, 0.22, 0, "#475569");
    return g.build();
  })();
  const accCrossMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.04, 0.045, 1.0, 0, 0, 0, "#94a3b8");
    return g.build();
  })();
  const houseDoorMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.11, 2.32, 1.30, 0, 1.32, 0.65, "#3b2820");
    g.box(0.13, 2.12, 1.12, 0, 1.32, 0.65, "#261a15");
    for (const rz of [0.35, 0.65, 0.95]) g.box(0.145, 1.85, 0.05, 0, 1.32, rz, "#64748b");
    g.box(0.20, 0.08, 0.22, 0.04, 1.24, 1.10, "#facc15");
    g.box(0.16, 0.14, 0.14, 0.02, 1.48, 0.65, "#94a3b8");
    return g.build();
  })();
  const houseReaderLedMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.07, 0.07, 0.14, 3.10, 1.56, -2.26, "#ffffff");
    return g.build();
  })();

  // لایه ۲: طبقه همکف بزرگ (۸.۲ × ۸.۸ متر): آشپزخانه بزرگ + حال بزرگ + گوشه پیانوی استودیویی متوسط + پله عریض به گیمینگ!
  const houseInteriorMesh = (() => {
    const g = new GeoBuilder();
    // کف پارکت بلوط روشن کل طبقه همکف
    g.box(8.10, 0.08, 8.70, -1.30, 0.16, -0.20, "#b08968");
    // فرش بزرگ نشیمن
    g.box(3.85, 0.04, 3.65, -2.45, 0.21, 1.55, "#f5efe6");
    g.box(3.38, 0.045, 3.18, -2.45, 0.215, 1.55, "#2a9d8f");
    // فرش گرد زیر پیانوی استودیویی کنار حال!
    g.cylinder(1.55, 1.55, 0.04, 24, HOUSE.pianoX, 0.215, HOUSE.pianoZ, "#1e293b");
    g.cylinder(1.42, 1.42, 0.045, 24, HOUSE.pianoX, 0.22, HOUSE.pianoZ, "#334155");

    // === بخش حال / نشیمن بزرگ (جنوب‌غربی) ===
    g.box(3.10, 0.38, 0.96, -2.40, 0.42, 0.20, "#1f3a3d");
    g.box(3.10, 0.50, 0.26, -2.40, 0.76, -0.16, "#264653");
    g.box(0.92, 0.38, 2.35, -3.50, 0.42, 1.38, "#1f3a3d");
    g.box(0.26, 0.50, 2.35, -3.84, 0.76, 1.38, "#264653");
    g.box(0.26, 0.38, 0.96, -0.96, 0.50, 0.20, "#264653");
    for (const [px, pc] of [[-3.15,"#ff5e3a"],[-2.35,"#facc15"],[-1.60,"#38bdf8"],[-1.08,"#a855f7"]]) {
      g.box(0.36, 0.28, 0.16, px, 0.69, 0.02, pc);
    }
    // میز جلومبلی چوب گردو + گلدان
    g.box(1.42, 0.10, 0.84, -2.15, 0.47, 1.55, "#5c3d2e");
    for (const [lx, lz] of [[-2.74,1.22],[-1.56,1.22],[-2.74,1.88],[-1.56,1.88]]) g.box(0.08, 0.26, 0.08, lx, 0.33, lz, "#1e293b");
    g.cylinder(0.10, 0.12, 0.24, 8, -2.15, 0.64, 1.55, "#f8fafc");
    // دیوار چوبی تلویزیون OLED + کنسول + ساندبار
    g.box(0.18, 2.48, 2.65, -5.18, 1.42, 1.55, "#7f5539");
    g.box(0.42, 0.46, 2.40, -4.98, 0.42, 1.55, "#3d2c2e");
    g.box(0.08, 1.24, 2.15, -5.02, 1.42, 1.55, "#0f172a");
    g.box(0.12, 0.09, 1.35, -4.98, 0.72, 1.55, "#1e293b");
    // آباژور ایستاده + گیاه زینتی بلند بین حال و پیانو
    g.cylinder(0.04, 0.06, 1.66, 6, -0.35, 1.02, 0.35, "#1e293b");
    g.cylinder(0.26, 0.32, 0.32, 8, -0.35, 1.88, 0.35, "#fef3c7");
    g.cylinder(0.24, 0.20, 0.50, 8, -0.25, 0.46, 3.25, "#d6ccc2");
    g.icosa(0.42, -0.25, 1.12, 3.25, "#2d6a4f");

    // === بخش آشپزخانه مدرن بزرگ (شمال‌غربی) با جزیره ۴ نفره! ===
    g.box(0.74, 0.92, 3.45, -4.82, 0.66, -2.65, "#1e293b");
    g.box(0.80, 0.09, 3.50, -4.82, 1.15, -2.65, "#f8fafc");
    g.box(0.52, 0.66, 2.45, -4.94, 2.22, -2.18, "#334155");
    g.box(0.86, 2.12, 0.98, -4.76, 1.26, -3.86, "#cbd5e1"); // یخچال سایدبای‌ساید استیل
    g.box(0.04, 1.88, 0.04, -4.32, 1.27, -3.86, "#64748b");
    g.box(0.56, 0.06, 0.72, -4.82, 1.20, -2.02, "#0f172a"); // اجاق گازی
    g.box(0.48, 0.44, 0.76, -4.82, 2.02, -2.02, "#94a3b8"); // هود استیل
    g.box(0.50, 0.06, 0.64, -4.82, 1.18, -3.02, "#475569"); // سینک ظرفشویی
    g.box(0.05, 0.24, 0.05, -4.98, 1.30, -3.02, "#cbd5e1");
    // کابینت شمالی تکمیلی
    g.box(2.85, 0.92, 0.72, -2.85, 0.66, -4.08, "#1e293b");
    g.box(2.90, 0.09, 0.78, -2.85, 1.15, -4.08, "#f8fafc");
    // جزیره بزرگ مرمر سفید + ۴ صندلی بار چرم نارنجی
    g.box(2.75, 0.88, 0.92, -2.55, 0.64, -2.25, "#334155");
    g.box(2.88, 0.09, 1.04, -2.55, 1.10, -2.25, "#ffffff");
    for (const bx of [-3.55, -2.88, -2.22, -1.55]) {
      g.cylinder(0.05, 0.08, 0.64, 6, bx, 0.52, -1.58, "#1e293b");
      g.cylinder(0.21, 0.21, 0.09, 8, bx, 0.84, -1.58, "#ea580c");
    }

    // === بخش پیانوی استودیویی متوسط لاکچری (کنار حال: x=0.90, z=1.95، نه زیاد بزرگ نه کوچیک!) ===
    const px = HOUSE.pianoX, pz = HOUSE.pianoZ;
    // بدنه لاکی مشکی براق (عرض ۱.۹۶ متر × عمق ۱.۱۴ متر × ارتفاع ۰.۹۸ متر)
    g.box(1.96, 0.30, 0.98, px, 0.86, pz - 0.14, "#0b0d14"); // جعبه آکوستیک اصلی
    g.box(1.96, 0.12, 0.30, px, 0.77, pz + 0.42, "#0b0d14"); // سینی کلاویه (Keybed)
    g.box(1.98, 0.022, 1.00, px, 1.015, pz - 0.14, "#eab308"); // نوار ظریف طلایی دور در پیانو
    // درِ پیانو نیمه‌باز با پایه طلایی + سیم‌های طلایی ظریف داخل!
    g.box(1.90, 0.05, 0.88, px, 1.28, pz - 0.26, "#07090f"); // درب بالایی
    g.box(1.66, 0.025, 0.68, px, 1.032, pz - 0.16, "#b45309"); // صفحه برنجی سیم‌ها
    g.cylinder(0.02, 0.02, 0.46, 6, px + 0.72, 1.15, pz - 0.06, "#fde047"); // پایه جک در
    // پایه نت موسیقی + کاغذ نت روشن
    g.box(0.84, 0.36, 0.04, px, 1.18, pz + 0.18, "#0f172a");
    g.box(0.70, 0.28, 0.05, px, 1.20, pz + 0.20, "#fef9c3");
    // ۳ پایه ضخیم لاکی با سرپایه برنجی + جعبه ۳ پدال طلایی
    for (const [lx, lz] of [[px-0.84, pz+0.26],[px+0.84, pz+0.26],[px-0.78, pz-0.52],[px+0.78, pz-0.52]]) {
      g.box(0.11, 0.56, 0.11, lx, 0.46, lz, "#0b0d14");
      g.box(0.13, 0.06, 0.13, lx, 0.22, lz, "#facc15");
    }
    g.box(0.46, 0.10, 0.16, px, 0.28, pz + 0.18, "#0b0d14");
    for (const pdx of [-0.14, 0.0, 0.14]) g.box(0.05, 0.03, 0.14, px + pdx, 0.25, pz + 0.28, "#facc15");
    // ۱۵ کلاویه سفید + ۱۰ کلاویه سیاه سه‌بعدی واقعی روی پیانو!
    for (let i = 0; i < 15; i++) {
      const kx = px - 0.84 + i * 0.12;
      g.box(0.105, 0.045, 0.24, kx, 0.85, pz + 0.44, "#f8fafc");
    }
    const sharpPos = [0,1,3,4,5,7,8,10,11,12];
    for (const si of sharpPos) {
      const kx = px - 0.78 + si * 0.12;
      g.box(0.06, 0.05, 0.14, kx, 0.885, pz + 0.39, "#020617");
    }
    // نیمکت چرم مشکی-طلایی جلوی پیانو
    g.box(1.10, 0.12, 0.44, px, 0.56, pz + 1.02, "#1c1917");
    g.box(1.12, 0.03, 0.46, px, 0.51, pz + 1.02, "#facc15");
    for (const [bx, bz] of [[px-0.46, pz+0.88],[px+0.46, pz+0.88],[px-0.46, pz+1.16],[px+0.46, pz+1.16]]) {
      g.box(0.06, 0.36, 0.06, bx, 0.36, bz, "#0b0d14");
    }

    // === راهپله چوبی معلق عریض (شمال‌شرقی به اتاق گیمینگ طبقه ۲!) ===
    for (let i = 0; i < 8; i++) {
      g.box(0.54, 0.12, 1.05, -0.35 + i * 0.40, 0.38 + i * 0.35, -3.90, "#9c663c");
    }
    return g.build();
  })();

  // نوار نورانی زنده بالای کلاویه‌های پیانو (هنگام نواختن هر نت می‌درخشد!)
  const housePianoGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.88, 0.06, 0.08, HOUSE.pianoX, 0.90, HOUSE.pianoZ + 0.30, "#ffffff");
    g.box(0.72, 0.05, 0.06, HOUSE.pianoX, 1.36, HOUSE.pianoZ + 0.21, "#fef08a");
    return g.build();
  })();

  // لایه ۲ب: طبقه دوم بزرگ = اتاق گیمینگ فوق‌شیک VIP (چوب گردو، مرمر، ۳ مانیتور، کیس RGB، لانج OLED!)
  const houseBedroomMesh = (() => {
    const g = new GeoBuilder();
    g.box(8.10, 0.12, 8.60, -1.30, 3.00, -0.20, "#4a382c");
    g.box(4.4, 0.04, 3.1, -2.15, 3.08, -1.75, "#cbd5e1");
    g.box(3.9, 0.045, 2.6, -2.15, 3.085, -1.75, "#475569");
    // دیوار مرمر و اسلت‌های چوب گردو پشت میز گیمینگ
    g.box(4.2, 2.50, 0.10, -2.45, 4.30, -4.40, "#e8e4dc");
    for (let sx = -4.95; sx <= -4.55; sx += 0.14) g.box(0.06, 2.52, 0.10, sx, 4.30, -4.39, "#8d5b34");
    for (let sx = -0.25; sx <=  0.85; sx += 0.14) g.box(0.06, 2.52, 0.10, sx, 4.30, -4.39, "#8d5b34");
    g.box(2.75, 2.50, 0.10, 1.25, 4.30, -4.40, "#f1f5f9");

    // میز معلق گیمینگ گردو و مشکی مات
    g.box(3.65, 0.09, 1.05, -2.45, 3.78, -3.72, "#1c1f26");
    g.box(3.67, 0.05, 0.10, -2.45, 3.75, -3.20, "#9c663c");
    g.box(1.05, 0.09, 1.75, -3.95, 3.78, -2.45, "#1c1f26");
    g.box(0.10, 0.72, 0.90, -4.18, 3.40, -3.72, "#e2e8f0");
    g.box(0.10, 0.72, 0.90, -0.72, 3.40, -3.72, "#e2e8f0");

    // شلف دکوری سفید + کاپ قهرمانی طلایی + بنسای
    g.box(2.40, 0.07, 0.30, -2.45, 4.92, -4.22, "#f8fafc");
    g.cylinder(0.07, 0.10, 0.20, 8, -3.25, 5.05, -4.22, "#facc15");
    g.cylinder(0.10, 0.08, 0.12, 8, -1.65, 5.01, -4.22, "#d6ccc2");
    g.icosa(0.14, -1.65, 5.18, -4.22, "#22c55e");

    // بازوی نقره‌ای + ۳ مانیتور خمیده + کیس شیشه‌ای سفید RGB
    g.cylinder(0.05, 0.06, 0.44, 8, -2.45, 4.02, -4.02, "#cbd5e1");
    g.box(1.42, 0.66, 0.05, -2.45, 4.30, -3.92, "#0f172a");
    g.box(0.86, 0.60, 0.05, -3.60, 4.30, -3.72, "#0f172a");
    g.box(0.86, 0.60, 0.05, -1.30, 4.30, -3.72, "#0f172a");
    g.box(0.40, 0.68, 0.66, -0.92, 4.14, -3.50, "#f1f5f9");
    g.box(0.42, 0.56, 0.56, -0.92, 4.14, -3.50, "#0f172a");
    g.box(1.05, 0.025, 0.36, -2.45, 3.84, -3.40, "#334155");
    g.box(0.54, 0.04, 0.17, -2.55, 3.865, -3.42, "#f8fafc");
    g.box(0.24, 0.34, 0.26, -3.98, 4.02, -3.10, "#e2e8f0");
    g.box(0.24, 0.34, 0.26, -3.98, 4.02, -2.35, "#e2e8f0");

    // صندلی گیمینگ دیزاینر سفید-مشکی-طلایی (بدون Z-fighting پشت صندلی!)
    g.box(0.72, 0.14, 0.68, -2.45, 3.55, -2.65, "#111827");
    g.box(0.68, 0.98, 0.12, -2.45, 4.08, -2.31, "#f8fafc");
    g.box(0.46, 0.82, 0.08, -2.45, 4.05, -2.40, "#111827");
    g.box(0.38, 0.14, 0.14, -2.45, 4.46, -2.42, "#facc15");
    g.cylinder(0.05, 0.05, 0.38, 8, -2.45, 3.31, -2.65, "#cbd5e1");
    g.cylinder(0.34, 0.34, 0.05, 6, -2.45, 3.12, -2.65, "#94a3b8");

    // لانج استریم شرق + مبل بوکله سفید + میز مرمر + تلویزیون OLED + کنسول سفید + صندلی استریم دوم
    g.box(2.55, 0.42, 0.96, 1.05, 3.28, -0.55, "#e5e7eb");
    g.box(2.55, 0.48, 0.24, 1.05, 3.64, -0.16, "#f8fafc");
    g.box(0.24, 0.40, 0.96, -0.12, 3.46, -0.55, "#d1d5db");
    g.box(0.24, 0.40, 0.96,  2.22, 3.46, -0.55, "#d1d5db");
    g.box(0.36, 0.28, 0.16, 0.48, 3.62, -0.36, "#f59e0b");
    g.box(0.36, 0.28, 0.16, 1.62, 3.62, -0.36, "#0f172a");
    g.box(1.52, 0.09, 0.72, 1.05, 3.38, -1.78, "#f8fafc");
    g.box(1.95, 0.36, 0.44, 1.25, 3.28, -4.10, "#8d5b34");
    g.box(0.18, 0.56, 0.30, 0.55, 3.72, -4.10, "#f8fafc");
    g.box(2.18, 1.22, 0.06, 1.25, 4.44, -4.32, "#0f172a");
    return g.build();
  })();

  // نورپردازی RGB قابل تعویض (۹ پنل شش‌ضلعی نانولیف + کوو سقف + ۳ فن کیس + مانیتورها + میز + هاله OLED!)
  const houseGamingRgbMesh = (() => {
    const g = new GeoBuilder();
    g.box(8.0, 0.08, 0.08, -1.30, 5.50, -4.36, "#ffffff");
    g.box(0.08, 0.08, 8.2, -5.22, 5.50, -0.20, "#ffffff");
    g.box(8.0, 0.07, 0.07, -1.30, 3.16, -4.36, "#ffffff");
    for (const [hx, hy] of [[-3.45,5.24],[-2.95,5.34],[-2.45,5.24],[-1.95,5.34],[-1.45,5.24],[-3.20,4.68],[-2.70,4.68],[-2.20,4.68],[-1.70,4.68]]) {
      g.box(0.36, 0.24, 0.06, hx, hy, -4.32, "#ffffff");
    }
    g.box(1.30, 0.52, 0.04, -2.45, 4.30, -3.86, "#ffffff");
    g.box(0.76, 0.48, 0.04, -3.60, 4.30, -3.66, "#ffffff");
    g.box(0.76, 0.48, 0.04, -1.30, 4.30, -3.66, "#ffffff");
    for (const fy of [3.96, 4.14, 4.32]) g.cylinder(0.08, 0.08, 0.06, 10, -1.14, fy, -3.50, "#ffffff", "x");
    g.box(3.50, 0.055, 0.07, -2.45, 3.72, -3.18, "#ffffff");
    g.box(2.36, 1.34, 0.05,  1.25, 4.44, -4.36, "#ffffff");
    g.box(0.11, 1.80, 0.11,  2.35, 3.98, -4.02, "#ffffff");
    return g.build();
  })();

  // لایه ۳: دیوارهای دائمی طبقه دوم + تراس شیشه‌ای جلو
  const houseUpperMesh = (() => {
    const g = new GeoBuilder();
    g.box(8.50, 2.78, 0.30, -1.30, 4.36, -4.60, "#dfd8ce");
    g.box(0.30, 2.78, 8.80, -5.40, 4.36, -0.20, "#dfd8ce");
    g.box(8.10, 0.20, 1.85, -1.30, 3.04, 4.95, "#e2e8f0");
    g.box(7.90, 0.72, 0.08, -1.30, 3.50, 5.80, "#7dd3fc");
    g.box(8.00, 0.09, 0.12, -1.30, 3.88, 5.80, "#8b5a2b");
    g.box(0.08, 0.72, 1.8, -5.25, 3.50, 4.95, "#7dd3fc");
    g.box(0.08, 0.72, 1.8,  2.65, 3.50, 4.95, "#7dd3fc");
    return g.build();
  })();

  const houseUpperFrontMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.26, 0.90, 8.70, 2.80, 3.44, -0.20, "#dfd8ce");
    g.box(0.26, 0.56, 8.70, 2.80, 5.46, -0.20, "#1e293b");
    g.box(0.26, 1.40, 1.65, 2.80, 4.50, -3.72, "#dfd8ce");
    g.box(0.26, 1.40, 1.65, 2.80, 4.50,  3.32, "#dfd8ce");
    g.box(8.40, 0.90, 0.26, -1.30, 3.44, 4.20, "#dfd8ce");
    g.box(8.40, 0.56, 0.26, -1.30, 5.46, 4.20, "#1e293b");
    g.box(1.65, 1.40, 0.26, -4.55, 4.50, 4.20, "#dfd8ce");
    g.box(1.65, 1.40, 0.26,  1.95, 4.50, 4.20, "#dfd8ce");
    return g.build();
  })();
  const houseGamingGlassMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.06, 1.38, 5.38,  2.80, 4.50, -0.20, "#ffffff");
    g.box(4.86, 1.38, 0.06, -1.30, 4.50,  4.20, "#ffffff");
    return g.build();
  })();

  const houseRoofMesh = (() => {
    const g = new GeoBuilder();
    g.box(8.8, 0.34, 9.2, -1.30, 5.82, -0.20, "#1f2937");
    g.box(8.92, 0.14, 9.35, -1.30, 6.02, -0.20, "#334155");
    for (let px = -4.8; px <= 2.2; px += 1.0) g.box(0.16, 0.16, 7.6, px, 6.32, -0.20, "#9c663c");
    g.box(7.8, 0.14, 0.18, -1.30, 6.26, -4.0, "#6b4423");
    g.box(7.8, 0.14, 0.18, -1.30, 6.26,  3.6, "#6b4423");
    g.box(2.0, 0.42, 0.72, -3.4, 6.24, 3.85, "#475569");
    g.box(1.6, 0.36, 0.52, -3.4, 6.52, 3.85, "#40916c");
    return g.build();
  })();

  const houseGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.06, 1.04, 1.92, -4.96, 1.42, 1.55, "#38bdf8"); // صفحه تلویزیون حال
    g.cylinder(0.20, 0.25, 0.24, 8, -0.35, 1.88, 0.35, "#fff3b0"); // آباژور
    g.box(0.26, 0.24, 0.26, 6.20, 1.24, -2.85, "#fff8d6");
    g.box(0.26, 0.24, 0.26, 6.20, 1.24,  0.35, "#fff8d6");
    g.box(0.18, 0.05, 2.38, -4.74, 1.88, -2.18, "#fef08a"); // نور زیر کابینت
    return g.build();
  })();

  const housePoolMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.95, 0.08, 3.35, 5.55, 0.27, 2.35, "#06b6d4");
    g.box(2.45, 0.09, 0.22, 5.55, 0.28, 1.35, "#a5f3fc");
    return g.build();
  })();

  // ---------- 6g. پمپ بنزین ۲ خطه با سایه‌بان قرمز-زرد و تابلوی بلند ----------
  const GAS = {
    x: 22.0, z: 3.5,
    y: 0.20, deckY: 0.26,
    halfW: 4.8, halfL: 3.9
  };

  // ---------- 6h. کافه و سوپرمارکت ۱۱۰، کارواش اتوماتیک، تیونینگ‌شاپ، چراغ‌برق و آدمک ----------
  const CAFE = { x: 22.0, z: -10.5, y: 0.20, deckY: 0.25, halfW: 4.5, halfL: 3.1 };
  const CARWASH = { x: 11.0, z: 17.5, y: 0.19, deckY: 0.25, halfW: 4.4, halfL: 2.6 };
  const TUNING = { x: -1.0, z: -23.5, y: 0.22, deckY: 0.27, halfW: 4.8, halfL: 3.4 };

  // مغازه بزرگ پیچ و مهره: بازرگانی محسن جعفری (قفسه‌های صنعتی، جعبه پیچ/مهره، پیشخوان و میز مدیریت!)
  const cafeMesh = (() => {
    const g = new GeoBuilder();
    // کف سرامیک طوسی-روشن بزرگ مغازه + حاشیه بتنی
    g.box(9.2, 0.14, 6.4, 0.0, -0.02, 0, "#334155");
    g.box(8.8, 0.08, 6.0, 0.0, 0.08, 0, "#cbd5e1");
    // دیوارهای بزرگ پشت (شرق)، شمال و جنوب (سمت غرب کاملاً باز/شیشه‌ای برای دیدن و ورود!)
    g.box(0.28, 3.65, 6.10,  4.35, 1.90,  0.00, "#e2e8f0");
    g.box(9.00, 3.65, 0.28,  0.00, 1.90, -2.98, "#e2e8f0");
    g.box(9.00, 3.65, 0.28,  0.00, 1.90,  2.98, "#e2e8f0");
    // ازاره تیره فولادی پایین دیوارها
    g.box(0.32, 0.36, 6.16,  4.35, 0.26,  0.00, "#1e293b");
    g.box(9.06, 0.36, 0.32,  0.00, 0.26, -2.98, "#1e293b");
    g.box(9.06, 0.36, 0.32,  0.00, 0.26,  2.98, "#1e293b");
    // ستون‌های ورودی جلو (غرب)
    g.box(0.32, 3.65, 0.32, -4.35, 1.90, -2.94, "#0f172a");
    g.box(0.32, 3.65, 0.32, -4.35, 1.90,  2.94, "#0f172a");
    g.box(0.32, 0.34, 6.20, -4.35, 3.60,  0.00, "#0f172a");

    // ۴ قفسه صنعتی بلند پر از سبدها و جعبه‌های پیچ، مهره، واشر و رول‌بولت!
    const binCols = ["#2563eb", "#dc2626", "#facc15", "#64748b", "#0ea5e9", "#f97316"];
    const rackSpots = [
      [-2.2, -2.32, 2.8], [0.85, -2.32, 2.8], // ردیف شمالی
      [-2.2,  2.32, 2.8],                     // ردیف جنوبی
      [ 3.72, -1.45, 0.9]                     // قفسه دیواری پشت
    ];
    for (const [rx, rz, rw] of rackSpots) {
      const isWall = rw < 1.5;
      const dx = isWall ? 0.68 : rw;
      const dz = isWall ? 2.45 : 0.72;
      g.box(dx, 2.45, dz, rx, 1.32, rz, "#1e293b");
      for (const ly of [0.55, 1.15, 1.75, 2.30]) {
        if (isWall) {
          for (let j = -1; j <= 1; j++) {
            g.box(0.56, 0.34, 0.62, rx - 0.10, ly, rz + j * 0.72, binCols[(j + 4 + Math.round(ly * 3)) % binCols.length]);
          }
        } else {
          for (let j = -1; j <= 1; j++) {
            g.box(0.76, 0.34, 0.56, rx + j * 0.86, ly, rz + (rz < 0 ? 0.10 : -0.10), binCols[(j + 5 + Math.round(ly * 3)) % binCols.length]);
          }
        }
      }
    }
    // پالت و کارتن‌های پیچ و مهره عمده در کف مغازه
    g.box(1.10, 0.14, 0.90, -0.55, 0.18, -0.95, "#92400e");
    g.box(0.46, 0.42, 0.42, -0.78, 0.46, -0.95, "#d6a46c");
    g.box(0.46, 0.42, 0.42, -0.28, 0.46, -0.95, "#c28e54");

    // پیشخوان فروش و تحویل پیچ و مهره (سمت غرب-جنوب) + فروشنده
    g.box(1.15, 1.00, 2.65, -2.55, 0.60, 0.40, "#1e293b");
    g.box(1.26, 0.09, 2.78, -2.55, 1.12, 0.40, "#facc15");
    // نمونه پیچ و مهره‌های بزرگ روی پیشخوان
    g.cylinder(0.14, 0.14, 0.24, 6, -2.55, 1.28, -0.35, "#94a3b8");
    g.cylinder(0.18, 0.18, 0.12, 6, -2.55, 1.23,  0.15, "#facc15");
    g.cylinder(0.11, 0.11, 0.36, 8, -2.55, 1.34,  0.65, "#cbd5e1");
    // فروشنده پشت پیشخوان
    g.cylinder(0.22, 0.24, 0.78, 8, -1.65, 0.95, 0.40, "#0284c7");
    g.icosa(0.20, -1.65, 1.60, 0.40, "#f1c27d");

    // --- دفتر و میز مدیریت بزرگ (گوشه شرق-جنوب داخل مغازه!) ---
    g.box(3.4, 0.03, 2.6, 2.25, 0.135, 1.45, "#7f1d1d"); // فرش اداری مدیریت
    g.box(2.05, 0.78, 0.88, 2.25, 0.52, 1.35, "#5c3d2e"); // میز مدیریت چوب گردو
    g.box(2.14, 0.07, 0.96, 2.25, 0.94, 1.35, "#3b2820"); // صفحه میز
    g.box(0.88, 0.78, 1.35, 3.35, 0.52, 1.98, "#5c3d2e"); // ال‌ساید میز مدیریت
    g.box(0.56, 0.38, 0.05, 2.25, 1.22, 1.56, "#0f172a"); // مانیتور روی میز
    g.box(0.42, 0.06, 0.30, 1.65, 1.00, 1.28, "#f8fafc"); // دفتر فاکتور
    g.cylinder(0.08, 0.12, 0.32, 8, 2.95, 1.12, 1.18, "#facc15"); // چراغ مطالعه برنجی
    // صندلی چرمی مدیریت (پشت میز)
    g.box(0.64, 0.14, 0.62, 2.25, 0.58, 2.22, "#0f172a");
    g.box(0.62, 0.86, 0.14, 2.25, 1.04, 2.50, "#1e293b");
    // ۲ صندلی مهمان جلوی میز مدیریت
    for (const gx of [1.75, 2.75]) {
      g.box(0.46, 0.10, 0.46, gx, 0.52, 0.52, "#334155");
      g.box(0.46, 0.44, 0.10, gx, 0.78, 0.32, "#1e293b");
    }
    return g.build();
  })();
  const cafeRoofMesh = (() => {
    const g = new GeoBuilder();
    g.box(9.35, 0.34, 6.50, 0.0, 3.84, 0, "#0f172a");
    g.box(9.50, 0.14, 6.65, 0.0, 4.06, 0, "#facc15");
    // قاب تابلوی بزرگ «بازرگانی محسن جعفری» بالای مغازه (در نمای جلو رو به جاده!)
    g.box(0.32, 1.55, 6.40, -4.45, 4.92, 0, "#0f172a");
    g.box(0.36, 0.14, 6.56, -4.45, 5.72, 0, "#facc15");
    // مجسمه سه‌بعدی پیچ و مهره غول‌پیکر طلایی بالای سردر
    g.cylinder(0.44, 0.44, 0.24, 6, -4.45, 6.08, -2.55, "#facc15", "x");
    g.cylinder(0.44, 0.44, 0.24, 6, -4.45, 6.08,  2.55, "#facc15", "x");
    // پایه چراغ آژیر قرمز روی گوشه شمالی سردر
    g.cylinder(0.20, 0.26, 0.22, 10, -4.38, 4.24, -2.95, "#334155");
    return g.build();
  })();
  // قاب و جعبه رول کرکره برقی صنعتی + ریل‌های فولادی + کارتخوان رمزی بازرگانی محسن جعفری
  const cafeShutterDrumMesh = (() => {
    const g = new GeoBuilder();
    // محفظه گردان بالای در ورودی (غرب)
    g.box(0.56, 0.42, 5.96, -4.35, 3.55, 0.0, "#1e293b");
    g.box(0.60, 0.08, 6.04, -4.35, 3.74, 0.0, "#facc15");
    g.cylinder(0.18, 0.18, 5.76, 10, -4.35, 3.52, 0.0, "#475569", "z");
    // ۲ ریل عمودی فولادی چپ و راست
    g.box(0.20, 3.38, 0.16, -4.35, 1.74, -2.80, "#334155");
    g.box(0.20, 3.38, 0.16, -4.35, 1.74,  2.80, "#334155");
    // صفحه‌کلید امنیتی صنعتی کنار ستون جنوبی
    g.box(0.18, 0.38, 0.28, -4.52, 1.48, 2.94, "#0f172a");
    g.box(0.06, 0.12, 0.18, -4.60, 1.54, 2.94, "#38bdf8");
    g.box(0.06, 0.10, 0.18, -4.60, 1.38, 2.94, "#facc15");
    return g.build();
  })();
  // تیغه‌های کرکره برقی صنعتی بازرگانی (مقیاس Y محلی از 0 تا 1 — نوار خطر زرد و مشکی پایین!)
  const cafeShutterMesh = (() => {
    const g = new GeoBuilder();
    const slats = 12;
    for (let i = 0; i < slats; i++) {
      const yMid = (i + 0.5) / slats;
      const isBottom = i === 0;
      const isHazard = i === 1;
      const isSight = i === 7;
      const col = isBottom ? "#0f172a" : (isHazard ? "#facc15" : (i % 2 === 0 ? "#475569" : "#334155"));
      g.box(0.13, 0.068, 5.56, 0, yMid, 0, col);
      g.box(0.16, 0.015, 5.58, 0, yMid - 0.036, 0, isBottom ? "#facc15" : "#94a3b8");
      if (isSight) {
        for (const sz of [-1.45, 0.0, 1.45]) {
          g.box(0.17, 0.044, 0.85, 0, yMid, sz, "#0ea5e9");
        }
      }
    }
    // دستگیره و قفل سنگین فولادی پایین کرکره
    g.box(0.20, 0.042, 0.56, -0.04, 0.055, 0, "#facc15");
    return g.build();
  })();
  const cafeShutterLedMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.08, 0.09, 0.09, -4.60, 1.66, 2.94, "#ffffff");
    return g.build();
  })();
  const cafeBeaconMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(0.24, -4.38, 4.48, -2.95, "#ef4444");
    return g.build();
  })();
  const cafeLampMesh = (() => {
    const g = new GeoBuilder();
    // چراغ‌های مهتابی سقفی مغازه + صفحه روشن مانیتور مدیریت
    for (const lz of [-1.45, 0.0, 1.45]) g.box(6.2, 0.08, 0.22, 0.4, 3.45, lz, "#fef9c3");
    g.box(0.48, 0.30, 0.05, 2.25, 1.22, 1.53, "#38bdf8");
    return g.build();
  })();

  // ---------- 6j. سالن اختصاصی بولینگ VIP (۳ لاین نورانی + ۳۰ پین + مجسمه پین و توپ طلایی روی سقف!) ----------
  const BOWL = { x: -16.5, z: -29.5, y: 0.24, deckY: 0.29, halfW: 6.4, halfL: 4.5 };

  const bowlMesh = (() => {
    const g = new GeoBuilder();
    g.box(13.2, 0.16, 9.4, 0, -0.01, 0, "#090d16");
    g.box(13.4, 0.06, 9.6, 0, -0.06, 0, "#1e293b");
    g.box(13.2, 0.05, 0.20, 0, 0.10, 4.65, "#facc15");
    g.box(12.6, 0.08, 8.8, 0, 0.08, 0, "#1f2937");
    g.box(3.2, 0.04, 2.5, 0, 0.13, 4.95, "#b91c1c");
    g.box(3.4, 0.03, 0.14, 0, 0.14, 6.18, "#facc15");
    // دیوارهای پشت و کناری (تیره و طلایی)
    g.box(12.8, 3.70, 0.30, 0, 1.92, -4.25, "#0f172a");
    g.box(0.30, 3.70, 8.80, -6.25, 1.92, 0, "#111827");
    g.box(0.30, 3.70, 8.80,  6.25, 1.92, 0, "#111827");
    for (const px of [-5.95, -2.25, 2.25, 5.95]) {
      g.box(0.46, 3.65, 0.46, px, 1.90, 4.18, "#0f172a");
      g.box(0.54, 0.18, 0.54, px, 3.65, 4.18, "#facc15");
      g.box(0.54, 0.18, 0.54, px, 0.22, 4.18, "#38bdf8");
    }
    // ۳ لاین بولینگ چوب افرا با گاتر تیره، خط فاول قرمز، هود پین‌گذار اتوماتیک و ۱۰ پین در هر لاین!
    for (const lx of [-3.75, 0.0, 3.75]) {
      g.box(1.92, 0.10, 6.40, lx, 0.17, -0.55, "#d6a46c");
      g.box(0.22, 0.08, 6.40, lx - 1.06, 0.15, -0.55, "#090d16");
      g.box(0.22, 0.08, 6.40, lx + 1.06, 0.15, -0.55, "#090d16");
      g.box(1.92, 0.02, 0.12, lx, 0.225, 2.30, "#dc2626");
      g.box(2.38, 1.35, 0.90, lx, 1.25, -3.72, "#1e293b");
      g.box(2.40, 0.14, 0.94, lx, 1.92, -3.72, "#facc15");
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col <= row; col++) {
          const px = lx + (col - row * 0.5) * 0.34;
          const pz = -2.42 - row * 0.27;
          g.cylinder(0.06, 0.085, 0.46, 8, px, 0.45, pz, "#f8fafc");
          g.cylinder(0.068, 0.068, 0.07, 8, px, 0.57, pz, "#dc2626");
        }
      }
    }
    // ۲ دستگاه بازگشت توپ بین لاین‌ها با توپ‌های رنگی
    const ballCols = ["#ef4444", "#38bdf8", "#facc15", "#a855f7"];
    let bi = 0;
    for (const rx of [-1.88, 1.88]) {
      g.box(0.46, 0.56, 1.05, rx, 0.44, 2.35, "#0f172a");
      g.box(0.50, 0.06, 1.08, rx, 0.72, 2.35, "#38bdf8");
      for (const bz of [2.05, 2.40]) {
        g.icosa(0.16, rx, 0.88, bz, ballCols[bi++ % ballCols.length]);
      }
    }
    // اسکوربورد دیجیتال عریض + کاناپه‌های لانج VIP دو طرف ورودی
    g.box(10.6, 1.05, 0.16, 0, 2.85, -3.98, "#020617");
    for (const sx of [-4.4, 4.4]) {
      g.box(2.8, 0.42, 0.72, sx, 0.34, 3.35, "#1e3a8a");
      g.box(2.8, 0.48, 0.18, sx, 0.64, 3.68, "#0f172a");
    }
    return g.build();
  })();
  const bowlRoofMesh = (() => {
    const g = new GeoBuilder();
    g.box(13.0, 0.36, 9.1, 0, 3.92, 0, "#090d16");
    g.box(13.2, 0.16, 9.3, 0, 4.16, 0, "#facc15");
    g.box(9.4, 0.48, 5.4, 0, 4.46, 0, "#0f172a");
    g.box(7.8, 0.12, 3.8, 0, 4.74, 0, "#38bdf8");
    g.box(7.2, 1.50, 0.30, 0, 5.00, 4.38, "#020617");
    // مجسمه غول‌پیکر پین بولینگ سفید و توپ طلایی روی بام!
    g.cylinder(0.32, 0.56, 1.65, 10, -4.65, 5.20, 3.45, "#f8fafc");
    g.cylinder(0.46, 0.46, 0.22, 10, -4.65, 5.55, 3.45, "#dc2626");
    g.icosa(0.42, -4.65, 6.18, 3.45, "#f8fafc");
    g.icosa(0.76,  4.65, 5.10, 3.45, "#facc15");
    return g.build();
  })();
  const bowlGlowMesh = (() => {
    const g = new GeoBuilder();
    for (const lx of [-3.75, 0.0, 3.75]) {
      g.box(0.06, 0.05, 6.40, lx - 0.96, 0.23, -0.55, "#ffffff");
      g.box(0.06, 0.05, 6.40, lx + 0.96, 0.23, -0.55, "#ffffff");
    }
    g.box(10.0, 0.72, 0.06, 0, 2.85, -3.86, "#ffffff");
    g.box(12.4, 0.08, 0.10, 0, 3.68, 4.46, "#ffffff");
    return g.build();
  })();
  const bowlBallMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(0.18, 0, 0.38, 0, "#38bdf8");
    return g.build();
  })();
  // کرکره برقی مدرن و راهراه سالن اختصاصی بولینگ VIP!
  const bowlShutterDrumMesh = (() => {
    const g = new GeoBuilder();
    g.box(12.2, 0.48, 0.56, 0, 3.68, 4.26, "#0f172a");
    g.box(12.4, 0.10, 0.62, 0, 3.44, 4.26, "#facc15");
    // ریل‌های جانبی کرکره
    g.box(0.22, 3.55, 0.28, -5.85, 1.82, 4.22, "#334155");
    g.box(0.22, 3.55, 0.28,  5.85, 1.82, 4.22, "#334155");
    return g.build();
  })();
  const bowlShutterMesh = (() => {
    const g = new GeoBuilder();
    // تیغه‌های افقی فولادی/طلایی کرکره (مقیاس Y هنگام بالا رفتن جمع می‌شود!)
    for (let i = 0; i < 12; i++) {
      const yy = (i + 0.5) / 12;
      g.box(11.6, 0.072, 0.16, 0, yy, 0, i % 2 === 0 ? "#475569" : "#334155");
    }
    g.box(11.7, 0.06, 0.22, 0, 0.03, 0, "#facc15"); // نوار طلایی هشدار پایین کرکره
    return g.build();
  })();

  // ---------- 6k. ابرکشتی ۲ طبقه لاکچری میلیاردری (قابل سوار شدن و حرکت روی دریا!) ----------
  const YACHT = { x: -4.0, z: 49.0, dockX: -4.0, dockZ: 49.0, heading: 0, speed: 0, y: SEA_Y, halfW: 12.0, halfL: 4.0, deckY: 0.72 };

  const yachtGangwayMesh = (() => {
    const g = new GeoBuilder();
    g.box(3.1, 0.22, 8.0, 0, 0.50, 0, "#f8fafc");
    g.box(2.0, 0.04, 8.1, 0, 0.63, 0, "#b91c1c");
    for (const sx of [-1.42, 1.42]) {
      g.box(0.12, 0.95, 8.0, sx, 1.02, 0, "#facc15");
      for (const bz of [-3.6, -1.2, 1.2, 3.6]) {
        g.cylinder(0.14, 0.14, 1.28, 8, sx, 0.58, bz, "#334155");
        g.icosa(0.13, sx, 1.56, bz, "#fef08a");
      }
    }
    return g.build();
  })();

  const yachtHullMesh = (() => {
    const g = new GeoBuilder();
    // === بدنه باشکوه سرمه‌ای سلطنتی + خط طلایی درخشان + عرشه چوب ساج (بدون ظاهر سفید یکدست!) ===
    g.box(21.0, 0.88, 7.6, -0.4, 0.08, 0, "#0b1f3a");       // بدنه اصلی سرمه‌ای سلطنتی
    g.box(21.6, 0.18, 7.82, -0.2, 0.56, 0, "#facc15");      // نوار طلایی براق
    g.box(21.4, 0.44, 7.52, -0.2, 0.84, 0, "#102a4e");      // لبه سرمه‌ای-متالیک عرشه
    g.box(21.6, 0.09, 7.72, -0.2, 1.08, 0, "#d97706");      // زه طلایی شامپاینی
    // دماغه تیز ۴ پله‌ای لوکس (Bow) به سمت شرق با لنگر طلایی!
    g.box(2.9, 1.12, 5.6, 11.4, 0.58, 0, "#0b1f3a");
    g.box(2.95, 0.16, 5.72, 11.4, 0.96, 0, "#facc15");
    g.box(2.3, 1.05, 3.4, 13.0, 0.66, 0, "#0f294a");
    g.box(1.5, 0.96, 1.6, 14.3, 0.72, 0, "#facc15");
    g.box(1.0, 0.55, 0.55, 15.1, 0.82, 0, "#fef08a");       // نوک طلایی دماغه!
    // سکوی شنای عقب (غرب) چوب ساج و پله‌های دریایی طلایی
    g.box(3.1, 0.28, 6.8, -11.6, 0.34, 0, "#7c4a21");
    g.box(2.5, 0.09, 6.2, -11.4, 0.50, 0, "#c58d52");
    g.box(20.0, 0.12, 7.0, 0.0, 1.08, 0, "#9a6332");        // کف عرشه ساج گرم
    // جکوزی فیروزه‌ای شیشه‌ای + هلی‌پد H روی دماغه جلو!
    g.box(3.5, 0.58, 3.5, 8.6, 1.38, 0, "#0f172a");
    g.box(3.6, 0.08, 3.6, 8.6, 1.66, 0, "#facc15");
    g.box(2.9, 0.20, 2.9, 8.6, 1.62, 0, "#06b6d4");
    g.cylinder(1.62, 1.62, 0.12, 16, 11.3, 1.18, 0, "#1e293b");
    g.cylinder(1.38, 1.38, 0.14, 16, 11.3, 1.19, 0, "#facc15");
    g.cylinder(1.22, 1.22, 0.15, 16, 11.3, 1.19, 0, "#0f172a");
    g.box(0.24, 0.05, 1.18, 10.90, 1.28, 0, "#fef08a");
    g.box(0.24, 0.05, 1.18, 11.70, 1.28, 0, "#fef08a");
    g.box(0.90, 0.05, 0.24, 11.30, 1.28, 0, "#fef08a");
    // ستون‌های طلایی و نرده باز (تا داخل هر دو طبقه از ۳۶۰° کاملاً معلوم باشد!)
    for (const sx of [-7.1, -3.5, 0.0, 3.2, 6.4]) {
      for (const sz of [-3.05, 3.05]) {
        g.cylinder(0.11, 0.13, 2.52, 8, sx, 2.38, sz, "#facc15");
      }
    }
    // چراغ‌های ناوبری کشتی: چپ (پورت) قرمز، راست (استاربورد) سبز!
    g.icosa(0.22, 10.2, 1.55, -3.35, "#ef4444");
    g.icosa(0.22, 10.2, 1.55,  3.35, "#22c55e");

    // === طبقه ۱ کامل (فضای باز شیشه‌ای!): خزانه بزرگ دلار، شمش طلا، الماس و ۶ ساعت الماسی-طلایی! ===
    g.box(13.8, 0.10, 5.8, -0.4, 1.16, 0, "#0b1220"); // کف ابسیدین خزانه
    g.box(13.8, 0.45, 0.20, -0.4, 1.42, 2.86, "#0f172a"); // لبه کوتاه شیشه‌خور جنوبی
    g.box(13.8, 0.45, 0.20, -0.4, 1.42, -2.86, "#0f172a"); // لبه کوتاه شیشه‌خور شمالی
    // در دایره‌ای غول‌پیکر گاوصندوق طلایی باز شده در ورودی خزانه!
    g.cylinder(1.12, 1.12, 0.26, 16, -6.55, 2.24, -2.95, "#facc15", "z");
    g.cylinder(0.78, 0.78, 0.30, 14, -6.55, 2.24, -2.95, "#1e293b", "z");
    g.box(0.88, 0.14, 0.36, -6.55, 2.24, -2.95, "#facc15");

    // ۶ ویترین مخملی ساعت‌های الماسی و طلایی
    for (let wi = 0; wi < 6; wi++) {
      const wx = -5.0 + wi * 1.96;
      g.box(0.88, 1.08, 0.88, wx, 1.72, 1.75, "#111827");
      g.box(0.94, 0.09, 0.94, wx, 2.30, 1.75, "#facc15");
      g.box(0.66, 0.14, 0.66, wx, 2.40, 1.75, "#065f46");
      g.cylinder(0.28, 0.28, 0.15, 14, wx, 2.62, 1.75, "#facc15", "z");
      g.cylinder(0.19, 0.19, 0.19, 12, wx, 2.62, 1.75, "#38bdf8", "z");
    }
    // ۲ میز مرمر پر از پشته‌های دلار سبز $100 در غرب و مرکز طبقه ۱!
    for (const tx of [-4.4, -0.4]) {
      g.box(3.3, 0.82, 1.65, tx, 1.56, -0.85, "#1e293b");
      g.box(3.48, 0.10, 1.78, tx, 2.00, -0.85, "#facc15");
      for (let dx = 0; dx < 5; dx++) {
        for (let dz = 0; dz < 2; dz++) {
          const sx = tx - 1.25 + dx * 0.62;
          const sz = -1.25 + dz * 0.62;
          const sh = 0.34 + ((dx + dz) % 3) * 0.20;
          g.box(0.44, sh, 0.30, sx, 2.06 + sh * 0.5, sz, "#16a34a");
          g.box(0.12, sh + 0.02, 0.32, sx, 2.06 + sh * 0.5, sz, "#fef08a");
        }
      }
    }
    // هرم بزرگ شمش‌های طلا ۲۴ عیار در سمت شرق طبقه ۱!
    g.box(3.6, 0.82, 1.65, 3.85, 1.56, -0.85, "#1e293b");
    g.box(3.78, 0.10, 1.78, 3.85, 2.00, -0.85, "#facc15");
    for (let gy = 0; gy < 4; gy++) {
      const cnt = 4 - gy;
      for (let gx = 0; gx < cnt; gx++) {
        g.box(0.46, 0.20, 0.76, 2.85 + (gx + gy * 0.5) * 0.52, 2.16 + gy * 0.21, -0.85, "#facc15");
      }
    }
    // ۳ پایه مرمر با کریستال‌های بزرگ الماس فیروزه‌ای درخشان
    for (const dx of [-2.4, 1.6, 5.2]) {
      g.cylinder(0.32, 0.36, 0.96, 10, dx, 1.66, 0.45, "#1e293b");
      g.icosa(0.40, dx, 2.52, 0.45, "#38bdf8");
    }
    // پالت بزرگ کف پر از دلار سبز!
    for (let py = 0; py < 4; py++) {
      g.box(1.25, 0.26, 0.86, -6.2, 1.32 + py * 0.27, -0.95, py % 2 === 0 ? "#16a34a" : "#22c55e");
      g.box(0.24, 0.28, 0.88, -6.2, 1.32 + py * 0.27, -0.95, "#fef08a");
    }
    // پلکان طلایی عریض از طبقه ۱ به طبقه ۲ در عرشه عقب!
    for (let s = 0; s < 8; s++) {
      g.box(1.70, 0.15, 0.46, -9.2, 1.32 + s * 0.31, -2.0 + s * 0.38, s % 2 === 0 ? "#facc15" : "#d97706");
    }
    return g.build();
  })();

  // === طبقه ۲ کامل (باز و شیشه‌خور از همه جهت!): اتاق خواب مستر + سینما + پیانو + بار شامپاین! ===
  const yachtDeck2Mesh = (() => {
    const g = new GeoBuilder();
    g.box(14.8, 0.24, 6.4, -0.4, 3.68, 0, "#0f294a");      // عرشه طبقه ۲ سرمه‌ای-متالیک
    g.box(15.1, 0.12, 6.65, -0.4, 3.82, 0, "#facc15");     // کمربند طلایی طبقه ۲
    g.box(13.8, 0.08, 5.6, -0.4, 3.88, 0, "#a16634");      // کف پارکت ساج لوکس طبقه ۲
    // ستون‌های طلایی طبقه ۲ (بدون دیوار بسته تا همه وسایل لاکچری از بیرون دیده شوند!)
    for (const sx of [-7.1, -3.5, 0.0, 3.2, 6.4]) {
      for (const sz of [-2.78, 2.78]) {
        g.cylinder(0.10, 0.12, 2.24, 8, sx, 5.02, sz, "#facc15");
      }
    }
    g.box(14.2, 0.10, 0.10, -0.4, 4.72, -2.82, "#38bdf8"); // نرده شیشه‌ای آبی شمال
    g.box(14.2, 0.10, 0.10, -0.4, 4.72,  2.82, "#38bdf8"); // نرده شیشه‌ای آبی جنوب

    // ۱) اتاق خواب مستر سلطنتی (غرب طبقه ۲)
    g.box(4.6, 0.05, 4.2, -4.35, 3.94, 0.15, "#065f46");   // فرش ابریشمی زمردی
    g.box(3.05, 0.26, 2.65, -4.85, 4.02, 0.35, "#4a2511");
    g.box(2.95, 0.56, 2.55, -4.85, 4.24, 0.35, "#fef3c7"); // تشک کرم سلطنتی
    g.box(0.28, 1.58, 2.98, -6.36, 4.64, 0.35, "#facc15"); // تاج تخت طلایی
    g.box(1.22, 0.10, 2.60, -3.95, 4.54, 0.35, "#9f1239"); // شال زرشکی مخمل
    g.box(0.50, 0.24, 0.74, -5.88, 4.60, -0.32, "#facc15");
    g.box(0.50, 0.24, 0.74, -5.88, 4.60,  1.02, "#facc15");
    for (const nz of [-1.42, 2.08]) {
      g.box(0.68, 0.62, 0.68, -5.92, 4.22, nz, "#1e293b");
      g.cylinder(0.16, 0.24, 0.40, 8, -5.92, 4.74, nz, "#fde047");
    }

    // ۲) سالن سینمای VIP + مبل چرم کرم + تلویزیون ۱۰۰ اینچ OLED (مرکز طبقه ۲)
    g.box(3.2, 0.46, 0.94, 0.75, 4.16, 1.85, "#be123c");   // مبل مخمل زرشکی VIP!
    g.box(3.2, 0.54, 0.22, 0.75, 4.58, 2.24, "#881337");
    g.box(0.92, 0.46, 2.05, -0.82, 4.16, 1.25, "#be123c");
    g.box(1.90, 0.36, 0.98, 0.85, 4.10, 0.45, "#facc15");
    g.box(3.05, 1.42, 0.14, 0.75, 4.98, -2.25, "#090d16"); // قاب تلویزیون
    g.box(2.85, 1.22, 0.10, 0.75, 4.98, -2.17, "#0ea5e9"); // صفحه روشن OLED

    // ۳) پیانوی گرند طلایی-مشکی و بار شامپاین (شرق طبقه ۲)
    g.box(1.80, 0.38, 1.48, 4.65, 4.74, -0.95, "#0f172a"); // پیانوی گرند لاکی مشکی!
    g.box(1.86, 0.08, 0.44, 4.65, 4.66, -0.18, "#fef08a"); // کلاویه‌ها
    for (const [px, pz] of [[3.95,-1.55],[5.35,-1.55],[4.65,-0.32]]) {
      g.cylinder(0.08, 0.06, 0.72, 6, px, 4.26, pz, "#facc15");
    }
    g.box(2.65, 0.94, 0.82, 4.75, 4.40, 1.95, "#0b1f3a");
    g.box(2.78, 0.12, 0.94, 4.75, 4.90, 1.95, "#facc15");
    for (let bi = 0; bi < 4; bi++) g.cylinder(0.09, 0.11, 0.38, 8, 3.85 + bi * 0.52, 5.14, 1.95, "#facc15");
    return g.build();
  })();

  const yachtRoofMesh = (() => {
    const g = new GeoBuilder();
    // سقف شیک سرمه‌ای سلطنتی و طلایی (دیگر سفید یکدست نیست!)
    g.box(14.8, 0.24, 6.2, -0.4, 6.20, 0, "#0b1f3a");
    g.box(15.2, 0.12, 6.5, -0.4, 6.38, 0, "#facc15");
    // پل فرماندهی کاپیتان با شیشه آبی پانوراما و فرمان طلایی
    g.box(5.8, 1.48, 4.5, 2.2, 7.18, 0, "#102a4e");
    g.box(5.96, 0.72, 4.66, 2.2, 7.30, 0, "#38bdf8");
    g.box(6.10, 0.24, 4.80, 2.2, 8.04, 0, "#facc15");
    // ۲ دودکش طلایی-سرمه‌ای غول‌پیکر کشتی لوکس + دکل رادار
    for (const fz of [-1.4, 1.4]) {
      g.cylinder(0.42, 0.54, 1.95, 10, -4.2, 7.35, fz, "#0f172a");
      g.cylinder(0.46, 0.46, 0.24, 10, -4.2, 7.95, fz, "#facc15");
    }
    g.box(1.1, 1.65, 0.35, 0.2, 8.88, 0, "#0f172a");
    g.box(3.6, 0.16, 0.28, 0.2, 9.68, 0, "#facc15");
    // قاب تابلوی ابرکشتی دوطرفه
    g.box(7.4, 1.48, 0.28, -0.5, 7.25, -3.28, "#0f172a");
    g.box(7.4, 1.48, 0.28, -0.5, 7.25,  3.28, "#0f172a");
    return g.build();
  })();
  // ۲ پروانه طلایی چرخان عقب کشتی + رد موج سفید V-شکل زنده!
  const yachtPropMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.24, 0.24, 0.55, 8, 0, 0, 0, "#facc15", "x");
    g.box(0.08, 1.45, 0.28, 0, 0, 0, "#facc15");
    g.box(0.08, 0.28, 1.45, 0, 0, 0, "#fde047");
    return g.build();
  })();
  const yachtWakeMesh = (() => {
    const g = new GeoBuilder();
    // رد کف موج دوطرفه V-شکل پشت کشتی (مقیاس X با سرعت کشتی کشیده می‌شود!)
    for (const s of [-1, 1]) {
      g.box(10.0, 0.08, 0.85, -5.0, 0.0, s * 2.55, "#e0f2fe");
      g.box(6.5,  0.07, 0.55, -3.2, 0.02, s * 1.45, "#7dd3fc");
    }
    g.box(8.5, 0.08, 1.65, -4.25, 0.01, 0, "#bae6fd");
    return g.build();
  })();

  // ---------- 6l. گالری طلافروشی سلطنتی (ویترین طلا + آژیر + در اصلی رمزی + در کوچک رمزی + گاوصندوق بازشونده!) ----------
  const GOLD = { x: -1.0, z: -23.5, y: 0.24, deckY: 0.29, halfW: 5.2, halfL: 3.6 };
  // ---------- 6m. بانک مرکزی سلطنتی + ۲ دستگاه عابر بانک فعال + خزانه دایره‌ای و لیزر ----------
  const BANK = { x: -20.0, z: -56.0, y: 0.24, deckY: 0.29, halfW: 5.8, halfL: 4.0 };
  const bankMesh = (() => {
    const g = new GeoBuilder();
    // سکوی مرمر سفید و مشکی + پله‌های ورودی + فرش سبز بانکی
    g.box(12.2, 0.16, 10.6, 0, -0.02, 0.9, "#cbd5e1");
    g.box(11.6, 0.08, 8.2, 0, 0.08, 0, "#e2e8f0");
    g.box(2.8, 0.04, 3.0, 0, 0.125, 4.4, "#14532d");
    // دیوارهای مرمر ضخیم پشت و کناری + پیشانی ستون‌دار
    g.box(11.4, 4.5, 0.36, 0, 2.35, -3.75, "#e2e8f0");
    g.box(0.36, 4.5, 7.6, -5.52, 2.35, 0, "#e2e8f0");
    g.box(0.36, 4.5, 7.6,  5.52, 2.35, 0, "#e2e8f0");
    // ۴ ستون رومی سفید با سرستون طلایی در نمای جلو
    for (const cx of [-4.6, -1.9, 1.9, 4.6]) {
      g.cylinder(0.36, 0.42, 4.2, 12, cx, 2.22, 3.65, "#f8fafc");
      g.box(0.95, 0.22, 0.95, cx, 0.20, 3.65, "#facc15");
      g.box(0.98, 0.22, 0.98, cx, 4.35, 3.65, "#facc15");
    }
    // ۲ باجه کارمندان بانک + فروشنده/کارمند + میز شیشه‌ای
    for (const tx of [-3.3, 3.3]) {
      g.box(2.4, 1.05, 0.95, tx, 0.62, 0.25, "#14532d");
      g.box(2.5, 0.08, 1.05, tx, 1.18, 0.25, "#facc15");
      g.box(2.3, 0.55, 0.08, tx, 1.50, 0.55, "#38bdf8");
      g.cylinder(0.21, 0.24, 0.72, 8, tx, 0.96, -0.55, "#0f172a");
      g.icosa(0.19, tx, 1.58, -0.55, "#f1c27d");
    }
    // اتاق خزانه دایره‌ای عقب بانک (پشت لیزرها!) + شمش طلا و دلار
    g.box(4.4, 3.4, 0.32, 0, 1.82, -1.65, "#1e293b");
    g.cylinder(1.55, 1.55, 0.42, 20, 0, 1.72, -1.58, "#facc15", "z");
    g.box(3.8, 2.9, 1.8, 0, 1.56, -2.65, "#090d16");
    for (let bx = -1; bx <= 1; bx++) {
      g.box(0.55, 0.22, 0.62, bx * 0.72, 0.35, -2.65, "#facc15");
      g.box(0.55, 0.22, 0.62, bx * 0.72, 0.58, -2.65, "#fde047");
      g.box(0.50, 0.28, 0.42, bx * 0.72, 1.05, -2.75, "#16a34a");
    }
    // ۲ دستگاه عابر بانک (ATM) واقعی و شیک جلوی بانک!
    for (const ax of [-3.35, 3.35]) {
      const az = 4.95;
      // پایه و کابین ضدسرقت عابربانک
      g.box(1.18, 0.14, 0.92, ax, 0.15, az, "#0f172a");
      g.box(1.04, 1.98, 0.76, ax, 1.18, az, "#1e293b");
      g.box(1.08, 0.10, 0.84, ax, 2.18, az, "#16a34a"); // نوار سبز بانکی بالا
      g.box(1.22, 0.08, 1.12, ax, 2.28, az + 0.15, "#0f172a"); // سایه‌بان باران‌گیر
      // صفحه نمایش روشن، جای کارت، کیبورد و خروجی اسکناس
      g.box(0.76, 0.54, 0.06, ax, 1.58, az + 0.39, "#22c55e");
      g.box(0.68, 0.44, 0.07, ax, 1.58, az + 0.395, "#052e16");
      g.box(0.18, 0.06, 0.08, ax + 0.24, 1.24, az + 0.40, "#facc15"); // اسلات کارت
      g.box(0.46, 0.09, 0.20, ax - 0.08, 1.12, az + 0.45, "#64748b"); // صفحه‌کلید
      g.box(0.56, 0.08, 0.08, ax, 0.84, az + 0.40, "#0f172a"); // خروجی اسکناس
      g.box(0.82, 0.18, 0.05, ax, 2.02, az + 0.39, "#fde047"); // تابلوی ATM
    }
    return g.build();
  })();
  const bankVaultDoorMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(1.36, 1.36, 0.28, 20, 1.36, 1.72, 0, "#475569", "z");
    g.cylinder(1.10, 1.10, 0.32, 18, 1.36, 1.72, 0.05, "#334155", "z");
    g.cylinder(0.44, 0.44, 0.16, 14, 1.36, 1.72, 0.20, "#facc15", "z");
    g.box(0.95, 0.09, 0.16, 1.36, 1.72, 0.24, "#fef08a");
    g.box(0.09, 0.95, 0.16, 1.36, 1.72, 0.24, "#fef08a");
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      g.cylinder(0.07, 0.07, 0.24, 6, 1.36 + Math.cos(a) * 1.12, 1.72 + Math.sin(a) * 1.12, 0.12, "#facc15", "z");
    }
    return g.build();
  })();
  const bankLaserMesh = (() => {
    const g = new GeoBuilder();
    for (const ly of [0.95, 1.55, 2.15]) {
      g.box(4.6, 0.035, 0.035, 0, ly, -0.55, "#ef4444");
    }
    return g.build();
  })();
  const bankRoofMesh = (() => {
    const g = new GeoBuilder();
    g.box(11.9, 0.40, 8.4, 0, 4.72, 0, "#052e16");
    g.box(12.2, 0.18, 8.7, 0, 5.00, 0, "#facc15");
    // سنتوری مثلثی باشکوه روی سر‌در بانک
    g.box(8.8, 1.52, 0.34, 0, 5.82, 4.02, "#052e16");
    g.box(9.1, 0.18, 0.42, 0, 6.64, 4.02, "#facc15");
    // پایه چراغ آژیر قرمز
    g.cylinder(0.22, 0.28, 0.22, 10, -5.05, 5.20, 3.45, "#334155");
    return g.build();
  })();
  const bankBeaconMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(0.26, -5.05, 5.48, 3.45, "#ef4444");
    return g.build();
  })();

  // ---------- 6o. باشگاه گلف سلطنتی (چمن زمردی راه‌راه + برکه + کلاب‌هاوس مرمری + گلف‌کارت طلایی!) ----------
  const GOLF = { x: 26.5, z: -54.0, y: 0.24, deckY: 0.31, halfW: 13.0, halfL: 7.5 };
  const golfMesh = (() => {
    const g = new GeoBuilder();
    // قاب مرمر سفید و نوار طلایی دور زمین گلف سلطنتی (۲۶.۴ × ۱۵.۴ متر)
    g.box(26.6, 0.14, 15.6, 0, -0.02, 0, "#f8fafc");
    g.box(26.8, 0.06, 0.26, 0, 0.06, -7.72, "#facc15");
    g.box(26.8, 0.06, 0.26, 0, 0.06,  7.72, "#facc15");
    g.box(0.26, 0.06, 15.6, -13.28, 0.06, 0, "#facc15");
    g.box(0.26, 0.06, 15.6,  13.28, 0.06, 0, "#facc15");
    // ۱۳ نوار چمن زمردی راه‌راه دقیق (مرتب و حرفه‌ای!)
    for (let i = 0; i < 13; i++) {
      const sx = -12.0 + i * 2.0;
      g.box(2.02, 0.06, 14.8, sx, 0.035, 0, i % 2 === 0 ? "#15803d" : "#16a34a");
    }
    // گرین نرم و روشن دور حفره در ضلع شرقی زمین
    g.cylinder(4.2, 4.4, 0.05, 22, 8.2, 0.07, -0.4, "#22c55e");
    g.cylinder(3.4, 3.4, 0.03, 20, 8.2, 0.085, -0.4, "#4ade80");
    // سکوی شروع (Tee Box) مجلل سمت غرب با ۲ گوی طلایی
    g.box(2.8, 0.09, 3.2, -8.8, 0.07, 0.2, "#4ade80");
    g.icosa(0.18, -7.9, 0.24, -0.85, "#facc15");
    g.icosa(0.18, -7.9, 0.24,  1.25, "#facc15");
    // ۲ بانکر شن طلایی مجلل (تله ماسه)
    g.cylinder(1.85, 2.05, 0.07, 16, 4.6, 0.07, -4.3, "#e5c17d");
    g.cylinder(1.45, 1.55, 0.05, 14, 4.6, 0.085, -4.3, "#fde68a");
    g.cylinder(1.65, 1.80, 0.07, 16, -2.4, 0.07, 4.1, "#e5c17d");
    g.cylinder(1.25, 1.35, 0.05, 14, -2.4, 0.085, 4.1, "#fde68a");
    // قاب سنگی-طلایی برکه آینه‌ای (آب‌نمای طبیعی کنار گرین!)
    g.cylinder(2.75, 2.95, 0.14, 20, 2.0, 0.08, 3.7, "#cbd5e1");
    g.cylinder(2.52, 2.52, 0.09, 20, 2.0, 0.08, 3.7, "#0369a1");
    // کلاب‌هاوس مرمری سفید و طلایی در گوشه شمال‌غربی زمین گلف
    g.box(4.8, 0.16, 3.6, -10.4, 0.10, -4.7, "#e2e8f0");
    g.box(4.4, 2.55, 0.26, -10.4, 1.42, -6.25, "#f8fafc");
    g.box(0.26, 2.55, 3.1, -12.48, 1.42, -4.7, "#f8fafc");
    g.box(3.5, 1.85, 0.08, -10.4, 1.35, -6.08, "#38bdf8"); // پنجره شیشه‌ای کلاب‌هاوس
    // ستون‌های سفید و طلایی جلوی تراس کلاب‌هاوس
    for (const cx of [-12.1, -10.4, -8.7]) {
      g.cylinder(0.14, 0.16, 2.55, 10, cx, 1.42, -3.25, "#f8fafc");
      g.box(0.38, 0.12, 0.38, cx, 2.72, -3.25, "#facc15");
    }
    // سقف زمردی-طلایی با پایه تابلوی سردر کلاب‌هاوس
    g.box(5.4, 0.26, 4.1, -10.4, 2.86, -4.65, "#052e16");
    g.box(5.6, 0.12, 4.3, -10.4, 3.04, -4.65, "#facc15");
    g.box(4.6, 1.05, 0.20, -10.4, 3.60, -3.05, "#052e16");
    // نیمکت چرم سفید VIP + استند طلایی چوب‌های گلف روی تراس
    g.box(2.0, 0.44, 0.72, -10.4, 0.40, -5.0, "#f8fafc");
    g.box(2.0, 0.48, 0.16, -10.4, 0.72, -5.3, "#e2e8f0");
    g.cylinder(0.16, 0.18, 0.75, 8, -8.8, 0.56, -4.4, "#0f172a");
    g.cylinder(0.18, 0.18, 0.10, 8, -8.8, 0.94, -4.4, "#facc15");
    // ۳ نخل زینتی لاکچری کنار حاشیه شمالی زمین (بدون ایجاد مانع برای ضربه!)
    for (const px of [-3.5, 2.6, 10.6]) {
      g.cylinder(0.38, 0.34, 0.30, 10, px, 0.22, -6.9, "#0f172a");
      g.cylinder(0.40, 0.40, 0.08, 10, px, 0.39, -6.9, "#facc15");
      g.cylinder(0.13, 0.18, 2.85, 8, px, 1.78, -6.9, "#78350f");
      g.icosa(0.95, px, 3.35, -6.9, "#16a34a");
      g.icosa(0.62, px + 0.55, 3.05, -6.7, "#22c55e");
      g.icosa(0.62, px - 0.55, 3.05, -7.1, "#15803d");
    }
    // ۴ چراغ کوتاه طلایی-مشکی دور گوشه‌های زمین گلف
    for (const bx of [-13.0, 13.0]) {
      for (const bz of [-7.4, 7.4]) {
        g.box(0.24, 1.05, 0.24, bx, 0.62, bz, "#0f172a");
        g.box(0.28, 0.18, 0.28, bx, 1.18, bz, "#fef08a");
      }
    }
    return g.build();
  })();
  // 🛸 پهپاد واقعی (کواد‌کوپتر X): بدنه رنگی + بازوها + موتور + پروانه + پایه فرود + دوربین گیمبال
  const buildDroneBody = (hex) => {
    const g = new GeoBuilder();
    g.box(0.78, 0.2, 0.78, 0, 0.1, 0, hex);
    g.box(0.62, 0.05, 0.62, 0, 0.22, 0, "#1f2937");
    g.box(0.8, 0.03, 0.14, 0, 0.23, 0, "#f8fafc");
    g.box(0.42, 0.14, 0.3, 0, -0.02, 0, "#0b0f19");
    g.box(2.7, 0.07, 0.12, 0, 0.12, 0, "#1f2937");
    g.box(0.12, 0.07, 2.7, 0, 0.12, 0, "#1f2937");
    for (const [x, z] of [[1.35, 0], [-1.35, 0], [0, 1.35], [0, -1.35]]) {
      g.cylinder(0.14, 0.14, 0.12, 12, x, 0.16, z, "#0b0f19");
      g.cylinder(0.08, 0.08, 0.04, 10, x, 0.24, z, "#94a3b8");
    }
    for (const [x, z] of [[0.35, 0.35], [-0.35, 0.35], [0.35, -0.35], [-0.35, -0.35]]) {
      g.box(0.05, 0.36, 0.05, x, -0.2, z, "#1f2937");
      g.box(0.2, 0.04, 0.2, x, -0.4, z, "#1f2937");
    }
    g.cylinder(0.15, 0.15, 0.16, 12, 0, -0.18, 0.28, "#0b0f19");
    g.icosa(0.1, 0, -0.18, 0.44, "#38bdf8");
    g.icosa(0.05, 0, 0.12, 0.42, "#facc15");
    g.icosa(0.05, 0, 0.12, -0.42, "#ef4444");
    return g.build();
  };
  const DRONE_PALETTE = ["#22c55e", "#ef4444", "#3b82f6", "#facc15", "#f8fafc", "#111827", "#a855f7"];
  const droneBodyMeshes = {};
  for (const hx of DRONE_PALETTE) droneBodyMeshes[hx] = buildDroneBody(hx);
  const droneBladeMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.15, 0.012, 0.14, 0, 0, 0, "#e5e7eb");
    g.box(0.14, 0.012, 1.15, 0, 0, 0, "#e5e7eb");
    g.cylinder(0.07, 0.07, 0.04, 8, 0, 0.01, 0, "#111827");
    return g.build();
  })();
  // اندازه‌ی پهپاد داخل خانه (کوچک و متناسب با میز و اتاق)
  const DRONE_SCALE = 0.4;
  // سینی شارژ مشکی-طلایی روی میز قهوه‌خوری گردویی نشیمن (گوشه‌ی چپ میز، کنار گلدان)
  const droneDockMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.32, 0.03, 0.32, 0, 0.015, 0, "#0f172a");
    g.ring(0.11, 0.15, 20, 0.032, "#facc15");
    g.box(0.06, 0.008, 0.06, 0, 0.036, 0, "#22c55e");
    return g.build();
  })();
  // میز قهوه‌خوری گردویی داخل نشیمن: سطح بالای میز = HOUSE.y + 0.52 (مختصات محلی خانه: x=-2.15, z=1.55)
  const DRONE_DOCK = { x: HOUSE.x - 2.6, y: HOUSE.y + 0.52, z: HOUSE.z + 1.55 };
  // پهپاد روی پایه‌های فرود می‌شیند: مرکز بدنه ~0.7 بالاتر از سطح سینی
  const DRONE_HOME = { x: DRONE_DOCK.x, y: DRONE_DOCK.y + 0.4 * DRONE_SCALE + 0.08, z: DRONE_DOCK.z };
  const DRONE = { x: DRONE_HOME.x, y: DRONE_HOME.y, z: DRONE_HOME.z, yaw: 0, speed: 0, vy: 0, bank: 0, mode: "parked" };
  let droneCamOn = false;
  let droneColorChoice = "auto"; // "auto" = سبز ⇄ قرمز، یا یکی از رنگ‌های پالت
  const droneKeys = { fwd: false, back: false, left: false, right: false, up: false, down: false };
  const droneKeyMap = {
    KeyW: "fwd", ArrowUp: "fwd", KeyS: "back", ArrowDown: "back",
    KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
    Space: "up", ShiftLeft: "down", ShiftRight: "down"
  };
  function updateDrone(dt) {
    const turn = (droneKeys.right ? 1 : 0) - (droneKeys.left ? 1 : 0);
    DRONE.yaw += turn * 1.8 * dt;
    DRONE.bank = lerp(DRONE.bank, turn * 0.35, Math.min(1, dt * 6));
    const thrust = (droneKeys.fwd ? 1 : 0) - (droneKeys.back ? 1 : 0);
    DRONE.speed = lerp(DRONE.speed, thrust * 26, Math.min(1, dt * 2.5));
    const fx = -Math.sin(DRONE.yaw), fz = -Math.cos(DRONE.yaw);
    DRONE.x = clamp(DRONE.x + fx * DRONE.speed * dt, -150, 150);
    DRONE.z = clamp(DRONE.z + fz * DRONE.speed * dt, -150, 150);
    const climb = (droneKeys.up ? 1 : 0) - (droneKeys.down ? 1 : 0);
    DRONE.vy = lerp(DRONE.vy, climb * 12, Math.min(1, dt * 4));
    DRONE.y = clamp(DRONE.y + DRONE.vy * dt, 0.5, 90);
  }
  // برگشت خودکار به جایگاه شارژ داخل ویلا
  function returnDrone(dt) {
    const dx = DRONE_HOME.x - DRONE.x, dy = DRONE_HOME.y - DRONE.y, dz = DRONE_HOME.z - DRONE.z;
    const dist = Math.hypot(dx, dy, dz);
    DRONE.bank = lerp(DRONE.bank, 0, Math.min(1, dt * 6));
    if (dist < 0.08) {
      DRONE.x = DRONE_HOME.x; DRONE.y = DRONE_HOME.y; DRONE.z = DRONE_HOME.z;
      DRONE.speed = 0; DRONE.vy = 0; DRONE.mode = "parked";
      return;
    }
    const step = Math.min(dist, 9 * dt + 0.02);
    DRONE.x += dx / dist * step; DRONE.y += dy / dist * step; DRONE.z += dz / dist * step;
  }
  const golfWaterMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(2.44, 2.44, 0.05, 20, 2.0, 0.13, 3.7, "#22d3ee");
    return g.build();
  })();
  const golfCupMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.28, 0.28, 0.04, 14, 0, 0.095, 0, "#facc15");
    g.cylinder(0.19, 0.19, 0.05, 14, 0, 0.105, 0, "#020617");
    return g.build();
  })();
  const golfFlagMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.035, 0.04, 2.65, 8, 0, 1.40, 0, "#f8fafc");
    g.icosa(0.09, 0, 2.76, 0, "#facc15");
    g.box(0.95, 0.58, 0.04, 0.48, 2.38, 0, "#ef4444"); // پرچم قرمز سلطنتی
    g.box(0.95, 0.08, 0.05, 0.48, 2.62, 0, "#facc15");
    return g.build();
  })();
  const golfBallMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(0.13, 0, 0.13, 0, "#ffffff");
    return g.build();
  })();
  const golfAimMesh = (() => {
    const g = new GeoBuilder();
    for (let i = 1; i <= 5; i++) {
      g.box(0.14, 0.05, 0.42, 0, 0.16, i * 0.85, "#fde047");
    }
    g.box(0.46, 0.06, 0.36, 0, 0.16, 4.95, "#facc15");
    return g.build();
  })();
  // گلف‌کارت برقی فوق‌لاکچری مشکی و طلایی قابل رانندگی!
  const golfCartMesh = (() => {
    const g = new GeoBuilder();
    // شاسی مشکی براق + رکاب طلایی
    g.box(1.42, 0.24, 2.48, 0, 0.36, 0, "#0f172a");
    g.box(1.46, 0.08, 2.52, 0, 0.28, 0, "#facc15");
    // کاپوت جلو براق + چراغ‌های LED سفید
    g.box(1.36, 0.48, 0.78, 0, 0.66, 0.82, "#111827");
    g.box(1.40, 0.07, 0.82, 0, 0.90, 0.82, "#facc15");
    g.box(0.24, 0.10, 0.06, -0.46, 0.70, 1.22, "#fef08a");
    g.box(0.24, 0.10, 0.06,  0.46, 0.70, 1.22, "#fef08a");
    // صندلی چرم کرم دو نفره + فرمان
    g.box(1.24, 0.22, 0.68, 0, 0.68, -0.18, "#fef3c7");
    g.box(1.24, 0.56, 0.18, 0, 1.02, -0.48, "#fde68a");
    g.cylinder(0.035, 0.035, 0.65, 6, 0.26, 0.85, 0.52, "#334155");
    g.cylinder(0.20, 0.20, 0.04, 10, 0.26, 1.15, 0.42, "#facc15");
    // ۴ ستون طلایی + سقف سفید مدرن VIP
    for (const sx of [-0.62, 0.62]) {
      g.box(0.06, 1.18, 0.06, sx, 1.38,  0.64, "#facc15");
      g.box(0.06, 1.18, 0.06, sx, 1.38, -0.82, "#facc15");
    }
    g.box(1.46, 0.10, 1.78, 0, 1.98, -0.10, "#f8fafc");
    g.box(1.50, 0.05, 1.82, 0, 2.04, -0.10, "#facc15");
    // کیف دوتایی چوب گلف مشکی-طلایی پشت باگی!
    g.cylinder(0.18, 0.16, 0.82, 8, -0.26, 0.88, -0.96, "#065f46");
    g.cylinder(0.18, 0.16, 0.82, 8,  0.26, 0.88, -0.96, "#0f172a");
    g.cylinder(0.20, 0.20, 0.09, 8, -0.26, 1.28, -0.96, "#facc15");
    g.cylinder(0.20, 0.20, 0.09, 8,  0.26, 1.28, -0.96, "#facc15");
    // ۴ لاستیک گلف‌کارت با رینگ طلایی
    for (const wx of [-0.68, 0.68]) for (const wz of [-0.82, 0.82]) {
      g.cylinder(0.26, 0.26, 0.18, 12, wx, 0.26, wz, "#1e293b", "x");
      g.cylinder(0.14, 0.14, 0.20, 10, wx, 0.26, wz, "#facc15", "x");
    }
    return g.build();
  })();

  // ---------- 6p. اتاق پرو و زره بتمن VIP (استودیوی مدرن مشکی-مرمری با پلتفرم گردان ۳۶۰° و ویترین زره‌ها!) ----------
  const WARDROBE = { x: 0.0, z: -44.8, y: 0.24, deckY: 0.32, halfW: 5.4, halfL: 3.8 };
  const BIKE_SHOP = { x: 16.5, z: -26.5, y: 0.24, deckY: 0.34, halfW: 5.0, halfL: 3.8 };
  const POOL_CLUB = { x: 0.0, z: -84.0, y: 0.24, deckY: 0.38, halfW: 17.0, halfL: 11.0 };
  const BOXING_CLUB = { x: -50.0, z: -46.0, y: 0.24, deckY: 0.36, halfW: 11.0, halfL: 8.8 };
  const PINGPONG_CLUB = { x: 46.0, z: -80.0, y: 0.24, deckY: 0.38, halfW: 16.0, halfL: 8.0, goldX: -9.0, greenX: 0.0, blueX: 9.0, tableY: 1.04 };
  const wardrobeMesh = (() => {
    const g = new GeoBuilder();
    // کف سرامیک مشکی-مرمری با قاب طلایی و فرش مخمل ورودی
    g.box(10.8, 0.16, 7.6, 0, -0.02, 0, "#0b1120");
    g.box(11.0, 0.05, 7.8, 0, -0.06, 0, "#1e293b");
    g.box(10.8, 0.05, 0.18, 0, 0.08,  3.72, "#facc15");
    g.box(10.8, 0.05, 0.18, 0, 0.08, -3.72, "#facc15");
    g.box(0.18, 0.05, 7.6, -5.32, 0.08, 0, "#facc15");
    g.box(0.18, 0.05, 7.6,  5.32, 0.08, 0, "#facc15");
    // سکوی دایره‌ای گردان پرو لباس در مرکز-جلو
    g.cylinder(1.85, 2.02, 0.18, 28, 0, 0.12, 0.55, "#111827");
    g.cylinder(1.52, 1.56, 0.08, 28, 0, 0.23, 0.55, "#020617");
    // دیوار پشتی مدرن منحنی-شکل + ستون‌های جانبی باز (دیده شدن مستقیم از خیابان!)
    g.box(10.2, 4.15, 0.36, 0, 2.15, -3.40, "#0f172a");
    g.box(0.32, 4.15, 2.95, -5.05, 2.15, -2.0, "#111827");
    g.box(0.32, 4.15, 2.95,  5.05, 2.15, -2.0, "#111827");
    // ستون‌های طلایی باریک گوشه جلو برای حفظ نمای کاملاً باز
    g.box(0.24, 4.10, 0.24, -5.05, 2.12, 3.20, "#facc15");
    g.box(0.24, 4.10, 0.24,  5.05, 2.12, 3.20, "#facc15");
    // سقف شیک با نورپردازی و پایه تابلوی سر‌در
    g.box(10.8, 0.28, 7.3, 0, 4.30, -0.05, "#020617");
    g.box(11.0, 0.10, 7.5, 0, 4.46, -0.05, "#facc15");
    g.box(7.2, 1.25, 0.24, 0, 5.12, 3.50, "#020617");
    // ۴ محفظه شیشه‌ای نمایش مینی-زره روی دیوار پشتی (هل‌بت، طلایی، یخی، نئون)
    const alcoveX = [-3.9, -2.1, 2.1, 3.9];
    const alcoveCol = ["#dc2626", "#facc15", "#38bdf8", "#d946ef"];
    for (let i = 0; i < 4; i++) {
      const ax = alcoveX[i];
      g.box(1.38, 2.85, 0.56, ax, 1.56, -2.95, "#020617");
      g.box(1.44, 0.10, 0.62, ax, 0.16, -2.95, alcoveCol[i]);
      g.box(1.44, 0.10, 0.62, ax, 2.98, -2.95, alcoveCol[i]);
      // مانکن زره کوچک داخل ویترین
      g.box(0.46, 0.62, 0.26, ax, 1.55, -2.90, alcoveCol[i]);
      g.box(0.26, 0.30, 0.24, ax, 2.08, -2.90, "#0f172a");
      g.box(0.16, 0.52, 0.16, ax - 0.12, 0.92, -2.90, "#1e293b");
      g.box(0.16, 0.52, 0.16, ax + 0.12, 0.92, -2.90, "#1e293b");
      g.box(0.56, 0.08, 0.08, ax, 1.88, -2.90, "#f8fafc");
    }
    // نشان خفاش غول‌پیکر برجسته وسط دیوار پشتی دقیقاً پشت سر بتمن!
    g.box(1.90, 0.96, 0.14, 0, 2.45, -3.14, "#020617");
    g.box(1.42, 0.42, 0.18, 0, 2.45, -3.12, "#111827");
    g.box(0.42, 0.68, 0.18, 0, 2.48, -3.12, "#111827");
    // نیمکت چرم مشکی کنار پلتفرم + آینه قدی کناری
    g.box(1.8, 0.42, 0.65, -3.4, 0.28, 1.45, "#1f2937");
    g.box(1.8, 0.08, 0.65, -3.4, 0.50, 1.45, "#facc15");
    g.box(0.08, 2.40, 1.45, 4.78, 1.38, 0.45, "#7dd3fc");
    g.box(0.12, 2.52, 1.56, 4.82, 1.38, 0.45, "#facc15");
    return g.build();
  })();
  const wardrobeGlowMesh = (() => {
    const g = new GeoBuilder();
    // نوارهای نئونی آبی و طلایی روی سقف و پشت نشان خفاش
    g.box(10.0, 0.08, 0.12, 0, 4.14, 3.45, "#38bdf8");
    g.box(9.8, 0.08, 0.12, 0, 4.14, -2.85, "#facc15");
    g.box(2.05, 1.08, 0.06, 0, 2.45, -3.18, "#38bdf8");
    // حلقه نورانی زیر پای بتمن روی پلتفرم گردان
    g.cylinder(1.92, 1.92, 0.04, 28, 0, 0.21, 0.55, "#38bdf8");
    g.cylinder(1.62, 1.62, 0.05, 28, 0, 0.26, 0.55, "#facc15");
    return g.build();
  })();

  const goldMesh = (() => {
    const g = new GeoBuilder();
    // سکوی سنگ مرمر مشکی با قاب طلایی + فرش قرمز ورودی
    g.box(10.8, 0.16, 7.6, 0, -0.01, 0, "#1c1917");
    g.box(11.0, 0.05, 7.8, 0, -0.06, 0, "#44403c");
    g.box(10.8, 0.05, 0.22, 0, 0.10, 3.75, "#facc15");
    g.box(10.2, 0.08, 7.0, 0, 0.08, 0, "#292524");
    g.box(2.4, 0.04, 2.2, 0, 0.12, 4.15, "#9f1239"); // فرش قرمز VIP جلوی در

    // دیوارهای اصلی مغازه (سنگ ابسیدین + قاب طلایی!)
    g.box(10.4, 3.45, 0.28, 0, 1.80, -3.45, "#18181f"); // دیوار پشت
    g.box(0.28, 3.45, 7.00, -5.08, 1.80, 0, "#1c1917"); // دیوار غرب
    g.box(0.28, 3.45, 7.00,  5.08, 1.80, 0, "#1c1917"); // دیوار شرق
    // دو ستون طلایی نمای جلو + قاب در ورودی اصلی
    for (const px of [-4.9, -2.15, 2.15, 4.9]) {
      g.box(0.46, 3.40, 0.46, px, 1.78, 3.32, "#1c1917");
      g.box(0.54, 0.18, 0.54, px, 3.42, 3.32, "#facc15");
    }
    g.box(3.0, 3.45, 0.24, -3.55, 1.80, 3.32, "#1c1917");
    g.box(3.0, 3.45, 0.24,  3.55, 1.80, 3.32, "#1c1917");
    g.box(4.5, 0.36, 0.34, 0, 3.38, 3.32, "#0f172a"); // بالای در اصلی

    // --- ۱) ویترین‌های طلای واقعی در سالن اصلی (غرب و مرکز!) ---
    // ویترین بزرگ L-شکل با پایه چرم مشکی، قاب طلایی و جواهرات ۲۴ عیار!
    g.box(4.2, 0.88, 1.05, -2.15, 0.56, 0.35, "#18181f");
    g.box(4.28, 0.08, 1.12, -2.15, 1.02, 0.35, "#facc15");
    g.box(4.06, 0.08, 0.90, -2.15, 1.08, 0.35, "#064e3b"); // مخمل زمردی زیر طلاها
    g.box(1.05, 0.88, 3.40, -3.85, 0.56, -0.85, "#18181f");
    g.box(1.12, 0.08, 3.48, -3.85, 1.02, -0.85, "#facc15");
    g.box(0.90, 0.08, 3.24, -3.85, 1.08, -0.85, "#064e3b");
    // نیم‌تنه مشکی گردنبند طلا + النگوها + انگشتر برلیان + سکه و شمش طلا روی ویترین!
    for (let i = 0; i < 4; i++) {
      const vx = -3.45 + i * 0.92;
      g.box(0.32, 0.34, 0.24, vx, 1.28, 0.32, "#090d16"); // نیم‌تنه مخمل
      g.cylinder(0.11, 0.14, 0.08, 10, vx, 1.32, 0.32, "#facc15", "z"); // گردنبند طلا
      g.icosa(0.08, vx + 0.26, 1.18, 0.55, i % 2 === 0 ? "#fde047" : "#38bdf8"); // انگشتر/برلیان
    }
    // ستون‌های شمش و سکه طلا داخل ویترین غربی
    for (let j = 0; j < 5; j++) {
      const vz = -2.1 + j * 0.62;
      g.box(0.34, 0.14, 0.20, -3.85, 1.19, vz, "#facc15"); // شمش طلا
      g.cylinder(0.12, 0.12, 0.12, 10, -3.55, 1.18, vz, "#fde047"); // دسته سکه طلا
    }
    // قفسه دیواری ویترین طلا روی دیوار پشت (غرب)
    g.box(5.4, 2.35, 0.36, -1.85, 1.65, -3.16, "#292524");
    for (let sy = 0; sy < 3; sy++) {
      g.box(5.1, 0.06, 0.42, -1.85, 1.10 + sy * 0.62, -3.08, "#facc15");
      for (let sx = 0; sx < 6; sx++) {
        g.icosa(0.10, -3.9 + sx * 0.82, 1.24 + sy * 0.62, -3.04, sx % 2 === 0 ? "#facc15" : "#fde047");
      }
    }
    // فروشنده طلافروشی (کت‌و‌شلوار مشکی، کراوات طلایی) پشت پیشخوان!
    g.box(0.56, 0.82, 0.34, -2.05, 0.88, -0.78, "#0f172a");
    g.box(0.10, 0.45, 0.38, -2.05, 0.96, -0.78, "#facc15");
    g.icosa(0.22, -2.05, 1.52, -0.78, "#f1c27d");

    // --- ۲) دیواره جداکننده اتاق خزانه پشتی + قاب در کوچک امنیتی (شرق: x = +1.35 .. +5.0) ---
    g.box(0.24, 3.40, 2.85, 1.45, 1.78, -2.02, "#334155"); // دیواره جداکننده عمودی خزانه
    g.box(1.10, 3.40, 0.24, 1.98, 1.78, -0.62, "#334155"); // چپ در کوچک
    g.box(1.18, 3.40, 0.24, 4.46, 1.78, -0.62, "#334155"); // راست در کوچک
    g.box(1.42, 1.40, 0.24, 3.16, 2.78, -0.62, "#1e293b"); // بالای در کوچک (چون درِ خزانه کوتاه/کوچک است!)
    g.box(1.48, 0.14, 0.30, 3.16, 2.06, -0.62, "#facc15"); // نوار طلایی بالای در کوچک
    // صفحه‌کلید امنیتی روی دیوار کنار در کوچک و کنار در اصلی!
    g.box(0.24, 0.38, 0.12, 2.15, 1.38, -0.45, "#0f172a");
    g.box(0.18, 0.12, 0.14, 2.15, 1.48, -0.44, "#22c55e");
    g.box(0.24, 0.38, 0.12, 2.48, 1.42, 3.55, "#0f172a");
    g.box(0.18, 0.12, 0.14, 2.48, 1.52, 3.56, "#facc15");

    // --- ۳) بدنه گاوصندوق سنگین داخل اتاق پشتی (x = +3.35, z = -2.35) پر از شمش طلا و تاج! ---
    g.box(1.88, 1.92, 1.15, 3.35, 1.08, -2.55, "#1e293b"); // بدنه بیرونی فولادی
    g.box(1.94, 0.14, 1.20, 3.35, 2.04, -2.55, "#facc15"); // تاج طلایی گاوصندوق
    g.box(1.46, 1.52, 0.85, 3.35, 1.08, -2.38, "#090d16"); // داخل تاریک گاوصندوق
    // طبقه‌های پر از شمش طلا ۲۴ عیار، سکه، تاج سلطنتی و دلار داخل گاوصندوق!
    for (let gx = 0; gx < 3; gx++) g.box(0.32, 0.16, 0.42, 2.95 + gx * 0.40, 0.62, -2.35, "#facc15");
    for (let gx = 0; gx < 2; gx++) g.box(0.32, 0.16, 0.42, 3.15 + gx * 0.40, 0.80, -2.35, "#fde047");
    g.box(0.45, 0.24, 0.32, 2.95, 1.15, -2.35, "#16a34a"); // پشته دلار داخل گاوصندوق
    g.box(0.45, 0.24, 0.32, 3.72, 1.15, -2.35, "#16a34a");
    g.cylinder(0.22, 0.26, 0.24, 10, 3.35, 1.48, -2.35, "#facc15"); // تاج طلای سلطنتی!
    g.icosa(0.14, 3.35, 1.66, -2.35, "#38bdf8"); // الماس روی تاج!
    return g.build();
  })();
  // مرحله ۱: کرکره / در اصلی امنیتی طلافروشی (مقیاس Y هنگام باز شدن جمع می‌شود!)
  const goldOuterDoorMesh = (() => {
    const g = new GeoBuilder();
    for (let i = 0; i < 10; i++) {
      g.box(3.96, 0.082, 0.18, 0, (i + 0.5) / 10, 0, i % 2 === 0 ? "#475569" : "#334155");
    }
    g.box(4.02, 0.07, 0.24, 0, 0.035, 0, "#facc15");
    return g.build();
  })();
  // مرحله ۲: در کوچک امنیتی خزانه پشتی (لولایی، هنگام ورود رمز صحیح باز می‌شود!)
  const goldInnerDoorMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.36, 1.92, 0.16, 0.68, 1.06, 0, "#334155");
    g.box(1.42, 0.10, 0.20, 0.68, 1.98, 0, "#facc15");
    g.box(1.42, 0.10, 0.20, 0.68, 0.16, 0, "#facc15");
    g.cylinder(0.18, 0.18, 0.24, 10, 1.12, 1.06, 0.06, "#facc15", "z"); // دستگیره گردان
    return g.build();
  })();
  // درب سنگین گاوصندوق با چرخ‌دنده طلایی بازشونده!
  const goldSafeDoorMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.54, 1.62, 0.22, 0.77, 1.08, 0, "#475569");
    g.box(1.58, 0.10, 0.26, 0.77, 1.84, 0, "#facc15");
    g.box(1.58, 0.10, 0.26, 0.77, 0.32, 0, "#facc15");
    g.cylinder(0.32, 0.32, 0.14, 12, 0.92, 1.08, 0.14, "#facc15", "z"); // چرخ قفل گاوصندوق
    g.box(0.56, 0.07, 0.16, 0.92, 1.08, 0.18, "#fef08a");
    g.box(0.07, 0.56, 0.16, 0.92, 1.08, 0.18, "#fef08a");
    return g.build();
  })();
  // سقف گالری طلافروشی + مجسمه حلقه طلا و الماس غول‌پیکر روی بام!
  const goldRoofMesh = (() => {
    const g = new GeoBuilder();
    g.box(10.6, 0.34, 7.3, 0, 3.65, 0, "#1c1917");
    g.box(10.9, 0.16, 7.6, 0, 3.88, 0, "#facc15");
    g.box(6.8, 1.48, 0.30, 0, 4.72, 3.45, "#090d16"); // قاب تابلوی طلا
    // مجسمه انگشتر طلا و نگین الماس آبی بالای بام!
    g.cylinder(0.66, 0.66, 0.26, 16, 3.85, 4.75, 2.35, "#facc15", "z");
    g.cylinder(0.42, 0.42, 0.30, 14, 3.85, 4.75, 2.35, "#1c1917", "z");
    g.icosa(0.42, 3.85, 5.55, 2.35, "#7dd3fc");
    // چراغ گردان آژیر قرمز روی گوشه بام!
    g.cylinder(0.22, 0.28, 0.22, 10, -4.35, 4.08, 2.85, "#334155");
    return g.build();
  })();
  const goldGlowMesh = (() => {
    const g = new GeoBuilder();
    // نوارهای نورانی ویترین طلا
    g.box(3.9, 0.06, 0.12, -2.15, 1.06, 0.85, "#fef08a");
    g.box(0.12, 0.06, 3.1, -3.35, 1.06, -0.85, "#fef08a");
    g.box(9.8, 0.08, 0.10, 0, 3.44, 3.50, "#fef08a");
    return g.build();
  })();
  const goldBeaconMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(0.26, -4.35, 4.35, 2.85, "#ef4444");
    return g.build();
  })();
  const yachtGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.4, 0.08, 6.2, -11.6, 0.12, 0, "#38bdf8");
    g.box(2.4, 0.05, 2.4, 8.6, 1.72, 0, "#67e8f9");
    for (let wi = 0; wi < 6; wi++) g.icosa(0.12, -5.0 + wi * 1.96, 2.98, 1.75, "#ffffff");
    for (const dx of [-2.4, 1.6, 5.2]) g.icosa(0.15, dx, 2.96, 0.45, "#e0f2fe");
    g.box(18.6, 0.08, 0.08, 0.0, 1.12, -3.52, "#fef08a");
    g.box(18.6, 0.08, 0.08, 0.0, 1.12,  3.52, "#fef08a");
    g.box(14.8, 0.08, 0.08, -0.4, 3.86, -3.28, "#38bdf8");
    g.box(14.8, 0.08, 0.08, -0.4, 3.86,  3.28, "#38bdf8");
    return g.build();
  })();
  const yachtRadarMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.8, 0.12, 0.28, 0, 0, 0, "#f8fafc");
    g.icosa(0.19, 0, 0.22, 0, "#facc15");
    return g.build();
  })();

  const carwashMesh = (() => {
    const g = new GeoBuilder();
    // تونل عبور شرق–غرب (هر دو سر کاملاً باز!)
    g.box(8.8, 0.12, 5.2, 0, -0.01, 0, "#334155");
    g.box(8.4, 0.04, 3.6, 0, 0.06, 0, "#0284c7"); // آب‌گیر آبی وسط کف
    // دو دیوار کناری شمال/جنوب با نوار شیشه‌ای آبی
    for (const sz of [-2.35, 2.35]) {
      g.box(8.2, 3.45, 0.34, 0, 1.74, sz, "#e0f2fe");
      g.box(8.3, 0.55, 0.38, 0, 0.32, sz, "#0369a1");
      g.box(8.3, 0.48, 0.38, 0, 3.30, sz, "#0284c7");
    }
    // سقف تونل کارواش
    g.box(8.6, 0.44, 5.3, 0, 3.65, 0, "#0c4a6e");
    g.box(8.75, 0.14, 5.45, 0, 3.88, 0, "#38bdf8");
    return g.build();
  })();
  const washBrushMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.46, 0.46, 2.35, 10, 0, 1.28, 0, "#38bdf8");
    g.cylinder(0.50, 0.50, 0.35, 10, 0, 0.72, 0, "#f0f9ff");
    g.cylinder(0.50, 0.50, 0.35, 10, 0, 1.38, 0, "#f0f9ff");
    g.cylinder(0.50, 0.50, 0.35, 10, 0, 2.02, 0, "#f0f9ff");
    return g.build();
  })();
  const washTopBrushMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.38, 0.38, 3.2, 10, 0, 0, 0, "#0ea5e9", "z");
    g.cylinder(0.42, 0.42, 0.35, 10, 0, 0, -0.8, "#f0f9ff", "z");
    g.cylinder(0.42, 0.42, 0.35, 10, 0, 0,  0.0, "#f0f9ff", "z");
    g.cylinder(0.42, 0.42, 0.35, 10, 0, 0,  0.8, "#f0f9ff", "z");
    return g.build();
  })();

  const tuningMesh = (() => {
    const g = new GeoBuilder();
    g.box(9.6, 0.14, 6.8, 0, -0.01, 0, "#1e293b");
    // دیوار پشتی (شمال) و دو طرف (شرق و غرب)، جلو (جنوب) باز برای ورود ماشین!
    g.box(9.4, 3.9, 0.36, 0, 1.98, -3.15, "#334155");
    g.box(0.36, 3.9, 6.4, -4.55, 1.98, 0, "#334155");
    g.box(0.36, 3.9, 6.4,  4.55, 1.98, 0, "#334155");
    g.box(9.6, 0.46, 6.8, 0, 4.10, 0, "#0f172a");
    g.box(9.75, 0.18, 6.95, 0, 4.30, 0, "#ea580c");
    // جک‌های تعمیراتی و میز ابزار و لاستیک‌های زاپاس
    g.box(0.32, 2.7, 0.32, -2.5, 1.38, -0.4, "#f97316");
    g.box(0.32, 2.7, 0.32,  2.5, 1.38, -0.4, "#f97316");
    g.box(2.6, 0.92, 0.72, -2.6, 0.50, -2.55, "#dc2626"); // کابینت ابزار
    g.cylinder(0.45, 0.45, 0.32, 10, 3.4, 0.22, -2.3, "#18181b");
    g.cylinder(0.45, 0.45, 0.32, 10, 3.4, 0.56, -2.3, "#18181b");
    g.cylinder(0.45, 0.45, 0.32, 10, 3.4, 0.90, -2.3, "#18181b");
    return g.build();
  })();
  const tuningGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(6.4, 0.10, 0.32, 0, 3.84, -0.8, "#fed7aa");
    g.box(6.4, 0.10, 0.32, 0, 3.84,  1.2, "#fed7aa");
    g.box(5.6, 0.04, 3.8, 0, 0.07, 0.2, "#f97316");
    return g.build();
  })();

  const lampPostMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.08, 0.12, 4.4, 6, 0, 2.2, 0, "#334155");
    g.box(0.95, 0.10, 0.12, 0.42, 4.35, 0, "#334155");
    g.box(0.42, 0.14, 0.26, 0.85, 4.26, 0, "#1e293b");
    return g.build();
  })();
  const lampBulbMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.36, 0.08, 0.22, 0.85, 4.18, 0, "#fef08a");
    return g.build();
  })();
  const trafficPoleMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.09, 0.12, 3.6, 6, 0, 1.8, 0, "#1f2937");
    g.box(0.44, 1.18, 0.36, 0, 3.65, 0, "#0f172a");
    return g.build();
  })();
  const trafficLensMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.24, 0.24, 0.39, 0, 0, 0, "#ffffff");
    return g.build();
  })();

  // مدل سه‌بعدی بتمن (حالت پیاده‌روی: شنل مواج، نقاب گوش‌دار، چشم‌های سفید نورانی و نشان طلایی خفاش!)
  const driverBodyMesh = (() => {
    const g = new GeoBuilder();
    // تنه زرهی خاکستری-زغالی با شانه‌های پهن و عضلانی
    g.box(0.66, 0.42, 0.36, 0, 1.18, 0, "#2d333f"); // سینه بالا
    g.box(0.56, 0.34, 0.32, 0, 0.84, 0, "#252b36"); // شکم زرهی
    g.box(0.24, 0.20, 0.08, -0.15, 1.21, 0.17, "#1a1f28"); // صفحه سینه چپ
    g.box(0.24, 0.20, 0.08,  0.15, 1.21, 0.17, "#1a1f28"); // صفحه سینه راست
    g.box(0.76, 0.18, 0.34, 0, 1.32, 0, "#11141a"); // سرشانه شنل مشکی
    // نشان زرد و مشکی خفاش روی سینه
    g.box(0.32, 0.18, 0.05, 0, 1.20, 0.20, "#facc15");
    g.box(0.22, 0.07, 0.06, 0, 1.20, 0.21, "#090b0f");
    g.box(0.08, 0.12, 0.06, 0, 1.21, 0.21, "#090b0f");
    // کمربند ابزار طلایی بتمن (Utility Belt)
    g.box(0.60, 0.11, 0.35, 0, 0.69, 0, "#eab308");
    for (const bx of [-0.22, -0.08, 0.08, 0.22]) {
      g.box(0.09, 0.13, 0.08, bx, 0.69, 0.17, "#ca8a04");
    }
    g.box(0.10, 0.13, 0.08, 0, 0.69, 0.18, "#facc15"); // سگک مرکزی
    g.box(0.54, 0.14, 0.32, 0, 0.58, 0, "#0b0e13"); // کمر مشکی
    // سر و نقاب بتمن (Cowl) + فک نمایان + گوش‌های تیز خفاشی
    g.box(0.38, 0.16, 0.36, 0, 1.49, 0.03, "#e5b899"); // چانه و فک
    g.box(0.42, 0.34, 0.42, 0, 1.68, 0, "#0e1117"); // نقاب اصلی
    g.box(0.12, 0.20, 0.42, -0.16, 1.56, 0.01, "#0e1117"); // گونه چپ نقاب
    g.box(0.12, 0.20, 0.42,  0.16, 1.56, 0.01, "#0e1117"); // گونه راست نقاب
    g.box(0.10, 0.16, 0.08, 0, 1.60, 0.20, "#0e1117"); // محافظ بینی
    // گوش‌های بلند و تیز بتمن
    for (const ex of [-0.15, 0.15]) {
      g.box(0.10, 0.18, 0.12, ex, 1.92, -0.02, "#0b0e14");
      g.box(0.07, 0.16, 0.09, ex, 2.06, -0.03, "#0b0e14");
      g.box(0.04, 0.10, 0.06, ex, 2.17, -0.04, "#0b0e14");
    }
    return g.build();
  })();
  const batEyesMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.10, 0.045, 0.04, -0.095, 1.66, 0.21, "#f8fafc");
    g.box(0.10, 0.045, 0.04,  0.095, 1.66, 0.21, "#f8fafc");
    return g.build();
  })();
  const driverCapeMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.76, 0.56, 0.05, 0, -0.28, 0, "#0b0e14");
    g.box(0.92, 0.58, 0.05, 0, -0.82, -0.03, "#080a0f");
    // لبه‌های کنگره‌ای پایین شنل خفاش
    for (const cx of [-0.36, -0.12, 0.12, 0.36]) {
      g.box(0.18, 0.22, 0.05, cx, -1.16, -0.05, "#06080c");
    }
    return g.build();
  })();
  const driverLegMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.22, 0.32, 0.22, 0, -0.16, 0, "#252b36"); // ران زغالی
    g.box(0.24, 0.34, 0.24, 0, -0.47, 0, "#0c0f15"); // چکمه مشکی سنگین
    g.box(0.24, 0.12, 0.32, 0, -0.58, 0.06, "#090b0f"); // پنجه چکمه
    return g.build();
  })();
  const driverArmMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.19, 0.28, 0.19, 0, -0.14, 0, "#252b36"); // بازو
    g.box(0.21, 0.32, 0.21, 0, -0.43, 0, "#0c0f15"); // دستکش زرهی مشکی
    g.box(0.04, 0.16, 0.10, 0.12, -0.40, -0.06, "#1f2937"); // تیغه مچ بتمن
    return g.build();
  })();
  // ---------- 10 لباس سه‌بعدی (۸ زره بتمن + جوکر لگویی + رابین لگویی) ----------
  const BAT_SUITS = [
    {
      id: "classic", name: "کلاسیک آرکهام", price: 0, icon: "🦇", accent: "#facc15",
      desc: "زره خاکستری-زغالی، نشان طلایی خفاش، شنل کنگره‌ای و چشم‌های سفید",
      torso: "#2d333f", abs: "#252b36", plate: "#1a1f28", cowl: "#0e1117", ear: "#0b0e14",
      cape: "#0b0e14", capeEdge: "#06080c", belt: "#eab308", buckle: "#facc15",
      emblemBg: "#facc15", emblemFg: "#090b0f", glove: "#0c0f15", blade: "#334155",
      eye: "#f8fafc", glow: "#facc15", skin: "#e5b899", style: "cape"
    },
    {
      id: "hellbat", name: "هل‌بت جهنمی", price: 220000, icon: "🔥", accent: "#ef4444",
      desc: "زره سنگین مشکی با رگه‌های سرخ، سرشانه‌های تیغ‌دار و بال‌های شیطانی آتشین",
      torso: "#09090b", abs: "#18181b", plate: "#050507", cowl: "#09090b", ear: "#dc2626",
      cape: "#0a0a0c", capeEdge: "#dc2626", belt: "#991b1b", buckle: "#ef4444",
      emblemBg: "#dc2626", emblemFg: "#09090b", glove: "#18181b", blade: "#ef4444",
      eye: "#ff2a2a", glow: "#ef4444", skin: "#0b0b0e", style: "hellbat"
    },
    {
      id: "beyond", name: "بتمن بیاند سایبری", price: 180000, icon: "🚀", accent: "#f43f5e",
      desc: "لباس آینده تمام‌مشکی، نشان نئون‌سرخ و بال‌های جت سایبری به‌جای شنل",
      torso: "#0c0f14", abs: "#0a0c10", plate: "#111827", cowl: "#07090d", ear: "#07090d",
      cape: "#0c0f14", capeEdge: "#f43f5e", belt: "#dc2626", buckle: "#fb7185",
      emblemBg: "#ff1e42", emblemFg: "#ff1e42", glove: "#07090d", blade: "#f43f5e",
      eye: "#ff1e42", glow: "#f43f5e", skin: "#0c0f14", style: "wings"
    },
    {
      id: "gold", name: "شوالیه طلایی ۲۴ عیار", price: 350000, icon: "👑", accent: "#fde047",
      desc: "زره تمام‌طلای ۲۴ عیار با نشان خفاش مشکی، تاج‌نقاب طلایی و شنل سلطنتی",
      torso: "#eab308", abs: "#ca8a04", plate: "#fde047", cowl: "#eab308", ear: "#fde047",
      cape: "#1c1917", capeEdge: "#facc15", belt: "#1c1917", buckle: "#fef08a",
      emblemBg: "#1c1917", emblemFg: "#fde047", glove: "#a16207", blade: "#fef08a",
      eye: "#fef08a", glow: "#fde047", skin: "#e5b899", style: "royal"
    },
    {
      id: "arctic", name: "بتمن یخی قطبی", price: 160000, icon: "❄️", accent: "#38bdf8",
      desc: "زره سفید-کبالت قطبی، راکتور یخی روی سینه، نقاب کریستالی و تیغه‌های فیروزه‌ای",
      torso: "#e2e8f0", abs: "#cbd5e1", plate: "#0284c7", cowl: "#0369a1", ear: "#38bdf8",
      cape: "#0c4a6e", capeEdge: "#38bdf8", belt: "#0284c7", buckle: "#7dd3fc",
      emblemBg: "#38bdf8", emblemFg: "#0f172a", glove: "#0369a1", blade: "#7dd3fc",
      eye: "#67e8f9", glow: "#38bdf8", skin: "#cbd5e1", style: "cryo"
    },
    {
      id: "neon", name: "نئون سایبرپانک", price: 200000, icon: "⚡", accent: "#d946ef",
      desc: "زره بنفش-تیره با رگه‌های نئونی بنفش و فیروزه‌ای، کمربند لیزری و شنل هولوگرافیک",
      torso: "#1e1b4b", abs: "#312e81", plate: "#0f172a", cowl: "#1e1b4b", ear: "#d946ef",
      cape: "#0f172a", capeEdge: "#d946ef", belt: "#06b6d4", buckle: "#e879f9",
      emblemBg: "#22d3ee", emblemFg: "#d946ef", glove: "#0f172a", blade: "#22d3ee",
      eye: "#e879f9", glow: "#22d3ee", skin: "#1e1b4b", style: "cyber"
    },
    {
      id: "stealth", name: "شبح شب رادارگریز", price: 140000, icon: "🕶️", accent: "#4ade80",
      desc: "زره تاکتیکی مات ضدرادار با عینک دید در شب سبز سه‌گانه و کوله‌پشتی عملیات",
      torso: "#1f2924", abs: "#161d1a", plate: "#111614", cowl: "#111614", ear: "#1f2924",
      cape: "#111614", capeEdge: "#22c55e", belt: "#292524", buckle: "#4ade80",
      emblemBg: "#161d1a", emblemFg: "#4ade80", glove: "#0c0f0e", blade: "#4ade80",
      eye: "#4ade80", glow: "#4ade80", skin: "#1a201c", style: "stealth"
    },
    {
      id: "knightmare", name: "شوالیه صحرایی", price: 170000, icon: "🏜️", accent: "#f59e0b",
      desc: "پالتوی بلند جنگی خاکی روی زره مشکی، عینک طوفان کهربایی و شال گردن صحرایی",
      torso: "#785a32", abs: "#5c4424", plate: "#262626", cowl: "#1c1917", ear: "#292524",
      cape: "#926e3f", capeEdge: "#d97706", belt: "#451a03", buckle: "#f59e0b",
      emblemBg: "#f59e0b", emblemFg: "#1c1917", glove: "#44403c", blade: "#fbbf24",
      eye: "#fbbf24", glow: "#f59e0b", skin: "#d6a782", style: "trench"
    },
    {
      id: "lego_joker", name: "جوکر لگویی", price: 150000, icon: "🃏", accent: "#a855f7",
      desc: "دقیقاً مطابق انیمیشن لگو بتمن: موی سبز تیره موج‌دار، لبخند سرخ با دندان طلایی و کراوات جمجمه‌ای",
      torso: "#571a80", abs: "#f27416", plate: "#9b2ed6", cowl: "#186b26", ear: "#289134",
      cape: "#4c1a75", capeEdge: "#340e52", belt: "#340e52", buckle: "#571a80",
      emblemBg: "#6f7b29", emblemFg: "#b5c24a", glove: "#f4edf2", blade: "#f4edf2",
      eye: "#3b1024", glow: "#9b2ed6", skin: "#ece2e6", style: "lego_joker"
    },
    {
      id: "lego_robin", name: "رابین لگویی", price: 120000, icon: "👓", accent: "#22c55e",
      desc: "مینی‌فیگور رابین لگویی (دیک گریسون): موی قهوه‌ای موج‌دار، عینک گرد سبز، شنل زرد و نشان R",
      torso: "#dc2626", abs: "#b91c1c", plate: "#eab308", cowl: "#7c4727", ear: "#9a5a32",
      cape: "#facc15", capeEdge: "#eab308", belt: "#eab308", buckle: "#facc15",
      emblemBg: "#111827", emblemFg: "#facc15", glove: "#16a34a", blade: "#16a34a",
      eye: "#86efac", glow: "#4ade80", skin: "#f4ccb0", style: "lego_robin"
    }
  ];

  // ابزارهای کمکی ساخت مینی‌فیگور لگویی (تنه ذوزنقه‌ای، پرینت خمیده روی سر استوانه‌ای و دست C شکل)
  function legoTrapTorso(g, topW, botW, h, d, cy, col, colSide) {
    const y0 = cy - h / 2, y1 = cy + h / 2, z0 = -d / 2, z1 = d / 2;
    const tx = topW / 2, bx = botW / 2;
    g.quad([-bx, y0, z1], [ bx, y0, z1], [ tx, y1, z1], [-tx, y1, z1], col);
    g.quad([ bx, y0, z0], [-bx, y0, z0], [-tx, y1, z0], [ tx, y1, z0], col);
    g.quad([ bx, y0, z1], [ bx, y0, z0], [ tx, y1, z0], [ tx, y1, z1], colSide);
    g.quad([-bx, y0, z0], [-bx, y0, z1], [-tx, y1, z1], [-tx, y1, z0], colSide);
    g.quad([-tx, y1, z1], [ tx, y1, z1], [ tx, y1, z0], [-tx, y1, z0], colSide);
    g.quad([-bx, y0, z0], [ bx, y0, z0], [ bx, y0, z1], [-bx, y0, z1], colSide);
  }
  function legoCylPatch(g, a0, a1, y0, y1, r, col, segs = 10) {
    for (let i = 0; i < segs; i++) {
      const u0 = a0 + ((a1 - a0) * i) / segs;
      const u1 = a0 + ((a1 - a0) * (i + 1)) / segs;
      g.quad(
        [Math.sin(u0) * r, y0, Math.cos(u0) * r],
        [Math.sin(u1) * r, y0, Math.cos(u1) * r],
        [Math.sin(u1) * r, y1, Math.cos(u1) * r],
        [Math.sin(u0) * r, y1, Math.cos(u0) * r],
        col
      );
    }
  }
  function legoCylArc(g, a0, a1, yFn, halfH, r, col, segs = 12) {
    for (let i = 0; i < segs; i++) {
      const u0 = a0 + ((a1 - a0) * i) / segs;
      const u1 = a0 + ((a1 - a0) * (i + 1)) / segs;
      const y0 = yFn(u0), y1 = yFn(u1);
      g.quad(
        [Math.sin(u0) * r, y0 - halfH, Math.cos(u0) * r],
        [Math.sin(u1) * r, y1 - halfH, Math.cos(u1) * r],
        [Math.sin(u1) * r, y1 + halfH, Math.cos(u1) * r],
        [Math.sin(u0) * r, y0 + halfH, Math.cos(u0) * r],
        col
      );
    }
  }
  function legoHandC(g, cx, cy, cz, col) {
    // مچ کوتاه + پنجه معروف C شکل لگویی با دهانه رو به جلو
    g.cylinder(0.055, 0.055, 0.10, 10, cx, cy + 0.08, cz, col);
    const n = 7;
    const aStart = 0.65, aEnd = Math.PI * 2 - 0.65;
    for (let i = 0; i < n; i++) {
      const ang = aStart + ((aEnd - aStart) * i) / (n - 1);
      g.box(0.055, 0.125, 0.055, cx + Math.sin(ang) * 0.078, cy - 0.02, cz + Math.cos(ang) * 0.078, col);
    }
  }
  function buildLegoMinifigBase(b, lg, ar, opts) {
    // تنه ذوزنقه‌ای کلاسیک لگو + گردن + کمر + سر استوانه‌ای لبه‌پخ
    legoTrapTorso(b, 0.56, 0.68, 0.64, 0.34, 1.07, opts.torso, opts.torsoSide);
    b.cylinder(0.11, 0.11, 0.10, 12, 0, 1.43, 0, opts.skin);
    b.box(0.56, 0.14, 0.30, 0, 0.67, 0, opts.hips);
    b.box(0.06, 0.22, 0.27, 0, 0.50, 0, opts.hips);
    b.cylinder(0.25, 0.25, 0.38, 22, 0, 1.66, 0, opts.skin);
    b.cylinder(0.222, 0.25, 0.036, 22, 0, 1.868, 0, opts.skin);
    b.cylinder(0.25, 0.222, 0.036, 22, 0, 1.452, 0, opts.skin);

    // پاهای مکعبی استاندارد لگو (ارتفاع تا y = 0 روی زمین)
    lg.box(0.24, 0.28, 0.28, 0, -0.16, 0, opts.legTop);
    lg.box(0.24, 0.22, 0.28, 0, -0.40, 0, opts.legMid);
    lg.box(0.24, 0.16, 0.36, 0, -0.54, 0.04, opts.boot);

    // بازوهای گرد لگویی چسبیده به شانه + نوار آستین/مچ + پنجه C شکل
    ar.cylinder(0.105, 0.105, 0.18, 12, -0.05, -0.03, 0, opts.sleeve, "x");
    ar.box(0.18, 0.26, 0.20, -0.04, -0.16, 0.01, opts.sleeve);
    ar.box(0.17, 0.18, 0.19, -0.02, -0.34, 0.04, opts.sleeve);
    if (opts.cuff) ar.box(0.188, 0.075, 0.208, -0.02, -0.34, 0.04, opts.cuff);
    legoHandC(ar, -0.02, -0.50, 0.05, opts.hand);
  }
  // تکسچرهای نهایی v7: چهره واقعی فیلم پاک‌سازی‌شده + تنه برداری HD سوپراسمپل‌شده (۱۰۲۴×۱۰۲۴) + تکسچر براق موج موی سبز زمردی
  const legoJokerFaceTex = makeDataUriTex("data:image/jpeg;base64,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", "#f2ebef");
  const legoJokerTorsoTex = makeDataUriTex("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAIAAgADASIAAhEBAxEB/8QAHQABAAICAwEBAAAAAAAAAAAAAAcIAQYCBQkEA//EAFcQAAEDAwEEBwQECgcFBQgBBQEAAgMEBREGBxIhMQgTQVFhcYEUIpGhFzJCkxUjM1JVYnKCscEYQ1eSotHSFiRTVrJUY5TT4TQ1N3N1o7PC8AklJjaD/8QAHAEBAAICAwEAAAAAAAAAAAAAAAYHAQUCAwQI/8QARBEAAQIDAwgHBgQFAwUBAQAAAQACAwQRBQYhEjFBUWGRocETFCJxgbHRBxUyQlLwFmKS4SNTcqKyJdLxJDNjgsJU4v/aAAwDAQACEQMRAD8ApuiIrtU4RERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERFjeb3pvN70RZRY3h3pkIiyixkLOcoiIusvF/t9oilbNVQtqREZIoXkgvPHA4d5GFqX0lV/6JpvvHLXTVrSkm/Iivx2Y76Zl54s1CgnJccVICLQPpKuH6IpvvHJ9JVw/RFN945eb8QyH1ncfRdXvCBr4Fb+i0D6Srh+iKb7xyfSVcP0RTfeOT8QyH1ncfRPeEDXwK39FoH0lXD9EU33jk+kq4fomm+8csfiGQ+s7j6J7wga+BW/oo/8ApKr/ANE033rk+kqv/RNN965PxDZ/1ncfRPeEDXwKkBFoH0k3D9EU/wB45PpJuP6Ip/vHJ+IbP+vgfRPeEDXwK39FoH0k3H9EU/3jk+km4/oin+8cn4hs/wCvgfRPeEDXwK39FoH0k3H9EU/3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", "#52187d");
  const legoJokerHairTex = makeDataUriTex("data:image/jpeg;base64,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", "#147824");

  // سر کلاسیک و گرد پخ‌دار لگو (۴۸ بخشی × ۷ حلقه انحنای نرم بالا و پایین — دقیقاً مثل قالب واقعی ABS لگو، نه قوطی لبه تیز!)
  const legoJokerHeadGeo = (() => {
    const pos = [], norm = [], uv = [];
    const segs = 48;
    // پروفیل عمودی با پخ گرد نرم بالا و پایین: [y, radius, vTex, slopeNy]
    const prof = [
      [1.882, 0.228, 0.00,  0.65],
      [1.874, 0.248, 0.02,  0.38],
      [1.860, 0.258, 0.05,  0.12],
      [1.668, 0.258, 0.50,  0.00],
      [1.478, 0.258, 0.95, -0.12],
      [1.464, 0.248, 0.98, -0.38],
      [1.454, 0.226, 1.00, -0.68],
    ];
    for (let j = 0; j < prof.length - 1; j++) {
      const [y0, r0, v0, ny0] = prof[j];
      const [y1, r1, v1, ny1] = prof[j + 1];
      const rn0 = Math.sqrt(Math.max(0.01, 1 - ny0 * ny0));
      const rn1 = Math.sqrt(Math.max(0.01, 1 - ny1 * ny1));
      for (let i = 0; i < segs; i++) {
        const a0 = -Math.PI + (Math.PI * 2 * i) / segs;
        const a1 = -Math.PI + (Math.PI * 2 * (i + 1)) / segs;
        const u0 = i / segs, u1 = (i + 1) / segs;
        const s0 = Math.sin(a0), c0 = Math.cos(a0);
        const s1 = Math.sin(a1), c1 = Math.cos(a1);
        pos.push(
          s0*r0, y0, c0*r0,  s0*r1, y1, c0*r1,  s1*r1, y1, c1*r1,
          s0*r0, y0, c0*r0,  s1*r1, y1, c1*r1,  s1*r0, y0, c1*r0
        );
        norm.push(
          s0*rn0, ny0, c0*rn0,  s0*rn1, ny1, c0*rn1,  s1*rn1, ny1, c1*rn1,
          s0*rn0, ny0, c0*rn0,  s1*rn1, ny1, c1*rn1,  s1*rn0, ny0, c1*rn0
        );
        uv.push(u0, v0, u0, v1, u1, v1,  u0, v0, u1, v1, u1, v0);
      }
    }
    return makeLegoTexGeo(pos, norm, uv);
  })();

  // صفحه جلویی ذوزنقه‌ای تنه با تکسچر سوپراسمپل‌شده‌ی کاملاً تمیز و شارپ
  const legoJokerTorsoGeo = makeLegoTexGeo(
    [-0.28, 1.39, 0.1725,  -0.34, 0.75, 0.1725,   0.34, 0.75, 0.1725,
     -0.28, 1.39, 0.1725,   0.34, 0.75, 0.1725,   0.28, 1.39, 0.1725],
    [0,0,1, 0,0,1, 0,0,1,  0,0,1, 0,0,1, 0,0,1],
    [0.088,0, 0,1, 1,1,  0.088,0, 1,1, 0.912,0]
  );

  // قالب موی چندلایه‌ی واقعی ۲۸ دسته‌موی ضخیم، پخ‌دار و براق + پوسته‌ی چسبیده‌ی خط رویش (بدون فرم کاپ‌کیکی و بدون لوله‌ی باریک!)
  const legoJokerHairGeo = (() => {
    const pos = [], norm = [], uv = [];
    function pushQuad(a, b, c, d, na, nb, nc, nd, ua, ub, uc, ud) {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      norm.push(...na, ...nb, ...nc, ...na, ...nc, ...nd);
      uv.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
    }

    // ۱) پوسته‌ی پایه درونی چسبیده به سر با خط رویش هفتی (Widow's peak)، قوس پیشانی و پوشش کامل شقیقه/پشت سر
    const cU = 36, cV = 10;
    const capP = [], capN = [];
    for (let j = 0; j <= cV; j++) {
      const v = j / cV;
      const rP = [], rN = [];
      for (let i = 0; i <= cU; i++) {
        const u = i / cU;
        const th = (u - 0.5) * Math.PI * 2;
        const absT = Math.abs(th);
        const frontV = Math.exp(-Math.pow(th / 0.30, 2));
        const browArch = Math.exp(-Math.pow((absT - 0.56) / 0.25, 2));
        const sideDrop = 1.0 / (1.0 + Math.exp(-(absT - 0.90) * 9.0));
        const backDrop = Math.pow(Math.sin(th * 0.5), 2);
        const yBot = 1.884 - frontV * 0.068 + browArch * 0.015 - sideDrop * 0.168 - backDrop * 0.066;
        const yTop = 2.185;
        const ph = v * Math.PI * 0.5;
        const sideEx = Math.pow(Math.abs(Math.sin(th)), 1.3) * 0.068 * Math.sin(v * Math.PI);
        const rad = 0.266 * Math.cos(Math.pow(v, 1.45) * Math.PI * 0.5) + 0.048 * Math.sin(v * Math.PI) + sideEx;
        const cz = -0.048 * Math.pow(v, 0.9);
        const x = Math.sin(th) * rad;
        const z = cz + Math.cos(th) * rad * (1.0 + 0.08 * backDrop * Math.sin(v * Math.PI));
        const y = yBot + (yTop - yBot) * Math.pow(Math.sin(ph), 0.85);
        rP.push([x, y, z]);
        let nx = x, ny = (y - 1.86) * 0.9, nz = z + 0.04;
        const nl = Math.hypot(nx, ny, nz) || 1;
        rN.push([nx / nl, ny / nl, nz / nl]);
      }
      capP.push(rP); capN.push(rN);
    }
    for (let j = 0; j < cV; j++) {
      for (let i = 0; i < cU; i++) {
        // قسمت درونی پوسته روی دره‌های تیره‌تر تکسچر مو (u نزدیک 0.05..0.20)
        pushQuad(
          capP[j][i], capP[j][i + 1], capP[j + 1][i + 1], capP[j + 1][i],
          capN[j][i], capN[j][i + 1], capN[j + 1][i + 1], capN[j + 1][i],
          [0.08, 0.92 - j * 0.04], [0.16, 0.92 - j * 0.04], [0.16, 0.88 - j * 0.04], [0.08, 0.88 - j * 0.04]
        );
      }
    }

    // ۲) سازنده‌ی یک دسته‌موی ضخیم، پخ‌دار-قطره‌ای (Teardrop Ridge Cross-section) با نرمال کاملاً نرم و براق!
    function addSculptedLock(p0, p1, p2, w0, w1, h0, h1, ridgePinch = 0.28) {
      const steps = 10, sides = 12;
      const ringsP = [], ringsN = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, mt = 1 - t;
        const px = mt*mt*p0[0] + 2*mt*t*p1[0] + t*t*p2[0];
        const py = mt*mt*p0[1] + 2*mt*t*p1[1] + t*t*p2[1];
        const pz = mt*mt*p0[2] + 2*mt*t*p1[2] + t*t*p2[2];
        let tx = 2*mt*(p1[0]-p0[0]) + 2*t*(p2[0]-p1[0]);
        let ty = 2*mt*(p1[1]-p0[1]) + 2*t*(p2[1]-p1[1]);
        let tz = 2*mt*(p1[2]-p0[2]) + 2*t*(p2[2]-p1[2]);
        const tl = Math.hypot(tx, ty, tz) || 1; tx/=tl; ty/=tl; tz/=tl;

        // بردار «رو به بیرون» نسبت به مرکز سر تا لبه براق و تیز-قطره‌ای هر دسته دقیقاً رو به بیننده باشد!
        let ox = px, oy = py - 1.84, oz = pz + 0.04;
        const ol = Math.hypot(ox, oy, oz) || 1; ox/=ol; oy/=ol; oz/=ol;
        // بردار عرضی عمود بر مسیر و بردار بیرون
        let rx = ty*oz - tz*oy, ry = tz*ox - tx*oz, rz = tx*oy - ty*ox;
        let rl = Math.hypot(rx, ry, rz);
        if (rl < 0.05) { rx = 1; ry = 0; rz = 0; rl = 1; }
        rx/=rl; ry/=rl; rz/=rl;
        // بردار بیرونِ متعامدشده
        let bx = ry*tz - rz*ty, by = rz*tx - rx*tz, bz = rx*ty - ry*tx;
        const bl = Math.hypot(bx, by, bz) || 1; bx/=bl; by/=bl; bz/=bl;

        // پروفیل ضخیم شکم‌دار وسط + نوک گرد تراشیده (قالب واقعی پلاستیک لگو)
        const swell = 1.0 + 0.16 * Math.sin(t * Math.PI);
        const tipFade = t > 0.78 ? Math.pow(Math.max(0.06, 1.0 - (t - 0.78) / 0.22), 0.62) : 1.0;
        const rw = (w0 + (w1 - w0) * t) * swell * tipFade;
        const rh = (h0 + (h1 - h0) * t) * swell * tipFade;

        const rP = [], rN = [];
        for (let j = 0; j <= sides; j++) {
          const ang = (j / sides) * Math.PI * 2;
          // شکل قطره‌ای با تیغه‌ی نرم براق روی سطح بیرونی (ca=0, sa=+1)
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const crest = sa > 0 ? Math.pow(sa, 1.0 - ridgePinch) : -Math.pow(-sa, 1.0 + ridgePinch * 0.4);
          const pinchW = 1.0 - (sa > 0 ? ridgePinch * 0.52 * sa : 0.0);
          const lx = ca * rw * pinchW;
          const ly = crest * rh;
          rP.push([px + rx*lx + bx*ly, py + ry*lx + by*ly, pz + rz*lx + bz*ly]);
          let nx = rx*ca/Math.max(0.01, rw) + bx*sa/Math.max(0.01, rh);
          let ny = ry*ca/Math.max(0.01, rw) + by*sa/Math.max(0.01, rh);
          let nz = rz*ca/Math.max(0.01, rw) + bz*sa/Math.max(0.01, rh);
          const nl = Math.hypot(nx, ny, nz) || 1;
          rN.push([nx/nl, ny/nl, nz/nl]);
        }
        ringsP.push(rP); ringsN.push(rN);
      }
      for (let i = 0; i < steps; i++) {
        const v0 = 1.0 - i / steps, v1 = 1.0 - (i + 1) / steps;
        for (let j = 0; j < sides; j++) {
          // u=0.5 دقیقاً روی تاج بیرونی براق (sa=+1 -> j≈sides/4) و u=0/1 داخل دره‌های تیره!
          const a0 = (j / sides) * Math.PI * 2, a1 = ((j + 1) / sides) * Math.PI * 2;
          const u0 = 0.5 + 0.48 * Math.sin(a0);
          const u1 = 0.5 + 0.48 * Math.sin(a1);
          pushQuad(
            ringsP[i][j], ringsP[i][j + 1], ringsP[i + 1][j + 1], ringsP[i + 1][j],
            ringsN[i][j], ringsN[i][j + 1], ringsN[i + 1][j + 1], ringsN[i + 1][j],
            [u0, v0], [u1, v0], [u1, v1], [u0, v1]
          );
        }
      }
    }

    // ردیف ۱ — تاج بادبزنی اصلی جلو (۷ دسته پهن‌تر، پرحجم‌تر و بهم‌چسبیده‌تر — دقیقاً شبیه قالب یکپارچه موی عکس، بدون شکاف بین نوک‌ها!)
    addSculptedLock([ 0.000, 1.825, 0.244], [ 0.000, 2.080, 0.165], [ 0.000, 2.195, -0.065], 0.092, 0.068, 0.076, 0.056, 0.30);
    addSculptedLock([-0.078, 1.854, 0.228], [-0.145, 2.092, 0.140], [-0.168, 2.212, -0.060], 0.094, 0.068, 0.076, 0.056, 0.30);
    addSculptedLock([ 0.078, 1.854, 0.228], [ 0.145, 2.092, 0.140], [ 0.168, 2.212, -0.060], 0.094, 0.068, 0.076, 0.056, 0.30);
    addSculptedLock([-0.150, 1.858, 0.194], [-0.268, 2.080, 0.096], [-0.298, 2.192, -0.070], 0.094, 0.066, 0.076, 0.054, 0.28);
    addSculptedLock([ 0.150, 1.858, 0.194], [ 0.268, 2.080, 0.096], [ 0.298, 2.192, -0.070], 0.094, 0.066, 0.076, 0.054, 0.28);
    addSculptedLock([-0.212, 1.838, 0.130], [-0.352, 2.020, 0.036], [-0.402, 2.112, -0.092], 0.088, 0.058, 0.072, 0.048, 0.28);
    addSculptedLock([ 0.212, 1.838, 0.130], [ 0.352, 2.020, 0.036], [ 0.402, 2.112, -0.092], 0.088, 0.058, 0.072, 0.048, 0.28);

    // ردیف ۲ — بال‌های پلکانی جانبی چپ و راست (پهن و هم‌پوشان بدون فاصله هوا!)
    for (const sgn of [-1, 1]) {
      addSculptedLock([sgn*0.232, 1.808,  0.052], [sgn*0.378, 1.938, -0.015], [sgn*0.422, 2.012, -0.130], 0.084, 0.056, 0.070, 0.046, 0.26);
      addSculptedLock([sgn*0.242, 1.770, -0.018], [sgn*0.358, 1.862, -0.078], [sgn*0.388, 1.915, -0.185], 0.078, 0.052, 0.064, 0.044, 0.26);
      addSculptedLock([sgn*0.238, 1.730, -0.072], [sgn*0.324, 1.788, -0.135], [sgn*0.340, 1.820, -0.232], 0.072, 0.048, 0.060, 0.040, 0.24);
      addSculptedLock([sgn*0.242, 1.738,  0.088], [sgn*0.286, 1.792, -0.018], [sgn*0.295, 1.782, -0.165], 0.062, 0.044, 0.054, 0.038, 0.22);
    }

    // ردیف ۳ — حجم کامل تاج میانی و پشت سر (پرپشت و یک‌تکه ۳۶۰ درجه!)
    const midXs = [-0.22, -0.11, 0.0, 0.11, 0.22];
    for (const mx of midXs) {
      const lift = 0.028 * (1 - Math.abs(mx) * 3.0);
      addSculptedLock([mx*0.86, 1.96, 0.04], [mx*1.22, 2.16 + lift, -0.11], [mx*1.16, 2.13 + lift, -0.29], 0.094, 0.068, 0.078, 0.056, 0.26);
    }
    const backXs = [-0.22, -0.11, 0.0, 0.11, 0.22];
    for (const bx of backXs) {
      addSculptedLock([bx*0.95, 1.88, -0.12], [bx*1.14, 1.96, -0.26], [bx*1.02, 1.85, -0.34], 0.090, 0.064, 0.074, 0.052, 0.24);
    }
    for (const nx of [-0.14, 0.0, 0.14]) {
      addSculptedLock([nx, 1.79, -0.18], [nx*1.08, 1.78, -0.29], [nx*0.92, 1.66, -0.285], 0.084, 0.058, 0.068, 0.048, 0.20);
    }

    return makeLegoTexGeo(pos, norm, uv);
  })();

  // کره‌ی کاملاً نرم (۲۴×۱۴) و استوانه‌ی نرم پرورتکس برای شانه‌ها و بازوهای براق پلاستیکی بدون تیزی یا چندوجهی!
  function addSmoothSphere(g, r, cx, cy, cz, colHex, segU = 24, segV = 14) {
    const rgb = typeof colHex === "string" ? hexToRgb(colHex) : colHex;
    function pt(u, v) {
      const th = u * Math.PI * 2, ph = v * Math.PI;
      const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
      return { p: [cx + nx * r, cy + ny * r, cz + nz * r], n: [nx, ny, nz] };
    }
    for (let j = 0; j < segV; j++) {
      for (let i = 0; i < segU; i++) {
        const a = pt(i / segU, j / segV), b = pt((i + 1) / segU, j / segV);
        const c = pt((i + 1) / segU, (j + 1) / segV), d = pt(i / segU, (j + 1) / segV);
        g.pos.push(...a.p, ...b.p, ...c.p, ...a.p, ...c.p, ...d.p);
        g.norm.push(...a.n, ...b.n, ...c.n, ...a.n, ...c.n, ...d.n);
        g.col.push(...rgb, ...rgb, ...rgb, ...rgb, ...rgb, ...rgb);
      }
    }
  }
  function addSmoothArmTube(g, p0, p1, r0, r1, colHex, segs = 24) {
    const rgb = typeof colHex === "string" ? hexToRgb(colHex) : colHex;
    let dx = p1[0]-p0[0], dy = p1[1]-p0[1], dz = p1[2]-p0[2];
    const len = Math.hypot(dx, dy, dz) || 1; dx/=len; dy/=len; dz/=len;
    let ux = 0, uy = 0, uz = 1;
    if (Math.abs(dz) > 0.9) { ux = 1; uy = 0; uz = 0; }
    let rx = dy*uz - dz*uy, ry = dz*ux - dx*uz, rz = dx*uy - dy*ux;
    const rl = Math.hypot(rx, ry, rz) || 1; rx/=rl; ry/=rl; rz/=rl;
    const bx = ry*dz - rz*dy, by = rz*dx - rx*dz, bz = rx*dy - ry*dx;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const n0 = [rx*c0 + bx*s0, ry*c0 + by*s0, rz*c0 + bz*s0];
      const n1 = [rx*c1 + bx*s1, ry*c1 + by*s1, rz*c1 + bz*s1];
      const v00 = [p0[0]+n0[0]*r0, p0[1]+n0[1]*r0, p0[2]+n0[2]*r0];
      const v01 = [p0[0]+n1[0]*r0, p0[1]+n1[1]*r0, p0[2]+n1[2]*r0];
      const v10 = [p1[0]+n0[0]*r1, p1[1]+n0[1]*r1, p1[2]+n0[2]*r1];
      const v11 = [p1[0]+n1[0]*r1, p1[1]+n1[1]*r1, p1[2]+n1[2]*r1];
      g.pos.push(...v00, ...v01, ...v11, ...v00, ...v11, ...v10);
      g.norm.push(...n0, ...n1, ...n1, ...n0, ...n1, ...n0);
      g.col.push(...rgb, ...rgb, ...rgb, ...rgb, ...rgb, ...rgb);
    }
    // درپوش گرد پایین مچ دست
    const capN = [dx, dy, dz];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const n0 = [rx*Math.cos(a0)+bx*Math.sin(a0), ry*Math.cos(a0)+by*Math.sin(a0), rz*Math.cos(a0)+bz*Math.sin(a0)];
      const n1 = [rx*Math.cos(a1)+bx*Math.sin(a1), ry*Math.cos(a1)+by*Math.sin(a1), rz*Math.cos(a1)+bz*Math.sin(a1)];
      g.pos.push(...p1, p1[0]+n0[0]*r1, p1[1]+n0[1]*r1, p1[2]+n0[2]*r1, p1[0]+n1[0]*r1, p1[1]+n1[1]*r1, p1[2]+n1[2]*r1);
      g.norm.push(...capN, ...capN, ...capN);
      g.col.push(...rgb, ...rgb, ...rgb);
    }
  }

  function buildLegoJokerMeshes(s) {
    const b = new GeoBuilder();
    const gl = new GeoBuilder();
    const ey = new GeoBuilder();
    const cp = new GeoBuilder();
    const lg = new GeoBuilder();
    const ar = new GeoBuilder();

    // تنه ذوزنقه‌ای بنفش سلطنتی (#52187d) با شانه‌های لبه گرد نرم (بدون جعبه لبه تیز!)
    legoTrapTorso(b, 0.56, 0.68, 0.64, 0.34, 1.07, "#52187d", "#45136a");
    addSmoothArmTube(b, [-0.275, 1.385, -0.14], [-0.275, 1.385, 0.14], 0.022, 0.022, "#4a1572", 14);
    addSmoothArmTube(b, [ 0.275, 1.385, -0.14], [ 0.275, 1.385, 0.14], 0.022, 0.022, "#4a1572", 14);
    // گردن و کمر هماهنگ بنفش سلطنتی
    b.cylinder(0.118, 0.118, 0.10, 20, 0, 1.43, 0, "#f2ebef");
    b.box(0.56, 0.14, 0.30, 0, 0.67, 0, "#4a1572");
    b.box(0.06, 0.22, 0.27, 0, 0.50, 0, "#4a1572");

    // هسته داخلی و درپوش هم‌رنگ دقیق پورسلن سر (#f2ebef)
    b.cylinder(0.228, 0.244, 0.024, 32, 0, 1.872, 0, "#f2ebef");
    b.cylinder(0.244, 0.226, 0.024, 32, 0, 1.454, 0, "#e2d6dc");
    b.cylinder(0.245, 0.245, 0.39, 28, 0, 1.666, 0, "#f2ebef");

    // پاهای ساده بنفش سلطنتی هماهنگ با کت
    lg.box(0.24, 0.28, 0.28, 0, -0.16, 0, "#52187d");
    lg.box(0.24, 0.22, 0.28, 0, -0.40, 0, "#52187d");
    lg.box(0.24, 0.16, 0.36, 0, -0.54, 0.04, "#46146b");

    // شانه، بازو و ساعد کاملاً نرم و یکپارچه (کره ۲۴×۱۴ + استوانه نرم پرورتکس) + دست سفید C شکل!
    addSmoothSphere(ar, 0.112, -0.106, -0.056, 0.0, "#52187d", 24, 14);
    addSmoothArmTube(ar, [-0.102, -0.058, 0.0], [-0.072, -0.265, 0.015], 0.106, 0.098, "#52187d", 24);
    addSmoothSphere(ar, 0.098, -0.072, -0.265, 0.015, "#52187d", 20, 12);
    addSmoothArmTube(ar, [-0.072, -0.265, 0.015], [-0.044, -0.445, 0.048], 0.096, 0.088, "#52187d", 24);
    legoHandC(ar, -0.040, -0.515, 0.052, "#f2ebef");

    // دنباله تمیز کت فراک بنفش پشت کمر
    b.box(0.026, 0.60, 0.015, 0, 1.06, -0.173, "#300b4d");
    cp.quad([-0.30, -0.54, -0.01], [-0.04, -0.54, -0.01], [-0.08, -0.96, -0.04], [-0.34, -0.92, -0.04], "#4b1673");
    cp.quad([ 0.04, -0.54, -0.01], [ 0.30, -0.54, -0.01], [ 0.34, -0.92, -0.04], [ 0.08, -0.96, -0.04], "#4b1673");

    return {
      body: b.build(), glow: gl.build(), eyes: ey.build(), cape: cp.build(), leg: lg.build(), arm: ar.build(),
      texHeadGeo: legoJokerHeadGeo, texHeadTex: legoJokerFaceTex,
      texTorsoGeo: legoJokerTorsoGeo, texTorsoTex: legoJokerTorsoTex,
      texHairGeo: legoJokerHairGeo, texHairTex: legoJokerHairTex
    };
  }
  function buildLegoRobinMeshes(s) {
    const b = new GeoBuilder();
    const gl = new GeoBuilder();
    const ey = new GeoBuilder();
    const cp = new GeoBuilder();
    const lg = new GeoBuilder();
    const ar = new GeoBuilder();

    // رابین لگویی مطابق عکس ارسالی: جلیقه قرمز، آستین سبز با مچ روشن، شورت کوتاه و چکمه سبز + پای برهنه، شنل زرد و عینک گرد سبز!
    buildLegoMinifigBase(b, lg, ar, {
      torso: "#dc2626", torsoSide: "#b91c1c", skin: "#f4ccb0", hips: "#16a34a",
      legTop: "#f4ccb0", legMid: "#f4ccb0", boot: "#16a34a",
      sleeve: "#22c55e", cuff: "#d1fae5", hand: "#16a34a"
    });
    // شورت کوتاه سبز روی بالای ران + نوار سرآستین بوت سبز تیره
    lg.box(0.246, 0.11, 0.286, 0, -0.075, 0, "#16a34a");
    lg.box(0.252, 0.055, 0.292, 0, -0.35, 0, "#15803d");
    lg.box(0.244, 0.095, 0.284, 0, -0.42, 0, "#16a34a");

    // یقه مثلثی زرد + چاک گردن + ۳ بند افقی طلایی وسط سینه
    b.quad([-0.24, 1.38, 0.178], [-0.04, 1.38, 0.178], [-0.11, 1.24, 0.178], [-0.21, 1.27, 0.178], "#eab308");
    b.quad([ 0.04, 1.38, 0.178], [ 0.24, 1.38, 0.178], [ 0.21, 1.27, 0.178], [ 0.11, 1.24, 0.178], "#eab308");
    b.quad([-0.06, 1.38, 0.179], [ 0.06, 1.38, 0.179], [ 0.00, 1.24, 0.179], [ 0.00, 1.24, 0.179], "#f4ccb0");
    b.box(0.022, 0.24, 0.016, 0, 1.12, 0.176, "#1c1917");
    for (const ly of [1.20, 1.12, 1.04]) {
      b.box(0.155, 0.048, 0.016, 0, ly, 0.176, "#1c1917");
      b.box(0.130, 0.028, 0.018, 0, ly, 0.181, "#facc15");
    }
    // نشان بیضی مشکی «R» روی سینه سمت راست بیننده (دقیقاً مثل عکس!)
    b.cylinder(0.088, 0.088, 0.016, 16, 0.178, 1.13, 0.178, "#111827", "z");
    b.cylinder(0.068, 0.068, 0.018, 16, 0.178, 1.13, 0.182, "#dc2626", "z");
    b.box(0.019, 0.088, 0.018, 0.152, 1.13, 0.190, "#111827"); // ستون R
    b.box(0.052, 0.018, 0.018, 0.176, 1.164, 0.190, "#111827"); // سر R
    b.box(0.050, 0.018, 0.018, 0.176, 1.128, 0.190, "#111827"); // وسط R
    b.box(0.018, 0.040, 0.018, 0.198, 1.148, 0.190, "#111827"); // حلقه R
    b.quad([0.168, 1.124, 0.199], [0.186, 1.124, 0.199], [0.208, 1.088, 0.199], [0.190, 1.088, 0.199], "#111827"); // پایه کج R

    // کمربند طلایی دور کمر با سگک گرد و جیب‌ها
    b.box(0.688, 0.115, 0.356, 0, 0.805, 0, "#eab308");
    for (const px of [-0.26, -0.15, 0.15, 0.26]) b.box(0.022, 0.116, 0.02, px, 0.805, 0.179, "#422006");
    b.cylinder(0.068, 0.068, 0.025, 14, 0, 0.805, 0.182, "#422006", "z");
    b.cylinder(0.048, 0.048, 0.028, 14, 0, 0.805, 0.186, "#facc15", "z");

    // یقه شنل پارچه‌ای زرد دور گردن و روی شانه‌ها (ثابت روی بدن) + دنباله شنل زرد پهن پشت کمر
    b.box(0.68, 0.055, 0.38, 0, 1.405, -0.01, "#facc15");
    b.box(0.46, 0.048, 0.14, 0, 1.395, 0.16, "#fde047");
    cp.quad([-0.34, 0.02, 0], [0.34, 0.02, 0], [0.46, -0.96, -0.05], [-0.46, -0.96, -0.05], "#facc15");
    cp.quad([0.34, 0.02, -0.025], [-0.34, 0.02, -0.025], [-0.46, -0.96, -0.075], [0.46, -0.96, -0.075], "#eab308");
    cp.box(0.92, 0.06, 0.032, 0, -0.96, -0.062, "#eab308");

    // موی قهوه‌ای موج‌دار و پف‌دار رابین لگویی (پشت گرد و موج بزرگ سمت چپ تصویر!)
    b.cylinder(0.278, 0.278, 0.17, 20, 0, 1.875, -0.015, "#7c4727");
    b.cylinder(0.276, 0.266, 0.24, 18, 0, 1.77, -0.055, "#542d15");
    b.cylinder(0.11, 0.10, 0.21, 12, -0.22, 1.78, -0.05, "#7c4727");
    b.cylinder(0.11, 0.10, 0.21, 12,  0.22, 1.78, -0.05, "#7c4727");
    // موج بلند سمت چپ (-X) که به راست (+X) شانه شده + شیارهای برجسته هایلایت
    b.box(0.50, 0.13, 0.34, 0.00, 1.945, 0.01, "#7c4727");
    b.box(0.30, 0.13, 0.30, -0.12, 2.02, 0.03, "#9a5a32");
    b.box(0.17, 0.11, 0.22, -0.17, 2.085, 0.05, "#7c4727");
    b.box(0.25, 0.085, 0.26, 0.11, 1.985, 0.02, "#9a5a32");
    b.box(0.42, 0.046, 0.07, -0.02, 1.91, 0.20, "#542d15");
    b.box(0.30, 0.044, 0.07, -0.08, 1.96, 0.19, "#9a5a32");
    // ابروی قهوه‌ای ظریف بالای عینک سمت راست بیننده
    legoCylArc(b, 0.24, 0.56, a => 1.815 + Math.sin((a - 0.24) * 9.5) * 0.015, 0.011, 0.255, "#542d15", 6);

    // عینک گرد بزرگ مشکی با چشم‌های سبز درشت و نقطه نورانی سبز روشن (دقیقاً مطابق عکس!)
    legoCylPatch(b, -Math.PI, Math.PI, 1.645, 1.718, 0.256, "#111827", 24);
    b.box(0.075, 0.048, 0.065, 0, 1.69, 0.254, "#111827");
    for (const gx of [-0.116, 0.116]) {
      b.cylinder(0.126, 0.126, 0.096, 20, gx, 1.675, 0.225, "#111827", "z");
      b.cylinder(0.102, 0.102, 0.006, 20, gx, 1.675, 0.273, "#064e3b", "z");
      b.cylinder(0.094, 0.094, 0.006, 20, gx, 1.675, 0.277, "#22c55e", "z");
      b.cylinder(0.062, 0.062, 0.006, 18, gx, 1.668, 0.281, "#050a08", "z");
      ey.cylinder(0.023, 0.023, 0.006, 12, gx - 0.022, 1.692, 0.285, "#86efac", "z");
    }

    // لبخند باز و شاد رابین لگویی زیر عینک
    const grinY = (a) => 1.505 + 0.085 * a * a;
    legoCylArc(b, -0.42, 0.42, grinY, 0.036, 0.254, "#18181b", 10);
    legoCylArc(ey, -0.34, 0.34, a => grinY(a) + 0.011, 0.016, 0.257, "#ffffff", 10);
    legoCylArc(b, -0.22, 0.22, a => grinY(a) - 0.014, 0.011, 0.257, "#f43f5e", 6);

    return { body: b.build(), glow: gl.build(), eyes: ey.build(), cape: cp.build(), leg: lg.build(), arm: ar.build() };
  }

  function buildBatSuitMeshes(s) {
    if (s.style === "lego_joker") return buildLegoJokerMeshes(s);
    if (s.style === "lego_robin") return buildLegoRobinMeshes(s);
    const b = new GeoBuilder();
    const gl = new GeoBuilder();
    const ey = new GeoBuilder();
    const cp = new GeoBuilder();
    const lg = new GeoBuilder();
    const ar = new GeoBuilder();

    // تنه عضلانی و صفحات زرهی سینه + سرشانه مخصوص هر لباس
    b.box(0.68, 0.43, 0.37, 0, 1.18, 0, s.torso);
    b.box(0.56, 0.34, 0.33, 0, 0.84, 0, s.abs);
    b.box(0.24, 0.21, 0.08, -0.16, 1.21, 0.17, s.plate);
    b.box(0.24, 0.21, 0.08,  0.16, 1.21, 0.17, s.plate);
    b.box(0.78, 0.18, 0.35, 0, 1.33, 0, s.cowl);
    // سرشانه و اکسسوری‌های سه‌بعدی خاص هر لباس!
    if (s.style === "hellbat") {
      // شانه‌های تیغ‌دار جهنمی + رگه‌های سرخ
      for (const sx of [-0.46, 0.46]) {
        b.box(0.22, 0.24, 0.38, sx, 1.39, 0, "#050507");
        gl.box(0.08, 0.22, 0.12, sx * 1.15, 1.54, 0, s.glow);
      }
      gl.box(0.46, 0.05, 0.05, 0, 1.02, 0.185, s.glow);
      gl.box(0.38, 0.05, 0.05, 0, 0.88, 0.175, s.glow);
    } else if (s.style === "wings") {
      // جت‌پک دوقلوی پشت بتمن بیاند + نوارهای نئونی روی بازو و سینه
      b.box(0.48, 0.48, 0.20, 0, 1.15, -0.22, "#111827");
      gl.cylinder(0.09, 0.11, 0.22, 10, -0.15, 0.90, -0.25, s.glow);
      gl.cylinder(0.09, 0.11, 0.22, 10,  0.15, 0.90, -0.25, s.glow);
    } else if (s.style === "royal") {
      // شانه‌های پهن طلایی و نشان سلطنتی برجسته
      for (const sx of [-0.44, 0.44]) {
        b.box(0.20, 0.20, 0.38, sx, 1.38, 0, "#fde047");
        gl.box(0.22, 0.06, 0.40, sx, 1.49, 0, "#fef08a");
      }
    } else if (s.style === "cryo") {
      // راکتور کریستالی شش‌ضلعی یخی وسط سینه + سرشانه‌های یخی
      gl.cylinder(0.11, 0.11, 0.08, 6, 0, 1.19, 0.21, "#67e8f9", "z");
      for (const sx of [-0.44, 0.44]) b.box(0.18, 0.18, 0.34, sx, 1.38, 0, "#e2e8f0");
    } else if (s.style === "cyber") {
      // پروژکتورهای نئونی روی شانه‌ها و نوار دنده‌ای بنفش-فیروزه‌ای
      for (const sx of [-0.43, 0.43]) gl.box(0.14, 0.10, 0.30, sx, 1.44, 0, "#d946ef");
      gl.box(0.50, 0.045, 0.05, 0, 1.00, 0.18, "#22d3ee");
      gl.box(0.42, 0.045, 0.05, 0, 0.85, 0.17, "#d946ef");
    } else if (s.style === "stealth") {
      // کوله تاکتیکی دو کپسوله پشت لباس
      b.box(0.46, 0.46, 0.22, 0, 1.16, -0.22, "#1f2924");
      gl.box(0.08, 0.18, 0.08, -0.14, 1.24, -0.34, "#4ade80");
      gl.box(0.08, 0.18, 0.08,  0.14, 1.24, -0.34, "#4ade80");
    } else if (s.style === "trench") {
      // شال گردن خاکی + دامن بلند پالتو جنگی صحرایی
      b.box(0.56, 0.16, 0.46, 0, 1.42, 0.02, "#d6c39c");
      b.box(0.68, 0.44, 0.38, 0, 0.48, -0.02, "#785a32");
      b.box(0.58, 0.06, 0.40, 0, 0.28, -0.02, "#926e3f");
    }

    // نشان خفاش روی سینه
    b.box(0.32, 0.17, 0.05, 0, 1.20, 0.20, s.emblemBg);
    if (s.style === "hellbat" || s.style === "wings" || s.style === "cyber") {
      gl.box(0.34, 0.14, 0.05, 0, 1.20, 0.21, s.emblemBg);
    } else {
      b.box(0.22, 0.07, 0.06, 0, 1.20, 0.21, s.emblemFg);
      b.box(0.08, 0.12, 0.06, 0, 1.21, 0.21, s.emblemFg);
    }

    // کمربند ابزار تاکتیکی
    b.box(0.60, 0.11, 0.35, 0, 0.69, 0, s.belt);
    for (const bx of [-0.22, -0.08, 0.08, 0.22]) b.box(0.09, 0.13, 0.08, bx, 0.69, 0.17, s.buckle);
    gl.box(0.11, 0.13, 0.09, 0, 0.69, 0.18, s.glow);
    b.box(0.54, 0.14, 0.32, 0, 0.58, 0, s.cowl);

    // سر، نقاب (Cowl) و گوش‌های تیز خفاشی (تاج‌دار در شوالیه طلایی!)
    b.box(0.38, 0.16, 0.36, 0, 1.49, 0.03, s.skin);
    b.box(0.42, 0.34, 0.42, 0, 1.68, 0, s.cowl);
    b.box(0.12, 0.20, 0.42, -0.16, 1.56, 0.01, s.cowl);
    b.box(0.12, 0.20, 0.42,  0.16, 1.56, 0.01, s.cowl);
    b.box(0.10, 0.16, 0.08, 0, 1.60, 0.20, s.cowl);
    for (const ex of [-0.15, 0.15]) {
      const eh = s.style === "hellbat" || s.style === "royal" ? 1.28 : 1.0;
      b.box(0.10, 0.18 * eh, 0.12, ex, 1.92, -0.02, s.ear);
      b.box(0.07, 0.16 * eh, 0.09, ex, 2.06 + (eh - 1) * 0.1, -0.03, s.ear);
      b.box(0.04, 0.10 * eh, 0.06, ex, 2.17 + (eh - 1) * 0.18, -0.04, s.ear);
    }
    if (s.style === "royal") {
      // تاج طلایی نازک وسط پیشانی شوالیه سلطنتی
      gl.box(0.16, 0.08, 0.05, 0, 1.85, 0.20, "#fef08a");
    }

    // چشم‌های نورانی / عینک دید در شب سه‌گانه در لباس Stealth!
    if (s.style === "stealth") {
      ey.box(0.075, 0.075, 0.06, -0.10, 1.66, 0.215, s.eye);
      ey.box(0.075, 0.075, 0.06,  0.00, 1.72, 0.215, s.eye);
      ey.box(0.075, 0.075, 0.06,  0.10, 1.66, 0.215, s.eye);
    } else if (s.style === "hellbat" || s.style === "royal" || s.style === "cryo") {
      ey.box(0.30, 0.05, 0.05, 0, 1.66, 0.215, s.eye);
    } else {
      ey.box(0.105, 0.048, 0.045, -0.095, 1.66, 0.215, s.eye);
      ey.box(0.105, 0.048, 0.045,  0.095, 1.66, 0.215, s.eye);
    }

    // شنل اختصاصی یا بال‌های جت سایبری در لباس Beyond و Hellbat!
    if (s.style === "wings") {
      // بال‌های جت تیز سایبری بتمن بیاند بدون شنل!
      cp.box(0.45, 0.14, 0.06, -0.50, -0.16, -0.05, "#07090d");
      cp.box(0.45, 0.14, 0.06,  0.50, -0.16, -0.05, "#07090d");
      cp.box(0.55, 0.22, 0.05, -0.78, -0.04, -0.06, "#111827");
      cp.box(0.55, 0.22, 0.05,  0.78, -0.04, -0.06, "#111827");
      cp.box(0.95, 0.06, 0.07, -0.58, -0.16, -0.06, "#f43f5e");
      cp.box(0.95, 0.06, 0.07,  0.58, -0.16, -0.06, "#f43f5e");
    } else if (s.style === "hellbat") {
      // بال‌های عظیم و زره‌پوش هل‌بت با لبه آتشین سرخ!
      cp.box(1.08, 0.56, 0.07, 0, -0.26, -0.02, "#070709");
      cp.box(1.42, 0.62, 0.06, 0, -0.78, -0.05, "#09090b");
      cp.box(0.42, 0.85, 0.06, -0.68, -0.45, -0.07, "#dc2626");
      cp.box(0.42, 0.85, 0.06,  0.68, -0.45, -0.07, "#dc2626");
      for (const cx of [-0.56, -0.28, 0, 0.28, 0.56]) cp.box(0.20, 0.24, 0.06, cx, -1.16, -0.07, "#991b1b");
    } else {
      cp.box(0.78, 0.56, 0.05, 0, -0.28, 0, s.cape);
      cp.box(0.96, 0.58, 0.05, 0, -0.82, -0.03, s.cape);
      for (const cx of [-0.36, -0.12, 0.12, 0.36]) {
        cp.box(0.19, 0.23, 0.055, cx, -1.16, -0.05, s.capeEdge);
      }
      if (s.style === "royal" || s.style === "cyber" || s.style === "cryo") {
        cp.box(0.98, 0.06, 0.06, 0, -1.04, -0.055, s.glow);
      }
    }

    // پا و چکمه‌های زرهی
    lg.box(0.22, 0.32, 0.22, 0, -0.16, 0, s.abs);
    lg.box(0.24, 0.34, 0.24, 0, -0.47, 0, s.glove);
    lg.box(0.24, 0.12, 0.32, 0, -0.58, 0.06, s.cowl);
    if (s.style === "wings" || s.style === "cyber" || s.style === "hellbat") {
      lg.box(0.25, 0.05, 0.25, 0, -0.34, 0.01, s.glow);
    }

    // دست و دستکش‌های تیغه‌دار مخصوص
    ar.box(0.19, 0.28, 0.19, 0, -0.14, 0, s.abs);
    ar.box(0.21, 0.32, 0.21, 0, -0.43, 0, s.glove);
    ar.box(0.045, 0.19, 0.11, 0.125, -0.40, -0.06, s.blade);

    return { body: b.build(), glow: gl.build(), eyes: ey.build(), cape: cp.build(), leg: lg.build(), arm: ar.build() };
  }
  const BAT_SUIT_MESHES = {};
  for (const bs of BAT_SUITS) BAT_SUIT_MESHES[bs.id] = buildBatSuitMeshes(bs);
  function drawBatSuit(suitId, pm, swing, capeFlare, hasGlow) {
    const m = BAT_SUIT_MESHES[suitId] || BAT_SUIT_MESHES.classic;
    const bs = BAT_SUITS.find(x => x.id === suitId) || BAT_SUITS[0];
    const em = hasGlow ? 0.92 : 0.65;
    drawMesh(m.body, pm);
    if (m.glow && m.glow.count > 0) drawMesh(m.glow, pm, [1, 1, 1], 1.0, em);
    if (m.eyes && m.eyes.count > 0) drawMesh(m.eyes, pm, [1, 1, 1], 1.0, 1.0);
    if (m.texHeadGeo && m.texHeadTex) drawLegoTex(m.texHeadGeo, m.texHeadTex, pm, 1.15);
    if (m.texTorsoGeo && m.texTorsoTex) drawLegoTex(m.texTorsoGeo, m.texTorsoTex, pm, 0.96);
    if (m.texHairGeo && m.texHairTex) drawLegoTex(m.texHairGeo, m.texHairTex, pm, 1.65);
    const capeEm = bs.style === "wings" || bs.style === "hellbat" ? 0.28 : (bs.style === "cyber" ? 0.22 : 0.0);
    if (m.cape && m.cape.count > 0) drawMesh(m.cape, mat4Mul(pm, mat4FromTRS(0, 1.38, -0.17, capeFlare, 0, 0, 1, 1, 1)), [1, 1, 1], 1.0, capeEm);
    drawMesh(m.leg, mat4Mul(pm, mat4FromTRS(-0.16, 0.62, 0,  swing, 0, 0, 1, 1, 1)));
    drawMesh(m.leg, mat4Mul(pm, mat4FromTRS( 0.16, 0.62, 0, -swing, 0, 0, 1, 1, 1)));
    drawMesh(m.arm, mat4Mul(pm, mat4FromTRS(-0.42, 1.34, 0, -swing * 0.85, 0, 0, -1, 1, 1)));
    const rightArmM = mat4Mul(pm, mat4FromTRS( 0.42, 1.34, 0,  swing * 0.85, 0, 0,  1, 1, 1));
    drawMesh(m.arm, rightArmM);
    if (m.rightProp && m.rightProp.count > 0) drawMesh(m.rightProp, rightArmM);
    if (m.rightPropGlow && m.rightPropGlow.count > 0) drawMesh(m.rightPropGlow, rightArmM, [1, 1, 1], 1.0, 0.96);
    if (m.leftProp && m.leftProp.count > 0) {
      drawMesh(m.leftProp, mat4Mul(pm, mat4FromTRS(-0.42, 1.34, 0, -swing * 0.85, 0, 0, 1, 1, 1)));
    }
  }
  const underglowMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.35, 0.04, 4.3, 0, 0.08, 0, "#ffffff");
    return g.build();
  })();
  const blinkerMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.26, 0.16, 0.22, 0, 0, 0, "#ffaa00");
    return g.build();
  })();
  const dropMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.045, 0.85, 0.045, 0, 0, 0, "#bae6fd");
    return g.build();
  })();
  const flakeMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.16, 0.16, 0.16, 0, 0, 0, "#f8fafc");
    return g.build();
  })();

  const STREET_LAMPS = [
    { x: -23.0, z: -12.8, ry: -Math.PI * 0.5 },
    { x: -6.4,  z: -12.8, ry: 0 },
    { x: 9.2,   z: -12.8, ry: 0 },
    { x: 25.0,  z: -12.8, ry: Math.PI * 0.5 },
    { x: 9.2,   z: 3.5,   ry: 0 },
    { x: 9.2,   z: 19.0,  ry: 0 },
    { x: -6.4,  z: 19.0,  ry: Math.PI },
    { x: -23.0, z: 19.0,  ry: Math.PI },
  ];
  const TRAFFIC_LIGHTS = [
    { x: 14.3, z: -12.8, ry: Math.PI },
    { x: -6.6, z: 19.2,  ry: 0 },
  ];

  const gasStationMesh = (() => {
    const g = new GeoBuilder();
    // کف بتنی عریض پمپ بنزین
    g.box(9.6, 0.14, 7.8, 0, -0.01, 0, "#475569");
    g.box(9.8, 0.06, 8.0, 0, -0.06, 0, "#334155");
    // خط‌کشی زرد راهنمای ۲ لاین سوخت‌گیری
    for (const lz of [-3.55, 3.55]) {
      g.box(8.8, 0.03, 0.16, 0, 0.07, lz, "#facc15");
    }
    // سکوی مرکزی پمپ‌ها (بین دو لاین عبور)
    g.box(4.8, 0.26, 1.25, 0, 0.18, 0, "#cbd5e1");
    g.box(4.9, 0.09, 1.32, 0, 0.12, 0, "#f59e0b");
    // دو دستگاه پمپ بنزین قرمز-سفید با شلنگ مشکی و نمایشگر دیجیتال
    for (const px of [-1.35, 1.35]) {
      g.box(0.88, 1.62, 0.72, px, 1.08, 0, "#f8fafc");
      g.box(0.92, 0.56, 0.74, px, 0.56, 0, "#dc2626");
      g.box(0.94, 0.26, 0.76, px, 1.88, 0, "#dc2626"); // کلاهک قرمز بالای پمپ
      g.box(0.56, 0.34, 0.78, px, 1.36, 0, "#0f172a"); // نمایشگر تیره
      g.box(0.12, 0.85, 0.12, px + 0.48, 1.12, 0.18, "#18181b"); // شلنگ سوخت
      g.box(0.12, 0.85, 0.12, px - 0.48, 1.12, -0.18, "#18181b");
    }
    // دستگاه کارتخوان بانکی سه‌بعدی (POS Kiosk) دقیقاً وسط سکو بین دو پمپ
    g.box(0.24, 0.96, 0.24, 0, 0.78, 0, "#334155"); // پایه استیل
    g.box(0.58, 0.72, 0.44, 0, 1.38, 0, "#0f172a"); // بدنه اصلی کارتخوان
    g.box(0.62, 0.09, 0.48, 0, 1.74, 0, "#facc15"); // کلاهک زرد جایگاه ۱۱۰
    // پد تماس NFC و دکمه‌های کیپد در هر دو سمت (لاین شمال و جنوب)
    for (const s of [-1, 1]) {
      g.box(0.46, 0.28, 0.05, 0, 1.48, s * 0.22, "#020617"); // قاب صفحه نمایش
      g.box(0.40, 0.16, 0.07, 0, 1.22, s * 0.23, "#1e293b"); // پنل کیپد
      g.box(0.09, 0.06, 0.08, -0.12, 1.19, s * 0.24, "#dc2626"); // دکمه قرمز لغو
      g.box(0.09, 0.06, 0.08,  0.00, 1.19, s * 0.24, "#f59e0b"); // دکمه زرد اصلاح
      g.box(0.09, 0.06, 0.08,  0.12, 1.19, s * 0.24, "#16a34a"); // دکمه سبز تأیید
      g.box(0.14, 0.05, 0.08, -0.11, 1.28, s * 0.24, "#cbd5e1");
      g.box(0.14, 0.05, 0.08,  0.11, 1.28, s * 0.24, "#38bdf8"); // نشانگر NFC
    }
    g.box(0.32, 0.04, 0.10, 0, 1.79, 0, "#e2e8f0"); // شیار رسید کاغذی
    // ۴ ستون فولادی سایه‌بان در گوشه‌ها (هر دو لاین کاملاً باز!)
    for (const px of [-4.05, 4.05]) {
      for (const pz of [-3.35, 3.35]) {
        g.box(0.36, 3.95, 0.36, px, 1.98, pz, "#e2e8f0");
        g.box(0.54, 0.42, 0.54, px, 0.24, pz, "#facc15");
      }
    }
    // سقف سایه‌بان مدرن قرمز، سفید و زرد
    g.box(9.4, 0.42, 7.6, 0, 4.08, 0, "#dc2626");
    g.box(9.55, 0.14, 7.75, 0, 4.24, 0, "#facc15");
    g.box(9.55, 0.12, 7.75, 0, 3.92, 0, "#f8fafc");
    g.box(8.8, 0.16, 7.0, 0, 4.35, 0, "#1e293b");
    // تابلوی بلند کنار جاده برای دید عالی از کل جزیره
    g.box(0.28, 6.2, 0.28, -4.55, 3.10, -3.75, "#334155");
    g.box(1.65, 2.35, 0.36, -4.55, 5.45, -3.75, "#dc2626");
    g.box(1.42, 2.08, 0.40, -4.55, 5.45, -3.75, "#f8fafc");
    // نماد ساده پمپ بنزین روی تابلو
    g.box(0.68, 0.96, 0.46, -4.55, 5.38, -3.75, "#dc2626");
    g.box(0.46, 0.34, 0.48, -4.55, 5.62, -3.75, "#facc15");
    g.box(0.16, 0.52, 0.46, -4.12, 5.48, -3.75, "#1e293b");
    return g.build();
  })();

  const gasGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(6.2, 0.04, 2.15, 0, 0.075, -2.15, "#ffffff"); // لاین شمال
    g.box(6.2, 0.04, 2.15, 0, 0.075,  2.15, "#ffffff"); // لاین جنوب
    return g.build();
  })();

  const gasLampMesh = (() => {
    const g = new GeoBuilder();
    g.box(6.4, 0.10, 0.42, 0, 3.84, -2.1, "#fff8d6");
    g.box(6.4, 0.10, 0.42, 0, 3.84,  2.1, "#fff8d6");
    // صفحه دیجیتال روشن روی هر دو پمپ
    g.box(0.46, 0.22, 0.80, -1.35, 1.36, 0, "#38bdf8");
    g.box(0.46, 0.22, 0.80,  1.35, 1.36, 0, "#38bdf8");
    return g.build();
  })();

  // ---------- 7. مدل‌های اختصاصی هر سه منطقه ----------
  // درخت کاج جنگلی
  const pineTreeMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.26, 0.36, 1.8, 7, 0, 0.9, 0, "#6d452c");
    g.cylinder(0.0, 1.85, 2.5, 7, 0, 2.6, 0, "#236b3e");
    g.cylinder(0.0, 1.45, 2.2, 7, 0, 4.0, 0, "#2f854d");
    g.cylinder(0.0, 1.00, 1.8, 7, 0, 5.2, 0, "#49a85d");
    return g.build();
  })();

  // درخت جنگلی پهن‌برگ
  const oakTreeMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.24, 0.34, 2.1, 7, 0, 1.05, 0, "#7a4e32");
    g.icosa(1.45, 0, 3.25, 0, "#3f9c4e");
    g.icosa(0.95, 0.85, 2.95, 0.45, "#2d7d3f");
    g.icosa(0.85, -0.8, 3.05, -0.45, "#5cc461");
    return g.build();
  })();

  // کلبه چوبی داخل جنگل
  const cabinMesh = (() => {
    const g = new GeoBuilder();
    g.box(5.6, 2.6, 4.4, 0, 1.3, 0, "#9c633b");
    g.box(6.0, 0.35, 4.8, 0, 0.18, 0, "#6b4730");
    // سقف شیروانی
    g.quad([-3.2,2.55,2.6],[3.2,2.55,2.6],[3.2,4.4,0],[-3.2,4.4,0], "#5c2f27");
    g.quad([3.2,2.55,-2.6],[-3.2,2.55,-2.6],[-3.2,4.4,0],[3.2,4.4,0], "#4f2720");
    g.tri([-3.0,2.55,-2.4],[-3.0,2.55,2.4],[-3.0,4.35,0], "#804f2d");
    g.tri([3.0,2.55,2.4],[3.0,2.55,-2.4],[3.0,4.35,0], "#804f2d");
    // در و پنجره‌های روشن گرم
    g.box(1.1, 1.8, 0.16, 0, 0.9, 2.22, "#4a2e1f");
    g.box(0.95, 0.9, 0.14, -1.6, 1.45, 2.22, "#ffd166");
    g.box(0.95, 0.9, 0.14,  1.6, 1.45, 2.22, "#ffd166");
    // دودکش
    g.box(0.75, 1.5, 0.75, 1.7, 4.15, -0.8, "#6f6973");
    return g.build();
  })();

  // کاکتوس کویری
  const cactusMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.32, 0.38, 3.2, 7, 0, 1.6, 0, "#3b945e");
    g.box(0.95, 0.42, 0.42, 0.65, 1.65, 0, "#3b945e");
    g.cylinder(0.22, 0.24, 1.15, 7, 1.0, 2.35, 0, "#3b945e");
    g.box(0.85, 0.38, 0.38, -0.60, 1.35, 0, "#338050");
    g.cylinder(0.20, 0.22, 0.95, 7, -0.92, 1.95, 0, "#338050");
    return g.build();
  })();

  // هرم بزرگ کویر
  const pyramidMesh = (() => {
    const g = new GeoBuilder();
    const s = 5.4, h = 7.4;
    const apex = [0, h, 0];
    g.tri([-s,0,s],[s,0,s],apex, "#e6b863");
    g.tri([s,0,s],[s,0,-s],apex, "#cf9d48");
    g.tri([s,0,-s],[-s,0,-s],apex, "#b58438");
    g.tri([-s,0,-s],[-s,0,s],apex, "#d9a954");
    // نوک طلایی هرم
    const ts = 0.85, ty = h - 1.15;
    g.tri([-ts,ty,ts],[ts,ty,ts],[0,h+0.08,0], "#ffe066");
    g.tri([ts,ty,ts],[ts,ty,-ts],[0,h+0.08,0], "#ffd43b");
    g.tri([ts,ty,-ts],[-ts,ty,-ts],[0,h+0.08,0], "#f59f00");
    g.tri([-ts,ty,-ts],[-ts,ty,ts],[0,h+0.08,0], "#ffd43b");
    return g.build();
  })();

  // نخل ساحلی و واحه
  const palmMesh = (() => {
    const g = new GeoBuilder();
    // تنه خمیده
    g.cylinder(0.26, 0.36, 1.6, 7, 0.0,  0.8, 0, "#8f6239");
    g.cylinder(0.22, 0.26, 1.6, 7, 0.28, 2.2, 0, "#9e6e43");
    g.cylinder(0.18, 0.22, 1.6, 7, 0.62, 3.6, 0, "#a8764a");
    // برگ‌های نخل
    const tx = 0.78, ty = 4.35;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      const side = [-dz * 0.42, 0, dx * 0.42];
      const mid = [tx + dx * 1.35, ty + 0.35, dz * 1.35];
      const tip = [tx + dx * 2.55, ty - 0.55, dz * 2.55];
      g.tri([tx, ty, 0], [mid[0]+side[0], mid[1], mid[2]+side[2]], [mid[0]-side[0], mid[1], mid[2]-side[2]], i % 2 ? "#48b04f" : "#3a9c46");
      g.tri([mid[0]+side[0], mid[1], mid[2]+side[2]], tip, [mid[0]-side[0], mid[1], mid[2]-side[2]], i % 2 ? "#59c959" : "#44ad4f");
    }
    return g.build();
  })();

  // فانوس دریایی ساحلی
  const lighthouseMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(1.5, 1.85, 2.0, 12, 0, 1.0, 0, "#fff8f0");
    g.cylinder(1.3, 1.5,  2.0, 12, 0, 3.0, 0, "#e63946");
    g.cylinder(1.1, 1.3,  2.0, 12, 0, 5.0, 0, "#fff8f0");
    g.cylinder(0.95, 1.1, 2.0, 12, 0, 7.0, 0, "#e63946");
    g.cylinder(1.28, 1.28, 0.32, 12, 0, 8.15, 0, "#2f2c36");
    g.cylinder(0.88, 0.88, 1.1, 10, 0, 8.85, 0, "#fff2a8"); // محفظه نور
    g.cylinder(0.0, 1.15, 1.35, 10, 0, 10.05, 0, "#d62828");
    return g.build();
  })();

  const beaconBeamMesh = (() => {
    const g = new GeoBuilder();
    g.quad([0,-0.45,0],[13,-2.4,2.6],[13,1.8,2.6],[0,0.45,0], "#fff5b8");
    return g.build();
  })();

  // قایق بادبانی در دریا
  const boatMesh = (() => {
    const g = new GeoBuilder();
    g.box(2.0, 0.65, 4.4, 0, 0.25, 0, "#d95d39");
    g.box(1.85, 0.22, 4.1, 0, 0.60, 0, "#fff3e6");
    g.cylinder(0.08, 0.10, 4.6, 6, 0, 2.8, 0, "#6d452c");
    g.tri([0, 4.9, 0.15], [0, 1.4, 0.15], [0, 1.6, 2.3], "#ffffff");
    g.tri([0, 4.7, -0.15], [0, 1.8, -1.7], [0, 1.5, -0.15], "#ffe066");
    return g.build();
  })();

  // بویه شناور هشدار در آب‌های عمیق
  const buoyMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.45, 0.55, 0.65, 10, 0, 0.15, 0, "#e63946");
    g.cylinder(0.18, 0.30, 0.95, 8, 0, 0.95, 0, "#ffffff");
    g.icosa(0.18, 0, 1.55, 0, "#ffea00");
    return g.build();
  })();

  // چتر ساحلی رنگارنگ
  const umbrellaMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.06, 0.06, 2.5, 6, 0, 1.25, 0, "#e8dfd5");
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2, a1 = ((i + 1) / 6) * Math.PI * 2;
      g.tri([0, 2.68, 0], [Math.cos(a1)*1.85, 2.05, Math.sin(a1)*1.85], [Math.cos(a0)*1.85, 2.05, Math.sin(a0)*1.85], i % 2 ? "#ff5e3a" : "#fff8f0");
    }
    return g.build();
  })();

  // اسکله چوبی ساحل (سطح تراز با deckY = 0.42)
  const pierMesh = (() => {
    const g = new GeoBuilder();
    // تخته‌ها
    g.box(4.8, 0.28, 17.5, 0, 0.26, 0, "#a87043");
    for (let z = -8; z <= 8; z += 1.6) {
      g.box(4.88, 0.06, 0.35, 0, 0.40, z, "#8a5a35");
    }
    // رمپ چوبی ورودی اسکله
    g.quad([-2.3,0.02,-10.0],[2.3,0.02,-10.0],[2.3,0.40,-8.7],[-2.3,0.40,-8.7], "#9c663c");
    // پایه‌های چوبی داخل آب
    for (const px of [-2.1, 2.1]) {
      for (const pz of [-7.5, -2.5, 2.5, 7.5]) {
        g.cylinder(0.22, 0.24, 3.0, 8, px, -0.65, pz, "#5e3d24");
      }
    }
    return g.build();
  })();

  // تابلوی راهنمای سه مسیر (جنگل، کویر، دریا) در مرکز جزیره
  const signpostMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.11, 0.14, 3.2, 7, 0, 1.6, 0, "#6d452c");
    g.box(1.9, 0.42, 0.14, -0.65, 2.75, 0.05, "#40916c"); // جهت جنگل (غرب)
    g.box(1.9, 0.42, 0.14,  0.65, 2.22, 0.05, "#e9b44c"); // جهت کویر (شرق)
    g.box(0.14, 0.42, 1.9,  0.05, 1.68, 0.65, "#219ebc"); // جهت دریا (جنوب)
    return g.build();
  })();

  const rockMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(1.0, 0, 0.45, 0, "#8d868c");
    return g.build();
  })();

  const desertRockMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(1.2, 0, 0.5, 0, "#c96f48");
    g.icosa(0.75, 0.7, 0.35, 0.3, "#b55c39");
    return g.build();
  })();

  const archMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.95, 4.4, 0.95, -3.7, 2.2, 0, "#fff3e6");
    g.box(0.95, 4.4, 0.95,  3.7, 2.2, 0, "#fff3e6");
    g.box(8.8, 1.15, 1.15,  0, 4.7, 0, "#ec4c28");
    g.box(9.0, 0.22, 1.30,  0, 5.32, 0, "#ffd166");
    return g.build();
  })();

  const rampMesh = (() => {
    const g = new GeoBuilder();
    g.ramp(5.2, 6.4, 2.2, "#c85e3a", "#ffb347");
    g.box(1.5, 0.08, 0.4, 0, 1.15, 0, "#fff5e6");
    return g.build();
  })();

  const pinMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.22, 0.16, 0.55, 10, 0, -0.25, 0, "#fff8f2");
    g.cylinder(0.11, 0.22, 0.35, 10, 0, 0.20, 0, "#fff8f2");
    g.cylinder(0.14, 0.14, 0.12, 10, 0, 0.28, 0, "#e63946");
    g.cylinder(0.16, 0.12, 0.24, 10, 0, 0.50, 0, "#fff8f2");
    return g.build();
  })();

  const crateMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.0, 1.0, 1.0, 0, 0, 0, "#c88a48");
    g.box(1.05, 0.12, 1.05, 0, 0.44, 0, "#8f5926");
    g.box(1.05, 0.12, 1.05, 0, -0.44, 0, "#8f5926");
    return g.build();
  })();

  const brickMesh = (() => {
    const g = new GeoBuilder();
    g.box(1.15, 0.65, 0.65, 0, 0, 0, "#d95d39");
    g.box(1.18, 0.08, 0.68, 0, 0.29, 0, "#f4a261");
    return g.build();
  })();

  const coneMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.68, 0.10, 0.68, 0, -0.35, 0, "#2f2936");
    g.cylinder(0.06, 0.26, 0.72, 8, 0, 0.05, 0, "#ff6b2b");
    g.cylinder(0.14, 0.19, 0.16, 8, 0, 0.06, 0, "#ffffff");
    return g.build();
  })();

  const zoneRingMesh = (() => {
    const g = new GeoBuilder();
    g.ring(2.7, 3.2, 28, 0.08, "#ffffff");
    return g.build();
  })();

  const crystalMesh = (() => {
    const g = new GeoBuilder();
    g.icosa(1.0, 0, 0, 0, "#ffffff");
    return g.build();
  })();

  const cloudMesh = (() => {
    const g = new GeoBuilder();
    g.box(4.2, 1.25, 2.5, 0, 0, 0, "#ffffff");
    g.box(2.4, 1.05, 2.0, -1.2, 0.65, 0.2, "#fffbf5");
    g.box(2.5, 1.25, 2.0, 1.1, 0.75, -0.1, "#ffffff");
    return g.build();
  })();

  const particleMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.36, 0.36, 0.36, 0, 0, 0, "#ffffff");
    return g.build();
  })();

  // ---------- 8. چیدمان دنیای سه منطقه‌ای ----------
  const ZONES = [
    {
      id: "about",
      title: "🌲 جنگل — درباره من",
      tag: "جنگل سرسبز",
      color: "#4ade80",
      x: -24, z: -16,
      radius: 4.0,
      desc: "معرفی، مسیر توسعه و کلبه جنگلی",
      html: `<p>خوش آمدی به <b>جنگل سرسبز</b>! این بخش با تپه‌های خزه‌ای، درختان کاج و پهن‌برگ و یک کلبه چوبی طراحی شده.</p><p style="margin-top:10px;color:#cbd5e1;">سیستم تعلیق ماشین ۴×۴ به‌صورت پویا زیر هر ۴ چرخ شیب تپه‌ها را می‌خواند تا حس آفرود واقعی داشته باشی.</p>`
    },
    {
      id: "skills",
      title: "🏜 کویر — مهارت‌ها",
      tag: "کویر و هرم",
      color: "#facc15",
      x: 31, z: -15,
      radius: 4.0,
      desc: "تکنولوژی‌ها و ابزارهای سه‌بعدی در کنار هرم و واحه",
      html: `<p>به <b>کویر طلایی</b> رسیدی! تپه‌های شنی (رمل)، هرم، کاکتوس‌ها و واحه آبی همگی به‌صورت رویه‌ای با کد ساخته شده‌اند.</p><div class="skill-tags"><span>HTML5</span><span>CSS3</span><span>JavaScript ES6+</span><span>Pure WebGL</span><span>GLSL Shaders</span><span>Heightmap Terrain</span><span>4×4 Suspension</span><span>Web Audio API</span></div>`
    },
    {
      id: "projects",
      title: "🌊 دریا — پروژه‌ها",
      tag: "ساحل و فانوس دریایی",
      color: "#38bdf8",
      x: 16, z: 28,
      radius: 4.0,
      desc: "مشاهده پروژه‌ها در کنار ساحل و اسکله",
      html: `<p>در بخش <b>دریا و ساحل</b> می‌توانی مستقیم وارد آب کم‌عمق شوی، پاشش آب را ببینی و روی اسکله چوبی رانندگی کنی!</p><div class="project-grid"><div class="project-item"><strong>🌊 شیدر اقیانوس</strong><span>امواج متحرک، فوم سفید ساحلی و گرادیان عمق</span></div><div class="project-item"><strong>🚙 فیزیک ۴×۴</strong><span>ارتفاع‌سنج مستقل برای هر ۴ چرخ</span></div></div>`
    },
    { id: "pool",   x: 0.0,   z: -67.5, r: 4.0, color: "#22d3ee", title: "استخر و رختکن کارتی VIP", desc: "کارت هوشمند ورود و کمدها، دوش بارانی، آبشار نورانی و شنای واقعی" },
    { id: "boxing", x: -37.2, z: -46.0, r: 3.8, color: "#ef4444", title: "باشگاه بوکس VIP", desc: "سالن دلباز با رینگ حرفه‌ای، ۳ کیسه چرم، کمربند طلا و جایزه نقدی" },
    { id: "pingpong", x: 30.2, z: -80.0, r: 3.8, color: "#10b981", title: "کلوب پینگ‌پنگ رویال", desc: "سالن عاجی و برنجی با دو میز طلایی و سبز زمردی و بازی زنده مقابل AI" },
  ];

  // رمپ‌های پرش
  const RAMPS = [
    { x: 32.0, z: -30.0, rotY: 0.75, width: 5.2, length: 6.4, height: 2.2 },
    { x: 34.0, z: -1.5,  rotY: 0.4,  width: 5.2, length: 6.4, height: 2.2 },
    { x: -15.0, z: 25.5, rotY: 0.15, width: 5.2, length: 6.4, height: 2.1 },
  ];

  // چیدمان اسکله چوبی (قابل رانندگی!)
  const PIER = { x: -4.0, z: 29.0, halfW: 2.4, halfL: 8.75, deckY: 0.42 };

  // اشیای ثابت با ارتفاع واقعی زمین
  const STATIC_PROPS = [];
  const addStatic = (type, x, z, s = 1, r = 0.9, rotY = 0, forceY = null) => {
    const y = forceY !== null ? forceY : getTerrainHeight(x, z);
    STATIC_PROPS.push({ type, x, y, z, s, r, rotY });
  };

  // --- 🌲 درختان و کلبه جنگل (پراکنده و دلباز در شمال غرب!) ---
  addStatic("cabin", -30, -20, 1.0, 2.8, 0.55);
  const forestTrees = [
    [-45,-46,"oak",1.2],[-45,-28,"pine",1.3],[-44,-22,"pine",1.1],
    [-42,-8,"oak",1.15],[-34,-4,"pine",1.05],[-16,-14.5,"oak",0.95],
    [-28,-13,"pine",0.95],[-40,-28,"oak",1.05],[-22,-39,"oak",1.1],[-46,-14,"pine",1.2],
    [-38,-2,"oak",0.95],[-48,0,"pine",1.05],[-36,-50,"pine",1.2]
  ];
  for (const [x, z, type, s] of forestTrees) {
    if (x > -64 && x < -35 && z > -59 && z < -33) continue;
    if (Math.abs(x) < 22 && z < -68 && z > -100) continue;
    if (getTerrainHeight(x, z) > SEA_Y + 0.35) addStatic(type, x, z, s, 0.85 * s, x + z);
  }
  addStatic("rock", -28, -9, 1.05, 0.9, 0.3);
  addStatic("rock", -40, -16, 1.25, 1.05, 1.1);

  // --- 🏜 هرم، کاکتوس‌ها، سنگ‌ها و نخل‌های واحه در کویر گسترده (شرق) ---
  addStatic("pyramid", 38, -20, 1.0, 4.9, 0.25);
  addStatic("pyramid", 46, -6, 0.55, 2.6, 0.1);
  const desertCacti = [
    [26,-28,1.0],[32,-34,1.15],[46,8,1.05],
    [44,22,0.95],[50,-18,1.1],[28,-18,0.92],[41,-3,0.9]
  ];
  for (const [x, z, s] of desertCacti) {
    if (getTerrainHeight(x, z) > SEA_Y + 0.35) addStatic("cactus", x, z, s, 0.65, x);
  }
  addStatic("desertRock", 42, 4, 1.1, 1.1, 0.5);
  addStatic("desertRock", 44, -2, 1.25, 1.2, 1.8);
  addStatic("desertRock", 18, -36, 1.3, 1.2, 2.2);
  // نخل‌های دور واحه (38, 15)
  addStatic("palm", 31.5, 18.0, 0.95, 0.55, 0.5);
  addStatic("palm", 43.2, 10.5, 1.05, 0.55, 2.4);
  addStatic("palm", 43.0, 20.5, 0.9,  0.55, 4.1);

  // --- 🌊 فانوس دریایی، نخل‌ها، چترهای ساحلی و طاق ورودی ---
  addStatic("lighthouse", 22.0, 33.0, 1.0, 1.9, 0);
  addStatic("palm", -18.0, 29.0, 1.05, 0.55, 1.2);
  addStatic("palm", -29.0, 27.0, 0.95, 0.55, 3.1);
  addStatic("palm", 12.0,  31.0, 1.0,  0.55, 0.2);
  addStatic("umbrella", -13.0, 28.0, 1.0, 0.3, 0);
  addStatic("umbrella",   6.5, 30.0, 1.0, 0.3, 1.1);
  addStatic("arch", 0, -6.5, 1.0, 0, 0);
  addStatic("signpost", 7.8, -11.8, 1.0, 0.45, 0);

  // اسکله (ارتفاع ثابت روی آب)
  addStatic("pier", PIER.x, PIER.z, 1.0, 0, 0, 0.0);

  // پارکینگ ۵ جایگاهی، ویلای مدرن، جایگاه ۱۱۰، کافه، کارواش و تیونینگ‌شاپ
  addStatic("parking", PARKING.x, PARKING.z, 1.0, 0, 0, PARKING.y);
  addStatic("house", HOUSE.x, HOUSE.z, 1.0, 0, 0, HOUSE.y);
  addStatic("gas", GAS.x, GAS.z, 1.0, 0, 0, GAS.y);
  addStatic("cafe", CAFE.x, CAFE.z, 1.0, 0, 0, CAFE.y);
  addStatic("carwash", CARWASH.x, CARWASH.z, 1.0, 0, 0, CARWASH.y);
  addStatic("bowl", BOWL.x, BOWL.z, 1.0, 0, 0, BOWL.y);
  addStatic("gold", GOLD.x, GOLD.z, 1.0, 0, 0, GOLD.y);
  addStatic("bank", BANK.x, BANK.z, 1.0, 0, 0, BANK.y);
  addStatic("golf", GOLF.x, GOLF.z, 1.0, 0, 0, GOLF.y);
  addStatic("wardrobe", WARDROBE.x, WARDROBE.z, 1.0, 0, 0, WARDROBE.y);
  addStatic("bikeshop", BIKE_SHOP.x, BIKE_SHOP.z, 1.0, 0, 0, BIKE_SHOP.y);
  addStatic("poolclub", POOL_CLUB.x, POOL_CLUB.z, 1.0, 0, 0, POOL_CLUB.y);
  addStatic("boxingclub", BOXING_CLUB.x, BOXING_CLUB.z, 1.0, 0, 0, BOXING_CLUB.y);
  const GAS_PILLARS = [
    { x: GAS.x - 4.05, z: GAS.z - 3.35, r: 0.34 },
    { x: GAS.x + 4.05, z: GAS.z - 3.35, r: 0.34 },
    { x: GAS.x - 4.05, z: GAS.z + 3.35, r: 0.34 },
    { x: GAS.x + 4.05, z: GAS.z + 3.35, r: 0.34 },
    { x: GAS.x - 4.55, z: GAS.z - 3.75, r: 0.28 },
  ];
  const PARKING_PILLARS = [
    { x: PARKING.x - 3.85, z: PARKING.z - 8.8, r: 0.36 },
    { x: PARKING.x - 3.85, z: PARKING.z - 2.9, r: 0.36 },
    { x: PARKING.x - 3.85, z: PARKING.z + 2.9, r: 0.36 },
    { x: PARKING.x - 3.85, z: PARKING.z + 8.8, r: 0.36 },
    { x: PARKING.x + 3.75, z: PARKING.z - 8.8, r: 0.36 },
    { x: PARKING.x + 3.75, z: PARKING.z + 8.8, r: 0.36 },
    { x: PARKING.x + 3.95, z: PARKING.z + 9.25, r: 0.30 },
  ];

  // قایق‌های بادبانی متحرک روی دریا
  const BOATS = [
    { x: -24, z: 54, rotY: 1.2, speed: 0.45, phase: 0.0 },
    { x:  36, z: 58, rotY: -1.8, speed: 0.38, phase: 2.1 },
    { x: -62, z: 18, rotY: 0.3, speed: 0.35, phase: 4.0 },
  ];

  // بویه‌های قرمز/سفید دور محدوده شنا
  const BUOYS = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const bx = Math.cos(a) * 72, bz = Math.sin(a) * 66;
    if ((Math.abs(bx) < 30 && bz < -50) || (bx < -28 && bz < -24) || (bx > 20 && bz < -58)) continue;
    BUOYS.push({ x: bx, z: bz, phase: i * 0.6 });
  }

  const CLOUDS = [
    { x: -24, y: 22, z: -20, s: 1.5, spd: 0.9 },
    { x: 18,  y: 25, z: -12, s: 1.3, spd: 0.7 },
    { x: -5,  y: 24, z: 22,  s: 1.6, spd: 0.8 },
    { x: 30,  y: 23, z: 16,  s: 1.2, spd: 0.6 },
    { x: -34, y: 26, z: 10,  s: 1.35, spd: 0.95 },
  ];

  // اشیای تخریب‌پذیر در هر ۳ منطقه
  let props = [];
  function spawnKnockableProps() {
    props = [];
    const add = (type, x, z, radius, halfH, mass, yOff = 0) => {
      const y = getTerrainHeight(x, z) + halfH + yOff;
      props.push({
        type, x, y, z, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, vrz: 0,
        radius, halfH, mass, knocked: false, hitCooldown: 0
      });
    };

    // دیوار آجری در کویر کنار هرم
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4 - r; c++) {
        add("brick", 29.0 + (c + r * 0.5) * 1.2, -22.5, 0.52, 0.32, 0.85, r * 0.64);
      }
    }
    // جعبه‌های چوبی کنار کلبه جنگلی
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3 - r; c++) {
        add("crate", -26.5 + (c + r * 0.5) * 1.1, -21.5, 0.52, 0.50, 1.0, r * 1.0);
      }
    }
    // مخروط‌های کنار ساحل و مسیر اسکله
    for (const [cx, cz] of [[-7.5, 22.5], [-0.5, 22.5], [-7.5, 25.5], [-0.5, 25.5], [8.5, -6.5], [-6.5, 2.0]]) {
      add("cone", cx, cz, 0.34, 0.40, 0.4);
    }
  }
  spawnKnockableProps();

  // ---------- 9. صدای رویه‌ای Web Audio ----------
  const Sound = {
    ctx: null, enabled: false, engineOsc: null, engineGain: null,
    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.engineOsc = this.ctx.createOscillator();
      this.engineGain = this.ctx.createGain();
      this.engineOsc.type = "sawtooth";
      this.engineOsc.frequency.value = 46;
      const f = this.ctx.createBiquadFilter();
      f.type = "lowpass"; f.frequency.value = 185;
      this.engineGain.gain.value = 0;
      this.engineOsc.connect(f); f.connect(this.engineGain); this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();
    },
    toggle() {
      this.init();
      this.enabled = !this.enabled;
      if (this.ctx && this.ctx.state === "suspended" && this.enabled) this.ctx.resume();
      if (!this.enabled && this.engineGain) this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      if (!this.enabled) this.stopAlarm();
      else if (shutterAlarmTimer > 0 || houseAlarmTimer > 0 || goldAlarmTimer > 0 || cafeAlarmTimer > 0 || bankAlarmTimer > 0 || vaultAlarmTimer > 0) this.startAlarm();
      return this.enabled;
    },
    alarmOsc: null, alarmLfo: null, alarmGain: null,
    startAlarm() {
      // آژیر امنیتی باید حتی اگر دکمه صدا از قبل روشن نشده باشد یا AudioContext معلق باشد پخش شود!
      if (!this.ctx) {
        try { this.init(); } catch (_) {}
      }
      if (!this.ctx || this.alarmOsc) return;
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoG = this.ctx.createGain();
      const filt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = "sawtooth"; osc.frequency.value = 920;
      lfo.type = "sine"; lfo.frequency.value = 2.8;
      lfoG.gain.value = 310;
      filt.type = "bandpass"; filt.frequency.value = 1150; filt.Q.value = 0.9;
      g.gain.value = 0.16;
      lfo.connect(lfoG); lfoG.connect(osc.frequency);
      osc.connect(filt); filt.connect(g); g.connect(this.ctx.destination);
      osc.start(); lfo.start();
      this.alarmOsc = osc; this.alarmLfo = lfo; this.alarmGain = g;
    },
    stopAlarm() {
      if (this.alarmOsc) {
        try { this.alarmOsc.stop(); this.alarmOsc.disconnect(); } catch {}
        this.alarmOsc = null;
      }
      if (this.alarmLfo) {
        try { this.alarmLfo.stop(); this.alarmLfo.disconnect(); } catch {}
        this.alarmLfo = null;
      }
      if (this.alarmGain) {
        try { this.alarmGain.disconnect(); } catch {}
        this.alarmGain = null;
      }
    },
    updateEngine(ratio, boosting, inWater, isBike = false) {
      if (!this.enabled || !this.ctx || !this.engineOsc) return;
      const t = this.ctx.currentTime;
      const freq = isBike
        ? (68 + ratio * 150 + (boosting ? 56 : 0) - (inWater ? 14 : 0))
        : (42 + ratio * 74 + (boosting ? 30 : 0) - (inWater ? 8 : 0));
      this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
      this.engineGain.gain.setTargetAtTime((isBike ? 0.032 : 0.025) + ratio * (isBike ? 0.044 : 0.036), t, 0.07);
    },
    blip(f1, f2, dur = 0.14, type = "triangle", vol = 0.08) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f1, t);
      osc.frequency.exponentialRampToValueAtTime(f2, t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(t); osc.stop(t + dur + 0.02);
    },
    ppTock(pitch = 1.0, vol = 0.08) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(920 * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(340 * pitch, t + 0.048);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
      osc.connect(g); g.connect(this.ctx.destination);
      osc.start(t); osc.stop(t + 0.06);
    },
    honk() {
      this.blip(340, 332, 0.2, "square", 0.045);
      this.blip(430, 422, 0.2, "square", 0.04);
    },
    // بوق واقعی عمیق و قدرتمند ابرکشتی اقیانوس‌پیما (۳ اسیلاتور برنجی با فیلتر بم و اکو دریا!)
    shipHorn() {
      if (!this.ctx) {
        try { this.init(); } catch (_) {}
      }
      if (!this.ctx) return;
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      const t = this.ctx.currentTime;
      const filt = this.ctx.createBiquadFilter();
      filt.type = "lowpass";
      filt.frequency.setValueAtTime(360, t);
      filt.frequency.exponentialRampToValueAtTime(240, t + 1.55);
      filt.Q.value = 2.2;
      const master = this.ctx.createGain();
      master.gain.setValueAtTime(0.001, t);
      master.gain.linearRampToValueAtTime(0.24, t + 0.14);
      master.gain.setValueAtTime(0.21, t + 1.05);
      master.gain.exponentialRampToValueAtTime(0.001, t + 1.75);
      filt.connect(master); master.connect(this.ctx.destination);
      const freqs = [
        [92.5, "sawtooth", 0.45],
        [116.5, "sawtooth", 0.36],
        [138.6, "triangle", 0.42],
        [46.25, "sine", 0.50] // بیس ساب‌ووفر بدنه کشتی!
      ];
      for (const [f, type, lv] of freqs) {
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(f * 0.985, t);
        osc.frequency.linearRampToValueAtTime(f, t + 0.12);
        osc.frequency.setValueAtTime(f, t + 1.05);
        osc.frequency.exponentialRampToValueAtTime(f * 0.96, t + 1.75);
        og.gain.value = lv;
        osc.connect(og); og.connect(filt);
        osc.start(t); osc.stop(t + 1.80);
      }
    },
    punch(pwr = 1) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = "triangle"; o.frequency.setValueAtTime(145 * (0.9 + pwr * 0.2), t); o.frequency.exponentialRampToValueAtTime(38, t + 0.12);
      g.gain.setValueAtTime(0.22 * Math.min(1.4, pwr), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + 0.15);
    },
    bell() {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      for (const f of [920, 1840, 2765]) {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = "sine"; o.frequency.setValueAtTime(f, t);
        g.gain.setValueAtTime(f === 920 ? 0.16 : 0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
        o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + 1.15);
      }
    },
    splash() {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.35, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
      s.buffer = buf; f.type = "bandpass"; f.frequency.setValueAtTime(950, t); f.Q.value = 0.7;
      g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      s.connect(f); f.connect(g); g.connect(this.ctx.destination); s.start(t);
    },
    hit(s = 1) { this.blip(170 + Math.random() * 80, 62, 0.09, "triangle", Math.min(0.11, 0.04 + s * 0.03)); },
    remoteChirp(locked) {
      this.blip(locked ? 1150 : 920, locked ? 1020 : 1240, 0.07, "square", 0.04);
      setTimeout(() => this.blip(locked ? 1150 : 980, locked ? 1020 : 1320, 0.07, "square", 0.04), 110);
    },
    thunder() { this.blip(95, 32, 0.85, "sawtooth", 0.065); },
    ensureAmb() {
      if (!this.ctx || this.ambGain) return;
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.ambSrc = this.ctx.createBufferSource();
      this.ambSrc.buffer = buf; this.ambSrc.loop = true;
      this.ambFilt = this.ctx.createBiquadFilter();
      this.ambFilt.type = "bandpass"; this.ambFilt.frequency.value = 1100;
      this.ambGain = this.ctx.createGain(); this.ambGain.gain.value = 0;
      this.ambSrc.connect(this.ambFilt); this.ambFilt.connect(this.ambGain); this.ambGain.connect(this.ctx.destination);
      this.ambSrc.start();
    },
    setWeatherAudio(mode) {
      if (!this.ctx) return;
      this.ensureAmb();
      if (!this.ambGain) return;
      const t = this.ctx.currentTime;
      if (!this.enabled || mode === 0 || mode === 2) {
        this.ambGain.gain.setTargetAtTime(0, t, 0.2);
      } else if (mode === 1) {
        this.ambFilt.frequency.setTargetAtTime(1400, t, 0.2);
        this.ambGain.gain.setTargetAtTime(0.032, t, 0.25);
      } else if (mode === 3) {
        this.ambFilt.frequency.setTargetAtTime(420, t, 0.2);
        this.ambGain.gain.setTargetAtTime(0.040, t, 0.25);
      }
    }
  };

  // ---------- 10. تم‌های نوری (روز، غروب، شب) ----------
  const THEMES = [
    { name: "☀️ روز",  skyTop: [0.52, 0.80, 1.0], skyFog: [0.78, 0.90, 0.98], sunDir: [0.55, 0.82, 0.42], sunCol: [1.0, 0.97, 0.88], groundBounce: [0.68, 0.62, 0.50], dayMix: 1.0 },
    { name: "🌇 غروب", skyTop: [0.38, 0.26, 0.50], skyFog: [0.98, 0.58, 0.42], sunDir: [-0.80, 0.36, -0.4], sunCol: [1.0, 0.66, 0.38], groundBounce: [0.55, 0.32, 0.30], dayMix: 0.55 },
    { name: "🌙 شب",  skyTop: [0.06, 0.09, 0.19], skyFog: [0.10, 0.14, 0.26], sunDir: [-0.32, 0.78, 0.52], sunCol: [0.55, 0.68, 0.98], groundBounce: [0.14, 0.16, 0.24], dayMix: 0.10 }
  ];
  let themeIdx = 0;

  // ---------- 11. تعریف ۳ ماشین، پارکینگ و دوربین ----------

  // ==================== مجموعه وسیع استخر بی‌نهایت مرمر و رختکن واقعی کارتی VIP (POOL_CLUB) ====================
  let poolOpen = false, poolView = "deck", poolShowerOn = false, poolLedIdx = 0, poolOutfit = 0;
  let poolCardPanelOpen = false, poolCardTier = "gold", poolCardLocker = 3; // #4 default (0-indexed)
  let poolCardScanned = false, poolDoorSlide = 0.0, poolDoorTarget = 0.0;
  const poolLockerOpen = [false, false, false, false, false, false, false, false];
  const poolLockerAngle = [0, 0, 0, 0, 0, 0, 0, 0];
  const POOL_LEDS = [
    { name: "فیروزه‌ای", hex: "#22d3ee", rgb: [0.18, 0.88, 0.98], water: [0.10, 0.72, 0.88] },
    { name: "طلایی",     hex: "#facc15", rgb: [0.98, 0.84, 0.25], water: [0.12, 0.62, 0.78] },
    { name: "بنفش اسپا", hex: "#c084fc", rgb: [0.78, 0.45, 0.98], water: [0.30, 0.42, 0.86] },
  ];
  const POOL_OUTFITS = ["شناگر VIP", "حوله سفید VIP", "لباس اصلی"];

  const poolClubMesh = (() => {
    const g = new GeoBuilder();
    g.box(34.0, 0.16, 22.0, 0, 0.02, 0, "#d8d1c5");
    g.box(34.6, 0.07, 22.6, 0, -0.04, 0, "#1e293b");
    g.box(34.2, 0.05, 0.12, 0, 0.11,  11.0, "#d4a238");
    g.box(34.2, 0.05, 0.12, 0, 0.11, -11.0, "#d4a238");
    g.box(0.12, 0.05, 22.0, -17.0, 0.11, 0, "#d4a238");
    g.box(0.12, 0.05, 22.0,  17.0, 0.11, 0, "#d4a238");

    // --- بال غربی: ساختمان بزرگ رختکن واقعی کارتی VIP (x: -16.0 .. -4.8) ---
    g.box(11.2, 0.06, 19.6, -10.4, 0.13, 0, "#8b5a2b");
    for (let pz = -9.2; pz <= 9.2; pz += 1.05) g.box(10.9, 0.02, 0.05, -10.4, 0.162, pz, "#5e3a18");
    g.box(0.36, 4.40, 19.8, -16.0, 2.30, 0, "#1c222d");
    g.box(11.4, 4.40, 0.36, -10.4, 2.30, -9.8, "#1c222d");
    g.box(11.4, 4.40, 0.36, -10.4, 2.30,  9.8, "#1c222d");
    for (let i = -9.2; i <= 9.2; i += 0.55) g.box(0.12, 4.05, 0.14, -15.78, 2.25, i, "#704224");
    g.box(12.2, 0.32, 20.6, -10.4, 4.60, 0, "#141a24");
    g.box(12.3, 0.10, 20.7, -10.4, 4.42, 0, "#d4a238");
    g.box(11.0, 0.06, 19.2, -10.4, 4.38, 0, "#4a2c16");
    for (const sz of [-9.5, -2.8, 2.8, 9.5]) g.box(0.24, 4.40, 0.24, -4.8, 2.30, sz, "#d4a238");
    g.box(0.30, 0.24, 5.6, -4.8, 3.65, 0, "#1e293b");

    // کانتر پذیرش مرمر و دستگاه کارت‌خوان هوشمند RFID کنار ورودی رختکن
    g.box(1.15, 1.04, 2.6, -6.2, 0.66, 5.2, "#1e293b");
    g.box(1.28, 0.10, 2.75, -6.2, 1.20, 5.2, "#f8fafc");
    g.box(0.36, 1.38, 0.36, -4.35, 0.82, 3.15, "#18181b");
    g.box(0.26, 0.10, 0.38, -4.22, 1.48, 3.15, "#334155");

    // بدنه ۸ کمد واقعی بزرگ چوب گردو با حفره داخلی + حوله + روپوش + میله آویز طلایی
    for (let k = 0; k < 8; k++) {
      const lz = -4.2 + k * 1.55;
      g.box(0.96, 2.55, 1.26, -15.16, 1.44, lz, "#3b2314");
      g.box(0.70, 2.36, 1.08, -15.00, 1.44, lz, "#22160f");
      g.box(0.58, 0.06, 1.04, -14.98, 1.98, lz, "#a16207");
      g.box(0.38, 0.22, 0.64, -14.96, 2.12, lz, "#ffffff");
      g.box(0.18, 1.14, 0.44, -14.95, 1.30, lz + 0.12, "#f8fafc");
      g.box(0.05, 0.05, 1.00, -14.92, 1.90, lz, "#d4a238");
    }

    // ۲ نیمکت تعویض لباس چوب‌ساج در راهروی بسیار عریض
    for (const bz of [-1.8, 3.6]) {
      g.box(0.88, 0.10, 3.4, -10.8, 0.58, bz, "#8b5a2b");
      g.box(0.72, 0.07, 3.18, -10.8, 0.65, bz, "#f8fafc");
      for (const lz of [bz - 1.35, bz + 1.35]) g.box(0.76, 0.44, 0.10, -10.8, 0.36, lz, "#d4a238");
      g.box(0.46, 0.16, 0.52, -10.8, 0.76, bz + 0.96, "#ffffff");
    }

    // روشویی مرمری دوبل بزرگ با پایه کامل روی دیوار جنوبی رختکن
    g.box(5.6, 0.96, 0.95, -10.4, 0.64, 9.10, "#1e293b");
    g.box(5.5, 0.86, 0.12, -10.4, 0.62, 8.62, "#d6cfc2");
    g.box(5.76, 0.09, 1.04, -10.4, 1.14, 9.08, "#f8fafc");
    for (const sx of [-12.0, -8.8]) {
      g.cylinder(0.32, 0.25, 0.20, 16, sx, 1.26, 9.04, "#ffffff");
      g.cylinder(0.032, 0.032, 0.30, 10, sx, 1.32, 9.36, "#cbd5e1");
      g.box(0.16, 0.035, 0.20, sx, 1.46, 9.26, "#cbd5e1");
      g.box(1.45, 1.36, 0.06, sx, 2.34, 9.52, "#dbeafe");
      g.box(1.58, 1.48, 0.04, sx, 2.34, 9.56, "#eab308");
      g.box(1.24, 0.06, 0.09, sx, 3.12, 9.48, "#fef08a");
    }

    // ۲ کابین دوش بارانی شیشه‌ای بزرگ و مجزا
    for (const dx of [-12.6, -8.2]) {
      g.box(3.2, 0.08, 3.0, dx, 0.17, -7.8, "#64748b");
      for (let t = -1.2; t <= 1.2; t += 0.42) g.box(2.85, 0.03, 0.20, dx, 0.22, -7.8 + t, "#8b5a2b");
      g.box(0.07, 0.07, 0.72, dx, 3.40, -9.05, "#cbd5e1");
      g.cylinder(0.36, 0.36, 0.04, 18, dx, 3.35, -8.62, "#e2e8f0");
      g.box(0.08, 0.92, 0.08, dx, 1.62, -9.38, "#cbd5e1");
    }
    g.box(0.22, 3.35, 3.1, -10.4, 1.82, -7.8, "#f1f5f9");

    // --- فضای تنفس ۴.۸ متری بین ساختمان رختکن و حوض استخر ---
    for (const pz of [-8.8, 8.8]) {
      g.cylinder(0.46, 0.34, 0.76, 12, -2.4, 0.50, pz, "#f8fafc");
      g.cylinder(0.11, 0.14, 1.55, 8, -2.4, 1.52, pz, "#78350f");
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        g.quad([-2.4, 2.28, pz], [-2.4+Math.cos(a-0.3)*0.36, 2.44, pz+Math.sin(a-0.3)*0.36], [-2.4+Math.cos(a)*0.82, 2.04, pz+Math.sin(a)*0.82], [-2.4+Math.cos(a+0.3)*0.36, 2.44, pz+Math.sin(a+0.3)*0.36], "#15803d");
      }
    }

    // --- بال شرقی: حوض بزرگ استخر بی‌نهایت مرمر (13.2 × 11.4m) ---
    g.box(14.6, 0.28, 0.80,  7.0, 0.22,  4.6, "#f8fafc");
    g.box(14.6, 0.28, 0.80,  7.0, 0.22, -7.6, "#f8fafc");
    g.box(0.80, 0.28, 12.6,  0.0, 0.22, -1.5, "#f8fafc");
    g.box(0.80, 0.28, 12.6, 14.0, 0.22, -1.5, "#f8fafc");
    g.box(13.2, 0.08, 11.4, 7.0, -0.82, -1.5, "#0369a1");
    for (const lz of [-4.8, -1.5, 1.8]) {
      g.box(11.6, 0.04, 0.24, 7.0, -0.77, lz, "#0c4a6e");
      g.box(0.20, 0.04, 0.85, 12.6, -0.77, lz, "#0c4a6e");
    }
    g.box(13.2, 1.08, 0.16, 7.0, -0.26, -7.12, "#075985");
    g.box(13.2, 1.08, 0.16, 7.0, -0.26,  4.12, "#075985");
    g.box(0.16, 1.08, 11.4, 0.48, -0.26, -1.5, "#075985");
    g.box(0.16, 1.08, 11.4, 13.52, -0.26, -1.5, "#075985");
    for (let st = 0; st < 3; st++) g.box(0.62, 0.22, 3.6, 0.88 + st * 0.50, -0.05 - st * 0.22, -1.5, "#7dd3fc");
    for (const lx of [3.4, 10.6]) {
      for (const ox of [-0.30, 0.30]) {
        g.cylinder(0.032, 0.032, 1.48, 10, lx + ox, 0.14, 3.96, "#e2e8f0");
        g.cylinder(0.032, 0.032, 0.65, 10, lx + ox, 0.86, 4.36, "#e2e8f0", "z");
      }
      for (const sy of [-0.36, -0.08, 0.18]) g.box(0.62, 0.04, 0.09, lx, sy, 3.96, "#cbd5e1");
    }
    g.box(0.82, 0.38, 0.72, 15.2, 0.36, -1.5, "#334155");
    g.box(2.55, 0.09, 0.68, 14.0, 0.58, -1.5, "#f1f5f9");
    g.box(2.30, 0.02, 0.52, 14.0, 0.63, -1.5, "#94a3b8");
    g.box(13.2, 3.25, 0.72, 7.0, 1.76, -8.85, "#334155");
    g.box(13.5, 0.18, 0.86, 7.0, 3.38, -8.85, "#d4a238");
    for (let sx = 0.8; sx <= 13.2; sx += 0.75) g.box(0.56, 2.95, 0.12, sx, 1.70, -8.46, Math.round(sx) % 2 === 0 ? "#475569" : "#3f4a5c");
    g.box(7.2, 0.15, 0.56, 7.0, 2.72, -8.28, "#cbd5e1");

    // ۳ تخت آفتاب‌گیر با فاصله ۲.۶ متر + چترها عقب‌تر پشت تخت‌ها (بدون مسدود کردن دید استخر!)
    for (const lx of [2.6, 7.0, 11.4]) {
      g.box(1.06, 0.16, 2.25, lx, 0.32, 7.6, "#8b5a2b");
      g.box(0.96, 0.11, 2.12, lx, 0.44, 7.6, "#f8fafc");
      g.box(0.96, 0.11, 0.62, lx, 0.64, 8.38, "#f8fafc");
      g.box(0.46, 0.34, 0.46, lx + 1.05, 0.28, 7.8, "#d4a238");
    }
    for (const px of [4.8, 9.2]) {
      g.cylinder(0.055, 0.065, 2.75, 10, px, 1.52, 9.45, "#78350f");
      g.cylinder(0.02, 1.65, 0.50, 16, px, 2.95, 9.45, "#fef3c7");
      g.cylinder(0.28, 0.32, 0.14, 12, px, 0.18, 9.45, "#334155");
    }
    return g.build();
  })();

  const poolLockerDoorMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.08, 2.38, 1.12, 0, 0, 0.56, "#5c361f");
    g.box(0.04, 0.24, 0.04, 0.055, 0.06, 0.96, "#eab308");
    g.box(0.03, 0.16, 0.32, 0.05, 0.80, 0.56, "#d4a238");
    for (let v = 0; v < 3; v++) g.box(0.03, 0.035, 0.52, 0.05, 0.44 + v * 0.09, 0.56, "#2a180d");
    return g.build();
  })();
  const poolSlidingDoorMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.09, 3.40, 2.65, 0, 0, 0, "#93c5fd");
    g.box(0.11, 3.42, 0.10, 0, 0, -1.28, "#d4a238");
    g.box(0.11, 3.42, 0.10, 0, 0,  1.28, "#d4a238");
    g.box(0.12, 0.10, 2.66, 0, 1.68, 0, "#d4a238");
    g.box(0.12, 0.42, 0.08, 0.07, 0.0, -1.05, "#e2e8f0");
    return g.build();
  })();
  const poolCardLedMesh = (() => { const g = new GeoBuilder(); g.box(0.28, 0.14, 0.30, 0, 0, 0, "#ffffff"); return g.build(); })();
  const poolGlassMesh = (() => {
    const g = new GeoBuilder();
    g.box(6.4, 2.85, 0.06, -10.4, 1.60, -6.28, "#bae6fd");
    g.box(0.06, 3.45, 6.2, -4.8, 1.90, -6.2, "#bae6fd");
    g.box(0.06, 3.45, 6.2, -4.8, 1.90,  6.2, "#bae6fd");
    return g.build();
  })();
  const poolRippleMesh = (() => { const g = new GeoBuilder(); g.ring(0.55, 0.68, 24, 0.02, "#e0f2fe"); return g.build(); })();
  const poolRobeMesh = (() => { const g = new GeoBuilder(); g.box(0.68, 0.88, 0.44, 0, 0.94, 0, "#f8fafc"); g.box(0.70, 0.08, 0.46, 0, 0.92, 0, "#d4a238"); return g.build(); })();
  const poolShortsMesh = (() => { const g = new GeoBuilder(); g.box(0.64, 0.40, 0.40, 0, 0.68, 0, "#06b6d4"); g.box(0.66, 0.06, 0.42, 0, 0.84, 0, "#fef08a"); return g.build(); })();
  const bxPlayerGloveMesh = (() => { const g = new GeoBuilder(); addSmoothSphere(g, 0.16, 0, 0, 0, "#dc2626", 12, 10); g.cylinder(0.11, 0.10, 0.14, 10, 0, 0, -0.14, "#18181b", "z"); return g.build(); })();
  const poolWaterMesh = (() => { const g = new GeoBuilder(); g.box(13.0, 0.06, 11.2, 7.0, 0.16, -1.5, "#22d3ee"); return g.build(); })();
  const poolFallMesh = (() => { const g = new GeoBuilder(); g.box(7.0, 2.66, 0.08, 7.0, 1.40, -8.08, "#7dd3fc"); return g.build(); })();
  const poolLedMesh = (() => {
    const g = new GeoBuilder();
    for (const lx of [2.6, 7.0, 11.4]) {
      g.cylinder(0.26, 0.26, 0.05, 14, lx, -0.22, -7.02, "#ffffff", "z");
      g.cylinder(0.26, 0.26, 0.05, 14, lx, -0.22,  4.02, "#ffffff", "z");
    }
    g.box(10.6, 0.06, 0.06, -10.4, 4.34, 0, "#fef08a");
    g.box(7.0, 0.06, 0.06, 7.0, 2.68, -7.98, "#67e8f9");
    return g.build();
  })();
  const poolShowerDropMesh = (() => {
    const g = new GeoBuilder();
    for (const dx of [-12.6, -8.2]) {
      for (let i = 0; i < 14; i++) {
        const rx = ((i * 37) % 100) / 100 * 0.56 - 0.28;
        const rz = ((i * 61) % 100) / 100 * 0.56 - 0.28;
        const ry = 0.50 + ((i * 23) % 100) / 100 * 2.65;
        g.box(0.026, 0.36, 0.026, dx + rx, ry, -8.62 + rz, "#e0f2fe");
      }
    }
    return g.build();
  })();

  // ==================== باشگاه بوکس دلباز و لاکچری VIP (BOXING_CLUB — 22 × 17.6m) ====================
  let boxingOpen = false, boxingMode = "bag";
  let bxCombo = 0, bxPower = 0, bxBest = 0, bxRound = 1, bxTimer = 60.0, bxTimerRun = false;
  let bxBagAngle = [0, 0, 0], bxBagVel = [0, 0, 0], bxSpeedAngle = 0, bxSpeedVel = 0;
  let bxDummyTilt = 0, bxDummyVel = 0, bxDummyHit = 0, bxGlovePunch = 0;

  const boxingClubMesh = (() => {
    const g = new GeoBuilder();
    g.box(22.0, 0.16, 17.6, 0, 0.02, 0, "#18181b");
    g.box(22.6, 0.08, 18.2, 0, -0.04, 0, "#09090b");
    g.box(22.2, 0.05, 0.12, 0, 0.11,  8.8, "#d4a238");
    g.box(22.2, 0.05, 0.12, 0, 0.11, -8.8, "#d4a238");
    g.box(0.12, 0.05, 17.6, -11.0, 0.11, 0, "#d4a238");
    g.box(0.12, 0.05, 17.6,  11.0, 0.11, 0, "#d4a238");
    g.box(21.6, 5.40, 0.36, 0, 2.80, -8.55, "#141418");
    g.box(0.36, 5.40, 17.4, -10.8, 2.80, 0, "#141418");
    for (let lx = -10.0; lx <= 10.0; lx += 0.65) g.box(0.20, 5.00, 0.14, lx, 2.75, -8.32, "#6b3e21");
    for (let lz = -7.8; lz <= 7.8; lz += 0.72) g.box(0.14, 5.00, 0.20, -10.56, 2.75, lz, "#6b3e21");
    for (const sx of [-10.7, 10.7]) for (const sz of [-8.4, 8.4]) g.box(0.34, 5.40, 0.34, sx, 2.80, sz, "#27272a");
    g.box(22.8, 0.34, 18.4, 0, 5.56, 0, "#111216");
    g.box(22.9, 0.10, 18.5, 0, 5.38, 0, "#d4a238");

    const rx = -2.6, rz = -0.8;
    g.box(6.0, 0.78, 6.0, rx, 0.49, rz, "#1c1917");
    g.box(5.8, 0.12, 5.8, rx, 0.90, rz, "#27272a");
    g.box(5.4, 0.03, 0.12, rx, 0.97, rz + 2.65, "#d4a238");
    g.box(5.4, 0.03, 0.12, rx, 0.97, rz - 2.65, "#d4a238");
    g.box(0.12, 0.03, 5.4, rx - 2.65, 0.97, rz, "#d4a238");
    g.box(0.12, 0.03, 5.4, rx + 2.65, 0.97, rz, "#d4a238");
    g.box(1.6, 0.02, 0.12, rx, 0.972, rz + 0.80, "#eab308");
    g.box(1.6, 0.02, 0.12, rx, 0.972, rz - 0.80, "#eab308");
    g.box(0.12, 0.02, 1.6, rx - 0.80, 0.972, rz, "#eab308");
    g.box(0.12, 0.02, 1.6, rx + 0.80, 0.972, rz, "#eab308");
    for (let s = 0; s < 3; s++) g.box(1.0, 0.24, 0.34, rx + 2.1, 0.20 + s * 0.24, rz + 3.18 - s * 0.30, "#71717a");
    const corners = [[rx-2.8,rz-2.8,"#dc2626"],[rx+2.8,rz+2.8,"#2563eb"],[rx-2.8,rz+2.8,"#f8fafc"],[rx+2.8,rz-2.8,"#f8fafc"]];
    for (const [cx, cz, pc] of corners) {
      g.cylinder(0.088, 0.098, 1.58, 12, cx, 1.70, cz, "#27272a");
      g.box(0.20, 1.18, 0.20, cx, 1.74, cz, pc);
    }
    const ropeYs = [1.40, 1.74, 2.08], ropeCols = ["#1d4ed8", "#f8fafc", "#dc2626"];
    for (let r = 0; r < 3; r++) {
      g.cylinder(0.028, 0.028, 5.6, 8, rx, ropeYs[r], rz - 2.78, ropeCols[r], "x");
      g.cylinder(0.028, 0.028, 5.6, 8, rx, ropeYs[r], rz + 2.78, ropeCols[r], "x");
      g.cylinder(0.028, 0.028, 5.6, 8, rx - 2.78, ropeYs[r], rz, ropeCols[r], "z");
      g.cylinder(0.028, 0.028, 5.6, 8, rx + 2.78, ropeYs[r], rz, ropeCols[r], "z");
    }
    g.box(5.4, 0.16, 5.4, rx, 4.78, rz, "#18181b");
    for (const sx of [rx - 2.35, rx + 2.35]) for (const sz of [rz - 2.35, rz + 2.35]) {
      g.cylinder(0.032, 0.032, 0.72, 8, sx, 5.10, sz, "#71717a");
      g.cylinder(0.19, 0.23, 0.28, 12, sx * 0.96 + rx * 0.04, 4.58, sz * 0.96 + rz * 0.04, "#27272a");
    }

    g.box(0.26, 0.28, 9.8, 7.4, 4.25, -0.8, "#27272a");
    for (const sz of [-5.5, 3.9]) g.box(0.20, 4.25, 0.20, 7.4, 2.18, sz, "#18181b");
    g.box(1.2, 0.09, 0.92, 7.4, 2.48, -7.25, "#6b3e21");
    g.box(0.38, 0.56, 0.18, 7.4, 2.78, -7.65, "#27272a");

    g.box(3.2, 1.30, 0.90, -9.45, 0.74, -4.4, "#1c1917");
    g.box(3.3, 0.06, 0.96, -9.45, 1.40, -4.4, "#eab308");
    g.box(1.75, 0.36, 0.10, -9.45, 1.98, -4.4, "#0f0f12");
    g.cylinder(0.26, 0.26, 0.12, 16, -9.45, 1.98, -4.34, "#facc15", "z");
    g.cylinder(0.16, 0.16, 0.14, 14, -9.45, 1.98, -4.32, "#d97706", "z");
    for (const ox of [-0.50, 0.50]) g.cylinder(0.15, 0.15, 0.11, 12, -9.45 + ox, 1.98, -4.36, "#eab308", "z");

    g.box(0.64, 2.40, 4.2, -9.85, 1.72, 3.0, "#3b2314");
    for (let gy = 0; gy < 3; gy++) {
      const sy = 0.94 + gy * 0.68;
      g.box(0.74, 0.06, 4.05, -9.70, sy, 3.0, "#8b5a2b");
      for (let gz = 0; gz < 3; gz++) {
        const pz = 1.75 + gz * 1.25;
        const gc = (gy + gz) % 2 === 0 ? "#dc2626" : "#d97706";
        for (const ox of [-0.14, 0.14]) {
          g.cylinder(0.08, 0.075, 0.14, 10, -9.48, sy + 0.11, pz + ox, "#18181b");
          addSmoothSphere(g, 0.12, -9.42, sy + 0.24, pz + ox, gc, 12, 8);
        }
      }
    }
    g.cylinder(0.20, 0.24, 0.16, 16, rx + 3.25, 1.08, rz + 2.5, "#facc15");
    g.cylinder(0.30, 0.30, 0.08, 12, rx + 2.30, 1.24, rz - 2.30, "#b91c1c");
    g.cylinder(0.05, 0.05, 0.32, 8, rx + 2.30, 1.06, rz - 2.30, "#cbd5e1");
    g.box(4.6, 0.14, 0.85, 2.2, 0.56, 7.2, "#1c1917");
    for (const bx of [0.3, 4.1]) g.box(0.18, 0.44, 0.72, bx, 0.32, 7.2, "#d4a238");
    return g.build();
  })();
  const boxingGlassMesh = (() => { const g = new GeoBuilder(); g.box(3.15, 1.56, 0.82, -9.45, 2.18, -4.4, "#bae6fd"); return g.build(); })();
  const boxingGlowMesh = (() => {
    const g = new GeoBuilder();
    const rx = -2.6, rz = -0.8;
    for (const sx of [rx - 2.25, rx + 2.25]) for (const sz of [rz - 2.25, rz + 2.25]) g.cylinder(0.19, 0.19, 0.05, 12, sx, 4.44, sz, "#fef9c3");
    g.box(3.15, 0.05, 0.68, -9.45, 2.94, -4.4, "#fef08a");
    g.box(20.6, 0.05, 0.06, 0, 5.30, -8.30, "#f59e0b");
    return g.build();
  })();
  function makePunchBagMesh(colHex) {
    const g = new GeoBuilder();
    g.cylinder(0.025, 0.025, 0.78, 8, 0, -0.39, 0, "#cbd5e1");
    g.cylinder(0.30, 0.30, 1.48, 18, 0, -1.50, 0, colHex);
    addSmoothSphere(g, 0.30, 0, -0.76, 0, colHex, 16, 10);
    addSmoothSphere(g, 0.29, 0, -2.24, 0, colHex, 16, 10);
    g.cylinder(0.306, 0.306, 0.10, 18, 0, -1.16, 0, "#eab308");
    g.cylinder(0.306, 0.306, 0.08, 18, 0, -1.88, 0, "#18181b");
    return g.build();
  }
  const bxBagMeshes = [makePunchBagMesh("#881337"), makePunchBagMesh("#18181b"), makePunchBagMesh("#92400e")];
  const bxSpeedBagMesh = (() => {
    const g = new GeoBuilder();
    addSmoothSphere(g, 0.16, 0, -0.22, 0, "#dc2626", 14, 10);
    g.cylinder(0.03, 0.11, 0.16, 12, 0, -0.06, 0, "#18181b");
    return g.build();
  })();
  const bxDummyMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.34, 0.42, 0.68, 16, 0, 0.34, 0, "#18181b");
    g.cylinder(0.36, 0.36, 0.06, 16, 0, 0.64, 0, "#eab308");
    g.cylinder(0.11, 0.13, 0.42, 12, 0, 0.86, 0, "#334155");
    g.box(0.56, 0.72, 0.32, 0, 1.40, 0, "#1f2937");
    g.box(0.60, 0.10, 0.34, 0, 1.66, 0, "#dc2626");
    for (const sx of [-0.34, 0.34]) {
      g.cylinder(0.085, 0.075, 0.38, 10, sx, 1.56, 0.18, "#334155", "z");
      addSmoothSphere(g, 0.135, sx * 0.78, 1.66, 0.38, "#dc2626", 12, 10);
    }
    addSmoothSphere(g, 0.19, 0, 1.98, 0, "#d4a373", 14, 10);
    g.cylinder(0.20, 0.20, 0.08, 14, 0, 2.08, 0, "#dc2626");
    g.box(0.22, 0.05, 0.04, 0, 1.99, 0.18, "#18181b");
    return g.build();
  })();

  // ==================== کلوب پینگ‌پنگ رویال ۳ میزه (طلایی · زمردی · آبی رویال + کاپ افتخارات و مدال!) ====================
  let ppOpen = false, ppTableIdx = 0, ppViewMode = "wide", ppPadColorIdx = 0;
  let ppPlayerScore = 0, ppAiScore = 0, ppRally = 0, ppBestRally = 0;
  let ppMedals = 0, ppCups = 0; const ppWonTables = new Set();
  let ppServing = true, ppBallActive = false;
  let ppBallX = 0, ppBallY = 1.32, ppBallZ = 2.15;
  let ppBallVx = 0, ppBallVy = 0, ppBallVz = 0;
  let ppPlayerPadX = 0, ppAiPadX = 0, ppPadSwing = 0;
  let ppLastShot = "fore";
  const PP_TABLES = [
    { name: "🟡 طلایی",     x: -9.0, prize: 25000, aiSpd: 5.5, retSpd: 6.0 },
    { name: "🟢 سبز",       x:  0.0, prize: 15000, aiSpd: 4.4, retSpd: 5.2 },
    { name: "🔵 آبی رویال", x:  9.0, prize: 20000, aiSpd: 5.0, retSpd: 5.7 },
  ];
  const PP_PAD_COLORS = [
    { name: "طلایی رویال", rubber: "#e8bc46", handle: "#5c361f", rgb: [1.0, 0.85, 0.30] },
    { name: "زمردی",       rubber: "#109168", handle: "#785a28", rgb: [0.10, 0.72, 0.48] },
    { name: "یاقوتی",      rubber: "#b91c1c", handle: "#1f2937", rgb: [0.85, 0.14, 0.16] },
    { name: "لاجوردی",     rubber: "#2563eb", handle: "#334155", rgb: [0.18, 0.46, 0.96] },
    { name: "رزگلد",       rubber: "#d97a7e", handle: "#6b4226", rgb: [0.92, 0.54, 0.56] },
  ];

  const pingpongClubMesh = (() => {
    const g = new GeoBuilder();
    g.box(32.6, 0.18, 16.6, 0, 0.02, 0, "#0b241f");
    g.box(32.0, 0.10, 16.0, 0, 0.10, 0, "#19352f");
    g.box(32.2, 0.055, 0.14, 0, 0.155,  8.0, "#d4af37");
    g.box(32.2, 0.055, 0.14, 0, 0.155, -8.0, "#d4af37");
    g.box(0.14, 0.055, 16.0, -16.0, 0.155, 0, "#d4af37");
    g.box(0.14, 0.055, 16.0,  16.0, 0.155, 0, "#d4af37");
    for (const lx of [-13.5, -4.5, 4.5, 13.5]) g.box(0.06, 0.015, 15.2, lx, 0.158, 0, "#c9a24b");

    const carpets = [[-9.0, "#0e2d26", "#e5b842"], [0.0, "#102823", "#10b981"], [9.0, "#0f1e36", "#60a5fa"]];
    for (const [cx, bg, trim] of carpets) {
      g.box(7.0, 0.028, 10.6, cx, 0.164, 0.2, bg);
      g.box(7.2, 0.022, 0.11, cx, 0.172,  5.5, trim);
      g.box(7.2, 0.022, 0.11, cx, 0.172, -5.1, trim);
      g.box(0.11, 0.022, 10.6, cx - 3.5, 0.172, 0.2, trim);
      g.box(0.11, 0.022, 10.6, cx + 3.5, 0.172, 0.2, trim);
    }
    g.box(31.8, 5.20, 0.36, 0, 2.72, -7.75, "#0d382f");
    for (let fx = -15.0; fx <= 15.0; fx += 0.90) g.box(0.10, 4.80, 0.16, fx, 2.66, -7.50, (Math.round(fx * 10) % 2 === 0) ? "#d4af37" : "#08241e");
    g.box(32.0, 0.18, 0.44, 0, 5.18, -7.72, "#d4af37");

    for (const sx of [-15.7, -7.8, 0.0, 7.8, 15.7]) {
      g.box(0.32, 5.20, 0.32, sx, 2.72, -7.7, "#0a2a23");
      g.box(0.14, 5.00, 0.38, sx, 2.68, -7.7, "#d4af37");
    }
    for (const sideX of [-15.7, 15.7]) {
      for (const pz of [-5.5, -1.8, 1.8, 5.5]) {
        g.box(0.28, 5.10, 0.28, sideX, 2.68, pz, "#0a2a23");
        g.box(0.10, 5.05, 0.34, sideX, 2.68, pz, "#d4af37");
      }
      for (const ly of [4.10, 4.45, 4.80]) g.box(0.12, 0.08, 15.4, sideX, ly, 0, "#d4af37");
      g.box(0.34, 0.24, 15.6, sideX, 0.28, 0, "#0b241f");
      g.box(0.36, 0.06, 15.7, sideX, 0.42, 0, "#c9a24b");
    }
    for (const fx of [-15.7, 15.7]) {
      g.box(0.36, 5.20, 0.36, fx, 2.72, 7.7, "#0a2a23");
      g.box(0.42, 0.16, 0.42, fx, 5.20, 7.7, "#d4af37");
    }
    g.box(32.8, 0.30, 16.8, 0, 5.38, 0, "#0b2a23");
    g.box(33.0, 0.12, 17.0, 0, 5.20, 0, "#d4af37");
    g.box(32.2, 0.08, 16.2, 0, 5.24, 0, "#071f1a");
    for (let rx = -14.0; rx <= 14.0; rx += 2.8) g.box(0.14, 0.16, 15.6, rx, 5.12, 0, "#9a6b2e");

    function addTable(tx, surfaceCol, frameCol, legCol, netCol, lineCol, pendantCol) {
      g.box(0.34, 0.11, 4.2, tx, 4.02, 0.2, pendantCol);
      g.box(0.05, 1.15, 0.05, tx, 4.62, -1.4, "#d4af37");
      g.box(0.05, 1.15, 0.05, tx, 4.62,  1.8, "#d4af37");
      for (const lz of [-1.35, 1.75]) {
        g.box(1.96, 0.14, 0.34, tx, 0.24, lz, frameCol);
        g.box(0.30, 0.72, 0.28, tx - 0.65, 0.60, lz, legCol);
        g.box(0.30, 0.72, 0.28, tx + 0.65, 0.60, lz, legCol);
        g.box(0.34, 0.08, 0.32, tx - 0.65, 0.90, lz, "#d4af37");
        g.box(0.34, 0.08, 0.32, tx + 0.65, 0.90, lz, "#d4af37");
      }
      g.box(0.20, 0.16, 3.1, tx, 0.42, 0.2, "#d4af37");
      g.box(3.16, 0.11, 5.48, tx, 0.96, 0.2, frameCol);
      g.box(3.04, 0.06, 5.36, tx, 1.03, 0.2, surfaceCol);
      g.box(3.00, 0.02, 0.07, tx, 1.066,  2.83, lineCol);
      g.box(3.00, 0.02, 0.07, tx, 1.066, -2.43, lineCol);
      g.box(0.07, 0.02, 5.30, tx - 1.48, 1.066, 0.2, lineCol);
      g.box(0.07, 0.02, 5.30, tx + 1.48, 1.066, 0.2, lineCol);
      g.box(0.05, 0.02, 5.26, tx, 1.066, 0.2, lineCol);
      for (const px of [tx - 1.64, tx + 1.64]) g.box(0.09, 0.34, 0.12, px, 1.19, 0.2, "#d4af37");
      g.box(3.26, 0.048, 0.048, tx, 1.33, 0.2, "#fef9c3");
      for (let nx = -1.5; nx <= 1.5; nx += 0.25) g.box(0.025, 0.22, 0.025, tx + nx, 1.20, 0.2, netCol);
      g.box(3.20, 0.025, 0.025, tx, 1.16, 0.2, "#d4af37");
      g.box(3.20, 0.025, 0.025, tx, 1.24, 0.2, netCol);
    }
    addTable(-9.0, "#ecc24b", "#8f6510", "#112e27", "#1c1917", "#fff9e6", "#c9941a");
    addTable( 0.0, "#0d8a60", "#d4af37", "#d4af37", "#064e3b", "#fef9e7", "#0f766e");
    addTable( 9.0, "#174ea6", "#d4af37", "#1e293b", "#0f172a", "#eff6ff", "#1d4ed8");

    // --- ویترین افتخارات باشکوه دیوار شمالی: کاپ افتخارات (برنز · طلا · نقره) + مدال‌های آویزان با روبان + ۵ راکت رنگی! ---
    g.box(10.0, 1.05, 1.15, 0, 0.68, -6.95, "#0a2c25");
    g.box(10.2, 0.09, 1.24, 0, 1.22, -6.95, "#d4af37");
    g.box(9.8, 0.05, 1.06, 0, 0.20, -6.95, "#d4af37");
    g.box(10.2, 3.35, 0.16, 0, 2.95, -7.48, "#07201a");
    g.box(10.4, 0.09, 0.22, 0, 4.64, -7.46, "#d4af37");
    g.box(10.4, 0.09, 0.22, 0, 1.32, -7.46, "#d4af37");
    function addCup(cx, cz, hScale, col, baseCol) {
      g.box(0.56 * hScale, 0.22 * hScale, 0.56 * hScale, cx, 1.28 + 0.11 * hScale, cz, baseCol);
      g.cylinder(0.11 * hScale, 0.18 * hScale, 0.34 * hScale, 14, cx, 1.28 + 0.38 * hScale, cz, col);
      g.cylinder(0.34 * hScale, 0.12 * hScale, 0.56 * hScale, 16, cx, 1.28 + 0.78 * hScale, cz, col);
      g.cylinder(0.35 * hScale, 0.35 * hScale, 0.05 * hScale, 16, cx, 1.28 + 1.06 * hScale, cz, "#fef9c3");
      for (const sx of [-1, 1]) g.box(0.10 * hScale, 0.36 * hScale, 0.05 * hScale, cx + sx * 0.34 * hScale, 1.28 + 0.80 * hScale, cz, col);
    }
    addCup(-2.35, -6.92, 0.84, "#cd7f32", "#1c1917");
    addCup( 0.0,  -6.92, 1.34, "#facc15", "#0f172a");
    addCup( 2.35, -6.92, 0.98, "#e2e8f0", "#1e293b");
    // میله برنجی و ۳ مدال آویزان با روبان ابریشمی
    g.cylinder(0.045, 0.045, 6.2, 12, 0, 3.88, -7.28, "#d4af37", "x");
    for (const [mx, mc, rc] of [[-1.6, "#cd7f32", "#991b1b"], [0.0, "#facc15", "#0d6b4c"], [1.6, "#e2e8f0", "#1d4ed8"]]) {
      g.box(0.14, 0.56, 0.04, mx - 0.08, 3.60, -7.28, rc);
      g.box(0.14, 0.56, 0.04, mx + 0.08, 3.60, -7.28, rc);
      g.cylinder(0.30, 0.30, 0.06, 18, mx, 3.16, -7.26, mc, "z");
      g.cylinder(0.18, 0.18, 0.075, 14, mx, 3.16, -7.25, "#fef9c3", "z");
    }
    for (const [rx, rc] of [[-4.2, "#e8bc46"], [-3.5, "#109168"], [3.3, "#b91c1c"], [4.0, "#2563eb"], [4.7, "#d97a7e"]]) {
      g.box(0.07, 0.28, 0.06, rx, 2.08, -7.30, "#5c361f");
      g.cylinder(0.20, 0.20, 0.05, 14, rx, 2.38, -7.30, rc, "z");
    }

    for (const [sx, flip] of [[-14.0, 1], [14.0, -1]]) {
      g.box(1.12, 0.46, 3.8, sx, 0.40, 2.2, "#9a512a");
      g.box(0.30, 0.94, 3.8, sx - flip * 0.44, 0.69, 2.2, "#7f3f1d");
      g.box(1.10, 0.09, 3.76, sx, 0.20, 2.2, "#d4af37");
      g.cylinder(0.48, 0.48, 0.06, 16, sx + flip * 1.18, 0.56, 2.2, "#d4af37");
      g.cylinder(0.08, 0.12, 0.40, 10, sx + flip * 1.18, 0.36, 2.2, "#0a2a23");
    }
    for (const [px, pz] of [[-14.4, -5.6], [14.4, -5.6], [-14.4, 6.4], [14.4, 6.4]]) {
      g.cylinder(0.46, 0.34, 0.74, 12, px, 0.52, pz, "#3f3226");
      g.cylinder(0.48, 0.46, 0.07, 12, px, 0.88, pz, "#d4af37");
      g.cylinder(0.09, 0.12, 1.25, 8, px, 1.40, pz, "#5c361f");
      addSmoothSphere(g, 0.64, px, 2.15, pz, "#2d5a42", 10, 8);
    }
    return g.build();
  })();
  const pingpongGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.20, 0.05, 3.9, -9.0, 3.96, 0.2, "#fef08a");
    g.box(0.20, 0.05, 3.9,  0.0, 3.96, 0.2, "#6ee7b7");
    g.box(0.20, 0.05, 3.9,  9.0, 3.96, 0.2, "#93c5fd");
    g.box(9.6, 0.06, 0.06, 0, 4.54, -7.36, "#fde68a");
    g.box(30.0, 0.05, 0.06, 0, 5.06, -7.42, "#f5d061");
    return g.build();
  })();
  // توپ ظریف و واقعی پینگ‌پنگ (تقریباً نصف اندازه قبلی!)
  const ppBallMesh = (() => { const g = new GeoBuilder(); addSmoothSphere(g, 0.068, 0, 0, 0, "#ffffff", 12, 10); return g.build(); })();
  const ppShadowMesh = (() => { const g = new GeoBuilder(); g.cylinder(0.072, 0.072, 0.015, 12, 0, 0, 0, "#051410"); return g.build(); })();
  // راکت شیک بدون هیچ حلقه زرد دور تیغه!
  const ppPadRubberMesh = (() => { const g = new GeoBuilder(); g.cylinder(0.26, 0.26, 0.048, 18, 0, 0.20, 0, "#ffffff", "z"); return g.build(); })();
  const ppPadHandleMesh = (() => { const g = new GeoBuilder(); g.box(0.088, 0.26, 0.060, 0, -0.07, 0, "#ffffff"); return g.build(); })();
  const ppPadAiMesh = (() => { const g = new GeoBuilder(); g.cylinder(0.25, 0.25, 0.045, 16, 0, 0.20, 0, "#dc2626", "z"); g.box(0.082, 0.25, 0.058, 0, -0.07, 0, "#1f2937"); return g.build(); })();

  // ---------- نمایشگاه فوق‌لاکچری شیشه‌ای و موتور هوندا CB1300 Super Four ----------
  let cbLivery = "classic"; // classic | blackgold | bluewhite
  let cbWheelieBtnHeld = false;

  const CB_LIVERIES = {
    classic:   { base: "#ffffff", accent: "#c81024", stripe: "#eab308", stripe2: "#172554", rim: "#d4a238", shock: "#dc2626", frame: "#b91c1c", fender: "#ffffff", pulsar: "#eab308", wing: "#ffffff", text: "#ffffff", label: "#b91c1c" },
    blackgold: { base: "#181c24", accent: "#0b0d12", stripe: "#d9a42c", stripe2: "#92400e", rim: "#d4a238", shock: "#d4a238", frame: "#8a661a", fender: "#181c24", pulsar: "#d4a238", wing: "#f5c542", text: "#f5c542", label: "#f5c542" },
    bluewhite: { base: "#f4f6f9", accent: "#123f94", stripe: "#d4a238", stripe2: "#0b1e47", rim: "#c8962e", shock: "#b91c1c", frame: "#64748b", fender: "#123f94", pulsar: "#94a3b8", wing: "#f8fafc", text: "#f8fafc", label: "#123f94" },
  };

  // نمایشگاه شیک VIP با سکوی دایره‌ای نورانی، سقف شناور ذغالی-طلایی، دیوار چوب گردو و طناب مخمل قرمز
  const bikeShopMesh = (() => {
    const g = new GeoBuilder();
    g.box(10.4, 0.16, 7.8, 0, -0.02, 0, "#0b0f1a");
    g.box(10.0, 0.08, 7.4, 0,  0.07, 0, "#1e293b");
    // فرش مخمل قرمز ورودی جلو (+Z) با زوار طلایی
    g.box(2.50, 0.022, 3.25, 0, 0.112, 2.35, "#991b1b");
    g.box(0.10, 0.025, 3.25, -1.25, 0.113, 2.35, "#eab308");
    g.box(0.10, 0.025, 3.25,  1.25, 0.113, 2.35, "#eab308");
    // سکوی نمایشگاه دایره‌ای مشکی براق وسط نمایشگاه
    g.cylinder(2.55, 2.68, 0.10, 36, 0, 0.15, -0.15, "#111827");
    g.cylinder(2.38, 2.38, 0.06, 36, 0, 0.18, -0.15, "#05070e");
    // ۴ ستون باریک مدرن استیل طلایی-شامپاینی
    for (const sx of [-4.45, 4.45]) {
      for (const sz of [-3.25, 3.25]) {
        g.cylinder(0.13, 0.15, 4.25, 16, sx, 2.22, sz, "#d4a017");
        g.cylinder(0.24, 0.28, 0.16, 16, sx, 0.17, sz, "#334155");
      }
    }
    // سقف کنسولی مدرن با وید شیشه‌ای (Skylight Atrium) و تیرهای طلایی-شامپاینی — نور آفتاب مستقیم روی موتور!
    // فریم محیطی سقف شناور (وسط باز برای نورگیر شیشه‌ای لوکس)
    g.box(10.8, 0.36, 1.55, 0, 4.48,  3.32, "#0f172a");
    g.box(10.8, 0.36, 1.55, 0, 4.48, -3.32, "#0f172a");
    g.box(1.75, 0.36, 5.12, -4.52, 4.48, 0, "#0f172a");
    g.box(1.75, 0.36, 5.12,  4.52, 4.48, 0, "#0f172a");
    // زوار طلایی محیطی سقف و داخل فریم نورگیر
    g.box(10.95, 0.10, 0.16, 0, 4.30,  4.08, "#eab308");
    g.box(10.95, 0.10, 0.16, 0, 4.30, -4.08, "#eab308");
    g.box(0.16, 0.10, 8.32, -5.40, 4.30, 0, "#eab308");
    g.box(0.16, 0.10, 8.32,  5.40, 4.30, 0, "#eab308");
    // لوورها و تیرهای متقاطع آتریوم سقفی
    for (const bx of [-2.0, 0.0, 2.0]) {
      g.box(0.14, 0.18, 5.15, bx, 4.46, 0, "#3f2414");
      g.box(0.16, 0.04, 5.15, bx, 4.35, 0, "#eab308");
    }
    for (const bz of [-1.2, 1.2]) {
      g.box(7.35, 0.14, 0.12, 0, 4.48, bz, "#1e293b");
    }
    // ۴ پروژکتور ریلی مشکی دور سقف نورگیر
    for (const lx of [-2.0, 2.0]) {
      for (const lz of [-1.6, 1.5]) {
        g.cylinder(0.12, 0.16, 0.28, 12, lx, 4.14, lz, "#1f2937");
      }
    }
    // دیوار دکوراتیو پشتی با لوورهای چوب گردو و پنل مرمری مرکزی
    g.box(9.4, 4.15, 0.30, 0, 2.18, -3.45, "#111827");
    for (let i = -4.2; i <= 4.2; i += 0.36) {
      if (Math.abs(i) < 1.9) continue;
      g.box(0.14, 3.85, 0.10, i, 2.15, -3.26, "#6b3f21");
    }
    g.box(3.8, 3.4, 0.14, 0, 2.05, -3.25, "#090c14");
    g.box(3.92, 0.08, 0.16, 0, 3.76, -3.24, "#eab308");
    g.box(3.92, 0.08, 0.16, 0, 0.38, -3.24, "#eab308");
    g.box(0.08, 3.42, 0.16, -1.92, 2.07, -3.24, "#eab308");
    g.box(0.08, 3.42, 0.16,  1.92, 2.07, -3.24, "#eab308");
    // قاب طلایی داخلی برای پوستر رنگی تمام‌قد Honda CB1300 Super Four SC54
    // نرده‌های کوتاه شیک طرفین با گیره‌های کروم
    for (const sx of [-4.45, 4.45]) {
      g.box(0.08, 0.10, 5.4, sx, 0.15, -0.25, "#94a3b8");
      g.box(0.05, 0.06, 5.4, sx, 0.92, -0.25, "#cbd5e1");
    }
    // ۴ پایه طلایی و طناب مخمل قرمز دو طرف فرش ورودی
    for (const sx of [-2.18, 2.18]) {
      for (const sz of [2.70, 3.55]) {
        g.cylinder(0.045, 0.045, 0.88, 10, sx, 0.54, sz, "#eab308");
        g.cylinder(0.14, 0.16, 0.06, 12, sx, 0.13, sz, "#d4a017");
        addSmoothSphere(g, 0.072, sx, 0.99, sz, "#facc15", 12, 8);
      }
      g.cylinder(0.032, 0.032, 0.88, 8, sx, 0.80, 3.12, "#b91c1c", "z");
    }
    // ۲ گلدان سرامیکی سفید و نخل‌های تزیینی دو طرف ورودی (جمع‌وجور تا دید دوربین و سکو کاملاً باز بماند)
    for (const sx of [-4.68, 4.68]) {
      g.cylinder(0.32, 0.25, 0.56, 14, sx, 0.39, 3.32, "#e2e8f0");
      g.cylinder(0.085, 0.105, 1.05, 10, sx, 1.08, 3.32, "#78350f");
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        g.quad(
          [sx, 1.60, 3.32],
          [sx + Math.cos(a - 0.3)*0.26, 1.72, 3.32 + Math.sin(a - 0.3)*0.26],
          [sx + Math.cos(a)*0.54, 1.48, 3.32 + Math.sin(a)*0.54],
          [sx + Math.cos(a + 0.3)*0.26, 1.72, 3.32 + Math.sin(a + 0.3)*0.26],
          "#16a34a"
        );
      }
    }
    return g.build();
  })();

  const bikeShopGlowMesh = (() => {
    const g = new GeoBuilder();
    g.box(10.08, 0.06, 0.08, 0, 0.11,  3.72, "#facc15");
    g.box(10.08, 0.06, 0.08, 0, 0.11, -3.72, "#facc15");
    g.box(0.08, 0.06, 7.52, -5.00, 0.11, 0, "#facc15");
    g.box(0.08, 0.06, 7.52,  5.00, 0.11, 0, "#facc15");
    const segs = 32, rIn = 2.40, rOut = 2.58;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      g.quad(
        [Math.cos(a0)*rIn, 0.214, -0.15 + Math.sin(a0)*rIn],
        [Math.cos(a0)*rOut, 0.214, -0.15 + Math.sin(a0)*rOut],
        [Math.cos(a1)*rOut, 0.214, -0.15 + Math.sin(a1)*rOut],
        [Math.cos(a1)*rIn, 0.214, -0.15 + Math.sin(a1)*rIn],
        "#fef08a"
      );
    }
    for (const lx of [-2.0, 2.0]) {
      for (const lz of [-1.6, 1.5]) {
        g.cylinder(0.11, 0.11, 0.04, 12, lx, 4.00, lz, "#fef9c3");
      }
    }
    // نوار LED قرمز-گرم و طلایی پشت پنل کلکسیونی و کف سکو
    // قاب نوری دور پوستر رنگی نمایشگاه
    g.box(3.55, 0.045, 0.04, 0, 3.66, -3.14, "#fef08a");
    g.box(3.55, 0.045, 0.04, 0, 0.48, -3.14, "#fef08a");
    g.box(0.05, 3.12, 0.04, -1.78, 2.07, -3.14, "#fde047");
    g.box(0.05, 3.12, 0.04,  1.78, 2.07, -3.14, "#fde047");
    return g.build();
  })();

  const bikeShopGlassMesh = (() => {
    const g = new GeoBuilder();
    for (const sx of [-4.45, 4.45]) {
      g.box(0.04, 0.72, 5.2, sx, 0.55, -0.25, "#7dd3fc");
    }
    // شیشه شفاف سقف نورگیر آتریوم
    g.box(7.35, 0.05, 5.10, 0, 4.56, 0, "#bae6fd");
    return g.build();
  })();

  // ================= 2021 HONDA CB1300 SUPER FOUR (SC54) — EXACT SCULPTED & UV-TEXTURED 3D MODEL =================
  function cbVNorm(a, b, c) {
    const ux = b[0]-a[0], uy = b[1]-a[1], uz = b[2]-a[2];
    const vx = c[0]-a[0], vy = c[1]-a[1], vz = c[2]-a[2];
    const nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx/l, ny/l, nz/l];
  }
  function cbAddTorusX(g, R, r, segU, segV, cx, cy, cz, col, rScaleX = 1.0) {
    for (let i = 0; i < segU; i++) {
      const u0 = (i / segU) * Math.PI * 2, u1 = ((i + 1) / segU) * Math.PI * 2;
      const cu0 = Math.cos(u0), su0 = Math.sin(u0), cu1 = Math.cos(u1), su1 = Math.sin(u1);
      for (let j = 0; j < segV; j++) {
        const v0 = (j / segV) * Math.PI * 2, v1 = ((j + 1) / segV) * Math.PI * 2;
        const cv0 = Math.cos(v0), sv0 = Math.sin(v0), cv1 = Math.cos(v1), sv1 = Math.sin(v1);
        const rr0 = R + r * cv0, rr1 = R + r * cv1;
        const p00 = [cx + r * sv0 * rScaleX, cy + rr0 * cu0, cz + rr0 * su0];
        const p10 = [cx + r * sv0 * rScaleX, cy + rr0 * cu1, cz + rr0 * su1];
        const p11 = [cx + r * sv1 * rScaleX, cy + rr1 * cu1, cz + rr1 * su1];
        const p01 = [cx + r * sv1 * rScaleX, cy + rr1 * cu0, cz + rr1 * su0];
        g.quad(p00, p01, p11, p10, col);
      }
    }
  }
  function cbAddOpenRingX(g, rIn, rOut, halfW, segs, cx, cy, cz, col) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      // Both faces + outer & inner lips for true hollow wheel rim / perforated brake rotor!
      g.quad([cx+halfW, cy+c0*rIn, cz+s0*rIn], [cx+halfW, cy+c1*rIn, cz+s1*rIn], [cx+halfW, cy+c1*rOut, cz+s1*rOut], [cx+halfW, cy+c0*rOut, cz+s0*rOut], col);
      g.quad([cx-halfW, cy+c0*rOut, cz+s0*rOut], [cx-halfW, cy+c1*rOut, cz+s1*rOut], [cx-halfW, cy+c1*rIn, cz+s1*rIn], [cx-halfW, cy+c0*rIn, cz+s0*rIn], col);
      g.quad([cx-halfW, cy+c0*rOut, cz+s0*rOut], [cx+halfW, cy+c0*rOut, cz+s0*rOut], [cx+halfW, cy+c1*rOut, cz+s1*rOut], [cx-halfW, cy+c1*rOut, cz+s1*rOut], col);
      g.quad([cx+halfW, cy+c0*rIn, cz+s0*rIn], [cx-halfW, cy+c0*rIn, cz+s0*rIn], [cx-halfW, cy+c1*rIn, cz+s1*rIn], [cx+halfW, cy+c1*rIn, cz+s1*rIn], col);
    }
  }
  function cbAddTubePath(g, pts, r0, r1, segs, col) {
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = i / (pts.length - 1), t1 = (i + 1) / (pts.length - 1);
      addSmoothArmTube(g, pts[i], pts[i + 1], r0 + (r1 - r0) * t0, r0 + (r1 - r0) * t1, col, segs);
    }
  }
  function cbSampleSpline(ctrl, n) {
    const out = [];
    for (let k = 0; k <= n; k++) {
      const t = (k / n) * (ctrl.length - 1);
      const i = Math.min(ctrl.length - 2, Math.floor(t));
      const f = t - i;
      const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
      const f2 = f * f, f3 = f2 * f;
      out.push([0, 1, 2].map(d => 0.5 * ((2*p1[d]) + (-p0[d]+p2[d])*f + (2*p0[d]-5*p1[d]+4*p2[d]-p3[d])*f2 + (-p0[d]+3*p1[d]-3*p2[d]+p3[d])*f3)));
    }
    return out;
  }
  function cbAddSmoothLoft(g, rings, col, closeEnds = true) {
    const nR = rings.length, nS = rings[0].length;
    for (let i = 0; i < nR - 1; i++) {
      const rA = rings[i], rB = rings[i + 1];
      for (let j = 0; j < nS; j++) {
        const jn = (j + 1) % nS;
        g.quad(rA[j], rA[jn], rB[jn], rB[j], col);
      }
    }
    if (closeEnds) {
      const c0 = rings[0].reduce((a, p) => [a[0]+p[0]/nS, a[1]+p[1]/nS, a[2]+p[2]/nS], [0,0,0]);
      const c1 = rings[nR-1].reduce((a, p) => [a[0]+p[0]/nS, a[1]+p[1]/nS, a[2]+p[2]/nS], [0,0,0]);
      for (let j = 0; j < nS; j++) {
        const jn = (j + 1) % nS;
        g.tri(c0, rings[0][jn], rings[0][j], col);
        g.tri(c1, rings[nR-1][j], rings[nR-1][jn], col);
      }
    }
  }
  // Smooth vertex-normal textured loft for Honda CB1300 SC54 Fuel Tank & Tail Cowl!
  function cbBuildLoftTexGeo(rings, uvFn, sideFlip = false) {
    const nR = rings.length, nS = rings[0].length;
    const vNorms = Array.from({ length: nR }, () => Array.from({ length: nS }, () => [0, 0, 0]));
    const addN = (i, j, n) => { vNorms[i][j][0] += n[0]; vNorms[i][j][1] += n[1]; vNorms[i][j][2] += n[2]; };
    for (let i = 0; i < nR - 1; i++) {
      for (let j = 0; j < nS; j++) {
        const jn = (j + 1) % nS;
        const a = rings[i][j], b = rings[i][jn], c = rings[i+1][jn], d = rings[i+1][j];
        const n = sideFlip ? cbVNorm(a, d, c) : cbVNorm(a, b, c);
        addN(i, j, n); addN(i, jn, n); addN(i+1, jn, n); addN(i+1, j, n);
      }
    }
    for (let i = 0; i < nR; i++) for (let j = 0; j < nS; j++) {
      const l = Math.hypot(...vNorms[i][j]) || 1;
      vNorms[i][j] = [vNorms[i][j][0]/l, vNorms[i][j][1]/l, vNorms[i][j][2]/l];
    }
    const pos = [], norm = [], uv = [];
    const pushV = (i, j, uvOverride) => {
      pos.push(...rings[i][j]);
      norm.push(...vNorms[i][j]);
      uv.push(...uvOverride);
    };
    for (let i = 0; i < nR - 1; i++) {
      for (let j = 0; j < nS; j++) {
        const jn = (j + 1) % nS;
        const u00 = uvFn(i, j, rings[i][j]), u01 = uvFn(i, jn, rings[i][jn]);
        const u11 = uvFn(i+1, jn, rings[i+1][jn]), u10 = uvFn(i+1, j, rings[i+1][j]);
        // Keep triangle winding outward!
        if (!sideFlip) {
          pushV(i, j, u00); pushV(i, jn, u01); pushV(i+1, jn, u11);
          pushV(i, j, u00); pushV(i+1, jn, u11); pushV(i+1, j, u10);
        } else {
          pushV(i, j, u00); pushV(i+1, jn, u11); pushV(i, jn, u01);
          pushV(i, j, u00); pushV(i+1, j, u10); pushV(i+1, jn, u11);
        }
      }
    }
    return makeLegoTexGeo(pos, norm, uv);
  }
  function cbMakeQuadTexGeo(p0, p1, p2, p3, nx, ny, nz) {
    // p0=BL, p1=BR, p2=TR, p3=TL -> u:0->1, v:0(bottom)->1(top) flipped for canvas top-down
    return makeLegoTexGeo(
      [...p0, ...p1, ...p2, ...p0, ...p2, ...p3],
      [nx,ny,nz, nx,ny,nz, nx,ny,nz, nx,ny,nz, nx,ny,nz, nx,ny,nz],
      [0,1, 1,1, 1,0, 0,1, 1,0, 0,0]
    );
  }
  function cbMakeDiscTexGeo(r, segs, cx, cy, cz, dirZ = 1) {
    const pos = [], norm = [], uv = [];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      pos.push(cx, cy, cz); norm.push(0, 0, dirZ); uv.push(0.5, 0.5);
      if (dirZ > 0) {
        pos.push(cx + c0*r, cy + s0*r, cz); norm.push(0,0,1); uv.push(0.5+c0*0.49, 0.5-s0*0.49);
        pos.push(cx + c1*r, cy + s1*r, cz); norm.push(0,0,1); uv.push(0.5+c1*0.49, 0.5-s1*0.49);
      } else {
        pos.push(cx + c1*r, cy + s1*r, cz); norm.push(0,0,-1); uv.push(0.5+c1*0.49, 0.5-s1*0.49);
        pos.push(cx + c0*r, cy + s0*r, cz); norm.push(0,0,-1); uv.push(0.5+c0*0.49, 0.5-s0*0.49);
      }
    }
    return makeLegoTexGeo(pos, norm, uv);
  }

  // ---- چرخ واقعی توخالی هوندا CB1300 SC54 با پره‌های Y طلایی، تایر توری گرد و دیسک‌های ترمز سوراخ‌دار! ----
  function buildCB1300Wheel(isFront, rimHex) {
    const g = new GeoBuilder();
    const tireR = isFront ? 0.312 : 0.298;
    const tireTube = isFront ? 0.070 : 0.090;
    const xScale = isFront ? 0.96 : 1.15;
    cbAddTorusX(g, tireR, tireTube, 36, 14, 0, 0, 0, "#14171d", xScale);
    // طوقه توخالی طلایی آنودایز شده با لبه دوبل
    cbAddOpenRingX(g, 0.220, 0.252, isFront ? 0.056 : 0.078, 32, 0, 0, 0, rimHex);
    cbAddOpenRingX(g, 0.205, 0.224, isFront ? 0.044 : 0.062, 32, 0, 0, 0, "#9e741f");
    // ۱۰ پره Y‌شکل طلایی (۵ دوشاخه دقیق SC54) + توپی وسط ماشین‌کاری شده
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const pMid = [0, Math.cos(a) * 0.095, Math.sin(a) * 0.095];
      const pA = [0, Math.cos(a - 0.26) * 0.222, Math.sin(a - 0.26) * 0.222];
      const pB = [0, Math.cos(a + 0.26) * 0.222, Math.sin(a + 0.26) * 0.222];
      addSmoothArmTube(g, [0, 0, 0], pMid, 0.022, 0.017, rimHex, 8);
      addSmoothArmTube(g, pMid, pA, 0.015, 0.012, rimHex, 7);
      addSmoothArmTube(g, pMid, pB, 0.015, 0.012, rimHex, 7);
    }
    g.cylinder(0.064, 0.064, isFront ? 0.145 : 0.175, 18, 0, 0, 0, "#242933", "x");
    g.cylinder(0.028, 0.028, isFront ? 0.22 : 0.25, 14, 0, 0, 0, "#cbd5e1", "x");

    if (isFront) {
      // دیسک‌های ترمز شناور دوبل جلو ۳۱۰ میلی‌متر با کریر داخلی طلایی/مشکی و پین‌های برنجی!
      for (const sx of [-0.078, 0.078]) {
        cbAddOpenRingX(g, 0.138, 0.194, 0.0045, 32, sx, 0, 0, "#cbd5e1");
        cbAddOpenRingX(g, 0.082, 0.140, 0.0040, 24, sx, 0, 0, "#1f242e");
        for (let b = 0; b < 8; b++) {
          const ba = (b / 8) * Math.PI * 2;
          g.cylinder(0.010, 0.010, 0.011, 8, sx, Math.cos(ba)*0.138, Math.sin(ba)*0.138, "#d4a238", "x");
          g.cylinder(0.009, 0.009, 0.011, 6, sx, Math.cos(ba + 0.18)*0.168, Math.sin(ba + 0.18)*0.168, "#1e293b", "x");
        }
        for (let h = 0; h < 16; h++) {
          const ha = (h / 16) * Math.PI * 2;
          g.cylinder(0.0055, 0.0055, 0.010, 6, sx, Math.cos(ha)*0.172, Math.sin(ha)*0.172, "#334155", "x");
        }
      }
    } else {
      // دیسک ترمز عقب (سمت راست -X) و خورشیدی طلایی زنجیر (سمت چپ +X)
      cbAddOpenRingX(g, 0.102, 0.150, 0.005, 24, -0.102, 0, 0, "#cbd5e1");
      cbAddOpenRingX(g, 0.064, 0.104, 0.004, 18, -0.102, 0, 0, "#334155");
      cbAddOpenRingX(g, 0.068, 0.142, 0.006, 26,  0.102, 0, 0, "#b78826");
      for (let t = 0; t < 18; t++) {
        const ta = (t / 18) * Math.PI * 2;
        g.box(0.010, 0.018, 0.014, 0.102, Math.cos(ta)*0.148, Math.sin(ta)*0.148, "#d4a238");
      }
    }
    return g.build();
  }

  // ---- تکسچرهای گرافیکی اورجینال باک، فلاپ دم، نشان CB1300، چراغ LED و ۲ ساعت آنالوگ ----
  function makeCBTankTex(liv) {
    return makeCanvasTex(1024, 512, (ctx, w, h) => {
      ctx.fillStyle = liv.base;
      ctx.fillRect(0, 0, w, h);
      // الگوی دقیق ۲۰۲۱ Honda CB1300 Super Four SC54:
      // بالا و ناحیه زانوی عقب سفید صدفی (Pearl Sunbeam White)، نوار اریب زرشکی متالیک (Candy Prominence Red) روی پهلو و جلوی باک!
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(w * 0.24, h * 0.22);
      ctx.bezierCurveTo(w * 0.46, h * 0.20, w * 0.72, h * 0.26, w * 0.96, h * 0.46);
      ctx.lineTo(w * 0.95, h * 0.78);
      ctx.bezierCurveTo(w * 0.74, h * 0.78, w * 0.56, h * 0.74, w * 0.46, h * 0.62);
      ctx.bezierCurveTo(w * 0.42, h * 0.52, w * 0.46, h * 0.34, w * 0.24, h * 0.22);
      ctx.closePath();
      const redG = ctx.createLinearGradient(0, h * 0.20, 0, h * 0.80);
      redG.addColorStop(0.0, liv.accent);
      redG.addColorStop(0.55, liv.accent);
      redG.addColorStop(1.0, liv.stripe2);
      ctx.fillStyle = liv.accent;
      ctx.fill();
      ctx.lineWidth = 8; ctx.strokeStyle = liv.stripe2; ctx.stroke();
      ctx.lineWidth = 4; ctx.strokeStyle = liv.stripe;  ctx.stroke();
      ctx.restore();
      // خط دوبل اسپرت طلایی و سرمه‌ای زیر نوار زرشکی (امضای دقیق ۲۰۲۱ SC54)
      ctx.beginPath();
      ctx.moveTo(w * 0.45, h * 0.71);
      ctx.quadraticCurveTo(w * 0.68, h * 0.84, w * 0.95, h * 0.84);
      ctx.lineWidth = 11; ctx.strokeStyle = liv.stripe; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(w * 0.45, h * 0.76);
      ctx.quadraticCurveTo(w * 0.68, h * 0.89, w * 0.95, h * 0.89);
      ctx.lineWidth = 7; ctx.strokeStyle = liv.stripe2; ctx.stroke();
      // نشان بال هوندا + نوشته شفاف HONDA در وسط نوار زرشکی
      ctx.save();
      ctx.translate(w * 0.66, h * 0.44);
      ctx.fillStyle = liv.wing;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(-44 + i*10, -24 + i*11);
        ctx.lineTo(52 - i*6, -34 + i*10);
        ctx.lineTo(42 - i*6, -24 + i*10);
        ctx.lineTo(-32 + i*10, -14 + i*11);
        ctx.closePath();
        ctx.fill();
      }
      ctx.font = "900 34px 'Arial Black', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = liv.wing;
      ctx.fillText("HONDA", 4, 18);
      ctx.restore();
      // درخشش لاک شفاف روی تاج سفید باک
      const sp = ctx.createLinearGradient(0, 0, 0, h * 0.25);
      sp.addColorStop(0, "rgba(255,255,255,0.34)");
      sp.addColorStop(1, "rgba(255,255,255,0.0)");
      ctx.fillStyle = sp; ctx.fillRect(0, 0, w, h * 0.25);
    });
  }
  function makeCBTailTex(liv) {
    return makeCanvasTex(512, 256, (ctx, w, h) => {
      ctx.fillStyle = liv.base; ctx.fillRect(0, 0, w, h);
      // نوار اریب مسابقه‌ای دم عقب CB1300
      ctx.beginPath();
      ctx.moveTo(w * 0.08, h * 0.72);
      ctx.lineTo(w * 0.90, h * 0.22);
      ctx.lineTo(w * 0.94, h * 0.42);
      ctx.lineTo(w * 0.14, h * 0.88);
      ctx.closePath();
      ctx.fillStyle = liv.accent; ctx.fill();
      ctx.lineWidth = 6; ctx.strokeStyle = liv.stripe2; ctx.stroke();
      ctx.lineWidth = 3; ctx.strokeStyle = liv.stripe;  ctx.stroke();
      ctx.fillStyle = liv.label;
      ctx.font = "900 26px sans-serif";
      ctx.fillText("CB1300", w * 0.56, h * 0.72);
    });
  }
  function makeCBSideBadgeTex(liv) {
    return makeCanvasTex(512, 160, (ctx, w, h) => {
      ctx.fillStyle = "#181b22"; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#3b4252"; ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.font = "italic 900 66px 'Arial Black', sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#e2e8f0"; ctx.fillText("CB1300", w * 0.50, h * 0.42);
      ctx.font = "800 28px sans-serif";
      ctx.fillStyle = liv.label; ctx.fillText("SUPER FOUR", w * 0.50, h * 0.77);
    });
  }
  const cbHeadLensTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    const cx = w/2, cy = h/2;
    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, 126);
    bg.addColorStop(0.0, "#ffffff");
    bg.addColorStop(0.45, "#dbeafe");
    bg.addColorStop(0.82, "#475569");
    bg.addColorStop(1.0, "#0f172a");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    // رینگ DRL هاله‌ای دور چراغ LED جدید CB1300
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 14;
    ctx.beginPath(); ctx.arc(cx, cy, 100, 0, Math.PI * 2); ctx.stroke();
    // خط تقسیم کروم وسط چراغ (بالا و پایین دوطبقه LED)
    ctx.fillStyle = "#94a3b8"; ctx.fillRect(28, cy - 8, w - 56, 16);
    ctx.fillStyle = "#e2e8f0"; ctx.fillRect(30, cy - 3, w - 60, 6);
    // ۴ لنز پروژکتوری بالایی و پایینی
    for (const [lx, ly, r] of [[cx-38, cy-46, 24], [cx+38, cy-46, 24], [cx, cy+46, 28]]) {
      const g2 = ctx.createRadialGradient(lx, ly, 4, lx, ly, r);
      g2.addColorStop(0, "#ffffff"); g2.addColorStop(0.7, "#e0f2fe"); g2.addColorStop(1, "#334155");
      ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.fill();
    }
  });
  const cbGaugeTex = makeCanvasTex(256, 256, (ctx, w, h) => {
    const cx = w/2, cy = h/2;
    ctx.fillStyle = "#0b0e14"; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#cbd5e1"; ctx.lineWidth = 12;
    ctx.beginPath(); ctx.arc(cx, cy, 114, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * 0.72 + (i / 12) * Math.PI * 1.56;
      ctx.strokeStyle = i >= 9 ? "#ef4444" : "#f8fafc";
      ctx.lineWidth = i % 2 === 0 ? 6 : 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a)*82, cy + Math.sin(a)*82);
      ctx.lineTo(cx + Math.cos(a)*102, cy + Math.sin(a)*102);
      ctx.stroke();
    }
    ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx - 56, cy + 48); ctx.stroke();
    ctx.fillStyle = "#94a3b8"; ctx.beginPath(); ctx.arc(cx, cy, 12, 0, Math.PI * 2); ctx.fill();
  });

  // ---- لافت‌های دقیق UV-دار باک و دم Honda CB1300 Super Four SC54 ----
  function makeCBTankSideGeo(sideSign) {
    // sideSign: -1 (right/exhaust side facing hero camera!), +1 (left side)
    // Z from -0.09 (seat junction) to +0.57 (steering neck)
    const st = [
      // [z, yBot, yTop, halfW, kneeIndent] — باک عضلانی و قوس‌دار واقعی ۲۰۲۱ SC54
      [-0.12, 0.87, 0.97, 0.130, 0.01],
      [-0.02, 0.86, 1.08, 0.172, 0.022],
      [ 0.10, 0.86, 1.18, 0.218, 0.025],
      [ 0.22, 0.87, 1.23, 0.248, 0.020],
      [ 0.34, 0.88, 1.24, 0.262, 0.010],
      [ 0.45, 0.89, 1.23, 0.252, 0.004],
      [ 0.54, 0.93, 1.18, 0.205, 0.0],
      [ 0.60, 0.99, 1.09, 0.110, 0.0],
    ];
    const nV = 12;
    const rings = st.map(([z, yb, yt, hw, kn]) => {
      const r = [];
      for (let j = 0; j <= nV; j++) {
        const s = j / nV; // 0 bottom edge -> 1 top centerline
        const bulge = Math.sin(s * Math.PI * 0.92);
        const kneeCut = Math.exp(-Math.pow((s - 0.26) / 0.22, 2)) * kn;
        const xMag = Math.max(0.0, (hw * (0.35 + 0.65 * bulge) - kneeCut) * (s > 0.99 ? 0.0 : 1.0));
        const y = yb + (yt - yb) * Math.pow(s, 0.78);
        r.push([sideSign * xMag, y, z]);
      }
      return r;
    });
    // Right side (-1) viewed from -X: -Z is LEFT (u=0), +Z is RIGHT (u=1) -> "HONDA" reads L->R!
    // Left side (+1) viewed from +X: +Z is LEFT (u=0), -Z is RIGHT (u=1) -> "HONDA" reads L->R!
    const pos = [], norm = [], uv = [];
    const nR = rings.length, nS = nV + 1;
    const vNorms = Array.from({ length: nR }, () => Array.from({ length: nS }, () => [0,0,0]));
    const addN = (i, j, n) => { vNorms[i][j][0]+=n[0]; vNorms[i][j][1]+=n[1]; vNorms[i][j][2]+=n[2]; };
    for (let i = 0; i < nR - 1; i++) for (let j = 0; j < nS - 1; j++) {
      const a = rings[i][j], b = rings[i][j+1], c = rings[i+1][j+1], d = rings[i+1][j];
      const n = sideSign < 0 ? cbVNorm(a, b, c) : cbVNorm(a, d, c);
      addN(i,j,n); addN(i,j+1,n); addN(i+1,j+1,n); addN(i+1,j,n);
    }
    for (let i = 0; i < nR; i++) for (let j = 0; j < nS; j++) {
      const l = Math.hypot(...vNorms[i][j]) || 1;
      vNorms[i][j] = [vNorms[i][j][0]/l, vNorms[i][j][1]/l, vNorms[i][j][2]/l];
    }
    const pushV = (i, j) => {
      const u = sideSign < 0 ? (i / (nR - 1)) : (1 - i / (nR - 1));
      const v = 1 - (j / nV); // 0 top, 1 bottom
      pos.push(...rings[i][j]); norm.push(...vNorms[i][j]); uv.push(u, v);
    };
    for (let i = 0; i < nR - 1; i++) for (let j = 0; j < nS - 1; j++) {
      if (sideSign < 0) {
        pushV(i, j); pushV(i, j+1); pushV(i+1, j+1);
        pushV(i, j); pushV(i+1, j+1); pushV(i+1, j);
      } else {
        pushV(i, j); pushV(i+1, j+1); pushV(i, j+1);
        pushV(i, j); pushV(i+1, j); pushV(i+1, j+1);
      }
    }
    return makeLegoTexGeo(pos, norm, uv);
  }
  function makeCBTailSideGeo(sideSign) {
    // Swept-up ducktail rear cowl (Pearl Sunbeam White + Candy Red swoosh)
    const st = [
      [-1.26, 1.03, 1.16, 0.095],
      [-1.12, 0.98, 1.13, 0.148],
      [-0.96, 0.92, 1.09, 0.182],
      [-0.78, 0.88, 1.04, 0.194],
      [-0.60, 0.85, 0.98, 0.182],
      [-0.46, 0.82, 0.93, 0.158],
    ];
    const nV = 6;
    const rings = st.map(([z, yb, yt, hw]) => {
      const r = [];
      for (let j = 0; j <= nV; j++) {
        const s = j / nV;
        const xMag = hw * (0.48 + 0.52 * Math.sin(s * Math.PI * 0.88)) * (s > 0.99 ? 0.0 : 1.0);
        r.push([sideSign * xMag, yb + (yt - yb) * s, z]);
      }
      return r;
    });
    const pos = [], norm = [], uv = [];
    const nR = rings.length, nS = nV + 1;
    const vNorms = Array.from({ length: nR }, () => Array.from({ length: nS }, () => [0,0,0]));
    const addN = (i, j, n) => { vNorms[i][j][0]+=n[0]; vNorms[i][j][1]+=n[1]; vNorms[i][j][2]+=n[2]; };
    for (let i = 0; i < nR - 1; i++) for (let j = 0; j < nS - 1; j++) {
      const a = rings[i][j], b = rings[i][j+1], c = rings[i+1][j+1], d = rings[i+1][j];
      const n = sideSign < 0 ? cbVNorm(a, b, c) : cbVNorm(a, d, c);
      addN(i,j,n); addN(i,j+1,n); addN(i+1,j+1,n); addN(i+1,j,n);
    }
    for (let i = 0; i < nR; i++) for (let j = 0; j < nS; j++) {
      const l = Math.hypot(...vNorms[i][j]) || 1;
      vNorms[i][j] = [vNorms[i][j][0]/l, vNorms[i][j][1]/l, vNorms[i][j][2]/l];
    }
    const pushV = (i, j) => {
      const u = sideSign < 0 ? (i / (nR - 1)) : (1 - i / (nR - 1));
      const v = 1 - (j / nV);
      pos.push(...rings[i][j]); norm.push(...vNorms[i][j]); uv.push(u, v);
    };
    for (let i = 0; i < nR - 1; i++) for (let j = 0; j < nS - 1; j++) {
      if (sideSign < 0) {
        pushV(i, j); pushV(i, j+1); pushV(i+1, j+1);
        pushV(i, j); pushV(i+1, j+1); pushV(i+1, j);
      } else {
        pushV(i, j); pushV(i+1, j+1); pushV(i, j+1);
        pushV(i, j); pushV(i+1, j); pushV(i+1, j+1);
      }
    }
    return makeLegoTexGeo(pos, norm, uv);
  }
  const cbTankGeoR = makeCBTankSideGeo(-1);
  const cbTankGeoL = makeCBTankSideGeo( 1);
  const cbTailGeoR = makeCBTailSideGeo(-1);
  const cbTailGeoL = makeCBTailSideGeo( 1);
  const cbBadgeGeoR = cbMakeQuadTexGeo([-0.205, 0.75, -0.55], [-0.205, 0.75, -0.26], [-0.195, 0.85, -0.26], [-0.195, 0.85, -0.55], -1, 0, 0);
  const cbBadgeGeoL = cbMakeQuadTexGeo([ 0.205, 0.75, -0.26], [ 0.205, 0.75, -0.55], [ 0.195, 0.85, -0.55], [ 0.195, 0.85, -0.26],  1, 0, 0);
  const cbHeadLensGeo = cbMakeDiscTexGeo(0.148, 28, 0, 1.09, 0.854, 1);
  const cbGaugeGeoR = cbMakeDiscTexGeo(0.068, 20, -0.088, 1.295, 0.618, -1);
  const cbGaugeGeoL = cbMakeDiscTexGeo(0.068, 20,  0.088, 1.295, 0.618, -1);

  const cbTankTexes = { classic: makeCBTankTex(CB_LIVERIES.classic), blackgold: makeCBTankTex(CB_LIVERIES.blackgold), bluewhite: makeCBTankTex(CB_LIVERIES.bluewhite) };
  const cbTailTexes = { classic: makeCBTailTex(CB_LIVERIES.classic), blackgold: makeCBTailTex(CB_LIVERIES.blackgold), bluewhite: makeCBTailTex(CB_LIVERIES.bluewhite) };
  const cbBadgeTexes = { classic: makeCBSideBadgeTex(CB_LIVERIES.classic), blackgold: makeCBSideBadgeTex(CB_LIVERIES.blackgold), bluewhite: makeCBSideBadgeTex(CB_LIVERIES.bluewhite) };

  const cb1300WheelMesh = buildCB1300Wheel(true, CB_LIVERIES.classic.rim);
  const cb1300RearWheelMesh = buildCB1300Wheel(false, CB_LIVERIES.classic.rim);

  // ---- شاسی، انجین 1284cc DOHC، اگزوز ۴ به ۱ کروم، کمک‌های دوقلوی Showa، فرمان، آینه‌ها و زین ----
  function buildCB1300Body(liv) {
    const g = new GeoBuilder();
    const engBlk = "#1e222a", engDark = "#2b303a", engEdge = "#4b5563";

    // ۱) انجین حجیم ۱۲۸۴ سی‌سی ۴ سیلندر خطی مشکی-ذغالی (با پره‌های خنک‌کننده و کاور طلایی Pulsar سمت راست!)
    g.box(0.42, 0.30, 0.48, 0, 0.50, 0.04, engBlk);         // کارتر و بلوک پایینی
    g.cylinder(0.140, 0.140, 0.48, 20, 0, 0.52, -0.04, engDark, "x"); // کاور کلاچ و استاتور
    g.cylinder(0.105, 0.105, 0.50, 18, 0, 0.53, -0.14, engBlk, "x");
    // کاور طلایی مشهور پالسار سمت راست (-X) دقیقاً مطابق عکس ۲۰۲۱ CB1300!
    g.cylinder(0.082, 0.090, 0.06, 18, -0.25, 0.52, 0.10, liv.pulsar, "x");
    g.cylinder(0.062, 0.062, 0.07, 16, -0.255, 0.52, 0.10, liv.pulsar, "x");
    g.cylinder(0.125, 0.125, 0.045, 20, -0.23, 0.53, -0.10, engDark, "x");
    g.cylinder(0.042, 0.042, 0.055, 14, -0.24, 0.65, -0.18, "#64748b", "x");
    // بلوک سیلندر رو به جلو + ۱۰ پره خنک‌کننده باریک افقی
    for (let f = 0; f < 9; f++) {
      g.box(0.46, 0.015, 0.34, 0, 0.62 + f * 0.026, 0.15 + f * 0.008, f % 2 === 0 ? engDark : engEdge);
    }
    g.box(0.44, 0.25, 0.30, 0, 0.72, 0.19, engBlk);
    // سرسیلندر DOHC و درب سوپاپ مشکی با ۴ درپوش بادامک نقره‌ای
    g.box(0.45, 0.07, 0.33, 0, 0.85, 0.23, "#272c35");
    for (const cx of [-0.16, -0.055, 0.055, 0.16]) {
      g.cylinder(0.036, 0.036, 0.05, 12, cx, 0.87, 0.37, "#94a3b8", "z");
    }
    // درپوش باک فلزی روی تاج باک
    g.cylinder(0.062, 0.066, 0.028, 16, 0, 1.242, 0.30, "#cbd5e1", "y");
    g.cylinder(0.042, 0.042, 0.032, 14, 0, 1.246, 0.30, "#64748b", "y");
    // رادیاتور بزرگ مشکی لانه‌زنبوری با تانک‌های کناری آلومینیومی نقره‌ای
    g.box(0.48, 0.29, 0.065, 0, 0.66, 0.49, "#0f1218");
    for (let ry = -0.11; ry <= 0.11; ry += 0.035) {
      g.box(0.46, 0.012, 0.072, 0, 0.66 + ry, 0.49, "#1e2430");
    }
    for (const rx of [-0.255, 0.255]) {
      g.box(0.042, 0.31, 0.078, rx, 0.66, 0.49, "#cbd5e1");
    }
    cbAddTubePath(g, [[-0.25, 0.74, 0.46], [-0.26, 0.82, 0.32], [-0.21, 0.83, 0.20]], 0.020, 0.020, 8, "#171a20");

    // ۲) شاسی دوبل‌کریدل لوله‌ای قرمز متالیک (SC54 Special Edition Red Frame!)
    for (const sx of [-1, 1]) {
      const fSide = cbSampleSpline([
        [sx*0.08, 1.04, 0.56],
        [sx*0.18, 0.86, 0.47],
        [sx*0.22, 0.62, 0.41],
        [sx*0.21, 0.34, 0.26],
        [sx*0.20, 0.33, -0.18],
        [sx*0.19, 0.50, -0.34],
        [sx*0.16, 0.82, -0.24],
        [sx*0.11, 0.92, 0.44],
      ], 14);
      cbAddTubePath(g, fSide, 0.025, 0.025, 10, liv.frame);
      // ساب‌فریم عقب
      cbAddTubePath(g, [[sx*0.18, 0.84, -0.26], [sx*0.16, 0.91, -0.68], [sx*0.12, 1.03, -1.10]], 0.020, 0.018, 8, "#1e222a");
      cbAddTubePath(g, [[sx*0.20, 0.54, -0.34], [sx*0.17, 0.86, -0.68]], 0.018, 0.016, 8, "#1e222a");
      // مثلثی‌های CNC نقره‌ای جاپایی راننده و سرنشین
      g.quad([sx*0.205, 0.42, -0.26], [sx*0.215, 0.54, -0.36], [sx*0.215, 0.39, -0.44], [sx*0.205, 0.39, -0.32], "#cbd5e1");
      addSmoothArmTube(g, [sx*0.21, 0.40, -0.36], [sx*0.32, 0.40, -0.36], 0.016, 0.016, "#e2e8f0", 8); // جاپایی راننده
      cbAddTubePath(g, [[sx*0.18, 0.80, -0.58], [sx*0.24, 0.58, -0.68], [sx*0.19, 0.72, -0.78]], 0.015, 0.014, 8, "#cbd5e1");
      addSmoothArmTube(g, [sx*0.24, 0.58, -0.68], [sx*0.33, 0.58, -0.68], 0.014, 0.014, "#e2e8f0", 8); // جاپایی سرنشین
    }

    // ۳) ۴ لوله هدرز کروم خمیده -> اگزوز بلند بیضوی استیل/تیتانیوم سمت راست (-X) دقیقاً مطابق عکس!
    const hxs = [-0.175, -0.06, 0.06, 0.175];
    for (let i = 0; i < 4; i++) {
      const hx = hxs[i];
      const hdr = cbSampleSpline([
        [hx, 0.78, 0.34],
        [hx * 1.02, 0.62, 0.48],
        [hx * 0.90, 0.36, 0.44],
        [hx * 0.55 - 0.06, 0.25, 0.18],
        [-0.14 - i*0.015, 0.25, -0.14],
      ], 10);
      cbAddTubePath(g, hdr, 0.024, 0.023, 10, "#e5e9f0");
    }
    // میانی استیل + مگافون بلند براق کروم زاویه‌دار CB1300
    cbAddTubePath(g, [[-0.16, 0.25, -0.12], [-0.26, 0.30, -0.36], [-0.30, 0.36, -0.52]], 0.036, 0.042, 12, "#dbe2ea");
    const canRings = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const cz = -0.50 - t * 0.74;
      const cy = 0.35 + t * 0.36;
      const cx = -0.31 - t * 0.02;
      const rx = k === 0 ? 0.044 : (k === 8 ? 0.062 : 0.068);
      const ry = k === 0 ? 0.044 : (k === 8 ? 0.080 : 0.090);
      const ring = [];
      for (let j = 0; j < 18; j++) {
        const a = (j / 18) * Math.PI * 2;
        ring.push([cx + Math.cos(a)*rx, cy + Math.sin(a)*ry, cz]);
      }
      canRings.push(ring);
    }
    cbAddSmoothLoft(g, canRings, "#f1f5f9", true);
    g.cylinder(0.050, 0.050, 0.04, 16, -0.33, 0.71, -1.245, "#0f172a", "z");
    // بست اگزوز به جاپایی سرنشین راست
    addSmoothArmTube(g, [-0.24, 0.58, -0.68], [-0.32, 0.62, -0.94], 0.012, 0.012, "#94a3b8", 8);

    // ۴) بازوی عقب آلومینیومی برس‌خورده + کمک‌فنرهای دوقلوی قرمز Showa Piggyback + زنجیر چپ (+X)
    for (const sx of [-1, 1]) {
      g.box(0.055, 0.095, 0.66, sx*0.165, 0.40, -0.62, "#cbd5e1");
      g.box(0.065, 0.065, 0.08, sx*0.165, 0.39, -0.94, "#94a3b8");
      // کمک‌فنر عقب با ۶ حلقه فنر قرمز + میله کروم + مخزن گاز طلایی
      const shTop = [sx*0.195, 0.85, -0.70], shBot = [sx*0.200, 0.43, -0.89];
      addSmoothArmTube(g, shTop, shBot, 0.018, 0.018, "#e2e8f0", 10);
      for (let c = 0; c < 6; c++) {
        const f = 0.22 + (c / 5) * 0.56;
        const p = [lerp(shTop[0], shBot[0], f), lerp(shTop[1], shBot[1], f), lerp(shTop[2], shBot[2], f)];
        g.cylinder(0.036, 0.036, 0.022, 12, p[0], p[1], p[2], liv.shock, "y");
      }
      g.cylinder(0.032, 0.032, 0.04, 12, shTop[0], shTop[1], shTop[2], "#d4a238", "y");
      g.cylinder(0.024, 0.024, 0.14, 10, shTop[0] + sx*0.035, shTop[1]-0.05, shTop[2]-0.045, "#e2e8f0", "y");
    }
    // زنجیر سمت چپ (+X)
    cbAddTubePath(g, [[0.145, 0.52, -0.22], [0.105, 0.52, -0.94]], 0.014, 0.014, 6, "#1f2937");
    cbAddTubePath(g, [[0.145, 0.32, -0.22], [0.105, 0.26, -0.94]], 0.014, 0.014, 6, "#1f2937");
    // جک کناری سمت چپ
    addSmoothArmTube(g, [0.19, 0.31, -0.18], [0.30, 0.02, -0.28], 0.014, 0.012, "#1e293b", 8);

    // ۵) زین پله‌دار دو‌نفره مشکی مات (Scooped Rider + Stepped Pillion!) + کاور جانبی مشکی + دستگیره سرنشین
    const seatSt = [
      [-1.02, 0.99, 1.05, 0.125],
      [-0.84, 0.95, 1.04, 0.155],
      [-0.62, 0.91, 1.01, 0.165],
      [-0.46, 0.86, 0.95, 0.160],
      [-0.28, 0.83, 0.90, 0.158],
      [-0.12, 0.86, 0.93, 0.140],
      [-0.02, 0.90, 0.96, 0.105],
    ];
    cbAddSmoothLoft(g, seatSt.map(([z, yb, yt, hw]) => {
      const r = [];
      for (let j = 0; j < 12; j++) {
        const a = (j / 12) * Math.PI * 2;
        r.push([Math.cos(a) * hw, (yb+yt)/2 + Math.sin(a) * (yt-yb)/2 * (Math.sin(a) > 0 ? 1.05 : 0.75), z]);
      }
      return r;
    }), "#171a20", true);
    // بدنه وسط مشکی زیر زین و باک (سفید وسط نداشته باشد)
    g.box(0.36, 0.22, 0.56, 0, 0.79, -0.34, "#181b22");
    g.box(0.28, 0.14, 0.56, 0, 0.96, -0.82, "#181b22");
    // دستگیره‌های مشکی اسپرت سرنشین دو طرف دم
    for (const sx of [-1, 1]) {
      cbAddTubePath(g, [[sx*0.165, 0.99, -0.78], [sx*0.165, 1.06, -1.00], [sx*0.115, 1.11, -1.16]], 0.018, 0.016, 8, "#1e222a");
    }
    // گلگیر زیر دم، جای پلاک، راهنماهای نارنجی عقب
    g.box(0.20, 0.28, 0.04, 0, 0.76, -1.25, "#111419");
    g.box(0.22, 0.12, 0.03, 0, 0.66, -1.28, "#f8fafc");
    g.box(0.16, 0.04, 0.035, 0, 0.66, -1.29, "#1e3a8a");
    for (const sx of [-0.21, 0.21]) {
      addSmoothArmTube(g, [sx*0.5, 0.88, -1.21], [sx, 0.88, -1.21], 0.011, 0.011, "#1e222a", 6);
      addSmoothSphere(g, 0.030, sx, 0.88, -1.21, "#f59e0b", 10, 8);
    }

    // ۶) دوشاخ جلو ۲۴ درجه + گلگیر منحنی هم‌قوس تایر + کالیپرهای Nissin + ۲ بوق کروم دوقلو!
    for (const sx of [-0.145, 0.145]) {
      // ساق پایینی مشکی + کروم بالایی
      addSmoothArmTube(g, [sx, 0.39, 0.96], [sx, 0.74, 0.78], 0.034, 0.032, "#1f242e", 12);
      addSmoothArmTube(g, [sx, 0.72, 0.79], [sx, 1.24, 0.54], 0.025, 0.025, "#e5e9f0", 12);
      // کالیپر ترمز رادیال مشکی/طلایی روی دیسک جلو
      g.box(0.052, 0.115, 0.072, sx*0.62, 0.44, 0.81, "#1e222a");
      g.box(0.058, 0.038, 0.040, sx*0.62, 0.44, 0.81, "#d4a238");
    }
    // کرپی بالا و پایین آلومینیومی
    g.box(0.36, 0.04, 0.11, 0, 1.23, 0.55, "#cbd5e1");
    g.box(0.36, 0.04, 0.11, 0, 0.96, 0.67, "#94a3b8");
    // گلگیر منحنی دوجداره جلو هم‌شعاع تایر (بدون Z-fighting — سفید صدفی خالص!)
    const fOut = [], fIn = [];
    for (let k = 0; k <= 12; k++) {
      const ang = -0.58 + (k / 12) * 1.56;
      const wF = (k === 0 || k === 12) ? 0.052 : 0.086;
      const rO = [], rI = [];
      for (let j = 0; j < 10; j++) {
        const s = (j / 9) * 2 - 1;
        const drop = s * s * 0.036;
        rO.push([s * wF, 0.39 + Math.cos(ang) * 0.412 - drop, 0.96 + Math.sin(ang) * 0.412]);
        rI.push([s * wF, 0.39 + Math.cos(ang) * 0.394 - drop, 0.96 + Math.sin(ang) * 0.394]);
      }
      fOut.push(rO); fIn.push(rI);
    }
    for (let i = 0; i < fOut.length - 1; i++) {
      for (let j = 0; j < 9; j++) {
        g.quad(fOut[i][j], fOut[i+1][j], fOut[i+1][j+1], fOut[i][j+1], liv.fender);
        g.quad(fIn[i][j], fIn[i][j+1], fIn[i+1][j+1], fIn[i+1][j], "#181b22");
      }
      // لبه‌های بغل گلگیر
      g.quad(fOut[i][0], fIn[i][0], fIn[i+1][0], fOut[i+1][0], liv.fender);
      g.quad(fOut[i][9], fOut[i+1][9], fIn[i+1][9], fIn[i][9], liv.fender);
    }
    // پایه‌های جانبی گلگیر روی دوشاخ
    for (const sx of [-0.11, 0.11]) {
      g.quad([sx, 0.62, 0.87], [sx, 0.72, 0.83], [sx, 0.72, 0.92], [sx, 0.62, 0.96], "#1e222a");
    }

    // ۷) کاسه‌چراغ گرد کروم جلو + ۲ بوق دوقلوی کروم معروف زیر چراغ + ۲ راهنمای نارنجی
    g.cylinder(0.166, 0.122, 0.19, 24, 0, 1.09, 0.74, "#1e222a", "z");
    g.cylinder(0.172, 0.172, 0.036, 24, 0, 1.09, 0.830, "#e5e9f0", "z");
    for (const sx of [-0.145, 0.145]) {
      addSmoothArmTube(g, [sx, 1.09, 0.64], [sx*1.06, 1.09, 0.78], 0.016, 0.014, "#cbd5e1", 8);
    }
    for (const hx of [-0.085, 0.085]) {
      g.cylinder(0.052, 0.052, 0.045, 16, hx, 0.88, 0.72, "#1e222a", "z");
      g.cylinder(0.042, 0.042, 0.050, 16, hx, 0.88, 0.73, "#e5e9f0", "z");
      g.cylinder(0.016, 0.016, 0.056, 12, hx, 0.88, 0.735, "#0f172a", "z");
    }
    for (const sx of [-0.24, 0.24]) {
      addSmoothArmTube(g, [sx*0.62, 1.03, 0.67], [sx, 1.03, 0.72], 0.012, 0.012, "#1e222a", 6);
      addSmoothSphere(g, 0.032, sx, 1.03, 0.72, "#f59e0b", 10, 8);
    }

    // ۸) ۲ ساعت آنالوگ کروم کلاسیک + فرمان لوله‌ای کروم + گریپ مشکی + آینه‌های گرد کروم
    for (const gx of [-0.088, 0.088]) {
      g.cylinder(0.078, 0.068, 0.10, 20, gx, 1.295, 0.665, "#1f242e", "z");
      g.cylinder(0.080, 0.080, 0.025, 20, gx, 1.295, 0.625, "#e5e9f0", "z");
    }
    const barPts = cbSampleSpline([[-0.44, 1.29, 0.43], [-0.26, 1.29, 0.50], [-0.08, 1.27, 0.54], [0.08, 1.27, 0.54], [0.26, 1.29, 0.50], [0.44, 1.29, 0.43]], 12);
    cbAddTubePath(g, barPts, 0.018, 0.018, 10, "#e5e9f0");
    for (const sx of [-1, 1]) {
      addSmoothArmTube(g, [sx*0.44, 1.29, 0.43], [sx*0.31, 1.29, 0.48], 0.025, 0.025, "#171a20", 10); // گریپ
      g.box(0.048, 0.056, 0.056, sx*0.26, 1.29, 0.50, "#1e222a"); // سوئیچ‌گیر
      addSmoothArmTube(g, [sx*0.26, 1.29, 0.54], [sx*0.40, 1.28, 0.52], 0.008, 0.006, "#cbd5e1", 6); // اهرم ترمز/کلاچ
      cbAddTubePath(g, [[sx*0.26, 1.31, 0.50], [sx*0.35, 1.46, 0.51], [sx*0.44, 1.54, 0.51]], 0.009, 0.008, 8, "#cbd5e1");
      g.cylinder(0.068, 0.068, 0.024, 16, sx*0.46, 1.54, 0.51, "#e5e9f0", "z"); // آینه گرد کروم
      g.cylinder(0.056, 0.056, 0.026, 16, sx*0.46, 1.54, 0.50, "#94a3b8", "z");
    }
    return g.build();
  }

  const cb1300BodyMeshes = {
    classic:   buildCB1300Body(CB_LIVERIES.classic),
    blackgold: buildCB1300Body(CB_LIVERIES.blackgold),
    bluewhite: buildCB1300Body(CB_LIVERIES.bluewhite),
  };
  const cb1300HeadMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.138, 0.138, 0.016, 22, 0, 1.09, 0.822, "#fef9c3", "z");
    return g.build();
  })();
  const cb1300TailMesh = (() => {
    const g = new GeoBuilder();
    g.box(0.19, 0.065, 0.04, 0, 1.08, -1.24, "#ef4444");
    return g.build();
  })();
  const cb1300FlameMesh = (() => {
    const g = new GeoBuilder();
    g.cylinder(0.0, 0.072, 0.54, 10, 0, 0.27, 0, "#38bdf8", "y");
    g.cylinder(0.0, 0.046, 0.34, 8,  0, 0.17, 0, "#f97316", "y");
    return g.build();
  })();

  const CAR_DEFS = [
    {
      id: "jeep",
      name: "🚙 آفرود قرمز (سبک برونو)",
      color: "#e61d34",
      hasJeepAccents: true,
      bodyMesh: carBodyMesh, headMesh: headlightMesh, tailMesh: taillightMesh, wheelMesh: wheelMesh,
      accel: 22.0, boostAccel: 34.0, maxSpeed: 16.5, boostSpeed: 25.0, waterDrag: 0.72, jumpVy: 11.4,
      basePitch: 1.0, turnMul: 2.55, radius: 1.18,
      wheelX: 1.12, wheelY: 0.58, wheelZ: 1.06,
      initX: 0, initZ: 0, initHeading: Math.PI
    },
    {
      id: "race",
      name: "🏎 سوپراسپرت مسابقه‌ای شیک",
      color: "#e5c16c",
      boostColA: "#fde047", boostColB: "#ffffff",
      hasJet: false,
      bodyMesh: raceBodyMesh, headMesh: raceHeadMesh, tailMesh: raceTailMesh, wheelMesh: raceWheelMesh,
      accel: 39.0, boostAccel: 55.0, maxSpeed: 26.0, boostSpeed: 38.0, waterDrag: 0.62, jumpVy: 11.8,
      basePitch: 1.50, turnMul: 3.20, radius: 1.18,
      wheelX: 1.06, wheelY: 0.42, wheelZ: 1.14,
      initX: PARKING.bays[1].x, initZ: PARKING.bays[1].z, initHeading: Math.PI * 0.5
    },
    {
      id: "batmobile",
      name: "🦇 ماشین بتمن",
      color: "#f59e0b",
      boostColA: "#ff7b00", boostColB: "#fde047",
      hasJet: true,
      bodyMesh: batBodyMesh, headMesh: batHeadMesh, tailMesh: batTailMesh, wheelMesh: batWheelMesh,
      accel: 33.0, boostAccel: 52.0, maxSpeed: 23.0, boostSpeed: 36.0, waterDrag: 0.90, jumpVy: 13.2,
      basePitch: 0.62, turnMul: 2.80, radius: 1.32,
      wheelX: 1.24, wheelY: 0.56, wheelZ: 1.16,
      initX: PARKING.bays[2].x, initZ: PARKING.bays[2].z, initHeading: Math.PI * 0.5
    },
    {
      id: "benz",
      name: "🔴 بنز AMG قرمز",
      color: "#dc2626",
      boostColA: "#ef4444", boostColB: "#ffffff",
      hasJet: false,
      bodyMesh: benzBodyMesh, headMesh: benzHeadMesh, tailMesh: benzTailMesh, wheelMesh: benzWheelMesh,
      accel: 34.0, boostAccel: 48.0, maxSpeed: 24.5, boostSpeed: 35.5, waterDrag: 0.66, jumpVy: 11.2,
      basePitch: 0.90, turnMul: 2.95, radius: 1.20,
      wheelX: 1.06, wheelY: 0.44, wheelZ: 1.24,
      initX: PARKING.bays[3].x, initZ: PARKING.bays[3].z, initHeading: Math.PI * 0.5
    },
    {
      id: "gclass",
      name: "🟢 جی‌کلاس G63 سبز",
      color: "#16a34a",
      boostColA: "#22c55e", boostColB: "#bbf7d0",
      hasJet: false,
      bodyMesh: gclassBodyMesh, headMesh: gclassHeadMesh, tailMesh: gclassTailMesh, wheelMesh: gclassWheelMesh,
      accel: 28.5, boostAccel: 42.0, maxSpeed: 20.5, boostSpeed: 30.5, waterDrag: 0.88, jumpVy: 11.6,
      basePitch: 0.72, turnMul: 2.60, radius: 1.28,
      wheelX: 1.14, wheelY: 0.54, wheelZ: 1.18,
      initX: PARKING.bays[4].x, initZ: PARKING.bays[4].z, initHeading: Math.PI * 0.5
    },
    {
      id: "cb1300",
      isBike: true,
      name: "🏍 هوندا CB1300",
      color: "#dc2626",
      boostColA: "#38bdf8", boostColB: "#f97316",
      hasJet: false,
      bodyMesh: cb1300BodyMeshes.classic, headMesh: cb1300HeadMesh, tailMesh: cb1300TailMesh, wheelMesh: cb1300WheelMesh,
      accel: 42.0, boostAccel: 62.0, maxSpeed: 29.0, boostSpeed: 42.0, waterDrag: 0.80, jumpVy: 12.2,
      basePitch: 1.55, turnMul: 3.15, radius: 0.82,
      wheelX: 0.0, wheelY: 0.40, wheelZ: 0.96,
      initX: BIKE_SHOP.x, initZ: BIKE_SHOP.z - 0.15, initHeading: 0.0
    }
  ];

  function makeVehicleState(def) {
    const y = getSurfaceHeight(def.initX, def.initZ, 1.0);
    return {
      def,
      x: def.initX, y, z: def.initZ,
      vy: 0, heading: def.initHeading,
      speed: 0, steer: 0, wheelSpin: 0,
      pitch: 0, roll: 0, squash: 1.0,
      onGround: true, braking: false,
      honkTimer: 0, biome: "hub",
      wheelY: [y, y, y, y],
      fuel: 100.0,
      dirt: 0.0,
      customTint: null,
      neonColor: null,
      suspLift: 0.0,
      turboUpgraded: false,
      locked: false,
      parkedBay: findBay(def.initX, def.initZ)
    };
  }

  const vehicles = CAR_DEFS.map(makeVehicleState);
  let activeIdx = 0;
  let car = vehicles[activeIdx];
  let nearbyCarIdx = -1;
  let parkNotifyTimer = 0;

  function findBay(x, z) {
    for (const b of PARKING.bays) {
      if (Math.abs(x - b.x) < 3.4 && Math.abs(z - b.z) < 1.72) return b.id;
    }
    return -1;
  }

  function refreshCarTabs() {
    document.querySelectorAll(".car-tab").forEach((tab) => {
      const idx = Number(tab.dataset.car);
      const v = vehicles[idx];
      tab.classList.toggle("active", idx === activeIdx);
      tab.classList.toggle("parked", findBay(v.x, v.z) !== -1);
    });
  }

  function switchCar(idx) {
    if (typeof closePool === "function") closePool(); if (typeof closeBoxing === "function") closeBoxing(); if (typeof closePingPong === "function") closePingPong();
    if (idx < 0 || idx >= vehicles.length || idx === activeIdx) return;
    activeIdx = idx;
    car = vehicles[activeIdx];
    introBanner.classList.add("hidden");
    refreshCarTabs();
    Sound.blip(300 + idx * 80, 560 + idx * 90, 0.14, "sine", 0.07);
  }

  const TELEPORTS = {
    hub:     { x: 0,     z: 0,     heading: Math.PI },
    parking: { x: -13.0, z: -3.10, heading: Math.PI * 0.5 },
    gas:     { x: 22.0,  z: 5.65,  heading: -Math.PI * 0.5 },
    cafe:    { x: 16.5,  z: -10.5, heading: Math.PI * 0.5 },
    carwash: { x: 4.8,   z: 17.5,  heading: Math.PI * 0.5 },
    tuning:  { x: -1.0,  z: -18.5, heading: Math.PI },
    bowl:    { x: -16.5, z: -21.0, heading: Math.PI },
    yacht:   { x: -4.0,  z: 42.0,  heading: 0.0 },
    gold:    { x: -1.0,  z: -15.6, heading: Math.PI },
    bank:    { x: -20.0, z: -47.2, heading: Math.PI },
    golf:    { x: 18.2,  z: -44.2, heading: -Math.PI * 0.65 },
    wardrobe:{ x: 0.0,   z: -39.2, heading: Math.PI },
    cb1300:  { x: BIKE_SHOP.x, z: BIKE_SHOP.z - 0.15, heading: 0.0 },
    pool:    { x: POOL_CLUB.x + 0.0, z: POOL_CLUB.z + 13.0, heading: Math.PI },
    boxing:   { x: BOXING_CLUB.x + 12.8, z: BOXING_CLUB.z, heading: -Math.PI * 0.5 },
    pingpong: { x: PINGPONG_CLUB.x - 17.5, z: PINGPONG_CLUB.z, heading: Math.PI * 0.5 },
    house:   { x: -26.2, z: 9.5,   heading: -Math.PI * 0.5 },
    forest:  { x: -24,   z: -16,   heading: Math.PI + 0.55 },
    desert:  { x: 30,    z: -12,   heading: -Math.PI * 0.65 },
    sea:     { x: -4,    z: 24,    heading: 0.0 }
  };

  const keys = { up: false, down: false, left: false, right: false, boost: false, jump: false };
  let particles = [], activeZone = null, modalOpen = false;
  let camYawOffset = 0, camPitchOffset = 0, camZoom = 1.0;
  let isDragging = false, lastDragX = 0, lastDragY = 0, camShake = 0;
  const camPos = [0, 15, 19], camTarget = [0, 0, 0];

  function teleportTo(id) {
    const tp = TELEPORTS[id];
    if (!tp) return;
    setCCTV(-1);
    setHouseRoom(-1);
    car.x = tp.x; car.z = tp.z;
    car.y = getSurfaceHeight(tp.x, tp.z, car.y) + 0.25;
    car.vy = 0; car.speed = 0; car.heading = tp.heading;
    introBanner.classList.add("hidden");
    Sound.blip(320, 540, 0.14, "sine", 0.06);
    refreshCarTabs();
  }

  function resetWorld() {
    vehicles.forEach((v, i) => {
      const d = CAR_DEFS[i];
      v.x = d.initX; v.z = d.initZ;
      v.y = getSurfaceHeight(d.initX, d.initZ, 0.5);
      v.vy = 0; v.speed = 0; v.steer = 0;
      v.heading = d.initHeading; v.pitch = 0; v.roll = 0;
      v.onGround = true; v.squash = 1.0; v.fuel = 100.0;
    });
    activeIdx = 0;
    car = vehicles[0];
    particles = [];
    wallet = 500000; pendingLiters = 0; washBill = 0; posAutoPrompted = false;
    fuelCans = 0; nitroCharges = 0; coffeeBuffTimer = 0;
    walkMode = false; cockpitMode = false;
    cockpitHud.classList.remove("active");
    walkBtn.classList.remove("on"); cockpitBtn.classList.remove("on");
    closePOS(); closeTuning(); closeCafe();
    updatePosScreenTex(0, "کارت بکشید (P)", true);
    spawnKnockableProps();
    refreshCarTabs();
    updateHUD();
  }

  const keyMap = {
    KeyW: "up", ArrowUp: "up", KeyS: "down", ArrowDown: "down",
    KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
    ShiftLeft: "boost", ShiftRight: "boost", Space: "jump"
  };

  const introBanner = document.getElementById("intro-banner");
  const modalOverlay = document.getElementById("modal-overlay");
  const zonePrompt = document.getElementById("zone-prompt");
  const swapToast = document.getElementById("swap-toast");
  const swapText = document.getElementById("swap-text");
  const swapBtn = document.getElementById("swap-btn");
  const biomeEl = document.getElementById("biome-indicator");
  const scoreEl = document.getElementById("score-val");
  const speedEl = document.getElementById("speed-val");
  const fuelPill = document.getElementById("fuel-pill");
  const fuelFill = document.getElementById("fuel-fill");
  const fuelVal = document.getElementById("fuel-val");
  let isRefueling = false, fuelFullTimer = 0, refuelTickTimer = 0, swapMode = "car";
  const TANK_LITERS = 50, PRICE_PER_LITER = 2000;
  let wallet = 500000, pendingLiters = 0, posOpen = false, posAutoPrompted = false, posBusy = false;
  const walletPill = document.getElementById("wallet-pill");
  const walletVal = document.getElementById("wallet-val");
  const posOverlay = document.getElementById("pos-overlay");
  const posLitersEl = document.getElementById("pos-liters");
  const posBalanceEl = document.getElementById("pos-balance");
  const posTotalEl = document.getElementById("pos-total");
  const posStatusEl = document.getElementById("pos-status");
  const posCardVis = document.getElementById("pos-card-visual");
  const posPayBtn = document.getElementById("pos-pay-btn");
  const posTopupBtn = document.getElementById("pos-topup-btn");
  const posReceipt = document.getElementById("pos-receipt");
  const posReceiptText = document.getElementById("pos-receipt-text");
  const getPendingCost = () => Math.round((pendingLiters * PRICE_PER_LITER) / 100) * 100 + washBill;
  const fmtToman = (n) => `${Math.round(n).toLocaleString("fa-IR")} تومان`;

  // ---------- حالت‌های جدید: پیاده‌روی، کابین، آب‌وهوا، چراغ‌ها، ریموت، تیونینگ، کافه، کارواش ----------
  let washBill = 0, isWashing = false, washDoneTimer = 0, washBubbleTimer = 0;
  let fuelCans = 0, nitroCharges = 0, coffeeBuffTimer = 0;
  let walkMode = false, cockpitMode = false;
  const player = { x: 2.2, y: 0.25, z: 0.0, heading: 0, walkPhase: 0, speed: 0 };
  const WEATHER_LIST = [
    { id: "clear", label: "☀️ صاف" },
    { id: "rain",  label: "🌧 بارانی" },
    { id: "snow",  label: "❄️ برفی" },
    { id: "sand",  label: "🌪 طوفان شن" },
  ];
  let weatherIdx = 0, lightningTimer = 6.0, lightningAlpha = 0;
  const RAIN_DROPS = Array.from({ length: 140 }, (_, i) => ({
    ox: (Math.random() - 0.5) * 44, oy: Math.random() * 24, oz: (Math.random() - 0.5) * 44, spd: 18 + (i % 7) * 2.2
  }));
  const SNOW_FLAKES = Array.from({ length: 110 }, (_, i) => ({
    ox: (Math.random() - 0.5) * 46, oy: Math.random() * 22, oz: (Math.random() - 0.5) * 46, ph: i * 0.7
  }));
  let lightMode = 0; // 0 = خودکار، 1 = نوربالا، 2 = خاموش
  let hazards = false, sigLeft = false, sigRight = false, remoteFlashTimer = 0;
  let shutterOpen = 1.0, shutterTarget = 1.0; // کرکره برقی پارکینگ (۱ = باز، ۰ = بسته)
  const SHUTTER_PIN = "1358";
  let shutterPinOpen = false, shutterPinVal = "", shutterAlarmTimer = 0;
  // امنیت ۲ مرحله‌ای ویلا: مرحله ۱ آکاردیونی / مرحله ۲ کارت هوشمند رمزی (با قفل موقت ضدسرقت!)
  const HOUSE_CARD_PIN = "2580";
  let accOpen = 0.0, accTarget = 0.0;            // آکاردیونی (۰ = بسته، ۱ = باز)
  let houseDoorOpen = 0.0, houseDoorTarget = 0.0; // درب ضدسرقت (۰ = قفل، ۱ = باز)
  let houseDoorModalOpen = false, cardSwiped = false, hdPinVal = "";
  let cardWrongCount = 0, cardLockoutTimer = 0, houseAlarmTimer = 0;
  // نور RGB قابل تعویض اتاق گیمینگ طبقه ۲
  const GAMING_RGB_MODES = [
    { name: "سایبر آبی",    col: [0.00, 0.96, 1.00] },
    { name: "بنفش نئون",    col: [0.75, 0.15, 0.83] },
    { name: "قرمز گیمینگ",  col: [1.00, 0.12, 0.34] },
    { name: "سبز ماتریکس",  col: [0.13, 0.88, 0.37] },
    { name: "طلایی",        col: [0.98, 0.80, 0.08] },
    { name: "رینبو خودکار", col: null }
  ];
  let gamingRgbIdx = 0;
  let tuneOpen = false, cafeOpen = false;
  let bowlShutterOpen = 0.0, bowlShutterTarget = 0.0;

  const walkBtn = document.getElementById("btn-walk");
  const cockpitBtn = document.getElementById("btn-cockpit");
  const weatherBtn = document.getElementById("btn-weather");
  const shutterBtn = document.getElementById("btn-shutter");
  const cafeInBtn = document.getElementById("btn-cafe-in");
  const bowlBtn = document.getElementById("btn-bowl");
  const bowlShutterBtn = document.getElementById("btn-bowl-shutter");
  const goldBtn = document.getElementById("btn-gold");
  const yachtSailBtn = document.getElementById("btn-yacht-sail");
  const yachtSailHud = document.getElementById("yacht-sail-hud");
  const yachtSailSpdEl = document.getElementById("yacht-sail-spd");
  const houseDoorBtn = document.getElementById("btn-house-door");
  const hdOverlay = document.getElementById("house-door-overlay");
  const hdCardPanel = document.getElementById("hd-card-panel");
  const hdAccState = document.getElementById("hd-acc-state");
  const hdAccBtn = document.getElementById("hd-acc-btn");
  const hdDoorState = document.getElementById("hd-door-state");
  const hdDoorLockBtn = document.getElementById("hd-door-lock-btn");
  const hdRfidCard = document.getElementById("hd-rfid-card");
  const hdSwipeBtn = document.getElementById("hd-swipe-btn");
  const hdStepHint = document.getElementById("hd-step-hint");
  const hdPinDisplay = document.getElementById("hd-pin-display");
  const hdAlarmStopBtn = document.getElementById("hd-alarm-stop");
  const hdMsg = document.getElementById("hd-msg");
  const shutterOverlay = document.getElementById("shutter-overlay");
  const shutterPinCard = document.getElementById("shutter-pin-card");
  const shutterPinDisplay = document.getElementById("shutter-pin-display");
  const shutterPinMsg = document.getElementById("shutter-pin-msg");
  const shutterAlarmStopBtn = document.getElementById("shutter-alarm-stop");
  const alarmFlashEl = document.getElementById("alarm-flash");
  const canBtn = document.getElementById("btn-use-can");
  const canCountEl = document.getElementById("can-count");
  const cockpitHud = document.getElementById("cockpit-hud");
  const cockpitWheel = document.getElementById("cockpit-wheel");
  const ccSpeedNum = document.getElementById("cc-speed-num");
  const ccFuelVal = document.getElementById("cc-fuel-val");
  const ccSigL = document.getElementById("cc-sig-l");
  const ccSigR = document.getElementById("cc-sig-r");
  const ccHigh = document.getElementById("cc-high");
  const ccLock = document.getElementById("cc-lock");
  const lightningEl = document.getElementById("lightning-flash");
  const tuneOverlay = document.getElementById("tune-overlay");
  const tuneBal = document.getElementById("tune-bal");
  const tuneCarName = document.getElementById("tune-car-name");
  const tuneMsg = document.getElementById("tune-msg");
  const tuneTurboBtn = document.getElementById("tune-turbo-btn");
  const cafeOverlay = document.getElementById("cafe-overlay");
  const cafeBal = document.getElementById("cafe-bal");
  const cafeMsg = document.getElementById("cafe-msg");
  const shopCansEl = document.getElementById("shop-cans");
  const shopNitrosEl = document.getElementById("shop-nitros");

  const PAINT_SWATCHES = [
    { label: "پیش‌فرض", col: null, ui: "#64748b" },
    { label: "قرمز",    col: [1.0, 0.35, 0.35], ui: "#ef4444" },
    { label: "سبز",     col: [0.35, 1.0, 0.50], ui: "#22c55e" },
    { label: "آبی",     col: [0.35, 0.72, 1.0], ui: "#3b82f6" },
    { label: "طلایی",   col: [1.0, 0.85, 0.32], ui: "#facc15" },
    { label: "بنفش",    col: [0.82, 0.45, 1.0], ui: "#a855f7" },
    { label: "مشکی مات", col: [0.32, 0.34, 0.38], ui: "#18181b" },
    { label: "سفید",    col: [1.18, 1.18, 1.18], ui: "#f8fafc" },
  ];
  const NEON_SWATCHES = [
    { label: "خاموش", col: null, ui: "#334155" },
    { label: "فیروزه‌ای", col: "#22d3ee", ui: "#22d3ee" },
    { label: "سبز", col: "#4ade80", ui: "#4ade80" },
    { label: "قرمز", col: "#ef4444", ui: "#ef4444" },
    { label: "طلایی", col: "#facc15", ui: "#facc15" },
    { label: "بنفش", col: "#c084fc", ui: "#c084fc" },
  ];

  function buildTuneUI() {
    const cWrap = document.getElementById("tune-colors");
    cWrap.innerHTML = "";
    PAINT_SWATCHES.forEach((sw) => {
      const b = document.createElement("button");
      b.className = "swatch-btn" + (JSON.stringify(car.customTint) === JSON.stringify(sw.col) ? " active" : "");
      b.style.background = sw.ui; b.title = sw.label;
      b.addEventListener("click", () => {
        car.customTint = sw.col;
        Sound.blip(480, 680, 0.08, "sine", 0.05);
        tuneMsg.textContent = `رنگ بدنه به «${sw.label}» تغییر کرد ✓`;
        buildTuneUI();
      });
      cWrap.appendChild(b);
    });
    const nWrap = document.getElementById("tune-neons");
    nWrap.innerHTML = "";
    NEON_SWATCHES.forEach((sw) => {
      const b = document.createElement("button");
      b.className = "swatch-btn" + (car.neonColor === sw.col ? " active" : "");
      b.style.background = sw.ui; b.title = sw.label;
      b.addEventListener("click", () => {
        if (sw.col !== null && car.neonColor !== sw.col) {
          if (wallet < 40000) { tuneMsg.textContent = "موجودی کافی نیست! کارت را از منوی P شارژ کن"; return; }
          wallet -= 40000;
        }
        car.neonColor = sw.col;
        Sound.blip(560, 860, 0.10, "triangle", 0.05);
        tuneMsg.textContent = sw.col ? `نئون «${sw.label}» نصب شد ✓` : "نئون خاموش شد";
        tuneBal.textContent = fmtToman(wallet);
        updateHUD(); buildTuneUI();
      });
      nWrap.appendChild(b);
    });
    document.querySelectorAll("#tune-susp .svc-btn").forEach((b) => {
      b.classList.toggle("active", Math.abs(car.suspLift - Number(b.dataset.lift)) < 0.02);
    });
    tuneTurboBtn.textContent = car.turboUpgraded ? "✅ توربو تقویت‌شده فعال است (+۲۲٪)" : "خرید ارتقای توربو (۶۰,۰۰۰ تومان)";
    tuneTurboBtn.disabled = car.turboUpgraded;
    tuneCarName.textContent = car.def.name;
    tuneBal.textContent = fmtToman(wallet);
  }
  function openTuning() {
    tuneOpen = true; keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    tuneMsg.textContent = ""; buildTuneUI(); tuneOverlay.classList.add("open");
    Sound.blip(420, 620, 0.08, "sine", 0.05);
  }
  function closeTuning() { tuneOpen = false; tuneOverlay.classList.remove("open"); }
  function refreshCafeUI() {
    cafeBal.textContent = fmtToman(wallet);
    shopCansEl.textContent = String(fuelCans);
    shopNitrosEl.textContent = String(nitroCharges);
  }
  const CAFE_SHUTTER_PIN = "1353"; // رمز محرمانه کرکره برقی بازرگانی محسن جعفری
  let cafeShutterTarget = 0.0, cafeShutterOpen = 0.0;
  let cafeShutterPinOpen = false, cafePinVal = "", cafeWrongCount = 0, cafeLockoutTimer = 0, cafeAlarmTimer = 0;
  const cafeShutterBtn = document.getElementById("btn-cafe-shutter");
  const cafeModalShutterBtn = document.getElementById("cafe-modal-shutter");
  const cafeShutterOverlay = document.getElementById("cafe-shutter-overlay");
  const cafePinDisp = document.getElementById("cafe-pin-disp");
  const cafePinMsg = document.getElementById("cafe-pin-msg");
  const cafeAlarmStopBtn = document.getElementById("cafe-alarm-stop");
  function stopCafeAlarm() {
    cafeAlarmTimer = 0;
    if (shutterAlarmTimer <= 0 && houseAlarmTimer <= 0 && goldAlarmTimer <= 0 && bankAlarmTimer <= 0 && vaultAlarmTimer <= 0) {
      Sound.stopAlarm();
      alarmFlashEl.style.opacity = "0";
    }
    cafeAlarmStopBtn.classList.remove("show");
  }
  function refreshCafeShutterUI() {
    const isOpen = cafeShutterTarget > 0.5;
    cafeShutterBtn.textContent = isOpen ? "🪟 کرکره بازرگانی باز" : "🔒 کرکره بازرگانی";
    cafeModalShutterBtn.textContent = isOpen ? "🔒 بستن کرکره بازرگانی" : "🔓 باز کردن کرکره (رمز)";
    cafePinDisp.textContent = [0,1,2,3].map((i) => i < cafePinVal.length ? "●" : "_").join(" ");
    cafeAlarmStopBtn.classList.toggle("show", cafeAlarmTimer > 0);
  }
  function openCafeShutterPin() {
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    cafePinVal = ""; cafePinDisp.classList.remove("err", "ok");
    cafePinMsg.textContent = cafeLockoutTimer > 0 ? `⏳ قفل موقت: ${Math.ceil(cafeLockoutTimer)} ثانیه` : "";
    cafeShutterPinOpen = true;
    refreshCafeShutterUI();
    cafeShutterOverlay.classList.add("open");
  }
  function closeCafeShutterPin() {
    cafeShutterPinOpen = false;
    cafeShutterOverlay.classList.remove("open");
  }
  function submitCafePin() {
    if (cafeLockoutTimer > 0) {
      cafePinMsg.textContent = `⏳ سیستم به‌علت خطای مکرر ${Math.ceil(cafeLockoutTimer)} ثانیه قفل است.`;
      cafePinMsg.style.color = "#fde047"; return;
    }
    if (cafePinVal === CAFE_SHUTTER_PIN) {
      cafePinVal = ""; cafeWrongCount = 0;
      stopCafeAlarm();
      cafeShutterTarget = 1.0;
      cafePinDisp.classList.remove("err"); cafePinDisp.classList.add("ok");
      cafePinMsg.textContent = "✅ رمز صحیح است! کرکره بازرگانی در حال بالا رفتن...";
      cafePinMsg.style.color = "#86efac";
      Sound.blip(220, 560, 0.28, "sawtooth", 0.06);
      refreshCafeShutterUI();
      setTimeout(() => { closeCafeShutterPin(); openCafe(true); }, 420);
    } else {
      cafePinVal = ""; cafeWrongCount++;
      cafePinDisp.classList.remove("ok"); cafePinDisp.classList.add("err");
      cafeAlarmTimer = 6.0;
      Sound.startAlarm();
      if (cafeWrongCount >= 3) {
        cafeLockoutTimer = 12.0; cafeWrongCount = 0;
        cafePinMsg.textContent = "🚨 ۳ رمز اشتباه! آژیر فعال و ۱۲ ثانیه قفل موقت شد!";
      } else {
        cafePinMsg.textContent = `🚨 رمز کرکره بازرگانی اشتباه است! آژیر فعال شد (${3 - cafeWrongCount} تلاش مانده).`;
      }
      cafePinMsg.style.color = "#fca5a5";
      refreshCafeShutterUI();
    }
  }
  function toggleCafeShutter() {
    if (cafeShutterTarget > 0.5) {
      cafeShutterTarget = 0.0;
      Sound.blip(420, 200, 0.22, "sawtooth", 0.055);
      refreshCafeShutterUI();
      if (cafeOpen) {
        cafeMsg.textContent = "🔒 کرکره برقی بازرگانی محسن جعفری بسته شد.";
        cafeMsg.style.color = "#fde047";
      }
    } else {
      openCafeShutterPin();
    }
  }
  function openCafe(skipLock) {
    if (!skipLock && cafeShutterTarget < 0.5) {
      openCafeShutterPin();
      return;
    }
    cafeOpen = true; keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    cafeMsg.textContent = ""; refreshCafeUI(); refreshCafeShutterUI(); cafeOverlay.classList.add("open");
    Sound.blip(520, 740, 0.08, "sine", 0.05);
  }
  function closeCafe() { cafeOpen = false; cafeOverlay.classList.remove("open"); }

  function updateBowlShutterBtn() {
    if (!bowlShutterBtn) return;
    bowlShutterBtn.textContent = bowlShutterTarget > 0.5 ? "🔓 کرکره بولینگ" : "🔒 کرکره بولینگ";
    bowlShutterBtn.classList.toggle("active", bowlShutterTarget > 0.5);
  }
  function toggleBowlShutter() {
    bowlShutterTarget = bowlShutterTarget > 0.5 ? 0.0 : 1.0;
    updateBowlShutterBtn();
    Sound.blip(bowlShutterTarget > 0.5 ? 210 : 320, bowlShutterTarget > 0.5 ? 360 : 170, 0.25, "sawtooth", 0.045);
  }

  // ---------- گالری طلافروشی سلطنتی: امنیت ۳ مرحله‌ای رمزی + آژیر واقعی + ویترین طلا + گاوصندوق بازشونده! ----------
  const GOLD_OUTER_PIN = "7777"; // مرحله ۱: رمز محرمانه ورودی اصلی طلافروشی
  const GOLD_INNER_PIN = "1389"; // مرحله ۲: رمز محرمانه در کوچک خزانه / گاوصندوق
  const GOLD_SAFE_PIN  = "1358"; // مرحله ۳: رمز محرمانه قفل اصلی درب گاوصندوق سنگین
  // ---------- بانک مرکزی + ۲ عابر بانک فعال و خزانه دایره‌ای ----------
  const BANK_PIN = "2468"; // رمز محرمانه درب دایره‌ای خزانه بانک مرکزی
  let bankBalance = 1250000, bankOpen = false, bankTab = "atm", bankAtmId = 1, bankRafId = 0;
  let bankVaultUnlocked = false, bankVaultOpen = 0.0, bankLasersOn = true;
  let bankPinVal = "", bankWrongCount = 0, bankLockoutTimer = 0, bankAlarmTimer = 0, bankInterestCd = 0;
  const bankBtn = document.getElementById("btn-bank");
  const bankOverlay = document.getElementById("bank-overlay");
  const bankBalPill = document.getElementById("bank-bal-pill");
  const bankHudWallet = document.getElementById("bank-hud-wallet");
  const bankHudAcct = document.getElementById("bank-hud-acct");
  const bankHudVault = document.getElementById("bank-hud-vault");
  const bankAtmPanel = document.getElementById("bank-atm-panel");
  const bankVaultPanel = document.getElementById("bank-vault-panel");
  const bankTransferPanel = document.getElementById("bank-transfer-panel");
  const atmScreenTitle = document.getElementById("atm-screen-title");
  const atmScreenBal = document.getElementById("atm-screen-bal");
  const atmReceipt = document.getElementById("atm-receipt");
  const bankPinDisp = document.getElementById("bank-pin-disp");
  const bankStageLabel = document.getElementById("bank-stage-label");
  const bankLaserBtn = document.getElementById("bank-laser-btn");
  const bankAlarmStopBtn = document.getElementById("bank-alarm-stop");
  const bankMsgEl = document.getElementById("bank-msg");
  const bankVaultCanvas = document.getElementById("bank-vault-canvas");
  const bankVaultCtx = bankVaultCanvas.getContext("2d");

  function stopBankAlarm() {
    bankAlarmTimer = 0;
    if (shutterAlarmTimer <= 0 && houseAlarmTimer <= 0 && goldAlarmTimer <= 0 && cafeAlarmTimer <= 0 && vaultAlarmTimer <= 0) {
      Sound.stopAlarm(); alarmFlashEl.style.opacity = "0";
    }
    bankAlarmStopBtn.classList.remove("show");
  }
  function refreshBankUI() {
    bankBalPill.textContent = `بانک: ${fmtToman(bankBalance)}`;
    bankHudWallet.textContent = `کیف پول: ${fmtToman(wallet)}`;
    bankHudAcct.textContent = `حساب بانکی: ${fmtToman(bankBalance)}`;
    bankHudVault.textContent = bankVaultUnlocked ? "خزانه: باز" : "خزانه: قفل";
    atmScreenTitle.textContent = `🏧 عابر بانک شماره ${bankAtmId === 1 ? "۱ (چپ)" : "۲ (راست)"} · آماده سرویس`;
    atmScreenBal.textContent = fmtToman(bankBalance);
    document.getElementById("atm-pick-1").classList.toggle("active", bankAtmId === 1);
    document.getElementById("atm-pick-2").classList.toggle("active", bankAtmId === 2);
    bankAtmPanel.style.display = bankTab === "atm" ? "block" : "none";
    bankVaultPanel.style.display = bankTab === "vault" ? "block" : "none";
    bankTransferPanel.style.display = bankTab === "transfer" ? "block" : "none";
    bankPinDisp.textContent = [0,1,2,3].map((i) => i < bankPinVal.length ? "●" : "•").join(" ");
    bankStageLabel.textContent = bankVaultUnlocked
      ? "✅ درب دایره‌ای خزانه باز است!"
      : (bankLockoutTimer > 0 ? `🔒 قفل موقت خزانه: ${Math.ceil(bankLockoutTimer)} ثانیه` : "قفل درب دایره‌ای خزانه بانک · 🔒 ۴ رقمی");
    bankLaserBtn.textContent = bankLasersOn ? "🔴 لیزر امنیتی: روشن" : "🟢 لیزر امنیتی: خاموش";
    bankAlarmStopBtn.classList.toggle("show", bankAlarmTimer > 0);
    updateHUD();
  }
  function atmDo(kind, amt) {
    if (kind === "w") {
      if (bankBalance < amt) { bankMsgEl.textContent = "⚠️ موجودی حساب بانکی کافی نیست!"; bankMsgEl.style.color = "#fca5a5"; return; }
      bankBalance -= amt; wallet += amt;
      atmReceipt.textContent = `🧾 رسید عابربانک #${bankAtmId}: برداشت ${fmtToman(amt)} · مانده حساب: ${fmtToman(bankBalance)}`;
      bankMsgEl.textContent = `💵 ${fmtToman(amt)} از عابربانک #${bankAtmId} به کیف پول منتقل شد.`;
    } else {
      if (wallet < amt) { bankMsgEl.textContent = "⚠️ موجودی کیف پول کافی نیست!"; bankMsgEl.style.color = "#fca5a5"; return; }
      wallet -= amt; bankBalance += amt;
      atmReceipt.textContent = `🧾 رسید عابربانک #${bankAtmId}: واریز ${fmtToman(amt)} · مانده حساب: ${fmtToman(bankBalance)}`;
      bankMsgEl.textContent = `✅ ${fmtToman(amt)} از طریق عابربانک #${bankAtmId} به حساب بانکی واریز شد.`;
    }
    atmReceipt.classList.add("show");
    bankMsgEl.style.color = "#86efac";
    Sound.blip(540, 860, 0.12, "triangle", 0.055);
    refreshBankUI();
  }
  function submitBankPin() {
    if (bankVaultUnlocked) { bankMsgEl.textContent = "✅ خزانه باز است!"; bankMsgEl.style.color = "#86efac"; return; }
    if (bankLockoutTimer > 0) { bankMsgEl.textContent = `⏳ خزانه ${Math.ceil(bankLockoutTimer)} ثانیه مسدود است.`; bankMsgEl.style.color = "#fde047"; return; }
    if (bankPinVal === BANK_PIN) {
      bankPinVal = ""; bankWrongCount = 0; bankVaultUnlocked = true; bankLasersOn = false;
      stopBankAlarm();
      bankPinDisp.classList.remove("err"); bankPinDisp.classList.add("ok");
      bankMsgEl.textContent = "🏦 درب دایره‌ای خزانه باز و لیزرهای امنیتی خاموش شدند!";
      bankMsgEl.style.color = "#86efac";
      Sound.blip(320, 960, 0.28, "triangle", 0.08);
      refreshBankUI();
    } else {
      bankPinVal = ""; bankWrongCount++;
      bankPinDisp.classList.remove("ok"); bankPinDisp.classList.add("err");
      bankAlarmTimer = 6.0; Sound.startAlarm();
      if (bankWrongCount >= 3) {
        bankLockoutTimer = 12.0; bankWrongCount = 0;
        bankMsgEl.textContent = "🚨 ۳ رمز اشتباه! آژیر فعال و ۱۲ ثانیه مسدود شد!";
      } else {
        bankMsgEl.textContent = `🚨 رمز خزانه بانک اشتباه است! آژیر فعال شد (${3 - bankWrongCount} تلاش مانده).`;
      }
      bankMsgEl.style.color = "#fca5a5";
      refreshBankUI();
    }
  }
  function bankVaultLoop(ts) {
    if (!bankOpen) return;
    const t = ts * 0.001, W = 460, H = 210;
    bankVaultCtx.clearRect(0, 0, W, H);
    bankVaultCtx.fillStyle = "#090d16"; bankVaultCtx.fillRect(0, 0, W, H);
    const glow = bankVaultCtx.createRadialGradient(230, 105, 16, 230, 105, 130);
    glow.addColorStop(0, "rgba(250,204,21,0.45)"); glow.addColorStop(1, "rgba(5,46,22,0.85)");
    bankVaultCtx.fillStyle = glow; bankVaultCtx.fillRect(72, 16, 316, 178);
    // پالت‌های طلا و دلار داخل خزانه بانک
    for (let i = 0; i < 6; i++) { bankVaultCtx.fillStyle = "#facc15"; bankVaultCtx.fillRect(108 + i * 42, 148, 34, 24); }
    for (let i = 0; i < 5; i++) { bankVaultCtx.fillStyle = "#16a34a"; bankVaultCtx.fillRect(128 + i * 44, 108, 34, 28); bankVaultCtx.fillStyle = "#fef08a"; bankVaultCtx.fillRect(141 + i * 44, 108, 8, 28); }
    // درب گرد غول‌پیکر فولادی خزانه بانک!
    const cx = 230 - bankVaultOpen * 135, cy = 105, R = 74;
    bankVaultCtx.fillStyle = "#334155"; bankVaultCtx.beginPath(); bankVaultCtx.arc(cx, cy, R, 0, Math.PI * 2); bankVaultCtx.fill();
    bankVaultCtx.strokeStyle = "#facc15"; bankVaultCtx.lineWidth = 6; bankVaultCtx.stroke();
    const spin = bankVaultOpen * 8.0 + (bankVaultUnlocked ? 0 : Math.sin(t * 1.4) * 0.04);
    bankVaultCtx.strokeStyle = "#fde047"; bankVaultCtx.lineWidth = 5;
    for (let k = 0; k < 6; k++) {
      const a = spin + (k * Math.PI) / 3;
      bankVaultCtx.beginPath(); bankVaultCtx.moveTo(cx, cy); bankVaultCtx.lineTo(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52); bankVaultCtx.stroke();
    }
    bankVaultCtx.fillStyle = "#facc15"; bankVaultCtx.beginPath(); bankVaultCtx.arc(cx, cy, 16, 0, Math.PI * 2); bankVaultCtx.fill();
    if (bankLasersOn) {
      bankVaultCtx.strokeStyle = "rgba(239,68,68,0.85)"; bankVaultCtx.lineWidth = 2.5;
      for (const ly of [56, 105, 154]) { bankVaultCtx.beginPath(); bankVaultCtx.moveTo(0, ly); bankVaultCtx.lineTo(W, ly); bankVaultCtx.stroke(); }
    }
    bankRafId = requestAnimationFrame(bankVaultLoop);
  }
  function openBank(tab) {
    if (tab) bankTab = tab;
    bankOpen = true; keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    bankPinVal = ""; bankPinDisp.classList.remove("err", "ok");
    document.querySelectorAll("#bank-overlay .arc-tab[data-bank]").forEach((b) => b.classList.toggle("active", b.dataset.bank === bankTab));
    bankMsgEl.textContent = ""; refreshBankUI(); bankOverlay.classList.add("open");
    if (bankRafId) cancelAnimationFrame(bankRafId);
    bankRafId = requestAnimationFrame(bankVaultLoop);
  }
  function closeBank() {
    bankOpen = false;
    if (bankRafId) { cancelAnimationFrame(bankRafId); bankRafId = 0; }
    bankOverlay.classList.remove("open");
  }


  // ---------- باشگاه گلف سلطنتی (فیزیک واقعی توپ + ۳ چوب + ۳ حفره + گلف‌کارت طلایی قابل رانندگی!) ----------
  const GOLF_HOLES = [
    { name: "حفره ۱/۳ · کلاسیک مستقیم", par: 3, tee: [-8.8,  0.2], cup: [ 8.2, -0.4], windX:  0.4, windZ: -0.2 },
    { name: "حفره ۲/۳ · پرش از روی برکه", par: 3, tee: [-7.4,  4.4], cup: [ 8.2,  0.6], windX: -0.3, windZ: -0.5 },
    { name: "حفره ۳/۳ · فرود بین ۲ بانکر", par: 3, tee: [-8.4, -3.6], cup: [ 8.4, -1.0], windX:  0.5, windZ:  0.4 },
  ];
  const GOLF_CLUBS = [
    { name: "درایور", maxSpd: 14.5, loft: 0.58, drag: 1.5 },
    { name: "آیرون",  maxSpd: 11.2, loft: 0.52, drag: 2.0 },
    { name: "پاتر",   maxSpd:  6.0, loft: 0.00, drag: 1.15 },
  ];
  let golfOpen = false, golfCartMode = false, golfHoleIdx = 0, golfClub = 1, golfStrokes = 0, golfWonDelay = 0;
  const golfBall = { x: GOLF.x - 8.8, y: GOLF.deckY, z: GOLF.z + 0.2, vx: 0, vy: 0, vz: 0, moving: false, lastX: GOLF.x - 8.8, lastZ: GOLF.z + 0.2 };
  const golfCart = { x: GOLF.x - 9.8, z: GOLF.z + 2.8, y: GOLF.deckY, heading: Math.PI * 0.5, speed: 0 };
  const golfBtn = document.getElementById("btn-golf");
  const golfOverlay = document.getElementById("golf-overlay");
  const golfCartHud = document.getElementById("golf-cart-hud");
  const gcSpdEl = document.getElementById("gc-spd");
  const golfBalEl = document.getElementById("golf-bal");
  const golfHoleLbl = document.getElementById("golf-hole-lbl");
  const golfStrokeLbl = document.getElementById("golf-stroke-lbl");
  const golfDistLbl = document.getElementById("golf-dist-lbl");
  const golfWindLbl = document.getElementById("golf-wind-lbl");
  const golfAngEl = document.getElementById("golf-ang");
  const golfPwrEl = document.getElementById("golf-pwr");
  const golfAngVal = document.getElementById("golf-ang-val");
  const golfPwrVal = document.getElementById("golf-pwr-val");
  const golfMsgEl = document.getElementById("golf-msg");

  function getGolfHole() { return GOLF_HOLES[golfHoleIdx % GOLF_HOLES.length]; }
  function getGolfCupWorld() { const h = getGolfHole(); return [GOLF.x + h.cup[0], GOLF.z + h.cup[1]]; }
  function getGolfAimDir() {
    const [cx, cz] = getGolfCupWorld();
    const baseAng = Math.atan2(cx - golfBall.x, cz - golfBall.z);
    const off = Number(golfAngEl.value) * (Math.PI / 180);
    return baseAng + off;
  }
  function refreshGolfUI() {
    const h = getGolfHole();
    const [cx, cz] = getGolfCupWorld();
    const dist = Math.hypot(cx - golfBall.x, cz - golfBall.z);
    golfBalEl.textContent = fmtToman(wallet);
    golfHoleLbl.textContent = `🏆 ${h.name} · پار ${h.par}`;
    golfStrokeLbl.textContent = `ضربات: ${golfStrokes}`;
    golfDistLbl.textContent = `فاصله تا پرچم: ${dist.toFixed(1)}m`;
    const ws = Math.hypot(h.windX, h.windZ).toFixed(1);
    golfWindLbl.textContent = `باد: ${ws} m/s ${h.windX >= 0 ? "→" : "←"}`;
    golfAngVal.textContent = `${golfAngEl.value}°`;
    golfPwrVal.textContent = `${golfPwrEl.value}%`;
    for (let i = 0; i < 3; i++) {
      const b = document.getElementById("golf-club-" + i);
      b.classList.toggle("active", i === golfClub);
      b.style.background = i === golfClub ? "linear-gradient(135deg,#047857,#065f46)" : "";
      b.style.borderColor = i === golfClub ? "#fde047" : "";
    }
    golfCartHud.classList.toggle("active", golfCartMode);
  }
  function resetGolfBall(holeIdx = golfHoleIdx, keepMsg = false) {
    golfHoleIdx = (holeIdx + GOLF_HOLES.length) % GOLF_HOLES.length;
    const h = getGolfHole();
    golfBall.x = GOLF.x + h.tee[0]; golfBall.z = GOLF.z + h.tee[1];
    golfBall.y = GOLF.deckY; golfBall.vx = 0; golfBall.vy = 0; golfBall.vz = 0; golfBall.moving = false;
    golfBall.lastX = golfBall.x; golfBall.lastZ = golfBall.z;
    golfStrokes = 0; golfWonDelay = 0;
    golfAngEl.value = 0;
    if (!keepMsg) golfMsgEl.textContent = "";
    refreshGolfUI();
  }
  function shootGolfBall() {
    if (golfBall.moving || golfWonDelay > 0) return;
    const cl = GOLF_CLUBS[golfClub];
    const pwr = Number(golfPwrEl.value) / 100;
    const dir = getGolfAimDir();
    const spd = cl.maxSpd * (0.28 + 0.72 * pwr);
    golfBall.lastX = golfBall.x; golfBall.lastZ = golfBall.z;
    golfBall.vx = Math.sin(dir) * spd;
    golfBall.vz = Math.cos(dir) * spd;
    golfBall.vy = cl.loft > 0 ? spd * cl.loft : 0;
    golfBall.moving = true;
    golfStrokes++;
    Sound.blip(golfClub === 2 ? 420 : 190, golfClub === 2 ? 640 : 540, 0.09, "triangle", 0.09);
    for (let k = 0; k < 8; k++) {
      spawnParticle(golfBall.x, golfBall.y + 0.12, golfBall.z, (Math.random() - 0.5) * 1.8, 1.0 + Math.random() * 1.4, (Math.random() - 0.5) * 1.8, "#86efac", 0.45, 0.6);
    }
    golfMsgEl.textContent = `${cl.name} با قدرت ${golfPwrEl.value}% زده شد!`; golfMsgEl.style.color = "#fde047";
    refreshGolfUI();
  }
  function enterGolfCart() {
    golfOpen = false; golfOverlay.classList.remove("open");
    golfCartMode = true; walkMode = false; yachtDriveMode = false;
    setCCTV(-1); setHouseRoom(-1);
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    refreshGolfUI();
  }
  function exitGolfCart() {
    golfCartMode = false; golfCart.speed = 0;
    walkMode = true; walkBtn.classList.add("on");
    player.x = golfCart.x - Math.cos(golfCart.heading) * 1.8;
    player.z = golfCart.z + Math.sin(golfCart.heading) * 1.8;
    player.y = getSurfaceHeight(player.x, player.z, golfCart.y);
    refreshGolfUI();
  }
  function openGolf() {
    golfCartMode = false; golfOpen = true;
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    refreshGolfUI();
    golfOverlay.classList.add("open");
  }
  function closeGolf() { golfOpen = false; golfOverlay.classList.remove("open"); }

  // ---------- اتاق پرو و تعویض واقعی لباس‌های سه‌بعدی بتمن ----------
  let wardrobeOpen = false;
  let equippedSuitId = "classic";
  let previewSuitId = "classic";
  let wdPose = 0; // 0: ایستاده، 1: راه‌رفتن، 2: پرواز شنل
  let wdAutoSpin = true;
  let wdSpinOffset = 0;
  const ownedSuits = new Set(["classic"]);
  const wdBtn = document.getElementById("btn-wardrobe");
  const wdOverlay = document.getElementById("wardrobe-overlay");
  const wdBalEl = document.getElementById("wd-bal");
  const wdGridEl = document.getElementById("wd-grid");
  const wdSuitNameEl = document.getElementById("wd-suit-name");
  const wdSuitStatusEl = document.getElementById("wd-suit-status");
  const wdSuitDescEl = document.getElementById("wd-suit-desc");
  const wdSpinEl = document.getElementById("wd-spin");
  const wdAutoBtn = document.getElementById("wd-auto-btn");
  const wdActionBtn = document.getElementById("wd-action-btn");
  const wdMsgEl = document.getElementById("wd-msg");

  function getSuitObj(id) { return BAT_SUITS.find(s => s.id === id) || BAT_SUITS[0]; }
  function refreshWardrobeUI() {
    const s = getSuitObj(previewSuitId);
    const owned = ownedSuits.has(s.id);
    const equipped = equippedSuitId === s.id;
    wdBalEl.textContent = fmtToman(wallet);
    const wdBox = document.getElementById("wd-active-box");
    if (wdBox) wdBox.style.borderColor = s.accent;
    wdSuitNameEl.textContent = `${s.icon} ${s.name}`;
    wdSuitNameEl.style.color = s.accent;
    wdSuitDescEl.textContent = s.desc;
    if (equipped) {
      wdSuitStatusEl.textContent = "پوشیده‌شده";
      wdSuitStatusEl.style.color = "#86efac";
      wdSuitStatusEl.style.borderColor = "rgba(34,197,94,0.5)";
      wdActionBtn.textContent = "✓ همین لباس پوشیده است";
      wdActionBtn.style.background = "linear-gradient(135deg,#047857,#065f46)";
      wdActionBtn.style.color = "#ecfdf5";
    } else if (owned) {
      wdSuitStatusEl.textContent = "دارید ✓";
      wdSuitStatusEl.style.color = "#7dd3fc";
      wdSuitStatusEl.style.borderColor = "rgba(56,189,248,0.5)";
      wdActionBtn.textContent = `${s.icon} پوشیدن ${s.name}`;
      wdActionBtn.style.background = "linear-gradient(135deg,#0284c7,#1d4ed8)";
      wdActionBtn.style.color = "#f8fafc";
    } else {
      wdSuitStatusEl.textContent = "پیش‌نمایش پرو";
      wdSuitStatusEl.style.color = "#fde047";
      wdSuitStatusEl.style.borderColor = "rgba(250,204,21,0.5)";
      wdActionBtn.textContent = `💳 خرید و پوشیدن (${fmtToman(s.price)})`;
      wdActionBtn.style.background = "linear-gradient(135deg,#eab308,#b45309)";
      wdActionBtn.style.color = "#052e16";
    }
    for (let i = 0; i < 3; i++) {
      const pb = document.getElementById("wd-pose-" + i);
      pb.style.background = i === wdPose ? "linear-gradient(135deg,#0284c7,#1d4ed8)" : "";
      pb.style.borderColor = i === wdPose ? "#7dd3fc" : "";
    }
    wdAutoBtn.style.background = wdAutoSpin ? "#0369a1" : "";
    wdGridEl.innerHTML = "";
    for (const item of BAT_SUITS) {
      const b = document.createElement("button");
      b.className = "svc-btn";
      const isSel = item.id === previewSuitId;
      const isEq = item.id === equippedSuitId;
      const isOw = ownedSuits.has(item.id);
      b.style.cssText = `padding:7px 6px;font-size:11px;text-align:right;display:flex;flex-direction:column;gap:2px;border-color:${isSel ? item.accent : "rgba(148,163,184,0.3)"};background:${isSel ? "rgba(30,41,59,0.96)" : "rgba(15,23,42,0.75)"};`;
      const tag = isEq ? `<span style="color:#86efac;">پوشیده ✓</span>` : (isOw ? `<span style="color:#7dd3fc;">آماده</span>` : `<span style="color:#fde047;">${fmtToman(item.price)}</span>`);
      b.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><span>${item.icon} <b style="color:${item.accent}">${item.name}</b></span></div><div style="font-size:10px;opacity:0.9;">${tag}</div>`;
      b.addEventListener("click", () => {
        previewSuitId = item.id;
        // هنگام پرو کردن هر لباس، ذرات درخشان رنگ همان زره دور بتمن می‌درخشند!
        for (let k = 0; k < 10; k++) {
          spawnParticle(WARDROBE.x + (Math.random() - 0.5) * 1.1, WARDROBE.deckY + 0.6 + Math.random() * 1.2, WARDROBE.z + 0.55 + (Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 1.6, 1.0 + Math.random() * 1.2, (Math.random() - 0.5) * 1.6, item.accent, 0.55, 0.85);
        }
        Sound.blip(380, 620, 0.08, "triangle", 0.06);
        wdMsgEl.textContent = isOw ? `پرو زنده: ${item.name}` : `در حال پرو: ${item.name} — برای نگه‌داشتن روی دکمه خرید بزن.`;
        wdMsgEl.style.color = item.accent;
        refreshWardrobeUI();
      });
      wdGridEl.appendChild(b);
    }
  }
  function openWardrobe() {
    golfCartMode = false;
    previewSuitId = equippedSuitId;
    wardrobeOpen = true;
    wdAutoSpin = true; wdSpinEl.value = 0; wdSpinOffset = 0;
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    wdMsgEl.textContent = "روی هر لباس بزن تا همان لحظه روی استیج پرو شود!";
    wdMsgEl.style.color = "#bae6fd";
    refreshWardrobeUI();
    wdOverlay.classList.add("open");
  }
  function closeWardrobe() {
    wardrobeOpen = false;
    previewSuitId = equippedSuitId;
    wdOverlay.classList.remove("open");
  }
  function buyOrEquipSuit() {
    const s = getSuitObj(previewSuitId);
    if (ownedSuits.has(s.id)) {
      equippedSuitId = s.id;
      Sound.blip(480, 880, 0.14, "triangle", 0.08);
      wdMsgEl.textContent = `✅ لباس «${s.name}» انتخاب و پوشیده شد!`; wdMsgEl.style.color = "#86efac";
      refreshWardrobeUI();
      return;
    }
    if (wallet < s.price) {
      Sound.blip(220, 140, 0.16, "sawtooth", 0.07);
      wdMsgEl.textContent = `❌ موجودی کافی نیست! (${fmtToman(s.price - wallet)} کم است — در گلف یا بانک جایزه/برداشت بگیر)`;
      wdMsgEl.style.color = "#fca5a5";
      return;
    }
    wallet -= s.price;
    ownedSuits.add(s.id);
    equippedSuitId = s.id;
    updateHUD();
    Sound.blip(520, 1080, 0.22, "triangle", 0.09);
    setTimeout(() => Sound.blip(780, 1480, 0.24, "sine", 0.08), 130);
    for (let k = 0; k < 22; k++) {
      spawnParticle(WARDROBE.x, WARDROBE.deckY + 1.1, WARDROBE.z + 0.55, (Math.random() - 0.5) * 3.2, 1.8 + Math.random() * 2.2, (Math.random() - 0.5) * 3.2, k % 2 ? s.accent : "#facc15", 0.9, 1.1);
    }
    wdMsgEl.textContent = `🎉 لباس «${s.name}» خریداری و پوشیده شد!`; wdMsgEl.style.color = "#86efac";
    refreshWardrobeUI();
  }

  let goldOpen = false, goldTab = "sec", goldRafId = 0;
  let goldOuterUnlocked = false, goldInnerUnlocked = false, goldSafeUnlocked = false;
  let goldOuterOpen = 0.0, goldInnerOpen = 0.0, goldSafeTarget = 0.0, goldSafeOpen = 0.0;
  let goldPinVal = "", goldWrongInner = 0, goldWrongSafe = 0, goldLockoutTimer = 0, goldAlarmTimer = 0, goldCollectCd = 0;
  let goldOwnedCount = 0;
  const goldOverlay = document.getElementById("gold-overlay");
  const goldBalEl = document.getElementById("gold-bal");
  const goldHudOuter = document.getElementById("gold-hud-outer");
  const goldHudInner = document.getElementById("gold-hud-inner");
  const goldHudSafe = document.getElementById("gold-hud-safe");
  const goldStageLabel = document.getElementById("gold-stage-label");
  const goldPinDisp = document.getElementById("gold-pin-disp");
  const goldAlarmStopBtn = document.getElementById("gold-alarm-stop");
  const goldSecPanel = document.getElementById("gold-sec-panel");
  const goldShopPanel = document.getElementById("gold-shop-panel");
  const goldSafePanel = document.getElementById("gold-safe-panel");
  const goldTrayEl = document.getElementById("gold-tray");
  const goldSafeToggleBtn = document.getElementById("gold-safe-toggle");
  const goldMsgEl = document.getElementById("gold-msg");
  const goldSafeCanvas = document.getElementById("gold-safe-canvas");
  const goldSafeCtx = goldSafeCanvas.getContext("2d");

  function stopGoldAlarm() {
    goldAlarmTimer = 0;
    if (shutterAlarmTimer <= 0 && houseAlarmTimer <= 0 && cafeAlarmTimer <= 0 && bankAlarmTimer <= 0 && vaultAlarmTimer <= 0) {
      Sound.stopAlarm();
      alarmFlashEl.style.opacity = "0";
    }
    goldAlarmStopBtn.classList.remove("show");
  }
  function refreshGoldUI() {
    goldBalEl.textContent = fmtToman(wallet);
    goldHudOuter.textContent = goldOuterUnlocked ? "🚪 ورودی: باز" : "🚪 ورودی: قفل";
    goldHudInner.textContent = goldInnerUnlocked ? "🔓 خزانه: باز" : "🔒 خزانه: قفل";
    goldHudSafe.textContent = !goldSafeUnlocked
      ? "🔒 گاوصندوق: قفل"
      : (goldSafeTarget > 0.5 ? "🏦 گاوصندوق: باز" : "🏦 گاوصندوق: بسته");
    goldSecPanel.style.display = goldTab === "sec" ? "block" : "none";
    goldShopPanel.style.display = goldTab === "shop" ? "block" : "none";
    goldSafePanel.style.display = goldTab === "safe" ? "block" : "none";
    if (!goldOuterUnlocked) {
      goldStageLabel.textContent = "مرحله ۱ از ۳: رمز ورودی طلافروشی · 🔒 ۴ رقمی";
    } else if (!goldInnerUnlocked) {
      goldStageLabel.textContent = goldLockoutTimer > 0
        ? `🔒 خزانه قفل موقت: ${Math.ceil(goldLockoutTimer)} ثانیه`
        : "مرحله ۲ از ۳: رمز در کوچک خزانه / گاوصندوق · 🔒 ۴ رقمی";
    } else if (!goldSafeUnlocked) {
      goldStageLabel.textContent = goldLockoutTimer > 0
        ? `🔒 گاوصندوق قفل موقت: ${Math.ceil(goldLockoutTimer)} ثانیه`
        : "مرحله ۳ از ۳: رمز نهایی باز کردن گاوصندوق · 🔒 ۴ رقمی";
    } else {
      goldStageLabel.textContent = "✅ هر ۳ مرحله امنیتی باز شد! وارد تب گاوصندوق شوید.";
    }
    goldPinDisp.textContent = [0,1,2,3].map((i) => i < goldPinVal.length ? "●" : "•").join(" ");
    goldSafeToggleBtn.textContent = !goldSafeUnlocked
      ? "🔐 ابتدا رمز مرحله ۳ را بزنید"
      : (goldSafeTarget > 0.5 ? "🔒 بستن درب گاوصندوق" : "🔓 باز کردن درب گاوصندوق");
    goldAlarmStopBtn.classList.toggle("show", goldAlarmTimer > 0);
  }
  function submitGoldPin() {
    if (goldOuterUnlocked && goldInnerUnlocked && goldSafeUnlocked) {
      goldMsgEl.textContent = "✅ هر ۳ مرحله باز هستند؛ وارد تب گاوصندوق شوید!";
      goldMsgEl.style.color = "#86efac"; return;
    }
    if (goldOuterUnlocked && goldLockoutTimer > 0) {
      goldMsgEl.textContent = `⏳ سیستم امنیتی ${Math.ceil(goldLockoutTimer)} ثانیه قفل است.`;
      goldMsgEl.style.color = "#fde047"; return;
    }
    const needPin = !goldOuterUnlocked ? GOLD_OUTER_PIN : (!goldInnerUnlocked ? GOLD_INNER_PIN : GOLD_SAFE_PIN);
    if (goldPinVal === needPin) {
      goldPinVal = "";
      stopGoldAlarm();
      goldPinDisp.classList.remove("err"); goldPinDisp.classList.add("ok");
      Sound.blip(520, 880, 0.22, "triangle", 0.08);
      if (!goldOuterUnlocked) {
        goldOuterUnlocked = true;
        goldMsgEl.textContent = "✅ مرحله ۱ (ورودی طلافروشی) باز شد! حالا رمز مرحله ۲ را بزنید.";
        goldMsgEl.style.color = "#86efac";
      } else if (!goldInnerUnlocked) {
        goldInnerUnlocked = true; goldWrongInner = 0;
        goldMsgEl.textContent = "✅ مرحله ۲ (در کوچک خزانه) باز شد! حالا رمز مرحله ۳ گاوصندوق را بزنید.";
        goldMsgEl.style.color = "#fde047";
      } else {
        goldSafeUnlocked = true; goldWrongSafe = 0; goldSafeTarget = 1.0;
        Sound.blip(320, 1080, 0.30, "triangle", 0.09);
        goldMsgEl.textContent = "🏆 هر ۳ مرحله تایید شد! درب سنگین گاوصندوق باز شد!";
        goldMsgEl.style.color = "#fde047";
      }
      refreshGoldUI();
    } else {
      goldPinVal = "";
      goldPinDisp.classList.remove("ok"); goldPinDisp.classList.add("err");
      goldAlarmTimer = 6.0;
      Sound.startAlarm();
      if (!goldOuterUnlocked) {
        goldMsgEl.textContent = "🚨 رمز ورودی طلافروشی (مرحله ۱) اشتباه است! آژیر فعال شد!";
      } else if (!goldInnerUnlocked) {
        goldWrongInner++;
        if (goldWrongInner >= 3) {
          goldLockoutTimer = 12.0; goldWrongInner = 0;
          goldMsgEl.textContent = "🚨 ۳ رمز اشتباه در مرحله ۲! آژیر فعال و ۱۲ ثانیه مسدود شد!";
        } else {
          goldMsgEl.textContent = `🚨 رمز مرحله ۲ اشتباه است! آژیر فعال شد (${3 - goldWrongInner} تلاش مانده).`;
        }
      } else {
        goldWrongSafe++;
        if (goldWrongSafe >= 3) {
          goldLockoutTimer = 12.0; goldWrongSafe = 0;
          goldMsgEl.textContent = "🚨 ۳ رمز اشتباه در مرحله ۳! آژیر فعال و ۱۲ ثانیه مسدود شد!";
        } else {
          goldMsgEl.textContent = `🚨 رمز نهایی گاوصندوق (مرحله ۳) اشتباه است! آژیر فعال شد (${3 - goldWrongSafe} تلاش مانده).`;
        }
      }
      goldMsgEl.style.color = "#fca5a5";
      refreshGoldUI();
    }
  }
  function openGold(tab) {
    if (tab) goldTab = tab;
    goldOpen = true;
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    goldPinVal = ""; goldPinDisp.classList.remove("err", "ok");
    document.querySelectorAll("#gold-overlay .arc-tab[data-gold]").forEach((b) => b.classList.toggle("active", b.dataset.gold === goldTab));
    goldMsgEl.textContent = "";
    refreshGoldUI();
    goldOverlay.classList.add("open");
    if (goldRafId) cancelAnimationFrame(goldRafId);
    goldRafId = requestAnimationFrame(goldSafeLoop);
  }
  function closeGold() {
    goldOpen = false;
    if (goldRafId) { cancelAnimationFrame(goldRafId); goldRafId = 0; }
    goldOverlay.classList.remove("open");
  }
  function buyGoldItem(label, price) {
    if (!goldOuterUnlocked) {
      goldMsgEl.textContent = "🔒 ابتدا در اصلی طلافروشی را با رمز باز کنید!";
      goldMsgEl.style.color = "#fde047"; return;
    }
    if (wallet < price) {
      goldMsgEl.textContent = "⚠️ موجودی کیف پول کافی نیست!";
      goldMsgEl.style.color = "#fca5a5"; return;
    }
    wallet -= price; goldOwnedCount++;
    goldTrayEl.textContent = `🧾 فاکتور خرید: ${label} (${fmtToman(price)}) · مجموع طلاهای خریداری‌شده: ${goldOwnedCount} قطعه`;
    goldTrayEl.classList.add("show");
    goldMsgEl.textContent = `✨ «${label}» با موفقیت خریداری شد!`;
    goldMsgEl.style.color = "#86efac";
    Sound.blip(580, 960, 0.16, "triangle", 0.06);
    refreshGoldUI();
  }
  function goldSafeLoop(ts) {
    if (!goldOpen) return;
    const t = ts * 0.001;
    const W = 460, H = 230;
    goldSafeCtx.clearRect(0, 0, W, H);
    goldSafeCtx.fillStyle = "#090d16"; goldSafeCtx.fillRect(0, 0, W, H);
    // دیواره فولادی پشتی گاوصندوق
    goldSafeCtx.fillStyle = "#1e293b"; goldSafeCtx.fillRect(88, 22, 284, 186);
    goldSafeCtx.strokeStyle = "#facc15"; goldSafeCtx.lineWidth = 4; goldSafeCtx.strokeRect(88, 22, 284, 186);
    // داخل روشن گاوصندوق: شمش طلا ۲۴ عیار، دلار، سکه و تاج سلطنتی!
    const glow = goldSafeCtx.createRadialGradient(230, 115, 16, 230, 115, 135);
    glow.addColorStop(0, "rgba(250,204,21,0.42)"); glow.addColorStop(1, "rgba(9,13,22,0.92)");
    goldSafeCtx.fillStyle = glow; goldSafeCtx.fillRect(104, 38, 252, 154);
    // طبقه‌ها
    goldSafeCtx.fillStyle = "#334155";
    goldSafeCtx.fillRect(106, 98, 248, 7); goldSafeCtx.fillRect(106, 148, 248, 7);
    // هرم شمش طلا
    for (let gx = 0; gx < 5; gx++) { goldSafeCtx.fillStyle = "#facc15"; goldSafeCtx.fillRect(120 + gx * 42, 170, 36, 16); }
    for (let gx = 0; gx < 4; gx++) { goldSafeCtx.fillStyle = "#fde047"; goldSafeCtx.fillRect(141 + gx * 42, 153, 36, 16); }
    // پشته‌های دلار + سکه + تاج
    for (let dx = 0; dx < 3; dx++) {
      goldSafeCtx.fillStyle = "#16a34a"; goldSafeCtx.fillRect(122 + dx * 36, 118, 30, 26);
      goldSafeCtx.fillStyle = "#fef08a"; goldSafeCtx.fillRect(133 + dx * 36, 118, 7, 26);
    }
    goldSafeCtx.fillStyle = "#facc15";
    for (let c = 0; c < 4; c++) { goldSafeCtx.beginPath(); goldSafeCtx.arc(265 + c * 22, 136, 9, 0, Math.PI * 2); goldSafeCtx.fill(); }
    // تاج طلایی + نگین الماس بالای طبقه
    goldSafeCtx.fillStyle = "#facc15";
    goldSafeCtx.beginPath(); goldSafeCtx.moveTo(192, 92); goldSafeCtx.lineTo(198, 56); goldSafeCtx.lineTo(216, 74); goldSafeCtx.lineTo(230, 48); goldSafeCtx.lineTo(244, 74); goldSafeCtx.lineTo(262, 56); goldSafeCtx.lineTo(268, 92); goldSafeCtx.closePath(); goldSafeCtx.fill();
    goldSafeCtx.fillStyle = "#38bdf8"; goldSafeCtx.beginPath(); goldSafeCtx.arc(230, 62, 6, 0, Math.PI * 2); goldSafeCtx.fill();
    // در سنگین فولادی گاوصندوق که با `goldSafeOpen` کنار می‌رود!
    const doorW = Math.max(26, 256 * (1 - goldSafeOpen * 0.88));
    goldSafeCtx.fillStyle = "#334155"; goldSafeCtx.fillRect(102, 34, doorW, 162);
    goldSafeCtx.strokeStyle = "#facc15"; goldSafeCtx.lineWidth = 3; goldSafeCtx.strokeRect(102, 34, doorW, 162);
    if (goldSafeOpen < 0.7) {
      const wx = 102 + doorW * 0.56, wy = 115;
      goldSafeCtx.strokeStyle = "#facc15"; goldSafeCtx.lineWidth = 5;
      goldSafeCtx.beginPath(); goldSafeCtx.arc(wx, wy, Math.min(34, doorW * 0.32), 0, Math.PI * 2); goldSafeCtx.stroke();
      const spinA = goldSafeOpen * 6.5 + (goldInnerUnlocked ? Math.sin(t * 2) * 0.08 : 0);
      for (let k = 0; k < 4; k++) {
        const a = spinA + (k * Math.PI) / 2;
        goldSafeCtx.beginPath(); goldSafeCtx.moveTo(wx, wy); goldSafeCtx.lineTo(wx + Math.cos(a) * Math.min(34, doorW * 0.32), wy + Math.sin(a) * Math.min(34, doorW * 0.32)); goldSafeCtx.stroke();
      }
    }
    if (!goldSafeUnlocked) {
      goldSafeCtx.fillStyle = "rgba(9,13,22,0.58)"; goldSafeCtx.fillRect(0, 0, W, H);
      goldSafeCtx.direction = "rtl"; goldSafeCtx.textAlign = "center";
      goldSafeCtx.fillStyle = "#fca5a5"; goldSafeCtx.font = "900 15px Tahoma";
      goldSafeCtx.fillText("🔒 ابتدا هر ۳ مرحله امنیتی (ورودی، خزانه و گاوصندوق) را باز کنید", W / 2, H / 2);
      goldSafeCtx.direction = "ltr"; goldSafeCtx.textAlign = "start";
    }
    goldRafId = requestAnimationFrame(goldSafeLoop);
  }

  // ---------- جعبه محرمانه تمام رمزها (تشخیص چهره واقعی با شبکه عصبی ۱۲۸بعدی ResNet-34 + دوربین زنده!) ----------
  // فقط بردار ریاضی ۱۲۸ عددی چهره مالک ذخیره شده است (بدون هیچ عکس خام).
  const OWNER_FACE_EMB = {"v":4,"model":"resnet34-128d","n":[-0.16109,0.08244,-0.00309,-0.03389,-0.02108,-0.04713,0.01548,-0.04406,0.23755,-0.06872,0.21707,0.01542,-0.15849,-0.08759,0.01613,0.10862,-0.2121,-0.06194,-0.10402,-0.0722,0.10286,0.01565,0.0632,0.1108,-0.15381,-0.33105,-0.02985,-0.14909,0.02496,-0.14325,-0.02046,0.02972,-0.20016,-0.06175,-0.06757,0.06127,-0.02954,0.02069,0.14474,0.0188,-0.19374,0.02675,-0.01249,0.2571,0.21963,0.05741,-0.01224,-0.11859,0.05204,-0.2346,0.02642,0.10526,0.11899,0.03267,0.05984,-0.1784,0.00285,0.04012,-0.18597,0.05069,0.00326,-0.04446,0.00419,0.01915,0.2118,0.07976,-0.14239,-0.02802,0.0757,-0.13462,-0.00649,0.1106,-0.04781,-0.28342,-0.29122,0.05285,0.42933,0.1362,-0.2283,-0.01739,-0.14696,-0.04626,0.08723,0.08863,-0.15329,0.01032,-0.1272,0.07889,0.11948,0.01799,-0.02981,0.2381,0.03297,0.02482,0.00115,0.08472,-0.13417,0.03785,-0.12858,-0.06098,0.06503,-0.06884,-0.01557,0.06814,-0.21075,0.16743,0.04562,-0.08662,-0.02039,0.02306,-0.09838,-0.01794,0.11894,-0.25039,0.1632,0.22002,0.05343,0.23548,0.06245,0.04959,-0.04115,-0.0284,-0.13169,0.03284,0.0864,-0.02028,0.11461,0.00761],"m":[-0.1704,0.1104,0.03583,-0.02009,-0.02626,-0.05348,0.01362,-0.04058,0.23176,-0.04288,0.21658,0.01966,-0.18353,-0.08148,0.02294,0.1112,-0.201,-0.04701,-0.10695,-0.05729,0.11082,0.01498,0.07286,0.10458,-0.15581,-0.32989,-0.03691,-0.15159,-0.0075,-0.15983,-0.02363,0.00836,-0.19208,-0.06883,-0.06482,0.05478,-0.04473,0.02636,0.11798,0.01356,-0.2124,0.03138,-0.0176,0.24611,0.23075,0.06271,0.01518,-0.12268,0.04495,-0.22596,0.03144,0.10965,0.11439,0.03139,0.07121,-0.17703,0.01568,0.04484,-0.1771,0.06068,0.04423,-0.06234,-0.00247,0.06768,0.19289,0.06647,-0.13191,-0.03821,0.09238,-0.12567,-0.00111,0.13648,-0.05408,-0.30157,-0.27162,0.05877,0.46169,0.1275,-0.23234,-0.00843,-0.16965,-0.01505,0.08415,0.09003,-0.14384,0.02374,-0.15014,0.08292,0.12008,0.01259,-0.01986,0.24836,0.05694,0.00512,0.02469,0.07877,-0.11226,0.03209,-0.125,-0.07811,0.07389,-0.0884,-0.03018,0.03941,-0.2238,0.17915,0.05626,-0.07478,-0.03441,0.01113,-0.0853,0.0034,0.12591,-0.27069,0.17069,0.22227,0.04829,0.22501,0.0464,0.05636,-0.02918,-0.05257,-0.10986,0.02283,0.0807,-0.01434,0.11934,0.00624]};
  let vaultOpen = false, vaultUnlocked = false, vaultStream = null, vaultAlarmTimer = 0;
  let vaultCamTimer = 0, vaultCamBusy = false, vaultCamGen = 0, vaultMatchStreak = 0, vaultFailStreak = 0, vaultLastSay = 0;
  let vaultModelsReady = false, vaultModelsLoading = null;

  const vaultBtn = document.getElementById("btn-vault");
  const vaultOverlay = document.getElementById("vault-overlay");
  const vaultFacePanel = document.getElementById("vault-face-panel");
  const vaultUnlockedPanel = document.getElementById("vault-unlocked-panel");
  const vaultFaceBox = document.getElementById("vault-face-box");
  const vaultFaceVideo = document.getElementById("vault-face-video");
  const vaultFaceSvg = document.getElementById("vault-face-svg");
  const vaultFacePctEl = document.getElementById("vault-face-pct");
  const vaultListEl = document.getElementById("vault-list");
  const vaultMsgEl = document.getElementById("vault-msg");
  const vaultAlarmStopBtn = document.getElementById("vault-alarm-stop");

  function vSpeak(txt) {
    try {
      if (!Sound.enabled || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(txt);
      u.lang = "fa-IR"; u.rate = 1.0; u.volume = 1.0;
      const vs = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      const fa = vs.find((v) => /fa/i.test(v.lang));
      if (fa) u.voice = fa;
      window.speechSynthesis.speak(u);
    } catch {}
  }
  function stopVaultAlarm() {
    vaultAlarmTimer = 0;
    if (shutterAlarmTimer <= 0 && houseAlarmTimer <= 0 && goldAlarmTimer <= 0 && cafeAlarmTimer <= 0 && bankAlarmTimer <= 0) {
      Sound.stopAlarm(); alarmFlashEl.style.opacity = "0";
    }
    if (vaultAlarmStopBtn) vaultAlarmStopBtn.classList.remove("show");
    vaultFaceBox.classList.remove("alarm");
    try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch {}
  }
  function stopVaultCam() {
    if (vaultCamTimer) { clearTimeout(vaultCamTimer); vaultCamTimer = 0; }
    if (vaultStream) { vaultStream.getTracks().forEach((t) => t.stop()); vaultStream = null; }
    vaultFaceVideo.srcObject = null;
    vaultFaceVideo.style.display = "none";
    vaultFaceSvg.style.display = "block";
    vaultMatchStreak = 0; vaultFailStreak = 0; vaultCamBusy = false;
  }
  function lockVaultContent() {
    vaultUnlocked = false;
    vaultListEl.innerHTML = "";
    vaultUnlockedPanel.style.display = "none";
    vaultFacePanel.style.display = "block";
    vaultFaceBox.classList.remove("ok", "scanning", "alarm");
    vaultFacePctEl.textContent = "LOCKED · FACE ID ONLY";
    if (vaultAlarmStopBtn) vaultAlarmStopBtn.classList.remove("show");
  }
  function renderVaultSecrets() {
    const secrets = [
      { title: "🅿️ کرکره برقی پارکینگ", sub: "پارکینگ ۵ جایگاهی", pin: SHUTTER_PIN },
      { title: "🏠 در اصلی ویلای ۲ طبقه", sub: "کارت هوشمند RFID (پس از آکاردیونی)", pin: HOUSE_CARD_PIN },
      { title: "🔩 کرکره برقی بازرگانی", sub: "بازرگانی محسن جعفری · پیچ و مهره", pin: CAFE_SHUTTER_PIN },
      { title: "💍 طلافروشی · مرحله ۱", sub: "ورودی اصلی مغازه طلافروشی سلطنتی", pin: GOLD_OUTER_PIN },
      { title: "🔒 طلافروشی · مرحله ۲", sub: "در کوچک امنیتی اتاق خزانه", pin: GOLD_INNER_PIN },
      { title: "🏦 طلافروشی · مرحله ۳", sub: "قفل اصلی درب سنگین گاوصندوق", pin: GOLD_SAFE_PIN },
      { title: "🏛 خزانه بانک مرکزی", sub: "درب دایره‌ای ضدسرقت و لیزرها", pin: BANK_PIN },
    ];
    vaultListEl.innerHTML = "";
    for (const s of secrets) {
      const row = document.createElement("div"); row.className = "vault-row";
      const meta = document.createElement("div"); meta.className = "vault-meta";
      const t = document.createElement("div"); t.className = "vault-title"; t.textContent = s.title;
      const sub = document.createElement("div"); sub.className = "vault-sub"; sub.textContent = s.sub;
      meta.appendChild(t); meta.appendChild(sub);
      const right = document.createElement("div"); right.className = "vault-right";
      const code = document.createElement("span"); code.className = "vault-pin-code"; code.textContent = s.pin;
      const cp = document.createElement("button"); cp.className = "vault-copy-btn"; cp.type = "button"; cp.textContent = "📋 کپی";
      cp.addEventListener("click", () => {
        const done = () => {
          cp.textContent = "✓ کپی شد";
          vaultMsgEl.textContent = `✅ رمز «${s.title}» کپی شد.`; vaultMsgEl.style.color = "#86efac";
          Sound.blip(640, 920, 0.08, "sine", 0.04);
          setTimeout(() => { cp.textContent = "📋 کپی"; }, 1200);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(s.pin).then(done).catch(() => { vaultMsgEl.textContent = `رمز «${s.title}»: ${s.pin}`; vaultMsgEl.style.color = "#fde047"; });
        } else { vaultMsgEl.textContent = `رمز «${s.title}»: ${s.pin}`; vaultMsgEl.style.color = "#fde047"; }
      });
      right.appendChild(code); right.appendChild(cp);
      row.appendChild(meta); row.appendChild(right);
      vaultListEl.appendChild(row);
    }
  }

  async function ensureFaceModels() {
    if (vaultModelsReady) return true;
    if (vaultModelsLoading) return vaultModelsLoading;
    vaultModelsLoading = (async () => {
      if (!window.faceapi) {
        await new Promise((res, rej) => {
          const s = document.createElement("script");
          s.src = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/dist/face-api.min.js";
          s.onload = res; s.onerror = rej; document.head.appendChild(s);
        });
      }
      // روی CPU اجرا می‌شود تا با WebGL صحنه سه‌بعدی هیچ تداخلی نداشته باشد!
      try { if (faceapi.tf && faceapi.tf.setBackend) { await faceapi.tf.setBackend("cpu"); await faceapi.tf.ready(); } } catch {}
      const urls = ["./models", "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model"];
      for (const u of urls) {
        try {
          if (location.protocol === "file:" && u === "./models") continue;
          await faceapi.nets.tinyFaceDetector.loadFromUri(u);
          await faceapi.nets.faceLandmark68TinyNet.loadFromUri(u);
          await faceapi.nets.faceRecognitionNet.loadFromUri(u);
          vaultModelsReady = true;
          return true;
        } catch {}
      }
      return false;
    })();
    const ok = await vaultModelsLoading;
    if (!ok) vaultModelsLoading = null;
    return ok;
  }

  function vEuclid(a, b) {
    let s = 0;
    for (let i = 0; i < 128; i++) { const d = a[i] - b[i]; s += d * d; }
    return Math.sqrt(s);
  }
  const vaultSnapCanvas = document.createElement("canvas");
  vaultSnapCanvas.width = 224; vaultSnapCanvas.height = 224;
  const vaultSnapCtx = vaultSnapCanvas.getContext("2d", { willReadFrequently: true });
  async function vDetectAndMatch(videoEl) {
    if (!vaultModelsReady) return { ready: false, hasFace: false, ok: false, pct: 0, dist: 9 };
    const vw = videoEl.videoWidth || 0, vh = videoEl.videoHeight || 0;
    if (vw < 16 || vh < 16) return { ready: true, hasFace: false, ok: false, pct: 0, dist: 9 };
    // برش مربعی با حفظ نسبت تصویر واقعی (جلوگیری از کشیدگی صورت در دوربین عمودی گوشی و وب‌کم ۱۶:۹)
    const side = Math.min(vw, vh);
    const sx = Math.floor((vw - side) / 2);
    const sy = Math.floor((vh - side) / 2);
    vaultSnapCtx.drawImage(videoEl, sx, sy, side, side, 0, 0, 224, 224);
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 });
    const det = await faceapi.detectSingleFace(vaultSnapCanvas, opts).withFaceLandmarks(true).withFaceDescriptor();
    if (!det) return { ready: true, hasFace: false, ok: false, pct: 0, dist: 9 };
    const d1 = vEuclid(det.descriptor, OWNER_FACE_EMB.n);
    const d2 = vEuclid(det.descriptor, OWNER_FACE_EMB.m);
    const dist = Math.min(d1, d2);
    // آستانه استاندارد LFW/ResNet-34: فاصله <= 0.50 همان شخص (معمولاً 0.08 تا 0.37)، شخص دیگر >= 0.58 تا 0.90!
    const pct = Math.max(1, Math.min(99, Math.round((1.0 - dist / 1.0) * 100)));
    return { ready: true, hasFace: true, ok: dist <= 0.50, pct, dist };
  }

  function handleVaultUnlock(pct) {
    if (!vaultOpen || vaultUnlocked) return;
    vaultUnlocked = true;
    stopVaultAlarm(); stopVaultCam();
    vaultFaceBox.classList.remove("scanning", "alarm");
    vaultFaceBox.classList.add("ok");
    vaultFacePctEl.textContent = `VERIFIED · ${pct}% MATCH ✓`;
    Sound.blip(600, 1120, 0.24, "triangle", 0.075);
    vSpeak("هویت تایید شد");
    setTimeout(() => {
      if (!vaultOpen || !vaultUnlocked) return;
      renderVaultSecrets();
      vaultFacePanel.style.display = "none";
      vaultUnlockedPanel.style.display = "block";
      vaultMsgEl.textContent = "🔓 جعبه رمزها با چهره شما باز شد (با بستن دوباره قفل می‌شود).";
      vaultMsgEl.style.color = "#86efac";
    }, 340);
  }
  function handleVaultThief(pct, dist) {
    vaultAlarmTimer = 7.0;
    Sound.startAlarm();
    vaultFaceBox.classList.remove("ok");
    vaultFaceBox.classList.add("alarm");
    if (vaultAlarmStopBtn) vaultAlarmStopBtn.classList.add("show");
    vaultFacePctEl.textContent = `\u2067🚨 هشدار دزد!\u2069 · ${pct}% (d=${dist.toFixed(2)})`;
    vaultMsgEl.textContent = "🚨 هشدار دزد! این چهره شما نیست — جعبه قفل ماند!";
    vaultMsgEl.style.color = "#fca5a5";
    const now = Date.now();
    if (now - vaultLastSay > 4500) { vaultLastSay = now; vSpeak("هشدار دزد! چهره ناشناس!"); }
    showClubToast("🚨 هشدار دزد در جعبه رمزها!", 2800);
  }

  let vaultTabAutoTried = false;
  function vaultOfferOpenTab(autoTry) {
    const el = document.getElementById("vault-open-tab");
    if (!el) return false;
    try { el.href = window.location.href; } catch {}
    let autoOk = false;
    if (autoTry && !vaultTabAutoTried) {
      vaultTabAutoTried = true;
      try { autoOk = !!window.open(window.location.href, "_blank"); } catch {}
    }
    el.style.display = "block";
    return autoOk;
  }
  async function startVaultCamera() {
    const inIframe = (() => { try { return window.self !== window.top; } catch { return true; } })();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      vaultFacePctEl.textContent = inIframe ? "OPEN IN NEW TAB" : "HTTPS / LOCALHOST ONLY";
      if (inIframe) {
        const autoOk = vaultOfferOpenTab(true);
        vaultMsgEl.textContent = autoOk
          ? "🚀 تب جدید مرورگر باز شد — آنجا «🔐 جعبه رمزها» را بزنید، Allow دوربین را بزنید و صورتتان را جلوی دوربین بگیرید."
          : "دوربین داخل پیش‌نمایش چت مسدود است — روی دکمه آبی «باز کردن در تب جدید» بزنید (یا دکمه 🔗 خودِ پیش‌نمایش)، بعد Allow را بزنید.";
      } else {
        vaultMsgEl.textContent = "روی گوشی، دوربین زنده فقط روی آدرس HTTPS یا localhost باز می‌شود (روی فایل مستقیم file:// مسدود است).";
      }
      vaultMsgEl.style.color = "#fde047";
      return;
    }
    const myGen = ++vaultCamGen;
    try {
      stopVaultCam();
      stopVaultAlarm();
      vaultFacePctEl.textContent = "OPENING CAMERA...";
      vaultMsgEl.textContent = "📷 در حال روشن کردن دوربین زنده — اگر مرورگر پرسید روی Allow بزنید...";
      vaultMsgEl.style.color = "#fde047";
      // اول دوربین زنده را بلافاصله روشن و نمایش می‌دهیم تا کاربر منتظر دانلود مدل هوش مصنوعی نماند!
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "user" }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (err1) {
        if (err1 && (err1.name === "NotAllowedError" || err1.name === "PermissionDeniedError" || err1.name === "SecurityError")) throw err1;
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (!vaultOpen || myGen !== vaultCamGen) { stream.getTracks().forEach((t) => t.stop()); return; }
      vaultStream = stream;
      vaultFaceVideo.muted = true;
      vaultFaceVideo.playsInline = true;
      vaultFaceVideo.setAttribute("playsinline", "");
      vaultFaceVideo.setAttribute("webkit-playsinline", "");
      vaultFaceVideo.setAttribute("muted", "");
      vaultFaceVideo.srcObject = vaultStream;
      vaultFaceVideo.style.display = "block";
      vaultFaceSvg.style.display = "none";
      const vOpenTab = document.getElementById("vault-open-tab"); if (vOpenTab) vOpenTab.style.display = "none";
      vaultFaceBox.classList.add("scanning");
      try { await vaultFaceVideo.play(); } catch {}
      if (!vaultModelsReady) {
        vaultFacePctEl.textContent = "CAMERA LIVE · LOADING AI...";
        vaultMsgEl.textContent = "📷 دوربین زنده فعال است — در حال بارگذاری هوش مصنوعی تشخیص چهره...";
        vaultMsgEl.style.color = "#fde047";
      }
      const modelsOk = await ensureFaceModels();
      if (!vaultOpen || myGen !== vaultCamGen || !vaultStream) return;
      if (!modelsOk) {
        vaultFaceBox.classList.remove("scanning");
        vaultFacePctEl.textContent = "MODEL LOAD ERROR";
        vaultMsgEl.textContent = location.protocol === "file:"
          ? "دوربین روشن است، اما برای بارگذاری مدل آفلاین، پروژه را با http://localhost:8080 (یا START-CAMERA) باز کنید."
          : "مدل تشخیص چهره بارگذاری نشد — اتصال به localhost یا اینترنت را بررسی کنید.";
        vaultMsgEl.style.color = "#fca5a5";
        return;
      }
      vaultFaceBox.classList.add("scanning");
      vaultFacePctEl.textContent = "SCANNING CAMERA...";
      vaultMsgEl.textContent = "📷 صورت خود را جلوی دوربین بگیرید — اسکن زنده هوش مصنوعی فعال است...";
      vaultMsgEl.style.color = "#86efac";

      const scanNext = async () => {
        vaultCamTimer = 0;
        if (!vaultOpen || vaultUnlocked || !vaultStream || myGen !== vaultCamGen) return;
        if (vaultFaceVideo.readyState >= 2 && vaultFaceVideo.videoWidth >= 16) {
          vaultCamBusy = true;
          try {
            const res = await vDetectAndMatch(vaultFaceVideo);
            if (!vaultOpen || vaultUnlocked || myGen !== vaultCamGen) return;
            if (res.ready) {
              if (!res.hasFace) {
                vaultMatchStreak = 0; vaultFailStreak = 0;
                vaultFacePctEl.textContent = "SCANNING CAMERA...";
              } else if (res.ok) {
                vaultFailStreak = 0; vaultMatchStreak++;
                vaultFaceBox.classList.remove("alarm");
                vaultFacePctEl.textContent = `MATCHING OWNER... ${res.pct}%`;
                if (res.dist <= 0.45 || vaultMatchStreak >= 2) { handleVaultUnlock(res.pct); return; }
              } else {
                vaultMatchStreak = 0; vaultFailStreak++;
                vaultFacePctEl.textContent = `UNKNOWN FACE · ${res.pct}%`;
                if (res.dist >= 0.58 || vaultFailStreak >= 2) handleVaultThief(res.pct, res.dist);
              }
            }
          } catch {} finally { if (myGen === vaultCamGen) vaultCamBusy = false; }
        }
        if (vaultOpen && !vaultUnlocked && vaultStream && myGen === vaultCamGen) vaultCamTimer = setTimeout(scanNext, 450);
      };
      vaultCamTimer = setTimeout(scanNext, 350);
    } catch (err) {
      if (myGen !== vaultCamGen) return;
      const code = (err && err.name) ? err.name : "Error";
      vaultFacePctEl.textContent = `CAMERA ERROR · ${code}`;
      if (code === "NotAllowedError" || code === "PermissionDeniedError" || code === "SecurityError") {
        if (inIframe) {
          vaultOfferOpenTab(true);
          vaultMsgEl.textContent = "پیش‌نمایش داخل چت اجازه دوربین را نمی‌دهد — روی دکمه آبی «باز کردن در تب جدید» بزنید و در تب جدید Allow را بزنید.";
        } else {
          vaultMsgEl.textContent = "اجازه دوربین رد شده — از تنظیمات مرورگر (آیکون کنار آدرس) دوربین را روی Allow بگذارید و دوباره «📷 دوربین» را بزنید.";
        }
      } else if (code === "NotFoundError" || code === "DevicesNotFoundError") {
        vaultMsgEl.textContent = "دوربینی روی این دستگاه پیدا نشد — وب‌کم را متصل کنید و «📷 دوربین» را بزنید.";
      } else if (code === "NotReadableError" || code === "TrackStartError") {
        vaultMsgEl.textContent = "دوربین در برنامه دیگری اشغال است — آن را ببندید و دوباره «📷 دوربین» را بزنید.";
      } else {
        vaultMsgEl.textContent = `دوربین باز نشد (${code}) — صفحه را با http://localhost:8080 یا HTTPS باز کنید.`;
      }
      vaultMsgEl.style.color = "#fde047";
    }
  }

  function openVault() {
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    vaultOpen = true;
    lockVaultContent();
    vaultOverlay.classList.add("open");
    startVaultCamera();
  }
  function closeVault() {
    vaultOpen = false;
    vaultCamGen++;
    stopVaultCam();
    lockVaultContent();
    vaultOverlay.classList.remove("open");
  }
  async function startVaultFaceScan() {
    if (vaultUnlocked) return;
    if (!vaultStream || vaultFaceVideo.readyState < 2 || !vaultModelsReady) { startVaultCamera(); return; }
    if (vaultCamBusy) {
      vaultMsgEl.textContent = "در حال اسکن زنده چهره شما — یک لحظه ثابت جلوی دوربین بمانید...";
      vaultMsgEl.style.color = "#fde047";
      return;
    }
    const myGen = vaultCamGen;
    vaultCamBusy = true;
    try {
      vaultFaceBox.classList.add("scanning");
      vaultMsgEl.textContent = "در حال اسکن زنده چهره با هوش مصنوعی...";
      vaultMsgEl.style.color = "#fde047";
      const res = await vDetectAndMatch(vaultFaceVideo);
      if (!vaultOpen || vaultUnlocked || myGen !== vaultCamGen) return;
      if (!res.hasFace) {
        vaultFacePctEl.textContent = "NO FACE IN CAMERA";
        vaultMsgEl.textContent = "صورتی جلوی دوربین دیده نشد — مستقیم روبه‌روی دوربین بایستید.";
        vaultMsgEl.style.color = "#fde047";
      } else if (res.ok) handleVaultUnlock(res.pct);
      else handleVaultThief(res.pct, res.dist);
    } finally {
      if (myGen === vaultCamGen) vaultCamBusy = false;
    }
  }

  vaultBtn.addEventListener("click", () => { if (vaultOpen) closeVault(); else openVault(); });
  document.getElementById("vault-close").addEventListener("click", closeVault);
  vaultOverlay.addEventListener("click", (e) => { if (e.target === vaultOverlay) closeVault(); });
  document.getElementById("vault-scan-btn").addEventListener("click", startVaultFaceScan);
  if (vaultAlarmStopBtn) vaultAlarmStopBtn.addEventListener("click", () => {
    stopVaultAlarm();
    vaultMsgEl.textContent = "🔕 آژیر قطع شد — جعبه همچنان قفل است.";
    vaultMsgEl.style.color = "#fde047";
  });
  document.getElementById("vault-lock-btn").addEventListener("click", () => {
    lockVaultContent();
    startVaultCamera();
  });
  document.getElementById("vault-cam-btn").addEventListener("click", startVaultCamera);
  let bowlOpen = false, bowlRafId = 0, bowlLastTs = 0;
  let bowlAimX = 230, bowlSpin = 0, bowlBall = null, bowlPins = [];
  let bowlFrame = 1, bowlShot = 1, bowlScore = 0, bowlStrikes = 0;
  let bowlFrameRes = ["—", "—", "—", "—", "—"], bowlShot1Knocked = 0;
  const BOWL_W = 460, BOWL_H = 270;
  const bowlOverlay = document.getElementById("bowl-overlay");
  const bowlBalEl = document.getElementById("bowl-bal");
  const bowlFramesEl = document.getElementById("bowl-frames");
  const bowlScoreLbl = document.getElementById("bowl-score-lbl");
  const bowlShotLbl = document.getElementById("bowl-shot-lbl");
  const bowlStrikeLbl = document.getElementById("bowl-strike-lbl");
  const bowlMsgEl = document.getElementById("bowl-msg");
  const bowlCanvas = document.getElementById("bowl-canvas");
  const bowlCtx = bowlCanvas.getContext("2d");

  function resetBowlRack() {
    bowlPins = [];
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col <= row; col++) {
        bowlPins.push({
          x: 230 + (col - row * 0.5) * 32,
          y: 86 - row * 20,
          vx: 0, vy: 0, down: false, counted: false
        });
      }
    }
    bowlBall = null;
  }
  function newBowlGame() {
    bowlFrame = 1; bowlShot = 1; bowlScore = 0; bowlStrikes = 0; bowlShot1Knocked = 0;
    bowlFrameRes = ["—", "—", "—", "—", "—"];
    resetBowlRack();
    bowlMsgEl.textContent = "زاویه و کرو توپ را تنظیم کن و پرتاب بزن 🎳";
    bowlMsgEl.style.color = "#7dd3fc";
    refreshBowlUI();
  }
  function refreshBowlUI() {
    bowlBalEl.textContent = fmtToman(wallet);
    bowlScoreLbl.textContent = `مجموع امتیاز: ${bowlScore}`;
    bowlShotLbl.textContent = `فریم ${bowlFrame}/5 · پرتاب ${bowlShot}`;
    bowlStrikeLbl.textContent = `استرایک: ${bowlStrikes}`;
    bowlFramesEl.innerHTML = bowlFrameRes.map((v, i) =>
      `<div class="bowl-frame-cell ${i + 1 === bowlFrame ? "active" : ""}"><div class="bf-num">فریم ${i + 1}</div><div class="bf-val">${v}</div></div>`
    ).join("");
  }
  function openBowl() {
    bowlOpen = true;
    bowlShutterTarget = 1.0; updateBowlShutterBtn();
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    if (bowlPins.length === 0) newBowlGame();
    refreshBowlUI();
    bowlOverlay.classList.add("open");
    bowlLastTs = performance.now();
    if (bowlRafId) cancelAnimationFrame(bowlRafId);
    bowlRafId = requestAnimationFrame(bowlLoop);
  }
  function closeBowl() {
    bowlOpen = false;
    if (bowlRafId) { cancelAnimationFrame(bowlRafId); bowlRafId = 0; }
    bowlOverlay.classList.remove("open");
  }
  function bowlShoot() {
    if (!bowlOpen || bowlBall) return;
    bowlBall = { x: bowlAimX, y: 244, vx: (230 - bowlAimX) * 0.14, vy: -325, spin: bowlSpin * 165, t: 0 };
    Sound.blip(220, 420, 0.12, "triangle", 0.06);
  }
  function bowlLoop(ts) {
    if (!bowlOpen) return;
    const dt = Math.min(0.04, (ts - bowlLastTs) / 1000);
    bowlLastTs = ts;
    bowlCtx.clearRect(0, 0, BOWL_W, BOWL_H);
    bowlCtx.fillStyle = "#020617"; bowlCtx.fillRect(0, 0, BOWL_W, BOWL_H);
    bowlCtx.fillStyle = "#111827"; bowlCtx.fillRect(114, 0, 232, BOWL_H);
    bowlCtx.fillStyle = "#d6a46c"; bowlCtx.fillRect(140, 0, 180, BOWL_H);
    bowlCtx.strokeStyle = "rgba(120,53,15,0.22)"; bowlCtx.lineWidth = 1;
    for (let lx = 158; lx < 318; lx += 18) { bowlCtx.beginPath(); bowlCtx.moveTo(lx, 0); bowlCtx.lineTo(lx, BOWL_H); bowlCtx.stroke(); }
    const neonA = Math.sin(ts * 0.005) > 0 ? "#38bdf8" : "#facc15";
    bowlCtx.fillStyle = neonA; bowlCtx.fillRect(134, 0, 5, BOWL_H); bowlCtx.fillRect(321, 0, 5, BOWL_H);
    bowlCtx.fillStyle = "#dc2626"; bowlCtx.fillRect(140, 224, 180, 4);
    bowlCtx.fillStyle = "rgba(15,23,42,0.40)";
    for (const ax of [175, 202, 230, 258, 285]) {
      bowlCtx.beginPath(); bowlCtx.moveTo(ax, 150); bowlCtx.lineTo(ax - 5, 166); bowlCtx.lineTo(ax + 5, 166); bowlCtx.closePath(); bowlCtx.fill();
    }
    bowlCtx.fillStyle = "rgba(9,13,22,0.65)"; bowlCtx.fillRect(114, 0, 232, 24);

    if (bowlBall) {
      bowlBall.vx += bowlBall.spin * dt * 0.75;
      bowlBall.x += bowlBall.vx * dt;
      bowlBall.y += bowlBall.vy * dt;
      bowlBall.t += dt;
      if (bowlBall.x < 146 || bowlBall.x > 314) { bowlBall.vx = 0; bowlBall.spin = 0; }
      for (const p of bowlPins) {
        if (!p.down && Math.hypot(bowlBall.x - p.x, bowlBall.y - p.y) < 21) {
          p.down = true;
          p.vx = (p.x - bowlBall.x) * 10 + bowlBall.vx * 0.45 + (Math.random() - 0.5) * 70;
          p.vy = -125 - Math.random() * 90;
          Sound.blip(480, 180, 0.08, "square", 0.045);
        }
      }
      for (const p of bowlPins) {
        if (!p.down) continue;
        p.x += p.vx * dt; p.y += p.vy * dt;
        for (const q of bowlPins) {
          if (!q.down && Math.hypot(p.x - q.x, p.y - q.y) < 22) {
            q.down = true; q.vx = p.vx * 0.72 + (q.x - p.x) * 6; q.vy = p.vy * 0.65 - 60;
          }
        }
      }
      if (bowlBall.y < -20 || bowlBall.t > 2.15) {
        const totalDown = bowlPins.filter((p) => p.down).length;
        const newly = bowlPins.filter((p) => p.down && !p.counted).length;
        bowlPins.forEach((p) => { if (p.down) p.counted = true; });
        bowlBall = null;
        if (bowlShot === 1 && totalDown === 10) {
          bowlStrikes++; bowlScore += 20; wallet += 15000;
          bowlFrameRes[bowlFrame - 1] = "X";
          bowlMsgEl.textContent = "🔥 STRIKE!! هر ۱۰ پین افتادند (+۱۵,۰۰۰ ت جایزه!)";
          bowlMsgEl.style.color = "#fde047";
          Sound.blip(520, 980, 0.22, "triangle", 0.09);
          bowlFrame = bowlFrame >= 5 ? 1 : bowlFrame + 1;
          if (bowlFrame === 1) { bowlScore = 0; bowlFrameRes = ["—","—","—","—","—"]; }
          resetBowlRack();
        } else if (bowlShot === 1) {
          bowlShot1Knocked = newly;
          bowlScore += newly; wallet += newly * 1500;
          bowlShot = 2;
          bowlMsgEl.textContent = `👏 ${newly} پین افتاد (+${fmtToman(newly * 1500)}) · پرتاب دوم!`;
          bowlMsgEl.style.color = "#7dd3fc";
        } else {
          const sumF = bowlShot1Knocked + newly;
          if (totalDown === 10) {
            bowlScore += newly + 5; wallet += 8000;
            bowlFrameRes[bowlFrame - 1] = `${bowlShot1Knocked}/`;
            bowlMsgEl.textContent = "✨ SPARE! تمام پین‌های باقی‌مانده افتاد (+۸,۰۰۰ ت!)";
            bowlMsgEl.style.color = "#86efac";
            Sound.blip(440, 820, 0.18, "triangle", 0.08);
          } else {
            bowlScore += newly; wallet += newly * 1500;
            bowlFrameRes[bowlFrame - 1] = `${sumF}`;
            bowlMsgEl.textContent = `پایان فریم ${bowlFrame}: ${sumF} پین (+${fmtToman(newly * 1500)})`;
            bowlMsgEl.style.color = "#e2e8f0";
          }
          bowlShot = 1;
          bowlFrame = bowlFrame >= 5 ? 1 : bowlFrame + 1;
          if (bowlFrame === 1) { bowlScore = 0; bowlFrameRes = ["—","—","—","—","—"]; }
          resetBowlRack();
        }
        refreshBowlUI();
      }
    }
    for (const p of bowlPins) {
      bowlCtx.fillStyle = p.down ? "rgba(248,250,252,0.42)" : "#f8fafc";
      bowlCtx.beginPath(); bowlCtx.arc(p.x, p.y, p.down ? 6 : 8.8, 0, Math.PI * 2); bowlCtx.fill();
      bowlCtx.strokeStyle = "#dc2626"; bowlCtx.lineWidth = 2.2; bowlCtx.stroke();
    }
    if (!bowlBall) {
      bowlCtx.strokeStyle = "rgba(250,204,21,0.85)"; bowlCtx.setLineDash([6, 5]); bowlCtx.lineWidth = 2;
      bowlCtx.beginPath();
      bowlCtx.moveTo(bowlAimX, 244);
      const endX = bowlAimX + (230 - bowlAimX) * 0.14 * 0.56 + bowlSpin * 36;
      bowlCtx.quadraticCurveTo(bowlAimX + (230 - bowlAimX) * 0.06, 152, endX, 62);
      bowlCtx.stroke(); bowlCtx.setLineDash([]); bowlCtx.lineWidth = 1;
      bowlCtx.fillStyle = "#0ea5e9"; bowlCtx.beginPath(); bowlCtx.arc(bowlAimX, 244, 13, 0, Math.PI * 2); bowlCtx.fill();
      bowlCtx.fillStyle = "#e0f2fe"; bowlCtx.beginPath(); bowlCtx.arc(bowlAimX - 4, 240, 2.5, 0, Math.PI * 2); bowlCtx.fill();
    } else {
      bowlCtx.fillStyle = "#0ea5e9"; bowlCtx.beginPath(); bowlCtx.arc(bowlBall.x, bowlBall.y, 13, 0, Math.PI * 2); bowlCtx.fill();
      bowlCtx.fillStyle = "#fef08a"; bowlCtx.beginPath(); bowlCtx.arc(bowlBall.x - 4, bowlBall.y - 4, 2.5, 0, Math.PI * 2); bowlCtx.fill();
    }
    bowlRafId = requestAnimationFrame(bowlLoop);
  }

  // ---------- ابرکشتی ۲ طبقه لاکچری: طبقه ۱ دلار/طلا/الماس + طبقه ۲ اتاق مستر و لاکچری + حرکت روی دریا! ----------
  let yachtOpen = false, yachtTab = "bed", yachtRafId = 0, yachtWatchIdx = 0;
  let yachtEnergy = 100, yachtCollectCd = 0, yachtSleepBusy = false;
  let yachtFloorView = "all", yachtDriveMode = false, yachtRoll = 0, yachtPitch = 0;
  function setYachtFloorView(v) {
    yachtFloorView = v;
    document.querySelectorAll(".spin-pill[data-yview]").forEach((b) => b.classList.toggle("active", b.dataset.yview === String(v)));
    document.getElementById("ys-view-all").classList.toggle("active", v === "all");
    document.getElementById("ys-view-1").classList.toggle("active", v === 1);
    document.getElementById("ys-view-2").classList.toggle("active", v === 2);
  }
  function setYachtDrive(on) {
    yachtDriveMode = Boolean(on);
    if (yachtDriveMode) {
      // بستن همه پنجره‌ها و بنر شروع تا بلافاصله کنترل حرکت کشتی در دست باشد!
      modalOpen = false;
      introBanner.classList.add("hidden");
      if (typeof closePOS === "function") closePOS();
      if (typeof closeTuning === "function") closeTuning();
      if (typeof closeCafe === "function") closeCafe();
      if (typeof closeBowl === "function") closeBowl();
      if (walkMode) { walkMode = false; walkBtn.classList.remove("on"); }
      if (cockpitMode) { cockpitMode = false; cockpitHud.classList.remove("active"); cockpitBtn.classList.remove("on"); }
      closeYacht(); setCCTV(-1); setHouseRoom(-1);
      // شروع حرکت نرم فوری روی دریا تا بلافاصله حس حرکت واقعی دیده شود!
      if (Math.abs(YACHT.speed) < 0.8) YACHT.speed = 4.5;
      yachtSailHud.classList.add("active");
      yachtSailBtn.classList.add("active");
      Sound.blip(180, 340, 0.32, "sawtooth", 0.06);
    } else {
      yachtSailHud.classList.remove("active");
      yachtSailBtn.classList.remove("active");
    }
  }
  function dockYacht() {
    YACHT.x = YACHT.dockX; YACHT.z = YACHT.dockZ; YACHT.heading = 0; YACHT.speed = 0;
    yachtRoll = 0; yachtPitch = 0;
    Sound.blip(360, 520, 0.18, "triangle", 0.06);
  }
  const YACHT_WATCHES = [
    { name: "رولکس آیس توربیلون", meta: "۴۸ قیراط الماس · طلای سفید", ring: "#e2e8f0", dial: "#0ea5e9", price: "$1,850,000" },
    { name: "پتک فیلیپ امرالد گلد", meta: "طلای ۲۴ عیار · زمرد سلطنتی", ring: "#facc15", dial: "#15803d", price: "$3,400,000" },
    { name: "اودمار پیگه رزگلد VIP", meta: "الماس باگت · کرونوگراف", ring: "#fb923c", dial: "#1e293b", price: "$2,120,000" },
    { name: "جیکوب میلیاردر دیاموند", meta: "۲۶۰ قیراط الماس خالص!", ring: "#f8fafc", dial: "#67e8f9", price: "$18,000,000" },
  ];
  const yachtOverlay = document.getElementById("yacht-overlay");
  const yachtBalEl = document.getElementById("yacht-bal");
  const yachtHudA = document.getElementById("yacht-hud-a");
  const yachtHudC = document.getElementById("yacht-hud-c");
  const yachtMsgEl = document.getElementById("yacht-msg");
  const yachtBedPanel = document.getElementById("yacht-bed-panel");
  const yachtVaultPanel = document.getElementById("yacht-vault-panel");
  const yachtCanvas = document.getElementById("yacht-canvas");
  const yachtCtx = yachtCanvas.getContext("2d");
  const sleepFade = document.getElementById("sleep-fade");

  function refreshYachtUI() {
    yachtBalEl.textContent = fmtToman(wallet);
    yachtHudA.textContent = `⚡ انرژی: ${yachtEnergy}٪`;
    yachtHudC.textContent = `🕒 زمان: ${THEMES[themeIdx].name}`;
    yachtBedPanel.style.display = yachtTab === "bed" ? "block" : "none";
    yachtVaultPanel.style.display = yachtTab === "vault" ? "block" : "none";
  }
  function openYacht(tab) {
    if (tab) yachtTab = tab;
    yachtOpen = true;
    setYachtFloorView(yachtTab === "vault" ? 1 : 2);
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    setCCTV(-1); setHouseRoom(-1);
    document.querySelectorAll("#yacht-overlay .arc-tab[data-yacht]").forEach((b) => b.classList.toggle("active", b.dataset.yacht === yachtTab));
    yachtMsgEl.textContent = "";
    refreshYachtUI();
    yachtOverlay.classList.add("open");
    if (yachtRafId) cancelAnimationFrame(yachtRafId);
    yachtRafId = requestAnimationFrame(yachtLoop);
  }
  function closeYacht() {
    yachtOpen = false;
    if (yachtRafId) { cancelAnimationFrame(yachtRafId); yachtRafId = 0; }
    yachtOverlay.classList.remove("open");
  }
  function doYachtSleep(target) {
    if (yachtSleepBusy) return;
    yachtSleepBusy = true;
    document.getElementById("sf-icon").textContent = target === "day" ? "🌅" : "🌙";
    document.getElementById("sf-title").textContent = target === "day" ? "در حال خواب روی تخت مستر ابرکشتی تا صبح..." : "در حال استراحت آرام شبانه روی دریا...";
    document.getElementById("sf-sub").textContent = "💤 Zzz · صدای آرام موج‌های اقیانوس";
    sleepFade.classList.add("show");
    Sound.blip(300, 190, 0.35, "sine", 0.06);
    setTimeout(() => {
      themeIdx = target === "day" ? 0 : 2;
      document.getElementById("btn-time").textContent = THEMES[themeIdx].name;
      yachtEnergy = 100;
      if (car) car.dirt = Math.max(0, car.dirt - 0.35);
      refreshYachtUI();
      sleepFade.classList.remove("show");
      yachtMsgEl.textContent = target === "day" ? "☀️ صبح بخیر! انرژی ۱۰۰٪ شارژ شد و دریا طلایی است!" : "🌙 شب آرام و لاکچری روی ابرکشتی آماده است!";
      yachtMsgEl.style.color = "#fde047";
      Sound.blip(440, 660, 0.22, "triangle", 0.07);
      yachtSleepBusy = false;
    }, 1550);
  }
  function yachtLoop(ts) {
    if (!yachtOpen) return;
    const t = ts * 0.001;
    const W = 460, H = 250;
    yachtCtx.clearRect(0, 0, W, H);
    if (yachtTab === "bed") {
      const isNight = themeIdx === 2;
      const sky = yachtCtx.createLinearGradient(0, 0, 0, 150);
      if (isNight) { sky.addColorStop(0, "#020617"); sky.addColorStop(1, "#1e3a8a"); }
      else { sky.addColorStop(0, "#f97316"); sky.addColorStop(0.55, "#fde68a"); sky.addColorStop(1, "#38bdf8"); }
      yachtCtx.fillStyle = sky; yachtCtx.fillRect(0, 0, W, 150);
      if (isNight) {
        yachtCtx.fillStyle = "#fef08a";
        for (let i = 0; i < 24; i++) {
          const sx = (i * 73 + 17) % W, sy = (i * 31 + 11) % 98;
          yachtCtx.globalAlpha = 0.45 + 0.55 * Math.sin(t * 2.5 + i);
          yachtCtx.beginPath(); yachtCtx.arc(sx, sy, (i % 3 === 0 ? 2.2 : 1.3), 0, Math.PI * 2); yachtCtx.fill();
        }
        yachtCtx.globalAlpha = 1;
        yachtCtx.fillStyle = "#fef9c3"; yachtCtx.beginPath(); yachtCtx.arc(355, 52, 24, 0, Math.PI * 2); yachtCtx.fill();
      } else {
        yachtCtx.fillStyle = "#fef08a"; yachtCtx.beginPath(); yachtCtx.arc(230, 102, 34, 0, Math.PI * 2); yachtCtx.fill();
      }
      yachtCtx.fillStyle = isNight ? "#0f172a" : "#0284c7"; yachtCtx.fillRect(0, 130, W, 120);
      yachtCtx.fillStyle = isNight ? "rgba(254,240,138,0.28)" : "rgba(254,240,138,0.55)";
      for (let wy = 0; wy < 6; wy++) {
        const wox = Math.sin(t * 1.8 + wy) * 14;
        yachtCtx.fillRect((isNight ? 320 : 180) + wox - wy * 10, 138 + wy * 16, 70 + wy * 20, 4);
      }
      yachtCtx.strokeStyle = "#facc15"; yachtCtx.lineWidth = 10; yachtCtx.strokeRect(4, 4, W - 8, H - 8);
      yachtCtx.fillStyle = "#4a2511"; yachtCtx.fillRect(55, 196, 350, 54);
      yachtCtx.fillStyle = "#f8fafc"; yachtCtx.fillRect(72, 174, 316, 34);
      yachtCtx.fillStyle = "#9f1239"; yachtCtx.fillRect(72, 196, 316, 18);
      yachtCtx.fillStyle = "#fef08a"; yachtCtx.fillRect(94, 166, 98, 18); yachtCtx.fillRect(268, 166, 98, 18);
      yachtCtx.fillStyle = "rgba(254,240,138,0.85)"; yachtCtx.font = "900 18px Tahoma, Arial";
      yachtCtx.fillText("Zzz", 215 + Math.sin(t * 1.5) * 10, 118 - ((t * 18) % 52));
    } else {
      yachtCtx.fillStyle = "#090d16"; yachtCtx.fillRect(0, 0, W, H);
      const beam = yachtCtx.createRadialGradient(230, 88, 10, 230, 110, 165);
      beam.addColorStop(0, "rgba(250,204,21,0.34)"); beam.addColorStop(1, "rgba(9,13,22,0)");
      yachtCtx.fillStyle = beam; yachtCtx.fillRect(0, 0, W, H);
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 3; col++) {
          const dx = 18 + col * 38, dy = 184 - row * 18;
          yachtCtx.fillStyle = "#16a34a"; yachtCtx.fillRect(dx, dy, 34, 15);
          yachtCtx.fillStyle = "#86efac"; yachtCtx.fillRect(dx, dy, 34, 3);
          yachtCtx.fillStyle = "#f8fafc"; yachtCtx.fillRect(dx + 13, dy, 8, 15);
        }
      }
      yachtCtx.fillStyle = "#86efac"; yachtCtx.font = "900 11px Tahoma"; yachtCtx.fillText("$100 × 425K", 26, 214);
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 4 - gy; gx++) {
          const bx = 324 + (gx + gy * 0.5) * 28, by = 186 - gy * 15;
          yachtCtx.fillStyle = "#facc15"; yachtCtx.fillRect(bx, by, 25, 13);
          yachtCtx.fillStyle = "#fef9c3"; yachtCtx.fillRect(bx + 2, by + 2, 21, 3);
        }
      }
      yachtCtx.fillStyle = "#fde047"; yachtCtx.font = "900 11px Tahoma"; yachtCtx.fillText("24K GOLD", 352, 214);
      const w = YACHT_WATCHES[yachtWatchIdx];
      const cx = 230, cy = 96;
      yachtCtx.fillStyle = w.ring; yachtCtx.fillRect(cx - 22, cy - 72, 44, 144);
      yachtCtx.fillStyle = "#0f172a"; yachtCtx.beginPath(); yachtCtx.arc(cx, cy, 48, 0, Math.PI * 2); yachtCtx.fill();
      yachtCtx.strokeStyle = w.ring; yachtCtx.lineWidth = 7; yachtCtx.stroke();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + t * 0.25;
        const mx = cx + Math.cos(a) * 48, my = cy + Math.sin(a) * 48;
        yachtCtx.fillStyle = (Math.floor(t * 6 + i) % 3 === 0) ? "#ffffff" : "#7dd3fc";
        yachtCtx.beginPath(); yachtCtx.arc(mx, my, 4.2, 0, Math.PI * 2); yachtCtx.fill();
      }
      yachtCtx.fillStyle = w.dial; yachtCtx.beginPath(); yachtCtx.arc(cx, cy, 38, 0, Math.PI * 2); yachtCtx.fill();
      yachtCtx.strokeStyle = "#fef08a"; yachtCtx.lineWidth = 3;
      yachtCtx.beginPath(); yachtCtx.moveTo(cx, cy); yachtCtx.lineTo(cx + Math.cos(t * 0.15) * 20, cy + Math.sin(t * 0.15) * 20); yachtCtx.stroke();
      yachtCtx.strokeStyle = "#ffffff"; yachtCtx.lineWidth = 2;
      yachtCtx.beginPath(); yachtCtx.moveTo(cx, cy); yachtCtx.lineTo(cx + Math.cos(t * 1.1) * 30, cy + Math.sin(t * 1.1) * 30); yachtCtx.stroke();
      yachtCtx.strokeStyle = "#f43f5e"; yachtCtx.lineWidth = 1.4;
      yachtCtx.beginPath(); yachtCtx.moveTo(cx, cy); yachtCtx.lineTo(cx + Math.cos(t * 6.28) * 32, cy + Math.sin(t * 6.28) * 32); yachtCtx.stroke();
      yachtCtx.direction = "rtl"; yachtCtx.textAlign = "center";
      yachtCtx.fillStyle = "#fef08a"; yachtCtx.font = "900 14px Tahoma"; yachtCtx.fillText(w.name, cx, 198);
      yachtCtx.fillStyle = "#86efac"; yachtCtx.font = "800 13px Tahoma"; yachtCtx.fillText(w.price, cx, 220);
      yachtCtx.direction = "ltr"; yachtCtx.textAlign = "start";
      for (let s = 0; s < 10; s++) {
        const sx = 140 + ((s * 39 + Math.sin(t + s) * 18) % 180);
        const sy = 26 + ((s * 23 + Math.cos(t * 1.4 + s) * 10) % 135);
        yachtCtx.globalAlpha = 0.25 + 0.75 * Math.abs(Math.sin(t * 4.0 + s * 1.3));
        yachtCtx.fillStyle = "#ffffff";
        yachtCtx.fillRect(sx - 4, sy, 8, 1.5); yachtCtx.fillRect(sx, sy - 4, 1.5, 8);
      }
      yachtCtx.globalAlpha = 1;
    }
    if (yachtCollectCd > 0) yachtCollectCd = Math.max(0, yachtCollectCd - 0.016);
    yachtRafId = requestAnimationFrame(yachtLoop);
  }

  function toggleWalk() {
    if (!walkMode) {
      walkMode = true; cockpitMode = false;
      cockpitHud.classList.remove("active"); cockpitBtn.classList.remove("on");
      setCCTV(-1); setHouseRoom(-1);
      player.x = car.x + Math.cos(car.heading) * 2.15;
      player.z = car.z - Math.sin(car.heading) * 2.15;
      player.y = getSurfaceHeight(player.x, player.z, car.y);
      player.heading = car.heading;
      walkBtn.classList.add("on");
      Sound.blip(380, 520, 0.09, "sine", 0.05);
    } else {
      walkMode = false; walkBtn.classList.remove("on");
      Sound.blip(520, 360, 0.09, "sine", 0.05);
    }
  }
  function toggleCockpit() {
    if (walkMode) { toggleWalk(); }
    cockpitMode = !cockpitMode;
    if (cockpitMode) { setCCTV(-1); setHouseRoom(-1); }
    cockpitHud.classList.toggle("active", cockpitMode);
    cockpitBtn.classList.toggle("on", cockpitMode);
    Sound.blip(cockpitMode ? 480 : 340, cockpitMode ? 680 : 280, 0.08, "sine", 0.045);
  }
  function cycleWeather() {
    weatherIdx = (weatherIdx + 1) % WEATHER_LIST.length;
    weatherBtn.textContent = WEATHER_LIST[weatherIdx].label;
    weatherBtn.classList.toggle("on", weatherIdx > 0);
    Sound.setWeatherAudio(weatherIdx);
    Sound.blip(360, 540, 0.09, "sine", 0.045);
  }
  function renderShutterPin() {
    const slots = [];
    for (let i = 0; i < 4; i++) slots.push(i < shutterPinVal.length ? shutterPinVal[i] : "_");
    shutterPinDisplay.textContent = slots.join(" ");
  }
  function stopShutterAlarm() {
    shutterAlarmTimer = 0;
    if (houseAlarmTimer <= 0 && goldAlarmTimer <= 0 && cafeAlarmTimer <= 0 && bankAlarmTimer <= 0 && vaultAlarmTimer <= 0) {
      alarmFlashEl.style.opacity = "0";
      Sound.stopAlarm();
    }
    shutterAlarmStopBtn.classList.remove("show");
    if (shutterPinMsg.dataset.kind === "err") {
      shutterPinMsg.textContent = "آژیر قطع شد.";
      shutterPinMsg.style.color = "#cbd5e1";
      shutterPinMsg.dataset.kind = "";
    }
  }
  function stopHouseAlarm() {
    houseAlarmTimer = 0;
    if (shutterAlarmTimer <= 0 && goldAlarmTimer <= 0 && cafeAlarmTimer <= 0 && bankAlarmTimer <= 0 && vaultAlarmTimer <= 0) {
      alarmFlashEl.style.opacity = "0";
      Sound.stopAlarm();
    }
    hdAlarmStopBtn.classList.remove("show");
  }
  function hslToRgb01(h, s, l) {
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h * 12) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    };
    return [f(0), f(8), f(4)];
  }
  function setGamingRgb(idx) {
    gamingRgbIdx = ((idx % GAMING_RGB_MODES.length) + GAMING_RGB_MODES.length) % GAMING_RGB_MODES.length;
    document.querySelectorAll(".rgb-dot[data-rgb]").forEach((d) => {
      d.classList.toggle("active", Number(d.dataset.rgb) === gamingRgbIdx);
    });
    Sound.blip(440 + gamingRgbIdx * 75, 580 + gamingRgbIdx * 80, 0.07, "sine", 0.035);
  }
  function cycleGamingRgb() { setGamingRgb(gamingRgbIdx + 1); }

  function renderHdPin() {
    const slots = [];
    for (let i = 0; i < 4; i++) slots.push(i < hdPinVal.length ? hdPinVal[i] : "_");
    hdPinDisplay.textContent = slots.join(" ");
  }
  function renderHouseDoorUI() {
    const accIsOpen = accTarget > 0.5;
    const doorIsOpen = houseDoorTarget > 0.5;
    hdAccState.textContent = accIsOpen ? "باز ✓" : "بسته";
    hdAccState.className = accIsOpen ? "st-ok" : "st-lock";
    hdAccBtn.textContent = accIsOpen ? "↔️ بستن آکاردیونی" : "↔️ باز کردن آکاردیونی";
    hdDoorState.textContent = doorIsOpen ? "باز ✓" : (cardLockoutTimer > 0 ? `مسدود (${Math.ceil(cardLockoutTimer)}ث)` : "قفل (نیازمند کارت + رمز)");
    hdDoorState.className = doorIsOpen ? "st-ok" : "st-lock";
    hdDoorLockBtn.style.display = doorIsOpen ? "inline-block" : "none";
    hdRfidCard.classList.toggle("swiped", cardSwiped && accIsOpen);
    hdSwipeBtn.disabled = !accIsOpen || cardLockoutTimer > 0 || doorIsOpen;
    hdSwipeBtn.classList.toggle("done", cardSwiped && accIsOpen);
    hdSwipeBtn.textContent = cardSwiped && accIsOpen ? "✓ کارت تایید شد" : "💳 کشیدن کارت";
    if (doorIsOpen) {
      hdStepHint.textContent = "هر ۲ مرحله باز است؛ می‌توانید با بتمن وارد ویلا شوید یا در را قفل کنید.";
    } else if (!accIsOpen) {
      hdStepHint.textContent = "مرحله ۱: ابتدا حفاظ آکاردیونی بیرونی را باز کنید.";
    } else if (cardLockoutTimer > 0) {
      hdStepHint.textContent = `⛔ به‌دلیل ۳ رمز اشتباه، کارت تا ${Math.ceil(cardLockoutTimer)} ثانیه مسدود است!`;
    } else if (!cardSwiped) {
      hdStepHint.textContent = "مرحله ۲: کارت VIP را روی کارتخوان بکشید (بدون رمز باز نمی‌شود!).";
    } else {
      hdStepHint.textContent = "کارت شناسایی شد! حالا رمز اختصاصی ۴ رقمی کارت را وارد کنید:";
    }
    hdAlarmStopBtn.classList.toggle("show", houseAlarmTimer > 0);
    houseDoorBtn.textContent = doorIsOpen ? "🔓 در ویلا باز" : (accIsOpen ? "💳 در قفل (آکاردیونی باز)" : "💳 در ویلا");
    houseDoorBtn.classList.toggle("on", doorIsOpen);
    houseDoorBtn.classList.toggle("warn-on", !doorIsOpen && accIsOpen);
    renderHdPin();
  }
  function openHouseDoorModal() {
    houseDoorModalOpen = true;
    hdPinVal = "";
    hdPinDisplay.classList.remove("err", "ok");
    if (houseAlarmTimer <= 0 && cardLockoutTimer <= 0) hdMsg.textContent = "";
    renderHouseDoorUI();
    hdOverlay.classList.add("open");
  }
  function closeHouseDoorModal() {
    houseDoorModalOpen = false;
    hdOverlay.classList.remove("open");
  }
  function toggleAccordionGate() {
    if (accTarget > 0.5) {
      // بستن آکاردیونی (در اصلی هم خودکار بسته و قفل می‌شود!)
      if (houseDoorTarget > 0.5) {
        houseDoorTarget = 0.0;
        cardSwiped = false;
      }
      accTarget = 0.0;
      hdMsg.textContent = "حفاظ آکاردیونی بسته شد.";
      hdMsg.style.color = "#cbd5e1";
      Sound.blip(220, 145, 0.24, "sawtooth", 0.032);
    } else {
      accTarget = 1.0;
      hdMsg.textContent = "آکاردیونی باز شد ✓ حالا کارت را بکشید و رمز بزنید.";
      hdMsg.style.color = "#fde047";
      Sound.blip(170, 270, 0.24, "sawtooth", 0.032);
    }
    renderHouseDoorUI();
  }
  function swipeHouseCard() {
    if (accTarget < 0.5) {
      hdMsg.textContent = "ابتدا باید آکاردیونی را باز کنید!";
      hdMsg.style.color = "#fca5a5";
      return;
    }
    if (cardLockoutTimer > 0) return;
    cardSwiped = true;
    hdPinVal = "";
    hdPinDisplay.classList.remove("err", "ok");
    Sound.blip(780, 1120, 0.10, "sine", 0.055);
    hdMsg.textContent = "کارت خوانده شد — رمز ۴ رقمی کارت را وارد کنید 🔒";
    hdMsg.style.color = "#7dd3fc";
    renderHouseDoorUI();
  }
  function lockHouseDoor() {
    houseDoorTarget = 0.0;
    cardSwiped = false;
    hdPinVal = "";
    Sound.blip(300, 190, 0.14, "square", 0.04);
    hdMsg.textContent = "درب ضدسرقت قفل شد.";
    hdMsg.style.color = "#cbd5e1";
    renderHouseDoorUI();
  }
  function submitHouseCardPin() {
    if (hdPinVal.length === 0) return;
    if (accTarget < 0.5) {
      hdMsg.textContent = "ابتدا آکاردیونی بیرونی را باز کنید!";
      hdMsg.style.color = "#fca5a5";
      hdPinVal = ""; renderHdPin();
      return;
    }
    if (cardLockoutTimer > 0) {
      hdMsg.textContent = `⛔ کارت موقتاً مسدود است (${Math.ceil(cardLockoutTimer)} ثانیه باقی‌مانده)!`;
      hdMsg.style.color = "#fca5a5";
      hdPinVal = ""; renderHdPin();
      return;
    }
    if (!cardSwiped) {
      hdMsg.textContent = "اول روی «کشیدن کارت» بزنید تا کارتخوان فعال شود!";
      hdMsg.style.color = "#fde047";
      hdPinVal = ""; renderHdPin();
      return;
    }
    if (hdPinVal === HOUSE_CARD_PIN) {
      cardWrongCount = 0;
      stopHouseAlarm();
      hdPinDisplay.classList.remove("err");
      hdPinDisplay.classList.add("ok");
      houseDoorTarget = 1.0;
      hdMsg.textContent = "✅ کارت و رمز تایید شد! درب ویلا باز شد.";
      hdMsg.style.color = "#86efac";
      Sound.blip(540, 960, 0.18, "triangle", 0.07);
      renderHouseDoorUI();
      setTimeout(() => closeHouseDoorModal(), 340);
    } else {
      hdPinVal = "";
      cardWrongCount++;
      hdPinDisplay.classList.remove("ok");
      hdPinDisplay.classList.add("err");
      hdCardPanel.classList.remove("pin-shake");
      void hdCardPanel.offsetWidth;
      hdCardPanel.classList.add("pin-shake");
      houseAlarmTimer = 6.0;
      Sound.startAlarm();
      if (cardWrongCount >= 3) {
        cardLockoutTimer = 12.0;
        cardWrongCount = 0;
        cardSwiped = false;
        hdMsg.textContent = "🚨 ۳ رمز اشتباه! آژیر فعال و کارت به مدت ۱۲ ثانیه مسدود شد!";
      } else {
        hdMsg.textContent = `🚨 رمز کارت اشتباه است! آژیر فعال شد (${3 - cardWrongCount} تلاش باقی‌مانده).`;
      }
      hdMsg.style.color = "#fca5a5";
      renderHouseDoorUI();
    }
  }
  function openShutterPin() {
    shutterPinOpen = true;
    shutterPinVal = "";
    shutterPinDisplay.classList.remove("err", "ok");
    renderShutterPin();
    if (shutterAlarmTimer <= 0) {
      shutterPinMsg.textContent = "";
      shutterPinMsg.dataset.kind = "";
    }
    shutterAlarmStopBtn.classList.toggle("show", shutterAlarmTimer > 0);
    shutterOverlay.classList.add("open");
  }
  function closeShutterPin() {
    shutterPinOpen = false;
    shutterOverlay.classList.remove("open");
  }
  function submitShutterPin() {
    if (shutterPinVal.length === 0) return;
    if (shutterPinVal === SHUTTER_PIN) {
      stopShutterAlarm();
      shutterPinDisplay.classList.remove("err");
      shutterPinDisplay.classList.add("ok");
      shutterPinMsg.textContent = "✅ رمز صحیح است! کرکره در حال باز شدن...";
      shutterPinMsg.style.color = "#86efac";
      shutterPinMsg.dataset.kind = "ok";
      shutterTarget = 1.0;
      shutterBtn.textContent = "🪟 کرکره باز";
      shutterBtn.classList.remove("warn-on");
      Sound.blip(520, 880, 0.16, "triangle", 0.07);
      Sound.blip(190, 260, 0.22, "sawtooth", 0.032);
      setTimeout(() => closeShutterPin(), 280);
    } else {
      shutterPinVal = "";
      renderShutterPin();
      shutterPinDisplay.classList.remove("ok");
      shutterPinDisplay.classList.add("err");
      shutterPinCard.classList.remove("pin-shake");
      void shutterPinCard.offsetWidth;
      shutterPinCard.classList.add("pin-shake");
      shutterAlarmTimer = 6.0;
      Sound.startAlarm();
      shutterAlarmStopBtn.classList.add("show");
      shutterPinMsg.textContent = "🚨 رمز اشتباه است! آژیر امنیتی فعال شد.";
      shutterPinMsg.style.color = "#fca5a5";
      shutterPinMsg.dataset.kind = "err";
    }
  }
  function toggleParkingShutter() {
    if (shutterTarget > 0.5) {
      // بستن فوری کرکره (بدون نیاز به رمز)
      shutterTarget = 0.0;
      shutterBtn.textContent = "🔒 کرکره بسته (رمز)";
      shutterBtn.classList.add("warn-on");
      Sound.blip(240, 165, 0.22, "sawtooth", 0.032);
    } else {
      // باز کردن نیازمند رمز ۴ رقمی!
      openShutterPin();
    }
  }
  function useSpareFuelCan() {
    if (fuelCans <= 0) return;
    fuelCans--;
    car.fuel = Math.min(100, car.fuel + 50);
    Sound.blip(360, 720, 0.16, "triangle", 0.07);
    updateHUD();
  }

  function renderPOS(msg, cls = "") {
    const cost = getPendingCost();
    posLitersEl.textContent = `${pendingLiters.toFixed(1)} لیتر`;
    posBalanceEl.textContent = fmtToman(wallet);
    posTotalEl.textContent = fmtToman(cost);
    if (msg !== undefined) {
      posStatusEl.textContent = msg;
      posStatusEl.className = "pos-status" + (cls ? " " + cls : "");
    }
    posPayBtn.disabled = posBusy || cost <= 0 || wallet < cost;
    if (cost <= 0) posPayBtn.textContent = "صورت‌حساب تسویه است ✓";
    else if (wallet < cost) posPayBtn.textContent = "موجودی کافی نیست (شارژ کن)";
    else posPayBtn.textContent = `💳 کشیدن کارت و پرداخت (${fmtToman(cost)})`;
  }
  function openPOS() {
    if (posOpen) return;
    posOpen = true;
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    posReceipt.classList.remove("show");
    const cost = getPendingCost();
    if (cost <= 0) renderPOS("صورت‌حساب شما صفر است — جایگاه ۱۱۰ آماده خدمت", "ok");
    else if (wallet < cost) renderPOS("موجودی کارت کافی نیست! روی شارژ رایگان بزنید", "err");
    else renderPOS("لطفاً کارت بانکی را بکشید یا پرداخت کنید");
    posOverlay.classList.add("open");
    Sound.blip(620, 820, 0.08, "sine", 0.05);
  }
  function closePOS() {
    posOpen = false;
    posOverlay.classList.remove("open");
  }
  function payPOS() {
    const cost = getPendingCost();
    if (posBusy || cost <= 0) return;
    if (wallet < cost) {
      renderPOS("موجودی کافی نیست! ابتدا کارت را شارژ کنید", "err");
      Sound.blip(220, 150, 0.16, "sawtooth", 0.06);
      return;
    }
    posBusy = true;
    const paidLiters = pendingLiters;
    posCardVis.classList.add("swipe");
    Sound.blip(880, 960, 0.09, "square", 0.045);
    renderPOS("در حال ارتباط با شبکه بانکی شاپرک...");
    setTimeout(() => {
      wallet -= cost;
      pendingLiters = 0;
      washBill = 0;
      posAutoPrompted = false;
      posBusy = false;
      posCardVis.classList.remove("swipe");
      updatePosScreenTex(0, "پرداخت شد ✓", true);
      renderPOS("✅ پرداخت موفق بود! سفر خوبی داشته باشید", "ok");
      posReceiptText.innerHTML =
        `سوخت/خدمات: <b>${paidLiters > 0 ? paidLiters.toFixed(1) + " لیتر" : "شستشوی کارواش"}</b><br>` +
        `مبلغ کسرشده: <b>${fmtToman(cost)}</b><br>` +
        `مانده حساب: <b>${fmtToman(wallet)}</b><br>` +
        `کد پیگیری: <b style="direction:ltr;display:inline-block">${Math.floor(100000 + Math.random() * 899999)}</b>`;
      posReceipt.classList.add("show");
      Sound.blip(523, 659, 0.10, "triangle", 0.07);
      setTimeout(() => Sound.blip(659, 880, 0.14, "triangle", 0.07), 100);
      updateHUD();
    }, 360);
  }
  function topupPOS() {
    wallet += 500000;
    Sound.blip(440, 740, 0.14, "sine", 0.06);
    renderPOS("✅ کارت به مبلغ ۵۰۰,۰۰۰ تومان شارژ شد!", "ok");
    updateHUD();
  }
  const cctvHud = document.getElementById("cctv-hud");
  const cctvBtn = document.getElementById("btn-cctv");
  const droneBtn = document.getElementById("btn-drone");
  const droneHintEl = document.getElementById("drone-hint");
  const droneColorBtns = document.querySelectorAll("#drone-colors button");
  droneColorBtns.forEach((cb) => cb.addEventListener("click", () => {
    droneColorChoice = cb.dataset.color;
    droneColorBtns.forEach((x) => x.classList.toggle("on", x === cb));
  }));
  if (droneColorBtns[0]) droneColorBtns[0].classList.add("on");
  if (droneBtn) droneBtn.addEventListener("click", () => {
    if (!droneCamOn) {
      // پرواز: اگر در جایگاه است از همان‌جا، وگرنه از همان نقطه‌ی برگشت ادامه می‌دهد
      if (DRONE.mode === "parked") { DRONE.x = DRONE_HOME.x; DRONE.y = DRONE_HOME.y; DRONE.z = DRONE_HOME.z; DRONE.yaw = 0; }
      DRONE.mode = "flying"; DRONE.speed = 0; DRONE.vy = 0;
      droneCamOn = true;
      keys.up = keys.down = keys.left = keys.right = keys.boost = keys.jump = false;
    } else {
      droneCamOn = false;
      DRONE.mode = "returning";
    }
    droneKeys.fwd = droneKeys.back = droneKeys.left = droneKeys.right = droneKeys.up = droneKeys.down = false;
    droneBtn.classList.toggle("on", droneCamOn);
    droneBtn.textContent = droneCamOn ? "🛸 برگشت به خانه" : "🛸 پهپاد";
    if (droneHintEl) droneHintEl.style.display = droneCamOn ? "block" : "none";
  });
  const cctvLabelEl = document.getElementById("cctv-label");
  const cctvClockEl = document.getElementById("cctv-clock");
  const cctvCountEl = document.getElementById("cctv-count");
  const houseHud = document.getElementById("house-hud");
  const houseInBtn = document.getElementById("btn-house-in");
  let cctvIdx = -1; // -1 = دوربین ماشین، 0..2 = دوربین‌های مداربسته پارکینگ
  let houseRoom = -1; // -1 = عادی، 0 = نشیمن، 1 = آشپزخانه، 2 = اتاق خواب

  const HOUSE_ROOMS = [
    { target: [HOUSE.x - 2.35, HOUSE.y + 1.15, HOUSE.z + 1.45], yaw: 0.56, pitch: 0.44, dist: 7.4 }, // 0: نشیمن (حال بزرگ)
    { target: [HOUSE.x - 3.25, HOUSE.y + 1.15, HOUSE.z - 2.65], yaw: 0.78, pitch: 0.48, dist: 6.8 }, // 1: آشپزخانه بزرگ
    { target: [HOUSE.x + HOUSE.pianoX, HOUSE.y + 1.05, HOUSE.z + HOUSE.pianoZ + 0.15], yaw: 0.25, pitch: 0.42, dist: 4.5 }, // 2: پیانوی استودیویی
    { target: [HOUSE.x - 1.35, HOUSE.y + 4.10, HOUSE.z - 1.85], yaw: 0.58, pitch: 0.40, dist: 8.8 }, // 3: اتاق گیمینگ RGB طبقه ۲
    { target: [HOUSE.x - 1.15, HOUSE.y + 3.85, HOUSE.z + 0.15], yaw: 0.62, pitch: 0.34, dist: 21.5 }, // 4: نمای کامل ۲ طبقه (بازشده)
  ];

  function setHouseRoom(room) {
    houseRoom = (room >= 0 && room < HOUSE_ROOMS.length) ? room : -1;
    const active = houseRoom >= 0;
    houseHud.classList.toggle("active", active);
    houseInBtn.classList.toggle("house-on", active);
    if (active) {
      if (cctvIdx >= 0) setCCTV(-1);
      introBanner.classList.add("hidden");
      camYawOffset = 0; camPitchOffset = 0; camZoom = 1.0;
      Sound.blip(420, 680, 0.12, "sine", 0.05);
    } else if (pianoOpen) {
      closePiano();
    }
    document.querySelectorAll(".house-room-btn[data-room]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.room) === houseRoom);
    });
  }

  // ---------- پیانوی استودیویی واقعی ۲ اکتاو (C4 تا C6 · Web Audio چندلایه + ۳ صدا + ساستین + ۳ آهنگ خودکار!) ----------
  const PIANO_NOTES = [
    { n: "C4", f: 261.63, b: false, kb: "Z", kc: "KeyZ" }, { n: "C#4", f: 277.18, b: true,  kb: "S", kc: "KeyS" },
    { n: "D4", f: 293.66, b: false, kb: "X", kc: "KeyX" }, { n: "D#4", f: 311.13, b: true,  kb: "D", kc: "KeyD" },
    { n: "E4", f: 329.63, b: false, kb: "C", kc: "KeyC" },
    { n: "F4", f: 349.23, b: false, kb: "V", kc: "KeyV" }, { n: "F#4", f: 369.99, b: true,  kb: "G", kc: "KeyG" },
    { n: "G4", f: 392.00, b: false, kb: "B", kc: "KeyB" }, { n: "G#4", f: 415.30, b: true,  kb: "H", kc: "KeyH" },
    { n: "A4", f: 440.00, b: false, kb: "N", kc: "KeyN" }, { n: "A#4", f: 466.16, b: true,  kb: "J", kc: "KeyJ" },
    { n: "B4", f: 493.88, b: false, kb: "M", kc: "KeyM" },
    { n: "C5", f: 523.25, b: false, kb: "Q", kc: "KeyQ" }, { n: "C#5", f: 554.37, b: true,  kb: "2", kc: "Digit2" },
    { n: "D5", f: 587.33, b: false, kb: "W", kc: "KeyW" }, { n: "D#5", f: 622.25, b: true,  kb: "3", kc: "Digit3" },
    { n: "E5", f: 659.25, b: false, kb: "E", kc: "KeyE" },
    { n: "F5", f: 698.46, b: false, kb: "R", kc: "KeyR" }, { n: "F#5", f: 739.99, b: true,  kb: "5", kc: "Digit5" },
    { n: "G5", f: 783.99, b: false, kb: "T", kc: "KeyT" }, { n: "G#5", f: 830.61, b: true,  kb: "6", kc: "Digit6" },
    { n: "A5", f: 880.00, b: false, kb: "Y", kc: "KeyY" }, { n: "A#5", f: 932.33, b: true,  kb: "7", kc: "Digit7" },
    { n: "B5", f: 987.77, b: false, kb: "U", kc: "KeyU" },
    { n: "C6", f: 1046.50, b: false, kb: "I", kc: "KeyI" }
  ];
  const PIANO_SONGS = [
    // برای الیز (Fur Elise)
    [["E5",190],["D#5",190],["E5",190],["D#5",190],["E5",190],["B4",190],["D5",190],["C5",190],["A4",380],["C4",190],["E4",190],["A4",190],["B4",380],["E4",190],["G#4",190],["B4",190],["C5",420],["E5",190],["D#5",190],["E5",190],["D#5",190],["E5",190],["B4",190],["D5",190],["C5",190],["A4",520]],
    // لالایی آرام (Twinkle Lullaby)
    [["C4",320],["C4",320],["G4",320],["G4",320],["A4",320],["A4",320],["G4",620],["F4",320],["F4",320],["E4",320],["E4",320],["D4",320],["D4",320],["C4",640]],
    // تم شوالیه تاریکی (Dark Knight Arpeggio)
    [["D4",220],["F4",220],["A4",220],["D5",240],["C#5",220],["A4",220],["F4",220],["E4",220],["G4",220],["A#4",220],["D5",280],["A4",240],["F4",240],["D4",580]]
  ];
  let pianoOpen = false, pianoVoice = 0, pianoSustain = true, pianoFlash = 0, pianoSongTimer = 0;
  const pianoKeyEls = {};
  const pianoOverlay = document.getElementById("piano-overlay");
  const pianoNoteLbl = document.getElementById("piano-note-lbl");
  const pianoKeysEl = document.getElementById("piano-keys");
  let pianoPointerDown = false;
  function buildPianoDOM() {
    if (!pianoKeysEl) return;
    pianoKeysEl.innerHTML = "";
    const whites = PIANO_NOTES.filter(k => !k.b);
    let wi = 0;
    for (const note of PIANO_NOTES) {
      if (!note.b) {
        const el = document.createElement("div");
        el.className = "pk-white";
        el.innerHTML = `<span>${note.n}</span><span class="kb">${note.kb}</span>`;
        el.addEventListener("pointerdown", (e) => { e.preventDefault(); pianoPointerDown = true; playPianoNote(note.n); });
        el.addEventListener("pointerenter", () => { if (pianoPointerDown) playPianoNote(note.n); });
        pianoKeysEl.appendChild(el);
        pianoKeyEls[note.n] = el;
        wi++;
      } else {
        const el = document.createElement("div");
        el.className = "pk-black";
        el.textContent = note.kb;
        el.style.left = `calc(${(wi / whites.length) * 100}% - 2.05%)`;
        el.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); pianoPointerDown = true; playPianoNote(note.n); });
        el.addEventListener("pointerenter", (e) => { e.stopPropagation(); if (pianoPointerDown) playPianoNote(note.n); });
        pianoKeysEl.appendChild(el);
        pianoKeyEls[note.n] = el;
      }
    }
    window.addEventListener("pointerup", () => { pianoPointerDown = false; });
  }
  buildPianoDOM();
  function playPianoNote(noteName, durMs = 420) {
    const note = PIANO_NOTES.find(k => k.n === noteName);
    if (!note) return;
    if (!Sound.ctx) Sound.init();
    if (Sound.ctx) {
      if (Sound.ctx.state === "suspended") Sound.ctx.resume();
      const now = Sound.ctx.currentTime;
      const decay = (pianoSustain ? 1.55 : 0.42) * (durMs > 300 ? 1.0 : 0.85);
      const master = Sound.ctx.createGain();
      const filter = Sound.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(pianoVoice === 2 ? 5200 : (pianoVoice === 1 ? 1850 : 3200), now);
      filter.frequency.exponentialRampToValueAtTime(pianoVoice === 2 ? 1800 : 520, now + decay);
      master.gain.setValueAtTime(0.0001, now);
      master.gain.linearRampToValueAtTime(0.22, now + 0.012);
      master.gain.exponentialRampToValueAtTime(0.0008, now + decay);
      filter.connect(master); master.connect(Sound.ctx.destination);
      const partials = pianoVoice === 0
        ? [["triangle", 1.0, 0.72], ["sine", 2.0, 0.24], ["sine", 3.0, 0.09]]
        : (pianoVoice === 1 ? [["sine", 1.0, 0.82], ["triangle", 2.0, 0.16]] : [["sine", 1.0, 0.55], ["sine", 2.0, 0.35], ["triangle", 4.0, 0.15]]);
      for (const [type, mult, amp] of partials) {
        const osc = Sound.ctx.createOscillator();
        const og = Sound.ctx.createGain();
        osc.type = type; osc.frequency.setValueAtTime(note.f * mult, now);
        og.gain.value = amp; osc.connect(og); og.connect(filter);
        osc.start(now); osc.stop(now + decay + 0.06);
      }
    }
    if (pianoNoteLbl) pianoNoteLbl.textContent = `${note.n} · ${note.f.toFixed(1)} Hz`;
    const el = pianoKeyEls[note.n];
    if (el) { el.classList.add("down"); setTimeout(() => el.classList.remove("down"), Math.max(150, durMs * 0.75)); }
    pianoFlash = 1.0;
    // ذرات طلایی و آبی نت موسیقی دقیقاً از روی پیانوی سه‌بعدی داخل ویلا بلند می‌شوند!
    const px = HOUSE.x + HOUSE.pianoX + (Math.random() - 0.5) * 1.4;
    const pz = HOUSE.z + HOUSE.pianoZ + 0.25;
    for (let k = 0; k < 3; k++) {
      spawnParticle(px, HOUSE.y + 1.15, pz, (Math.random() - 0.5) * 0.8, 1.35 + Math.random() * 1.0, (Math.random() - 0.5) * 0.8, k % 2 ? "#facc15" : "#7dd3fc", 0.72, 0.85);
    }
  }
  function stopPianoSong() { if (pianoSongTimer) { clearTimeout(pianoSongTimer); pianoSongTimer = 0; } }
  function playPianoSong(idx) {
    stopPianoSong();
    const seq = PIANO_SONGS[idx];
    if (!seq) return;
    let i = 0;
    const step = () => {
      if (!pianoOpen || i >= seq.length) { pianoSongTimer = 0; return; }
      const [n, ms] = seq[i++];
      playPianoNote(n, ms);
      pianoSongTimer = setTimeout(step, ms);
    };
    step();
  }
  function openPiano() {
    pianoOpen = true;
    setHouseRoom(2); // زوم مستقیم روی پیانوی لاکی مشکی-طلایی کنار حال!
    pianoOverlay.classList.add("open");
  }
  function closePiano() {
    pianoOpen = false;
    stopPianoSong();
    pianoOverlay.classList.remove("open");
  }

  function setCCTV(idx) {
    if (idx >= 0) { if (typeof closePool === "function") closePool(); if (typeof closeBoxing === "function") closeBoxing(); if (typeof closePingPong === "function") closePingPong(); }
    cctvIdx = (idx >= 0 && idx < CCTV_CAMS.length) ? idx : -1;
    const active = cctvIdx >= 0;
    cctvHud.classList.toggle("active", active);
    cctvBtn.classList.toggle("cctv-on", active);
    if (active) {
      if (houseRoom >= 0) setHouseRoom(-1);
      introBanner.classList.add("hidden");
      cctvLabelEl.textContent = CCTV_CAMS[cctvIdx].label;
      Sound.blip(620, 880, 0.09, "square", 0.035);
    } else {
      Sound.blip(520, 320, 0.09, "sine", 0.04);
    }
    document.querySelectorAll(".cctv-cam-btn[data-cam]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.cam) === cctvIdx);
    });
  }
  function cycleCCTV() {
    setCCTV(cctvIdx + 1 >= CCTV_CAMS.length ? -1 : cctvIdx + 1);
  }

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(e.code)) e.preventDefault();
    // وقتی پنل سالن بولینگ VIP یا ابرکشتی باز است
    if (bowlOpen) {
      if (e.code === "Escape") { closeBowl(); return; }
      if (e.code === "ArrowLeft" || e.code === "KeyA") { bowlAimX = clamp(bowlAimX - 10, 152, 308); return; }
      if (e.code === "ArrowRight" || e.code === "KeyD") { bowlAimX = clamp(bowlAimX + 10, 152, 308); return; }
      if (e.code === "Space" || e.code === "Enter") { bowlShoot(); return; }
      return;
    }
    if (bankOpen) {
      if (e.code === "Escape") { closeBank(); return; }
      if (bankTab === "vault") {
        if (e.code === "Backspace") { bankPinVal = bankPinVal.slice(0, -1); bankPinDisp.classList.remove("err", "ok"); refreshBankUI(); return; }
        if (e.code === "Enter") { submitBankPin(); return; }
        if (/^(Digit|Numpad)[0-9]$/.test(e.code) && bankPinVal.length < 4) {
          bankPinVal += e.code.slice(-1); bankPinDisp.classList.remove("err", "ok"); refreshBankUI();
          if (bankPinVal.length === 4) submitBankPin();
        }
      }
      return;
    }
    if (wardrobeOpen) { if (e.code === "Escape") { closeWardrobe(); return; } return; }
    if (pianoOpen) {
      if (e.code === "Escape") { closePiano(); return; }
      const matched = PIANO_NOTES.find(k => k.kc === e.code);
      if (matched && !e.repeat) { e.preventDefault(); playPianoNote(matched.n); return; }
      return;
    }
    if (golfOpen) {
      if (e.code === "Escape") { closeGolf(); return; }
      if (e.code === "Space") { e.preventDefault(); shootGolfBall(); return; }
      if (e.code === "ArrowLeft" || e.code === "KeyA") { golfAngEl.value = clamp(Number(golfAngEl.value) + 3, -38, 38); refreshGolfUI(); return; }
      if (e.code === "ArrowRight" || e.code === "KeyD") { golfAngEl.value = clamp(Number(golfAngEl.value) - 3, -38, 38); refreshGolfUI(); return; }
      return;
    }
    if (golfCartMode && e.code === "Escape") { exitGolfCart(); return; }
    if (golfCartMode && e.code === "KeyH") { Sound.blip(580, 680, 0.14, "triangle", 0.08); setTimeout(() => Sound.blip(580, 680, 0.12, "triangle", 0.07), 150); return; }
    if (cafeShutterPinOpen) {
      if (e.code === "Escape") { closeCafeShutterPin(); return; }
      if (e.code === "Backspace") { cafePinVal = cafePinVal.slice(0, -1); cafePinDisp.classList.remove("err", "ok"); refreshCafeShutterUI(); return; }
      if (e.code === "Enter") { submitCafePin(); return; }
      if (/^(Digit|Numpad)[0-9]$/.test(e.code) && cafePinVal.length < 4) {
        cafePinVal += e.code.slice(-1); cafePinDisp.classList.remove("err", "ok"); refreshCafeShutterUI();
        if (cafePinVal.length === 4) submitCafePin();
      }
      return;
    }
    if (vaultOpen) {
      if (e.code === "Escape") { closeVault(); return; }
      if (e.code === "Enter" && !vaultUnlocked) { startVaultFaceScan(); return; }
      return;
    }
    if (goldOpen) {
      if (e.code === "Escape") { closeGold(); return; }
      if (goldTab === "sec") {
        if (/^Digit[0-9]$/.test(e.code) && goldPinVal.length < 4) {
          goldPinVal += e.code.slice(-1); goldPinDisp.classList.remove("err", "ok"); refreshGoldUI();
          if (goldPinVal.length === 4) submitGoldPin();
          return;
        }
        if (e.code === "Backspace") { goldPinVal = goldPinVal.slice(0, -1); refreshGoldUI(); return; }
        if (e.code === "Enter" || e.code === "NumpadEnter") { submitGoldPin(); return; }
      }
      return;
    }
    if (yachtOpen) {
      if (e.code === "Escape") { closeYacht(); return; }
      return;
    }
    // وقتی صفحه‌کلید رمز کرکره باز است، فقط ورودی رمز و Enter/Backspace/Escape پذیرفته شود
    if (shutterPinOpen) {
      if (e.code === "Escape") { closeShutterPin(); return; }
      if (e.code === "Backspace") {
        e.preventDefault();
        shutterPinVal = shutterPinVal.slice(0, -1);
        shutterPinDisplay.classList.remove("err", "ok");
        renderShutterPin();
        return;
      }
      if (e.code === "Enter" || e.code === "NumpadEnter") { submitShutterPin(); return; }
      const dm = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (dm && shutterPinVal.length < 4) {
        shutterPinVal += dm[1];
        shutterPinDisplay.classList.remove("err", "ok");
        renderShutterPin();
        Sound.blip(680, 740, 0.04, "sine", 0.03);
        if (shutterPinVal.length === 4) submitShutterPin();
      }
      return;
    }
    // وقتی پنل کارت رمزی در ویلا باز است، فقط ورودی رمز و Enter/Backspace/Escape پذیرفته شود
    if (houseDoorModalOpen) {
      if (e.code === "Escape") { closeHouseDoorModal(); return; }
      if (e.code === "Backspace") {
        e.preventDefault();
        hdPinVal = hdPinVal.slice(0, -1);
        hdPinDisplay.classList.remove("err", "ok");
        renderHdPin();
        return;
      }
      if (e.code === "Enter" || e.code === "NumpadEnter") { submitHouseCardPin(); return; }
      const dm = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
      if (dm && hdPinVal.length < 4 && cardLockoutTimer <= 0 && cardSwiped) {
        hdPinVal += dm[1];
        hdPinDisplay.classList.remove("err", "ok");
        renderHdPin();
        Sound.blip(680, 740, 0.04, "sine", 0.03);
        if (hdPinVal.length === 4) submitHouseCardPin();
      }
      return;
    }
    if (e.code === "Digit1") { setCCTV(-1); setHouseRoom(-1); switchCar(0); return; }
    if (e.code === "Digit2") { setCCTV(-1); setHouseRoom(-1); switchCar(1); return; }
    if (e.code === "Digit3") { setCCTV(-1); setHouseRoom(-1); switchCar(2); return; }
    if (e.code === "Digit4") { setCCTV(-1); setHouseRoom(-1); switchCar(3); return; }
    if (e.code === "Digit5") { setCCTV(-1); setHouseRoom(-1); switchCar(4); return; }
    if (e.code === "Digit6") { setCCTV(-1); setHouseRoom(-1); switchCar(5); return; }
    if (e.code === "KeyV" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { setHouseRoom(houseRoom >= 0 ? -1 : 0); return; }
    if (e.code === "KeyC" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { cycleCCTV(); return; }
    if (e.code === "KeyP" && !modalOpen && !tuneOpen && !cafeOpen) { if (posOpen) closePOS(); else openPOS(); return; }
    if (e.code === "KeyT" && !modalOpen && !posOpen && !cafeOpen) { if (tuneOpen) closeTuning(); else openTuning(); return; }
    if (e.code === "KeyB" && !modalOpen && !posOpen && !tuneOpen) { if (cafeOpen) closeCafe(); else openCafe(); return; }
    if (e.code === "KeyG" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { toggleWalk(); return; }
    if (e.code === "KeyM" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { toggleCockpit(); return; }
    if (e.code === "KeyU" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { cycleWeather(); return; }
    if (e.code === "KeyO" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { toggleParkingShutter(); return; }
    if (e.code === "KeyJ" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen && !shutterPinOpen) { if (houseDoorModalOpen) closeHouseDoorModal(); else openHouseDoorModal(); return; }
    if (e.code === "KeyN" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen && !shutterPinOpen) { cycleGamingRgb(); return; }
    if (e.code === "KeyI" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen && !shutterPinOpen && !houseDoorModalOpen) { if (bowlOpen) closeBowl(); else openBowl(); return; }
    if (e.code === "KeyK" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen && !shutterPinOpen && !houseDoorModalOpen) { if (yachtOpen) closeYacht(); else openYacht(); return; }
    if (e.code === "KeyL" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { lightMode = (lightMode + 1) % 3; Sound.blip(520, 620, 0.06, "sine", 0.04); return; }
    if (e.code === "KeyX" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { hazards = !hazards; if (hazards) sigLeft = sigRight = false; Sound.blip(400, 440, 0.06, "square", 0.03); return; }
    if (e.code === "KeyQ" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { sigLeft = !sigLeft; if (sigLeft) { sigRight = false; hazards = false; } Sound.blip(420, 460, 0.05, "square", 0.03); return; }
    if (e.code === "KeyZ" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { sigRight = !sigRight; if (sigRight) { sigLeft = false; hazards = false; } Sound.blip(420, 460, 0.05, "square", 0.03); return; }
    if (e.code === "KeyF" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) { useSpareFuelCan(); return; }
    if (e.code === "KeyE" && !modalOpen && !posOpen && !tuneOpen && !cafeOpen) {
      if (swapMode === "gold") { openGold(); return; }
      if (swapMode === "bank") { openBank("atm"); return; }
      if (swapMode === "golf") { openGolf(); return; }
      if (swapMode === "golf-cart") { enterGolfCart(); return; }
      if (swapMode === "wardrobe") { openWardrobe(); return; }
      if (swapMode === "piano") { openPiano(); return; }
      if (swapMode === "bowl") { openBowl(); return; }
      if (swapMode === "yacht-bed") { openYacht("bed"); return; }
      if (swapMode === "yacht-vault") { openYacht("vault"); return; }
      if (swapMode === "cafe") { openCafe(); return; }
      if (swapMode === "houseDoor") { openHouseDoorModal(); return; }
      if (nearbyCarIdx !== -1) {
        if (walkMode) { walkMode = false; walkBtn.classList.remove("on"); }
        setCCTV(-1); setHouseRoom(-1); switchCar(nearbyCarIdx); return;
      }
    }
    if (e.code === "KeyR" && !posOpen && !tuneOpen && !cafeOpen) { setCCTV(-1); setHouseRoom(-1); resetWorld(); return; }
    if (e.code === "KeyH" && !posOpen && !tuneOpen && !cafeOpen) {
      if (yachtDriveMode) { blastYachtHorn(); return; }
      Sound.honk(); car.honkTimer = 0.25; return;
    }
    if (e.code === "Enter") {
      if (!introBanner.classList.contains("hidden")) startExperience();
      else if (posOpen) payPOS();
      else if (activeZone && !modalOpen) openModal(activeZone);
      else if (modalOpen) closeModal();
      return;
    }
    if (e.code === "Escape") {
      if (yachtDriveMode) { setYachtDrive(false); return; }
      if (posOpen) { closePOS(); return; }
      if (tuneOpen) { closeTuning(); return; }
      if (cafeOpen) { closeCafe(); return; }
      if (houseRoom >= 0) { setHouseRoom(-1); return; }
      if (cctvIdx >= 0) { setCCTV(-1); return; }
      if (cockpitMode) { toggleCockpit(); return; }
      if (modalOpen) { closeModal(); return; }
    }
    if (droneCamOn && droneKeyMap[e.code]) { e.preventDefault(); droneKeys[droneKeyMap[e.code]] = true; return; }
    if (keyMap[e.code]) {
      if (boxingOpen && e.code === "Space") { e.preventDefault(); doBoxingPunch("jab"); return; }
      if (ppOpen && e.code === "Space") { e.preventDefault(); doPpShot(ppLastShot); return; }
      if (e.code === "Space" && !keys.jump && car.onGround && !modalOpen && !posOpen && !tuneOpen && !cafeOpen && !walkMode) {
        car.vy = car.def.jumpVy; car.onGround = false; car.squash = 1.22;
        Sound.blip(180, 410, 0.17, "sine", 0.09);
      }
      keys[keyMap[e.code]] = true;
    }
  });
  window.addEventListener("keyup", (e) => {
    if (droneKeyMap[e.code]) droneKeys[droneKeyMap[e.code]] = false;
    if (keyMap[e.code]) keys[keyMap[e.code]] = false;
  });

  document.querySelectorAll(".car-tab").forEach((tab) => {
    tab.addEventListener("click", () => { setCCTV(-1); setHouseRoom(-1); switchCar(Number(tab.dataset.car)); });
  });
  swapBtn.addEventListener("click", () => {
    if (swapMode === "gas") { teleportTo("gas"); return; }
    if (swapMode === "pos") { openPOS(); return; }
    if (swapMode === "tune") { openTuning(); return; }
    if (swapMode === "cafe") { openCafe(); return; }
    if (swapMode === "gold") { openGold(); return; }
    if (swapMode === "bank") { openBank("atm"); return; }
    if (swapMode === "golf") { openGolf(); return; }
    if (swapMode === "golf-cart") { enterGolfCart(); return; }
    if (swapMode === "wardrobe") { openWardrobe(); return; }
    if (swapMode === "piano") { openPiano(); return; }
    if (swapMode === "bowl") { openBowl(); return; }
    if (swapMode === "yacht-bed") { openYacht("bed"); return; }
    if (swapMode === "yacht-vault") { openYacht("vault"); return; }
    if (swapMode === "houseDoor") { openHouseDoorModal(); return; }
    if (swapMode === "can") { useSpareFuelCan(); return; }
    if (nearbyCarIdx !== -1) {
      if (walkMode) { walkMode = false; walkBtn.classList.remove("on"); }
      setCCTV(-1); setHouseRoom(-1); switchCar(nearbyCarIdx);
    }
  });
  walkBtn.addEventListener("click", toggleWalk);
  cockpitBtn.addEventListener("click", toggleCockpit);
  document.getElementById("cockpit-exit").addEventListener("click", toggleCockpit);
  weatherBtn.addEventListener("click", cycleWeather);
  shutterBtn.addEventListener("click", toggleParkingShutter);
  document.getElementById("shutter-pin-close").addEventListener("click", closeShutterPin);
  shutterOverlay.addEventListener("click", (e) => { if (e.target === shutterOverlay) closeShutterPin(); });
  shutterAlarmStopBtn.addEventListener("click", stopShutterAlarm);
  document.getElementById("shutter-pin-del").addEventListener("click", () => {
    shutterPinVal = shutterPinVal.slice(0, -1);
    shutterPinDisplay.classList.remove("err", "ok");
    renderShutterPin();
    Sound.blip(320, 260, 0.04, "sine", 0.03);
  });
  document.getElementById("shutter-pin-ok").addEventListener("click", submitShutterPin);
  document.querySelectorAll("#shutter-overlay .pin-key[data-digit]").forEach((b) => {
    b.addEventListener("click", () => {
      if (shutterPinVal.length >= 4) return;
      shutterPinVal += b.dataset.digit;
      shutterPinDisplay.classList.remove("err", "ok");
      renderShutterPin();
      Sound.blip(680, 740, 0.04, "sine", 0.03);
      if (shutterPinVal.length === 4) submitShutterPin();
    });
  });
  canBtn.addEventListener("click", useSpareFuelCan);
  document.getElementById("tune-close").addEventListener("click", closeTuning);
  tuneOverlay.addEventListener("click", (e) => { if (e.target === tuneOverlay) closeTuning(); });
  document.querySelectorAll("#tune-susp .svc-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const lift = Number(b.dataset.lift);
      if (Math.abs(car.suspLift - lift) > 0.02 && lift !== 0) {
        if (wallet < 30000) { tuneMsg.textContent = "موجودی کافی نیست!"; return; }
        wallet -= 30000;
      }
      car.suspLift = lift;
      Sound.blip(320, 480, 0.1, "sine", 0.05);
      tuneMsg.textContent = "ارتفاع تعلیق تنظیم شد ✓";
      buildTuneUI(); updateHUD();
    });
  });
  tuneTurboBtn.addEventListener("click", () => {
    if (car.turboUpgraded) return;
    if (wallet < 60000) { tuneMsg.textContent = "موجودی کافی نیست!"; return; }
    wallet -= 60000; car.turboUpgraded = true;
    Sound.blip(340, 880, 0.18, "sawtooth", 0.06);
    tuneMsg.textContent = "توربوی مسابقه‌ای نصب شد (+۲۲٪ شتاب و سرعت) 🚀";
    buildTuneUI(); updateHUD();
  });
  document.getElementById("cafe-close").addEventListener("click", closeCafe);
  cafeOverlay.addEventListener("click", (e) => { if (e.target === cafeOverlay) closeCafe(); });
  document.getElementById("buy-can").addEventListener("click", () => {
    if (wallet < 40000) { cafeMsg.textContent = "موجودی کافی نیست! از منوی P شارژ کن"; return; }
    wallet -= 40000; fuelCans++;
    Sound.blip(480, 740, 0.1, "triangle", 0.06);
    cafeMsg.textContent = "یک گالن بنزین یدک خریداری شد ✓ (کلید F)";
    refreshCafeUI(); updateHUD();
  });
  document.getElementById("buy-nitro").addEventListener("click", () => {
    if (wallet < 35000) { cafeMsg.textContent = "موجودی کافی نیست!"; return; }
    wallet -= 35000; nitroCharges++;
    Sound.blip(520, 860, 0.12, "sawtooth", 0.05);
    cafeMsg.textContent = "یک کپسول نیترو اضافه شد ✓ (هنگام Shift قوی‌تر!)";
    refreshCafeUI(); updateHUD();
  });
  document.getElementById("buy-coffee").addEventListener("click", () => {
    if (wallet < 15000) { cafeMsg.textContent = "موجودی کافی نیست!"; return; }
    wallet -= 15000;
    Sound.blip(420, 680, 0.12, "triangle", 0.055);
    cafeMsg.textContent = "فاکتور بسته پیچ و مهره استیل ثبت شد ✓";
    const tr = document.getElementById("cafe-tray");
    tr.textContent = "🧾 فاکتور بازرگانی محسن جعفری: 🔩 بسته پیچ و مهره استیل M6–M12 تحویل شد!";
    tr.classList.add("show");
    refreshCafeUI(); updateHUD();
  });
  document.getElementById("buy-latte").addEventListener("click", () => {
    if (wallet < 22000) { cafeMsg.textContent = "موجودی کافی نیست!"; return; }
    wallet -= 22000;
    Sound.blip(460, 740, 0.14, "triangle", 0.055);
    cafeMsg.textContent = "فاکتور کیت مهره قفلی خودرو ثبت شد ✓";
    const tr = document.getElementById("cafe-tray");
    tr.textContent = "🧾 فاکتور بازرگانی محسن جعفری: ⚙️ کیت مهره قفلی آفرود تحویل شد!";
    tr.classList.add("show");
    refreshCafeUI(); updateHUD();
  });
  document.getElementById("buy-cake").addEventListener("click", () => {
    if (wallet < 28000) { cafeMsg.textContent = "موجودی کافی نیست!"; return; }
    wallet -= 28000;
    Sound.blip(500, 820, 0.14, "triangle", 0.06);
    cafeMsg.textContent = "فاکتور جعبه بکس حرفه‌ای ثبت شد ✓";
    const tr = document.getElementById("cafe-tray");
    tr.textContent = "🧾 فاکتور بازرگانی محسن جعفری: 🔧 جعبه بکس کروم‌وانادیوم آماده تحویل!";
    tr.classList.add("show");
    refreshCafeUI(); updateHUD();
  });
  cafeInBtn.addEventListener("click", () => { if (cafeOpen) closeCafe(); else openCafe(); });
  cafeShutterBtn.addEventListener("click", toggleCafeShutter);
  cafeModalShutterBtn.addEventListener("click", toggleCafeShutter);
  document.getElementById("cafe-shutter-close").addEventListener("click", closeCafeShutterPin);
  cafeShutterOverlay.addEventListener("click", (e) => { if (e.target === cafeShutterOverlay) closeCafeShutterPin(); });
  document.querySelectorAll("#cafe-pin-grid .pin-key[data-cdigit]").forEach((b) => {
    b.addEventListener("click", () => {
      if (cafePinVal.length >= 4) return;
      cafePinVal += b.dataset.cdigit;
      cafePinDisp.classList.remove("err", "ok");
      refreshCafeShutterUI();
      Sound.blip(660, 750, 0.04, "sine", 0.03);
      if (cafePinVal.length === 4) submitCafePin();
    });
  });
  document.getElementById("cafe-pin-del").addEventListener("click", () => {
    cafePinVal = cafePinVal.slice(0, -1); cafePinDisp.classList.remove("err", "ok"); refreshCafeShutterUI();
  });
  document.getElementById("cafe-pin-ok").addEventListener("click", submitCafePin);
  cafeAlarmStopBtn.addEventListener("click", () => {
    stopCafeAlarm();
    cafePinMsg.textContent = "🔕 آژیر کرکره بازرگانی قطع شد.";
    cafePinMsg.style.color = "#cbd5e1";
  });
  bowlBtn.addEventListener("click", () => { if (bowlOpen) closeBowl(); else openBowl(); });
  bowlShutterBtn.addEventListener("click", toggleBowlShutter);
  goldBtn.addEventListener("click", () => { if (goldOpen) closeGold(); else openGold(); });
  bankBtn.addEventListener("click", () => { if (bankOpen) closeBank(); else openBank("atm"); });
  document.getElementById("bank-close").addEventListener("click", closeBank);
  bankOverlay.addEventListener("click", (e) => { if (e.target === bankOverlay) closeBank(); });
  document.querySelectorAll("#bank-overlay .arc-tab[data-bank]").forEach((b) => {
    b.addEventListener("click", () => {
      bankTab = b.dataset.bank;
      document.querySelectorAll("#bank-overlay .arc-tab[data-bank]").forEach((t) => t.classList.toggle("active", t === b));
      bankMsgEl.textContent = ""; refreshBankUI();
    });
  });
  document.getElementById("atm-pick-1").addEventListener("click", () => { bankAtmId = 1; Sound.blip(580, 720, 0.06, "sine", 0.04); refreshBankUI(); });
  document.getElementById("atm-pick-2").addEventListener("click", () => { bankAtmId = 2; Sound.blip(580, 720, 0.06, "sine", 0.04); refreshBankUI(); });
  document.getElementById("atm-w-50").addEventListener("click", () => atmDo("w", 50000));
  document.getElementById("atm-d-50").addEventListener("click", () => atmDo("d", 50000));
  document.getElementById("atm-w-100").addEventListener("click", () => atmDo("w", 100000));
  document.getElementById("atm-d-100").addEventListener("click", () => atmDo("d", 100000));
  document.getElementById("atm-w-250").addEventListener("click", () => atmDo("w", 250000));
  document.getElementById("atm-d-250").addEventListener("click", () => atmDo("d", 250000));
  document.querySelectorAll("#bank-pin-grid .pin-key[data-bdigit]").forEach((b) => {
    b.addEventListener("click", () => {
      if (bankPinVal.length >= 4) return;
      bankPinVal += b.dataset.bdigit; bankPinDisp.classList.remove("err", "ok"); refreshBankUI();
      Sound.blip(680, 760, 0.04, "sine", 0.03);
      if (bankPinVal.length === 4) submitBankPin();
    });
  });
  document.getElementById("bank-pin-del").addEventListener("click", () => { bankPinVal = bankPinVal.slice(0, -1); bankPinDisp.classList.remove("err", "ok"); refreshBankUI(); });
  document.getElementById("bank-pin-ok").addEventListener("click", submitBankPin);
  bankLaserBtn.addEventListener("click", () => {
    if (!bankVaultUnlocked) { bankMsgEl.textContent = "🔒 ابتدا درب خزانه بانک را با رمز باز کنید!"; bankMsgEl.style.color = "#fde047"; return; }
    bankLasersOn = !bankLasersOn; Sound.blip(480, 620, 0.08, "square", 0.04); refreshBankUI();
  });
  document.getElementById("bank-lock-btn").addEventListener("click", () => {
    bankVaultUnlocked = false; bankLasersOn = true; bankPinVal = ""; bankWrongCount = 0; stopBankAlarm();
    bankMsgEl.textContent = "🔒 درب دایره‌ای خزانه بسته و لیزرها فعال شدند."; bankMsgEl.style.color = "#cbd5e1"; refreshBankUI();
  });
  bankAlarmStopBtn.addEventListener("click", () => { stopBankAlarm(); bankMsgEl.textContent = "🔕 آژیر بانک قطع شد."; bankMsgEl.style.color = "#cbd5e1"; });
  document.getElementById("bank-interest-btn").addEventListener("click", () => {
    if (!bankVaultUnlocked) { bankMsgEl.textContent = "⚠️ ابتدا رمز خزانه دایره‌ای بانک را بزنید!"; bankMsgEl.style.color = "#fde047"; return; }
    if (bankInterestCd > 0) { bankMsgEl.textContent = `⏳ سود بعدی تا ${Math.ceil(bankInterestCd)} ثانیه دیگر آماده می‌شود.`; bankMsgEl.style.color = "#cbd5e1"; return; }
    bankBalance += 100000; bankInterestCd = 20;
    bankMsgEl.textContent = "🪙 ۱۰۰,۰۰۰ ت سود خزانه به حساب بانکی اضافه شد!"; bankMsgEl.style.color = "#86efac";
    Sound.blip(560, 1020, 0.18, "triangle", 0.07); refreshBankUI();
  });
  document.getElementById("bank-dep-all").addEventListener("click", () => {
    if (wallet <= 0) { bankMsgEl.textContent = "کیف پول خالی است!"; bankMsgEl.style.color = "#fde047"; return; }
    const amt = wallet; wallet = 0; bankBalance += amt;
    bankMsgEl.textContent = `💰 تمام ${fmtToman(amt)} به حساب بانکی منتقل شد.`; bankMsgEl.style.color = "#86efac";
    Sound.blip(500, 880, 0.14, "sine", 0.06); refreshBankUI();
  });
  document.getElementById("bank-vip-bonus").addEventListener("click", () => {
    bankBalance += 500000;
    bankMsgEl.textContent = "🎁 ۵۰۰,۰۰۰ ت اعتبار ویژه VIP به حساب بانکی افزوده شد!"; bankMsgEl.style.color = "#fde047";
    Sound.blip(600, 1080, 0.2, "triangle", 0.07); refreshBankUI();
  });
  golfBtn.addEventListener("click", () => { if (golfOpen) closeGolf(); else openGolf(); });
  document.getElementById("golf-close").addEventListener("click", closeGolf);
  golfOverlay.addEventListener("click", (e) => { if (e.target === golfOverlay) closeGolf(); });
  for (let i = 0; i < 3; i++) {
    document.getElementById("golf-club-" + i).addEventListener("click", () => { golfClub = i; refreshGolfUI(); });
  }
  golfAngEl.addEventListener("input", refreshGolfUI);
  golfPwrEl.addEventListener("input", refreshGolfUI);
  document.getElementById("golf-shoot-btn").addEventListener("click", shootGolfBall);
  document.getElementById("golf-cart-btn").addEventListener("click", enterGolfCart);
  document.getElementById("golf-reset-btn").addEventListener("click", () => resetGolfBall(golfHoleIdx));
  document.getElementById("golf-next-btn").addEventListener("click", () => resetGolfBall(golfHoleIdx + 1));
  document.getElementById("gc-play-btn").addEventListener("click", openGolf);
  document.getElementById("gc-horn-btn").addEventListener("click", () => {
    Sound.blip(580, 680, 0.14, "triangle", 0.08);
    setTimeout(() => Sound.blip(580, 680, 0.12, "triangle", 0.07), 150);
  });
  document.getElementById("gc-exit-btn").addEventListener("click", exitGolfCart);
  wdBtn.addEventListener("click", () => { if (wardrobeOpen) closeWardrobe(); else openWardrobe(); });
  const cbBtn = document.getElementById("btn-cb1300");
  const cbBar = document.getElementById("cb1300-bar");
  const cbWheelieBtn = document.getElementById("cb-wheelie-btn");
  function setCBLivery(key) {
    if (!CB_LIVERIES[key]) return;
    cbLivery = key;
    const bikeDef = CAR_DEFS[5];
    if (bikeDef && bikeDef.isBike) bikeDef.bodyMesh = cb1300BodyMeshes[key];
    document.querySelectorAll(".cb-col-btn").forEach(btn => {
      const on = btn.dataset.livery === key;
      btn.style.borderColor = on ? "#fde047" : "rgba(250,204,21,0.35)";
      btn.style.boxShadow = on ? "0 0 10px rgba(250,204,21,0.65)" : "none";
    });
    Sound.blip(460, 740, 0.12, "triangle", 0.06);
  }
  document.querySelectorAll(".cb-col-btn").forEach(btn => {
    btn.addEventListener("click", () => setCBLivery(btn.dataset.livery));
  });
  if (cbWheelieBtn) {
    const startW = () => { cbWheelieBtnHeld = true; if (activeIdx !== 5) switchCar(5); };
    const stopW = () => { cbWheelieBtnHeld = false; };
    cbWheelieBtn.addEventListener("pointerdown", startW);
    cbWheelieBtn.addEventListener("pointerup", stopW);
    cbWheelieBtn.addEventListener("pointerleave", stopW);
    cbWheelieBtn.addEventListener("pointercancel", stopW);
  }
  if (cbBtn) {
    cbBtn.addEventListener("click", () => {
      setCCTV(-1); setHouseRoom(-1);
      walkMode = false; cockpitMode = false;
      cockpitHud.classList.remove("active");
      walkBtn.classList.remove("on"); cockpitBtn.classList.remove("on");
      switchCar(5);
      // دوربین هوشمند نمایشگاه VIP زاویه ۳/۴ دقیق و بی‌مانع می‌گیرد
      camYawOffset = 0.0; camPitchOffset = 0.0; camZoom = 1.0;
      camPos[0] = BIKE_SHOP.x - 3.1; camPos[1] = BIKE_SHOP.y + 1.95; camPos[2] = BIKE_SHOP.z + 2.8;
      camTarget[0] = BIKE_SHOP.x; camTarget[1] = BIKE_SHOP.y + 0.82; camTarget[2] = BIKE_SHOP.z;
      introBanner.classList.add("hidden");
      if (cbBar) cbBar.style.display = "flex";
      Sound.blip(420, 820, 0.18, "sawtooth", 0.06);
    });
  }
  // ---- کنترل‌های تعاملی استخر و رختکن VIP + باشگاه بوکس VIP ----
  const toFaNum = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  let clubToastTimer = 0;
  function showClubToast(msg, ms = 2400) {
    let el = document.getElementById("club-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "club-toast";
      el.style.cssText = "position:fixed;top:72px;left:50%;transform:translateX(-50%);z-index:40;background:rgba(10,16,28,0.92);color:#fef08a;border:1.5px solid rgba(250,204,21,0.6);padding:7px 16px;border-radius:999px;font-size:13px;font-weight:800;backdrop-filter:blur(8px);box-shadow:0 8px 24px rgba(0,0,0,0.45);transition:opacity 0.25s;pointer-events:none;white-space:nowrap;";
      document.body.appendChild(el);
    }
    el.textContent = msg; el.style.opacity = "1";
    clearTimeout(clubToastTimer);
    clubToastTimer = setTimeout(() => { if (el) el.style.opacity = "0"; }, ms);
  }
  function spawnClubBurst(x, y, z, count, colorHex, spd) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.4 + Math.random() * 0.8) * spd;
      spawnParticle(x, y, z, Math.cos(a) * v, 1.5 + Math.random() * spd * 0.9, Math.sin(a) * v, colorHex, 0.55 + Math.random() * 0.35, 0.14);
    }
  }
  const poolBar = document.getElementById("pool-bar");
  const poolCardPanel = document.getElementById("pool-card-panel");
  const pcCardVisual = document.getElementById("pc-card-visual");
  const pcTierLabel = document.getElementById("pc-tier-label");
  const pcLockerNum = document.getElementById("pc-locker-num");
  const pcStatusLine = document.getElementById("pc-status-line");
  const pcToggleLockerBtn = document.getElementById("pc-toggle-locker-btn");
  const bxBar = document.getElementById("boxing-bar");
  const bxStatEl = document.getElementById("bx-stat");

  const CARD_TIERS = {
    silver: { label: "کارت نقره‌ای VIP", bg: "linear-gradient(135deg,#334155 0%,#0f172a 55%,#475569 100%)", border: "rgba(203,213,225,0.85)", accent: "#e2e8f0" },
    gold:   { label: "کارت طلایی رویال", bg: "linear-gradient(135deg,#1e293b 0%,#0f172a 48%,#78350f 100%)", border: "rgba(250,204,21,0.85)", accent: "#fef08a" },
    black:  { label: "کارت بلک اکسکلسیو", bg: "linear-gradient(135deg,#020617 0%,#0f172a 55%,#0e7490 100%)", border: "rgba(34,211,238,0.88)", accent: "#67e8f9" },
  };
  function refreshPoolCardUI() {
    if (!poolCardPanel) return;
    const t = CARD_TIERS[poolCardTier] || CARD_TIERS.gold;
    if (pcCardVisual) { pcCardVisual.style.background = t.bg; pcCardVisual.style.borderColor = t.border; }
    if (pcTierLabel) { pcTierLabel.textContent = t.label; pcTierLabel.style.color = t.accent; }
    const lNum = String(poolCardLocker + 1).padStart(2, "0");
    if (pcLockerNum) pcLockerNum.textContent = "#" + toFaNum(lNum);
    const lOpen = poolLockerOpen[poolCardLocker];
    if (pcStatusLine) {
      if (poolCardScanned) {
        pcStatusLine.textContent = lOpen ? `✅ درب باز · کمد #${toFaNum(lNum)} باز است` : `✅ درب رختکن باز · کمد #${toFaNum(lNum)} قفل است`;
        pcStatusLine.style.color = "#86efac";
      } else {
        pcStatusLine.textContent = "🔒 درب رختکن قفل است — کارت را اسکن کنید";
        pcStatusLine.style.color = "#fca5a5";
      }
    }
    if (pcToggleLockerBtn) pcToggleLockerBtn.textContent = (lOpen ? "🔒 قفل‌کردن کمد #" : "🔓 تپ کارت روی کمد #") + toFaNum(lNum);
    document.querySelectorAll(".pc-lock-btn").forEach((b) => {
      const i = Number(b.dataset.lck);
      const isMine = (i === poolCardLocker);
      b.style.border = isMine ? "1.5px solid #22d3ee" : (poolLockerOpen[i] ? "1px solid #4ade80" : "1px solid rgba(255,255,255,0.22)");
      b.style.background = isMine ? "rgba(8,145,178,0.62)" : (poolLockerOpen[i] ? "rgba(21,128,61,0.52)" : "rgba(30,41,59,0.85)");
      b.style.color = isMine ? "#fef08a" : "#e2e8f0";
    });
    document.querySelectorAll(".pc-tier-btn").forEach((b) => {
      const on = b.dataset.tier === poolCardTier;
      b.style.borderWidth = on ? "1.5px" : "1px";
      b.style.boxShadow = on ? "0 0 10px rgba(250,204,21,0.35)" : "none";
    });
  }
  function updateBxStat() {
    if (!bxStatEl) return;
    const sec = Math.max(0, Math.ceil(bxTimer));
    const mm = String(Math.floor(sec / 60)).padStart(2, "0"), ss = String(sec % 60).padStart(2, "0");
    bxStatEl.textContent = `کمبو: ${toFaNum(bxCombo)} · قدرت: ${toFaNum(bxPower)} kg · راند ${toFaNum(bxRound)} (${toFaNum(mm)}:${toFaNum(ss)})`;
  }
  function closePool() { poolOpen = false; poolCardPanelOpen = false; if (poolBar) poolBar.style.display = "none"; if (poolCardPanel) poolCardPanel.style.display = "none"; }
  function closeBoxing() { boxingOpen = false; bxTimerRun = false; if (bxBar) bxBar.style.display = "none"; }
  function openPoolClub(view = "deck") {
    setCCTV(-1); setHouseRoom(-1); closeWardrobe(); closeBoxing(); if (typeof closePingPong === "function") closePingPong();
    poolOpen = true; poolView = view;
    walkMode = true; cockpitMode = false;
    cockpitHud.classList.remove("active");
    walkBtn.classList.add("on"); cockpitBtn.classList.remove("on");
    camYawOffset = 0.0; camPitchOffset = 0.0;
    if (view === "locker") {
      player.x = POOL_CLUB.x - 11.4; player.z = POOL_CLUB.z + 1.8; player.heading = -Math.PI * 0.68;
      camPos[0] = POOL_CLUB.x - 6.0; camPos[1] = POOL_CLUB.y + 3.05; camPos[2] = POOL_CLUB.z + 5.8;
      camTarget[0] = POOL_CLUB.x - 12.6; camTarget[1] = POOL_CLUB.y + 1.42; camTarget[2] = POOL_CLUB.z - 2.6;
      poolCardPanelOpen = true;
    } else if (view === "swim") {
      player.x = POOL_CLUB.x + 6.8; player.z = POOL_CLUB.z - 1.5; player.heading = -Math.PI * 0.5;
      camPos[0] = POOL_CLUB.x + 16.5; camPos[1] = POOL_CLUB.y + 5.4; camPos[2] = POOL_CLUB.z + 0.8;
      camTarget[0] = POOL_CLUB.x + 1.5; camTarget[1] = POOL_CLUB.y + 0.9; camTarget[2] = POOL_CLUB.z - 1.5;
      Sound.splash();
      spawnClubBurst(player.x, POOL_CLUB.deckY + 0.15, player.z, 18, "#67e8f9", 3.2);
      showClubToast("🏊 داخل آب فیروزه‌ای استخر VIP هستی — با WASD شنا کن!", 2600);
    } else {
      player.x = POOL_CLUB.x - 2.0; player.z = POOL_CLUB.z + 5.4; player.heading = Math.PI * 0.85;
      camPos[0] = POOL_CLUB.x + 19.2; camPos[1] = POOL_CLUB.y + 11.2; camPos[2] = POOL_CLUB.z + 18.8;
      camTarget[0] = POOL_CLUB.x - 1.2; camTarget[1] = POOL_CLUB.y + 1.2; camTarget[2] = POOL_CLUB.z - 1.6;
    }
    player.y = view === "swim" ? POOL_CLUB.y - 0.56 : POOL_CLUB.deckY;
    introBanner.classList.add("hidden");
    if (poolBar) poolBar.style.display = "flex";
    if (poolCardPanel) poolCardPanel.style.display = poolCardPanelOpen ? "block" : "none";
    refreshPoolCardUI();
    Sound.blip(480, 760, 0.14, "sine", 0.05);
  }
  function openBoxingClub() {
    setCCTV(-1); setHouseRoom(-1); closeWardrobe(); closePool(); if (typeof closePingPong === "function") closePingPong();
    boxingOpen = true; boxingMode = "bag"; bxTimerRun = true;
    walkMode = true; cockpitMode = false;
    cockpitHud.classList.remove("active");
    walkBtn.classList.add("on"); cockpitBtn.classList.remove("on");
    camYawOffset = 0.0; camPitchOffset = 0.0;
    player.x = BOXING_CLUB.x + 5.6; player.z = BOXING_CLUB.z - 0.8; player.y = BOXING_CLUB.deckY; player.heading = Math.PI * 0.5;
    camPos[0] = BOXING_CLUB.x + 9.2; camPos[1] = BOXING_CLUB.y + 4.15; camPos[2] = BOXING_CLUB.z + 8.4;
    camTarget[0] = BOXING_CLUB.x + 0.4; camTarget[1] = BOXING_CLUB.y + 1.95; camTarget[2] = BOXING_CLUB.z - 1.4;
    introBanner.classList.add("hidden");
    if (bxBar) bxBar.style.display = "flex";
    Sound.bell(); updateBxStat();
    showClubToast("🥊 به باشگاه بوکس دلباز VIP خوش اومدی! Space یا دکمه‌های ضربه رو بزن!", 2800);
  }
  function doBoxingPunch(kind) {
    if (!boxingOpen) openBoxingClub();
    const pwrMap = { jab: 240, cross: 410, upper: 520 };
    bxPower = Math.round((pwrMap[kind] || 280) + Math.random() * 140);
    bxCombo++; bxBest = Math.max(bxBest, bxCombo); bxGlovePunch = 1.0;
    const kick = kind === "upper" ? 6.4 : (kind === "cross" ? 5.2 : 3.6);
    if (boxingMode === "bag") {
      bxBagVel[1] += kick; bxBagVel[0] += kick * 0.35; bxSpeedVel += kick * 1.6;
      spawnClubBurst(BOXING_CLUB.x + 7.1, BOXING_CLUB.y + 2.45, BOXING_CLUB.z - 0.8, 10, "#facc15", 3.0);
    } else {
      bxDummyVel += kick * 0.9; bxDummyHit = 1.0;
      spawnClubBurst(BOXING_CLUB.x - 2.6, BOXING_CLUB.y + 2.55, BOXING_CLUB.z - 0.8, 12, "#ef4444", 3.3);
    }
    camShake = Math.max(camShake, kind === "upper" ? 0.22 : 0.12);
    Sound.punch(kind === "upper" ? 1.35 : (kind === "cross" ? 1.15 : 0.9));
    if (bxCombo % 5 === 0) {
      const reward = bxCombo >= 15 ? 15000 : 5000;
      bankBalance += reward;
      if (typeof refreshBankUI === "function") refreshBankUI();
      showClubToast(`🏆 کمبوی ${toFaNum(bxCombo)} ضربه! +${fmtToman(reward)} جایزه بوکس VIP!`, 2400);
      Sound.bell();
    }
    updateBxStat();
  }
  const poolBtnEl = document.getElementById("btn-pool");
  if (poolBtnEl) poolBtnEl.addEventListener("click", () => openPoolClub("deck"));
  const pCardBtn = document.getElementById("pool-card-btn");
  if (pCardBtn) pCardBtn.addEventListener("click", () => {
    poolCardPanelOpen = !poolCardPanelOpen;
    if (poolCardPanel) poolCardPanel.style.display = poolCardPanelOpen ? "block" : "none";
    refreshPoolCardUI();
    Sound.blip(680, 980, 0.08, "sine", 0.04);
  });
  const pcClose = document.getElementById("pc-close-btn");
  if (pcClose) pcClose.addEventListener("click", () => { poolCardPanelOpen = false; if (poolCardPanel) poolCardPanel.style.display = "none"; });
  document.querySelectorAll(".pc-tier-btn").forEach((b) => b.addEventListener("click", () => {
    poolCardTier = b.dataset.tier; refreshPoolCardUI(); Sound.blip(580, 880, 0.07, "sine", 0.04);
    showClubToast("نوع کارت رختکن تغییر کرد: " + CARD_TIERS[poolCardTier].label, 1800);
  }));
  document.querySelectorAll(".pc-lock-btn").forEach((b) => b.addEventListener("click", () => {
    poolCardLocker = Number(b.dataset.lck); refreshPoolCardUI(); Sound.blip(620, 920, 0.07, "triangle", 0.04);
    showClubToast(`کمد اختصاصی کارت تنظیم شد: #${toFaNum(String(poolCardLocker + 1).padStart(2, "0"))}`, 1600);
  }));
  const pcScanDoor = document.getElementById("pc-scan-door-btn");
  if (pcScanDoor) pcScanDoor.addEventListener("click", () => {
    poolCardScanned = !poolCardScanned;
    poolDoorTarget = poolCardScanned ? 1.0 : 0.0;
    refreshPoolCardUI();
    Sound.blip(poolCardScanned ? 880 : 420, poolCardScanned ? 1320 : 280, 0.14, "sine", 0.06);
    showClubToast(poolCardScanned ? "✅ کارت تأیید شد! درب شیشه‌ای کشویی رختکن باز شد." : "🔒 درب رختکن مجدداً قفل شد.", 2200);
  });
  if (pcToggleLockerBtn) pcToggleLockerBtn.addEventListener("click", () => {
    if (!poolCardScanned) { poolCardScanned = true; poolDoorTarget = 1.0; }
    poolLockerOpen[poolCardLocker] = !poolLockerOpen[poolCardLocker];
    const isO = poolLockerOpen[poolCardLocker];
    refreshPoolCardUI();
    Sound.blip(isO ? 760 : 380, isO ? 1140 : 240, 0.12, "triangle", 0.05);
    showClubToast(`${isO ? "🔓 کمد باز شد" : "🔒 کمد قفل شد"}: #${toFaNum(String(poolCardLocker + 1).padStart(2, "0"))}`, 1900);
  });
  const pcTowel = document.getElementById("pc-towel-btn");
  if (pcTowel) pcTowel.addEventListener("click", () => {
    if (!poolLockerOpen[poolCardLocker]) { poolCardScanned = true; poolDoorTarget = 1.0; poolLockerOpen[poolCardLocker] = true; }
    poolOutfit = (poolOutfit + 1) % POOL_OUTFITS.length;
    const pOutEl = document.getElementById("pool-outfit-btn");
    if (pOutEl) pOutEl.textContent = "🥼 " + POOL_OUTFITS[poolOutfit];
    refreshPoolCardUI();
    Sound.blip(600, 920, 0.1, "sine", 0.05);
    showClubToast("لباس از داخل کمد برداشته شد: " + POOL_OUTFITS[poolOutfit], 1900);
  });
  const pSwim = document.getElementById("pool-swim-btn");
  if (pSwim) pSwim.addEventListener("click", () => openPoolClub("swim"));
  const pLock = document.getElementById("pool-locker-btn");
  if (pLock) pLock.addEventListener("click", () => openPoolClub("locker"));
  const pOut = document.getElementById("pool-outfit-btn");
  if (pOut) pOut.addEventListener("click", () => {
    poolOutfit = (poolOutfit + 1) % POOL_OUTFITS.length;
    pOut.textContent = "🥼 " + POOL_OUTFITS[poolOutfit];
    Sound.blip(600, 900, 0.1, "sine", 0.05);
    showClubToast("لباس داخل رختکن عوض شد: " + POOL_OUTFITS[poolOutfit], 1800);
  });
  const pShw = document.getElementById("pool-shower-btn");
  if (pShw) pShw.addEventListener("click", () => {
    poolShowerOn = !poolShowerOn;
    pShw.textContent = "🚿 دوش بارانی: " + (poolShowerOn ? "روشن ✨" : "خاموش");
    if (poolShowerOn) { poolCardScanned = true; poolDoorTarget = 1.0; Sound.splash(); openPoolClub("locker"); }
  });
  const pLed = document.getElementById("pool-led-btn");
  if (pLed) pLed.addEventListener("click", () => {
    poolLedIdx = (poolLedIdx + 1) % POOL_LEDS.length;
    pLed.textContent = "💡 نور: " + POOL_LEDS[poolLedIdx].name;
    Sound.blip(520, 740, 0.08, "triangle", 0.04);
  });
  const pExit = document.getElementById("pool-exit-btn");
  if (pExit) pExit.addEventListener("click", closePool);
  const bxBtnEl = document.getElementById("btn-boxing");
  if (bxBtnEl) bxBtnEl.addEventListener("click", openBoxingClub);
  const bxJab = document.getElementById("bx-jab-btn");
  if (bxJab) bxJab.addEventListener("click", () => doBoxingPunch("jab"));
  const bxCross = document.getElementById("bx-cross-btn");
  if (bxCross) bxCross.addEventListener("click", () => doBoxingPunch("cross"));
  const bxUpper = document.getElementById("bx-upper-btn");
  if (bxUpper) bxUpper.addEventListener("click", () => doBoxingPunch("upper"));
  const bxComboBtn = document.getElementById("bx-combo-btn");
  if (bxComboBtn) bxComboBtn.addEventListener("click", () => {
    doBoxingPunch("jab"); doBoxingPunch("cross"); doBoxingPunch("upper");
  });
  const bxModeBtn = document.getElementById("bx-mode-btn");
  if (bxModeBtn) bxModeBtn.addEventListener("click", () => {
    boxingMode = boxingMode === "bag" ? "ring" : "bag";
    bxModeBtn.textContent = boxingMode === "bag" ? "🎯 کیسه چرم" : "🥊 داخل رینگ";
    if (boxingMode === "ring") {
      player.x = BOXING_CLUB.x - 2.6; player.z = BOXING_CLUB.z + 1.0; player.y = BOXING_CLUB.deckY + 0.85; player.heading = Math.PI;
      camPos[0] = BOXING_CLUB.x + 4.4; camPos[1] = BOXING_CLUB.y + 3.55; camPos[2] = BOXING_CLUB.z + 6.2;
      camTarget[0] = BOXING_CLUB.x - 2.6; camTarget[1] = BOXING_CLUB.y + 1.95; camTarget[2] = BOXING_CLUB.z - 0.8;
    } else {
      player.x = BOXING_CLUB.x + 5.6; player.z = BOXING_CLUB.z - 0.8; player.y = BOXING_CLUB.deckY; player.heading = Math.PI * 0.5;
      camPos[0] = BOXING_CLUB.x + 9.2; camPos[1] = BOXING_CLUB.y + 4.15; camPos[2] = BOXING_CLUB.z + 8.4;
      camTarget[0] = BOXING_CLUB.x + 0.4; camTarget[1] = BOXING_CLUB.y + 1.95; camTarget[2] = BOXING_CLUB.z - 1.4;
    }
    Sound.bell();
  });
  const bxBell = document.getElementById("bx-bell-btn");
  if (bxBell) bxBell.addEventListener("click", () => { bxTimer = 60.0; bxTimerRun = true; Sound.bell(); updateBxStat(); });
  const bxExit = document.getElementById("bx-exit-btn");
  if (bxExit) bxExit.addEventListener("click", closeBoxing);

  const ppBar = document.getElementById("pp-bar");
  const ppStatEl = document.getElementById("pp-stat");
  const ppAwardsEl = document.getElementById("pp-awards-pill");
  function updatePpStat() {
    const tInfo = PP_TABLES[ppTableIdx] || PP_TABLES[0];
    if (ppStatEl) ppStatEl.textContent = `${tInfo.name} · شما ${toFaNum(ppPlayerScore)} : ${toFaNum(ppAiScore)} AI · رالی: ${toFaNum(ppRally)}`;
    if (ppAwardsEl) ppAwardsEl.textContent = `🥇 ${toFaNum(ppMedals)} مدال · 🏆 ${toFaNum(ppCups)} کاپ`;
  }
  function awardPpMilestone(kind) {
    if (kind === "bronze" && ppMedals < 1) { ppMedals = 1; showClubToast("🥉 مدال برنز افتخارات باز شد! (رالی ۳ ضربه)", 2600); Sound.blip(600, 920, 0.14, "sine", 0.07); }
    else if (kind === "silver" && ppMedals < 2) { ppMedals = 2; showClubToast("🥈 مدال نقره افتخارات باز شد! (رالی ۵ ضربه)", 2600); Sound.blip(680, 1080, 0.14, "sine", 0.07); }
    else if (kind === "gold") { ppMedals = Math.max(ppMedals, 3); ppCups++; showClubToast("🥇🏆 مدال طلا و کاپ افتخارات رویال باز شد!", 3200); Sound.blip(780, 1320, 0.20, "triangle", 0.08); }
    updatePpStat();
  }
  function closePingPong() { ppOpen = false; if (ppBar) ppBar.style.display = "none"; }
  function resetPpBall(server = "player") {
    ppBallActive = false; ppServing = (server === "player");
    ppBallX = ppPlayerPadX * 0.4; ppBallY = 1.32; ppBallZ = server === "player" ? 2.15 : -1.95;
    ppBallVx = 0; ppBallVy = 0; ppBallVz = 0;
  }
  function snapPpCamera() {
    const tx = PINGPONG_CLUB.x + (PP_TABLES[ppTableIdx] || PP_TABLES[0]).x;
    if (ppViewMode === "wide") {
      camPos[0] = PINGPONG_CLUB.x + 0.2; camPos[1] = PINGPONG_CLUB.y + 4.45; camPos[2] = PINGPONG_CLUB.z + 16.4;
      camTarget[0] = PINGPONG_CLUB.x; camTarget[1] = PINGPONG_CLUB.y + 1.85; camTarget[2] = PINGPONG_CLUB.z - 2.0;
    } else if (ppViewMode === "trophy") {
      camPos[0] = PINGPONG_CLUB.x; camPos[1] = PINGPONG_CLUB.y + 2.95; camPos[2] = PINGPONG_CLUB.z + 0.15;
      camTarget[0] = PINGPONG_CLUB.x; camTarget[1] = PINGPONG_CLUB.y + 2.35; camTarget[2] = PINGPONG_CLUB.z - 7.15;
    } else {
      camPos[0] = tx + 1.08; camPos[1] = PINGPONG_CLUB.y + 2.68; camPos[2] = PINGPONG_CLUB.z + 5.15;
      camTarget[0] = tx - 0.10; camTarget[1] = PINGPONG_CLUB.y + 1.18; camTarget[2] = PINGPONG_CLUB.z - 0.8;
    }
  }
  function openPingPong(tableIdx = null) {
    setCCTV(-1); setHouseRoom(-1); closeWardrobe(); closePool(); closeBoxing();
    if (tableIdx !== null) { ppTableIdx = tableIdx; ppViewMode = "table"; }
    else { ppViewMode = "wide"; }
    ppOpen = true;
    walkMode = true; cockpitMode = false;
    cockpitHud.classList.remove("active");
    walkBtn.classList.add("on"); cockpitBtn.classList.remove("on");
    camYawOffset = 0.0; camPitchOffset = 0.0;
    const tx = PINGPONG_CLUB.x + (PP_TABLES[ppTableIdx] || PP_TABLES[0]).x;
    player.x = tx; player.z = PINGPONG_CLUB.z + 3.75; player.y = PINGPONG_CLUB.deckY; player.heading = Math.PI;
    resetPpBall("player"); snapPpCamera();
    introBanner.classList.add("hidden");
    if (ppBar) ppBar.style.display = "flex";
    const tBtns = [document.getElementById("pp-tbl-gold"), document.getElementById("pp-tbl-green"), document.getElementById("pp-tbl-blue")];
    tBtns.forEach((b, i) => { if (b) b.style.boxShadow = i === ppTableIdx ? "0 0 12px rgba(250,204,21,0.9)" : "none"; });
    const vwBtn = document.getElementById("pp-view-btn");
    if (vwBtn) vwBtn.textContent = ppViewMode === "wide" ? "🎥 پشت میز" : "🎥 کل سالن";
    updatePpStat(); Sound.ppTock(1.15, 0.07);
    showClubToast("🏓 ۳ میز (طلایی، سبز، آبی رویال) + ویترین کاپ و مدال آماده است!", 2400);
  }
  function doPpShot(kind = "fore") {
    if (!ppOpen) openPingPong(ppTableIdx);
    ppLastShot = kind; ppPadSwing = 1.0;
    const aimX = kind === "fore" ? -0.85 : (kind === "back" ? 0.85 : (Math.random() - 0.5) * 1.3);
    const spdZ = kind === "smash" ? -8.4 : -6.0;
    const vy = kind === "smash" ? 2.5 : 3.6;
    if (!ppBallActive) {
      ppBallActive = true; ppServing = false;
      ppBallX = ppPlayerPadX; ppBallY = 1.32; ppBallZ = 2.25;
      ppBallVx = (aimX - ppBallX) * 0.85; ppBallVy = vy; ppBallVz = spdZ;
      Sound.ppTock(kind === "smash" ? 1.35 : 1.05, 0.09);
      return;
    }
    if (ppBallZ > 0.3 && ppBallVz > 0) {
      ppBallVx = (aimX - ppBallX) * 0.92 + (Math.random() - 0.5) * 0.4;
      ppBallVy = vy; ppBallVz = spdZ;
      ppRally++; ppBestRally = Math.max(ppBestRally, ppRally);
      if (ppRally === 3) awardPpMilestone("bronze");
      if (ppRally === 5) awardPpMilestone("silver");
      Sound.ppTock(kind === "smash" ? 1.42 : 1.12, 0.10);
      const wx = PINGPONG_CLUB.x + PP_TABLES[ppTableIdx].x + ppBallX;
      spawnClubBurst(wx, PINGPONG_CLUB.y + ppBallY, PINGPONG_CLUB.z + ppBallZ, kind === "smash" ? 8 : 4, PP_PAD_COLORS[ppPadColorIdx].rubber, 1.8);
      updatePpStat();
    }
  }
  const ppBtnEl = document.getElementById("btn-pingpong");
  if (ppBtnEl) ppBtnEl.addEventListener("click", () => openPingPong(null));
  const ppGoldBtn = document.getElementById("pp-tbl-gold");
  if (ppGoldBtn) ppGoldBtn.addEventListener("click", () => openPingPong(0));
  const ppGreenBtn = document.getElementById("pp-tbl-green");
  if (ppGreenBtn) ppGreenBtn.addEventListener("click", () => openPingPong(1));
  const ppBlueBtn = document.getElementById("pp-tbl-blue");
  if (ppBlueBtn) ppBlueBtn.addEventListener("click", () => openPingPong(2));
  const ppSrv = document.getElementById("pp-serve-btn");
  if (ppSrv) ppSrv.addEventListener("click", () => doPpShot("fore"));
  const ppFore = document.getElementById("pp-fore-btn");
  if (ppFore) ppFore.addEventListener("click", () => doPpShot("fore"));
  const ppBack = document.getElementById("pp-back-btn");
  if (ppBack) ppBack.addEventListener("click", () => doPpShot("back"));
  const ppSmsh = document.getElementById("pp-smash-btn");
  if (ppSmsh) ppSmsh.addEventListener("click", () => doPpShot("smash"));
  const ppTrBtn = document.getElementById("pp-trophy-btn");
  if (ppTrBtn) ppTrBtn.addEventListener("click", () => { ppViewMode = "trophy"; snapPpCamera(); Sound.blip(640, 1020, 0.12, "sine", 0.05); });
  const ppVw = document.getElementById("pp-view-btn");
  if (ppVw) ppVw.addEventListener("click", () => {
    ppViewMode = ppViewMode === "wide" ? "table" : "wide";
    ppVw.textContent = ppViewMode === "wide" ? "🎥 پشت میز" : "🎥 کل سالن";
    snapPpCamera();
  });
  document.querySelectorAll(".pp-pad-col").forEach((sw) => {
    sw.addEventListener("click", () => {
      ppPadColorIdx = Number(sw.dataset.pcol) || 0;
      document.querySelectorAll(".pp-pad-col").forEach((b) => {
        const on = Number(b.dataset.pcol) === ppPadColorIdx;
        b.style.border = on ? "2.5px solid #fef08a" : "1.5px solid rgba(255,255,255,0.45)";
        b.style.transform = on ? "scale(1.22)" : "scale(1.0)";
      });
      Sound.ppTock(1.28, 0.06);
      showClubToast("🎨 رنگ راکت تغییر کرد: " + PP_PAD_COLORS[ppPadColorIdx].name, 1900);
    });
  });
  const ppEx = document.getElementById("pp-exit-btn");
  if (ppEx) ppEx.addEventListener("click", closePingPong);

  document.getElementById("wd-close").addEventListener("click", closeWardrobe);
  for (let i = 0; i < 3; i++) {
    document.getElementById("wd-pose-" + i).addEventListener("click", () => { wdPose = i; refreshWardrobeUI(); });
  }
  wdSpinEl.addEventListener("input", () => { wdAutoSpin = false; wdSpinOffset = Number(wdSpinEl.value) * (Math.PI / 180); refreshWardrobeUI(); });
  wdAutoBtn.addEventListener("click", () => { wdAutoSpin = !wdAutoSpin; refreshWardrobeUI(); });
  wdActionBtn.addEventListener("click", buyOrEquipSuit);
  document.getElementById("wd-walk-btn").addEventListener("click", () => {
    closeWardrobe();
    walkMode = true; walkBtn.classList.add("on");
    camYawOffset = 0; camPitchOffset = 0;
    player.x = WARDROBE.x; player.z = WARDROBE.z + 5.2; player.heading = Math.PI;
    player.y = getSurfaceHeight(player.x, player.z, WARDROBE.y);
    Sound.blip(420, 720, 0.1, "triangle", 0.06);
  });
  document.getElementById("gold-close").addEventListener("click", closeGold);
  goldOverlay.addEventListener("click", (e) => { if (e.target === goldOverlay) closeGold(); });
  document.querySelectorAll("#gold-overlay .arc-tab[data-gold]").forEach((b) => {
    b.addEventListener("click", () => {
      goldTab = b.dataset.gold;
      document.querySelectorAll("#gold-overlay .arc-tab[data-gold]").forEach((t) => t.classList.toggle("active", t === b));
      goldMsgEl.textContent = "";
      refreshGoldUI();
    });
  });
  document.querySelectorAll("#gold-pin-grid .pin-key[data-gdigit]").forEach((b) => {
    b.addEventListener("click", () => {
      if (goldPinVal.length >= 4) return;
      goldPinVal += b.dataset.gdigit;
      goldPinDisp.classList.remove("err", "ok");
      refreshGoldUI();
      Sound.blip(680, 760, 0.04, "sine", 0.03);
      if (goldPinVal.length === 4) submitGoldPin();
    });
  });
  document.getElementById("gold-pin-del").addEventListener("click", () => {
    goldPinVal = goldPinVal.slice(0, -1); goldPinDisp.classList.remove("err", "ok"); refreshGoldUI();
  });
  document.getElementById("gold-pin-ok").addEventListener("click", submitGoldPin);
  document.getElementById("gold-lock-all").addEventListener("click", () => {
    goldOuterUnlocked = false; goldInnerUnlocked = false; goldSafeUnlocked = false; goldSafeTarget = 0.0;
    goldWrongInner = 0; goldWrongSafe = 0; goldPinVal = "";
    stopGoldAlarm();
    goldMsgEl.textContent = "🔒 هر ۳ قفل (ورودی، در کوچک خزانه و گاوصندوق) بسته شدند.";
    goldMsgEl.style.color = "#cbd5e1";
    refreshGoldUI();
  });
  goldAlarmStopBtn.addEventListener("click", () => {
    stopGoldAlarm();
    goldMsgEl.textContent = "🔕 آژیر طلافروشی قطع شد.";
    goldMsgEl.style.color = "#cbd5e1";
  });
  document.getElementById("gold-buy-necklace").addEventListener("click", () => buyGoldItem("گردنبند طلای ۲۴ عیار", 45000));
  document.getElementById("gold-buy-bangle").addEventListener("click", () => buyGoldItem("ست النگوی طلا", 65000));
  document.getElementById("gold-buy-ring").addEventListener("click", () => buyGoldItem("انگشتر برلیان VIP", 80000));
  document.getElementById("gold-buy-coin").addEventListener("click", () => buyGoldItem("سکه بهار آزادی تمام", 55000));
  goldSafeToggleBtn.addEventListener("click", () => {
    if (!goldOuterUnlocked || !goldInnerUnlocked || !goldSafeUnlocked) {
      goldTab = "sec";
      document.querySelectorAll("#gold-overlay .arc-tab[data-gold]").forEach((t) => t.classList.toggle("active", t.dataset.gold === "sec"));
      goldMsgEl.textContent = !goldOuterUnlocked
        ? "🔒 اول رمز مرحله ۱ (ورودی طلافروشی) را وارد کنید!"
        : (!goldInnerUnlocked ? "🔒 اول رمز مرحله ۲ (در کوچک خزانه) را وارد کنید!" : "🔒 رمز مرحله ۳ را وارد کنید تا درب گاوصندوق باز شود!");
      goldMsgEl.style.color = "#fca5a5";
      refreshGoldUI(); return;
    }
    goldSafeTarget = goldSafeTarget > 0.5 ? 0.0 : 1.0;
    Sound.blip(goldSafeTarget > 0.5 ? 180 : 320, goldSafeTarget > 0.5 ? 360 : 150, 0.28, "sawtooth", 0.06);
    goldMsgEl.textContent = goldSafeTarget > 0.5 ? "🏦 درب سنگین گاوصندوق باز شد! شمش‌ها و تاج طلا آماده است." : "🔒 درب گاوصندوق بسته شد.";
    goldMsgEl.style.color = "#fde047";
    refreshGoldUI();
  });
  document.getElementById("gold-safe-collect").addEventListener("click", () => {
    if (!goldSafeUnlocked || goldSafeTarget < 0.5) {
      goldMsgEl.textContent = "⚠️ ابتدا رمز مرحله ۳ را بزنید و درب گاوصندوق را باز کنید!";
      goldMsgEl.style.color = "#fde047"; return;
    }
    if (goldCollectCd > 0) {
      goldMsgEl.textContent = `⏳ برداشت بعدی تا ${Math.ceil(goldCollectCd)} ثانیه دیگر آماده می‌شود.`;
      goldMsgEl.style.color = "#cbd5e1"; return;
    }
    wallet += 75000; goldCollectCd = 15;
    goldMsgEl.textContent = "🪙 ۷۵,۰۰۰ ت سود خزانه طلا به کیف پول اضافه شد!";
    goldMsgEl.style.color = "#86efac";
    Sound.blip(540, 980, 0.18, "triangle", 0.07);
    refreshGoldUI();
  });
  document.getElementById("bowl-modal-shutter").addEventListener("click", toggleBowlShutter);
  function blastYachtHorn() {
    Sound.shipHorn();
    camShake = Math.max(camShake, 0.16);
    // دود سفید بخار بوق کشتی از هر ۲ دودکش طلایی طبقه بالا!
    const ch = Math.cos(YACHT.heading), sh = Math.sin(YACHT.heading);
    for (const fz of [-1.4, 1.4]) {
      const fx = YACHT.x - 4.2 * ch + fz * sh;
      const fzW = YACHT.z + 4.2 * sh + fz * ch;
      for (let k = 0; k < 6; k++) {
        spawnParticle(fx + (Math.random() - 0.5) * 0.4, SEA_Y + 8.35, fzW + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 1.1, 2.2 + Math.random() * 1.8, (Math.random() - 0.5) * 1.1, "#f8fafc", 1.15, 0.72 + Math.random() * 0.45);
      }
    }
  }
  yachtSailBtn.addEventListener("click", () => setYachtDrive(!yachtDriveMode));
  document.getElementById("ys-horn").addEventListener("click", blastYachtHorn);
  document.getElementById("ys-panel-btn").addEventListener("click", () => openYacht());
  document.getElementById("yacht-drive-btn").addEventListener("click", () => setYachtDrive(true));
  document.getElementById("yacht-dock-btn").addEventListener("click", () => { dockYacht(); yachtMsgEl.textContent = "🔗 ابرکشتی کنار اسکله پهلو گرفت!"; yachtMsgEl.style.color = "#86efac"; });
  document.getElementById("ys-view-all").addEventListener("click", () => setYachtFloorView("all"));
  document.getElementById("ys-view-1").addEventListener("click", () => setYachtFloorView(1));
  document.getElementById("ys-view-2").addEventListener("click", () => setYachtFloorView(2));
  document.getElementById("ys-dock-btn").addEventListener("click", dockYacht);
  document.getElementById("ys-exit-btn").addEventListener("click", () => setYachtDrive(false));
  const bindHoldBtn = (id, keyName) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); keys[keyName] = true; });
    const release = () => { keys[keyName] = false; };
    el.addEventListener("pointerup", release);
    el.addEventListener("pointerleave", release);
    el.addEventListener("pointercancel", release);
  };
  bindHoldBtn("ys-fwd", "up");
  bindHoldBtn("ys-rev", "down");
  bindHoldBtn("ys-left", "left");
  bindHoldBtn("ys-right", "right");
  bindHoldBtn("ys-stop", "jump");
  bindHoldBtn("ys-turbo", "boost");
  document.querySelectorAll(".spin-pill[data-yview]").forEach((b) => {
    b.addEventListener("click", () => {
      const val = b.dataset.yview === "all" ? "all" : Number(b.dataset.yview);
      setYachtFloorView(val);
    });
  });
  document.getElementById("bowl-close").addEventListener("click", closeBowl);
  bowlOverlay.addEventListener("click", (e) => { if (e.target === bowlOverlay) closeBowl(); });
  document.getElementById("bowl-left").addEventListener("click", () => { bowlAimX = clamp(bowlAimX - 16, 152, 308); });
  document.getElementById("bowl-right").addEventListener("click", () => { bowlAimX = clamp(bowlAimX + 16, 152, 308); });
  document.getElementById("bowl-shoot").addEventListener("click", bowlShoot);
  document.getElementById("bowl-reset-btn").addEventListener("click", newBowlGame);
  document.querySelectorAll(".spin-pill[data-spin]").forEach((b) => {
    b.addEventListener("click", () => {
      bowlSpin = Number(b.dataset.spin);
      document.querySelectorAll(".spin-pill[data-spin]").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  bowlCanvas.addEventListener("pointermove", (ev) => {
    if (!bowlOpen || bowlBall) return;
    const r = bowlCanvas.getBoundingClientRect();
    bowlAimX = clamp((ev.clientX - r.left) * (BOWL_W / r.width), 152, 308);
  });
  bowlCanvas.addEventListener("click", bowlShoot);

  document.getElementById("yacht-close").addEventListener("click", closeYacht);
  yachtOverlay.addEventListener("click", (e) => { if (e.target === yachtOverlay) closeYacht(); });
  document.querySelectorAll("#yacht-overlay .arc-tab[data-yacht]").forEach((b) => {
    b.addEventListener("click", () => {
      yachtTab = b.dataset.yacht;
      setYachtFloorView(yachtTab === "vault" ? 1 : 2);
      document.querySelectorAll("#yacht-overlay .arc-tab[data-yacht]").forEach((t) => t.classList.toggle("active", t === b));
      yachtMsgEl.textContent = "";
      refreshYachtUI();
    });
  });
  document.getElementById("yacht-sleep-day").addEventListener("click", () => doYachtSleep("day"));
  document.getElementById("yacht-sleep-night").addEventListener("click", () => doYachtSleep("night"));
  document.querySelectorAll("#watch-grid .watch-card[data-watch]").forEach((b) => {
    b.addEventListener("click", () => {
      yachtWatchIdx = Number(b.dataset.watch);
      document.querySelectorAll("#watch-grid .watch-card").forEach((c) => c.classList.toggle("active", c === b));
      Sound.blip(620, 880, 0.08, "sine", 0.04);
    });
  });
  document.getElementById("yacht-collect-btn").addEventListener("click", () => {
    if (yachtCollectCd > 0) {
      yachtMsgEl.textContent = `⏳ تا برداشت سود بعدی ${Math.ceil(yachtCollectCd)} ثانیه صبر کنید.`;
      yachtMsgEl.style.color = "#fde047";
      return;
    }
    wallet += 100000;
    yachtCollectCd = 15;
    refreshYachtUI();
    yachtMsgEl.textContent = "💵 ۱۰۰,۰۰۰ ت سود خزانه الماس و دلار به کیف پول واریز شد!";
    yachtMsgEl.style.color = "#86efac";
    Sound.blip(520, 960, 0.18, "triangle", 0.07);
  });
  walletPill.addEventListener("click", () => { if (posOpen) closePOS(); else openPOS(); });
  document.getElementById("pos-close").addEventListener("click", closePOS);
  posPayBtn.addEventListener("click", payPOS);
  posTopupBtn.addEventListener("click", topupPOS);
  posOverlay.addEventListener("click", (e) => { if (e.target === posOverlay) closePOS(); });
  cctvBtn.addEventListener("click", cycleCCTV);
  document.getElementById("cctv-exit").addEventListener("click", () => setCCTV(-1));
  document.querySelectorAll(".cctv-cam-btn[data-cam]").forEach((b) => {
    b.addEventListener("click", () => setCCTV(Number(b.dataset.cam)));
  });
  houseInBtn.addEventListener("click", () => setHouseRoom(houseRoom >= 0 ? -1 : 0));
  houseDoorBtn.addEventListener("click", () => { if (houseDoorModalOpen) closeHouseDoorModal(); else openHouseDoorModal(); });
  document.getElementById("hd-close").addEventListener("click", closeHouseDoorModal);
  hdOverlay.addEventListener("click", (e) => { if (e.target === hdOverlay) closeHouseDoorModal(); });
  hdAccBtn.addEventListener("click", toggleAccordionGate);
  hdSwipeBtn.addEventListener("click", swipeHouseCard);
  hdDoorLockBtn.addEventListener("click", lockHouseDoor);
  hdAlarmStopBtn.addEventListener("click", () => { stopHouseAlarm(); hdMsg.textContent = "آژیر قطع شد."; hdMsg.style.color = "#cbd5e1"; });
  document.getElementById("hd-pin-del").addEventListener("click", () => {
    hdPinVal = hdPinVal.slice(0, -1);
    hdPinDisplay.classList.remove("err", "ok");
    renderHdPin();
    Sound.blip(320, 260, 0.04, "sine", 0.03);
  });
  document.getElementById("hd-pin-ok").addEventListener("click", submitHouseCardPin);
  document.querySelectorAll("#house-door-overlay .hd-digit").forEach((b) => {
    b.addEventListener("click", () => {
      if (cardLockoutTimer > 0) return;
      if (!cardSwiped) {
        hdMsg.textContent = "اول کارت را روی کارتخوان بکشید!";
        hdMsg.style.color = "#fde047";
        return;
      }
      if (hdPinVal.length >= 4) return;
      hdPinVal += b.dataset.digit;
      hdPinDisplay.classList.remove("err", "ok");
      renderHdPin();
      Sound.blip(680, 740, 0.04, "sine", 0.03);
      if (hdPinVal.length === 4) submitHouseCardPin();
    });
  });
  document.querySelectorAll(".rgb-dot[data-rgb]").forEach((b) => {
    b.addEventListener("click", () => setGamingRgb(Number(b.dataset.rgb)));
  });
  document.getElementById("house-exit").addEventListener("click", () => setHouseRoom(-1));
  document.getElementById("house-piano-btn").addEventListener("click", openPiano);
  document.getElementById("house-walk-in").addEventListener("click", () => {
    // ورود مستقیم بتمن به داخل ویلا برای گشت‌زدن آزاد در حال، آشپزخانه، پیانو و بالا رفتن از پله به گیمینگ!
    accTarget = 1.0; houseDoorTarget = 1.0; accOpen = 1.0; houseDoorOpen = 1.0;
    renderHouseDoorUI();
    setHouseRoom(-1);
    walkMode = true; walkBtn.classList.add("on");
    player.x = HOUSE.x - 0.55; player.z = HOUSE.z + 0.65; player.heading = -0.35;
    player.y = getSurfaceHeight(player.x, player.z, HOUSE.y + 0.25);
    Sound.blip(420, 740, 0.12, "triangle", 0.06);
  });
  document.getElementById("piano-close-btn").addEventListener("click", closePiano);
  document.getElementById("piano-stop-btn").addEventListener("click", stopPianoSong);
  document.getElementById("piano-sustain-btn").addEventListener("click", (e) => {
    pianoSustain = !pianoSustain;
    e.currentTarget.classList.toggle("active", pianoSustain);
  });
  document.querySelectorAll(".piano-ctl-btn[data-pv]").forEach((b) => {
    b.addEventListener("click", () => {
      pianoVoice = Number(b.dataset.pv);
      document.querySelectorAll(".piano-ctl-btn[data-pv]").forEach((x) => x.classList.toggle("active", x === b));
    });
  });
  for (let i = 0; i < 3; i++) {
    document.getElementById("piano-song-" + i).addEventListener("click", () => playPianoSong(i));
  }
  document.querySelectorAll(".house-room-btn[data-room]").forEach((b) => {
    b.addEventListener("click", () => setHouseRoom(Number(b.dataset.room)));
  });

  let activeDragPtr = null, camSpinHold = 0;
  let camMouseDown = false, camTouchActive = false;
  function beginCamDrag(x, y) { isDragging = true; lastDragX = x; lastDragY = y; }
  function moveCamDrag(x, y) {
    if (!isDragging) return;
    camYawOffset -= (x - lastDragX) * 0.0095;
    camPitchOffset = clamp(camPitchOffset + (y - lastDragY) * 0.006, -0.35, 0.72);
    lastDragX = x; lastDragY = y;
  }
  function endCamDrag() { isDragging = false; camMouseDown = false; camTouchActive = false; activeDragPtr = null; }
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return; // تاچ با touch events مستقیم مدیریت می‌شود
    activeDragPtr = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    beginCamDrag(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointermove", (e) => { if (activeDragPtr === e.pointerId) moveCamDrag(e.clientX, e.clientY); });
  window.addEventListener("pointermove", (e) => { if (isDragging && !camTouchActive && (activeDragPtr === null || activeDragPtr === e.pointerId)) moveCamDrag(e.clientX, e.clientY); });
  canvas.addEventListener("pointerup", endCamDrag);
  window.addEventListener("pointerup", endCamDrag);
  window.addEventListener("pointercancel", endCamDrag);
  // فالبک کامل ماوس (برای مرورگرها و iframeهای sandboxed!)
  canvas.addEventListener("mousedown", (e) => { if (activeDragPtr !== null) return; camMouseDown = true; beginCamDrag(e.clientX, e.clientY); });
  window.addEventListener("mousemove", (e) => { if (camMouseDown && activeDragPtr === null) moveCamDrag(e.clientX, e.clientY); });
  window.addEventListener("mouseup", () => { if (camMouseDown) endCamDrag(); });
  // فالبک کامل لمسی موبایل و تبلت
  canvas.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) { camTouchActive = true; beginCamDrag(e.touches[0].clientX, e.touches[0].clientY); }
  }, { passive: true });
  canvas.addEventListener("touchmove", (e) => {
    if (camTouchActive && e.touches.length === 1) { e.preventDefault(); moveCamDrag(e.touches[0].clientX, e.touches[0].clientY); }
  }, { passive: false });
  canvas.addEventListener("touchend", endCamDrag);
  canvas.addEventListener("touchcancel", endCamDrag);
  // دبل‌کلیک برای بازنشانی زاویه دوربین
  canvas.addEventListener("dblclick", () => { camYawOffset = 0; camPitchOffset = 0; camZoom = 1.0; });
  canvas.addEventListener("wheel", (e) => { camZoom = clamp(camZoom + e.deltaY * 0.0008, 0.55, 1.85); }, { passive: true });

  // دکمه‌های چرخش ۳۶۰ درجه دوربین (نگه‌داشتن یا کلیک تکی!)
  function bindSpinBtn(id, dir) {
    const el = document.getElementById(id);
    if (!el) return;
    const start = (e) => { e.preventDefault(); e.stopPropagation(); camSpinHold = dir; camYawOffset += dir * 0.35; };
    const stop = () => { if (camSpinHold === dir) camSpinHold = 0; };
    el.addEventListener("pointerdown", start);
    el.addEventListener("mousedown", start);
    el.addEventListener("touchstart", start, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("mouseup", stop);
    window.addEventListener("touchend", stop);
    el.addEventListener("pointerleave", stop);
  }
  window.addEventListener("blur", () => { endCamDrag(); camSpinHold = 0; });
  bindSpinBtn("house-rot-l", -1);
  bindSpinBtn("house-rot-r", 1);
  bindSpinBtn("cam-spin-l", -1);
  bindSpinBtn("cam-spin-r", 1);
  const camResetBtn = document.getElementById("cam-spin-rst");
  if (camResetBtn) camResetBtn.addEventListener("click", () => { camYawOffset = 0; camPitchOffset = 0; camZoom = 1.0; });

  document.querySelectorAll(".tbtn[data-key]").forEach((btn) => {
    const k = btn.dataset.key;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault(); btn.classList.add("pressed");
      if (k === "jump" && car.onGround) {
        car.vy = car.def.jumpVy; car.onGround = false; car.squash = 1.22;
        Sound.blip(180, 410, 0.17, "sine", 0.09);
      } else keys[k] = true;
    });
    const up = (e) => { e.preventDefault(); btn.classList.remove("pressed"); keys[k] = false; };
    btn.addEventListener("pointerup", up); btn.addEventListener("pointerleave", up); btn.addEventListener("pointercancel", up);
  });

  function startExperience() {
    introBanner.classList.add("hidden");
    if (!Sound.enabled) {
      const on = Sound.toggle();
      document.getElementById("btn-sound").textContent = on ? "🔊 صدا" : "🔇 صدا";
      document.getElementById("btn-sound").classList.toggle("active", on);
    }
  }
  document.getElementById("start-btn").addEventListener("click", startExperience);
  document.getElementById("btn-time").addEventListener("click", (e) => {
    themeIdx = (themeIdx + 1) % THEMES.length;
    e.currentTarget.textContent = THEMES[themeIdx].name;
  });
  document.getElementById("btn-sound").addEventListener("click", (e) => {
    const on = Sound.toggle();
    e.currentTarget.textContent = on ? "🔊 صدا" : "🔇 صدا";
    e.currentTarget.classList.toggle("active", on);
  });
  document.getElementById("btn-reset").addEventListener("click", resetWorld);


  function openModal(zone) {
    modalOpen = true;
    keys.up = keys.down = keys.left = keys.right = keys.boost = false;
    document.getElementById("modal-tag").textContent = zone.tag;
    document.getElementById("modal-tag").style.background = zone.color + "33";
    document.getElementById("modal-tag").style.color = zone.color;
    document.getElementById("modal-title").textContent = zone.title;
    document.getElementById("modal-body").innerHTML = zone.html;
    modalOverlay.classList.add("open");
  }
  function closeModal() { modalOpen = false; modalOverlay.classList.remove("open"); }
  document.getElementById("modal-close").addEventListener("click", closeModal);
  modalOverlay.addEventListener("click", (e) => { if (e.target === modalOverlay) closeModal(); });
  document.getElementById("zp-open").addEventListener("click", () => { if (activeZone) openModal(activeZone); });

  // ---------- 12. محاسبه ارتفاع سطح (زمین + اسکله + رمپ) ----------
  function getRampInfo(x, z) {
    for (const r of RAMPS) {
      const dx = x - r.x, dz = z - r.z;
      const c = Math.cos(-r.rotY), s = Math.sin(-r.rotY);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;
      if (Math.abs(lx) <= r.width * 0.52 && Math.abs(lz) <= r.length * 0.5) {
        const t = (lz + r.length * 0.5) / r.length;
        const baseH = getTerrainHeight(r.x, r.z);
        return { h: baseH + t * r.height, ramp: r, t };
      }
    }
    return null;
  }

  function getSurfaceHeight(x, z, refY = car.y) {
    let h = getTerrainHeight(x, z);
    // کف صاف پارکینگ بتنی
    if (Math.abs(x - PARKING.x) <= PARKING.halfW && Math.abs(z - PARKING.z) <= PARKING.halfL) {
      h = Math.max(h, PARKING.deckY);
    }
    // کف صاف پمپ بنزین، کافه، کارواش و تیونینگ‌شاپ
    if (Math.abs(x - GAS.x) <= GAS.halfW && Math.abs(z - GAS.z) <= GAS.halfL) {
      h = Math.max(h, GAS.deckY);
    }
    if (Math.abs(x - CAFE.x) <= CAFE.halfW && Math.abs(z - CAFE.z) <= CAFE.halfL) {
      h = Math.max(h, CAFE.deckY);
    }
    if (Math.abs(x - CARWASH.x) <= CARWASH.halfW && Math.abs(z - CARWASH.halfL * 0 + CARWASH.halfL) >= 0 && Math.abs(z - CARWASH.z) <= CARWASH.halfL) {
      h = Math.max(h, CARWASH.deckY);
    }
    if (Math.abs(x - GOLD.x) <= GOLD.halfW && Math.abs(z - GOLD.z) <= GOLD.halfL) {
      h = Math.max(h, GOLD.deckY);
    }
    if (Math.abs(x - BANK.x) <= BANK.halfW && Math.abs(z - BANK.z) <= BANK.halfL + 1.2) {
      h = Math.max(h, BANK.deckY);
    }
    if (Math.abs(x - GOLF.x) <= GOLF.halfW && Math.abs(z - GOLF.z) <= GOLF.halfL) {
      h = Math.max(h, GOLF.deckY);
    }
    if (Math.abs(x - WARDROBE.x) <= WARDROBE.halfW && Math.abs(z - WARDROBE.z) <= WARDROBE.halfL) {
      h = Math.max(h, WARDROBE.deckY);
    }
    if (Math.abs(x - POOL_CLUB.x) <= POOL_CLUB.halfW && Math.abs(z - POOL_CLUB.z) <= POOL_CLUB.halfL) {
      const inWater = x >= POOL_CLUB.x + 0.4 && x <= POOL_CLUB.x + 13.6 && z >= POOL_CLUB.z - 7.2 && z <= POOL_CLUB.z + 4.2;
      h = Math.max(h, inWater ? (POOL_CLUB.y - 0.16) : POOL_CLUB.deckY);
    }
    if (Math.abs(x - PINGPONG_CLUB.x) <= PINGPONG_CLUB.halfW && Math.abs(z - PINGPONG_CLUB.z) <= PINGPONG_CLUB.halfL) { h = Math.max(h, PINGPONG_CLUB.deckY); }
    if (Math.abs(x - BOXING_CLUB.x) <= BOXING_CLUB.halfW && Math.abs(z - BOXING_CLUB.z) <= BOXING_CLUB.halfL) {
      h = Math.max(h, BOXING_CLUB.deckY);
      if (Math.abs(x - (BOXING_CLUB.x - 2.6)) <= 2.9 && Math.abs(z - (BOXING_CLUB.z - 0.8)) <= 2.9) h = Math.max(h, BOXING_CLUB.deckY + 0.85);
    }
    if (Math.abs(x - BIKE_SHOP.x) <= BIKE_SHOP.halfW && Math.abs(z - BIKE_SHOP.z) <= BIKE_SHOP.halfL) {
      h = Math.max(h, BIKE_SHOP.deckY);
      if (Math.hypot(x - BIKE_SHOP.x, z - (BIKE_SHOP.z - 0.15)) <= 2.60) h = Math.max(h, BIKE_SHOP.y + 0.21);
    }
    // روی اسکله چوبی ساحل (با رمپ ورودی نرم از شن‌های ساحل)
    if (Math.abs(x - PIER.x) <= PIER.halfW && z >= PIER.z - PIER.halfL - 1.2 && z <= PIER.z + PIER.halfL) {
      const zStart = PIER.z - PIER.halfL;
      if (z < zStart + 1.8) {
        const t = clamp((z - (zStart - 1.2)) / 3.0, 0, 1);
        h = Math.max(h, lerp(h, PIER.deckY, t));
      } else if (refY >= PIER.deckY - 0.65) {
        h = Math.max(h, PIER.deckY);
      }
    }
    // روی گنگ‌وی قرمز VIP (فقط وقتی کشتی کنار اسکله پهلو گرفته!) و عرشه ابرکشتی
    const yachtDocked = Math.hypot(YACHT.x - YACHT.dockX, YACHT.z - YACHT.dockZ) < 4.5;
    if (yachtDocked && Math.abs(x - YACHT.dockX) <= 1.65 && z >= 37.5 && z <= 45.6) {
      const gt = clamp((z - 37.75) / (45.2 - 37.75), 0, 1);
      h = Math.max(h, lerp(PIER.deckY, YACHT.deckY, gt));
    }
    {
      const dxY = x - YACHT.x, dzY = z - YACHT.z;
      const ch = Math.cos(YACHT.heading), sh = Math.sin(YACHT.heading);
      const lx = dxY * ch - dzY * sh, lz = dxY * sh + dzY * ch;
      if (Math.abs(lx) <= YACHT.halfW && Math.abs(lz) <= YACHT.halfL && refY >= YACHT.deckY - 1.1) {
        h = Math.max(h, YACHT.deckY);
      }
    }
    const r = getRampInfo(x, z);
    if (r) h = Math.max(h, r.h);
    return h;
  }

  function spawnParticle(x, y, z, vx, vy, vz, colorHex, life, size) {
    if (particles.length > 160) particles.shift();
    particles.push({ x, y, z, vx, vy, vz, color: hexToRgb(colorHex), life, maxLife: life, size });
  }

  // ---------- 13. فیزیک هر ۳ ماشین (تعلیق مستقل، برخورد با پارکینگ و یکدیگر) ----------
  function stepPhysics(dt) {
    const d = car.def;
    const inWater = car.y < SEA_Y - 0.02;
    const waterDrag = inWater ? d.waterDrag : 1.0;
    // آب‌وهوا: رعدوبرق اتفاقی در حالت بارانی
    remoteFlashTimer = Math.max(0, remoteFlashTimer - dt);
    // حرکت نرم کرکره برقی پارکینگ (۱.۳ ثانیه باز/بسته شدن کامل)
    if (Math.abs(shutterOpen - shutterTarget) > 0.002) {
      const sStep = dt * 0.78;
      if (shutterOpen < shutterTarget) shutterOpen = Math.min(shutterTarget, shutterOpen + sStep);
      else shutterOpen = Math.max(shutterTarget, shutterOpen - sStep);
    } else {
      shutterOpen = shutterTarget;
    }
    // حرکت نرم حفاظ آکاردیونی و درب ضدسرقت اصلی ویلا
    if (Math.abs(accOpen - accTarget) > 0.002) {
      accOpen = accOpen < accTarget ? Math.min(accTarget, accOpen + dt * 1.15) : Math.max(accTarget, accOpen - dt * 1.15);
    } else { accOpen = accTarget; }
    if (Math.abs(houseDoorOpen - houseDoorTarget) > 0.002) {
      houseDoorOpen = houseDoorOpen < houseDoorTarget ? Math.min(houseDoorTarget, houseDoorOpen + dt * 1.25) : Math.max(houseDoorTarget, houseDoorOpen - dt * 1.25);
    } else { houseDoorOpen = houseDoorTarget; }
    if (cardLockoutTimer > 0) {
      const prevSec = Math.ceil(cardLockoutTimer);
      cardLockoutTimer = Math.max(0, cardLockoutTimer - dt);
      if (houseDoorModalOpen && (Math.ceil(cardLockoutTimer) !== prevSec || cardLockoutTimer <= 0)) renderHouseDoorUI();
    }
    // شمارش معکوس و افکت آژیر سرقت (مشترک کرکره پارکینگ و کارت رمزی ویلا)
    if (shutterAlarmTimer > 0) {
      shutterAlarmTimer = Math.max(0, shutterAlarmTimer - dt);
      if (shutterAlarmTimer <= 0) stopShutterAlarm();
    }
    if (houseAlarmTimer > 0) {
      houseAlarmTimer = Math.max(0, houseAlarmTimer - dt);
      if (houseAlarmTimer <= 0) stopHouseAlarm();
    }
    if (goldAlarmTimer > 0) {
      goldAlarmTimer = Math.max(0, goldAlarmTimer - dt);
      if (goldAlarmTimer <= 0) stopGoldAlarm();
    }
    if (cafeAlarmTimer > 0) {
      cafeAlarmTimer = Math.max(0, cafeAlarmTimer - dt);
      if (cafeAlarmTimer <= 0) stopCafeAlarm();
    }
    if (bankAlarmTimer > 0) {
      bankAlarmTimer = Math.max(0, bankAlarmTimer - dt);
      if (bankAlarmTimer <= 0) stopBankAlarm();
    }
    if (vaultAlarmTimer > 0) {
      vaultAlarmTimer = Math.max(0, vaultAlarmTimer - dt);
      if (vaultAlarmTimer <= 0) stopVaultAlarm();
    }
    if (bankLockoutTimer > 0) {
      const pb = Math.ceil(bankLockoutTimer);
      bankLockoutTimer = Math.max(0, bankLockoutTimer - dt);
      if (bankOpen && (Math.ceil(bankLockoutTimer) !== pb || bankLockoutTimer <= 0)) refreshBankUI();
    }
    if (bankInterestCd > 0) bankInterestCd = Math.max(0, bankInterestCd - dt);
    bankVaultOpen = lerp(bankVaultOpen, bankVaultUnlocked ? 1.0 : 0.0, Math.min(1, dt * 1.9));
    // فیزیک واقعی توپ گلف (جاذبه، باد، پرش، چمن/گرین، بانکر شن، برکه آب و افتادن داخل حفره!)
    if (golfWonDelay > 0) {
      golfWonDelay = Math.max(0, golfWonDelay - dt);
      if (golfWonDelay <= 0) resetGolfBall(golfHoleIdx + 1, true);
    }
    if (golfBall.moving) {
      const h = getGolfHole();
      const [cx, cz] = getGolfCupWorld();
      const air = golfBall.y > GOLF.deckY + 0.05 || golfBall.vy > 0.1;
      if (air) {
        golfBall.vx += h.windX * 0.55 * dt;
        golfBall.vz += h.windZ * 0.55 * dt;
        golfBall.vy -= 14.5 * dt;
      }
      golfBall.x += golfBall.vx * dt;
      golfBall.z += golfBall.vz * dt;
      golfBall.y += golfBall.vy * dt;
      if (golfBall.y <= GOLF.deckY) {
        golfBall.y = GOLF.deckY;
        if (Math.abs(golfBall.vy) > 1.8) {
          golfBall.vy = -golfBall.vy * 0.42;
          golfBall.vx *= 0.78; golfBall.vz *= 0.78;
          Sound.blip(280, 140, 0.05, "sine", 0.035);
        } else {
          golfBall.vy = 0;
          const inSand = Math.hypot(golfBall.x - (GOLF.x + 4.6), golfBall.z - (GOLF.z - 4.3)) < 1.95
                      || Math.hypot(golfBall.x - (GOLF.x - 2.4), golfBall.z - (GOLF.z + 4.1)) < 1.72;
          const onGreen = Math.hypot(golfBall.x - (GOLF.x + 8.2), golfBall.z - (GOLF.z - 0.4)) < 4.2;
          const fric = inSand ? 4.4 : (onGreen ? 1.05 : 1.75);
          const damp = Math.max(0, 1.0 - fric * dt);
          golfBall.vx *= damp; golfBall.vz *= damp;
          if (inSand && Math.hypot(golfBall.vx, golfBall.vz) > 0.6 && Math.random() < 0.35) {
            spawnParticle(golfBall.x, golfBall.y + 0.06, golfBall.z, (Math.random() - 0.5) * 1.2, 0.6, (Math.random() - 0.5) * 1.2, "#fde68a", 0.38, 0.55);
          }
        }
      }
      // افتادن داخل برکه آینه‌ای (جریمه آب و بازگشت به جای ضربه قبلی)
      if (golfBall.y <= GOLF.deckY + 0.08 && Math.hypot(golfBall.x - (GOLF.x + 2.0), golfBall.z - (GOLF.z + 3.7)) < 2.45) {
        golfBall.moving = false;
        Sound.blip(280, 75, 0.28, "sine", 0.09);
        setTimeout(() => Sound.blip(180, 460, 0.18, "triangle", 0.05), 80);
        for (let k = 0; k < 14; k++) {
          spawnParticle(golfBall.x, golfBall.y + 0.25, golfBall.z, (Math.random() - 0.5) * 2.4, 2.2 + Math.random() * 1.5, (Math.random() - 0.5) * 2.4, "#67e8f9", 0.65, 1.1);
        }
        golfBall.x = golfBall.lastX; golfBall.z = golfBall.lastZ; golfBall.y = GOLF.deckY;
        golfBall.vx = golfBall.vy = golfBall.vz = 0;
        golfStrokes++;
        golfMsgEl.textContent = "💦 توپ در برکه افتاد! (+۱ ضربه جریمه)"; golfMsgEl.style.color = "#7dd3fc";
        refreshGolfUI();
      } else if (Math.abs(golfBall.x - GOLF.x) > GOLF.halfW + 0.8 || Math.abs(golfBall.z - GOLF.z) > GOLF.halfL + 0.8) {
        golfBall.moving = false;
        golfBall.x = golfBall.lastX; golfBall.z = golfBall.lastZ; golfBall.y = GOLF.deckY;
        golfBall.vx = golfBall.vy = golfBall.vz = 0;
        golfMsgEl.textContent = "↩️ توپ خارج از زمین رفت — برگشت به نقطه قبل!"; golfMsgEl.style.color = "#fde047";
        refreshGolfUI();
      } else {
        const dCup = Math.hypot(cx - golfBall.x, cz - golfBall.z);
        const hSpd = Math.hypot(golfBall.vx, golfBall.vz);
        // افتادن واقعی توپ داخل حفره طلایی!
        if (dCup < 0.68 && golfBall.y <= GOLF.deckY + 0.28 && hSpd < 6.8) {
          golfBall.x = cx; golfBall.z = cz; golfBall.y = GOLF.deckY - 0.06;
          golfBall.vx = golfBall.vy = golfBall.vz = 0; golfBall.moving = false;
          const prize = golfStrokes === 1 ? 250000 : (golfStrokes === 2 ? 120000 : (golfStrokes === 3 ? 60000 : 25000));
          wallet += prize; updateHUD();
          Sound.blip(520, 1080, 0.24, "triangle", 0.09);
          setTimeout(() => Sound.blip(780, 1520, 0.28, "sine", 0.08), 140);
          for (let k = 0; k < 24; k++) {
            spawnParticle(cx, GOLF.deckY + 0.5, cz, (Math.random() - 0.5) * 4.5, 2.8 + Math.random() * 2.8, (Math.random() - 0.5) * 4.5, k % 2 ? "#facc15" : "#4ade80", 1.1, 1.35);
          }
          const tag = golfStrokes === 1 ? "🌟 تک‌ضربه افسانه‌ای (Hole-in-One)!" : (golfStrokes === 2 ? "🦅 عالی (Birdie)!" : (golfStrokes === 3 ? "🏆 پار (Par)!" : "⛳ افتاد داخل حفره!"));
          golfMsgEl.textContent = `${tag} جایزه +${fmtToman(prize)} واریز شد!`; golfMsgEl.style.color = "#86efac";
          golfWonDelay = 2.6;
          refreshGolfUI();
        } else if (hSpd < 0.14 && golfBall.y <= GOLF.deckY + 0.02 && Math.abs(golfBall.vy) < 0.2) {
          golfBall.vx = golfBall.vy = golfBall.vz = 0; golfBall.moving = false;
          golfClub = dCup < 5.0 ? 2 : (dCup < 13.5 ? 1 : 0);
          golfMsgEl.textContent = dCup < 4.5 ? "🎯 خیلی نزدیک! از پاتر برای انداختن استفاده کنید." : `توپ متوقف شد · ${dCup.toFixed(1)} متر مانده تا پرچم.`;
          golfMsgEl.style.color = "#d1fae5";
          refreshGolfUI();
        } else if (Math.random() < 0.25 && golfOpen) {
          refreshGolfUI();
        }
      }
    }
    if (cafeLockoutTimer > 0) {
      const pc = Math.ceil(cafeLockoutTimer);
      cafeLockoutTimer = Math.max(0, cafeLockoutTimer - dt);
      if (cafeShutterPinOpen && (Math.ceil(cafeLockoutTimer) !== pc || cafeLockoutTimer <= 0)) {
        cafePinMsg.textContent = cafeLockoutTimer > 0 ? `⏳ قفل موقت: ${Math.ceil(cafeLockoutTimer)} ثانیه` : "";
      }
    }
    cafeShutterOpen = lerp(cafeShutterOpen, cafeShutterTarget, Math.min(1, dt * 2.1));
    if (goldLockoutTimer > 0) {
      const pg = Math.ceil(goldLockoutTimer);
      goldLockoutTimer = Math.max(0, goldLockoutTimer - dt);
      if (goldOpen && (Math.ceil(goldLockoutTimer) !== pg || goldLockoutTimer <= 0)) refreshGoldUI();
    }
    if (goldCollectCd > 0) goldCollectCd = Math.max(0, goldCollectCd - dt);
    goldOuterOpen = lerp(goldOuterOpen, goldOuterUnlocked ? 1.0 : 0.0, Math.min(1, dt * 2.2));
    goldInnerOpen = lerp(goldInnerOpen, goldInnerUnlocked ? 1.0 : 0.0, Math.min(1, dt * 2.6));
    goldSafeOpen = lerp(goldSafeOpen, goldSafeTarget, Math.min(1, dt * 1.9));
    if (shutterAlarmTimer > 0 || houseAlarmTimer > 0 || goldAlarmTimer > 0 || cafeAlarmTimer > 0 || bankAlarmTimer > 0 || vaultAlarmTimer > 0) {
      alarmFlashEl.style.opacity = (Math.sin(elapsed * 18.0) > 0) ? "0.95" : "0.18";
    }
    coffeeBuffTimer = Math.max(0, coffeeBuffTimer - dt);
    washDoneTimer = Math.max(0, washDoneTimer - dt);
    if (weatherIdx === 1) {
      lightningTimer -= dt;
      if (lightningTimer <= 0) {
        lightningAlpha = 0.72;
        lightningTimer = 7.0 + Math.random() * 9.0;
        Sound.thunder();
      }
    }
    lightningAlpha = clamp(lightningAlpha - dt * 2.8, 0, 0.72);
    if (lightningEl) lightningEl.style.opacity = lightningAlpha.toFixed(2);

    // تشخیص حضور در حالت پیاده‌روی (خروج از ماشین و گشت‌زدن در کل جزیره و داخل ویلا!)
    if (camSpinHold !== 0) camYawOffset += camSpinHold * dt * 1.9;
    for (let bi = 0; bi < 3; bi++) {
      bxBagVel[bi] += (-22.0 * bxBagAngle[bi] - 2.6 * bxBagVel[bi]) * dt;
      bxBagAngle[bi] = clamp(bxBagAngle[bi] + bxBagVel[bi] * dt, -0.68, 0.68);
    }
    bxSpeedVel += (-48.0 * bxSpeedAngle - 4.2 * bxSpeedVel) * dt;
    bxSpeedAngle = clamp(bxSpeedAngle + bxSpeedVel * dt, -0.8, 0.8);
    bxDummyVel += (-26.0 * bxDummyTilt - 3.6 * bxDummyVel) * dt;
    bxDummyTilt = clamp(bxDummyTilt + bxDummyVel * dt, -0.45, 0.45);
    bxDummyHit = Math.max(0, bxDummyHit - dt * 3.8);
    poolDoorSlide = lerp(poolDoorSlide, poolDoorTarget, Math.min(1, dt * 4.5));
    for (let li = 0; li < 8; li++) {
      poolLockerAngle[li] = lerp(poolLockerAngle[li], poolLockerOpen[li] ? -1.95 : 0.0, Math.min(1, dt * 5.8));
    }
    if (ppOpen) {
      const mvPad = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      ppPlayerPadX = clamp(ppPlayerPadX + mvPad * dt * 3.8, -1.35, 1.35);
      ppPadSwing = Math.max(0, ppPadSwing - dt * 5.0);
      const tInfo = PP_TABLES[ppTableIdx] || PP_TABLES[0];
      player.x = PINGPONG_CLUB.x + tInfo.x + ppPlayerPadX;
      if (ppBallActive) {
        ppBallX += ppBallVx * dt; ppBallZ += ppBallVz * dt;
        ppBallVy -= 10.8 * dt; ppBallY += ppBallVy * dt;
        if (ppBallY <= 1.12 && ppBallVy < 0 && Math.abs(ppBallX) <= 1.56 && Math.abs(ppBallZ - 0.2) <= 2.72) {
          ppBallY = 1.12; ppBallVy = Math.max(3.15, Math.abs(ppBallVy) * 0.84);
          Sound.ppTock(0.88, 0.055);
        }
        ppAiPadX = lerp(ppAiPadX, clamp(ppBallX, -1.30, 1.30), Math.min(1, dt * tInfo.aiSpd));
        if (ppBallZ <= -2.28 && ppBallVz < 0 && Math.abs(ppBallX - ppAiPadX) < 0.72) {
          ppBallZ = -2.26; ppBallVz = tInfo.retSpd;
          ppBallVx = (Math.random() - 0.5) * 2.2 - ppBallX * 0.45; ppBallVy = 3.65;
          ppRally++;
          if (ppRally === 3) awardPpMilestone("bronze");
          if (ppRally === 5) awardPpMilestone("silver");
          Sound.ppTock(0.98, 0.075); updatePpStat();
        } else if (ppBallZ > 3.15) {
          ppAiScore++; ppRally = 0; resetPpBall("player"); Sound.blip(280, 180, 0.16, "sawtooth", 0.05); updatePpStat();
        } else if (ppBallZ < -2.95) {
          ppPlayerScore++; ppRally = 0; resetPpBall("player"); Sound.blip(580, 920, 0.14, "sine", 0.06);
          if (ppPlayerScore >= 7) {
            bankBalance += tInfo.prize; ppWonTables.add(ppTableIdx);
            if (typeof refreshBankUI === "function") refreshBankUI();
            awardPpMilestone("gold");
            showClubToast(`🏆 قهرمان ${tInfo.name}! +${fmtToman(tInfo.prize)} واریز به بانک!`, 3200);
            ppPlayerScore = 0; ppAiScore = 0;
          }
          updatePpStat();
        }
      } else if (ppServing) {
        ppBallX = ppPlayerPadX; ppBallY = 1.32 + Math.sin(elapsed * 5.0) * 0.05; ppBallZ = 2.15;
      }
    }
    bxGlovePunch = Math.max(0, bxGlovePunch - dt * 4.5);
    if (boxingOpen && bxTimerRun) {
      bxTimer -= dt;
      if (bxTimer <= 0) { bxRound++; bxTimer = 60.0; Sound.bell(); showClubToast(`🔔 پایان راند! شروع راند ${toFaNum(bxRound)}`, 1800); }
      if (Math.random() < 0.25) updateBxStat();
    }
    const uiBlocked = modalOpen || posOpen || tuneOpen || cafeOpen || cafeShutterPinOpen || shutterPinOpen || houseDoorModalOpen || bowlOpen || yachtOpen || goldOpen || vaultOpen || bankOpen || golfOpen || wardrobeOpen || pianoOpen;
    if (pianoFlash > 0) pianoFlash = Math.max(0, pianoFlash - dt * 2.8);
    // رانندگی واقعی گلف‌کارت برقی مشکی و طلایی روی زمین گلف و بلوار!
    if (golfCartMode && !uiBlocked) {
      const mv = (keys.up ? 1 : 0) - (keys.down ? 1 : 0);
      const tr = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
      const maxC = keys.boost ? 13.5 : 8.5;
      if (mv !== 0) golfCart.speed = clamp(golfCart.speed + mv * 14.0 * dt, -5.5, maxC);
      else golfCart.speed *= Math.max(0, 1.0 - 4.2 * dt);
      if (Math.abs(golfCart.speed) > 0.25) golfCart.heading += tr * 2.1 * Math.sign(golfCart.speed) * dt;
      golfCart.x = clamp(golfCart.x + Math.sin(golfCart.heading) * golfCart.speed * dt, -82, 78);
      golfCart.z = clamp(golfCart.z + Math.cos(golfCart.heading) * golfCart.speed * dt, -108, 56);
      golfCart.y = Math.max(SEA_Y + 0.1, getSurfaceHeight(golfCart.x, golfCart.z, golfCart.y));
      if (gcSpdEl) gcSpdEl.textContent = `${Math.round(Math.abs(golfCart.speed) * 3.6)} km/h`;
    }
    // انیمیشن نرم کرکره برقی سالن بولینگ VIP
    bowlShutterOpen = lerp(bowlShutterOpen, bowlShutterTarget, Math.min(1, dt * 2.2));
    // کنترل حرکت و ناخدایی ابرکشتی ۲ طبقه لاکچری روی دریا!
    if (yachtDriveMode && !uiBlocked) {
      const throttle = (keys.up ? 1 : 0) - (keys.down ? 1 : 0);
      const turnIn = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
      const maxSpd = keys.boost ? 15.5 : 10.2;
      if (keys.jump) YACHT.speed = lerp(YACHT.speed, 0, Math.min(1, dt * 4.5));
      else if (throttle !== 0) YACHT.speed = clamp(YACHT.speed + throttle * 11.5 * dt, -6.5, maxSpd);
      else YACHT.speed = lerp(YACHT.speed, 0, Math.min(1, dt * 0.25));
      const turnScale = Math.abs(YACHT.speed) > 0.6 ? Math.sign(YACHT.speed) : 0.75;
      YACHT.heading += turnIn * 0.96 * turnScale * dt;
      yachtRoll = lerp(yachtRoll, turnIn * clamp(Math.abs(YACHT.speed) / 10, 0.25, 1.0) * 0.065, Math.min(1, dt * 3.5));
      yachtPitch = lerp(yachtPitch, (YACHT.speed / 15.0) * 0.032, Math.min(1, dt * 3.0));
      const nx = YACHT.x + Math.cos(YACHT.heading) * YACHT.speed * dt;
      const nz = YACHT.z - Math.sin(YACHT.heading) * YACHT.speed * dt;
      const outerR = Math.hypot(nx / 102.0, nz / 92.0);
      const bowH = getTerrainHeight(nx + Math.cos(YACHT.heading) * 11.5, nz - Math.sin(YACHT.heading) * 11.5);
      const midH = getTerrainHeight(nx, nz);
      if (outerR <= 1.0 && midH < SEA_Y + 0.08 && bowH < SEA_Y + 0.16) {
        YACHT.x = nx; YACHT.z = nz;
      } else {
        YACHT.heading += 0.45 * dt;
        YACHT.speed *= -0.35;
      }
      if (Math.abs(YACHT.speed) > 0.8 && Math.random() < 0.88) {
        const sx = YACHT.x - Math.cos(YACHT.heading) * 12.2;
        const sz = YACHT.z + Math.sin(YACHT.heading) * 12.2;
        for (const side of [-2.4, 0.0, 2.4]) {
          const wx = sx + Math.sin(YACHT.heading) * side;
          const wz = sz + Math.cos(YACHT.heading) * side;
          spawnParticle(wx, SEA_Y + 0.18, wz, (Math.random() - 0.5) * 1.6, 0.45 + Math.random() * 0.65, (Math.random() - 0.5) * 1.6, "#e0f2fe", 1.15, 0.65 + Math.random() * 0.4);
        }
      }
      const hdgDeg = ((Math.round((-YACHT.heading * 180) / Math.PI) % 360) + 360) % 360;
      if (yachtSailSpdEl) yachtSailSpdEl.textContent = `${Math.round(Math.abs(YACHT.speed) * 1.94)} گره · ${hdgDeg}°`;
    } else {
      yachtRoll = lerp(yachtRoll, 0, Math.min(1, dt * 2.5));
      yachtPitch = lerp(yachtPitch, 0, Math.min(1, dt * 2.5));
    }
    if (walkMode && !yachtDriveMode && !golfCartMode) {
      if (!uiBlocked) {
        const mv = (keys.up ? 1 : 0) - (keys.down ? 1 : 0);
        const tr = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
        player.heading += tr * 2.6 * dt;
        const pSpd = (coffeeBuffTimer > 0 ? 7.8 : 5.4) * (keys.boost ? 1.45 : 1.0);
        player.speed = mv * pSpd;
        const prevPx = player.x, prevPz = player.z;
        player.x = clamp(player.x + Math.sin(player.heading) * player.speed * dt, -82, 78);
        player.z = clamp(player.z + Math.cos(player.heading) * player.speed * dt, -108, 56);
        // جلوگیری از عبور بتمن از کرکره بسته پارکینگ
        if (shutterOpen < 0.72 && Math.abs(player.z - PARKING.z) < 8.65) {
          const sx = PARKING.x + 3.96;
          if ((prevPx <= sx - 0.32 && player.x > sx - 0.32) || (prevPx >= sx + 0.32 && player.x < sx + 0.32)) {
            player.x = prevPx;
          }
        }
        // جلوگیری از عبور بتمن از کرکره برقی بسته بازرگانی محسن جعفری
        if (cafeShutterOpen < 0.72 && Math.abs(player.z - CAFE.z) < 2.95) {
          const cx = CAFE.x - 4.35;
          if ((prevPx <= cx - 0.30 && player.x > cx - 0.30) || (prevPx >= cx + 0.30 && player.x < cx + 0.30)) {
            player.x = prevPx;
          }
        }
        // جلوگیری از عبور بتمن از کرکره بسته سالن بولینگ VIP
        if (bowlShutterOpen < 0.72 && Math.abs(player.x - BOWL.x) < 6.1) {
          const bz = BOWL.z + 4.24;
          if ((prevPz >= bz + 0.32 && player.z < bz + 0.32) || (prevPz <= bz - 0.32 && player.z > bz - 0.32)) {
            player.z = prevPz;
          }
        }
        // جلوگیری از عبور بتمن از در اصلی و در کوچک بسته طلافروشی سلطنتی
        if (goldOuterOpen < 0.72 && Math.abs(player.x - GOLD.x) < 2.25) {
          const gz = GOLD.z + 3.32;
          if ((prevPz >= gz + 0.30 && player.z < gz + 0.30) || (prevPz <= gz - 0.30 && player.z > gz - 0.30)) player.z = prevPz;
        }
        if (goldInnerOpen < 0.72 && player.x > GOLD.x + 1.4 && player.x < GOLD.x + 5.0) {
          const igz = GOLD.z - 0.62;
          if ((prevPz >= igz + 0.28 && player.z < igz + 0.28) || (prevPz <= igz - 0.28 && player.z > igz - 0.28)) player.z = prevPz;
        }
        // جلوگیری از عبور بتمن از دیوارها و درِ بسته ویلای بزرگ (ورودی شرقی x=+2.80)
        const hw0 = HOUSE.x - 5.40, hw1 = HOUSE.x + 2.80, hz0 = HOUSE.z - 4.60, hz1 = HOUSE.z + 4.20;
        const inDoorZ = player.z >= HOUSE.z - 1.98 && player.z <= HOUSE.z - 0.52;
        const doorPassable = accOpen > 0.72 && houseDoorOpen > 0.72;
        const pad = 0.28;
        const wasIn = prevPx >= hw0 + pad && prevPx <= hw1 - pad && prevPz >= hz0 + pad && prevPz <= hz1 - pad;
        const nowIn = player.x >= hw0 - pad && player.x <= hw1 + pad && player.z >= hz0 - pad && player.z <= hz1 + pad;
        if (!wasIn && nowIn) {
          const thruOpenDoor = inDoorZ && doorPassable; // درب باز: ورود از هر نقطه‌ی نوار دیوار (قبلاً در نوار گیر می‌کرد)
          if (!thruOpenDoor) { player.x = prevPx; player.z = prevPz; }
        } else if (wasIn) {
          const thruOpenDoor = inDoorZ && doorPassable;
          if (!thruOpenDoor) {
            if (player.x < hw0 + pad || player.x > hw1 - pad) player.x = prevPx;
            if (player.z < hz0 + pad || player.z > hz1 - pad) player.z = prevPz;
          }
        }
        if (Math.abs(mv) > 0) player.walkPhase += dt * (keys.boost ? 13 : 9);
      } else {
        player.speed = 0;
      }
      // ارتفاع هوشمند داخل ویلا: کف همکف، پله معلق چوبی، و طبقه ۲ اتاق گیمینگ RGB!
      const lxH = player.x - HOUSE.x, lzH = player.z - HOUSE.z;
      const inVillaFoot = lxH >= -5.30 && lxH <= 2.70 && lzH >= -4.50 && lzH <= 4.10;
      if (inVillaFoot) {
        const onStairs = lxH >= -0.60 && lxH <= 2.70 && lzH >= -4.48 && lzH <= -3.22;
        if (onStairs) {
          const tSt = clamp((lxH + 0.55) / 3.05, 0, 1);
          player.y = HOUSE.y + 0.22 + tSt * 2.86;
        } else if (player.y > HOUSE.y + 1.85) {
          player.y = HOUSE.y + 3.08;
        } else {
          player.y = HOUSE.y + 0.22;
        }
      } else {
        player.y = (poolOpen && poolView === "swim") ? (POOL_CLUB.y - 0.58 + Math.sin(elapsed * 3.0) * 0.04) : getSurfaceHeight(player.x, player.z, player.y);
      }
      isRefueling = false; isWashing = false;
      Sound.updateEngine(0, false, false);
      // پیدا کردن نزدیک‌ترین ماشین / کافه / تیونینگ برای دکمه تعامل!
      let nearC = -1, nearD = 4.6;
      for (let i = 0; i < vehicles.length; i++) {
        const dd = Math.hypot(player.x - vehicles[i].x, player.z - vehicles[i].z);
        if (dd < nearD) { nearD = dd; nearC = i; }
      }
      nearbyCarIdx = nearC;
      const nearCafe = Math.hypot(player.x - (CAFE.x - 1.2), player.z - CAFE.z) < 4.5;
      const nearBowl = Math.hypot(player.x - BOWL.x, player.z - (BOWL.z + 4.8)) < 4.8;
      const nearGold = Math.hypot(player.x - GOLD.x, player.z - (GOLD.z + 4.1)) < 4.2 || Math.hypot(player.x - (GOLD.x + 2.8), player.z - GOLD.z) < 3.6;
      const nearBank = Math.hypot(player.x - BANK.x, player.z - (BANK.z + 5.2)) < 5.6;
      const nearGolfCart = Math.hypot(player.x - golfCart.x, player.z - golfCart.z) < 3.6;
      const nearGolf = Math.hypot(player.x - (GOLF.x - 9.0), player.z - GOLF.z) < 6.5 || (Math.abs(player.x - GOLF.x) < GOLF.halfW && Math.abs(player.z - GOLF.z) < GOLF.halfL);
      const nearWardrobe = Math.hypot(player.x - WARDROBE.x, player.z - (WARDROBE.z + 1.8)) < 5.6;
      const nearYachtBed = Math.hypot(player.x - YACHT.x, player.z - YACHT.z) < 7.5 && Math.abs(player.x - YACHT.x) < 4.5 && player.z >= YACHT.z - 4.0 && player.z <= YACHT.z + 4.0;
      const nearYachtVault = false;
      const nearTune = false;
      const nearHouseDoor = Math.hypot(player.x - (HOUSE.x + 3.65), player.z - (HOUSE.z - 1.25)) < 3.4;
      const nearPiano = Math.hypot(player.x - (HOUSE.x + HOUSE.pianoX), player.z - (HOUSE.z + HOUSE.pianoZ + 0.5)) < 2.6 && player.y < HOUSE.y + 1.6;
      swapMode = "car";
      if (nearPiano && !uiBlocked) {
        swapMode = "piano";
        swapText.textContent = "🎹 پیانوی استودیویی ویلا (۲ اکتاو واقعی + ۳ آهنگ)";
        swapBtn.textContent = "نواختن پیانو (E)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearBank && !uiBlocked) {
        swapMode = "bank";
        swapText.textContent = "🏦 بانک مرکزی و ۲ دستگاه عابر بانک فعال";
        swapBtn.textContent = "بانک / عابر بانک"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearGolfCart && !uiBlocked) {
        swapMode = "golf-cart";
        swapText.textContent = "🛞 گلف‌کارت برقی مشکی-طلایی VIP";
        swapBtn.textContent = "سوار شو (E)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearGolf && !uiBlocked) {
        swapMode = "golf";
        swapText.textContent = "⛳ باشگاه گلف سلطنتی (پرتاب واقعی توپ و جایزه)";
        swapBtn.textContent = "بازی گلف (E)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearWardrobe && !uiBlocked) {
        swapMode = "wardrobe";
        swapText.textContent = "🦇 اتاق پرو VIP (۱۰ لباس: بتمن + جوکر و رابین لگویی)";
        swapBtn.textContent = "پرو لباس (E)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearGold && !uiBlocked) {
        swapMode = "gold";
        swapText.textContent = !goldOuterUnlocked
          ? "💍 طلافروشی سلطنتی · قفل مرحله ۱ (ورودی)"
          : (!goldInnerUnlocked
              ? "🔒 قفل مرحله ۲ (در کوچک خزانه)"
              : (!goldSafeUnlocked ? "🔐 قفل مرحله ۳ (درب گاوصندوق)" : "🏦 هر ۳ قفل باز و گاوصندوق آماده است!"));
        swapBtn.textContent = "پنل طلافروشی"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearBowl && !uiBlocked) {
        swapMode = "bowl";
        swapText.textContent = "🎳 سالن اختصاصی بولینگ VIP (۳ لاین حرفه‌ای)";
        swapBtn.textContent = "بازی بولینگ (I)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearYachtVault && !uiBlocked) {
        swapMode = "yacht-vault";
        swapText.textContent = "💎 خزانه ساعت‌های الماسی، طلا و دلار ابرکشتی";
        swapBtn.textContent = "باز کردن خزانه (K)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearYachtBed && !uiBlocked) {
        swapMode = "yacht-bed";
        swapText.textContent = "🛥️ ابرکشتی ۲ طبقه لاکچری (طبقه ۱ خزانه دلار/طلا · طبقه ۲ اتاق خواب)";
        swapBtn.textContent = "باز کردن کشتی (K)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearHouseDoor && !uiBlocked) {
        swapMode = "houseDoor";
        swapText.textContent = (accTarget > 0.5 && houseDoorTarget > 0.5)
          ? "🚪 در ویلا و آکاردیونی باز است"
          : "🛡 ورودی ویلا (آکاردیونی + کارت رمزی)";
        swapBtn.textContent = "پنل ورود ویلا (J)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearCafe && !uiBlocked) {
        swapMode = "cafe"; swapText.textContent = "🔩 داخل بازرگانی محسن جعفری (پیچ و مهره)";
        swapBtn.textContent = "باز کردن مغازه (B)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearTune && !uiBlocked) {
        swapMode = "tune"; swapText.textContent = "🔧 داخل تیونینگ‌شاپ هستی";
        swapBtn.textContent = "باز کردن تیونینگ (T)"; swapBtn.style.display = "inline-block"; swapToast.classList.add("visible");
      } else if (nearC !== -1 && !uiBlocked) {
        swapText.textContent = `نزدیک ${vehicles[nearC].def.name}`;
        swapBtn.textContent = "سوار شو (E)";
        swapBtn.style.display = "inline-block";
        swapToast.classList.add("visible");
      } else {
        swapToast.classList.remove("visible");
      }
      return;
    }

    const hasFuel = car.fuel > 0.01;
    const useBoost = keys.boost && hasFuel;
    const turboMul = (car.turboUpgraded ? 1.22 : 1.0) * (nitroCharges > 0 && useBoost ? 1.14 : 1.0);
    const accel = (useBoost ? d.boostAccel : d.accel) * waterDrag * turboMul;
    const maxSpeed = (useBoost ? d.boostSpeed : d.maxSpeed) * (inWater ? d.waterDrag : 1.0) * turboMul;
    car.braking = false;

    // تشخیص حضور داخل لاین سوخت‌گیری پمپ بنزین
    isRefueling = Math.abs(car.x - GAS.x) <= 4.35 && Math.abs(car.z - GAS.z) <= 3.65 && Math.abs(car.y - GAS.deckY) < 1.6;
    if (isRefueling) {
      if (car.fuel < 99.9) {
        const prevF = car.fuel;
        car.fuel = Math.min(100.0, car.fuel + 48.0 * dt);
        const addedPct = car.fuel - prevF;
        pendingLiters += (addedPct / 100.0) * TANK_LITERS;
        posAutoPrompted = false;
        updatePosScreenTex(Math.round(getPendingCost() / 1000) * 1000, "در حال سوخت‌گیری...", false);
        refuelTickTimer -= dt;
        if (refuelTickTimer <= 0) {
          Sound.blip(360 + car.fuel * 3.5, 480 + car.fuel * 3.5, 0.08, "sine", 0.04);
          refuelTickTimer = 0.22;
        }
        if (prevF < 99.9 && car.fuel >= 100.0) {
          fuelFullTimer = 3.5;
          updatePosScreenTex(getPendingCost(), "کارت بکشید (P)", false);
          Sound.blip(520, 880, 0.16, "triangle", 0.07);
        }
      } else if (!posAutoPrompted && getPendingCost() >= 1000 && Math.abs(car.speed) < 6 && !uiBlocked && cctvIdx === -1 && houseRoom === -1) {
        posAutoPrompted = true;
        openPOS();
      }
    } else {
      refuelTickTimer = 0;
      if (getPendingCost() > 0) updatePosScreenTex(getPendingCost(), "بدهی پرداخت‌نشده!", false);
    }
    fuelFullTimer = Math.max(0, fuelFullTimer - dt);

    // کثیف شدن ماشین در جنگل/کویر و شستشو داخل تونل کارواش اتوماتیک!
    if ((car.biome === "desert" || car.biome === "forest") && Math.abs(car.speed) > 1.8) {
      car.dirt = Math.min(1.0, car.dirt + 0.032 * dt);
    }
    isWashing = Math.abs(car.x - CARWASH.x) <= 3.9 && Math.abs(car.z - CARWASH.z) <= 2.0 && Math.abs(car.y - CARWASH.deckY) < 1.5;
    if (isWashing) {
      if (car.dirt > 0.01) {
        car.dirt = Math.max(0, car.dirt - 0.55 * dt);
        washBubbleTimer -= dt;
        if (washBubbleTimer <= 0) {
          washBubbleTimer = 0.08;
          spawnParticle(CARWASH.x + (Math.random() - 0.5) * 4.5, car.y + 1.4 + Math.random() * 0.8, CARWASH.z + (Math.random() - 0.5) * 2.2, (Math.random() - 0.5) * 1.4, 1.4 + Math.random() * 1.2, (Math.random() - 0.5) * 1.4, "#f0f9ff", 0.55, 1.15);
        }
        if (car.dirt <= 0.01) {
          washBill += 25000;
          washDoneTimer = 3.2;
          Sound.blip(480, 920, 0.16, "triangle", 0.06);
          updatePosScreenTex(getPendingCost(), "کارت بکشید (P)", false);
        }
      }
    }

    // مصرف بنزین: دقیقاً ۲۰ ثانیه رانندگی عادی (۵٪ در ثانیه) و سریع‌تر هنگام توربو (۷.۵٪)
    const drivingInput = !uiBlocked && !yachtDriveMode && !golfCartMode && cctvIdx === -1 && houseRoom === -1 && (keys.up || keys.down);
    if (drivingInput && hasFuel && !isRefueling) {
      car.fuel = Math.max(0, car.fuel - (keys.boost ? 7.5 : 5.0) * dt);
    }

    const carBlocked = uiBlocked || yachtDriveMode || golfCartMode;
    if (!carBlocked) {
      if (keys.up && hasFuel) car.speed += accel * dt;
      else if (keys.down) {
        if (car.speed > 1.2) car.braking = true;
        if (hasFuel) car.speed -= accel * 0.9 * dt;
        else car.speed *= Math.pow(0.06, dt); // ترمز آرام هنگام اتمام بنزین
      } else {
        car.speed *= Math.pow(inWater ? 0.04 : (hasFuel ? 0.09 : 0.22), dt);
      }
    } else {
      car.speed *= Math.pow(0.04, dt);
    }

    car.speed = clamp(car.speed, -10.0, maxSpeed);
    if (Math.abs(car.speed) < 0.05) car.speed = 0;

    const targetSteer = carBlocked ? 0 : (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    car.steer = lerp(car.steer, targetSteer, Math.min(1, dt * 10));
    const dirSign = car.speed >= -0.2 ? 1 : -1;
    const turnRate = clamp(Math.abs(car.speed) / 2.8, 0, 1) * (inWater ? d.turnMul * 0.85 : d.turnMul);
    car.heading += car.steer * turnRate * dirSign * dt;

    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const rxv = Math.cos(car.heading), rzv = -Math.sin(car.heading);
    const prevY = car.y;
    const prevRamp = getRampInfo(car.x, car.z);

    car.x += fx * car.speed * dt;
    car.z += fz * car.speed * dt;

    // محدوده شناور بویه‌های دریا (جزیره بزرگ و دلباز!)
    const radDist = Math.hypot(car.x / (car.x > 0 ? 86.0 : 72.0), car.z / (car.z < 0 ? 94.0 : 66.0));
    if (radDist > 1.0) {
      car.x /= radDist; car.z /= radDist;
      car.speed *= 0.4;
    }

    // ارتفاع سطح + تعلیق ۴ چرخ روی تپه‌ها و رمل‌ها!
    const curRamp = getRampInfo(car.x, car.z);
    const groundH = Math.max(SEA_Y - 0.65, getSurfaceHeight(car.x, car.z, car.y));

    if (!car.onGround) {
      car.vy -= 26.0 * dt;
      car.y += car.vy * dt;
      if (car.y <= groundH) {
        if (car.vy < -5.5) {
          car.squash = 0.78;
          camShake = Math.min(0.32, Math.abs(car.vy) * 0.022);
          Sound.hit(0.6);
        }
        car.y = groundH; car.vy = 0; car.onGround = true;
      }
    } else {
      if (prevRamp && !curRamp && prevRamp.t > 0.72 && Math.abs(car.speed) > 4.5) {
        car.onGround = false; car.vy = Math.abs(car.speed) * 0.64;
        Sound.blip(220, 560, 0.22, "triangle", 0.08);
      } else if (groundH < prevY - 0.55) {
        car.onGround = false; car.vy = 0;
      } else {
        car.y = lerp(car.y, groundH, Math.min(1, dt * 16));
      }
    }

    // خواندن ارتفاع دقیق زیر هر ۴ چرخ برای شیب واقعی بدنه (Pitch & Roll)!
    const wOffsets = [
      [-d.wheelX,  d.wheelZ], // FL
      [ d.wheelX,  d.wheelZ], // FR
      [-d.wheelX, -d.wheelZ], // RL
      [ d.wheelX, -d.wheelZ]  // RR
    ];
    for (let i = 0; i < 4; i++) {
      const [ox, oz] = wOffsets[i];
      const wx = car.x + rxv * ox + fx * oz;
      const wz = car.z + rzv * ox + fz * oz;
      car.wheelY[i] = Math.max(SEA_Y - 0.65, getSurfaceHeight(wx, wz, car.y));
    }
    const frontAvg = (car.wheelY[0] + car.wheelY[1]) * 0.5;
    const rearAvg  = (car.wheelY[2] + car.wheelY[3]) * 0.5;
    const leftAvg  = (car.wheelY[0] + car.wheelY[2]) * 0.5;
    const rightAvg = (car.wheelY[1] + car.wheelY[3]) * 0.5;

    const slopePitch = -Math.atan2(frontAvg - rearAvg, d.wheelZ * 2);
    const slopeRoll  =  Math.atan2(leftAvg - rightAvg, d.wheelX * 2);

    const isBikeNow = !!d.isBike;
    const wheelieActive = isBikeNow && (keys.boost || cbWheelieBtnHeld) && car.fuel > 0.01 && Math.abs(car.speed) > 1.2;
    const targetPitch = (car.onGround ? slopePitch : clamp(-car.vy * 0.025, -0.35, 0.35))
                      + (wheelieActive ? -0.36 : (keys.up ? (isBikeNow ? -0.09 : -0.05) : car.braking ? (isBikeNow ? 0.10 : 0.065) : 0));
    const targetRoll = (car.onGround ? (isBikeNow ? slopeRoll * 0.35 : slopeRoll) : 0)
                     - car.steer * clamp(car.speed / (isBikeNow ? 9.5 : 12), -1, 1) * (isBikeNow ? 0.38 : 0.085);

    car.pitch = lerp(car.pitch, targetPitch, Math.min(1, dt * 10));
    car.roll  = lerp(car.roll,  targetRoll,  Math.min(1, dt * 10));
    car.squash = lerp(car.squash, 1.0, Math.min(1, dt * 10));
    car.wheelSpin += car.speed * dt * (1.0 / d.wheelY);
    car.honkTimer = Math.max(0, car.honkTimer - dt);

    // تشخیص توقف ماشین فعال داخل جایگاه پارکینگ
    const curBay = findBay(car.x, car.z);
    if (curBay !== car.parkedBay) {
      if (curBay !== -1 && car.parkedBay === -1) {
        parkNotifyTimer = 2.0;
        Sound.blip(520, 740, 0.12, "sine", 0.05);
      }
      car.parkedBay = curBay;
      refreshCarTabs();
    }
    parkNotifyTimer = Math.max(0, parkNotifyTimer - dt);

    // برخورد با ستون‌های فولادی پارکینگ
    for (const pl of PARKING_PILLARS) {
      const dx = car.x - pl.x, dz = car.z - pl.z;
      const dist = Math.hypot(dx, dz), minDist = pl.r + d.radius;
      if (dist < minDist && dist > 0.001) {
        car.x = pl.x + (dx / dist) * minDist;
        car.z = pl.z + (dz / dist) * minDist;
        if (Math.abs(car.speed) > 3) { Sound.hit(0.7); camShake = Math.max(camShake, 0.12); }
        car.speed *= 0.3;
      }
    }

    // برخورد با ستون‌ها و سکوی مرکزی پمپ بنزین
    for (const pl of GAS_PILLARS) {
      const dx = car.x - pl.x, dz = car.z - pl.z;
      const dist = Math.hypot(dx, dz), minDist = pl.r + d.radius;
      if (dist < minDist && dist > 0.001) {
        car.x = pl.x + (dx / dist) * minDist;
        car.z = pl.z + (dz / dist) * minDist;
        if (Math.abs(car.speed) > 3) { Sound.hit(0.7); camShake = Math.max(camShake, 0.12); }
        car.speed *= 0.3;
      }
    }
    const giXMin = GAS.x - 2.45 - d.radius, giXMax = GAS.x + 2.45 + d.radius;
    const giZMin = GAS.z - 0.66 - d.radius, giZMax = GAS.z + 0.66 + d.radius;
    if (car.x > giXMin && car.x < giXMax && car.z > giZMin && car.z < giZMax) {
      const penL = car.x - giXMin, penR = giXMax - car.x;
      const penT = car.z - giZMin, penB = giZMax - car.z;
      const m = Math.min(penL, penR, penT, penB);
      if (m === penL) car.x = giXMin;
      else if (m === penR) car.x = giXMax;
      else if (m === penT) car.z = giZMin;
      else car.z = giZMax;
      if (Math.abs(car.speed) > 3) { Sound.hit(0.7); camShake = Math.max(camShake, 0.12); }
      car.speed *= -0.25;
    }
    // برخورد با ساختمان کافه، دیوارهای جانبی کارواش و دیوارهای تیونینگ‌شاپ
    const solidBoxes = [
      [CAFE.x - 1.9, CAFE.x + 3.3, CAFE.z - 2.0, CAFE.z + 2.0],
      [CARWASH.x - 4.1, CARWASH.x + 4.1, CARWASH.z - 2.55, CARWASH.z - 2.15],
      [CARWASH.x - 4.1, CARWASH.x + 4.1, CARWASH.z + 2.15, CARWASH.z + 2.55],
      [GOLD.x - 5.2, GOLD.x + 5.2, GOLD.z - 3.55, GOLD.z + 3.45],
    ];
    // کرکره بسته پارکینگ (مانع فیزیکی برای خودرو!)
    if (shutterOpen < 0.72) {
      solidBoxes.push([PARKING.x + 3.78, PARKING.x + 4.14, PARKING.z - 8.65, PARKING.z + 8.65]);
    }
    // برخورد خودرو با کرکره و دیوارهای سالن بولینگ
    if (bowlShutterOpen < 0.72) {
      solidBoxes.push([BOWL.x - 6.0, BOWL.x + 6.0, BOWL.z + 4.02, BOWL.z + 4.46]);
    }
    solidBoxes.push(
      [BOWL.x - 6.35, BOWL.x + 6.35, BOWL.z - 4.45, BOWL.z + 4.15],
      [BANK.x - 5.7, BANK.x + 5.7, BANK.z - 3.9, BANK.z + 4.1],
      [BIKE_SHOP.x - 4.7, BIKE_SHOP.x + 4.7, BIKE_SHOP.z - 3.65, BIKE_SHOP.z - 3.25],
      [POOL_CLUB.x - 16.5, POOL_CLUB.x + 16.5, POOL_CLUB.z - 10.6, POOL_CLUB.z - 8.6],
      [POOL_CLUB.x - 16.5, POOL_CLUB.x - 14.2, POOL_CLUB.z - 10.2, POOL_CLUB.z + 9.8],
      [BOXING_CLUB.x - 10.8, BOXING_CLUB.x + 10.8, BOXING_CLUB.z - 8.8, BOXING_CLUB.z - 8.0],
      [BOXING_CLUB.x - 10.8, BOXING_CLUB.x - 10.2, BOXING_CLUB.z - 8.8, BOXING_CLUB.z + 8.6],
      [PINGPONG_CLUB.x - 16.0, PINGPONG_CLUB.x + 16.0, PINGPONG_CLUB.z - 8.2, PINGPONG_CLUB.z - 7.2]
    );
    for (const [bx0, bx1, bz0, bz1] of solidBoxes) {
      const x0 = bx0 - d.radius, x1 = bx1 + d.radius, z0 = bz0 - d.radius, z1 = bz1 + d.radius;
      if (car.x > x0 && car.x < x1 && car.z > z0 && car.z < z1) {
        const pL = car.x - x0, pR = x1 - car.x, pT = car.z - z0, pB = z1 - car.z;
        const m = Math.min(pL, pR, pT, pB);
        if (m === pL) car.x = x0; else if (m === pR) car.x = x1; else if (m === pT) car.z = z0; else car.z = z1;
        car.speed *= -0.22;
      }
    }

    // برخورد با دیوارهای ویلای مدرن
    const hxMin = HOUSE.x - 6.8 - d.radius, hxMax = HOUSE.x + 6.4 + d.radius;
    const hzMin = HOUSE.z - 5.6 - d.radius, hzMax = HOUSE.z + 5.3 + d.radius;
    if (car.x > hxMin && car.x < hxMax && car.z > hzMin && car.z < hzMax) {
      const penL = car.x - hxMin, penR = hxMax - car.x;
      const penT = car.z - hzMin, penB = hzMax - car.z;
      const m = Math.min(penL, penR, penT, penB);
      if (m === penL) car.x = hxMin;
      else if (m === penR) car.x = hxMax;
      else if (m === penT) car.z = hzMin;
      else car.z = hzMax;
      if (Math.abs(car.speed) > 3) { Sound.hit(0.7); camShake = Math.max(camShake, 0.14); }
      car.speed *= -0.25;
    }

    // برخورد و اصطکاک ماشین‌های پارک‌شده + تشخیص نزدیک شدن برای تعویض (E)
    let closestIdx = -1, closestDist = 4.6;
    for (let i = 0; i < vehicles.length; i++) {
      if (i === activeIdx) continue;
      const o = vehicles[i];
      // آرام متوقف شدن اگر موقع پیاده شدن سرعت داشت
      if (Math.abs(o.speed) > 0.08) {
        o.x += Math.sin(o.heading) * o.speed * dt;
        o.z += Math.cos(o.heading) * o.speed * dt;
        o.speed *= Math.pow(0.03, dt);
        o.wheelSpin += o.speed * dt * (1.0 / o.def.wheelY);
        o.y = Math.max(SEA_Y - 0.65, getSurfaceHeight(o.x, o.z, o.y));
      } else {
        o.speed = 0;
        o.steer = lerp(o.steer, 0, Math.min(1, dt * 6));
        o.braking = false;
      }
      o.squash = lerp(o.squash, 1.0, Math.min(1, dt * 10));
      o.honkTimer = Math.max(0, o.honkTimer - dt);
      const targetOY = Math.max(SEA_Y - 0.65, getSurfaceHeight(o.x, o.z, o.y));
      o.y = lerp(o.y, targetOY, Math.min(1, dt * 10));

      // برخورد دو ماشین با یکدیگر
      const dx = car.x - o.x, dz = car.z - o.z;
      const dist = Math.hypot(dx, dz);
      const minCarD = d.radius + o.def.radius + 0.35;
      if (dist < minCarD && dist > 0.001 && Math.abs(car.y - o.y) < 1.8) {
        const nx = dx / dist, nz = dz / dist;
        const push = (minCarD - dist) * 0.6;
        car.x += nx * push; car.z += nz * push;
        o.x -= nx * push * 0.35; o.z -= nz * push * 0.35;
        if (Math.abs(car.speed) > 2.5) { Sound.hit(0.75); camShake = Math.max(camShake, 0.1); }
        car.speed *= 0.32;
      }

      if (dist < closestDist) {
        closestDist = dist;
        closestIdx = i;
      }
    }

    nearbyCarIdx = closestIdx;
    swapMode = "car";
    const dueCost = getPendingCost();
    const nearCafeCar = Math.hypot(car.x - (CAFE.x - 2.4), car.z - CAFE.z) < 5.0;
    const nearTuneCar = false;
    if (isWashing && car.dirt > 0.01 && !uiBlocked) {
      swapText.textContent = `🧼 در حال شستشو در کارواش... ${Math.round((1 - car.dirt) * 100)}%`;
      swapBtn.style.display = "none";
      swapToast.classList.add("visible");
    } else if (isRefueling && car.fuel < 99.9 && !uiBlocked) {
      swapText.textContent = `⛽ در حال بنزین زدن... ${Math.round(car.fuel)}% | ${fmtToman(dueCost)}`;
      swapBtn.style.display = "none";
      swapToast.classList.add("visible");
    } else if (car.fuel <= 0.01 && !uiBlocked) {
      if (fuelCans > 0) {
        swapMode = "can";
        swapText.textContent = "⛽ بنزین تمام شد! گالن یدک داری";
        swapBtn.textContent = "استفاده از گالن (F)";
      } else {
        swapMode = "gas";
        swapText.textContent = "⛽ بنزین تمام شد!";
        swapBtn.textContent = "رفتن به جایگاه ۱۱۰";
      }
      swapBtn.style.display = "inline-block";
      swapToast.classList.add("visible");
    } else if (nearTuneCar && !uiBlocked) {
      swapMode = "tune";
      swapText.textContent = "🔧 وارد تیونینگ‌شاپ شدی!";
      swapBtn.textContent = "باز کردن تیونینگ (T)";
      swapBtn.style.display = "inline-block";
      swapToast.classList.add("visible");
    } else if (nearCafeCar && !uiBlocked) {
      swapMode = "cafe";
      swapText.textContent = "🔩 کنار بازرگانی محسن جعفری هستی";
      swapBtn.textContent = "ورود به مغازه (B)";
      swapBtn.style.display = "inline-block";
      swapToast.classList.add("visible");
    } else if (dueCost >= 1000 && !uiBlocked) {
      swapMode = "pos";
      swapText.textContent = washDoneTimer > 0
        ? `✨ ماشین برق افتاد! مبلغ: ${fmtToman(dueCost)}`
        : (isRefueling ? `✅ باک پُر شد! مبلغ: ${fmtToman(dueCost)}` : `💳 صورت‌حساب جایگاه ۱۱۰: ${fmtToman(dueCost)}`);
      swapBtn.textContent = "پرداخت با کارتخوان (P)";
      swapBtn.style.display = "inline-block";
      swapToast.classList.add("visible");
    } else if (fuelFullTimer > 0 && !uiBlocked) {
      swapText.textContent = "✅ باک پُر شد و تسویه است!";
      swapBtn.style.display = "none";
      swapToast.classList.add("visible");
    } else if (nearbyCarIdx !== -1 && !uiBlocked) {
      swapText.textContent = `نزدیک ${vehicles[nearbyCarIdx].def.name} هستی`;
      swapBtn.textContent = "سوار شو (E)";
      swapBtn.style.display = "inline-block";
      swapToast.classList.add("visible");
    } else if (parkNotifyTimer > 0 && !uiBlocked) {
      swapText.textContent = "✅ عالی! ماشین داخل پارکینگ پارک شد";
      swapBtn.style.display = "none";
      swapToast.classList.add("visible");
    } else {
      swapToast.classList.remove("visible");
    }

    // تشخیص منطقه و نمایش آن
    car.biome = getBiomeAt(car.x, car.z, car.y);
    const bLabel = BIOME_LABELS[car.biome] || BIOME_LABELS.hub;
    if (biomeEl.textContent !== bLabel) biomeEl.textContent = bLabel;
    const activeKey = car.biome === "water" ? "sea" : car.biome;

    // ذرات مخصوص هر منطقه (آب‌پاش دریا، شن طلایی کویر، خاک و برگ جنگل، شعله توربو!)
    if (car.onGround && Math.abs(car.speed) > 2.2 && Math.random() < (useBoost || inWater ? 0.96 : 0.55)) {
      const side = (Math.random() > 0.5 ? 1 : -1) * 0.85;
      const px = car.x - fx * 1.35 + rxv * side;
      const pz = car.z - fz * 1.35 + rzv * side;
      let pCol = "#ffe3c7";
      if (useBoost && !inWater) pCol = Math.random() > 0.5 ? (car.def.boostColA || "#ff9f1c") : (car.def.boostColB || "#ff5e3a");
      else if (inWater) pCol = Math.random() > 0.4 ? "#e0fbff" : "#56cfe1";
      else if (car.biome === "desert") pCol = Math.random() > 0.4 ? "#f4c97a" : "#dfab59";
      else if (car.biome === "forest") pCol = Math.random() > 0.5 ? "#7a5436" : "#52b788";
      spawnParticle(
        px, (inWater ? SEA_Y + 0.15 : car.y + 0.25), pz,
        -fx * 1.2 + (Math.random() - 0.5) * 2.2,
        (inWater ? 2.4 : 1.1) + Math.random() * 1.6,
        -fz * 1.2 + (Math.random() - 0.5) * 2.2,
        pCol, inWater ? 0.45 : 0.42, inWater ? 1.35 : (useBoost ? 1.2 : 0.9)
      );
    }

    // برخورد نرم با عناصر ثابت
    for (const s of STATIC_PROPS) {
      if (s.r <= 0) continue;
      const dx = car.x - s.x, dz = car.z - s.z;
      const dist = Math.hypot(dx, dz), minDist = s.r + 1.18;
      if (dist < minDist && dist > 0.001 && car.y < s.y + 3.0) {
        car.x = s.x + (dx / dist) * minDist;
        car.z = s.z + (dz / dist) * minDist;
        if (Math.abs(car.speed) > 3) { Sound.hit(0.7); camShake = Math.max(camShake, 0.12); }
        car.speed *= 0.35;
      }
    }

    // برخورد با اشیای تخریب‌پذیر (پین، آجر، جعبه، مخروط)
    const fX = car.x + fx * 0.95, fZ = car.z + fz * 0.95;
    const rX = car.x - fx * 0.95, rZ = car.z - fz * 0.95;
    for (const p of props) {
      p.hitCooldown = Math.max(0, p.hitCooldown - dt);
      for (const [cx, cz] of [[fX, fZ], [rX, rZ]]) {
        const dx = p.x - cx, dz = p.z - cz;
        const dist = Math.hypot(dx, dz), minDist = p.radius + 1.12;
        if (dist < minDist && Math.abs(p.y - (car.y + 0.8)) < 1.7) {
          const nx = dist > 0.001 ? dx / dist : fx, nz = dist > 0.001 ? dz / dist : fz;
          const imp = Math.max(3.8, Math.abs(car.speed)) * 1.15;
          p.x += nx * (minDist - dist) * 0.9; p.z += nz * (minDist - dist) * 0.9;
          p.vx += nx * imp / p.mass + fx * car.speed * 0.35;
          p.vz += nz * imp / p.mass + fz * car.speed * 0.35;
          p.vy += 3.2 + Math.random() * 2.5;
          p.vrx += (Math.random() - 0.5) * 14; p.vrz += (Math.random() - 0.5) * 14;
          p.knocked = true;
          if (p.hitCooldown <= 0) { Sound.hit(imp * 0.08); p.hitCooldown = 0.25; }
        }
      }
    }
    // دومینو بین اشیا
    for (let i = 0; i < props.length; i++) {
      const a = props[i];
      const sA = Math.hypot(a.vx, a.vz);
      if (sA < 0.8) continue;
      for (let j = i + 1; j < props.length; j++) {
        const b = props[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz), md = a.radius + b.radius + 0.08;
        if (d < md && d > 0.001) {
          const nx = dx / d, nz = dz / d;
          b.vx += nx * sA * 0.62; b.vz += nz * sA * 0.62;
          b.vy = Math.max(b.vy, 2.2);
          b.vrx += (Math.random() - 0.5) * 10; b.vrz += (Math.random() - 0.5) * 10;
          b.knocked = true; a.vx *= 0.72; a.vz *= 0.72;
        }
      }
    }
    for (const p of props) {
      const groundP = getTerrainHeight(p.x, p.z) + p.halfH * (p.knocked ? 0.62 : 1.0);
      if (p.vy !== 0 || p.y > groundP + 0.02) p.vy -= 22.0 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.rx += p.vrx * dt; p.ry += p.vry * dt; p.rz += p.vrz * dt;
      if (p.y < groundP) {
        p.y = groundP;
        p.vy = p.vy < -1.5 ? -p.vy * 0.34 : 0;
        p.vx *= Math.pow(0.08, dt); p.vz *= Math.pow(0.08, dt);
        p.vrx *= Math.pow(0.04, dt); p.vrz *= Math.pow(0.04, dt);
      }
      if (p.knocked && p.y <= groundP + 0.04 && Math.abs(p.vrx) < 1.2 && p.type !== "crate") {
        p.rx = lerp(p.rx, Math.PI * 0.45, Math.min(1, dt * 4.5));
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      if (pt.life <= 0) { particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt; pt.vy -= 2.5 * dt;
    }

    // بررسی ورود به مناطق تعاملی
    let foundZone = null;
    for (const z of ZONES) {
      if (Math.hypot(car.x - z.x, car.z - z.z) < z.radius) { foundZone = z; break; }
    }
    if (foundZone !== activeZone) {
      activeZone = foundZone;
      if (activeZone) {
        document.getElementById("zp-title").textContent = activeZone.title;
        document.getElementById("zp-sub").textContent = activeZone.desc;
        zonePrompt.classList.add("visible");
        Sound.blip(440, 660, 0.12, "sine", 0.05);
      } else zonePrompt.classList.remove("visible");
    }

    for (const c of CLOUDS) { c.x += c.spd * dt; if (c.x > 64) c.x = -64; }
    Sound.updateEngine(car.fuel > 0.01 ? (Math.abs(car.speed) / (car.def.isBike ? 34 : 24)) * car.def.basePitch : 0, useBoost || cbWheelieBtnHeld, inWater, !!car.def.isBike);
    camShake = Math.max(0, camShake - dt * 1.4);
  }

  function updateHUD() {
    if (cbBar) {
      const refX = walkMode ? player.x : car.x, refZ = walkMode ? player.z : car.z;
      const nearBikeShop = Math.hypot(refX - BIKE_SHOP.x, refZ - BIKE_SHOP.z) < 7.5;
      const showCB = !wardrobeOpen && !goldOpen && !bankOpen && !vaultOpen && (activeIdx === 5 || nearBikeShop);
      cbBar.style.display = showCB ? "flex" : "none";
    }
    scoreEl.textContent = `${props.filter((p) => p.knocked).length} / ${props.length}`;
    speedEl.textContent = `${Math.round(Math.abs(car.speed) * 4.5)} km/h`;
    const f = Math.round(clamp(car.fuel, 0, 100));
    fuelVal.textContent = `${f}%`;
    fuelFill.style.width = `${f}%`;
    fuelFill.style.background = f <= 25 ? "#ef4444" : (f <= 50 ? "#f59e0b" : "#22c55e");
    fuelPill.classList.toggle("low", f <= 25 && !isRefueling);
    fuelPill.classList.toggle("refueling", isRefueling && f < 100);
    const due = getPendingCost();
    walletVal.textContent = due >= 1000
      ? `بدهی: ${Math.round(due).toLocaleString("fa-IR")} ت`
      : `${Math.round(wallet).toLocaleString("fa-IR")} ت`;
    walletPill.classList.toggle("unpaid", due >= 1000);
    canCountEl.textContent = String(fuelCans);
    canBtn.classList.toggle("show", fuelCans > 0);
    // (ریموت قفل مرکزی بنا به درخواست کاربر حذف شد)
    if (cockpitMode) {
      const kmh = Math.round(Math.abs(car.speed) * 4.5);
      ccSpeedNum.textContent = String(kmh);
      ccFuelVal.textContent = `⛽ ${f}%`;
      ccFuelVal.style.color = f <= 25 ? "#ef4444" : (f <= 50 ? "#f59e0b" : "#4ade80");
      cockpitWheel.style.transform = `rotate(${(-car.steer * 85).toFixed(1)}deg)`;
      const blinkOn = Math.sin(elapsed * 9.0) > 0;
      ccSigL.classList.toggle("on", (hazards || sigLeft) && blinkOn);
      ccSigR.classList.toggle("on", (hazards || sigRight) && blinkOn);
      ccHigh.classList.toggle("on", lightMode === 1 || (lightMode === 0 && THEMES[themeIdx].dayMix < 0.6));
      ccLock.classList.remove("on");
    }
  }

  // ---------- 14. رسم صحنه ----------
  const tmpModel = new Float32Array(16);

  function drawMesh(mesh, modelMat, tint = [1, 1, 1], alpha = 1.0, emissive = 0.0) {
    gl.uniformMatrix4fv(mLoc.uModel, false, modelMat);
    gl.uniform3fv(mLoc.uTint, tint);
    gl.uniform1f(mLoc.uAlpha, alpha);
    gl.uniform1f(mLoc.uEmissive, emissive);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
    gl.enableVertexAttribArray(mLoc.aPos);
    gl.vertexAttribPointer(mLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normBuf);
    gl.enableVertexAttribArray(mLoc.aNorm);
    gl.vertexAttribPointer(mLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.colBuf);
    gl.enableVertexAttribArray(mLoc.aColor);
    gl.vertexAttribPointer(mLoc.aColor, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }

  function drawShadow(x, y, z, sx, sz, rotY, opacity) {
    gl.uniform3f(sLoc.uCenter, x, y, z);
    gl.uniform1f(sLoc.uScaleX, sx);
    gl.uniform1f(sLoc.uScaleZ, sz);
    gl.uniform1f(sLoc.uRotY, rotY);
    gl.uniform1f(sLoc.uOpacity, opacity);
    gl.drawArrays(gl.TRIANGLES, 0, shadowQuad.count);
  }

  // پیش‌رندر تصویر رنگی جزیره روی مینی‌مپ (برای سرعت فوق‌العاده!)
  const mmCanvas = document.getElementById("minimap");
  const mmCtx = mmCanvas.getContext("2d");
  const mmBase = document.createElement("canvas");
  mmBase.width = mmCanvas.width; mmBase.height = mmCanvas.height;
  const MM_SPAN = 232;
  (() => {
    const ctx = mmBase.getContext("2d");
    const w = mmBase.width, h = mmBase.height;
    const img = ctx.createImageData(w, h);
    for (let py = 0; py < h; py++) {
      const wz = ((py / h) - 0.5) * MM_SPAN;
      for (let px = 0; px < w; px++) {
        const wx = ((px / w) - 0.5) * MM_SPAN;
        const th = getTerrainHeight(wx, wz);
        let r = 20, g = 115, b = 175; // اقیانوس
        if (th > SEA_Y) {
          if (th < SEA_Y + 0.35) { r = 228; g = 204; b = 148; } // ساحل شنی
          else if (wx > 14) { r = 226; g = 178; b = 104; }     // کویر
          else if (wx < -8 && wz < 16) { r = 74; g = 148; b = 78; } // جنگل
          else { r = 205; g = 160; b = 118; }                   // مرکز
        } else if (th > SEA_Y - 0.65) { r = 45; g = 185; b = 195; } // کم‌عمق
        const idx = (py * w + px) * 4;
        img.data[idx] = r; img.data[idx + 1] = g; img.data[idx + 2] = b; img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const rx = (x) => w / 2 + (x / MM_SPAN) * w, rz = (z) => h / 2 + (z / MM_SPAN) * h;
    // اسکله
    ctx.fillStyle = "#8a5a35";
    ctx.fillRect(rx(PIER.x - 2.4), rz(PIER.z - 8.75), (4.8 / MM_SPAN) * w, (17.5 / MM_SPAN) * h);
    // شبکه جاده‌های آسفالته عریض
    ctx.fillStyle = "#334155";
    ctx.fillRect(rx(-25.0), rz(-17.5), (52.0 / MM_SPAN) * w, (4.0 / MM_SPAN) * h);
    ctx.fillRect(rx(-25.0), rz(19.5),  (44.0 / MM_SPAN) * w, (4.0 / MM_SPAN) * h);
    ctx.fillRect(rx(-22.6), rz(-17.5), (4.0 / MM_SPAN) * w, (41.0 / MM_SPAN) * h);
    ctx.fillRect(rx(-6.0),  rz(-17.5), (4.0 / MM_SPAN) * w, (41.0 / MM_SPAN) * h);
    ctx.fillRect(rx(9.8),   rz(-17.5), (4.0 / MM_SPAN) * w, (41.0 / MM_SPAN) * h);
    // بلوار شمالی طلافروشی سلطنتی و میدان دلباز آن
    ctx.fillRect(rx(-20.5), rz(-40.3), (42.0 / MM_SPAN) * w, (4.2 / MM_SPAN) * h);
    ctx.fillRect(rx(-2.6),  rz(-42.5), (5.2 / MM_SPAN) * w, (15.5 / MM_SPAN) * h);
    ctx.fillStyle = "#d6cfc2";
    ctx.fillRect(rx(-9.5),  rz(-51.8), (19.0 / MM_SPAN) * w, (13.0 / MM_SPAN) * h);
    const drawPad = (obj, fill, stroke) => {
      ctx.fillStyle = fill; ctx.strokeStyle = stroke; ctx.lineWidth = 1.4;
      ctx.fillRect(rx(obj.x - obj.halfW), rz(obj.z - obj.halfL), (obj.halfW * 2 / MM_SPAN) * w, (obj.halfL * 2 / MM_SPAN) * h);
      ctx.strokeRect(rx(obj.x - obj.halfW), rz(obj.z - obj.halfL), (obj.halfW * 2 / MM_SPAN) * w, (obj.halfL * 2 / MM_SPAN) * h);
    };
    drawPad(PARKING, "#4b5563", "#facc15");
    ctx.fillStyle = "#f8fafc"; ctx.strokeStyle = "#ff5e3a"; ctx.lineWidth = 1.3;
    ctx.fillRect(rx(HOUSE.x - 5.4), rz(HOUSE.z - 4.6), (8.2 / MM_SPAN) * w, (8.8 / MM_SPAN) * h);
    ctx.strokeRect(rx(HOUSE.x - 5.4), rz(HOUSE.z - 4.6), (8.2 / MM_SPAN) * w, (8.8 / MM_SPAN) * h);
    ctx.fillStyle = "#06b6d4";
    ctx.fillRect(rx(HOUSE.x + 3.6), rz(HOUSE.z + 0.9), (3.1 / MM_SPAN) * w, (3.4 / MM_SPAN) * h);
    drawPad(GAS, "#dc2626", "#facc15");
    drawPad(CAFE, "#92400e", "#fef08a");
    drawPad(CARWASH, "#0284c7", "#67e8f9");
    drawPad(GOLD, "#422006", "#fde047");
    drawPad(BOWL, "#0284c7", "#facc15");
    drawPad(BANK, "#052e16", "#4ade80");
    drawPad(GOLF, "#16a34a", "#facc15");
    drawPad(WARDROBE, "#0f172a", "#38bdf8");
    drawPad(BIKE_SHOP, "#18181b", "#facc15");
    drawPad(POOL_CLUB, "#0891b2", "#fef08a");
    drawPad(BOXING_CLUB, "#450a0a", "#facc15");
    ctx.fillStyle = "#334155";
    ctx.fillRect(rx(-26.5), rz(-54.3), (53.0 / MM_SPAN) * w, (4.6 / MM_SPAN) * h);
    ctx.fillRect(rx(-2.5),  rz(-74.0), (5.0 / MM_SPAN) * w, (25.5 / MM_SPAN) * h);
    ctx.fillRect(rx(-41.0), rz(-48.3), (19.0 / MM_SPAN) * w, (4.6 / MM_SPAN) * h);
    ctx.fillRect(rx(17.5),  rz(-82.2), (14.5 / MM_SPAN) * w, (4.5 / MM_SPAN) * h);
    ctx.fillRect(rx(-22.1), rz(-55.5), (4.2 / MM_SPAN) * w, (17.5 / MM_SPAN) * h);
    ctx.fillRect(rx(18.9),  rz(-53.5), (4.2 / MM_SPAN) * w, (15.5 / MM_SPAN) * h);
    // گنگ‌وی ثابت اسکله + نشانگر متحرک ابرکشتی ۲ طبقه در دریا
    ctx.fillStyle = "#b91c1c";
    ctx.fillRect(rx(YACHT.dockX - 1.5), rz(37.7), (3.0 / MM_SPAN) * w, (7.8 / MM_SPAN) * h);
    // به روزرسانی نشانگر ابرکشتی ۲ طبقه روی مینی‌مپ (هرجا حرکت کند!)
    drawPad({ x: YACHT.x, z: YACHT.z, halfW: 9.0, halfL: 3.4 }, "#0b1f3a", "#facc15");
  })();

  function drawMinimap() {
    const w = mmCanvas.width, h = mmCanvas.height;
    mmCtx.clearRect(0, 0, w, h);
    mmCtx.drawImage(mmBase, 0, 0);
    for (const z of ZONES) {
      mmCtx.fillStyle = z.color;
      mmCtx.beginPath();
      mmCtx.arc(w / 2 + (z.x / MM_SPAN) * w, h / 2 + (z.z / MM_SPAN) * h, 5.0, 0, Math.PI * 2);
      mmCtx.fill();
    }
    for (let i = 0; i < vehicles.length; i++) {
      if (i === activeIdx) continue;
      const v = vehicles[i];
      mmCtx.fillStyle = v.def.color; mmCtx.strokeStyle = "#fff"; mmCtx.lineWidth = 1.1;
      mmCtx.beginPath();
      mmCtx.arc(w / 2 + (v.x / MM_SPAN) * w, h / 2 + (v.z / MM_SPAN) * h, 3.6, 0, Math.PI * 2);
      mmCtx.fill(); mmCtx.stroke();
    }
    // ماشین فعال (یا بازیکن پیاده)
    const mx = walkMode ? player.x : car.x, mz = walkMode ? player.z : car.z, mh = walkMode ? player.heading : car.heading;
    mmCtx.save();
    mmCtx.translate(w / 2 + (mx / MM_SPAN) * w, h / 2 + (mz / MM_SPAN) * h);
    mmCtx.rotate(-mh + Math.PI);
    mmCtx.fillStyle = walkMode ? "#111827" : car.def.color; mmCtx.strokeStyle = walkMode ? "#facc15" : "#fff"; mmCtx.lineWidth = 2;
    mmCtx.beginPath(); mmCtx.moveTo(0, -6.5); mmCtx.lineTo(5.0, 5.5); mmCtx.lineTo(-5.0, 5.5); mmCtx.closePath();
    mmCtx.fill(); mmCtx.stroke();
    mmCtx.restore();
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(window.innerWidth * dpr), h = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener("resize", resize);
  resize();

  let lastTime = performance.now(), elapsed = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    if (vaultOpen) {
      lastTime = now;
      if (vaultAlarmTimer > 0) {
        vaultAlarmTimer = Math.max(0, vaultAlarmTimer - 0.016);
        if (alarmFlashEl) alarmFlashEl.style.opacity = Math.sin(now * 0.022) > 0 ? "0.42" : "0.06";
        if (vaultAlarmTimer <= 0) stopVaultAlarm();
      }
      return;
    }
    const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000)); // dt منفی نباشد (ورودی rAF قدیمی‌تر از lastTime)
    lastTime = now; elapsed += dt;
    if (droneCamOn) { keys.up = keys.down = keys.left = keys.right = keys.boost = keys.jump = false; updateDrone(dt); }
    else if (DRONE.mode === "returning") { returnDrone(dt); }

    stepPhysics(dt);
    updateHUD();

    const baseTheme = THEMES[themeIdx];
    const wMode = weatherIdx;
    const lBoost = lightningAlpha * 0.65;
    const skyFog = [
      clamp(lerp(baseTheme.skyFog[0], wMode === 1 ? 0.30 : (wMode === 2 ? 0.78 : (wMode === 3 ? 0.76 : baseTheme.skyFog[0])), wMode ? 0.65 : 0) + lBoost, 0, 1),
      clamp(lerp(baseTheme.skyFog[1], wMode === 1 ? 0.36 : (wMode === 2 ? 0.84 : (wMode === 3 ? 0.62 : baseTheme.skyFog[1])), wMode ? 0.65 : 0) + lBoost, 0, 1),
      clamp(lerp(baseTheme.skyFog[2], wMode === 1 ? 0.45 : (wMode === 2 ? 0.92 : (wMode === 3 ? 0.38 : baseTheme.skyFog[2])), wMode ? 0.65 : 0) + lBoost, 0, 1),
    ];
    const theme = {
      ...baseTheme,
      skyFog,
      sunCol: baseTheme.sunCol.map((c) => clamp(c * (wMode === 1 ? 0.62 : (wMode === 3 ? 0.85 : 1.0)) + lBoost, 0, 1.5)),
      dayMix: wMode === 1 ? Math.min(baseTheme.dayMix, 0.48) : baseTheme.dayMix,
    };
    const fogNearVal = wMode === 3 ? 34 : (wMode === 1 ? 52 : (wMode === 2 ? 60 : 88));
    const fogFarVal  = wMode === 3 ? 115 : (wMode === 1 ? 160 : (wMode === 2 ? 175 : 235));
    gl.clearColor(theme.skyFog[0], theme.skyFog[1], theme.skyFog[2], 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    let shakeEye, viewTarget;
    let camFov = 45 * Math.PI / 180;
    const focusX = walkMode ? player.x : car.x;
    const focusY = walkMode ? player.y : car.y;
    const focusZ = walkMode ? player.z : car.z;
    if (cctvIdx >= 0) {
      const cam = CCTV_CAMS[cctvIdx];
      const sweep = Math.sin(elapsed * cam.sweepSpd) * cam.sweepZ;
      if (cam.indoor === 6) {
        // CAM-09 پویا: هرجا ابرکشتی ۲ طبقه حرکت کند دنبالش می‌کند!
        const ch = Math.cos(YACHT.heading), sh = Math.sin(YACHT.heading);
        shakeEye = [YACHT.x - sh * 14.5 + ch * sweep * 0.8, SEA_Y + 8.6, YACHT.z - ch * 14.5 - sh * sweep * 0.8];
        viewTarget = [YACHT.x, SEA_Y + 3.2, YACHT.z];
      } else {
        shakeEye = [cam.pos[0], cam.pos[1], cam.pos[2]];
        viewTarget = [cam.look[0], cam.look[1], cam.look[2] + sweep];
      }
      camFov = 58 * Math.PI / 180;
      const dNow = new Date();
      cctvClockEl.textContent = dNow.toLocaleTimeString("fa-IR", { hour12: false });
      if (cam.indoor === 1) cctvCountEl.textContent = "امنیت ویلا · نشیمن و آشپزخانه";
      else if (cam.indoor === 2) cctvCountEl.textContent = "امنیت ویلا · اتاق گیمینگ RGB طبقه ۲";
      else if (cam.indoor === 4) cctvCountEl.textContent = cafeAlarmTimer > 0 ? "🚨 هشدار آژیر در بازرگانی محسن جعفری!" : "امنیت بازرگانی محسن جعفری · پیچ و مهره و میز مدیریت";
      else if (cam.indoor === 5) cctvCountEl.textContent = "سالن بولینگ VIP · ۳ لاین حرفه‌ای";
      else if (cam.indoor === 6) cctvCountEl.textContent = "ابرکشتی لاکچری · اتاق خواب مستر و خزانه الماس و دلار";
      else if (cam.indoor === 7) cctvCountEl.textContent = goldAlarmTimer > 0 ? "🚨 هشدار آژیر فعال در طلافروشی!" : "امنیت طلافروشی سلطنتی · ویترین، در کوچک و گاوصندوق";
    else if (cam.indoor === 8) cctvCountEl.textContent = bankAlarmTimer > 0 ? "🚨 هشدار آژیر خزانه بانک مرکزی!" : "امنیت بانک مرکزی · ۲ عابر بانک و خزانه دایره‌ای";
    else if (cam.indoor === 9) cctvCountEl.textContent = `باشگاه گلف سلطنتی · حفره ${golfHoleIdx + 1}/۳ · ضربه: ${golfStrokes}`;
    else if (cam.indoor === 10) cctvCountEl.textContent = `اتاق پرو بتمن · لباس فعلی: ${getSuitObj(equippedSuitId).name}`;
      else if (cam.indoor === 3) {
        const due = getPendingCost();
        cctvCountEl.textContent = due >= 1000 ? `جایگاه ۱۱۰ · پرداخت‌نشده: ${fmtToman(due)}` : "جایگاه ۱۱۰ · پمپ و کارتخوان آماده";
      }
      else {
        const parkedN = vehicles.filter((v) => findBay(v.x, v.z) !== -1).length;
        cctvCountEl.textContent = `پارک‌شده: ${parkedN} / ${vehicles.length}`;
      }
    } else if (droneCamOn && !cafeOpen && !bankOpen && !golfOpen) {
      // دوربین تعقیب پهپاد: از پشت سر پهپاد، کمی بالاتر، به سمت جلو نگاه می‌کند
      const dfx = -Math.sin(DRONE.yaw), dfz = -Math.cos(DRONE.yaw);
      const desiredEye = [DRONE.x - dfx * 4.5, DRONE.y + 1.8, DRONE.z - dfz * 4.5];
      const desiredLook = [DRONE.x + dfx * 2, DRONE.y - 0.2, DRONE.z + dfz * 2];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 14.0));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 16.0));
      }
      shakeEye = camPos; viewTarget = camTarget;
      camFov = 62 * Math.PI / 180;
    } else if (cafeOpen) {
      // دوربین داخل بازرگانی محسن جعفری رو به قفسه‌های پیچ و مهره، پیشخوان و میز مدیریت!
      const desiredEye = [CAFE.x - 5.2, CAFE.y + 3.25, CAFE.z - 0.85];
      const desiredLook = [CAFE.x + 1.85, CAFE.y + 1.15, CAFE.z + 0.55];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.5));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 7.0));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (bankOpen) {
      const isVault = bankTab === "vault";
      const desiredEye = [BANK.x + (isVault ? 0.5 : 0.0), BANK.y + (isVault ? 3.8 : 4.2), BANK.z + (isVault ? 5.8 : 11.4)];
      const desiredLook = [BANK.x, BANK.y + (isVault ? 1.5 : 1.8), BANK.z + (isVault ? -1.4 : 3.2)];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.0));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 6.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (golfOpen) {
      const [cx, cz] = getGolfCupWorld();
      const dir = getGolfAimDir();
      const desiredEye = golfBall.moving
        ? [golfBall.x - golfBall.vx * 0.45 + 1.4, Math.max(GOLF.y + 4.4, golfBall.y + 3.8), golfBall.z - golfBall.vz * 0.45 + 6.4]
        : [golfBall.x - Math.sin(dir) * 5.8, GOLF.y + 3.6, golfBall.z - Math.cos(dir) * 5.8 + 1.6];
      const desiredLook = golfBall.moving
        ? [golfBall.x, Math.max(GOLF.deckY + 0.2, golfBall.y), golfBall.z]
        : [lerp(golfBall.x, cx, 0.52), GOLF.deckY + 0.45, lerp(golfBall.z, cz, 0.52)];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.0));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 7.0));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (golfCartMode) {
      const chC = Math.cos(golfCart.heading), shC = Math.sin(golfCart.heading);
      const desiredEye = [golfCart.x - shC * 6.4, golfCart.y + 3.4, golfCart.z - chC * 6.4];
      const desiredLook = [golfCart.x + shC * 2.8, golfCart.y + 1.0, golfCart.z + chC * 2.8];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.5));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 7.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (poolOpen && poolView === "locker") {
      const desiredEye = [POOL_CLUB.x - 6.0 + Math.sin(camYawOffset)*1.2, POOL_CLUB.y + 3.05, POOL_CLUB.z + 5.8];
      const desiredLook = [POOL_CLUB.x - 12.6, POOL_CLUB.y + 1.42, POOL_CLUB.z - 2.6];
      for (let i = 0; i < 3; i++) { camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 9.0)); camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 9.0)); }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (poolOpen && poolView === "deck") {
      const yaw = 0.68 + camYawOffset;
      const desiredEye = [POOL_CLUB.x + 1.8 + Math.sin(yaw)*23.2, POOL_CLUB.y + 11.2 + camPitchOffset*4.0, POOL_CLUB.z + Math.cos(yaw)*23.2];
      const desiredLook = [POOL_CLUB.x - 1.2, POOL_CLUB.y + 1.2, POOL_CLUB.z - 1.6];
      for (let i = 0; i < 3; i++) { camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 9.0)); camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 9.0)); }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (poolOpen && poolView === "swim") {
      const yaw = 1.42 + camYawOffset;
      const desiredEye = [player.x + Math.sin(yaw)*9.8, POOL_CLUB.y + 5.2 + camPitchOffset*2.2, player.z + Math.cos(yaw)*9.8];
      const desiredLook = [player.x - 5.2, POOL_CLUB.y + 0.9, player.z - 0.1];
      for (let i = 0; i < 3; i++) { camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 9.0)); camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 9.0)); }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (ppOpen) {
      const tx = PINGPONG_CLUB.x + (PP_TABLES[ppTableIdx] || PP_TABLES[0]).x;
      const desiredEye = ppViewMode === "wide"
        ? [PINGPONG_CLUB.x + 0.2 + Math.sin(camYawOffset) * 2.5, PINGPONG_CLUB.y + 4.45, PINGPONG_CLUB.z + 16.4]
        : (ppViewMode === "trophy"
          ? [PINGPONG_CLUB.x + Math.sin(camYawOffset) * 1.2, PINGPONG_CLUB.y + 2.95, PINGPONG_CLUB.z + 0.15]
          : [tx + 1.08 + Math.sin(camYawOffset) * 1.4, PINGPONG_CLUB.y + 2.68, PINGPONG_CLUB.z + 5.15]);
      const desiredLook = ppViewMode === "wide"
        ? [PINGPONG_CLUB.x, PINGPONG_CLUB.y + 1.85, PINGPONG_CLUB.z - 2.0]
        : (ppViewMode === "trophy"
          ? [PINGPONG_CLUB.x, PINGPONG_CLUB.y + 2.35, PINGPONG_CLUB.z - 7.15]
          : [tx - 0.10, PINGPONG_CLUB.y + 1.18, PINGPONG_CLUB.z - 0.8]);
      for (let i = 0; i < 3; i++) { camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 9.0)); camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 9.0)); }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (boxingOpen) {
      const desiredEye = boxingMode === "ring"
        ? [BOXING_CLUB.x + 4.4 + Math.sin(camYawOffset)*1.8, BOXING_CLUB.y + 3.55, BOXING_CLUB.z + 6.2]
        : [BOXING_CLUB.x + 9.2 + Math.sin(camYawOffset)*2.2, BOXING_CLUB.y + 4.15, BOXING_CLUB.z + 8.4];
      const desiredLook = boxingMode === "ring"
        ? [BOXING_CLUB.x - 2.6, BOXING_CLUB.y + 1.95, BOXING_CLUB.z - 0.8]
        : [BOXING_CLUB.x + 0.4, BOXING_CLUB.y + 1.95, BOXING_CLUB.z - 1.4];
      for (let i = 0; i < 3; i++) { camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 9.0)); camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 9.0)); }
      shakeEye = [camPos[0]+(Math.random()-0.5)*camShake, camPos[1]+(Math.random()-0.5)*camShake, camPos[2]+(Math.random()-0.5)*camShake];
      viewTarget = camTarget;
    } else if (wardrobeOpen) {
      // دوربین روبه‌روی پلتفرم گردان (اندکی متمایل به +X تا بتمن کاملاً سمت چپِ باز صفحه دیده شود!)
      const desiredEye = [WARDROBE.x + 1.05, WARDROBE.y + 2.02, WARDROBE.z + 5.75];
      const desiredLook = [WARDROBE.x + 0.85, WARDROBE.y + 1.38, WARDROBE.z + 0.55];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.5));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 7.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (goldOpen) {
      const focusX = goldTab === "safe" ? GOLD.x + 3.05 : GOLD.x - 0.6;
      const focusZ = goldTab === "safe" ? GOLD.z - 1.95 : GOLD.z - 0.3;
      const desiredEye = [focusX + (goldTab === "safe" ? -1.4 : 0.4), GOLD.y + (goldTab === "safe" ? 3.8 : 5.2), focusZ + (goldTab === "safe" ? 4.4 : 7.8)];
      const desiredLook = [focusX, GOLD.y + 1.05, focusZ];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.0));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 6.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (bowlOpen) {
      const desiredEye = [BOWL.x + 0.3, BOWL.y + 5.6, BOWL.z + 9.0];
      const desiredLook = [BOWL.x, BOWL.y + 0.9, BOWL.z - 0.8];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.0));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 6.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (yachtDriveMode) {
      // دوربین سه‌ربع سینمایی کنار ابرکشتی تا تمام ۲ طبقه سرمه‌ای/طلایی، دلار/طلا، اتاق خواب و حرکت روی دریا کاملاً واضح باشد!
      const dBack = 24.5 * camZoom;
      const eyeH = yachtFloorView === 1 ? 8.2 : (yachtFloorView === 2 ? 10.6 : 9.8);
      const yawW = YACHT.heading + 0.52 + camYawOffset;
      const desiredEye = [
        YACHT.x - Math.cos(yawW) * dBack,
        SEA_Y + eyeH + camPitchOffset * 5.0,
        YACHT.z + Math.sin(yawW) * dBack
      ];
      const desiredLook = [YACHT.x + Math.cos(YACHT.heading) * 1.5, SEA_Y + (yachtFloorView === 1 ? 2.1 : 3.4), YACHT.z - Math.sin(YACHT.heading) * 1.5];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 4.5));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 5.0));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (yachtOpen) {
      // دوربین ابرکشتی ۲ طبقه: زوم روی طبقه ۱ (دلار، طلا و الماس) یا طبقه ۲ (اتاق خواب مستر و لاکچری)!
      const ch = Math.cos(YACHT.heading), sh = Math.sin(YACHT.heading);
      const localFx = yachtFloorView === 1 ? 0.2 : (yachtTab === "bed" ? -3.4 : 1.0);
      const lookY = yachtFloorView === 1 ? 2.15 : (yachtFloorView === 2 ? 4.45 : 3.4);
      const distY = yachtFloorView === "all" ? 21.0 : 12.8;
      const eyeH = yachtFloorView === 1 ? 7.8 : (yachtFloorView === 2 ? 9.8 : 8.8);
      const wx = YACHT.x + localFx * ch, wz = YACHT.z - localFx * sh;
      const desiredEye = [wx + sh * distY, SEA_Y + eyeH, wz - ch * distY];
      const desiredLook = [wx, SEA_Y + lookY, wz];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 5.5));
        camTarget[i] = lerp(camTarget[i], desiredLook[i], Math.min(1, dt * 6.0));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else if (houseRoom >= 0) {
      const rm = HOUSE_ROOMS[houseRoom];
      const yaw = rm.yaw + camYawOffset;
      const pitch = clamp(rm.pitch + camPitchOffset, 0.22, 1.15);
      const dist = rm.dist * camZoom;
      const desiredEye = [
        rm.target[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
        rm.target[1] + Math.sin(pitch) * dist,
        rm.target[2] + Math.cos(yaw) * Math.cos(pitch) * dist
      ];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.5));
        camTarget[i] = lerp(camTarget[i], rm.target[i], Math.min(1, dt * 7.5));
      }
      shakeEye = camPos;
      viewTarget = camTarget;
    } else if (cockpitMode && !walkMode) {
      const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
      const eyeY = car.y + car.suspLift + 1.48;
      shakeEye = [car.x + fx * 0.25, eyeY, car.z + fz * 0.25];
      viewTarget = [car.x + fx * 18.0, eyeY - 0.55 + Math.sin(car.pitch) * 6.0, car.z + fz * 18.0];
      camFov = 62 * Math.PI / 180;
    } else if (walkMode) {
      const dist = 10.5 * camZoom;
      const baseYaw = player.heading + Math.PI + camYawOffset;
      const pitch = clamp(0.46 + camPitchOffset, 0.18, 1.20);
      const desiredEye = [
        player.x + Math.sin(baseYaw) * Math.cos(pitch) * dist,
        player.y + 1.8 + Math.sin(pitch) * dist,
        player.z + Math.cos(baseYaw) * Math.cos(pitch) * dist
      ];
      const desiredTarget = [player.x, player.y + 1.25, player.z];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 6.5));
        camTarget[i] = lerp(camTarget[i], desiredTarget[i], Math.min(1, dt * 8.5));
      }
      shakeEye = camPos; viewTarget = camTarget;
    } else {
      const isBikeCam = !!car.def.isBike;
      const inBikeShowroom = isBikeCam && Math.hypot(car.x - BIKE_SHOP.x, car.z - BIKE_SHOP.z) < 5.2 && Math.abs(car.speed) < 0.8;
      let dist, baseYaw, pitch, targetY, maxEyeY = 999;
      if (inBikeShowroom) {
        // نمای کلوزآپ ۳/۴ استودیویی دقیق از سمت راست‌جلو (سمت اگزوز کروم و کاور طلایی پالسار SC54!)
        dist = 3.95 * clamp(camZoom, 0.7, 1.45);
        baseYaw = -0.88 + camYawOffset;
        pitch = clamp(0.14 + camPitchOffset, 0.04, 0.58);
        targetY = car.y + 0.78;
        maxEyeY = BIKE_SHOP.y + 3.10;
      } else if (isBikeCam) {
        // دوربین ورزشی نزدیک برای لذت موتورسواری، تک‌چرخ و شعله اگزوز
        dist = (8.8 + (keys.boost && car.fuel > 0.01 && Math.abs(car.speed) > 4 ? 1.4 : 0)) * camZoom;
        baseYaw = (car.heading + Math.PI) + camYawOffset;
        pitch = clamp(0.30 + camPitchOffset, 0.14, 1.05);
        targetY = car.y + 1.02;
      } else {
        dist = (22.8 + (keys.boost && car.fuel > 0.01 && Math.abs(car.speed) > 8 ? 3.2 : 0)) * camZoom;
        baseYaw = 0.56 + camYawOffset;
        pitch = clamp(0.64 + camPitchOffset, 0.24, 1.20);
        targetY = car.y + 1.25;
      }

      const desiredEye = [
        car.x + Math.sin(baseYaw) * Math.cos(pitch) * dist,
        Math.min(maxEyeY, car.y + Math.sin(pitch) * dist + (inBikeShowroom ? 0.55 : 0)),
        car.z + Math.cos(baseYaw) * Math.cos(pitch) * dist
      ];
      const desiredTarget = [
        car.x + Math.sin(car.heading) * (inBikeShowroom ? 0.15 : 1.4),
        targetY,
        car.z + Math.cos(car.heading) * (inBikeShowroom ? 0.15 : 1.4)
      ];
      for (let i = 0; i < 3; i++) {
        camPos[i] = lerp(camPos[i], desiredEye[i], Math.min(1, dt * 5.2));
        camTarget[i] = lerp(camTarget[i], desiredTarget[i], Math.min(1, dt * 7.5));
      }
      shakeEye = [
        camPos[0] + (Math.random() - 0.5) * camShake,
        camPos[1] + (Math.random() - 0.5) * camShake,
        camPos[2] + (Math.random() - 0.5) * camShake
      ];
      viewTarget = camTarget;
    }

    const proj = mat4Perspective(camFov, canvas.width / canvas.height, 0.5, 340);
    const view = mat4LookAt(shakeEye, viewTarget);
    _ltState = { proj, view, theme, eye: shakeEye, fogNear: fogNearVal, fogFar: fogFarVal };

    // 1) زمین سه‌بعدی (جنگل، کویر، ساحل)
    gl.useProgram(terrainProg);
    if (mLoc.aColor >= 0) gl.disableVertexAttribArray(mLoc.aColor);
    gl.uniformMatrix4fv(tLoc.uProj, false, proj);
    gl.uniformMatrix4fv(tLoc.uView, false, view);
    gl.uniform3fv(tLoc.uSunDir, theme.sunDir);
    gl.uniform3fv(tLoc.uSunColor, theme.sunCol);
    gl.uniform3fv(tLoc.uSkyColor, theme.skyTop);
    gl.uniform3fv(tLoc.uGroundBounce, theme.groundBounce);
    gl.uniform3fv(tLoc.uFogColor, theme.skyFog);
    gl.uniform3fv(tLoc.uCamPos, shakeEye);
    gl.uniform1f(tLoc.uFogNear, fogNearVal);
    gl.uniform1f(tLoc.uFogFar, fogFarVal);
    gl.uniform1f(tLoc.uSeaY, SEA_Y);
    gl.uniform1f(tLoc.uDayMix, theme.dayMix);
    gl.uniform3f(tLoc.uCarPos, car.x, car.y, car.z);
    gl.uniform1f(tLoc.uHeadBoost, lightMode === 1 ? 1.0 : 0.0);

    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.posBuf);
    gl.enableVertexAttribArray(tLoc.aPos);
    gl.vertexAttribPointer(tLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, terrainMesh.normBuf);
    gl.enableVertexAttribArray(tLoc.aNorm);
    gl.vertexAttribPointer(tLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrainMesh.idxBuf);
    gl.drawElements(gl.TRIANGLES, terrainMesh.count, gl.UNSIGNED_SHORT, 0);

    // 2) سایه‌های نرم روی خشکی
    gl.depthMask(false);
    gl.useProgram(shadowProg);
    if (tLoc.aNorm >= 0) gl.disableVertexAttribArray(tLoc.aNorm);
    gl.uniformMatrix4fv(sLoc.uProj, false, proj);
    gl.uniformMatrix4fv(sLoc.uView, false, view);
    gl.bindBuffer(gl.ARRAY_BUFFER, shadowQuad.buf);
    gl.enableVertexAttribArray(sLoc.aPos);
    gl.vertexAttribPointer(sLoc.aPos, 2, gl.FLOAT, false, 0, 0);

    // سایه زیر هر ۳ ماشین
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const vsY = Math.max(SEA_Y + 0.04, getSurfaceHeight(v.x, v.z, v.y) + 0.06);
      const vf = clamp(1 - (v.y - vsY) * 0.11, 0.35, 1);
      drawShadow(v.x, vsY, v.z, (v.def.radius * 1.4) * vf, (v.def.radius * 2.05) * vf, v.heading, 0.42 * vf);
    }
    for (const s of STATIC_PROPS) {
      if (s.y < SEA_Y) continue;
      if (s.type === "pine" || s.type === "oak" || s.type === "palm") drawShadow(s.x, s.y + 0.06, s.z, 1.7 * s.s, 1.7 * s.s, 0, 0.25);
      else if (s.type === "pyramid") drawShadow(s.x, s.y + 0.06, s.z, 6.2 * s.s, 6.2 * s.s, s.rotY, 0.22);
    }
    gl.depthMask(true);

    // 3) اشیای سه‌بعدی (جنگل، کویر، فانوس، ماشین آفرود، رمپ‌ها)
    gl.useProgram(mainProg);
    gl.uniformMatrix4fv(mLoc.uProj, false, proj);
    gl.uniformMatrix4fv(mLoc.uView, false, view);
    gl.uniform3fv(mLoc.uSunDir, theme.sunDir);
    gl.uniform3fv(mLoc.uSunColor, theme.sunCol);
    gl.uniform3fv(mLoc.uSkyColor, theme.skyTop);
    gl.uniform3fv(mLoc.uGroundBounce, theme.groundBounce);
    gl.uniform3fv(mLoc.uFogColor, theme.skyFog);
    gl.uniform3fv(mLoc.uCamPos, shakeEye);
    gl.uniform1f(mLoc.uFogNear, fogNearVal);
    gl.uniform1f(mLoc.uFogFar, fogFarVal);

    for (const r of RAMPS) {
      const ry = getTerrainHeight(r.x, r.z);
      drawMesh(rampMesh, mat4FromTRS(r.x, ry - 0.08, r.z, 0, r.rotY, 0, 1, 1, 1, tmpModel));
    }

    for (const z of ZONES) {
      const col = hexToRgb(z.color);
      const zy = getTerrainHeight(z.x, z.z);
      const isHere = activeZone === z;
      const pulse = 1 + Math.sin(elapsed * (isHere ? 7 : 2.8)) * (isHere ? 0.08 : 0.035);
      drawMesh(zoneRingMesh, mat4FromTRS(z.x, zy + 0.06, z.z, 0, elapsed * 0.4, 0, pulse, 1, pulse, tmpModel), col, 0.92, isHere ? 0.85 : 0.42);
      drawMesh(crystalMesh, mat4FromTRS(z.x, zy + 2.5 + Math.sin(elapsed * 2.5 + z.x) * 0.35, z.z - 2.6, elapsed * 0.7, elapsed * 1.1, 0, 0.72, 0.72, 0.72, tmpModel), col, 1, 0.6);
    }

    const meshMap = {
      pine: pineTreeMesh, oak: oakTreeMesh, cabin: cabinMesh,
      cactus: cactusMesh, pyramid: pyramidMesh, palm: palmMesh,
      lighthouse: lighthouseMesh, umbrella: umbrellaMesh, pier: pierMesh,
      rock: rockMesh, desertRock: desertRockMesh, arch: archMesh,
      signpost: signpostMesh, parking: parkingMesh, house: houseMesh,
      gas: gasStationMesh, cafe: cafeMesh, carwash: carwashMesh, tuning: tuningMesh, bowl: bowlMesh, gold: goldMesh, bank: bankMesh, golf: golfMesh, wardrobe: wardrobeMesh, bikeshop: bikeShopMesh, poolclub: poolClubMesh, boxingclub: boxingClubMesh
    };
    const playerInsideBank = walkMode && Math.abs(player.x - BANK.x) <= 5.5 && Math.abs(player.z - BANK.z) <= 3.8;
    const playerInsideCafe = walkMode && player.x >= CAFE.x - 4.6 && player.x <= CAFE.x + 4.6 && Math.abs(player.z - CAFE.z) <= 3.2;
    const playerInsideBowl = walkMode && Math.abs(player.x - BOWL.x) <= 6.2 && Math.abs(player.z - BOWL.z) <= 4.3;
    const playerInsideGold = walkMode && Math.abs(player.x - GOLD.x) <= 5.0 && Math.abs(player.z - GOLD.z) <= 3.45;
    const playerInsideYacht = walkMode && (() => {
      const dx = player.x - YACHT.x, dz = player.z - YACHT.z;
      const ch = Math.cos(YACHT.heading), sh = Math.sin(YACHT.heading);
      const lx = dx * ch - dz * sh, lz = dx * sh + dz * ch;
      return Math.abs(lx) <= YACHT.halfW && Math.abs(lz) <= YACHT.halfL;
    })();
    const playerInsideHouse = walkMode && player.x >= HOUSE.x - 5.45 && player.x <= HOUSE.x + 2.85 && player.z >= HOUSE.z - 4.65 && player.z <= HOUSE.z + 4.25;
    const playerOnUpper = playerInsideHouse && player.y > HOUSE.y + 1.85;
    const showUpper = ((houseRoom === -1 && cctvIdx !== 3 && (!playerInsideHouse || playerOnUpper)) || houseRoom === 3 || houseRoom === 4 || cctvIdx === 4);
    const showRoof = houseRoom === -1 && cctvIdx !== 3 && cctvIdx !== 4 && !playerInsideHouse;
    const showExteriorWalls = houseRoom === -1 && cctvIdx !== 3 && cctvIdx !== 4 && !playerInsideHouse;
    const rgbMode = GAMING_RGB_MODES[gamingRgbIdx];
    const gamingCol = rgbMode.col ? rgbMode.col : hslToRgb01((elapsed * 0.22) % 1.0, 0.96, 0.56);
    // 🛸 جایگاه شارژ + پهپاد (هنگام پرواز پره‌ها می‌چرخند، در جایگاه ساکن‌اند)
    drawMesh(droneDockMesh, mat4FromTRS(DRONE_DOCK.x, DRONE_DOCK.y, DRONE_DOCK.z, 0, 0, 0, 1, 1, 1, tmpModel));
    {
      const droneHex = droneColorChoice === "auto"
        ? (Math.floor(elapsed / 1.2) % 2 === 1 ? "#ef4444" : "#22c55e")
        : droneColorChoice;
      const droneBody = droneBodyMeshes[droneHex] || droneBodyMeshes["#22c55e"];
      const droneFlying = DRONE.mode !== "parked";
      const dm = mat4FromTRS(DRONE.x, DRONE.y, DRONE.z, 0, DRONE.yaw, DRONE.bank, DRONE_SCALE, DRONE_SCALE, DRONE_SCALE, tmpModel);
      drawMesh(droneBody, dm, [1, 1, 1], 1.0, 0.3);
      const spin = droneFlying ? elapsed * 40 : 0;
      for (const [mx, mz] of [[1.35, 0], [-1.35, 0], [0, 1.35], [0, -1.35]]) {
        drawMesh(droneBladeMesh, mat4Mul(dm, mat4FromTRS(mx, 0.3, mz, 0, spin, 0, 1, 1, 1)), [1, 1, 1], 0.9, 0.15);
      }
    }
    for (const s of STATIC_PROPS) {
      drawMesh(meshMap[s.type], mat4FromTRS(s.x, s.y, s.z, 0, s.rotY, 0, s.s, s.s, s.s, tmpModel));
      if (s.type === "lighthouse") {
        drawMesh(beaconBeamMesh, mat4FromTRS(s.x, s.y + 8.85, s.z, 0, elapsed * 1.35, 0, 1, 1, 1, tmpModel), [1, 1, 1], theme.dayMix < 0.6 ? 0.42 : 0.16, 1.0);
      }
      if (s.type === "house") {
        const hm = mat4FromTRS(s.x, s.y, s.z, 0, s.rotY, 0, s.s, s.s, s.s, tmpModel);
        drawMesh(houseInteriorMesh, hm);
        // نوار نورانی زنده بالای کلاویه‌های پیانو هنگام نواختن نت!
        const pGlowCol = pianoFlash > 0.05 ? [1.0, 0.90, 0.30] : [0.95, 0.85, 0.55];
        drawMesh(housePianoGlowMesh, hm, pGlowCol, 1.0, 0.25 + pianoFlash * 0.75);
        if (showExteriorWalls) drawMesh(houseFrontWallsMesh, hm);
        if (showUpper) {
          // در نمای کامل ۲ طبقه (houseRoom === 4)، طبقه دوم به‌صورت معماری بالا می‌رود تا هر دو طبقه همزمان دیده شوند!
          const upM = houseRoom === 4 ? mat4FromTRS(s.x, s.y + 3.45, s.z, 0, s.rotY, 0, s.s, s.s, s.s) : hm;
          drawMesh(houseBedroomMesh, upM);
          drawMesh(houseUpperMesh, upM);
          if (showExteriorWalls) {
            drawMesh(houseUpperFrontMesh, upM);
            gl.depthMask(false);
            drawMesh(houseGamingGlassMesh, upM, gamingCol, theme.dayMix < 0.6 ? 0.44 : 0.24, 0.85);
            gl.depthMask(true);
          }
          // نورپردازی RGB قابل تعویض اتاق گیمینگ طبقه ۲
          drawMesh(houseGamingRgbMesh, upM, gamingCol, 1.0, 0.95);
        }
        if (showRoof) drawMesh(houseRoofMesh, hm);
        drawMesh(houseGlowMesh, hm, [1, 1, 1], 1.0, theme.dayMix < 0.6 ? 0.95 : 0.45);
        drawMesh(housePoolMesh, mat4FromTRS(s.x, s.y + Math.sin(elapsed * 2.5) * 0.015, s.z, 0, s.rotY, 0, s.s, s.s, s.s, tmpModel), [1, 1, 1], 0.92, 0.28);

        // مرحله ۱: درب آکاردیونی فولادی کشویی بیرونِ ورودی (با ۵ تیغه و ۸ میله قیچی X!)
        const zNorth = -1.92;
        const accSpan = (1.0 - accOpen * 0.78) * 1.34;
        const accSegs = 4;
        const dzSeg = accSpan / accSegs;
        for (let i = 0; i <= accSegs; i++) {
          const pz = zNorth + i * dzSeg;
          drawMesh(accPicketMesh, mat4FromTRS(s.x + 3.00, s.y, s.z + pz, 0, 0, 0, 1, 1, 1, tmpModel));
          if (i < accSegs) {
            const mz = pz + dzSeg * 0.5;
            const barLen = Math.hypot(dzSeg, 0.96);
            const ang = Math.atan2(0.96, dzSeg);
            for (const cy of [0.85, 1.80]) {
              drawMesh(accCrossMesh, mat4FromTRS(s.x + 3.00, s.y + cy, s.z + mz,  ang, 0, 0, 1, 1, barLen, tmpModel));
              drawMesh(accCrossMesh, mat4FromTRS(s.x + 3.00, s.y + cy, s.z + mz, -ang, 0, 0, 1, 1, barLen, tmpModel));
            }
          }
        }

        // مرحله ۲: درب ضدسرقت اصلی (محور لولا سمت شمال در ورودی جدید x=+2.78)
        drawMesh(houseDoorMesh, mat4FromTRS(s.x + 2.78, s.y, s.z - 1.90, 0, -houseDoorOpen * 1.42, 0, 1, 1, 1, tmpModel));

        // چراغ وضعیت کارتخوان هوشمند رمزی کنار در
        const hLedCol = houseAlarmTimer > 0
          ? hexToRgb(Math.sin(elapsed * 22.0) > 0 ? "#ef4444" : "#38bdf8")
          : (houseDoorTarget > 0.5 ? hexToRgb("#4ade80") : (accTarget > 0.5 ? hexToRgb("#facc15") : hexToRgb("#ef4444")));
        drawMesh(houseReaderLedMesh, hm, hLedCol, 1.0, 1.0);
      }
    }

    // دوربین‌های مداربسته سه‌بعدی پارکینگ و داخل ویلا (چرخش خودکار + چراغ قرمز چشمک‌زن REC)
    const ledOn = Math.sin(elapsed * 6.0) > 0;
    for (const c of CCTV_CAMS) {
      if (c.indoor === 2 && !showUpper) continue; // دوربین طبقه ۲ فقط وقتی طبقه ۲ نمایان است
      const sweep = Math.sin(elapsed * c.sweepSpd) * c.sweepZ;
      const tx = c.look[0] - c.pos[0], ty = c.look[1] - c.pos[1], tz = (c.look[2] + sweep) - c.pos[2];
      const yaw = Math.atan2(tx, tz);
      const pitch = -Math.atan2(ty, Math.hypot(tx, tz));
      drawMesh(cctvMountMesh, mat4FromTRS(c.pos[0], c.pos[1], c.pos[2], 0, 0, 0, 1, 1, 1, tmpModel));
      const cm = mat4FromTRS(c.pos[0], c.pos[1], c.pos[2], pitch, yaw, 0, 1, 1, 1, tmpModel);
      drawMesh(cctvBodyMesh, cm);
      drawMesh(cctvLedMesh, cm, [1, 1, 1], 1.0, ledOn ? 1.0 : 0.12);
    }

    // نورهای جایگاه و چراغ‌های سقفی پارکینگ (سبز وقتی ماشین داخل جایگاه است!)
    for (const bay of PARKING.bays) {
      const occupied = vehicles.some((v) => findBay(v.x, v.z) === bay.id);
      const col = occupied ? hexToRgb("#4ade80") : hexToRgb(bay.color);
      gl.depthMask(false);
      drawMesh(parkingGlowMesh, mat4FromTRS(bay.x - 0.35, PARKING.y, bay.z, 0, 0, 0, 1, 1, 1, tmpModel), col, occupied ? 0.36 : 0.18, 0.55);
      gl.depthMask(true);
      drawMesh(parkingLampMesh, mat4FromTRS(bay.x, PARKING.y, bay.z, 0, 0, 0, 1, 1, 1, tmpModel), [1, 1, 1], 1.0, theme.dayMix < 0.6 ? 1.0 : 0.55);
    }

    // رندر کرکره برقی متحرک پارکینگ (تیغه‌های مجزای آلومینیومی + نوار هشدار زرد + چراغ وضعیت)
    {
      const shX = PARKING.x + 3.96;
      const shBottomY = 0.08 + shutterOpen * 2.94; // باز: زیر درام (۳.۰۲)، بسته: روی زمین (۰.۰۸)
      const shTopY = 3.40;
      drawMesh(shutterBottomMesh, mat4FromTRS(shX, PARKING.y + shBottomY, PARKING.z, 0, 0, 0, 1, 1, 1, tmpModel));
      for (let sy = shBottomY + 0.17; sy <= shTopY; sy += 0.19) {
        drawMesh(shutterSlatMesh, mat4FromTRS(shX, PARKING.y + sy, PARKING.z, 0, 0, 0, 1, 1, 1, tmpModel));
      }
      const shMoving = Math.abs(shutterOpen - shutterTarget) > 0.01;
      const ledCol = shutterAlarmTimer > 0
        ? hexToRgb(Math.sin(elapsed * 22.0) > 0 ? "#ef4444" : "#38bdf8")
        : shMoving
          ? hexToRgb(Math.sin(elapsed * 16.0) > 0 ? "#facc15" : "#422006")
          : (shutterOpen > 0.5 ? hexToRgb("#4ade80") : hexToRgb("#f87171"));
      drawMesh(shutterLedMesh, mat4FromTRS(shX + 0.24, PARKING.y + 3.55, PARKING.z + 8.68, 0, 0, 0, 1, 1, 1, tmpModel), ledCol, 1.0, 1.0);
      drawMesh(shutterLedMesh, mat4FromTRS(shX + 0.24, PARKING.y + 3.55, PARKING.z - 8.68, 0, 0, 0, 1, 1, 1, tmpModel), ledCol, 1.0, 1.0);
    }

    // نورهای لاین سوخت‌گیری و چراغ‌های سقف پمپ بنزین
    const gasMat = mat4FromTRS(GAS.x, GAS.y, GAS.z, 0, 0, 0, 1, 1, 1, tmpModel);
    const gasCol = isRefueling ? hexToRgb("#4ade80") : hexToRgb("#facc15");
    gl.depthMask(false);
    drawMesh(gasGlowMesh, gasMat, gasCol, isRefueling ? 0.38 + 0.14 * Math.sin(elapsed * 10.0) : 0.16, 0.65);
    gl.depthMask(true);
    drawMesh(gasLampMesh, gasMat, [1, 1, 1], 1.0, theme.dayMix < 0.6 ? 1.0 : 0.6);

    // مغازه بزرگ پیچ و مهره: بازرگانی محسن جعفری (سقف هنگام ورود/بازدید داخل یا CAM-07 کنار می‌رود!)
    const cafeMat = mat4FromTRS(CAFE.x, CAFE.y, CAFE.z, 0, 0, 0, 1, 1, 1, tmpModel);
    if (!cafeOpen && !playerInsideCafe && cctvIdx !== 6) drawMesh(cafeRoofMesh, cafeMat);
    drawMesh(cafeLampMesh, cafeMat, [1, 1, 1], 1.0, theme.dayMix < 0.6 ? 1.0 : 0.65);
    // کرکره برقی صنعتی و صفحه‌کلید رمزی بازرگانی محسن جعفری
    drawMesh(cafeShutterDrumMesh, cafeMat);
    const cshH = Math.max(0.06, 1.0 - cafeShutterOpen) * 3.36;
    drawMesh(cafeShutterMesh, mat4FromTRS(CAFE.x - 4.35, CAFE.y + 3.43 - cshH, CAFE.z, 0, 0, 0, 1, cshH, 1, tmpModel));
    const cLedCol = cafeAlarmTimer > 0 ? (Math.sin(elapsed * 20.0) > 0 ? [1, 0.1, 0.1] : [0.25, 0, 0]) : (cafeShutterOpen > 0.7 ? [0.18, 0.95, 0.45] : [1.0, 0.18, 0.18]);
    drawMesh(cafeShutterLedMesh, cafeMat, cLedCol, 1.0, 1.0);
    if (cafeAlarmTimer > 0 && Math.sin(elapsed * 22.0) > 0 && !cafeOpen && !playerInsideCafe && cctvIdx !== 6) {
      drawMesh(cafeBeaconMesh, cafeMat, [1.0, 0.12, 0.12], 1.0, 1.0);
    }

    // بانک مرکزی سلطنتی + ۲ عابر بانک + درب دایره‌ای خزانه + لیزر امنیتی!
    {
      const bkm = mat4FromTRS(BANK.x, BANK.y, BANK.z, 0, 0, 0, 1, 1, 1, tmpModel);
      if (!bankOpen && !playerInsideBank && cctvIdx !== 10) drawMesh(bankRoofMesh, bkm);
      drawMesh(bankVaultDoorMesh, mat4FromTRS(BANK.x - 1.36, BANK.y, BANK.z - 1.50, 0, -bankVaultOpen * 1.75, 0, 1, 1, 1, tmpModel));
      if (bankLasersOn && Math.sin(elapsed * 10.0) > -0.6) drawMesh(bankLaserMesh, bkm, [1.0, 0.14, 0.14], 1.0, 0.88);
      if (bankAlarmTimer > 0 && Math.sin(elapsed * 22.0) > 0 && !bankOpen && !playerInsideBank && cctvIdx !== 10) {
        drawMesh(bankBeaconMesh, bkm, [1.0, 0.12, 0.12], 1.0, 1.0);
      }
    }
    // باشگاه گلف سلطنتی (برکه آینه‌ای + حفره + پرچم مواج + توپ فیزیکی + خط نشانه طلایی + گلف‌کارت برقی قابل رانندگی!)
    {
      const gfm = mat4FromTRS(GOLF.x, GOLF.y, GOLF.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(golfWaterMesh, gfm, [0.75, 0.96, 1.0], 0.92, 0.35 + Math.sin(elapsed * 2.1) * 0.08);
      const [cx, cz] = getGolfCupWorld();
      const cupMat = mat4FromTRS(cx, GOLF.y, cz, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(golfCupMesh, cupMat);
      // پرچم سرخ-طلایی مواج در باد (وقتی توپ خیلی نزدیک است یا روی حفره، نرم حرکت می‌کند!)
      const flagMat = mat4FromTRS(cx, GOLF.y, cz, 0, 0.25 + Math.sin(elapsed * 2.4) * 0.14, Math.sin(elapsed * 3.1) * 0.035, 1, 1, 1, tmpModel);
      drawMesh(golfFlagMesh, flagMat);
      // توپ سفید واقعی گلف (فیزیک کامل سه‌بعدی)
      const ballMat = mat4FromTRS(golfBall.x, golfBall.y, golfBall.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(golfBallMesh, ballMat, [1.0, 1.0, 1.0], 1.0, 0.45);
      // خط نشانه طلایی درخشان فقط وقتی توپ ثابت است و آماده ضربه
      if (!golfBall.moving && golfWonDelay <= 0 && (golfOpen || Math.hypot(player.x - golfBall.x, player.z - golfBall.z) < 8.5)) {
        const aimMat = mat4FromTRS(golfBall.x, GOLF.deckY, golfBall.z, 0, getGolfAimDir(), 0, 1, 1, 1, tmpModel);
        drawMesh(golfAimMesh, aimMat, [1.0, 0.94, 0.4], 0.95, 0.8 + Math.sin(elapsed * 5.0) * 0.15);
      }
      // گلف‌کارت برقی فوق‌لاکچری مشکی و طلایی!
      const cartMat = mat4FromTRS(golfCart.x, golfCart.y, golfCart.z, 0, golfCart.heading, 0, 1, 1, 1, tmpModel);
      drawMesh(golfCartMesh, cartMat);
    }
    // مجموعه وسیع استخر بی‌نهایت مرمر و رختکن کارتی واقعی VIP
    {
      const pm = mat4FromTRS(POOL_CLUB.x, POOL_CLUB.y, POOL_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
      const led = POOL_LEDS[poolLedIdx];
      drawMesh(poolLedMesh, pm, led.rgb, 1.0, theme.dayMix < 0.65 ? 1.0 : 0.78);
      // چراغ RFID کارت‌خوان ورودی رختکن (قرمز قفل / سبز تأییدشده!)
      const rfidCol = poolCardScanned ? [0.12, 0.96, 0.48] : [1.0, 0.16, 0.18];
      drawMesh(poolCardLedMesh, mat4FromTRS(POOL_CLUB.x - 4.22, POOL_CLUB.y + 1.56, POOL_CLUB.z + 3.15, 0, 0, 0, 1, 1, 1, tmpModel), rfidCol, 1.0, 1.0);
      // ۸ درِ لولادار مستقل کمدهای چوب گردو (هرکدام با تپ کارت باز و بسته می‌شود!)
      for (let li = 0; li < 8; li++) {
        const lz = POOL_CLUB.z - 4.2 + li * 1.55 - 0.56;
        const lm = mat4FromTRS(POOL_CLUB.x - 14.58, POOL_CLUB.y + 1.44, lz, 0, -poolLockerAngle[li], 0, 1, 1, 1);
        const isMine = (li === poolCardLocker);
        drawMesh(poolLockerDoorMesh, lm, isMine ? [1.08, 1.02, 0.88] : [1, 1, 1], 1.0, isMine ? 0.08 : 0.0);
        if (isMine) {
          drawMesh(poolCardLedMesh, mat4FromTRS(POOL_CLUB.x - 14.50, POOL_CLUB.y + 2.48, lz + 0.56, 0, 0, 0, 0.35, 0.45, 0.55, tmpModel), poolLockerOpen[li] ? [0.15, 0.95, 0.50] : [0.18, 0.88, 1.0], 1.0, 1.0);
        }
      }
      gl.depthMask(false);
      // ۲ لنگه درب شیشه‌ای کشویی کارتی ورودی رختکن
      const dSlide = poolDoorSlide * 2.15;
      drawMesh(poolSlidingDoorMesh, mat4FromTRS(POOL_CLUB.x - 4.8, POOL_CLUB.y + 1.88, POOL_CLUB.z - 1.32 - dSlide, 0, 0, 0, 1, 1, 1), [0.80, 0.96, 1.0], 0.42, poolCardScanned ? 0.28 : 0.14);
      drawMesh(poolSlidingDoorMesh, mat4FromTRS(POOL_CLUB.x - 4.8, POOL_CLUB.y + 1.88, POOL_CLUB.z + 1.32 + dSlide, 0, 0, 0, 1, 1, 1), [0.80, 0.96, 1.0], 0.42, poolCardScanned ? 0.28 : 0.14);
      const wm = mat4FromTRS(POOL_CLUB.x, POOL_CLUB.y + Math.sin(elapsed * 2.4) * 0.025, POOL_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(poolWaterMesh, wm, led.water, 0.72, theme.dayMix < 0.65 ? 0.55 : 0.28);
      const fm = mat4FromTRS(POOL_CLUB.x, POOL_CLUB.y + ((elapsed * 0.8) % 0.14) - 0.07, POOL_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(poolFallMesh, fm, [0.78, 0.96, 1.0], 0.64, 0.35);
      drawMesh(poolGlassMesh, pm, [0.82, 0.96, 1.0], 0.24, 0.16);
      if (poolShowerOn) {
        const dropOff = (elapsed * 3.8) % 0.48;
        const sm = mat4FromTRS(POOL_CLUB.x, POOL_CLUB.y - dropOff, POOL_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
        drawMesh(poolShowerDropMesh, sm, [0.88, 0.98, 1.0], 0.84, 0.48);
      }
      gl.depthMask(true);
    }
    // باشگاه بوکس دلباز و لاکچری VIP
    {
      const bm = mat4FromTRS(BOXING_CLUB.x, BOXING_CLUB.y, BOXING_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(boxingGlowMesh, bm, [1, 1, 1], 1.0, theme.dayMix < 0.65 ? 1.0 : 0.82);
      for (let bi = 0; bi < 3; bi++) {
        const bz = BOXING_CLUB.z - 3.8 + bi * 3.0;
        const bagM = mat4FromTRS(BOXING_CLUB.x + 7.4, BOXING_CLUB.y + 4.18, bz, 0, 0, bxBagAngle[bi], 1, 1, 1);
        drawMesh(bxBagMeshes[bi], bagM);
      }
      drawMesh(bxSpeedBagMesh, mat4FromTRS(BOXING_CLUB.x + 7.4, BOXING_CLUB.y + 2.44, BOXING_CLUB.z - 7.25, bxSpeedAngle, 0, 0, 1, 1, 1));
      drawMesh(bxDummyMesh, mat4FromTRS(BOXING_CLUB.x - 2.6, BOXING_CLUB.y + 0.96, BOXING_CLUB.z - 0.8, -bxDummyTilt, 0, 0, 1, 1, 1), bxDummyHit > 0.05 ? [1.0, 0.55, 0.55] : [1, 1, 1]);
      gl.depthMask(false);
      drawMesh(boxingGlassMesh, bm, [0.92, 0.96, 1.0], 0.22, 0.16);
      gl.depthMask(true);
    }
    // کلوب پینگ‌پنگ رویال ۳ میزه (طلایی + زمردی + آبی رویال + کاپ و مدال + راکت بدون حلقه زرد + توپ ظریف!)
    {
      const ppm = mat4FromTRS(PINGPONG_CLUB.x, PINGPONG_CLUB.y, PINGPONG_CLUB.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(pingpongClubMesh, ppm);
      drawMesh(pingpongGlowMesh, ppm, [1, 1, 1], 1.0, theme.dayMix < 0.65 ? 1.0 : 0.85);
      const actTx = PINGPONG_CLUB.x + (PP_TABLES[ppTableIdx] || PP_TABLES[0]).x;
      const bxW = actTx + ppBallX, byW = PINGPONG_CLUB.y + ppBallY, bzW = PINGPONG_CLUB.z + ppBallZ;
      drawMesh(ppBallMesh, mat4FromTRS(bxW, byW, bzW, 0, 0, 0, 1, 1, 1, tmpModel), [1, 1, 1], 1.0, 0.45);
      if (Math.abs(ppBallX) < 1.56 && Math.abs(ppBallZ - 0.2) < 2.72) {
        drawMesh(ppShadowMesh, mat4FromTRS(bxW, PINGPONG_CLUB.y + 1.074, bzW, 0, 0, 0, 0.85, 1, 0.85, tmpModel), [0.02, 0.06, 0.04], 0.50, 0.0);
      }
      const pCol = PP_PAD_COLORS[ppPadColorIdx] || PP_PAD_COLORS[0];
      const padM = mat4FromTRS(actTx + ppPlayerPadX, PINGPONG_CLUB.y + 1.32, PINGPONG_CLUB.z + 2.86 - ppPadSwing * 0.28, -0.35 - ppPadSwing * 0.65, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(ppPadRubberMesh, padM, pCol.rgb, 1.0, 0.14);
      const hRgb = pCol.handle === "#785a28" ? [0.47, 0.35, 0.16] : (pCol.handle === "#1f2937" ? [0.16, 0.18, 0.22] : (pCol.handle === "#334155" ? [0.24, 0.28, 0.35] : [0.42, 0.25, 0.14]));
      drawMesh(ppPadHandleMesh, padM, hRgb, 1.0, 0.04);
      drawMesh(ppPadAiMesh, mat4FromTRS(actTx + ppAiPadX, PINGPONG_CLUB.y + 1.32, PINGPONG_CLUB.z - 2.46, 0.35, 0, 0, 1, 1, 1, tmpModel));
    }
    // نمایشگاه VIP شیشه‌ای هوندا CB1300 (نورپردازی طلایی و شیشه‌های کناری نیمه‌شفاف!)
    {
      const bsm = mat4FromTRS(BIKE_SHOP.x, BIKE_SHOP.y, BIKE_SHOP.z, 0, 0, 0, 1, 1, 1, tmpModel);
      drawMesh(bikeShopGlowMesh, bsm, [1, 1, 1], 1.0, theme.dayMix < 0.65 ? 0.98 : 0.80);
      gl.depthMask(false);
      drawMesh(bikeShopGlassMesh, bsm, [0.85, 0.96, 1.0], 0.24, 0.25);
      gl.depthMask(true);
    }
    // اتاق پرو و زره بتمن VIP (پلتفرم گردان ۳۶۰° + پیش‌نمایش زنده لباس!)
    {
      const wdm = mat4FromTRS(WARDROBE.x, WARDROBE.y, WARDROBE.z, 0, 0, 0, 1, 1, 1, tmpModel);
      const wdGlowAmt = theme.dayMix < 0.65 ? 0.96 : 0.78;
      drawMesh(wardrobeGlowMesh, wdm, [0.95, 0.98, 1.0], 1.0, wdGlowAmt);
      const activeSuit = wardrobeOpen ? previewSuitId : equippedSuitId;
      const spinAng = wardrobeOpen
        ? (wdAutoSpin ? elapsed * 0.85 : wdSpinOffset)
        : elapsed * 0.65;
      const showcaseY = WARDROBE.y + 0.27 + (wardrobeOpen && wdPose === 2 ? 0.36 + Math.sin(elapsed * 3.0) * 0.08 : 0);
      const showcaseSwing = (wardrobeOpen && wdPose === 1) ? Math.sin(elapsed * 5.2) * 0.48 : 0;
      const showcaseFlare = (wardrobeOpen && wdPose === 2)
        ? 0.68 + Math.sin(elapsed * 4.5) * 0.12
        : (wardrobeOpen && wdPose === 1 ? 0.28 + Math.sin(elapsed * 3.2) * 0.08 : 0.12 + Math.sin(elapsed * 1.9) * 0.04);
      const sm = mat4FromTRS(WARDROBE.x, showcaseY, WARDROBE.z + 0.55, 0, spinAng, 0, 1.18, 1.18, 1.18, tmpModel);
      drawBatSuit(activeSuit, sm, showcaseSwing, showcaseFlare, true);
    }
    // گالری طلافروشی سلطنتی (در اصلی رمزی + در کوچک رمزی + گاوصندوق بازشونده + آژیر قرمز گردان!)
    {
      const gm = mat4FromTRS(GOLD.x, GOLD.y, GOLD.z, 0, 0, 0, 1, 1, 1, tmpModel);
      if (!goldOpen && !playerInsideGold && cctvIdx !== 9) drawMesh(goldRoofMesh, gm);
      // مرحله ۱: کرکره / در اصلی امنیتی جلو
      const gshH = Math.max(0.05, 1.0 - goldOuterOpen) * 3.16;
      drawMesh(goldOuterDoorMesh, mat4FromTRS(GOLD.x, GOLD.y + 3.22 - gshH, GOLD.z + 3.32, 0, 0, 0, 1, gshH, 1, tmpModel));
      // مرحله ۲: در کوچک لولایی پشتی اتاق خزانه
      drawMesh(goldInnerDoorMesh, mat4FromTRS(GOLD.x + 2.48, GOLD.y, GOLD.z - 0.62, 0, goldInnerOpen * 1.48, 0, 1, 1, 1, tmpModel));
      // گاوصندوق سنگین فولادی و طلایی قابل باز شدن داخل اتاق خزانه!
      drawMesh(goldSafeDoorMesh, mat4FromTRS(GOLD.x + 2.58, GOLD.y, GOLD.z - 2.02, 0, -goldSafeOpen * 1.72, 0, 1, 1, 1, tmpModel));
      const gPulse = 0.78 + 0.22 * Math.sin(elapsed * 3.6);
      drawMesh(goldGlowMesh, gm, [1.0, 0.90 * gPulse + 0.1, 0.35], 1.0, theme.dayMix < 0.6 ? 0.95 : 0.72);
      if (goldAlarmTimer > 0 && Math.sin(elapsed * 22.0) > 0 && !goldOpen && !playerInsideGold && cctvIdx !== 9) {
        drawMesh(goldBeaconMesh, gm, [1.0, 0.12, 0.12], 1.0, 1.0);
      }
    }
    // سالن اختصاصی بولینگ VIP (۳ لاین + کرکره برقی متحرک + سقف قابل کنار رفتن + ۳ توپ در حال غلتیدن!)
    {
      const bm = mat4FromTRS(BOWL.x, BOWL.y, BOWL.z, 0, 0, 0, 1, 1, 1, tmpModel);
      if (!bowlOpen && !playerInsideBowl && cctvIdx !== 7) drawMesh(bowlRoofMesh, bm);
      // قاب و تیغه‌های کرکره برقی جلوی سالن بولینگ VIP
      drawMesh(bowlShutterDrumMesh, bm);
      const shH = Math.max(0.06, 1.0 - bowlShutterOpen) * 3.38;
      const shTopY = BOWL.y + 3.44 - shH;
      drawMesh(bowlShutterMesh, mat4FromTRS(BOWL.x, shTopY, BOWL.z + 4.24, 0, 0, 0, 1, shH, 1, tmpModel));
      const bowlNeon = hslToRgb01((elapsed * 0.16 + 0.52) % 1.0, 0.90, 0.62);
      drawMesh(bowlGlowMesh, bm, bowlNeon, 1.0, theme.dayMix < 0.6 ? 0.96 : 0.72);
      const lanesX = [-3.75, 0.0, 3.75];
      for (let li = 0; li < 3; li++) {
        const rz = 2.2 - (((elapsed * (1.85 + li * 0.35)) + li * 1.9) % 4.9);
        drawMesh(bowlBallMesh, mat4FromTRS(BOWL.x + lanesX[li], BOWL.y, BOWL.z + rz, elapsed * 5, 0, 0, 1, 1, 1, tmpModel));
      }
    }
    // ابرکشتی ۲ طبقه لاکچری متحرک روی دریا (طبقه ۱ دلار/طلا/الماس + طبقه ۲ اتاق مستر/سینما/پیانو/بار!)
    {
      const yachtDockedNow = Math.hypot(YACHT.x - YACHT.dockX, YACHT.z - YACHT.dockZ) < 4.5;
      if (yachtDockedNow) {
        drawMesh(yachtGangwayMesh, mat4FromTRS(YACHT.dockX, 0.02, 41.55, 0, 0, 0, 1, 1, 1, tmpModel));
      }
      const yBob = Math.sin(elapsed * 1.25) * 0.06;
      const ym = mat4FromTRS(YACHT.x, SEA_Y + yBob, YACHT.z, yachtRoll, YACHT.heading, yachtPitch, 1, 1, 1, tmpModel);
      drawMesh(yachtHullMesh, ym);
      const showDeck2 = (yachtFloorView !== 1) && !(yachtOpen && yachtTab === "vault");
      const showRoof = (yachtFloorView === "all") && !yachtOpen && !playerInsideYacht && cctvIdx !== 8;
      if (showDeck2) drawMesh(yachtDeck2Mesh, ym);
      if (showRoof) {
        drawMesh(yachtRoofMesh, ym);
        const chR = Math.cos(YACHT.heading), shR = Math.sin(YACHT.heading);
        drawMesh(yachtRadarMesh, mat4FromTRS(YACHT.x + 0.2 * chR, SEA_Y + yBob + 9.95, YACHT.z - 0.2 * shR, 0, elapsed * 1.6, 0, 1, 1, 1, tmpModel));
      }
      const diamondPulse = 0.75 + 0.25 * Math.sin(elapsed * 4.2);
      drawMesh(yachtGlowMesh, ym, [diamondPulse, 0.96, 1.0], 1.0, theme.dayMix < 0.6 ? 0.98 : 0.72);
      // ۲ پروانه طلایی چرخان عقب + رد موج V-شکل سفید زنده پشت ابرکشتی!
      const chY = Math.cos(YACHT.heading), shY = Math.sin(YACHT.heading);
      const propSpin = elapsed * (2.5 + Math.abs(YACHT.speed) * 2.2);
      for (const ps of [-1.8, 1.8]) {
        const px = YACHT.x - 11.8 * chY - ps * shY;
        const pz = YACHT.z + 11.8 * shY - ps * chY;
        drawMesh(yachtPropMesh, mat4FromTRS(px, SEA_Y + 0.22 + yBob, pz, propSpin, YACHT.heading, 0, 1, 1, 1, tmpModel));
      }
      const wakeLen = 0.35 + clamp(Math.abs(YACHT.speed) / 7.5, 0, 1.85);
      if (Math.abs(YACHT.speed) > 0.35) {
        const wx0 = YACHT.x - 12.2 * chY, wz0 = YACHT.z + 12.2 * shY;
        drawMesh(yachtWakeMesh, mat4FromTRS(wx0, SEA_Y + 0.10, wz0, 0, YACHT.heading, 0, wakeLen, 1, 1 + wakeLen * 0.22, tmpModel), [0.90, 0.98, 1.0], 0.85, 0.65);
      }
    }
    const brushSpd = isWashing ? 11.0 : 2.2;
    drawMesh(washBrushMesh, mat4FromTRS(CARWASH.x - 1.1, CARWASH.y + 0.08, CARWASH.z - 1.48, 0, elapsed * brushSpd, 0, 1, 1, 1, tmpModel));
    drawMesh(washBrushMesh, mat4FromTRS(CARWASH.x - 1.1, CARWASH.y + 0.08, CARWASH.z + 1.48, 0, -elapsed * brushSpd, 0, 1, 1, 1, tmpModel));
    drawMesh(washBrushMesh, mat4FromTRS(CARWASH.x + 1.6, CARWASH.y + 0.08, CARWASH.z - 1.48, 0, elapsed * brushSpd, 0, 1, 1, 1, tmpModel));
    drawMesh(washBrushMesh, mat4FromTRS(CARWASH.x + 1.6, CARWASH.y + 0.08, CARWASH.z + 1.48, 0, -elapsed * brushSpd, 0, 1, 1, 1, tmpModel));
    drawMesh(washTopBrushMesh, mat4FromTRS(CARWASH.x + 0.25, CARWASH.y + 2.95, CARWASH.z, elapsed * brushSpd, 0, 0, 1, 1, 1, tmpModel));

    // تیر چراغ برق‌های خیابان و چراغ‌های راهنمایی هوشمند
    const nightOn = theme.dayMix < 0.65 || wMode > 0;
    for (const lp of STREET_LAMPS) {
      const ly = getTerrainHeight(lp.x, lp.z);
      const lm = mat4FromTRS(lp.x, ly, lp.z, 0, lp.ry, 0, 1, 1, 1, tmpModel);
      drawMesh(lampPostMesh, lm);
      drawMesh(lampBulbMesh, lm, [1, 1, 1], 1.0, nightOn ? 1.0 : 0.12);
    }
    const tlPhase = elapsed % 12.0; // ۰-۵ سبز، ۵-۷ زرد، ۷-۱۲ قرمز
    for (const tl of TRAFFIC_LIGHTS) {
      const ty = getTerrainHeight(tl.x, tl.z);
      const tm = mat4FromTRS(tl.x, ty, tl.z, 0, tl.ry, 0, 1, 1, 1, tmpModel);
      drawMesh(trafficPoleMesh, tm);
      drawMesh(trafficLensMesh, mat4FromTRS(tl.x, ty + 4.00, tl.z, 0, tl.ry, 0, 1, 1, 1, tmpModel), hexToRgb("#ef4444"), 1.0, tlPhase >= 7.0 ? 1.0 : 0.14);
      drawMesh(trafficLensMesh, mat4FromTRS(tl.x, ty + 3.65, tl.z, 0, tl.ry, 0, 1, 1, 1, tmpModel), hexToRgb("#facc15"), 1.0, tlPhase >= 5.0 && tlPhase < 7.0 ? 1.0 : 0.14);
      drawMesh(trafficLensMesh, mat4FromTRS(tl.x, ty + 3.30, tl.z, 0, tl.ry, 0, 1, 1, 1, tmpModel), hexToRgb("#22c55e"), 1.0, tlPhase < 5.0 ? 1.0 : 0.14);
    }

    // شخصیت سه‌بعدی بتمن هنگام پیاده‌روی (با لباس واقعی انتخاب‌شده از اتاق پرو!)
    if (walkMode) {
      const pm = mat4FromTRS(player.x, player.y, player.z, 0, player.heading, 0, 1, 1, 1, tmpModel);
      const swing = Math.sin(player.walkPhase) * (Math.abs(player.speed) > 0.2 ? 0.52 : 0.0);
      const capeFlare = 0.14 + Math.min(0.65, Math.abs(player.speed) * 0.085) + Math.sin(player.walkPhase * 0.5 + elapsed * 2.2) * 0.06;
      drawBatSuit(equippedSuitId, pm, swing, capeFlare, theme.dayMix < 0.65);
      if (poolOpen && poolOutfit === 1) drawMesh(poolRobeMesh, pm);
      if (poolOpen && poolOutfit === 0) drawMesh(poolShortsMesh, pm);
      if (poolOpen && poolView === "swim") {
        gl.depthMask(false);
        const rp = 0.95 + ((elapsed * 1.1) % 1.0) * 1.15;
        drawMesh(poolRippleMesh, mat4FromTRS(player.x, POOL_CLUB.y + 0.20, player.z, 0, 0, 0, rp, 1, rp, tmpModel), [0.85, 0.98, 1.0], 0.72 * (1.0 - (rp - 0.95) / 1.15), 0.5);
        gl.depthMask(true);
      }
      if (boxingOpen) {
        const pExt = 0.52 + bxGlovePunch * 0.78;
        drawMesh(bxPlayerGloveMesh, mat4Mul(pm, mat4FromTRS(-0.38, 1.18, 0.36 + bxGlovePunch * 0.35, 0, 0, 0, 1, 1, 1)));
        drawMesh(bxPlayerGloveMesh, mat4Mul(pm, mat4FromTRS( 0.38, 1.24, pExt, 0, 0, 0, 1.05, 1.05, 1.05)));
      }
    }

    // اشیای تخریب‌پذیر
    for (const p of props) {
      const mesh = p.type === "pin" ? pinMesh : p.type === "crate" ? crateMesh : p.type === "cone" ? coneMesh : brickMesh;
      drawMesh(mesh, mat4FromTRS(p.x, p.y, p.z, p.rx, p.ry, p.rz, 1, 1, 1, tmpModel));
    }

    // قایق‌های بادبانی و بویه‌های شناور روی موج
    for (const b of BOATS) {
      const ang = elapsed * 0.08 * b.speed + b.phase;
      const bx = b.x + Math.cos(ang) * 4.5, bz = b.z + Math.sin(ang) * 3.0;
      const bob = Math.sin(elapsed * 2.1 + b.phase) * 0.14;
      const roll = Math.sin(elapsed * 1.7 + b.phase) * 0.08;
      drawMesh(boatMesh, mat4FromTRS(bx, SEA_Y + bob, bz, roll * 0.5, -ang, roll, 1, 1, 1, tmpModel));
    }
    for (const bu of BUOYS) {
      const bob = Math.sin(elapsed * 2.8 + bu.phase) * 0.12;
      drawMesh(buoyMesh, mat4FromTRS(bu.x, SEA_Y + bob, bu.z, Math.sin(elapsed * 2 + bu.phase) * 0.12, 0, Math.cos(elapsed * 1.8 + bu.phase) * 0.12, 1, 1, 1, tmpModel));
    }

    // رسم هر ۳ ماشین (جیپ ۴×۴، پیکاپ مانستر، باگی اسپرت) + ۴ چرخ مستقل با تعلیق پویا
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const vd = v.def;
      const isCurrent = i === activeIdx;
      const bounceY = isCurrent ? Math.sin(elapsed * 24) * (Math.abs(v.speed) > 1 ? 0.02 : 0) : 0;
      const honkScale = v.honkTimer > 0 ? 1.07 : 1.0;
      const vMat = mat4FromTRS(
        v.x, v.y + bounceY + (v.suspLift || 0), v.z,
        v.pitch, v.heading, v.roll,
        honkScale * (2 - v.squash), v.squash * honkScale, honkScale * (2 - v.squash)
      );
      // رنگ سفارشی تیونینگ + ترکیب گل‌ولای/شن روی بدنه قبل از شستشو در کارواش!
      const baseT = v.customTint || [1, 1, 1];
      const dm = v.dirt * 0.32;
      const bodyTint = [lerp(baseT[0], 0.58, dm), lerp(baseT[1], 0.45, dm), lerp(baseT[2], 0.30, dm)];
      drawMesh(vd.bodyMesh, vMat, bodyTint);
      const headEm = isCurrent
        ? (lightMode === 2 ? 0.05 : (lightMode === 1 ? 1.0 : (vd.hasJeepAccents ? 0.88 : (theme.dayMix < 0.6 ? 1.0 : 0.45))))
        : (theme.dayMix < 0.6 ? 0.65 : (vd.hasJeepAccents ? 0.72 : 0.2));
      drawMesh(vd.headMesh, vMat, [1, 1, 1], 1, headEm);
      drawMesh(vd.tailMesh, vMat, [1, 1, 1], 1, isCurrent && (v.braking || keys.down) ? 1.0 : 0.22);
      if (vd.hasJeepAccents) {
        drawMesh(jeepAccentMesh, vMat, [1, 1, 1], 1, 0.92); // شیارهای صورتی درخشان کاپوت و رول‌کیج
      }
      // نئون زیر ماشین (Underglow) نصب‌شده در تیونینگ‌شاپ
      if (v.neonColor) {
        gl.depthMask(false);
        drawMesh(underglowMesh, mat4FromTRS(v.x, v.y + 0.06, v.z, v.pitch, v.heading, v.roll, 1, 1, 1, tmpModel), hexToRgb(v.neonColor), theme.dayMix < 0.6 ? 0.58 : 0.34, 1.0);
        gl.depthMask(true);
      }
      // راهنماهای چپ/راست، فلاشر و دابل‌چشمک ریموت قفل!
      const remoteBlink = isCurrent && remoteFlashTimer > 0 && Math.sin(elapsed * 26.0) > 0;
      const blinkPulse = Math.sin(elapsed * 9.0) > 0;
      const leftOn  = remoteBlink || (isCurrent && (hazards || sigLeft) && blinkPulse);
      const rightOn = remoteBlink || (isCurrent && (hazards || sigRight) && blinkPulse);
      if (leftOn) {
        drawMesh(blinkerMesh, mat4Mul(vMat, mat4FromTRS(-vd.wheelX + 0.05, 0.72,  vd.wheelZ + 0.35, 0, 0, 0, 1, 1, 1)), [1, 1, 1], 1, 1.0);
        drawMesh(blinkerMesh, mat4Mul(vMat, mat4FromTRS(-vd.wheelX + 0.05, 0.72, -vd.wheelZ - 0.35, 0, 0, 0, 1, 1, 1)), [1, 1, 1], 1, 1.0);
      }
      if (rightOn) {
        drawMesh(blinkerMesh, mat4Mul(vMat, mat4FromTRS( vd.wheelX - 0.05, 0.72,  vd.wheelZ + 0.35, 0, 0, 0, 1, 1, 1)), [1, 1, 1], 1, 1.0);
        drawMesh(blinkerMesh, mat4Mul(vMat, mat4FromTRS( vd.wheelX - 0.05, 0.72, -vd.wheelZ - 0.35, 0, 0, 0, 1, 1, 1)), [1, 1, 1], 1, 1.0);
      }
      if (vd.hasJet) {
        const boosting = isCurrent && keys.boost && v.fuel > 0.01 && Math.abs(v.speed) > 0.8;
        const jGlow = boosting ? 1.0 : (isCurrent ? 0.58 + 0.18 * Math.sin(elapsed * 9.0) : 0.30);
        drawMesh(batJetMesh, vMat, [1, 1, 1], 1, jGlow);
        if (boosting) {
          gl.depthMask(false);
          drawMesh(batGlowMesh, mat4FromTRS(v.x, v.y + 0.02, v.z, v.pitch, v.heading, v.roll, 1, 1, 1, tmpModel), [1, 1, 1], 0.24 + 0.1 * Math.sin(elapsed * 18.0), 1.0);
          gl.depthMask(true);
          const flicker = 0.85 + 0.45 * Math.sin(elapsed * 44.0);
          drawMesh(batFlameMesh, mat4Mul(vMat, mat4FromTRS(0, 0.68, -2.44, 0, 0, elapsed * 16, 1, 1, flicker)), [1, 1, 1], 0.94, 1.0);
        }
      }

      if (vd.isBike) {
        // پنل‌های بافت‌دار دقیق باک، دم عقب، نشان CB1300 SUPER FOUR، لنز LED چراغ و صفحه ساعت‌های آنالوگ!
        drawLegoTex(cbTankGeoR, cbTankTexes[cbLivery], vMat, 1.85);
        drawLegoTex(cbTankGeoL, cbTankTexes[cbLivery], vMat, 1.85);
        drawLegoTex(cbTailGeoR, cbTailTexes[cbLivery], vMat, 1.70);
        drawLegoTex(cbTailGeoL, cbTailTexes[cbLivery], vMat, 1.70);
        drawLegoTex(cbBadgeGeoR, cbBadgeTexes[cbLivery], vMat, 1.15);
        drawLegoTex(cbBadgeGeoL, cbBadgeTexes[cbLivery], vMat, 1.15);
        drawLegoTex(cbHeadLensGeo, cbHeadLensTex, vMat, 2.0);
        drawLegoTex(cbGaugeGeoR, cbGaugeTex, vMat, 1.25);
        drawLegoTex(cbGaugeGeoL, cbGaugeTex, vMat, 1.25);
        const wPosBike = [
          [0, 0.382,  0.96, true],
          [0, 0.388, -0.94, false],
        ];
        for (const [wx, wy, wz, isFront] of wPosBike) {
          const steerAng = isFront ? v.steer * 0.45 : 0;
          const localW = mat4FromTRS(wx, wy, wz, 0, steerAng, 0, 1, 1, 1);
          const spinW = mat4FromTRS(0, 0, 0, v.wheelSpin, 0, 0, 1, 1, 1);
          drawMesh(isFront ? vd.wheelMesh : cb1300RearWheelMesh, mat4Mul(vMat, mat4Mul(localW, spinW)));
        }
        if (isCurrent && (keys.boost || cbWheelieBtnHeld) && v.fuel > 0.01 && Math.abs(v.speed) > 0.6) {
          const flick = 0.8 + 0.55 * Math.sin(elapsed * 48.0);
          drawMesh(cb1300FlameMesh, mat4Mul(vMat, mat4FromTRS(-0.33, 0.72, -1.26, -Math.PI * 0.5 + 0.32, 0, elapsed * 18, 1, flick, 1)), [1, 1, 1], 0.94, 1.0);
        }
        if (isCurrent && !walkMode && !cockpitMode && Math.hypot(v.x - BIKE_SHOP.x, v.z - (BIKE_SHOP.z - 0.15)) > 1.8) {
          const riderM = mat4Mul(vMat, mat4FromTRS(0, 0.58, -0.22, -0.26, 0, 0, 0.66, 0.66, 0.66));
          drawBatSuit(equippedSuitId, riderM, 0.36, 0.14 + Math.min(0.45, Math.abs(v.speed) * 0.015), theme.dayMix < 0.65);
        }
      } else {
        const wPos = [
          [-vd.wheelX, vd.wheelY,  vd.wheelZ, true,  0],
          [ vd.wheelX, vd.wheelY,  vd.wheelZ, true,  1],
          [-vd.wheelX, vd.wheelY, -vd.wheelZ, false, 2],
          [ vd.wheelX, vd.wheelY, -vd.wheelZ, false, 3]
        ];
        for (const [wx, wy, wz, isFront, wi] of wPos) {
          const steerAng = isFront ? v.steer * 0.42 : 0;
          const suspOffset = isCurrent ? clamp((v.wheelY[wi] - v.y) * 0.35, -0.18, 0.18) : 0;
          const localW = mat4FromTRS(wx, wy + suspOffset, wz, 0, steerAng, 0, 1, 1, 1);
          const spinW = mat4FromTRS(0, 0, 0, v.wheelSpin, 0, 0, 1, 1, 1);
          drawMesh(vd.wheelMesh, mat4Mul(vMat, mat4Mul(localW, spinW)));
        }
      }
    }

    // ذرات آب‌وهوای سه‌بعدی (باران / برف / طوفان شن!)
    if (wMode > 0) {
      gl.depthMask(false);
      if (wMode === 1) {
        for (const dr of RAIN_DROPS) {
          const dy = ((dr.oy - elapsed * dr.spd) % 22 + 22) % 22;
          drawMesh(dropMesh, mat4FromTRS(focusX + dr.ox, dy, focusZ + dr.oz, 0, 0, 0.14, 1, 1, 1, tmpModel), [0.85, 0.95, 1.0], 0.55, 0.4);
        }
      } else if (wMode === 2) {
        for (const fl of SNOW_FLAKES) {
          const dy = ((fl.oy - elapsed * 2.4) % 20 + 20) % 20;
          const sx = Math.sin(elapsed * 1.4 + fl.ph) * 1.6;
          drawMesh(flakeMesh, mat4FromTRS(focusX + fl.ox + sx, dy, focusZ + fl.oz, elapsed, elapsed * 0.7, 0, 1, 1, 1, tmpModel), [1, 1, 1], 0.85, 0.5);
        }
      } else if (wMode === 3) {
        for (const fl of SNOW_FLAKES) {
          const sx = ((fl.ox + elapsed * 18.0) % 44 + 44) % 44 - 22;
          const dy = 0.6 + ((fl.oy + Math.sin(elapsed * 2 + fl.ph) * 1.2) % 9);
          drawMesh(flakeMesh, mat4FromTRS(focusX + sx, dy, focusZ + fl.oz, 0, 0, 0.2, 2.2, 0.65, 1.1, tmpModel), hexToRgb("#eab308"), 0.45, 0.2);
        }
      }
      gl.depthMask(true);
    }

    // 3b) تابلوهای تکسچردار «جایگاه ۱۱۰»، کافه، کارواش، تیونینگ و نمایشگر زنده کارتخوان POS
    gl.useProgram(signProg);
    if (mLoc.aNorm >= 0) gl.disableVertexAttribArray(mLoc.aNorm);
    if (mLoc.aColor >= 0) gl.disableVertexAttribArray(mLoc.aColor);
    gl.uniformMatrix4fv(sgLoc.uProj, false, proj);
    gl.uniformMatrix4fv(sgLoc.uView, false, view);
    gl.uniform3fv(sgLoc.uFogColor, theme.skyFog);
    gl.uniform3fv(sgLoc.uCamPos, shakeEye);
    gl.uniform1f(sgLoc.uFogNear, fogNearVal);
    gl.uniform1f(sgLoc.uFogFar, fogFarVal);
    gl.uniform1f(sgLoc.uEmissive, theme.dayMix < 0.6 ? 1.0 : 0.45);
    gl.uniform1i(sgLoc.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, signQuad.posBuf);
    gl.enableVertexAttribArray(sgLoc.aPos);
    gl.vertexAttribPointer(sgLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, signQuad.uvBuf);
    gl.enableVertexAttribArray(sgLoc.aUv);
    gl.vertexAttribPointer(sgLoc.aUv, 2, gl.FLOAT, false, 0, 0);
    const drawSign = (tex, wx, wy, wz, ry, sw, sh) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniformMatrix4fv(sgLoc.uModel, false, mat4FromTRS(wx, wy, wz, 0, ry, 0, sw, sh, 1, tmpModel));
      gl.drawArrays(gl.TRIANGLES, 0, signQuad.count);
    };
    // سردر «جایگاه ۱۱۰» در هر ۴ وجه سایه‌بان (کاملاً خوانا از نقطه شروع و کل جزیره!)
    const sy = GAS.y + 4.10;
    drawSign(gasSignTex, GAS.x,        sy, GAS.z + 3.92, 0,             9.0, 0.64); // جنوب
    drawSign(gasSignTex, GAS.x,        sy, GAS.z - 3.92, Math.PI,       9.0, 0.64); // شمال
    drawSign(gasSignTex, GAS.x + 4.82, sy, GAS.z,        Math.PI * 0.5, 7.2, 0.64); // شرق
    drawSign(gasSignTex, GAS.x - 4.82, sy, GAS.z,       -Math.PI * 0.5, 7.2, 0.64); // غرب (روبه‌روی شروع!)
    // پلاک «جایگاه ۱۱۰» دوطرفه روی تابلوی بلند کنار جاده
    drawSign(gasTotemTex, GAS.x - 4.55, GAS.y + 5.45, GAS.z - 3.75 + 0.225, 0,       1.40, 2.02);
    drawSign(gasTotemTex, GAS.x - 4.55, GAS.y + 5.45, GAS.z - 3.75 - 0.225, Math.PI, 1.40, 2.02);
    // نمایشگر زنده دوطرفه روی دستگاه کارتخوان سه‌بعدی (POS Kiosk) وسط سکو
    drawSign(posScreenTex, GAS.x, GAS.y + 1.48, GAS.z + 0.255, 0,       0.44, 0.24);
    drawSign(posScreenTex, GAS.x, GAS.y + 1.48, GAS.z - 0.255, Math.PI, 0.44, 0.24);
    // سردر بزرگ «بازرگانی محسن جعفری» بالای مغازه پیچ و مهره (چشم‌گیر از خیابان و تمام جزیره!)
    if (!cafeOpen && !playerInsideCafe && cctvIdx !== 6) {
      drawSign(cafeSignTex, CAFE.x - 4.64, CAFE.y + 4.92, CAFE.z, -Math.PI * 0.5, 6.20, 1.38);
    } else {
      // در حالت داخل مغازه هم تابلو کمی عقب‌تر برای دوربین باقی می‌ماند تا نام مغازه دیده شود
      drawSign(cafeSignTex, CAFE.x + 4.18, CAFE.y + 2.85, CAFE.z, -Math.PI * 0.5, 4.60, 1.02);
    }
    drawSign(washSignTex, CARWASH.x - 4.38, CARWASH.y + 3.65, CARWASH.z, -Math.PI * 0.5, 4.8, 0.72);
    drawSign(washSignTex, CARWASH.x + 4.38, CARWASH.y + 3.65, CARWASH.z,  Math.PI * 0.5, 4.8, 0.72);
    // تابلوی سالن اختصاصی بولینگ VIP
    if (!bowlOpen && !playerInsideBowl && cctvIdx !== 7) {
      drawSign(bowlSignTex, BOWL.x, BOWL.y + 5.00, BOWL.z + 4.56, 0, 6.95, 1.36);
    } else {
      drawSign(bowlSignTex, BOWL.x, BOWL.y + 3.05, BOWL.z - 4.02, 0, 5.20, 1.02);
    }
    // تابلوی گالری طلافروشی سلطنتی
    if (!goldOpen && !playerInsideGold && cctvIdx !== 9) {
      drawSign(goldSignTex, GOLD.x, GOLD.y + 4.72, GOLD.z + 3.62, 0, 6.60, 1.32);
    } else {
      drawSign(goldSignTex, GOLD.x - 1.85, GOLD.y + 3.05, GOLD.z - 3.22, 0, 4.90, 0.96);
    }
    // تابلوی بانک مرکزی سلطنتی
    if (!bankOpen && !playerInsideBank && cctvIdx !== 10) {
      drawSign(bankSignTex, BANK.x, BANK.y + 5.82, BANK.z + 4.22, 0, 8.50, 1.44);
    }
    // تابلوی سردر کلاب‌هاوس مرمری باشگاه گلف سلطنتی
    drawSign(golfSignTex, GOLF.x - 10.4, GOLF.y + 3.60, GOLF.z - 2.91, 0, 4.45, 0.96);
    // تابلوی سردر اتاق پرو و زره بتمن VIP
    drawSign(wardrobeSignTex, WARDROBE.x, WARDROBE.y + 5.12, WARDROBE.z + 3.65, 0, 6.90, 1.18);
    drawSign(cb1300SignTex, BIKE_SHOP.x, BIKE_SHOP.y + 4.48, BIKE_SHOP.z + 4.14, 0, 7.60, 1.32);
    // پوستر تمام‌رنگی و نورپردازی‌شده رسمی ۲۰۲۱ Honda CB1300 Super Four داخل قاب دیوار نمایشگاه!
    drawSign(cb1300PosterTex, BIKE_SHOP.x, BIKE_SHOP.y + 2.07, BIKE_SHOP.z - 3.12, 0, 3.44, 2.56);
    drawSign(poolSignTex, POOL_CLUB.x - 10.4, POOL_CLUB.y + 5.05, POOL_CLUB.z + 10.25, 0, 8.80, 1.56);
    drawSign(boxingSignTex, BOXING_CLUB.x, BOXING_CLUB.y + 5.75, BOXING_CLUB.z + 9.25, 0, 9.40, 1.66);
    if (!(ppOpen && ppViewMode === "wide")) drawSign(pingpongSignTex, PINGPONG_CLUB.x, PINGPONG_CLUB.y + 5.75, PINGPONG_CLUB.z + 8.45, 0, 11.40, 1.82);
    // تابلوی دوطرفه ابرکشتی ۲ طبقه لاکچری (همراه کشتی حرکت می‌کند!)
    if (yachtFloorView === "all" && !yachtOpen && !playerInsideYacht && cctvIdx !== 8) {
      const chS = Math.cos(YACHT.heading), shS = Math.sin(YACHT.heading);
      const sxA = YACHT.x - 0.5 * chS - 3.45 * shS;
      const szA = YACHT.z + 0.5 * shS - 3.45 * chS;
      drawSign(yachtSignTex, sxA, SEA_Y + 7.25, szA, Math.PI + YACHT.heading, 7.10, 1.38);
      const sxB = YACHT.x - 0.5 * chS + 3.45 * shS;
      const szB = YACHT.z + 0.5 * shS + 3.45 * chS;
      drawSign(yachtSignTex, sxB, SEA_Y + 7.25, szB, YACHT.heading, 7.10, 1.38);
    }

    // 4) دریای مواج نیمه‌شفاف و واحه (رسم بعد از اشیای مات برای شفافیت صحیح!)
    gl.useProgram(waterProg);
    if (sgLoc.aUv >= 0) gl.disableVertexAttribArray(sgLoc.aUv);
    gl.depthMask(false);
    gl.uniformMatrix4fv(wLoc.uProj, false, proj);
    gl.uniformMatrix4fv(wLoc.uView, false, view);
    gl.uniform1f(wLoc.uTime, elapsed);
    gl.uniform1f(wLoc.uSeaY, SEA_Y);
    gl.uniform3fv(wLoc.uSunDir, theme.sunDir);
    gl.uniform3fv(wLoc.uSunColor, theme.sunCol);
    gl.uniform3fv(wLoc.uFogColor, theme.skyFog);
    gl.uniform3fv(wLoc.uCamPos, shakeEye);
    gl.uniform1f(wLoc.uFogNear, fogNearVal);
    gl.uniform1f(wLoc.uFogFar, fogFarVal);
    gl.uniform1f(wLoc.uDayMix, theme.dayMix);

    gl.bindBuffer(gl.ARRAY_BUFFER, waterMesh.posBuf);
    gl.enableVertexAttribArray(wLoc.aPos);
    gl.vertexAttribPointer(wLoc.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, waterMesh.idxBuf);
    gl.drawElements(gl.TRIANGLES, waterMesh.count, gl.UNSIGNED_SHORT, 0);
    gl.depthMask(true);

    // 5) ابرها و ذرات گردوغبار / پاشش آب
    gl.useProgram(mainProg);
    for (const c of CLOUDS) {
      drawMesh(cloudMesh, mat4FromTRS(c.x, c.y, c.z, 0, 0, 0, c.s, c.s, c.s, tmpModel), [1, 1, 1], 0.86, 0.28);
    }
    for (const pt of particles) {
      const t = pt.life / pt.maxLife;
      const sc = pt.size * t;
      drawMesh(particleMesh, mat4FromTRS(pt.x, pt.y, pt.z, pt.life * 4, pt.life * 3, 0, sc, sc, sc, tmpModel), pt.color, t * 0.88, 0.45);
    }

    drawMinimap();
  }

  requestAnimationFrame(frame);
})();
