import type { TimeOfDay } from '../types/goa';

export interface GoanFacadeImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type GoanFacadeVariant = 0 | 1 | 2 | 3 | 4 | 5;

const SIZE = 128;

interface VariantPalette {
  /** Base limewashed plaster / facade RGB */
  plasterBase: [number, number, number];
  /** Slight warm/cool mottle variation */
  plasterAlt: [number, number, number];
  /** Lower subtle wainscot / split-tone band tint */
  bandBase: [number, number, number];
  /** Trim, pilasters, window surrounds, cornices */
  trim: [number, number, number];
  /** Louvered shutter color */
  shutter: [number, number, number];
  /** Shutter louver shadow/slat accent */
  shutterDark: [number, number, number];
  /** Balcony wrought iron / rail / mullion color */
  iron: [number, number, number];
  /** Arched fanlight windows vs rectangular frames */
  arched: boolean;
  /** Render translucent oyster-shell (capiz) gridded window panes */
  oysterShell?: boolean;
  /** Render subtle split AC units on alternate bays (coastal apartments) */
  hasAcUnits: boolean;
  /** Alternate plaster tint on lower floor band */
  splitTone: boolean;
}

const PALETTES: Record<GoanFacadeVariant, VariantPalette> = {
  // Variant 0: Fontainhas Ochre / Mustard heritage villa (arched oyster-shell shutters, dentil cornice, wrought-iron balcony)
  0: {
    plasterBase: [212, 152, 52],
    plasterAlt: [186, 122, 34],
    bandBase: [182, 118, 36],
    trim: [246, 238, 220],
    shutter: [34, 88, 76],
    shutterDark: [16, 46, 40],
    iron: [30, 32, 36],
    arched: true,
    oysterShell: true,
    hasAcUnits: false,
    splitTone: false,
  },
  // Variant 1: Warm Ivory / Terracotta Coral coastal apartment (multi-floor balconies, railings, AC units)
  1: {
    plasterBase: [210, 112, 84],
    plasterAlt: [188, 92, 68],
    bandBase: [232, 214, 188],
    trim: [246, 241, 230],
    shutter: [44, 100, 118],
    shutterDark: [22, 54, 68],
    iron: [42, 46, 52],
    arched: false,
    hasAcUnits: true,
    splitTone: true,
  },
  // Variant 2: Indigo Blue / Seafoam Cream Portuguese villa (timber shutters, carved white pilasters)
  2: {
    plasterBase: [54, 92, 140],
    plasterAlt: [42, 74, 118],
    bandBase: [210, 226, 216],
    trim: [240, 244, 238],
    shutter: [128, 76, 42],
    shutterDark: [68, 38, 22],
    iron: [26, 32, 40],
    arched: true,
    hasAcUnits: false,
    splitTone: true,
  },
  // Variant 3: Goan Bazaar Shophouse (ground-floor striped retail awning + upper shuttered flats)
  3: {
    plasterBase: [222, 182, 134],
    plasterAlt: [198, 152, 102],
    bandBase: [204, 190, 168],
    trim: [246, 238, 222],
    shutter: [38, 92, 68],
    shutterDark: [18, 48, 34],
    iron: [38, 34, 32],
    arched: false,
    hasAcUnits: false,
    splitTone: true,
  },
  // Variant 4: Modern Glass & Concrete Commercial (Patto / Panaji / Margao / Vasco office curtain wall)
  4: {
    plasterBase: [188, 194, 200],
    plasterAlt: [158, 166, 174],
    bandBase: [174, 180, 188],
    trim: [226, 230, 234],
    shutter: [44, 56, 68],
    shutterDark: [26, 34, 42],
    iron: [46, 54, 62],
    arched: false,
    hasAcUnits: false,
    splitTone: false,
  },
  // Variant 5: Coastal Sage-Mint / Sand Villa (louvered verandas, terracotta waist band)
  5: {
    plasterBase: [152, 184, 164],
    plasterAlt: [126, 158, 138],
    bandBase: [226, 212, 184],
    trim: [245, 240, 228],
    shutter: [118, 74, 48],
    shutterDark: [64, 38, 24],
    iron: [42, 46, 44],
    arched: false,
    hasAcUnits: false,
    splitTone: true,
  },
};

interface TodGrading {
  wallMul: [number, number, number];
  trimMul: [number, number, number];
  shadowColor: [number, number, number];
  shadowAlpha: number;
  skyGlassTop: string;
  skyGlassBot: string;
  litProb: number;
  warmGlowColor: string;
  ambientWash: string | null;
}

