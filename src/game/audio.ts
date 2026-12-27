import type { RoadSurface, VehicleId } from '../types/goa';

export interface EngineAudioOpts {
  vehicle?: VehicleId;
  rpm?: number; // 0..1
  gear?: number; // -1..6
  throttle?: number; // 0..1
  slip?: number; // 0..1 tire drift/brake squeal
  surface?: RoadSurface;
  coastalMix?: number; // 0..1 proximity to coast/beach for surf wash
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/** Synthesize a soft-clipping tanh transfer curve for mild exhaust rasp. */
function makeExhaustDriveCurve(drive = 1.6, samples = 256): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

/** Apply an equal-power loop crossfade so looped noise buffers have no seam click. */
function crossfadeLoop(data: Float32Array, loopLen: number, fadeLen: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(loopLen * 4));
  out.set(data.subarray(0, loopLen));
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    const headWeight = Math.sin(t * Math.PI * 0.5);
    const tailWeight = Math.cos(t * Math.PI * 0.5);
    out[i] = data[i] * headWeight + data[loopLen + i] * tailWeight;
  }
  return out;
}

function normalizePeak(data: Float32Array<ArrayBuffer>, targetPeak = 0.85): Float32Array<ArrayBuffer> {
  let maxAbs = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 1e-6) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < data.length; i++) {
      data[i] *= scale;
    }
  }
  return data;
}

function buildNoiseBuffers(ctx: AudioContext): {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
} {
  const sr = ctx.sampleRate;
  const fadeLen = Math.min(2048, Math.floor(sr * 0.08));

  // White noise (2.0s looped)
  const whiteLen = Math.floor(sr * 2.0);
  const rawWhite = new Float32Array(whiteLen + fadeLen);
  for (let i = 0; i < rawWhite.length; i++) {
    rawWhite[i] = Math.random() * 2 - 1;
  }
  const whiteData = normalizePeak(crossfadeLoop(rawWhite, whiteLen, fadeLen), 0.9);
  const white = ctx.createBuffer(1, whiteLen, sr);
  white.copyToChannel(whiteData, 0);

  // Pink noise (4.0s looped, Paul Kellet 7-state approximation)
  const pinkLen = Math.floor(sr * 4.0);
  const rawPink = new Float32Array(pinkLen + fadeLen);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < rawPink.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    rawPink[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  const pinkData = normalizePeak(crossfadeLoop(rawPink, pinkLen, fadeLen), 0.88);
  const pink = ctx.createBuffer(1, pinkLen, sr);
  pink.copyToChannel(pinkData, 0);

  // Brown noise (4.0s looped leaky integrator with gentle DC removal)
  const brownLen = Math.floor(sr * 4.0);
  const rawBrown = new Float32Array(brownLen + fadeLen);
  let last = 0;
  let mean = 0;
  for (let i = 0; i < rawBrown.length; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.025 * w) / 1.025;
    mean = mean * 0.999 + last * 0.001;
    rawBrown[i] = last - mean;
  }
  const brownData = normalizePeak(crossfadeLoop(rawBrown, brownLen, fadeLen), 0.88);
  const brown = ctx.createBuffer(1, brownLen, sr);
  brown.copyToChannel(brownData, 0);

  return { white, pink, brown };
}

/** Synthesize a realistic virtual RPM curve when callers use the legacy 3-arg API. */
function inferVirtualRpm(speedRatio: number, vehicle: VehicleId, boosting: boolean): number {
  const s = clamp(speedRatio, 0, 1.4);
  if (vehicle === 'scooter') {
    // Smooth CVT curve
    return clamp(0.12 + s * 0.72 + (boosting ? 0.1 : 0), 0, 1);
  }
  const gears = vehicle === 'suv' ? [0.18, 0.36, 0.56, 0.78, 1.08] : [0.18, 0.34, 0.52, 0.72, 0.93, 1.2];
  let lower = 0;
  let upper = gears[gears.length - 1];
  for (let i = 0; i < gears.length; i++) {
    if (s <= gears[i] || i === gears.length - 1) {
      upper = gears[i];
      lower = i === 0 ? 0 : gears[i - 1] * 0.68;
      break;
    }
  }
  const span = Math.max(0.08, upper - lower);
  const raw = (s - lower) / span;
  return clamp(0.18 + raw * 0.76 + (boosting ? 0.08 : 0), 0, 1);
}

export class CoastalAudio {
  private ctx: AudioContext | null = null;
  private engineBusGain: GainNode | null = null;
  private ambientBusGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Noise buffers reused for continuous beds and transient SFX
  private whiteBuffer: AudioBuffer | null = null;
  private brownBuffer: AudioBuffer | null = null;

  // Continuous oscillators (engine synthesis)
  private osc1: OscillatorNode | null = null; // primary firing wave
  private osc2: OscillatorNode | null = null; // detuned twin-bank / diesel grit
  private osc3: OscillatorNode | null = null; // sub/body triangle
  private osc4: OscillatorNode | null = null; // exhaust harmonic rasp
  private osc1Gain: GainNode | null = null;
  private osc2Gain: GainNode | null = null;
  private osc3Gain: GainNode | null = null;
  private osc4Gain: GainNode | null = null;

  // Single-cylinder / diesel pulse modulation
  private pulseLfo: OscillatorNode | null = null;
  private pulseDepthGain: GainNode | null = null;
  private pulseCarrierGain: GainNode | null = null;

  // Exhaust shaping (LP body + resonant formant BP + soft-clip drive)
  private exhaustLp: BiquadFilterNode | null = null;
  private exhaustLpGain: GainNode | null = null;
  private exhaustFormant: BiquadFilterNode | null = null;
  private exhaustFormantGain: GainNode | null = null;
  private exhaustDrive: WaveShaperNode | null = null;

  // Turbo spool (SUV) / CVT whine (scooter)
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private turboSpool = 0;

  // Intake / boost hiss
  private intakeSrc: AudioBufferSourceNode | null = null;
  private intakeFilter: BiquadFilterNode | null = null;
  private intakeGain: GainNode | null = null;

