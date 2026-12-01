// Tiny Robot Coffee Buddy — a cozy indie-game icon drawn procedurally.
//
// The program paints a 1024x1024 picture of a tiny robot buddy holding a cup
// of coffee, entirely from shapes (circles, rounded rectangles, capsules,
// arcs) onto a pixel buffer, then writes it as a PNG with a minimal encoder
// built on Node's built-in zlib. No dependencies, no randomness, no network:
// running it twice produces byte-identical output.
//
// Usage: node main.ts [output-path]   (default: /output/entry.png)

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;
const SS = 2; // supersampling factor: paint at 2048, downsample to 1024.
const PW = W * SS;
const PH = H * SS;

type RGB = [number, number, number];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------
// Pixel canvas (RGBA, premultiplied-free alpha blending)
// ---------------------------------------------------------------------------

class Canvas {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8ClampedArray;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    // Start fully opaque white; the background painter covers everything.
    for (let i = 0; i < w * h; i++) {
      this.data[i * 4 + 3] = 255;
    }
  }

  set(x: number, y: number, c: RGB, a: number): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4;
    if (a >= 1) {
      this.data[i] = c[0];
      this.data[i + 1] = c[1];
      this.data[i + 2] = c[2];
      this.data[i + 3] = 255;
      return;
    }
    const ia = 1 - a;
    this.data[i] = Math.round(c[0] * a + this.data[i] * ia);
    this.data[i + 1] = Math.round(c[1] * a + this.data[i + 1] * ia);
    this.data[i + 2] = Math.round(c[2] * a + this.data[i + 2] * ia);
  }

  fillRect(x0: number, y0: number, x1: number, y1: number, c: RGB, a = 1): void {
    const xa = Math.max(0, Math.floor(x0));
    const xb = Math.min(this.w - 1, Math.ceil(x1));
    const ya = Math.max(0, Math.floor(y0));
    const yb = Math.min(this.h - 1, Math.ceil(y1));
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) this.set(x, y, c, a);
    }
  }

  fillCircle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
    const xa = Math.max(0, Math.floor(cx - r));
    const xb = Math.min(this.w - 1, Math.ceil(cx + r));
    const ya = Math.max(0, Math.floor(cy - r));
    const yb = Math.min(this.h - 1, Math.ceil(cy + r));
    const r2 = r * r;
    for (let y = ya; y <= yb; y++) {
      const dy = y + 0.5 - cy;
      for (let x = xa; x <= xb; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy * dy <= r2) this.set(x, y, c, a);
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1): void {
    const xa = Math.max(0, Math.floor(cx - rx));
    const xb = Math.min(this.w - 1, Math.ceil(cx + rx));
    const ya = Math.max(0, Math.floor(cy - ry));
    const yb = Math.min(this.h - 1, Math.ceil(cy + ry));
    for (let y = ya; y <= yb; y++) {
      const dy = (y + 0.5 - cy) / ry;
      for (let x = xa; x <= xb; x++) {
        const dx = (x + 0.5 - cx) / rx;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c, a);
      }
    }
  }

  fillRoundedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    c: RGB,
    a = 1,
  ): void {
    const xa = Math.max(0, Math.floor(x));
    const xb = Math.min(this.w - 1, Math.ceil(x + w));
    const ya = Math.max(0, Math.floor(y));
    const yb = Math.min(this.h - 1, Math.ceil(y + h));
    const cx0 = x + r;
    const cx1 = x + w - r;
    const cy0 = y + r;
    const cy1 = y + h - r;
    const r2 = r * r;
    for (let yy = ya; yy <= yb; yy++) {
      for (let xx = xa; xx <= xb; xx++) {
        const px = xx + 0.5;
        const py = yy + 0.5;
        const qx = clamp(px, cx0, cx1);
        const qy = clamp(py, cy0, cy1);
        const dx = px - qx;
        const dy = py - qy;
        if (dx * dx + dy * dy <= r2) this.set(xx, yy, c, a);
      }
    }
  }

  // Thick line with round caps, drawn as a capsule.
  capsule(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    const r = width / 2;
    const xa = Math.max(0, Math.floor(Math.min(x0, x1) - r));
    const xb = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1) + r));
    const ya = Math.max(0, Math.floor(Math.min(y0, y1) - r));
    const yb = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1) + r));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        let t = len2 === 0 ? 0 : ((px - x0) * dx + (py - y0) * dy) / len2;
        t = clamp(t, 0, 1);
        const qx = x0 + dx * t;
        const qy = y0 + dy * t;
        const ddx = px - qx;
        const ddy = py - qy;
        if (ddx * ddx + ddy * ddy <= r * r) this.set(x, y, c, a);
      }
    }
  }

  // Stroke of a circular arc, sampled as small circles for round caps/joins.
  arcStroke(
    cx: number,
    cy: number,
    r: number,
    a0: number,
    a1: number,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) * r));
    for (let i = 0; i <= steps; i++) {
      const t = a0 + ((a1 - a0) * i) / steps;
      this.fillCircle(cx + Math.cos(t) * r, cy + Math.sin(t) * r, width / 2, c, a);
    }
  }

  // Wavy polyline stroke (steam), sampled as small circles.
  polylineStroke(
    pts: Array<[number, number]>,
    width: number,
    c: RGB,
    a = 1,
  ): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(2, Math.ceil(dist / (width / 3)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        this.fillCircle(
          lerp(x0, x1, t),
          lerp(y0, y1, t),
          width / 2,
          c,
          a,
        );
      }
    }
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    c: RGB,
    a = 1,
  ): void {
    const xa = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const xb = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const ya = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const yb = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1, y2)));
    const d = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (d === 0) return;
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const s =
          ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) / d;
        const t =
          ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) / d;
        const u = 1 - s - t;
        if (s >= 0 && t >= 0 && u >= 0) this.set(x, y, c, a);
      }
    }
  }

  // Soft radial glow: alpha fades from aMax at the centre to 0 at radius r.
  radialGlow(cx: number, cy: number, r: number, c: RGB, aMax: number): void {
    const xa = Math.max(0, Math.floor(cx - r));
    const xb = Math.min(this.w - 1, Math.ceil(cx + r));
    const ya = Math.max(0, Math.floor(cy - r));
    const yb = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r;
        if (d >= 1) continue;
        const a = aMax * (1 - d) * (1 - d);
        this.set(x, y, c, a);
      }
    }
  }
}