const TOD_GRADING: Record<TimeOfDay, TodGrading> = {
  noon: {
    wallMul: [1.05, 1.04, 1.02],
    trimMul: [1.04, 1.04, 1.03],
    shadowColor: [30, 40, 56],
    shadowAlpha: 0.24,
    skyGlassTop: '#6498b4',
    skyGlassBot: '#2a4a62',
    litProb: 0,
    warmGlowColor: 'rgba(255, 224, 160, 0)',
    ambientWash: null,
  },
  dawn: {
    wallMul: [0.97, 0.89, 0.86],
    trimMul: [1.0, 0.93, 0.89],
    shadowColor: [42, 40, 68],
    shadowAlpha: 0.28,
    skyGlassTop: '#86a6be',
    skyGlassBot: '#354a66',
    litProb: 0.16,
    warmGlowColor: 'rgba(255, 198, 122, 0.25)',
    ambientWash: 'rgba(255, 178, 138, 0.08)',
  },
  sunset: {
    wallMul: [1.02, 0.78, 0.64],
    trimMul: [1.0, 0.84, 0.72],
    shadowColor: [46, 28, 44],
    shadowAlpha: 0.34,
    skyGlassTop: '#cb7e60',
    skyGlassBot: '#2c2840',
    litProb: 0.46,
    warmGlowColor: 'rgba(255, 172, 74, 0.46)',
    ambientWash: 'rgba(240, 128, 62, 0.11)',
  },
  night: {
    wallMul: [0.33, 0.37, 0.48],
    trimMul: [0.46, 0.48, 0.56],
    shadowColor: [8, 12, 22],
    shadowAlpha: 0.54,
    skyGlassTop: '#162436',
    skyGlassBot: '#0a121d',
    litProb: 0.52,
    warmGlowColor: 'rgba(255, 198, 92, 0.55)',
    ambientWash: 'rgba(16, 28, 50, 0.22)',
  },
};

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgb(c: [number, number, number], mul: [number, number, number] = [1, 1, 1], alpha?: number): string {
  const r = clampByte(c[0] * mul[0]);
  const g = clampByte(c[1] * mul[1]);
  const b = clampByte(c[2] * mul[2]);
  return alpha === undefined ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

/** Deterministic unique MapLibre image ID for a Goan facade texture. */
export function getGoanFacadeImageId(tod: TimeOfDay, variant: GoanFacadeVariant): string {
  return `goa-facade-${tod}-${variant}`;
}

function applyPlasterBaseAndWeathering(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  rand: () => number,
): void {
  ctx.fillStyle = rgb(pal.plasterBase, grade.wallMul);
  ctx.fillRect(0, 0, SIZE, SIZE);

  if (pal.splitTone) {
    ctx.fillStyle = rgb(pal.bandBase, grade.wallMul);
    ctx.fillRect(0, 64, SIZE, 64);
    ctx.fillStyle = rgb(pal.plasterBase, grade.wallMul, 0.22);
    ctx.fillRect(0, 64, SIZE, 8);
  }

  // Hand-troweled limewash mottling wrapped across edges for seamless tiling
  for (let i = 0; i < 48; i++) {
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    const r = 10 + rand() * 22;
    const lighter = rand() > 0.48;
    const c = lighter ? pal.trim : pal.plasterAlt;
    const a = lighter ? 0.045 + rand() * 0.04 : 0.08 + rand() * 0.07;

    for (const ox of [-SIZE, 0, SIZE]) {
      for (const oy of [-SIZE, 0, SIZE]) {
        if (x + ox + r < 0 || x + ox - r > SIZE || y + oy + r < 0 || y + oy - r > SIZE) continue;
        const grad = ctx.createRadialGradient(x + ox, y + oy, 1, x + ox, y + oy, r);
        grad.addColorStop(0, rgb(c, grade.wallMul, a));
        grad.addColorStop(1, rgb(c, grade.wallMul, 0));
        ctx.fillStyle = grad;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }

  // Subtle rainwater weathering streaks beneath cornices & damp base edges
  for (let i = 0; i < 28; i++) {
    const x = Math.floor(rand() * SIZE);
    const storyY = rand() > 0.5 ? 4 : 68;
    const len = 8 + rand() * 22;
    const w = 1 + (rand() > 0.72 ? 1 : 0);
    const gr = ctx.createLinearGradient(0, storyY, 0, storyY + len);
    gr.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0.14 + rand() * 0.09));
    gr.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = gr;
    ctx.fillRect(x, storyY, w, len);
  }
  for (const baseY of [56, 120]) {
    const damp = ctx.createLinearGradient(0, baseY - 12, 0, baseY + 6);
    damp.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0));
    damp.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0.11));
    ctx.fillStyle = damp;
    ctx.fillRect(0, baseY - 12, SIZE, 18);
  }
}

function drawPilaster(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  cx: number,
  width: number,
  alpha: number,
  carvedFlutes: boolean,
): void {
  const px = cx - width / 2;
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, alpha);
  ctx.fillRect(px, 0, width, SIZE);
  ctx.fillStyle = 'rgba(255,252,244,0.22)';
  ctx.fillRect(px + 1, 0, 1, SIZE);
  ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.55);
  ctx.fillRect(px + width - 1, 0, 1, SIZE);
  if (carvedFlutes && width >= 8) {
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.34);
    ctx.fillRect(cx - 1.5, 0, 1, SIZE);
    ctx.fillRect(cx + 0.8, 0, 1, SIZE);
    // Molded capital blocks beneath each cornice line
    for (const cy of [4, 68]) {
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.98);
      ctx.fillRect(px - 2, cy - 1, width + 4, 4);
      ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.55);
      ctx.fillRect(px - 1, cy + 3, width + 2, 2);
    }
  }
}

function drawCornice(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  y: number,
  withDentils: boolean,
): void {
  const sh = ctx.createLinearGradient(0, y + 3, 0, y + 11);
  sh.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.15));
  sh.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
  ctx.fillStyle = sh;
  ctx.fillRect(0, y + 3, SIZE, 8);

  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
  ctx.fillRect(0, y - 2, SIZE, 5);
  ctx.fillStyle = 'rgba(255,250,238,0.32)';
  ctx.fillRect(0, y - 2, SIZE, 1);
  ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.72);
  ctx.fillRect(0, y + 2, SIZE, 1);
  if (withDentils) {
    for (let dx = 4; dx < SIZE; dx += 6) {
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.72);
      ctx.fillRect(dx, y + 3, 3, 2);
      ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.55);
      ctx.fillRect(dx + 3, y + 3, 1, 2);
    }
  }
}