  // Tire slip / squeal / sand slide
  private slipSrc: AudioBufferSourceNode | null = null;
  private slipFilterA: BiquadFilterNode | null = null;
  private slipFilterB: BiquadFilterNode | null = null;
  private slipGainA: GainNode | null = null;
  private slipGainB: GainNode | null = null;

  // Wind rush
  private windSrc: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Road surface rolling noise
  private surfaceSrc: AudioBufferSourceNode | null = null;
  private surfaceFilter: BiquadFilterNode | null = null;
  private surfaceGain: GainNode | null = null;

  // Ambient Arabian Sea surf wash
  private surfSwellSrc: AudioBufferSourceNode | null = null;
  private surfFoamSrc: AudioBufferSourceNode | null = null;
  private surfMasterGain: GainNode | null = null;
  private surfWaveLfo: OscillatorNode | null = null;
  private surfSlowLfo: OscillatorNode | null = null;
  private surfSlowToMasterGain: GainNode | null = null;

  private muted = false;
  private lastActive = false;
  private currentVehicle: VehicleId | null = null;

  unlock(): void {
    if (this.ctx || typeof window === 'undefined') return;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;

      const ctx = new Ctx();
      this.ctx = ctx;

      // Master dynamics bus to glue multi-layer engine, surf, tire squeal, horn & chimes
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.16;
      compressor.connect(ctx.destination);

      const engineBusGain = ctx.createGain();
      engineBusGain.gain.value = 0;
      engineBusGain.connect(compressor);
      this.engineBusGain = engineBusGain;

      const ambientBusGain = ctx.createGain();
      ambientBusGain.gain.value = 0;
      ambientBusGain.connect(compressor);
      this.ambientBusGain = ambientBusGain;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.muted ? 0 : 1;
      sfxGain.connect(compressor);
      this.sfxGain = sfxGain;

      // Shared procedural noise buffers
      const buffers = buildNoiseBuffers(ctx);
      this.whiteBuffer = buffers.white;
      this.brownBuffer = buffers.brown;

      // --- Engine oscillator bank ---
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 78;

      const osc2 = ctx.createOscillator();
      osc2.type = 'sawtooth';
      osc2.frequency.value = 79;

      const osc3 = ctx.createOscillator();
      osc3.type = 'triangle';
      osc3.frequency.value = 39;

      const osc4 = ctx.createOscillator();
      osc4.type = 'sawtooth';
      osc4.frequency.value = 156;

      const osc1Gain = ctx.createGain();
      const osc2Gain = ctx.createGain();
      const osc3Gain = ctx.createGain();
      const osc4Gain = ctx.createGain();
      osc1Gain.gain.value = 0.34;
      osc2Gain.gain.value = 0.24;
      osc3Gain.gain.value = 0.42;
      osc4Gain.gain.value = 0.14;

      const pulseCarrierGain = ctx.createGain();
      pulseCarrierGain.gain.value = 1;

      // Single-cylinder / diesel pulse modulation LFO
      const pulseLfo = ctx.createOscillator();
      pulseLfo.type = 'sine';
      pulseLfo.frequency.value = 14;
      const pulseDepthGain = ctx.createGain();
      pulseDepthGain.gain.value = 0;
      pulseLfo.connect(pulseDepthGain);
      pulseDepthGain.connect(pulseCarrierGain.gain);

      osc1.connect(osc1Gain).connect(pulseCarrierGain);
      osc2.connect(osc2Gain).connect(pulseCarrierGain);
      osc3.connect(osc3Gain).connect(pulseCarrierGain);
      osc4.connect(osc4Gain).connect(pulseCarrierGain);

      // Gentle saturation for realistic metallic exhaust harmonics
      const exhaustDrive = ctx.createWaveShaper();
      exhaustDrive.curve = makeExhaustDriveCurve(1.65);
      exhaustDrive.oversample = '2x';
      pulseCarrierGain.connect(exhaustDrive);

      // Parallel lowpass body + resonant bandpass formant
      const exhaustLp = ctx.createBiquadFilter();
      exhaustLp.type = 'lowpass';
      exhaustLp.frequency.value = 420;
      exhaustLp.Q.value = 0.9;
      const exhaustLpGain = ctx.createGain();
      exhaustLpGain.gain.value = 0.72;

      const exhaustFormant = ctx.createBiquadFilter();
      exhaustFormant.type = 'bandpass';
      exhaustFormant.frequency.value = 540;
      exhaustFormant.Q.value = 3.6;
      const exhaustFormantGain = ctx.createGain();
      exhaustFormantGain.gain.value = 0.5;

      exhaustDrive.connect(exhaustLp).connect(exhaustLpGain).connect(engineBusGain);
      exhaustDrive.connect(exhaustFormant).connect(exhaustFormantGain).connect(engineBusGain);

      // Turbo spool / CVT whine
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 1750;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0;
      turboOsc.connect(turboGain).connect(engineBusGain);

      // Boost intake hiss
      const intakeSrc = ctx.createBufferSource();
      intakeSrc.buffer = buffers.white;
      intakeSrc.loop = true;
      const intakeFilter = ctx.createBiquadFilter();
      intakeFilter.type = 'bandpass';
      intakeFilter.frequency.value = 2100;
      intakeFilter.Q.value = 1.4;
      const intakeGain = ctx.createGain();
      intakeGain.gain.value = 0;
      intakeSrc.connect(intakeFilter).connect(intakeGain).connect(engineBusGain);

      // --- Tire slip / squeal / sand slide ---
      const slipSrc = ctx.createBufferSource();
      slipSrc.buffer = buffers.white;
      slipSrc.loop = true;

      const slipFilterA = ctx.createBiquadFilter();
      slipFilterA.type = 'bandpass';
      slipFilterA.frequency.value = 1820;
      slipFilterA.Q.value = 8.5;
      const slipGainA = ctx.createGain();
      slipGainA.gain.value = 0;

      const slipFilterB = ctx.createBiquadFilter();
      slipFilterB.type = 'bandpass';
      slipFilterB.frequency.value = 2480;
      slipFilterB.Q.value = 7.0;
      const slipGainB = ctx.createGain();
      slipGainB.gain.value = 0;

      slipSrc.connect(slipFilterA).connect(slipGainA).connect(engineBusGain);
      slipSrc.connect(slipFilterB).connect(slipGainB).connect(engineBusGain);

      // --- Speed-scaled wind rush ---
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buffers.white;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 340;
      windFilter.Q.value = 0.72;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter).connect(windGain).connect(engineBusGain);

