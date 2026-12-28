import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Pause, Play } from 'lucide-react';
import type { TransitMode } from '../types/transit';
import {
  buildTransitModel,
  type TransitModelHandle,
} from '../game/goaTransitModels3D';

export interface VehicleStageCanvasProps {
  mode: TransitMode;
  variant: string;
  color: string;
  speedKmh: number;
  label: string;
  nightFactor?: number;
}

function createShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.04,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.46)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.18)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function VehicleStageCanvas({
  mode,
  variant,
  color,
  speedKmh,
  label,
  nightFactor = 0.15,
}: VehicleStageCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [paused, setPaused] = useState(false);
  const [webglError, setWebglError] = useState(false);
  const [yawReadout, setYawReadout] = useState(322);

  const pausedRef = useRef(false);
  const colorRef = useRef(color);
  const speedRef = useRef(speedKmh);
  const nightRef = useRef(nightFactor);

  // Orbit state kept in refs for zero-jank 60fps pointer drags.
  const yawRef = useRef(-0.66); // Classic 3/4 front-side hero view
  const pitchRef = useRef(0.28);
  const baseRadiusRef = useRef(12);
  const targetYRef = useRef(1.2);
  const draggingRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const handleRef = useRef<TransitModelHandle | null>(null);
  const lastReportedDegRef = useRef(322);

  pausedRef.current = paused;
  colorRef.current = color;
  speedRef.current = speedKmh;
  nightRef.current = nightFactor;

  // Live accent recolor when switching Type | Delay without rebuilding stage.
  useEffect(() => {
    handleRef.current?.setAccentColor(color);
  }, [color]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    setWebglError(false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    const scene = new THREE.Scene();

    // Soft studio lighting rig that separates silhouettes on dark & light panels.
    const hemi = new THREE.HemisphereLight(0xf6f9ff, 0x3b3732, 1.35);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff4e2, 2.35);
    key.position.set(14, 18, 16);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xa3c8ff, 0.9);
    fill.position.set(-16, 8, 10);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 1.25);
    rim.position.set(-8, 11, -18);
    scene.add(rim);

    // Turntable pivot holds both the centered model and ground contact shadow.
    const turntable = new THREE.Group();
    scene.add(turntable);

    const handle = buildTransitModel(mode, variant, colorRef.current, true);
    handleRef.current = handle;

    const modelWrap = new THREE.Group();
    modelWrap.add(handle.group);
    turntable.add(modelWrap);

    // Compute bounds to center and frame every vehicle type cleanly.
    handle.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(handle.group);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getSize(size);
      box.getCenter(center);
    } else {
      size.set(3, 2, 6);
    }

    const hoverOffset =
      mode === 'plane'
        ? Math.max(size.y * 0.42, 0.9)
        : mode === 'emergency'
          ? Math.max(size.y * 0.34, 0.75)
          : 0;

    modelWrap.position.set(-center.x, -box.min.y + hoverOffset, -center.z);

    // Soft radial ground shadow disc beneath the vehicle.
    const shadowTex = createShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(
      Math.max(size.x * 1.48, 2.2),
      Math.max(size.z * 1.28, 2.2),
    );
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: mode === 'plane' ? 0.52 : mode === 'emergency' ? 0.6 : 0.85,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.01;
    turntable.add(shadowMesh);

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 160);
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 400);

    const computeRadius = () => {
      const aspect = Math.max(camera.aspect, 1.15);
      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const footprint = Math.max(size.z * 0.86, size.x * 0.92, 1.8);
      const vertHeight = Math.max(size.y + hoverOffset, 1.2);
      const distH = (footprint * 0.58) / Math.tan(hFov / 2);
      const distV = (vertHeight * 0.72) / Math.tan(vFov / 2);
      const modeBoost = mode === 'train' ? 1.02 : mode === 'plane' ? 1.05 : 1.16;
      baseRadiusRef.current = Math.max(distH, distV) * modeBoost;
      targetYRef.current = (size.y * 0.46) + hoverOffset * 0.72;
    };

    const resize = () => {
      const w = Math.max(host.clientWidth, 1);
      const h = Math.max(host.clientHeight, 1);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      computeRadius();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    yawRef.current = -0.66;
    pitchRef.current = mode === 'plane' ? 0.34 : 0.27;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const dt = Math.min((now - lastTime) * 0.001, 0.05);
      lastTime = now;
      elapsed += dt;

      if (!pausedRef.current && !draggingRef.current) {
        yawRef.current += dt * 0.26;
      }

      // Subtle floating motion for aircraft and helicopters on stage.
      if (mode === 'plane' || mode === 'emergency') {
        modelWrap.position.y =
          -box.min.y + hoverOffset + Math.sin(elapsed * 2.1) * (size.y * 0.035);
      }

      turntable.rotation.y = yawRef.current;

      const r = baseRadiusRef.current;
      const pitch = pitchRef.current;
      camera.position.set(
        0,
        targetYRef.current + Math.sin(pitch) * r,
        Math.cos(pitch) * r,
      );
      camera.lookAt(0, targetYRef.current, 0);

      handle.update(elapsed, speedRef.current, nightRef.current);
      renderer.render(scene, camera);

      const deg = ((Math.round((-yawRef.current * 180) / Math.PI) % 360) + 360) % 360;
      if (Math.abs(deg - lastReportedDegRef.current) >= 4) {
        lastReportedDegRef.current = deg;
        setYawReadout(deg);
      }
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      handleRef.current = null;
      handle.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      renderer.dispose();
    };
  }, [mode, variant]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    draggingRef.current = true;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastPointerRef.current.x;
    const dy = e.clientY - lastPointerRef.current.y;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    yawRef.current += dx * 0.012;
    pitchRef.current = THREE.MathUtils.clamp(
      pitchRef.current + dy * 0.008,
      0.1,
      0.78,
    );
    const deg = ((Math.round((-yawRef.current * 180) / Math.PI) % 360) + 360) % 360;
    lastReportedDegRef.current = deg;
    setYawReadout(deg);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released.
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      yawRef.current -= Math.PI / 12;
      const deg = ((Math.round((-yawRef.current * 180) / Math.PI) % 360) + 360) % 360;
      lastReportedDegRef.current = deg;
      setYawReadout(deg);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      yawRef.current += Math.PI / 12;
      const deg = ((Math.round((-yawRef.current * 180) / Math.PI) % 360) + 360) % 360;
      lastReportedDegRef.current = deg;
      setYawReadout(deg);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current + 0.08, 0.1, 0.78);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      pitchRef.current = THREE.MathUtils.clamp(pitchRef.current - 0.08, 0.1, 0.78);
    } else if (e.key === ' ') {
      e.preventDefault();
      setPaused((prev) => !prev);
    }
  };

  return (
    <div
      ref={hostRef}
      className="ovnl-stage"
      role="slider"
      tabIndex={0}
      aria-label={`3D turntable preview of ${label}. Drag or use arrow keys to rotate, Space to pause rotation.`}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={yawReadout}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
    >
      {webglError ? (
        <div
          className="ovnl-stage-hint"
          style={{ bottom: '50%', transform: 'translate(-50%, 50%)' }}
        >
          {label}
        </div>
      ) : (
        <canvas ref={canvasRef} />
      )}
      <span className="ovnl-stage-hint" aria-hidden="true">
        {paused ? 'Paused · Space to spin' : 'Drag to rotate'}
      </span>
      <button
        type="button"
        onClick={() => setPaused((prev) => !prev)}
        title={paused ? 'Resume turntable (Space)' : 'Pause turntable (Space)'}
        aria-label={paused ? 'Resume preview rotation' : 'Pause preview rotation'}
        aria-pressed={paused}
        style={{
          position: 'absolute',
          left: 12,
          bottom: 10,
          zIndex: 6,
          width: 24,
          height: 24,
          borderRadius: '50%',
          background: 'var(--raise)',
          color: 'var(--text)',
          boxShadow: '0 1px 4px rgba(0,0,0,0.28)',
        }}
      >
        {paused ? <Play size={11} /> : <Pause size={11} />}
      </button>
    </div>
  );
}