function drawShutteredWindow(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  tod: TimeOfDay,
  rand: () => number,
  cx: number,
  topY: number,
  winW: number,
  winH: number,
  hasBalcony: boolean,
  drawAcUnit: boolean,
): { isLit: boolean } {
  const winX = cx - winW / 2;
  const winY = topY;

  const baySeed = rand();
  const isLit = grade.litProb > 0 && baySeed < grade.litProb;
  const warmTone = rand();

  // Warm window spill halo on plaster when lit at dawn/sunset/night
  if (isLit) {
    const spill = ctx.createRadialGradient(cx, winY + winH * 0.52, 4, cx, winY + winH * 0.58, 30);
    spill.addColorStop(
      0,
      warmTone > 0.32 ? 'rgba(255, 194, 88, 0.42)' : 'rgba(255, 232, 186, 0.34)',
    );
    spill.addColorStop(1, 'rgba(255, 175, 65, 0)');
    ctx.fillStyle = spill;
    ctx.fillRect(cx - 30, winY - 8, 60, winH + 22);
  }

  // White-trimmed outer surround molding
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
  if (pal.arched) {
    ctx.beginPath();
    ctx.arc(cx, winY + 10, winW / 2 + 3.2, Math.PI, 0, false);
    ctx.lineTo(winX + winW + 3.2, winY + winH + 2);
    ctx.lineTo(winX - 3.2, winY + winH + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 1);
    ctx.fillRect(cx - 2, winY - 4, 4, 4);
  } else {
    ctx.fillRect(winX - 3, winY - 2, winW + 6, winH + 4);
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 1);
    ctx.fillRect(winX - 5, winY - 4, winW + 10, 3);
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.8);
    ctx.fillRect(winX - 4, winY - 1, winW + 8, 2);
  }

  // Recessed inner frame reveal shadow
  ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], Math.min(0.85, grade.shadowAlpha + 0.45));
  if (pal.arched) {
    ctx.beginPath();
    ctx.arc(cx, winY + 10, winW / 2, Math.PI, 0, false);
    ctx.lineTo(winX + winW, winY + winH);
    ctx.lineTo(winX, winY + winH);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(winX, winY, winW, winH);
  }

  // Glass / oyster-shell panes
  ctx.save();
  if (pal.arched) {
    ctx.beginPath();
    ctx.arc(cx, winY + 10, winW / 2 - 1, Math.PI, 0, false);
    ctx.lineTo(winX + winW - 1, winY + winH - 1);
    ctx.lineTo(winX + 1, winY + winH - 1);
    ctx.closePath();
    ctx.clip();
  } else {
    ctx.beginPath();
    ctx.rect(winX + 1, winY + 1, winW - 2, winH - 2);
    ctx.clip();
  }

  if (isLit) {
    const gGrad = ctx.createLinearGradient(winX, winY, winX, winY + winH);
    if (pal.oysterShell) {
      // Translucent capiz / oyster-shell warm golden glow
      gGrad.addColorStop(0, '#fff0b8');
      gGrad.addColorStop(0.55, '#f6b850');
      gGrad.addColorStop(1, '#c87c24');
    } else if (warmTone > 0.68) {
      gGrad.addColorStop(0, '#ffe8b4');
      gGrad.addColorStop(0.65, '#ffbe5c');
      gGrad.addColorStop(1, '#d9832c');
    } else if (warmTone > 0.25) {
      gGrad.addColorStop(0, '#ffd478');
      gGrad.addColorStop(0.6, '#f49c36');
      gGrad.addColorStop(1, '#b85b18');
    } else {
      gGrad.addColorStop(0, '#fff2d6');
      gGrad.addColorStop(0.7, '#e8cfa0');
      gGrad.addColorStop(1, '#b48f58');
    }
    ctx.fillStyle = gGrad;
    ctx.fillRect(winX, winY, winW, winH);

    // Subtle interior curtain / blind silhouette
    ctx.fillStyle = 'rgba(42, 24, 14, 0.25)';
    if (rand() > 0.4) {
      ctx.fillRect(winX, winY, winW, 5 + rand() * 4);
    } else {
      ctx.fillRect(winX + 1, winY, 4.5, winH);
    }
  } else if (pal.oysterShell) {
    // Pearlescent Goan oyster-shell / capiz daylight glaze
    const shellGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY + winH);
    if (tod === 'night') {
      shellGrad.addColorStop(0, '#273545');
      shellGrad.addColorStop(1, '#141e2a');
    } else if (tod === 'sunset') {
      shellGrad.addColorStop(0, '#d8aa86');
      shellGrad.addColorStop(1, '#68524d');
    } else {
      shellGrad.addColorStop(0, '#ede7d6');
      shellGrad.addColorStop(0.5, '#cbd4cd');
      shellGrad.addColorStop(1, '#8ea6a6');
    }
    ctx.fillStyle = shellGrad;
    ctx.fillRect(winX, winY, winW, winH);
    // Faint pearlescent shell cell highlights
    for (let gy = winY + 10; gy < winY + winH - 1; gy += 6) {
      for (let gx = winX + 1; gx < winX + winW - 1; gx += 4.5) {
        if ((gx + gy) % 2 > 0.8) {
          ctx.fillStyle =
            tod === 'night' ? 'rgba(180,200,220,0.08)' : 'rgba(255,252,240,0.22)';
          ctx.fillRect(gx, gy, 3.5, 4.5);
        }
      }
    }
  } else {
    const glassGrad = ctx.createLinearGradient(winX, winY, winX, winY + winH);
    glassGrad.addColorStop(0, grade.skyGlassTop);
    glassGrad.addColorStop(1, grade.skyGlassBot);
    ctx.fillStyle = glassGrad;
    ctx.fillRect(winX, winY, winW, winH);

    // Diagonal sky reflection sheen
    ctx.fillStyle =
      tod === 'night' ? 'rgba(130, 165, 210, 0.08)' : 'rgba(255, 250, 240, 0.24)';
    ctx.beginPath();
    ctx.moveTo(winX + 1, winY + 14);
    ctx.lineTo(winX + 11, winY + 1);
    ctx.lineTo(winX + 16, winY + 1);
    ctx.lineTo(winX + 1, winY + 20);
    ctx.closePath();
    ctx.fill();
  }

  // Window muntins & capiz shell grid
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.92);
  ctx.fillRect(cx - 0.75, winY + (pal.arched ? 9 : 1), 1.5, winH);
  ctx.fillRect(winX, winY + 10, winW, 1.6);
  if (pal.oysterShell) {
    for (let gy = winY + 16; gy < winY + winH; gy += 6) {
      ctx.fillRect(winX, gy, winW, 0.9);
    }
    for (let gx = winX + 4.5; gx < winX + winW; gx += 4.5) {
      ctx.fillRect(gx, winY + 10, 0.85, winH - 10);
    }
  } else {
    ctx.fillRect(winX, winY + 22, winW, 1.2);
  }
  if (pal.arched) {
    ctx.strokeStyle = rgb(pal.trim, grade.trimMul, 0.92);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx, winY + 10);
    ctx.lineTo(cx - 6, winY + 3);
    ctx.moveTo(cx, winY + 10);
    ctx.lineTo(cx + 6, winY + 3);
    ctx.stroke();
  }
  ctx.restore();

  // Flanking open louvered wooden shutters
  const shW = 9;
  const shTop = pal.arched ? winY + 8 : winY;
  const shH = pal.arched ? winH - 8 : winH;
  const drawShutter = (sx: number) => {
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.65);
    ctx.fillRect(sx + 1, shTop + 1, shW, shH);
    ctx.fillStyle = rgb(pal.shutter, grade.wallMul);
    ctx.fillRect(sx, shTop, shW, shH);
    for (let ly = shTop + 3; ly < shTop + shH - 2; ly += 3) {
      ctx.fillStyle = rgb(pal.shutterDark, grade.wallMul, 0.85);
      ctx.fillRect(sx + 2, ly, shW - 4, 1);
      ctx.fillStyle = 'rgba(255,248,232,0.14)';
      ctx.fillRect(sx + 2, ly + 1, shW - 4, 1);
    }
    ctx.fillStyle = rgb(pal.shutter, grade.wallMul);
    ctx.fillRect(sx + 1, shTop + Math.floor(shH * 0.5), shW - 2, 2);
  };
  drawShutter(winX - shW - 2);
  drawShutter(winX + winW + 2);

  // Window sill drip shadow & projecting ledge
  ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.9);
  ctx.fillRect(winX - 4, winY + winH + 4, winW + 8, 4);
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
  ctx.fillRect(winX - 4, winY + winH + 1, winW + 8, 3);
  if (rand() > 0.35) {
    const sg = ctx.createLinearGradient(0, winY + winH + 4, 0, winY + winH + 14);
    sg.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0.16));
    sg.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = sg;
    ctx.fillRect(winX - 1, winY + winH + 4, 2, 10);
    ctx.fillRect(winX + winW - 1, winY + winH + 4, 2, 8);
  }

  // Wrought-iron Juliet / heritage balcony
  if (hasBalcony) {
    const balW = winW + 24;
    const balX = cx - balW / 2;
    const slabY = winY + winH + 2;
    const railTop = slabY - 11;

    const bs = ctx.createLinearGradient(0, slabY + 3, 0, slabY + 11);
    bs.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.1));
    bs.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = bs;
    ctx.fillRect(balX, slabY + 3, balW, 8);

    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.94);
    ctx.fillRect(balX, slabY, balW, 3);
    ctx.fillRect(balX + 3, slabY + 3, 3, 4);
    ctx.fillRect(balX + balW - 6, slabY + 3, 3, 4);

    ctx.fillStyle = rgb(pal.iron, tod === 'night' ? [0.6, 0.65, 0.72] : [1, 1, 1]);
    ctx.fillRect(balX, railTop, balW, 1.5);
    ctx.fillRect(balX, slabY - 2, balW, 1);
    for (let rx = balX + 2; rx <= balX + balW - 2; rx += 4) {
      ctx.fillRect(rx, railTop, 1.2, 11);
    }
    if (isLit) {
      ctx.fillStyle = 'rgba(255, 200, 108, 0.28)';
      ctx.fillRect(balX + 6, railTop, balW - 12, 1);
    }
  }

  if (drawAcUnit) {
    const acX = winX + winW - 5;
    const acY = winY + winH + 6;
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.78);
    ctx.fillRect(acX + 1, acY + 1, 12, 8);
    ctx.fillStyle = rgb([220, 218, 212], grade.trimMul);
    ctx.fillRect(acX, acY, 12, 8);
    ctx.fillStyle = rgb(pal.iron, grade.wallMul, 0.85);
    ctx.fillRect(acX + 1, acY + 8, 2, 2);
    ctx.fillRect(acX + 9, acY + 8, 2, 2);
    ctx.fillStyle = rgb([44, 50, 56], [1, 1, 1], 0.88);
    ctx.beginPath();
    ctx.arc(acX + 4.5, acY + 4, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(40,46,52,0.5)';
    ctx.fillRect(acX + 9, acY + 1.5, 1.5, 5);
  }

  return { isLit };
}