      // --- Road surface rolling / gravel bed ---
      const surfaceSrc = ctx.createBufferSource();
      surfaceSrc.buffer = buffers.pink;
      surfaceSrc.loop = true;
      const surfaceFilter = ctx.createBiquadFilter();
      surfaceFilter.type = 'lowpass';
      surfaceFilter.frequency.value = 320;
      surfaceFilter.Q.value = 0.85;
      const surfaceGain = ctx.createGain();
      surfaceGain.gain.value = 0;
      surfaceSrc.connect(surfaceFilter).connect(surfaceGain).connect(engineBusGain);

      // --- Ambient Arabian Sea surf wash ---
      const surfMasterGain = ctx.createGain();
      surfMasterGain.gain.value = 0;
      surfMasterGain.connect(ambientBusGain);

      const surfSwellSrc = ctx.createBufferSource();
      surfSwellSrc.buffer = buffers.brown;
      surfSwellSrc.loop = true;
      const surfSwellFilter = ctx.createBiquadFilter();
      surfSwellFilter.type = 'lowpass';
      surfSwellFilter.frequency.value = 310;
      surfSwellFilter.Q.value = 0.65;
      const surfSwellGain = ctx.createGain();
      surfSwellGain.gain.value = 0.42;
      surfSwellSrc.connect(surfSwellFilter).connect(surfSwellGain).connect(surfMasterGain);

      const surfFoamSrc = ctx.createBufferSource();
      surfFoamSrc.buffer = buffers.pink;
      surfFoamSrc.loop = true;
      const surfFoamFilter = ctx.createBiquadFilter();
      surfFoamFilter.type = 'bandpass';
      surfFoamFilter.frequency.value = 820;
      surfFoamFilter.Q.value = 0.65;
      const surfFoamGain = ctx.createGain();
      surfFoamGain.gain.value = 0.16;
      surfFoamSrc.connect(surfFoamFilter).connect(surfFoamGain).connect(surfMasterGain);

      // Dual slow LFOs breathing waves organically (~8s primary cycle + ~19s swell drift)
      const surfWaveLfo = ctx.createOscillator();
      surfWaveLfo.type = 'sine';
      surfWaveLfo.frequency.value = 0.125;

      const surfWaveToSwellGain = ctx.createGain();
      surfWaveToSwellGain.gain.value = 0.24;
      surfWaveLfo.connect(surfWaveToSwellGain).connect(surfSwellGain.gain);

      const surfWaveToFoamGain = ctx.createGain();
      surfWaveToFoamGain.gain.value = 0.14;
      surfWaveLfo.connect(surfWaveToFoamGain).connect(surfFoamGain.gain);

      const surfWaveToFoamFreq = ctx.createGain();
      surfWaveToFoamFreq.gain.value = 460;
      surfWaveLfo.connect(surfWaveToFoamFreq).connect(surfFoamFilter.frequency);

      const surfSlowLfo = ctx.createOscillator();
      surfSlowLfo.type = 'sine';
      surfSlowLfo.frequency.value = 0.053;
      const surfSlowToMasterGain = ctx.createGain();
      surfSlowToMasterGain.gain.value = 0.18;
      surfSlowLfo.connect(surfSlowToMasterGain).connect(surfMasterGain.gain);

      // Start all continuous nodes
      osc1.start();
      osc2.start();
      osc3.start();
      osc4.start();
      pulseLfo.start();
      turboOsc.start();
      intakeSrc.start();
      slipSrc.start();
      windSrc.start();
      surfaceSrc.start();
      surfSwellSrc.start();
      surfFoamSrc.start();
      surfWaveLfo.start();
      surfSlowLfo.start();