function heart(cv: Canvas, cx: number, cy: number, s: number, c: RGB, a = 1): void {
  // Two lobes plus a downward triangle.
  cv.fillCircle(cx - s * 0.36, cy - s * 0.18, s * 0.42, c, a);
  cv.fillCircle(cx + s * 0.36, cy - s * 0.18, s * 0.42, c, a);
  cv.fillTriangle(
    cx - s * 0.74,
    cy - s * 0.05,
    cx + s * 0.74,
    cy - s * 0.05,
    cx,
    cy + s * 0.85,
    c,
    a,
  );
}

// A wavy steam path rising from (x, y0) to (x, y1).
function steamPath(
  x: number,
  y0: number,
  y1: number,
  phase: number,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = lerp(y0, y1, t);
    const sway = Math.sin(t * Math.PI * 2.2 + phase) * 14 * (0.3 + t);
    pts.push([x + sway, y]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
// The picture. All coordinates are in 1024 space and scaled by SS.
// ---------------------------------------------------------------------------

function draw(cv: Canvas): void {
  const S = SS;
  const CREAM = hex("#FCEFD8");
  const CREAM2 = hex("#F6DCAE");
  const HONEY = hex("#EFC28F");
  const TEAL = hex("#7FC9B8");
  const TEAL_DARK = hex("#2E7A68");
  const TEAL_DEEP = hex("#24584D");
  const FACE = hex("#2F3E3C");
  const ORANGE = hex("#F59E5C");
  const ORANGE_DARK = hex("#D97E35");
  const SUN = hex("#FFD166");
  const CORAL = hex("#F26D5B");
  const BLUSH = hex("#F28B82");
  const EYE = hex("#FFE9B0");
  const CUP = hex("#FFF8EC");
  const COFFEE = hex("#6B3F22");
  const WOOD = hex("#C08A5A");
  const WOOD_DARK = hex("#A96F42");
  const WHITE = hex("#FFFFFF");
  const LEAF = hex("#6FA287");

  // --- warm vertical gradient background -------------------------------
  for (let y = 0; y < PH; y++) {
    const t = y / PH;
    const top = t < 0.55 ? lerp(0, 1, t / 0.55) : 1;
    let r: number;
    let g: number;
    let b: number;
    if (t < 0.55) {
      r = lerp(CREAM[0], CREAM2[0], top);
      g = lerp(CREAM[1], CREAM2[1], top);
      b = lerp(CREAM[2], CREAM2[2], top);
    } else {
      const u = (t - 0.55) / 0.45;
      r = lerp(CREAM2[0], HONEY[0], u);
      g = lerp(CREAM2[1], HONEY[1], u);
      b = lerp(CREAM2[2], HONEY[2], u);
    }
    for (let x = 0; x < PW; x++) {
      const i = (y * PW + x) * 4;
      cv.data[i] = Math.round(r);
      cv.data[i + 1] = Math.round(g);
      cv.data[i + 2] = Math.round(b);
      cv.data[i + 3] = 255;
    }
  }

  // --- soft light: halo behind the robot, sun dots ----------------------
  cv.radialGlow(512 * S, 520 * S, 470 * S, hex("#FFF7E0"), 0.55);
  cv.radialGlow(170 * S, 160 * S, 120 * S, hex("#FFE9A8"), 0.5);
  cv.radialGlow(860 * S, 130 * S, 80 * S, hex("#FFE9A8"), 0.35);

  // --- tiny floating heart, top right -----------------------------------
  heart(cv, 862 * S, 296 * S, 26 * S, CORAL, 0.9);

  // --- wooden table ------------------------------------------------------
  cv.fillRect(0, 830 * S, PW, PH, WOOD);
  cv.fillRect(0, 830 * S, PW, 846 * S, WOOD_DARK);
  cv.fillRect(0, 846 * S, PW, 852 * S, hex("#D9A06A"));

  // --- round rug under the robot ----------------------------------------
  cv.fillEllipse(512 * S, 908 * S, 330 * S, 52 * S, hex("#F2A65E"), 0.55);
  cv.fillEllipse(512 * S, 908 * S, 270 * S, 40 * S, hex("#E8913F"), 0.35);

  // --- books on the left, plant on the right (quiet cafe props) ---------
  cv.fillRoundedRect(96 * S, 788 * S, 150 * S, 42 * S, 10 * S, hex("#8FB8A8"));
  cv.fillRoundedRect(112 * S, 750 * S, 120 * S, 40 * S, 10 * S, CORAL);
  cv.fillRoundedRect(112 * S, 750 * S, 14 * S, 40 * S, 6 * S, hex("#D9553F"));
  // Plant pot
  cv.fillRoundedRect(852 * S, 762 * S, 86 * S, 68 * S, 12 * S, hex("#D97E35"));
  cv.fillEllipse(895 * S, 762 * S, 46 * S, 12 * S, hex("#B96A28"));
  // Leaves
  cv.fillEllipse(878 * S, 716 * S, 16 * S, 48 * S, LEAF);
  cv.fillEllipse(908 * S, 708 * S, 16 * S, 54 * S, LEAF);
  cv.fillEllipse(895 * S, 690 * S, 15 * S, 56 * S, hex("#7FB08F"));

  // --- drop shadow under the robot --------------------------------------
  cv.fillEllipse(512 * S, 906 * S, 215 * S, 32 * S, hex("#5A3214"), 0.2);

  // --- robot feet ---------------------------------------------------------
  cv.fillRoundedRect(424 * S, 848 * S, 96 * S, 56 * S, 24 * S, TEAL_DEEP);
  cv.fillRoundedRect(504 * S, 848 * S, 96 * S, 56 * S, 24 * S, TEAL_DEEP);
  cv.fillRoundedRect(432 * S, 856 * S, 80 * S, 40 * S, 20 * S, TEAL_DARK);

  // --- arms (behind the body so the shoulders hide) ----------------------
  // Left arm, raised in a happy wave.
  cv.capsule(388 * S, 648 * S, 296 * S, 548 * S, 46 * S, TEAL_DARK);
  cv.capsule(388 * S, 648 * S, 296 * S, 548 * S, 32 * S, TEAL);
  // Right arm, reaching out to hold the cup.
  cv.capsule(636 * S, 648 * S, 700 * S, 676 * S, 46 * S, TEAL_DARK);
  cv.capsule(636 * S, 648 * S, 700 * S, 676 * S, 32 * S, TEAL);

  // --- body ---------------------------------------------------------------
  cv.fillRoundedRect(366 * S, 539 * S, 292 * S, 330 * S, 72 * S, TEAL_DARK);
  cv.fillRoundedRect(372 * S, 545 * S, 280 * S, 318 * S, 66 * S, TEAL);
  // Belly panel
  cv.fillRoundedRect(408 * S, 618 * S, 208 * S, 188 * S, 46 * S, hex("#FFF3D9"));
  // Two little chest buttons
  cv.fillCircle(466 * S, 646 * S, 9 * S, ORANGE);
  cv.fillCircle(558 * S, 646 * S, 9 * S, ORANGE);
  // Heart emblem on the belly
  heart(cv, 512 * S, 716 * S, 44 * S, CORAL);

  // --- ears ----------------------------------------------------------------
  cv.fillRoundedRect(312 * S, 396 * S, 50 * S, 80 * S, 22 * S, ORANGE_DARK);
  cv.fillRoundedRect(662 * S, 396 * S, 50 * S, 80 * S, 22 * S, ORANGE_DARK);
  cv.fillRoundedRect(318 * S, 402 * S, 38 * S, 68 * S, 18 * S, ORANGE);

  // --- antenna --------------------------------------------------------------
  cv.fillCircle(512 * S, 182 * S, 52 * S, SUN, 0.35); // glow
  cv.capsule(512 * S, 292 * S, 512 * S, 208 * S, 16 * S, TEAL_DARK);
  cv.fillCircle(512 * S, 184 * S, 34 * S, hex("#E8A93D"));
  cv.fillCircle(512 * S, 184 * S, 28 * S, SUN);
  cv.fillCircle(502 * S, 174 * S, 9 * S, WHITE, 0.9); // sparkle

  // --- head ------------------------------------------------------------------
  cv.fillRoundedRect(344 * S, 279 * S, 336 * S, 292 * S, 100 * S, TEAL_DARK);
  cv.fillRoundedRect(350 * S, 285 * S, 324 * S, 280 * S, 94 * S, TEAL);

  // --- face screen ------------------------------------------------------------
  cv.fillRoundedRect(388 * S, 325 * S, 248 * S, 205 * S, 56 * S, FACE);
  // Happy closed eyes: upward arcs.
  cv.arcStroke(458 * S, 428 * S, 34 * S, Math.PI * 1.08, Math.PI * 1.92, 17 * S, EYE);
  cv.arcStroke(566 * S, 428 * S, 34 * S, Math.PI * 1.08, Math.PI * 1.92, 17 * S, EYE);
  // Rosy cheeks
  cv.fillEllipse(430 * S, 480 * S, 27 * S, 16 * S, BLUSH, 0.85);
  cv.fillEllipse(594 * S, 480 * S, 27 * S, 16 * S, BLUSH, 0.85);
  // Big warm smile
  cv.arcStroke(512 * S, 448 * S, 44 * S, Math.PI * 0.12, Math.PI * 0.88, 15 * S, EYE);

  // --- waving hand (mitten) ---------------------------------------------------
  cv.fillCircle(288 * S, 540 * S, 30 * S, TEAL_DARK);
  cv.fillCircle(288 * S, 540 * S, 24 * S, TEAL);
  cv.fillCircle(272 * S, 516 * S, 11 * S, TEAL); // thumb bump

  // --- coffee cup, held in the right hand --------------------------------------
  // Steam first (behind the cup rim, above it).
  cv.polylineStroke(steamPath(706 * S, 592 * S, 500 * S, 0.4), 11 * S, WHITE, 0.7);
  cv.polylineStroke(steamPath(756 * S, 592 * S, 494 * S, 2.4), 11 * S, WHITE, 0.7);
  // Handle (behind the cup body edge, drawn as a thick arc).
  cv.arcStroke(800 * S, 648 * S, 30 * S, -Math.PI * 0.42, Math.PI * 0.42, 26 * S, ORANGE_DARK);
  cv.arcStroke(800 * S, 648 * S, 30 * S, -Math.PI * 0.42, Math.PI * 0.42, 16 * S, CUP);
  // Cup body
  cv.fillRoundedRect(664 * S, 586 * S, 132 * S, 122 * S, 28 * S, ORANGE_DARK);
  cv.fillRoundedRect(668 * S, 590 * S, 124 * S, 114 * S, 24 * S, CUP);
  // Warm band around the cup
  cv.fillRect(668 * S, 632 * S, 792 * S, 668 * S, ORANGE);
  // Coffee surface
  cv.fillEllipse(730 * S, 594 * S, 54 * S, 13 * S, COFFEE);
  cv.fillEllipse(730 * S, 594 * S, 40 * S, 8 * S, hex("#8A5A33"));
  // Saucer
  cv.fillEllipse(730 * S, 714 * S, 82 * S, 18 * S, ORANGE_DARK);
  cv.fillEllipse(730 * S, 710 * S, 82 * S, 16 * S, ORANGE);
  // Gripping hand over the cup's left edge
  cv.fillCircle(676 * S, 652 * S, 27 * S, TEAL_DARK);
  cv.fillCircle(676 * S, 652 * S, 21 * S, TEAL);

  // --- a few coffee beans resting on the table ----------------------------------
  cv.fillEllipse(240 * S, 880 * S, 20 * S, 13 * S, COFFEE);
  cv.fillEllipse(268 * S, 896 * S, 16 * S, 11 * S, hex("#8A5A33"));
  cv.fillEllipse(800 * S, 884 * S, 18 * S, 12 * S, COFFEE);
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (colour type 2, RGB, filter 0 per row)
// ---------------------------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(rgb: Buffer, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 (RGB)
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Downsample the SSx buffer to 1024x1024 RGB by averaging each SSxSS block.
function downsample(cv: Canvas): Buffer {
  const rgb = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * PW + (x * SS + sx)) * 4;
          r += cv.data[i];
          g += cv.data[i + 1];
          b += cv.data[i + 2];
        }
      }
      const n = SS * SS;
      const o = (y * W + x) * 3;
      rgb[o] = Math.round(r / n);
      rgb[o + 1] = Math.round(g / n);
      rgb[o + 2] = Math.round(b / n);
    }
  }
  return rgb;
}

function main(): void {
  const out = process.argv[2] ?? "/output/entry.png";
  const cv = new Canvas(PW, PH);
  draw(cv);
  const png = encodePNG(downsample(cv), W, H);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, png);
  console.log(`wrote ${out} (${png.length} bytes, ${W}x${H})`);
}

main();