/** Variant 3: Goan Bazaar Shophouse (striped retail awning below + shuttered flats above). */
function renderBazaarShophouse(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  tod: TimeOfDay,
  rand: () => number,
): void {
  applyPlasterBaseAndWeathering(ctx, pal, grade, rand);

  // Subtle heritage pilasters on upper story
  drawPilaster(ctx, pal, grade, 0, 6, 0.84, false);
  drawPilaster(ctx, pal, grade, 64, 5, 0.72, false);
  drawPilaster(ctx, pal, grade, 128, 6, 0.84, false);
  drawCornice(ctx, pal, grade, 0, false);
  drawCornice(ctx, pal, grade, 128, false);

  // Upper residential shuttered flats
  drawShutteredWindow(ctx, pal, grade, tod, rand, 32, 13, 18, 30, true, false);
  drawShutteredWindow(ctx, pal, grade, tod, rand, 96, 13, 18, 30, true, false);

  // Painted Goan shopfront signboard fascia (y=56..66)
  ctx.fillStyle = rgb([34, 72, 86], grade.wallMul);
  ctx.fillRect(0, 56, SIZE, 10);
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.92);
  ctx.fillRect(0, 55, SIZE, 1.5);
  ctx.fillRect(0, 65.5, SIZE, 1.5);
  // Crisp abstract lettering dashes on shop signboards
  ctx.fillStyle = tod === 'night' ? '#ffe09a' : rgb([246, 224, 164], grade.trimMul);
  for (let bx = 9; bx < 54; bx += 7) {
    ctx.fillRect(bx, 59.5, 4.5, 3);
  }
  ctx.fillStyle = rgb([138, 42, 46], grade.wallMul);
  ctx.fillRect(66, 57, 56, 8);
  ctx.fillStyle = tod === 'night' ? '#ffebbc' : rgb([248, 240, 220], grade.trimMul);
  for (let bx = 73; bx < 116; bx += 7.5) {
    ctx.fillRect(bx, 59.5, 4.8, 3);
  }

  // Ground-floor dark terrazzo plinth base
  ctx.fillStyle = rgb([92, 88, 82], grade.wallMul);
  ctx.fillRect(0, 121, SIZE, 7);

  // Retail storefront glass bays beneath awning
  const shopLit = tod === 'night' || tod === 'sunset' ? true : tod === 'dawn' && rand() > 0.35;
  for (const bx of [6, 70]) {
    const sw = 52;
    const sy = 80;
    const sh = 41;
    // Frame surround
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.9);
    ctx.fillRect(bx - 2, sy - 1, sw + 4, sh + 2);

    if (shopLit) {
      const sGrad = ctx.createLinearGradient(bx, sy, bx, sy + sh);
      sGrad.addColorStop(0, tod === 'night' ? '#ffe9b2' : '#ffdfb0');
      sGrad.addColorStop(0.55, tod === 'night' ? '#f5b14e' : '#e6a862');
      sGrad.addColorStop(1, '#9e622a');
      ctx.fillStyle = sGrad;
      ctx.fillRect(bx, sy, sw, sh);
      // Warm interior spill onto pavement plinth
      ctx.fillStyle = 'rgba(255, 198, 108, 0.28)';
      ctx.fillRect(bx - 4, 121, sw + 8, 7);
    } else {
      const sGrad = ctx.createLinearGradient(bx, sy, bx, sy + sh);
      sGrad.addColorStop(0, '#3a5464');
      sGrad.addColorStop(1, '#1d2a34');
      ctx.fillStyle = sGrad;
      ctx.fillRect(bx, sy, sw, sh);
      // Subtle diagonal storefront reflection
      ctx.fillStyle = 'rgba(255, 250, 240, 0.16)';
      ctx.beginPath();
      ctx.moveTo(bx + 2, sy + 28);
      ctx.lineTo(bx + 22, sy + 2);
      ctx.lineTo(bx + 30, sy + 2);
      ctx.lineTo(bx + 2, sy + 36);
      ctx.closePath();
      ctx.fill();
    }
    // Display shelf / merchandise silhouettes
    ctx.fillStyle = shopLit ? 'rgba(66, 36, 18, 0.36)' : 'rgba(18, 22, 28, 0.38)';
    ctx.fillRect(bx + 4, sy + 28, 16, 13);
    ctx.fillRect(bx + 23, sy + 24, 11, 17);
    ctx.fillRect(bx + 37, sy + 30, 11, 11);
    // Vertical storefront mullions
    ctx.fillStyle = rgb(pal.iron, grade.wallMul);
    ctx.fillRect(bx + 17, sy, 2, sh);
    ctx.fillRect(bx + 34, sy, 2, sh);
  }

  // Deep shadow directly beneath retail awning
  const awSh = ctx.createLinearGradient(0, 79, 0, 92);
  awSh.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], Math.min(0.75, grade.shadowAlpha + 0.36)));
  awSh.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
  ctx.fillStyle = awSh;
  ctx.fillRect(0, 79, SIZE, 13);

  // Projecting colorful striped retail awnings (crimson/cream left, coastal-blue/cream right)
  const drawAwning = (ax: number, aw: number, stripeA: [number, number, number], stripeB: [number, number, number]) => {
    const ay = 66;
    const ah = 13;
    const stripeW = 6.5;
    for (let sx = 0; sx < aw; sx += stripeW) {
      const idx = Math.round(sx / stripeW);
      const col = idx % 2 === 0 ? stripeA : stripeB;
      const w = Math.min(stripeW, aw - sx);
      ctx.fillStyle = rgb(col, grade.wallMul);
      ctx.fillRect(ax + sx, ay, w, ah);
      // Slight sunlit upper slope vs scalloped valance shadow
      ctx.fillStyle = 'rgba(255,250,240,0.16)';
      ctx.fillRect(ax + sx, ay, w, 4);
      ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], 0.25);
      ctx.fillRect(ax + sx, ay + ah - 3, w, 3);
      // Scalloped fringe bump
      ctx.fillStyle = rgb(col, grade.wallMul);
      ctx.beginPath();
      ctx.arc(ax + sx + w * 0.5, ay + ah, w * 0.48, 0, Math.PI);
      ctx.fill();
    }
    // Crisp awning rod edge
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.72);
    ctx.fillRect(ax, ay, aw, 1.5);
  };
  drawAwning(0, 62, [196, 56, 48], [246, 238, 222]);
  drawAwning(66, 62, [34, 108, 152], [246, 238, 222]);

  if (grade.ambientWash) {
    ctx.fillStyle = grade.ambientWash;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
}