      // Store references
      this.osc1 = osc1;
      this.osc2 = osc2;
      this.osc3 = osc3;
      this.osc4 = osc4;
      this.osc1Gain = osc1Gain;
      this.osc2Gain = osc2Gain;
      this.osc3Gain = osc3Gain;
      this.osc4Gain = osc4Gain;
      this.pulseLfo = pulseLfo;
      this.pulseDepthGain = pulseDepthGain;
      this.pulseCarrierGain = pulseCarrierGain;
      this.exhaustLp = exhaustLp;
      this.exhaustLpGain = exhaustLpGain;
      this.exhaustFormant = exhaustFormant;
      this.exhaustFormantGain = exhaustFormantGain;
      this.exhaustDrive = exhaustDrive;
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;
      this.intakeSrc = intakeSrc;
      this.intakeFilter = intakeFilter;
      this.intakeGain = intakeGain;
      this.slipSrc = slipSrc;
      this.slipFilterA = slipFilterA;
      this.slipFilterB = slipFilterB;
      this.slipGainA = slipGainA;
      this.slipGainB = slipGainB;
      this.windSrc = windSrc;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.surfaceSrc = surfaceSrc;
      this.surfaceFilter = surfaceFilter;
      this.surfaceGain = surfaceGain;
      this.surfSwellSrc = surfSwellSrc;
      this.surfFoamSrc = surfFoamSrc;
      this.surfMasterGain = surfMasterGain;
      this.surfWaveLfo = surfWaveLfo;
      this.surfSlowLfo = surfSlowLfo;
      this.surfSlowToMasterGain = surfSlowToMasterGain;
    } catch {
      // Ignore audio errors on restricted environments
    }
  }

  private ensureResumed(): void {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(muted ? 0 : 1, now, 0.03);
    }
    if (this.engineBusGain) {
      this.engineBusGain.gain.setTargetAtTime(muted ? 0 : this.lastActive ? 0.85 : 0, now, 0.08);
    }
    if (this.ambientBusGain) {
      this.ambientBusGain.gain.setTargetAtTime(muted ? 0 : this.lastActive ? 1.0 : 0, now, 0.14);
    }
    if (!muted) {
      this.ensureResumed();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  private configureVehicleWaveforms(vehicle: VehicleId): void {
    if (this.currentVehicle === vehicle) return;
    this.currentVehicle = vehicle;
    if (!this.osc1 || !this.osc2 || !this.osc3 || !this.osc4 || !this.exhaustDrive) return;

    if (vehicle === 'roadster') {
      this.osc1.type = 'sawtooth';
      this.osc2.type = 'sawtooth';
      this.osc3.type = 'triangle';
      this.osc4.type = 'sawtooth';
      this.exhaustDrive.curve = makeExhaustDriveCurve(1.85);
    } else if (vehicle === 'suv') {
      this.osc1.type = 'sawtooth';
      this.osc2.type = 'sawtooth';
      this.osc3.type = 'triangle';
      this.osc4.type = 'square';
      this.exhaustDrive.curve = makeExhaustDriveCurve(1.55);
    } else {
      // scooter (Goan Vespa single-cylinder)
      this.osc1.type = 'triangle';
      this.osc2.type = 'sawtooth';
      this.osc3.type = 'triangle';
      this.osc4.type = 'square';
      this.exhaustDrive.curve = makeExhaustDriveCurve(1.25);
    }
  }

  updateEngine(speedRatio: number, boosting: boolean, active: boolean, opts?: EngineAudioOpts): void {
    this.lastActive = active;
    if (!this.ctx || !this.engineBusGain || !this.ambientBusGain) return;
    if (!this.osc1 || !this.osc2 || !this.osc3 || !this.osc4) return;
    if (!this.osc1Gain || !this.osc2Gain || !this.osc3Gain || !this.osc4Gain) return;
    if (!this.pulseLfo || !this.pulseDepthGain || !this.pulseCarrierGain) return;
    if (!this.exhaustLp || !this.exhaustLpGain || !this.exhaustFormant || !this.exhaustFormantGain) return;
    if (!this.turboOsc || !this.turboGain) return;
    if (!this.intakeFilter || !this.intakeGain) return;
    if (!this.slipFilterA || !this.slipFilterB || !this.slipGainA || !this.slipGainB) return;
    if (!this.windFilter || !this.windGain) return;
    if (!this.surfaceFilter || !this.surfaceGain) return;
    if (!this.surfMasterGain || !this.surfSlowToMasterGain) return;

    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.engineBusGain.gain.setTargetAtTime(0, now, 0.12);
      this.ambientBusGain.gain.setTargetAtTime(0, now, 0.18);
      this.turboSpool *= 0.92;
      return;
    }

    this.ensureResumed();

    const vehicle: VehicleId = opts?.vehicle ?? 'roadster';
    const surface: RoadSurface = opts?.surface ?? 'asphalt';
    const clampedSpeed = clamp(speedRatio, 0, 1.4);
    const speedNorm = clamp(clampedSpeed, 0, 1);
    const rpm = opts?.rpm !== undefined ? clamp(opts.rpm, 0, 1) : inferVirtualRpm(clampedSpeed, vehicle, boosting);
    const throttle =
      opts?.throttle !== undefined ? clamp(opts.throttle, 0, 1) : clamp(boosting ? 1 : 0.18 + speedNorm * 0.72, 0, 1);
    const slip = clamp(opts?.slip ?? 0, 0, 1);
    const coastalMix = clamp(opts?.coastalMix ?? 0, 0, 1);
    const gear = opts?.gear ?? (clampedSpeed < 0.02 ? 0 : 1);
    const inReverse = gear < 0;

    this.configureVehicleWaveforms(vehicle);

    // Master bus fades
    this.engineBusGain.gain.setTargetAtTime(0.85, now, 0.08);
    this.ambientBusGain.gain.setTargetAtTime(1.0, now, 0.15);

    const loadScale = 0.65 + throttle * 0.35 + (boosting ? 0.18 : 0);

    // --- Layer 1: Per-vehicle engine synthesis ---
    if (vehicle === 'roadster') {
      // Ferrari 458 flat-plane V8: silky twin-bank sawtooth chorus + rising exhaust formant wail
      const baseHz = 74 + rpm * 212 + (boosting ? 26 : 0) + (inReverse ? -10 : 0);
      this.osc1.frequency.setTargetAtTime(clamp(baseHz, 45, 520), now, 0.045);
      this.osc2.frequency.setTargetAtTime(clamp(baseHz * 1.012, 45, 530), now, 0.045);
      this.osc3.frequency.setTargetAtTime(clamp(baseHz * 0.5, 25, 260), now, 0.05);
      this.osc4.frequency.setTargetAtTime(clamp(baseHz * 2.005, 90, 980), now, 0.04);

      const level = (0.045 + rpm * 0.085 + (boosting ? 0.032 : 0)) * loadScale;
      this.osc1Gain.gain.setTargetAtTime(level * 0.85, now, 0.06);
      this.osc2Gain.gain.setTargetAtTime(level * 0.68, now, 0.06);
      this.osc3Gain.gain.setTargetAtTime(level * 0.92, now, 0.06);
      this.osc4Gain.gain.setTargetAtTime(level * (0.28 + rpm * 0.36), now, 0.06);

      // No single-cylinder chug on V8
      this.pulseDepthGain.gain.setTargetAtTime(0, now, 0.08);
      this.pulseCarrierGain.gain.setTargetAtTime(1, now, 0.08);

      // Exhaust formant rises from warm idle burble to metallic high-RPM bark
      const lpFreq = 340 + rpm * 1550 + throttle * 420 + (boosting ? 550 : 0);
      const formantFreq = 460 + rpm * 1480 + (boosting ? 240 : 0);
      this.exhaustLp.frequency.setTargetAtTime(clamp(lpFreq, 180, 4200), now, 0.06);
      this.exhaustLp.Q.setTargetAtTime(0.85 + throttle * 0.4, now, 0.08);
      this.exhaustLpGain.gain.setTargetAtTime(0.68, now, 0.06);
      this.exhaustFormant.frequency.setTargetAtTime(clamp(formantFreq, 240, 2800), now, 0.05);
      this.exhaustFormant.Q.setTargetAtTime(3.2 + rpm * 1.4, now, 0.08);
      this.exhaustFormantGain.gain.setTargetAtTime(0.36 + rpm * 0.42 + (boosting ? 0.16 : 0), now, 0.06);

      // Airy Ferrari intake / boost hiss
      this.turboSpool += (0 - this.turboSpool) * 0.14;
      this.turboGain.gain.setTargetAtTime(0, now, 0.08);

      const intakeLevel = boosting ? 0.018 + rpm * 0.022 : throttle > 0.7 ? (throttle - 0.7) * 0.028 * rpm : 0;
      this.intakeFilter.frequency.setTargetAtTime(1850 + rpm * 1450, now, 0.08);
      this.intakeFilter.Q.setTargetAtTime(1.5, now, 0.1);
      this.intakeGain.gain.setTargetAtTime(intakeLevel, now, 0.09);
    } else if (vehicle === 'suv') {
      // 4x4 turbo-diesel: lower chunky harmonic rumble + subtle turbo spool whine
      const baseHz = 40 + rpm * 98 + (boosting ? 14 : 0);
      this.osc1.frequency.setTargetAtTime(clamp(baseHz, 28, 260), now, 0.06);
      this.osc2.frequency.setTargetAtTime(clamp(baseHz * 0.985, 28, 260), now, 0.06);
      this.osc3.frequency.setTargetAtTime(clamp(baseHz * 0.5, 20, 140), now, 0.06);
      this.osc4.frequency.setTargetAtTime(clamp(baseHz * 1.5, 42, 390), now, 0.06);

      const level = (0.065 + rpm * 0.09 + (boosting ? 0.028 : 0)) * loadScale;
      this.osc1Gain.gain.setTargetAtTime(level * 0.78, now, 0.07);
      this.osc2Gain.gain.setTargetAtTime(level * 0.72, now, 0.07);
      this.osc3Gain.gain.setTargetAtTime(level * 1.22, now, 0.07);
      this.osc4Gain.gain.setTargetAtTime(level * (0.28 + throttle * 0.16), now, 0.07);

      // Subtle low-end diesel knock modulation fading down at highway revs
      const depth = clamp(0.24 - rpm * 0.14, 0.08, 0.24);
      this.pulseLfo.frequency.setTargetAtTime(12 + rpm * 28, now, 0.06);
      this.pulseDepthGain.gain.setTargetAtTime(depth * 0.45, now, 0.08);
      this.pulseCarrierGain.gain.setTargetAtTime(1 - depth * 0.45, now, 0.08);

      const lpFreq = 190 + rpm * 540 + throttle * 260 + (boosting ? 240 : 0);
      const formantFreq = 165 + rpm * 330 + throttle * 75;
      this.exhaustLp.frequency.setTargetAtTime(clamp(lpFreq, 120, 1600), now, 0.07);
      this.exhaustLp.Q.setTargetAtTime(1.15, now, 0.08);
      this.exhaustLpGain.gain.setTargetAtTime(0.92, now, 0.06);
      this.exhaustFormant.frequency.setTargetAtTime(clamp(formantFreq, 110, 900), now, 0.06);
      this.exhaustFormant.Q.setTargetAtTime(2.6, now, 0.08);
      this.exhaustFormantGain.gain.setTargetAtTime(0.32 + throttle * 0.2, now, 0.06);

      // Turbo spool whine follows throttle & boost with realistic inertia
      const targetSpool = clamp(throttle * rpm * 0.8 + (boosting ? 0.45 : 0), 0, 1);
      const spoolRate = targetSpool > this.turboSpool ? 0.12 : 0.045;
      this.turboSpool += (targetSpool - this.turboSpool) * spoolRate;
      const turboHz = 1600 + this.turboSpool * 2650;
      const turboLevel = this.turboSpool > 0.12 ? (this.turboSpool - 0.12) * 0.024 : 0;
      this.turboOsc.frequency.setTargetAtTime(turboHz, now, 0.09);
      this.turboGain.gain.setTargetAtTime(turboLevel, now, 0.08);

      // Mild turbo air hiss under boost
      const intakeLevel = boosting ? 0.014 + this.turboSpool * 0.014 : 0;
      this.intakeFilter.frequency.setTargetAtTime(1400 + this.turboSpool * 1200, now, 0.1);
      this.intakeFilter.Q.setTargetAtTime(1.9, now, 0.1);
      this.intakeGain.gain.setTargetAtTime(intakeLevel, now, 0.1);
    } else {
      // Goan Vespa scooter: rhythmic single-cylinder putt-putt pulse modulation
      const baseHz = 54 + rpm * 136 + (boosting ? 18 : 0);
      this.osc1.frequency.setTargetAtTime(clamp(baseHz, 40, 320), now, 0.05);
      this.osc2.frequency.setTargetAtTime(clamp(baseHz * 1.018, 40, 325), now, 0.05);
      this.osc3.frequency.setTargetAtTime(clamp(baseHz * 0.5, 22, 160), now, 0.05);
      this.osc4.frequency.setTargetAtTime(clamp(baseHz * 2.0, 80, 640), now, 0.05);

      const level = (0.048 + rpm * 0.068 + (boosting ? 0.016 : 0)) * loadScale;
      this.osc1Gain.gain.setTargetAtTime(level * 0.95, now, 0.06);
      this.osc2Gain.gain.setTargetAtTime(level * 0.44, now, 0.06);
      this.osc3Gain.gain.setTargetAtTime(level * 0.65, now, 0.06);
      this.osc4Gain.gain.setTargetAtTime(level * (0.24 + rpm * 0.18), now, 0.06);

      // Classic putt-putt pulse: pronounced at idle, tightens smoothly as revs climb
      const depth = clamp(0.74 - rpm * 0.34, 0.34, 0.74);
      this.pulseLfo.frequency.setTargetAtTime(9.5 + rpm * 29.5, now, 0.05);
      this.pulseDepthGain.gain.setTargetAtTime(depth * 0.45, now, 0.06);
      this.pulseCarrierGain.gain.setTargetAtTime(1 - depth * 0.45, now, 0.06);

      const lpFreq = 310 + rpm * 840 + throttle * 200;
      const formantFreq = 280 + rpm * 650;
      this.exhaustLp.frequency.setTargetAtTime(clamp(lpFreq, 180, 2200), now, 0.06);
      this.exhaustLp.Q.setTargetAtTime(1.1, now, 0.08);
      this.exhaustLpGain.gain.setTargetAtTime(0.65, now, 0.06);
      this.exhaustFormant.frequency.setTargetAtTime(clamp(formantFreq, 180, 1400), now, 0.06);
      this.exhaustFormant.Q.setTargetAtTime(3.3, now, 0.08);
      this.exhaustFormantGain.gain.setTargetAtTime(0.45 + rpm * 0.18, now, 0.06);

      this.turboSpool += (0 - this.turboSpool) * 0.14;
      this.turboGain.gain.setTargetAtTime(0, now, 0.08);

      // Gentle scooter cooling-fan / CVT air whisper at high speed
      const fanLevel = rpm > 0.45 ? (rpm - 0.45) * 0.011 : 0;
      this.intakeFilter.frequency.setTargetAtTime(1100 + rpm * 950, now, 0.1);
      this.intakeFilter.Q.setTargetAtTime(1.2, now, 0.1);
      this.intakeGain.gain.setTargetAtTime(fanLevel, now, 0.09);
    }

    // --- Layer 2: Tire screech / drift squeal / sand slide ---
    const slipActive = slip > 0.15 ? clamp((slip - 0.15) / 0.85, 0, 1) : 0;
    if (slipActive > 0.001) {
      if (surface === 'sand') {
        // Soft wide sand hush instead of high asphalt screech
        this.slipFilterA.frequency.setTargetAtTime(520 + speedNorm * 320, now, 0.06);
        this.slipFilterA.Q.setTargetAtTime(0.95, now, 0.08);
        this.slipGainA.gain.setTargetAtTime(slipActive * (0.045 + speedNorm * 0.025), now, 0.05);
        this.slipGainB.gain.setTargetAtTime(0, now, 0.06);
      } else if (surface === 'offroad') {
        // Earthy gravel/dirt slide
        this.slipFilterA.frequency.setTargetAtTime(760 + speedNorm * 380, now, 0.06);
        this.slipFilterA.Q.setTargetAtTime(1.6, now, 0.08);
        this.slipGainA.gain.setTargetAtTime(slipActive * 0.052, now, 0.05);
        this.slipFilterB.frequency.setTargetAtTime(1320 + speedNorm * 280, now, 0.06);
        this.slipFilterB.Q.setTargetAtTime(1.2, now, 0.08);
        this.slipGainB.gain.setTargetAtTime(slipActive * 0.02, now, 0.05);
      } else {
        // Classic pitched dual-formant asphalt/bridge/cobble tire squeal
        const pitchShift = speedNorm * 360 + slipActive * 180;
        const surfMult = surface === 'cobble' ? 0.72 : 1.0;
        this.slipFilterA.frequency.setTargetAtTime(1640 + pitchShift, now, 0.04);
        this.slipFilterA.Q.setTargetAtTime(9.5, now, 0.06);
        this.slipGainA.gain.setTargetAtTime(slipActive * 0.048 * surfMult, now, 0.04);
        this.slipFilterB.frequency.setTargetAtTime(2320 + pitchShift * 1.15, now, 0.04);
        this.slipFilterB.Q.setTargetAtTime(7.5, now, 0.06);
        this.slipGainB.gain.setTargetAtTime(slipActive * 0.026 * surfMult, now, 0.04);
      }
    } else {
      this.slipGainA.gain.setTargetAtTime(0, now, 0.08);
      this.slipGainB.gain.setTargetAtTime(0, now, 0.08);
    }

    // --- Layer 3: Wind rush ---
    const windCurve = speedNorm * speedNorm;
    const windLevel = windCurve * (vehicle === 'scooter' ? 0.065 : 0.052) + (boosting ? 0.014 : 0);
    this.windFilter.frequency.setTargetAtTime(260 + speedNorm * 1180 + (boosting ? 240 : 0), now, 0.12);
    this.windGain.gain.setTargetAtTime(windLevel, now, 0.12);

    // --- Layer 4: Surface rolling / gravel / bridge deck hum ---
    if (speedNorm > 0.015) {
      if (surface === 'bridge') {
        if (this.surfaceFilter.type !== 'bandpass') this.surfaceFilter.type = 'bandpass';
        this.surfaceFilter.frequency.setTargetAtTime(190 + speedNorm * 135, now, 0.09);
        this.surfaceFilter.Q.setTargetAtTime(1.85, now, 0.09);
        this.surfaceGain.gain.setTargetAtTime(speedNorm * 0.036, now, 0.08);
      } else if (surface === 'cobble') {
        // Light periodic rumble chatter evoking Panaji Fontainhas/heritage cobbles
        const chatter = 0.85 + 0.25 * Math.sin(now * (16 + speedNorm * 40));
        if (this.surfaceFilter.type !== 'bandpass') this.surfaceFilter.type = 'bandpass';
        this.surfaceFilter.frequency.setTargetAtTime(260 + speedNorm * 280, now, 0.08);
        this.surfaceFilter.Q.setTargetAtTime(1.4, now, 0.09);
        this.surfaceGain.gain.setTargetAtTime(speedNorm * 0.044 * chatter, now, 0.06);
      } else if (surface === 'sand') {
        if (this.surfaceFilter.type !== 'bandpass') this.surfaceFilter.type = 'bandpass';
        this.surfaceFilter.frequency.setTargetAtTime(780 + speedNorm * 620, now, 0.09);
        this.surfaceFilter.Q.setTargetAtTime(0.7, now, 0.09);
        this.surfaceGain.gain.setTargetAtTime(speedNorm * 0.034, now, 0.08);
      } else if (surface === 'offroad') {
        if (this.surfaceFilter.type !== 'bandpass') this.surfaceFilter.type = 'bandpass';
        this.surfaceFilter.frequency.setTargetAtTime(640 + speedNorm * 880, now, 0.09);
        this.surfaceFilter.Q.setTargetAtTime(1.05, now, 0.09);
        this.surfaceGain.gain.setTargetAtTime(speedNorm * 0.052, now, 0.08);
      } else {
        // Smooth asphalt tire roar
        if (this.surfaceFilter.type !== 'lowpass') this.surfaceFilter.type = 'lowpass';
        this.surfaceFilter.frequency.setTargetAtTime(250 + speedNorm * 260, now, 0.09);
        this.surfaceFilter.Q.setTargetAtTime(0.75, now, 0.09);
        this.surfaceGain.gain.setTargetAtTime(speedNorm * 0.024, now, 0.08);
      }
    } else {
      this.surfaceGain.gain.setTargetAtTime(0, now, 0.1);
    }

    // --- Layer 5: Ambient Arabian Sea surf wash ---
    const surfBase = coastalMix > 0.005 ? coastalMix * 0.135 : 0;
    this.surfMasterGain.gain.setTargetAtTime(surfBase, now, 0.25);
    this.surfSlowToMasterGain.gain.setTargetAtTime(coastalMix > 0.005 ? coastalMix * 0.048 : 0, now, 0.25);
  }

  /** Crisp brief upshift exhaust crackle / burble (especially punchy on Ferrari V8). */
  playShiftPop(vehicle: VehicleId = 'roadster'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    try {
      this.ensureResumed();
      const ctx = this.ctx;
      const now = ctx.currentTime;

      if (vehicle === 'roadster') {
        // Deep dual-clutch exhaust bark
        const bark = ctx.createOscillator();
        const barkGain = ctx.createGain();
        bark.type = 'triangle';
        bark.frequency.setValueAtTime(148, now);
        bark.frequency.exponentialRampToValueAtTime(52, now + 0.09);
        barkGain.gain.setValueAtTime(0.001, now);
        barkGain.gain.exponentialRampToValueAtTime(0.11, now + 0.01);
        barkGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
        bark.connect(barkGain).connect(this.sfxGain);
        bark.start(now);
        bark.stop(now + 0.11);

        // Staggered unburnt-fuel exhaust crackle pops
        if (this.whiteBuffer) {
          const offsets = [0.008, 0.046, 0.088];
          const freqs = [960, 780, 1180];
          const amps = [0.11, 0.075, 0.05];
          for (let i = 0; i < offsets.length; i++) {
            const t = now + offsets[i];
            const src = ctx.createBufferSource();
            src.buffer = this.whiteBuffer;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = freqs[i];
            bp.Q.value = 2.4;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.001, t);
            g.gain.exponentialRampToValueAtTime(amps[i], t + 0.005);
            g.gain.exponentialRampToValueAtTime(0.0008, t + 0.036);
            src.connect(bp).connect(g).connect(this.sfxGain);
            src.start(t, Math.random() * 0.8);
            src.stop(t + 0.042);
          }
        }
      } else if (vehicle === 'suv') {
        // Dull diesel gear dip + turbo wastegate flutter puff
        const dip = ctx.createOscillator();
        const dipGain = ctx.createGain();
        dip.type = 'triangle';
        dip.frequency.setValueAtTime(84, now);
        dip.frequency.exponentialRampToValueAtTime(42, now + 0.095);
        dipGain.gain.setValueAtTime(0.001, now);
        dipGain.gain.exponentialRampToValueAtTime(0.09, now + 0.012);
        dipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
        dip.connect(dipGain).connect(this.sfxGain);
        dip.start(now);
        dip.stop(now + 0.11);

        if (this.whiteBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.whiteBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(1950, now);
          bp.frequency.exponentialRampToValueAtTime(880, now + 0.12);
          bp.Q.value = 2.8;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.exponentialRampToValueAtTime(0.055, now + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);
          src.connect(bp).connect(g).connect(this.sfxGain);
          src.start(now, Math.random() * 0.6);
          src.stop(now + 0.14);
        }
      } else {
        // Soft scooter exhaust puff
        if (this.whiteBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.whiteBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 540;
          bp.Q.value = 2.0;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.exponentialRampToValueAtTime(0.036, now + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
          src.connect(bp).connect(g).connect(this.sfxGain);
          src.start(now, Math.random() * 0.5);
          src.stop(now + 0.07);
        }
      }
    } catch {
      // Ignore
    }
  }

  /** Realistic deep muffled ba-dump tire thump crossing bridge expansion joints. */
  playJointThump(speedRatio = 0.6): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    try {
      this.ensureResumed();
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const s = clamp(speedRatio, 0.1, 1.4);
      const axleGap = clamp(0.165 / Math.max(0.45, s), 0.068, 0.22);
      const amp = clamp(0.075 + s * 0.085, 0.065, 0.18);

      const hits = [
        { offset: 0, startHz: 114, endHz: 42, gain: amp },
        { offset: axleGap, startHz: 98, endHz: 38, gain: amp * 0.8 },
      ];

      for (const h of hits) {
        const t = now + h.offset;
        // Hollow rubber tire thud
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(h.startHz, t);
        osc.frequency.exponentialRampToValueAtTime(h.endHz, t + 0.068);
        g.gain.setValueAtTime(0.001, t);
        g.gain.exponentialRampToValueAtTime(h.gain, t + 0.007);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.082);
        osc.connect(g).connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.09);

        // Muffled steel-strip slap transient
        if (this.brownBuffer) {
          const src = ctx.createBufferSource();
          src.buffer = this.brownBuffer;
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 260;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.001, t);
          ng.gain.exponentialRampToValueAtTime(h.gain * 0.9, t + 0.005);
          ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.036);
          src.connect(lp).connect(ng).connect(this.sfxGain);
          src.start(t, Math.random() * 1.2);
          src.stop(t + 0.045);
        }
      }
    } catch {
      // Ignore
    }
  }

  /** Authentic dual-tone car horn (Ferrari/SUV) or sharp Goan Vespa double beep-beep. */
  playHorn(vehicle: VehicleId = 'roadster'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    try {
      this.ensureResumed();
      const ctx = this.ctx;
      const now = ctx.currentTime;

      const scheduleDualTone = (freqs: number[], start: number, dur: number, vol: number, bpFreq: number) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = bpFreq;
        bp.Q.value = 1.6;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0008, start);
        env.gain.exponentialRampToValueAtTime(vol, start + 0.016);
        env.gain.setValueAtTime(vol * 0.92, start + dur - 0.03);
        env.gain.exponentialRampToValueAtTime(0.0008, start + dur);
        bp.connect(env).connect(this.sfxGain!);

        for (const hz of freqs) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(hz * 0.992, start);
          osc.frequency.linearRampToValueAtTime(hz, start + 0.02);
          osc.connect(bp);
          osc.start(start);
          osc.stop(start + dur + 0.02);
        }
      };

      if (vehicle === 'scooter') {
        // Sharp double beep-beep!
        scheduleDualTone([642, 1284], now, 0.105, 0.095, 1180);
        scheduleDualTone([642, 1284], now + 0.165, 0.115, 0.095, 1180);
      } else if (vehicle === 'suv') {
        // Deeper commanding dual-tone F3-A3
        scheduleDualTone([335, 420], now, 0.42, 0.115, 860);
      } else {
        // Snappy Italian FIAMM dual-tone (Ferrari roadster)
        scheduleDualTone([415, 510], now, 0.34, 0.105, 1080);
      }
    } catch {
      // Ignore
    }
  }

  playChime(kind: 'checkpoint' | 'discover' | 'finish'): void {
    if (!this.ctx || !this.sfxGain || this.muted) return;
    try {
      this.ensureResumed();
      const ctx = this.ctx;
      const now = ctx.currentTime;

      if (kind === 'discover') {
        // Warm chordal chime layered with subtle Goan church-bell harmonic partials
        const bellBase = 293.66; // D4 warm bronze church bell fundamental
        const partials: Array<{ ratio: number; amp: number; decay: number }> = [
          { ratio: 0.5, amp: 0.032, decay: 1.85 }, // hum tone
          { ratio: 1.0, amp: 0.048, decay: 1.35 }, // prime
          { ratio: 1.2, amp: 0.026, decay: 1.05 }, // minor third bell partial
          { ratio: 1.5, amp: 0.02, decay: 0.85 },  // fifth
          { ratio: 2.0, amp: 0.022, decay: 0.65 }, // nominal strike shimmer
        ];
        for (const p of partials) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = bellBase * p.ratio;
          g.gain.setValueAtTime(0.0008, now);
          g.gain.exponentialRampToValueAtTime(p.amp, now + 0.012);
          g.gain.exponentialRampToValueAtTime(0.0008, now + p.decay);
          osc.connect(g).connect(this.sfxGain);
          osc.start(now);
          osc.stop(now + p.decay + 0.05);
        }

        const chord = [440, 554.37, 659.25];
        chord.forEach((hz, idx) => {
          const t = now + idx * 0.08;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = hz;
          g.gain.setValueAtTime(0.0008, t);
          g.gain.exponentialRampToValueAtTime(0.075, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.44);
          osc.connect(g).connect(this.sfxGain!);
          osc.start(t);
          osc.stop(t + 0.48);
        });
        return;
      }

      const notes = kind === 'finish' ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 880];
      notes.forEach((hz, idx) => {
        const t = now + idx * 0.08;
        const osc = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const g = ctx.createGain();
        const og = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.value = hz;
        overtone.type = 'triangle';
        overtone.frequency.value = hz * 2;

        const tail = kind === 'finish' ? 0.52 : 0.36;
        g.gain.setValueAtTime(0.0008, t);
        g.gain.exponentialRampToValueAtTime(0.088, t + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0008, t + tail);

        og.gain.setValueAtTime(0.0008, t);
        og.gain.exponentialRampToValueAtTime(0.018, t + 0.012);
        og.gain.exponentialRampToValueAtTime(0.0008, t + tail * 0.6);

        osc.connect(g).connect(this.sfxGain!);
        overtone.connect(og).connect(this.sfxGain!);
        osc.start(t);
        overtone.start(t);
        osc.stop(t + tail + 0.04);
        overtone.stop(t + tail * 0.65 + 0.04);
      });
    } catch {
      // Ignore
    }
  }

  dispose(): void {
    const stoppable = [
      this.osc1,
      this.osc2,
      this.osc3,
      this.osc4,
      this.pulseLfo,
      this.turboOsc,
      this.intakeSrc,
      this.slipSrc,
      this.windSrc,
      this.surfaceSrc,
      this.surfSwellSrc,
      this.surfFoamSrc,
      this.surfWaveLfo,
      this.surfSlowLfo,
    ];
    for (const node of stoppable) {
      try {
        node?.stop();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    try {
      this.ctx?.close();
    } catch {
      // Ignore
    }

    this.ctx = null;
    this.engineBusGain = null;
    this.ambientBusGain = null;
    this.sfxGain = null;
    this.whiteBuffer = null;
    this.brownBuffer = null;
    this.osc1 = null;
    this.osc2 = null;
    this.osc3 = null;
    this.osc4 = null;
    this.osc1Gain = null;
    this.osc2Gain = null;
    this.osc3Gain = null;
    this.osc4Gain = null;
    this.pulseLfo = null;
    this.pulseDepthGain = null;
    this.pulseCarrierGain = null;
    this.exhaustLp = null;
    this.exhaustLpGain = null;
    this.exhaustFormant = null;
    this.exhaustFormantGain = null;
    this.exhaustDrive = null;
    this.turboOsc = null;
    this.turboGain = null;
    this.intakeSrc = null;
    this.intakeFilter = null;
    this.intakeGain = null;
    this.slipSrc = null;
    this.slipFilterA = null;
    this.slipFilterB = null;
    this.slipGainA = null;
    this.slipGainB = null;
    this.windSrc = null;
    this.windFilter = null;
    this.windGain = null;
    this.surfaceSrc = null;
    this.surfaceFilter = null;
    this.surfaceGain = null;
    this.surfSwellSrc = null;
    this.surfFoamSrc = null;
    this.surfMasterGain = null;
    this.surfWaveLfo = null;
    this.surfSlowLfo = null;
    this.surfSlowToMasterGain = null;
    this.currentVehicle = null;
    this.lastActive = false;
  }
}
