import type { TimeOfDay } from '../types/goa';

export interface GoanFacadeImageData {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type GoanFacadeVariant = 0 | 1 | 2;

const SIZE = 128;

interface VariantPalette {
  /** Base limewashed plaster RGB */
  plasterBase: [number, number, number];
  /** Slight warm/cool mottle variation */
  plasterAlt: [number, number, number];
  /** Lower subtle wainscot / band tint */
  bandBase: [number, number, number];
  /** Trim, pilasters, window surrounds, cornices */
  trim: [number, number, number];
  /** Louvered shutter color */
  shutter: [number, number, number];
  /** Shutter louver shadow/slat accent */
  shutterDark: [number, number, number];
  /** Balcony wrought iron / rail color */
  iron: [number, number, number];
  /** Arched fanlight windows vs rectangular tall Portuguese frames */
  arched: boolean;
  /** Render subtle split AC units on alternate bays (coastal apartments) */
  hasAcUnits: boolean;
  /** Alternate plaster tint on lower floor band */
  splitTone: boolean;
}

const PALETTES: Record<GoanFacadeVariant, VariantPalette> = {
  // Variant 0: Fontainhas Ochre / Mustard heritage limewash with white trim & coastal green-indigo shutters
  0: {
    plasterBase: [204, 146, 56],
    plasterAlt: [184, 122, 40],
    bandBase: [168, 108, 36],
    trim: [242, 236, 222],
    shutter: [38, 86, 78],
    shutterDark: [18, 46, 42],
    iron: [32, 34, 38],
    arched: true,
    hasAcUnits: false,
    splitTone: false,
  },
  // Variant 1: Portuguese Warm Ivory / Terracotta Coral coastal apartment with teal-slate shutters & AC units
  1: {
    plasterBase: [208, 114, 88],
    plasterAlt: [226, 208, 184],
    bandBase: [222, 204, 180],
    trim: [246, 240, 228],
    shutter: [46, 98, 116],
    shutterDark: [22, 54, 68],
    iron: [44, 46, 50],
    arched: false,
    hasAcUnits: true,
    splitTone: true,
  },
  // Variant 2: Indigo Blue / Seafoam Cream Goan heritage facade with warm timber shutters
  2: {
    plasterBase: [60, 96, 136],
    plasterAlt: [48, 82, 120],
    bandBase: [212, 224, 214],
    trim: [236, 242, 236],
    shutter: [122, 74, 44],
    shutterDark: [68, 38, 22],
    iron: [28, 32, 40],
    arched: true,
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
    shadowColor: [32, 42, 58],
    shadowAlpha: 0.24,
    skyGlassTop: '#5f8fa8',
    skyGlassBot: '#29485d',
    litProb: 0,
    warmGlowColor: 'rgba(255, 224, 160, 0)',
    ambientWash: null,
  },
  dawn: {
    wallMul: [0.96, 0.88, 0.86],
    trimMul: [1.0, 0.92, 0.88],
    shadowColor: [42, 40, 68],
    shadowAlpha: 0.28,
    skyGlassTop: '#7ea0b8',
    skyGlassBot: '#354965',
    litProb: 0.14,
    warmGlowColor: 'rgba(255, 198, 122, 0.25)',
    ambientWash: 'rgba(255, 178, 138, 0.08)',
  },
  sunset: {
    wallMul: [1.02, 0.78, 0.64],
    trimMul: [1.0, 0.84, 0.72],
    shadowColor: [48, 28, 44],
    shadowAlpha: 0.34,
    skyGlassTop: '#c47b62',
    skyGlassBot: '#2f2940',
    litProb: 0.42,
    warmGlowColor: 'rgba(255, 172, 74, 0.44)',
    ambientWash: 'rgba(240, 128, 62, 0.11)',
  },
  night: {
    wallMul: [0.34, 0.38, 0.48],
    trimMul: [0.46, 0.48, 0.56],
    shadowColor: [8, 12, 22],
    shadowAlpha: 0.52,
    skyGlassTop: '#162233',
    skyGlassBot: '#0c131f',
    litProb: 0.48,
    warmGlowColor: 'rgba(255, 198, 92, 0.52)',
    ambientWash: 'rgba(18, 30, 52, 0.2)',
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

/**
 * Generates a crisp 128x128 seamlessly tiling procedural Goan architectural facade
 * texture suitable for MapLibre `map.addImage(id, img)` and `fill-extrusion-pattern`.
 *
 * - Variant 0: Fontainhas Ochre / Mustard limewashed plaster with arched shuttered windows & balconies
 * - Variant 1: Portuguese Warm Ivory / Terracotta Coral coastal apartment with louvered shutters & AC units
 * - Variant 2: Indigo Blue / Seafoam Cream heritage building facade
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

  // 1. Base limewashed plaster fill (seamless vertical split tone for variants 1 & 2)
  ctx.fillStyle = rgb(pal.plasterBase, grade.wallMul);
  ctx.fillRect(0, 0, SIZE, SIZE);

  if (pal.splitTone) {
    // Upper cornice spandrel or lower seafoam/ivory band wrapping cleanly
    ctx.fillStyle = rgb(pal.bandBase, grade.wallMul);
    ctx.fillRect(0, 64, SIZE, 64);
    // Subtle plaster coat transition line
    ctx.fillStyle = rgb(pal.plasterBase, grade.wallMul, 0.25);
    ctx.fillRect(0, 64, SIZE, 10);
  }

  // 2. Hand-troweled limewash mottling (drawn wrapped across edges for seamless tiling)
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

  // 3. Subtle rainwater grime / coastal weathering streaks beneath cornices & near story bases
  for (let i = 0; i < 28; i++) {
    const x = Math.floor(rand() * SIZE);
    const storyY = rand() > 0.5 ? 4 : 68;
    const len = 8 + rand() * 24;
    const w = 1 + (rand() > 0.72 ? 1 : 0);
    const gr = ctx.createLinearGradient(0, storyY, 0, storyY + len);
    gr.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0.14 + rand() * 0.1));
    gr.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = gr;
    ctx.fillRect(x, storyY, w, len);
  }
  // Soft base dampness band at bottom of each story
  for (const baseY of [56, 120]) {
    const damp = ctx.createLinearGradient(0, baseY - 12, 0, baseY + 6);
    damp.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0));
    damp.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0.12));
    ctx.fillStyle = damp;
    ctx.fillRect(0, baseY - 12, SIZE, 18);
  }

  // 4. Vertical heritage pilasters (wrapped at x=0/128 seam and centered at x=64)
  const drawPilaster = (cx: number) => {
    const px = cx - 3;
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, variant === 1 ? 0.62 : 0.85);
    ctx.fillRect(px, 0, 6, SIZE);
    // Crisp highlight & recessed edge bevel
    ctx.fillStyle = 'rgba(255,252,244,0.18)';
    ctx.fillRect(px + 1, 0, 1, SIZE);
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.55);
    ctx.fillRect(px + 5, 0, 1, SIZE);
  };
  drawPilaster(0);
  drawPilaster(64);
  drawPilaster(128);

  // 5. Horizontal carved cornices & string courses (seamless at y=0/128 and y=64)
  const drawCornice = (y: number) => {
    // Cast shadow beneath cornice
    const sh = ctx.createLinearGradient(0, y + 3, 0, y + 11);
    sh.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.15));
    sh.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
    ctx.fillStyle = sh;
    ctx.fillRect(0, y + 3, SIZE, 8);

    // Molded projecting band
    ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.96);
    ctx.fillRect(0, y - 2, SIZE, 5);
    // Upper highlight edge
    ctx.fillStyle = 'rgba(255,250,238,0.3)';
    ctx.fillRect(0, y - 2, SIZE, 1);
    // Recessed drip groove
    ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.72);
    ctx.fillRect(0, y + 2, SIZE, 1);
    // Subtle decorative dentil teeth on Fontainhas/Indigo heritage variants
    if (pal.arched) {
      for (let dx = 4; dx < SIZE; dx += 6) {
        ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.65);
        ctx.fillRect(dx, y + 3, 3, 2);
        ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.55);
        ctx.fillRect(dx + 3, y + 3, 1, 2);
      }
    }
  };
  drawCornice(0);
  drawCornice(64);
  drawCornice(128);

  // 6. Bays: Windows, louvered shutters, arched transoms, balconies, AC units
  // Deterministic lit window mask per (variant, bay, story) so sunset & night feel organic
  const bayCenters = [32, 96];
  const storyTops = [13, 77];

  for (let s = 0; s < 2; s++) {
    for (let b = 0; b < 2; b++) {
      const cx = bayCenters[b];
      const topY = storyTops[s];
      const winW = 20;
      const winH = 34;
      const winX = cx - winW / 2;
      const winY = topY;

      const baySeed = rand();
      const isLit =
        grade.litProb > 0 &&
        ((tod === 'night' && baySeed < grade.litProb) ||
          (tod === 'sunset' && baySeed < grade.litProb) ||
          (tod === 'dawn' && baySeed < grade.litProb));
      const warmTone = rand(); // varies tungsten warm-white vs golden amber
      const hasBalcony = (s === 0 && (variant === 0 || variant === 1 || b === 1)) || (variant === 2 && s === 1 && b === 0);

      // Subtle window spill halo on wall when lit at sunset/night
      if (isLit) {
        const spill = ctx.createRadialGradient(cx, winY + winH * 0.52, 4, cx, winY + winH * 0.58, 30);
        spill.addColorStop(
          0,
          warmTone > 0.32 ? 'rgba(255, 194, 88, 0.38)' : 'rgba(255, 232, 186, 0.32)',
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
        // Thin keystone ornament at arch apex
        ctx.fillStyle = rgb(pal.trim, grade.trimMul, 1);
        ctx.fillRect(cx - 2, winY - 4, 4, 4);
      } else {
        ctx.fillRect(winX - 3, winY - 2, winW + 6, winH + 4);
        // Projecting lintel hood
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

      // Window glass pane (lit residential interior OR reflective coastal sky glass)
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
        if (warmTone > 0.68) {
          // Warm cream incandescent apartment room
          gGrad.addColorStop(0, '#ffe8b4');
          gGrad.addColorStop(0.65, '#ffbe5c');
          gGrad.addColorStop(1, '#d9832c');
        } else if (warmTone > 0.25) {
          // Golden Goan amber interior
          gGrad.addColorStop(0, '#ffd478');
          gGrad.addColorStop(0.6, '#f49c36');
          gGrad.addColorStop(1, '#b85b18');
        } else {
          // Soft warm-white chandelier/tube hint
          gGrad.addColorStop(0, '#fff2d6');
          gGrad.addColorStop(0.7, '#e8cfa0');
          gGrad.addColorStop(1, '#b48f58');
        }
        ctx.fillStyle = gGrad;
        ctx.fillRect(winX, winY, winW, winH);

        // Subtle interior curtain/blind silhouette on upper edge or side
        ctx.fillStyle = 'rgba(42, 24, 14, 0.28)';
        if (rand() > 0.4) {
          ctx.fillRect(winX, winY, winW, 6 + rand() * 4);
        } else {
          ctx.fillRect(winX + 1, winY, 5, winH);
        }
      } else {
        const glassGrad = ctx.createLinearGradient(winX, winY, winX, winY + winH);
        glassGrad.addColorStop(0, grade.skyGlassTop);
        glassGrad.addColorStop(1, grade.skyGlassBot);
        ctx.fillStyle = glassGrad;
        ctx.fillRect(winX, winY, winW, winH);

        // Crisp diagonal sky reflection sheen
        ctx.fillStyle =
          tod === 'night' ? 'rgba(130, 165, 210, 0.08)' : 'rgba(255, 250, 240, 0.22)';
        ctx.beginPath();
        ctx.moveTo(winX + 1, winY + 14);
        ctx.lineTo(winX + 11, winY + 1);
        ctx.lineTo(winX + 16, winY + 1);
        ctx.lineTo(winX + 1, winY + 20);
        ctx.closePath();
        ctx.fill();
      }

      // Window muntins & transom bar
      ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.92);
      ctx.fillRect(cx - 0.75, winY + (pal.arched ? 9 : 1), 1.5, winH);
      ctx.fillRect(winX, winY + 10, winW, 1.8);
      ctx.fillRect(winX, winY + 22, winW, 1.2);
      if (pal.arched) {
        // Fanlight radial ribs
        ctx.strokeStyle = rgb(pal.trim, grade.trimMul, 0.9);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(cx, winY + 10);
        ctx.lineTo(cx - 6, winY + 3);
        ctx.moveTo(cx, winY + 10);
        ctx.lineTo(cx + 6, winY + 3);
        ctx.stroke();
      }
      ctx.restore();

      // Flanking open louvered wooden shutters (classic Goan architectural signature!)
      const shW = 9;
      const shTop = pal.arched ? winY + 8 : winY;
      const shH = pal.arched ? winH - 8 : winH;
      const drawShutter = (sx: number) => {
        // Drop shadow onto plaster wall
        ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.65);
        ctx.fillRect(sx + 1, shTop + 1, shW, shH);
        // Outer shutter frame
        ctx.fillStyle = rgb(pal.shutter, grade.wallMul);
        ctx.fillRect(sx, shTop, shW, shH);
        // Louver slats
        for (let ly = shTop + 3; ly < shTop + shH - 2; ly += 3) {
          ctx.fillStyle = rgb(pal.shutterDark, grade.wallMul, 0.85);
          ctx.fillRect(sx + 2, ly, shW - 4, 1);
          ctx.fillStyle = 'rgba(255,248,232,0.14)';
          ctx.fillRect(sx + 2, ly + 1, shW - 4, 1);
        }
        // Subtle mid rail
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
      // Subtle sill rain stains
      if (rand() > 0.35) {
        const sg = ctx.createLinearGradient(0, winY + winH + 4, 0, winY + winH + 14);
        sg.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], 0.16));
        sg.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
        ctx.fillStyle = sg;
        ctx.fillRect(winX - 1, winY + winH + 4, 2, 10);
        ctx.fillRect(winX + winW - 1, winY + winH + 4, 2, 8);
      }

      // Wrought-iron balcony slab & vertical balusters
      if (hasBalcony) {
        const balW = winW + 24;
        const balX = cx - balW / 2;
        const slabY = winY + winH + 2;
        const railTop = slabY - 11;

        // Cast slab shadow beneath balcony
        const bs = ctx.createLinearGradient(0, slabY + 3, 0, slabY + 11);
        bs.addColorStop(0, rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 1.1));
        bs.addColorStop(1, rgb(grade.shadowColor, [1, 1, 1], 0));
        ctx.fillStyle = bs;
        ctx.fillRect(balX, slabY + 3, balW, 8);

        // Slab deck
        ctx.fillStyle = rgb(pal.trim, grade.trimMul, 0.94);
        ctx.fillRect(balX, slabY, balW, 3);
        // Support corbels
        ctx.fillRect(balX + 3, slabY + 3, 3, 4);
        ctx.fillRect(balX + balW - 6, slabY + 3, 3, 4);

        // Iron railings (warms subtly when window behind glows)
        ctx.fillStyle = rgb(pal.iron, tod === 'night' ? [0.6, 0.65, 0.72] : [1, 1, 1]);
        ctx.fillRect(balX, railTop, balW, 1.5);
        ctx.fillRect(balX, slabY - 2, balW, 1);
        for (let rx = balX + 2; rx <= balX + balW - 2; rx += 4) {
          ctx.fillRect(rx, railTop, 1.2, 11);
        }
        if (isLit) {
          ctx.fillStyle = 'rgba(255, 200, 108, 0.25)';
          ctx.fillRect(balX + 6, railTop, balW - 12, 1);
        }
      }

      // Subtle split-AC condenser unit tucked beneath sill on non-balcony coastal apartment bays
      if (pal.hasAcUnits && !hasBalcony && b === 0) {
        const acX = winX + winW - 6;
        const acY = winY + winH + 6;
        ctx.fillStyle = rgb(grade.shadowColor, [1, 1, 1], grade.shadowAlpha * 0.78);
        ctx.fillRect(acX + 1, acY + 1, 12, 8);
        ctx.fillStyle = rgb([218, 216, 210], grade.trimMul);
        ctx.fillRect(acX, acY, 12, 8);
        // Mounting brackets
        ctx.fillStyle = rgb(pal.iron, grade.wallMul, 0.85);
        ctx.fillRect(acX + 1, acY + 8, 2, 2);
        ctx.fillRect(acX + 9, acY + 8, 2, 2);
        // Fan circular dark grille
        ctx.fillStyle = rgb([46, 52, 58], [1, 1, 1], 0.88);
        ctx.beginPath();
        ctx.arc(acX + 4.5, acY + 4, 2.7, 0, Math.PI * 2);
        ctx.fill();
        // Vertical louver slots
        ctx.fillStyle = 'rgba(40,46,52,0.5)';
        ctx.fillRect(acX + 9, acY + 1.5, 1.5, 5);
      }
    }
  }

  // 7. Ambient time-of-day atmospheric tint wash
  if (grade.ambientWash) {
    ctx.fillStyle = grade.ambientWash;
    ctx.fillRect(0, 0, SIZE, SIZE);
  }

  // 8. Fine masonry grain noise directly on pixels so surfaces never look plasticky
  const imgData = ctx.getImageData(0, 0, SIZE, SIZE);
  const d = imgData.data;
  const grainAmp = tod === 'night' ? 5 : 8;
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