/** Variant 4: Modern Glass & Concrete Commercial (Patto / Panaji / Margao / Vasco curtain wall). */
function renderModernCommercial(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  tod: TimeOfDay,
  rand: () => number,
): void {
  // Architectural concrete core shell
  ctx.fillStyle = rgb(pal.plasterBase, grade.wallMul);
  ctx.fillRect(0, 0, SIZE, SIZE);

  const stories = [
    { top: 10, h: 48, slabY: 0 },
    { top: 74, h: 48, slabY: 64 },
  ];

  for (const st of stories) {
    // Full-width recessed curtain-wall bays split by central concrete column
    const bays = [
      { x: 5, w: 54 },
      { x: 69, w: 54 },
    ];
    for (const bay of bays) {
      const bayLit =
        tod === 'night'
          ? rand() < 0.72
          : tod === 'sunset'
            ? rand() < 0.62
            : tod === 'dawn'
              ? rand() < 0.25
              : false;
      const warmOffice = rand() > 0.35;

      // Glass fill
      const gGrad = ctx.createLinearGradient(bay.x, st.top, bay.x, st.top + st.h);
      if (bayLit) {
        if (warmOffice) {
          gGrad.addColorStop(0, '#fff0c8');
          gGrad.addColorStop(0.32, '#ffd07c');
          gGrad.addColorStop(0.75, '#e89d42');
          gGrad.addColorStop(1, '#9c622c');
        } else {
          // Neutral-cool LED open-plan floor
          gGrad.addColorStop(0, '#e8f4fa');
          gGrad.addColorStop(0.45, '#b6d2e4');
          gGrad.addColorStop(1, '#688296');
        }
        ctx.fillStyle = gGrad;
        ctx.fillRect(bay.x, st.top, bay.w, st.h);

        // Ceiling strip lights reflection near top
        ctx.fillStyle = 'rgba(255, 255, 245, 0.45)';
        ctx.fillRect(bay.x + 6, st.top + 5, 16, 2.5);
        ctx.fillRect(bay.x + 30, st.top + 5, 16, 2.5);
        // Subtle interior desk / furniture horizon band
        ctx.fillStyle = 'rgba(34, 30, 32, 0.38)';
        ctx.fillRect(bay.x, st.top + st.h - 14, bay.w, 14);
        ctx.fillStyle = 'rgba(20, 22, 28, 0.32)';
        ctx.fillRect(bay.x + 12, st.top + 14, 4, st.h - 14);
        ctx.fillRect(bay.x + 38, st.top + 16, 6, st.h - 16);
      } else {
        if (tod === 'night') {
          gGrad.addColorStop(0, '#182838');
          gGrad.addColorStop(1, '#0c1520');
        } else if (tod === 'sunset') {
          gGrad.addColorStop(0, '#d28466');
          gGrad.addColorStop(0.55, '#4c5f75');
          gGrad.addColorStop(1, '#263444');
        } else if (tod === 'dawn') {
          gGrad.addColorStop(0, '#9db8cc');
          gGrad.addColorStop(1, '#3a5268');
        } else {
          gGrad.addColorStop(0, '#72adc8');
          gGrad.addColorStop(0.55, '#3b6d88');
          gGrad.addColorStop(1, '#234458');
        }
        ctx.fillStyle = gGrad;
        ctx.fillRect(bay.x, st.top, bay.w, st.h);

        // Horizontal subtle venetian blinds hint
        ctx.fillStyle = tod === 'night' ? 'rgba(140,175,210,0.06)' : 'rgba(220,238,248,0.12)';
        for (let by = st.top + 4; by < st.top + 22; by += 4) {
          ctx.fillRect(bay.x, by, bay.w, 1.2);
        }

        // Crisp glossy diagonal sky reflection ribbons
        ctx.fillStyle =
          tod === 'night' ? 'rgba(150, 190, 230, 0.08)' : 'rgba(255, 252, 245, 0.24)';
        ctx.beginPath();
        ctx.moveTo(bay.x + 4, st.top + st.h - 4);
        ctx.lineTo(bay.x + 28, st.top + 2);
        ctx.lineTo(bay.x + 36, st.top + 2);
        ctx.lineTo(bay.x + 12, st.top + st.h - 4);
        ctx.closePath();
        ctx.fill();
      }

      // Dark anodized aluminum mullions & transom bar
      ctx.fillStyle = rgb(pal.iron, grade.wallMul);
      for (const mx of [bay.x, bay.x + 13.5, bay.x + 27, bay.x + 40.5, bay.x + bay.w - 1.5]) {
        ctx.fillRect(mx, st.top, 1.8, st.h);
      }
      ctx.fillRect(bay.x, st.top + 15, bay.w, 1.5);
      ctx.fillRect(bay.x, st.top + st.h - 11, bay.w, 1.8);
      // Tinted spandrel edge strip along bottom
      ctx.fillStyle = rgb([54, 68, 80], grade.wallMul, 0.65);
      ctx.fillRect(bay.x, st.top + st.h - 9, bay.w, 9);
    }

    // Cast shadow beneath projecting concrete slab
    const sh = ctx.createLinearGradient(0, st.top, 0, st.top + 7);
    sh.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.1));
    sh.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = sh;
    ctx.fillRect(0, st.top, SIZE, 7);

    // Concrete horizontal floor slab band
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
    ctx.fillRect(0, st.slabY, SIZE, 10);
    ctx.fillStyle = rgb(pal.plasterAlt, grade.wallMul, 0.85);
    ctx.fillRect(0, st.slabY + 7, SIZE, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, st.slabY, SIZE, 1);
  }
  // Wrap slab cleanly at bottom edge (y=122..128)
  ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
  ctx.fillRect(0, 122, SIZE, 6);

  // Structural concrete columns at x=0/64/128
  for (const cx of [0, 64, 128]) {
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.94);
    ctx.fillRect(cx - 5, 0, 10, SIZE);
    ctx.fillStyle = rgb(pal.plasterAlt, grade.wallMul, 0.7);
    ctx.fillRect(cx + 3, 0, 2, SIZE);
  }

  if (grade.ambientWash) {
    ctx.fillStyle = grade.ambientWash;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
}

/** Variant 5: Coastal Sage-Mint / Sand Villa (louvered verandas, terracotta waist band). */
function renderSageVerandaVilla(
  ctx: CanvasRenderingContext2D,
  pal: VariantPalette,
  grade: TodGrading,
  tod: TimeOfDay,
  rand: () => number,
): void {
  applyPlasterBaseAndWeathering(ctx, pal, grade, rand);

  // Subtle corner pilasters
  drawPilaster(ctx, pal, grade, 0, 6, 0.9, false);
  drawPilaster(ctx, pal, grade, 64, 5, 0.86, false);
  drawPilaster(ctx, pal, grade, 128, 6, 0.9, false);

  // Deep overhanging coastal veranda openings (2 bays x 2 stories)
  const bayCenters = [32, 96];
  const storyTops = [9, 75];
  for (let s = 0; s < 2; s++) {
    for (let b = 0; b < 2; b++) {
      const cx = bayCenters[b];
      const topY = storyTops[s];
      const vw = 46;
      const vx = cx - vw / 2;
      const vh = 42;
      const isLit = grade.litProb > 0 && rand() < grade.litProb;

      // Shaded recessed veranda cavity
      ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], Math.min(0.72, grade.shadowAlpha + 0.28));
      ctx.fillRect(vx, topY, vw, vh);

      // Warm interior door/window behind veranda posts
      const dw = 18;
      const dx = cx - dw / 2;
      if (isLit) {
        const spill = ctx.createRadialGradient(cx, topY + 24, 3, cx, topY + 26, 26);
        spill.addColorStop(0, 'rgba(255, 196, 94, 0.5)');
        spill.addColorStop(1, 'rgba(255, 170, 60, 0)');
        ctx.fillStyle = spill;
        ctx.fillRect(vx, topY, vw, vh);

        const gGrad = ctx.createLinearGradient(dx, topY + 9, dx, topY + vh - 6);
        gGrad.addColorStop(0, '#ffeaaf');
        gGrad.addColorStop(0.6, '#f6b24c');
        gGrad.addColorStop(1, '#ba6d24');
        ctx.fillStyle = gGrad;
        ctx.fillRect(dx, topY + 10, dw, vh - 14);
      } else {
        const gGrad = ctx.createLinearGradient(dx, topY + 10, dx, topY + vh - 6);
        gGrad.addColorStop(0, grade.skyGlassTop);
        gGrad.addColorStop(1, grade.skyGlassBot);
        ctx.fillStyle = gGrad;
        ctx.fillRect(dx, topY + 10, dw, vh - 14);
      }

      // Flanking teak louvered shutters inside veranda
      for (const sx of [dx - 9, dx + dw + 1]) {
        ctx.fillStyle = rgb(pal.shutter, grade.wallMul);
        ctx.fillRect(sx, topY + 10, 8, vh - 14);
        for (let ly = topY + 12; ly < topY + vh - 6; ly += 3) {
          ctx.fillStyle = rgb(pal.shutterDark, grade.wallMul, 0.85);
          ctx.fillRect(sx + 1.5, ly, 5, 1);
        }
      }

      // White veranda top louvered transom frieze
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.94);
      ctx.fillRect(vx - 1, topY, vw + 2, 9);
      for (let ly = topY + 2; ly < topY + 8; ly += 2.2) {
        ctx.fillStyle = rgb([112, 134, 122], grade.wallMul, 0.82);
        ctx.fillRect(vx + 2, ly, vw - 4, 1);
      }

      // Slim veranda timber-white posts
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.98);
      ctx.fillRect(vx, topY, 3, vh);
      ctx.fillRect(vx + vw - 3, topY, 3, vh);
      ctx.fillRect(cx - 1.2, topY + 9, 2.4, vh - 9);

      // Low veranda balustrade railing
      const railY = topY + vh - 11;
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
      ctx.fillRect(vx, railY, vw, 2);
      ctx.fillRect(vx, topY + vh - 2, vw, 3);
      for (let rx = vx + 4; rx < vx + vw - 3; rx += 4) {
        ctx.fillRect(rx, railY + 2, 1.5, 9);
      }
      if (isLit) {
        ctx.fillStyle = 'rgba(255, 206, 118, 0.25)';
        ctx.fillRect(vx + 4, railY, vw - 8, 1);
      }
    }
  }

  // Signature baked-terracotta waist band dividing stories (seamless wrap at y=0/128 and y=59..68)
  const drawTerracottaBand = (y: number, h: number) => {
    const sh = ctx.createLinearGradient(0, y + h, 0, y + h + 7);
    sh.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.15));
    sh.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = sh;
    ctx.fillRect(0, y + h, SIZE, 7);

    ctx.fillStyle = rgb([178, 86, 56], grade.wallMul);
    ctx.fillRect(0, y, SIZE, h);
    ctx.fillStyle = 'rgba(255, 224, 198, 0.22)';
    ctx.fillRect(0, y + 1, SIZE, 1.5);
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
    ctx.fillRect(0, y - 1.5, SIZE, 2);
    ctx.fillRect(0, y + h - 1, SIZE, 2);
  };
  drawTerracottaBand(0, 6);
  drawTerracottaBand(59, 9);
  drawTerracottaBand(124, 5);

  if (grade.ambientWash) {
    ctx.fillStyle = grade.ambientWash;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }
  void tod;
}

/**
 * Generates a crisp 128x128 seamlessly tiling procedural Goan architectural facade
 * texture suitable for MapLibre `map.addImage(id, img)` and `fill-extrusion-pattern`.
 *
 * - Variant 0: Fontainhas Ochre / Mustard heritage villa (arched oyster-shell shutters, dentil cornice, wrought-iron balcony)
 * - Variant 1: Warm Ivory / Terracotta Coral coastal apartment (multi-floor balconies, railings, AC units)
 * - Variant 2: Indigo Blue / Seafoam Cream Portuguese villa (timber shutters, carved white pilasters)
 * - Variant 3: Goan Bazaar Shophouse (ground-floor striped retail awning + upper shuttered flats)
 * - Variant 4: Modern Glass & Concrete Commercial (office curtain wall + warm dusk interior floors)
 * - Variant 5: Coastal Sage-Mint / Sand Villa (louvered verandas, terracotta waist band)
 */
export function createGoanFacadePattern(
  tod: TimeOfDay,
  variant: GoanFacadeVariant,
): GoanFacadeImageData {
  if (typeof document === 'undefined') {
    return { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4) };
  }

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4) };
  }

  const pal = PALETTES[variant];
  const grade = TOD_GRADING[tod];
  const rand = mulberry32(9071 + variant * 1337);

  if (variant === 3) {
    renderBazaarShophouse(ctx, pal, grade, tod, rand);
  } else if (variant === 4) {
    renderModernCommercial(ctx, pal, grade, tod, rand);
  } else if (variant === 5) {
    renderSageVerandaVilla(ctx, pal, grade, tod, rand);
  } else {
    // Classic heritage / apartment Goan plaster variants (0, 1, 2)
    applyPlasterBaseAndWeathering(ctx, pal, grade, rand);

    const isCarved = variant === 2;
    drawPilaster(ctx, pal, grade, 0, isCarved ? 9 : 6, variant === 1 ? 0.65 : 0.9, isCarved);
    drawPilaster(ctx, pal, grade, 64, isCarved ? 8 : 6, variant === 1 ? 0.65 : 0.88, isCarved);
    drawPilaster(ctx, pal, grade, 128, isCarved ? 9 : 6, variant === 1 ? 0.65 : 0.9, isCarved);

    drawCornice(ctx, pal, grade, 0, pal.arched);
    drawCornice(ctx, pal, grade, 64, pal.arched);
    drawCornice(ctx, pal, grade, 128, pal.arched);

    const bayCenters = [32, 96];
    const storyTops = [13, 77];

    for (let s = 0; s < 2; s++) {
      for (let b = 0; b < 2; b++) {
        const cx = bayCenters[b];
        const topY = storyTops[s];
        const hasBalcony =
          variant === 0
            ? s === 0 || b === 1
            : variant === 2
              ? (s === 1 && b === 0) || (s === 0 && b === 1)
              : false;
        const drawAc = pal.hasAcUnits && b === 0;
        drawShutteredWindow(ctx, pal, grade, tod, rand, cx, topY, 20, 34, hasBalcony, drawAc);
      }

      // Continuous multi-floor concrete balcony slabs & iron railings for coastal apartment (variant 1)
      if (variant === 1) {
        const slabY = s === 0 ? 49 : 113;
        const railTop = slabY - 11;
        const bs = ctx.createLinearGradient(0, slabY + 4, 0, slabY + 12);
        bs.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.15));
        bs.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
        ctx.fillStyle = bs;
        ctx.fillRect(0, slabY + 4, SIZE, 8);

        ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.95);
        ctx.fillRect(0, slabY, SIZE, 4);
        ctx.fillStyle = 'rgba(255,252,244,0.28)';
        ctx.fillRect(0, slabY, SIZE, 1);

        ctx.fillStyle = rgb(pal.iron, tod === 'night' ? [0.6, 0.65, 0.72] : [1, 1, 1]);
        ctx.fillRect(0, railTop, SIZE, 1.5);
        ctx.fillRect(0, slabY - 2, SIZE, 1);
        for (let rx = 2; rx < SIZE; rx += 5) {
          ctx.fillRect(rx, railTop, 1.1, 11);
        }
      }
    }

    if (grade.ambientWash) {
      ctx.fillStyle = grade.ambientWash;
      ctx.fillRect(0, 0, SIZE, SIZE);
    }
  }

  // Fine masonry grain noise directly on pixels so surfaces never look plasticky
  // (keep subtle on modern glass commercial curtain wall so panes stay crisp & glossy)
  const imgData = ctx.getImageData(0, 0, SIZE, SIZE);
  const d = imgData.data;
  const grainAmp = variant === 4 ? (tod === 'night' ? 2.5 : 3.5) : tod === 'night' ? 5 : 8;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rand() - 0.5) * grainAmp;
    d[i] = clampByte(d[i] + n);
    d[i + 1] = clampByte(d[i + 1] + n);
    d[i + 2] = clampByte(d[i + 2] + n);
    d[i + 3] = 255;
  }

  return { width: SIZE, height: SIZE, data: d };
}

/**
 * Generates a crisp glowing teal-and-white GPS chevron arrow icon suitable for
 * MapLibre `map.addImage('goa-route-chevron', img)` along active navigation routes.
 */
export function createRouteChevronImage(size = 32): GoanFacadeImageData {
  if (typeof document === 'undefined') {
    return { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };
  }

  const cx = size / 2;
  const cy = size / 2;

  // Soft outer teal glow
  const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, size * 0.48);
  glow.addColorStop(0, 'rgba(20, 184, 166, 0.55)');
  glow.addColorStop(1, 'rgba(20, 184, 166, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Sharp forward-pointing chevron (rightward along MapLibre line bearing)
  ctx.beginPath();
  ctx.moveTo(size * 0.24, size * 0.2);
  ctx.lineTo(size * 0.78, cy);
  ctx.lineTo(size * 0.24, size * 0.8);
  ctx.lineTo(size * 0.39, cy);
  ctx.closePath();

  ctx.fillStyle = '#f0fdfa';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  ctx.strokeStyle = '#0d9488';
  ctx.stroke();

  const imgData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: imgData.data };
}
