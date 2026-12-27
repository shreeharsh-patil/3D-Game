import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { VehicleId } from '../types/goa';

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelSteer: THREE.Object3D[];
  headlights: THREE.SpotLight[];
  headlightMats: THREE.MeshStandardMaterial[];
  brakeLights: THREE.MeshStandardMaterial;
  wheelRadius: number;
  wheelSpinSign: number;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  boostMult: number;
  rideHeight: number;
  isRealGlb?: boolean;
}

const FERRARI_GLB_URL = '/models/ferrari.glb';
let cachedFerrariPromise: Promise<THREE.Group> | null = null;
let sharedDracoLoader: DRACOLoader | null = null;

function getDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath('/draco/');
    sharedDracoLoader.preload();
  }
  return sharedDracoLoader;
}

function loadFerrariTemplate(): Promise<THREE.Group> {
  if (!cachedFerrariPromise) {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    cachedFerrariPromise = new Promise<THREE.Group>((resolve, reject) => {
      loader.load(
        FERRARI_GLB_URL,
        (gltf) => {
          resolve(gltf.scene as THREE.Group);
        },
        undefined,
        (err) => {
          cachedFerrariPromise = null;
          reject(err);
        },
      );
    });
  }
  return cachedFerrariPromise;
}

function makeContactShadow(width: number, length: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.32)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, length),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.92 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.03;
  return mesh;
}

function makeAlloyWheel(radius: number, width: number): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.9, metalness: 0.06 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.92, roughness: 0.16 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x262c36, metalness: 0.65, roughness: 0.35 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xc92a2a, metalness: 0.4, roughness: 0.35 });

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 28), tireMat);
  tire.rotation.z = Math.PI / 2;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.68, radius * 0.68, width + 0.014, 24), hubMat);
  barrel.rotation.z = Math.PI / 2;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.5, radius * 0.5, width * 0.55, 20), rimMat);
  disc.rotation.z = Math.PI / 2;
  const caliper = new THREE.Mesh(new THREE.BoxGeometry(width * 0.7, radius * 0.32, radius * 0.22), caliperMat);
  caliper.position.set(0, radius * 0.24, radius * 0.32);
  g.add(tire, barrel, disc, caliper);

  // Twin-5-spoke alloy pattern
  const spokeGeo = new THREE.BoxGeometry(width + 0.025, radius * 1.24, radius * 0.08);
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(spokeGeo, rimMat);
    spoke.rotation.x = (i * Math.PI) / 5;
    g.add(spoke);
  }
  return g;
}

function attachRealFerrari(rig: VehicleRig, placeholder: THREE.Object3D, onModelReady?: () => void): void {
  loadFerrariTemplate()
    .then((template) => {
      // Avoid mutating if rig was detached while loading
      if (!rig.root.parent && rig.isRealGlb) return;
      const car = template.clone(true);

      // Glossy metallic Rosso Corsa paint + PBR glass/carbon/chrome materials
      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: 0xc91c1c,
        metalness: 0.88,
        roughness: 0.24,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        reflectivity: 1.0,
      });
      const detailMat = new THREE.MeshStandardMaterial({
        color: 0x1e232a,
        metalness: 0.8,
        roughness: 0.38,
      });
      const rimMetalMat = new THREE.MeshStandardMaterial({
        color: 0xdbe3ec,
        metalness: 0.94,
        roughness: 0.18,
      });
      const carbonMat = new THREE.MeshStandardMaterial({
        color: 0x12151a,
        metalness: 0.45,
        roughness: 0.42,
      });
      const glassMat = new THREE.MeshPhysicalMaterial({
        color: 0x142230,
        metalness: 0.25,
        roughness: 0.06,
        transmission: 0.25,
        transparent: true,
        opacity: 0.72,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      });
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xf1f5f9,
        metalness: 0.96,
        roughness: 0.12,
      });
      const tireMat = new THREE.MeshStandardMaterial({
        color: 0x111418,
        metalness: 0.08,
        roughness: 0.88,
      });
      const headlightMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfff3c4,
        emissiveIntensity: 1.25,
        roughness: 0.12,
        metalness: 0.3,
      });
      const yellowTrimMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        metalness: 0.55,
        roughness: 0.28,
      });

      const foundWheels: THREE.Object3D[] = [];
      const foundSteer: THREE.Object3D[] = [];

      car.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const nm = mesh.name.toLowerCase();
          const newMats = mats.map((m) => {
            const matName = (m?.name || '').toLowerCase();
            if (matName.includes('body_color') || nm === 'body') return bodyMat;
            if (matName.includes('taillight') || nm === 'lights_red') return rig.brakeLights;
            if (matName.includes('projector') || nm === 'lights') return headlightMat;
            if (matName.includes('turn_signal')) return headlightMat;
            if (matName.includes('glass')) return glassMat;
            if (matName.includes('chrome')) return chromeMat;
            if (matName.includes('carbon')) return carbonMat;
            if (matName.includes('tire')) return tireMat;
            if (matName.includes('ferrari_yellow') || nm === 'yellow_trim') return yellowTrimMat;
            if (nm.startsWith('rim') || nm === 'brake' || nm === 'centre' || nm === 'nuts') return rimMetalMat;
            if (matName.includes('metal_gray') || matName.includes('plastic_gray') || nm === 'trim') return detailMat;
            if (m && 'clone' in m) {
              const cloned = m.clone();
              if ('envMapIntensity' in cloned) {
                (cloned as THREE.MeshStandardMaterial).envMapIntensity = 1.2;
              }
              return cloned;
            }
            return m;
          });
          mesh.material = Array.isArray(mesh.material) ? newMats : newMats[0];
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      // The GLB car faces -Z; rotate 180 deg so nose points +Z to match compass yaw!
      const glbWrapper = new THREE.Group();
      glbWrapper.rotation.y = Math.PI;
      glbWrapper.add(car);

      // Compute grounded vertical placement so tire bottoms rest flush on y=0
      glbWrapper.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(glbWrapper);
      if (Number.isFinite(bbox.min.y)) {
        glbWrapper.position.y -= bbox.min.y;
      }

      // Wire real Ferrari wheel nodes for rolling + steering (inside rotated wrapper)
      const wheelNames = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
      for (const wn of wheelNames) {
        const wNode = car.getObjectByName(wn);
        if (wNode) {
          foundWheels.push(wNode);
          if (wn === 'wheel_fl' || wn === 'wheel_fr') {
            // Add parent steer pivot without shifting local wheel transform
            const pivot = new THREE.Group();
            pivot.position.copy(wNode.position);
            wNode.position.set(0, 0, 0);
            if (wNode.parent) {
              wNode.parent.add(pivot);
              pivot.add(wNode);
              foundSteer.push(pivot);
            }
          }
        }
      }

      // Remove procedural fallback meshes and mount real Ferrari 458 Italia
      rig.bodyTilt.remove(placeholder);
      rig.wheels.forEach((w) => rig.root.remove(w));
      rig.wheels.length = 0;
      rig.frontWheelSteer.length = 0;
      rig.headlightMats.length = 0;

      rig.bodyTilt.add(glbWrapper);
      rig.wheels.push(...foundWheels);
      rig.frontWheelSteer.push(...foundSteer);
      rig.headlightMats.push(headlightMat);
      rig.wheelRadius = 0.36;
      rig.wheelSpinSign = -1; // GLB is rotated PI around Y so local -X spin rolls forward
      rig.isRealGlb = true;
      onModelReady?.();
    })
    .catch((err) => {
      console.warn('Could not load /models/ferrari.glb, keeping fallback model:', err);
    });
}

export function buildVehicle(id: VehicleId, onModelReady?: () => void): VehicleRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);
  const wheels: THREE.Object3D[] = [];
  const frontWheelSteer: THREE.Object3D[] = [];
  const headlights: THREE.SpotLight[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const brakeLights = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.75,
    roughness: 0.22,
    metalness: 0.35,
  });

  if (id === 'scooter') {
    root.add(makeContactShadow(1.65, 3.1));
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x0f766e,
      metalness: 0.42,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
    });
    const cream = new THREE.MeshPhysicalMaterial({
      color: 0xf5efe2,
      metalness: 0.1,
      roughness: 0.32,
      clearcoat: 0.65,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.82 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x5c3420, roughness: 0.78 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.94, roughness: 0.14 });
    const headLampMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfff1a8, emissiveIntensity: 1.6 });
    headlightMats.push(headLampMat);

    // Classic Vespa-inspired curved monocoque apron & side cowl
    const profile = new THREE.Shape();
    profile.moveTo(-1.05, 0.42);
    profile.lineTo(0.45, 0.36);
    profile.quadraticCurveTo(0.76, 0.64, 0.72, 1.08);
    profile.quadraticCurveTo(0.84, 1.32, 0.56, 1.42);
    profile.lineTo(0.32, 0.62);
    profile.lineTo(-0.08, 0.62);
    profile.quadraticCurveTo(-0.24, 1.08, -0.78, 1.02);
    profile.quadraticCurveTo(-1.14, 0.96, -1.05, 0.42);
    profile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 0.62,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.06,
      bevelSegments: 4,
    });
    bodyGeo.translate(0, 0, -0.31);
    bodyGeo.rotateY(Math.PI / 2);
    bodyTilt.add(new THREE.Mesh(bodyGeo, paint));

    const fenderF = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.28, 20, 1, false, 0, Math.PI),
      paint,
    );
    fenderF.rotation.z = Math.PI / 2;
    fenderF.rotation.y = Math.PI / 2;
    fenderF.position.set(0, 0.48, 0.84);

    const apronTrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.52, 0.08), cream);
    apronTrim.position.set(0, 0.96, 0.81);
    apronTrim.rotation.x = -0.18;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.17, 0.98), leather);
    seat.position.set(0, 1.08, -0.45);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.98, 14), chrome);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.46, 0.56);
    const headLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.12, 20), headLampMat);
    headLamp.rotation.x = Math.PI / 2;
    headLamp.position.set(0, 1.42, 0.72);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.08), brakeLights);
    tail.position.set(0, 0.9, -1.16);
    const grabRail = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.025, 10, 18, Math.PI), chrome);
    grabRail.rotation.x = Math.PI / 2;
    grabRail.position.set(0, 1.08, -0.96);

    // Chrome mirrors
    for (const sx of [-0.46, 0.46]) {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.24, 8), chrome);
      stalk.position.set(sx, 1.58, 0.56);
      stalk.rotation.z = sx > 0 ? -0.35 : 0.35;
      const mir = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), chrome);
      mir.scale.set(1.2, 0.85, 0.4);
      mir.position.set(sx * 1.12, 1.69, 0.56);
      bodyTilt.add(stalk, mir);
    }

    // Rider with glossy open-face coastal helmet
    const torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.22, 0.48, 8, 14),
      new THREE.MeshStandardMaterial({ color: 0xf4ece1, roughness: 0.82 }),
    );
    torso.position.set(0, 1.56, -0.18);
    torso.rotation.x = 0.14;
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.23, 20, 20),
      new THREE.MeshPhysicalMaterial({ color: 0xea580c, roughness: 0.16, clearcoat: 1.0 }),
    );
    helmet.position.set(0, 2.04, -0.08);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.12, 0.16),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.88, roughness: 0.08 }),
    );
    visor.position.set(0, 2.03, 0.1);
    const footDeck = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.8), dark);
    footDeck.position.set(0, 0.44, 0.14);
    const muffler = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.68, 12), chrome);
    muffler.rotation.x = Math.PI / 2 - 0.12;
    muffler.position.set(0.38, 0.48, -0.78);
    const rearRack = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.34), chrome);
    rearRack.position.set(0, 1.02, -1.18);
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.16, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
    );
    plate.position.set(0, 0.66, -1.18);
    bodyTilt.add(fenderF, apronTrim, seat, bar, headLamp, tail, grabRail, torso, helmet, visor, footDeck, muffler, rearRack, plate);

    const wF = makeAlloyWheel(0.36, 0.18);
    const steerF = new THREE.Group();
    steerF.position.set(0, 0.36, 0.86);
    steerF.add(wF);
    const wR = makeAlloyWheel(0.36, 0.21);
    wR.position.set(0, 0.36, -0.82);
    wheels.push(wF, wR);
    frontWheelSteer.push(steerF);
    root.add(steerF, wR);

    root.scale.setScalar(1.35);
    return {
      root,
      bodyTilt,
      wheels,
      frontWheelSteer,
      headlights,
      headlightMats,
      brakeLights,
      wheelRadius: 0.36,
      wheelSpinSign: 1,
      maxSpeed: 78,
      accel: 42,
      turnRate: 2.3,
      boostMult: 1.06,
      rideHeight: 0,
    };
  }

  if (id === 'suv') {
    root.add(makeContactShadow(3.15, 5.55));
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x3b4d3e,
      metalness: 0.45,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
    });
    const matte = new THREE.MeshStandardMaterial({ color: 0x1a1f24, roughness: 0.86, metalness: 0.18 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.92, roughness: 0.16 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0d2130,
      metalness: 0.55,
      roughness: 0.08,
      transparent: true,
      opacity: 0.82,
      clearcoat: 1.0,
    });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xffe49e, emissiveIntensity: 1.8 });
    headlightMats.push(lampMat);

    // Extruded rugged 4x4 Defender/Thar-inspired silhouette with beveled edges
    const profile = new THREE.Shape();
    profile.moveTo(-2.22, 0.62);
    profile.lineTo(2.24, 0.62);
    profile.lineTo(2.22, 1.38);
    profile.quadraticCurveTo(2.12, 1.48, 1.12, 1.5);
    profile.lineTo(0.76, 2.24);
    profile.quadraticCurveTo(0.68, 2.32, -2.02, 2.32);
    profile.quadraticCurveTo(-2.2, 2.24, -2.22, 1.98);
    profile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 1.92,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 3,
    });
    bodyGeo.translate(0, 0, -0.96);
    bodyGeo.rotateY(Math.PI / 2);
    bodyTilt.add(new THREE.Mesh(bodyGeo, paint));

    // Contrast hard-top roof & vertical windshield + side glazing
    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.12, 2.75), matte);
    roofCap.position.set(0, 2.36, -0.68);
    const ws = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.68, 0.08), glass);
    ws.position.set(0, 1.88, 0.96);
    ws.rotation.x = -0.36;
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.56, 2.48), glass);
    sideGlass.position.set(0, 1.88, -0.78);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.56, 0.08), glass);
    rearGlass.position.set(0, 1.88, -2.22);

    // 7-slot grille, bash plate & steel bumpers
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.54, 0.08), matte);
    grille.position.set(0, 1.08, 2.3);
    for (let s = -3; s <= 3; s++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.09), chrome);
      slat.position.set(s * 0.17, 1.08, 2.32);
      bodyTilt.add(slat);
    }
    const skid = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.16, 0.36), chrome);
    skid.position.set(0, 0.58, 2.18);
    skid.rotation.x = 0.25;

    const fenderGeo = new THREE.BoxGeometry(0.28, 0.24, 1.32);
    for (const [fx, fz] of [[-1.08, 1.38], [1.08, 1.38], [-1.08, -1.36], [1.08, -1.36]]) {
      const f = new THREE.Mesh(fenderGeo, matte);
      f.position.set(fx, 0.98, fz);
      bodyTilt.add(f);
    }

    // Rear spare wheel & roof rack with surfboard
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.3, 24), matte);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 1.34, -2.36);
    const spareHub = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.32, 16), chrome);
    spareHub.rotation.x = Math.PI / 2;
    spareHub.position.set(0, 1.34, -2.36);
    for (const rx of [-0.82, 0.82]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 2.4), matte);
      rail.position.set(rx, 2.44, -0.7);
      bodyTilt.add(rail);
    }
    const board = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.23, 2.45, 8, 14),
      new THREE.MeshPhysicalMaterial({ color: 0x0d9488, roughness: 0.18, clearcoat: 1.0 }),
    );
    board.rotation.x = Math.PI / 2;
    board.scale.set(1.38, 1, 0.26);
    board.position.set(0.22, 2.54, -0.4);

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.28, 0.36), matte);
    bumperF.position.set(0, 0.66, 2.26);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.28, 0.32), matte);
    bumperR.position.set(0, 0.66, -2.26);
    const hookMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.5, roughness: 0.3 });
    for (const sx of [-0.62, 0.62]) {
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.18), hookMat);
      hook.position.set(sx, 0.66, 2.44);
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.28, 12), chrome);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(sx * 1.15, 0.52, -2.38);
      bodyTilt.add(hook, ex);
    }
    for (const mx of [-1.22, 1.22]) {
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.14), matte);
      mirror.position.set(mx, 1.62, 0.78);
      bodyTilt.add(mirror);
    }
    const lightBarFrame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 0.16), matte);
    lightBarFrame.position.set(0, 2.42, 0.64);
    const lightBarLens = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.07, 0.04), lampMat);
    lightBarLens.position.set(0, 2.42, 0.73);
    const plateR = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.18, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
    );
    plateR.position.set(-0.62, 0.88, -2.38);
    for (const lx of [-0.72, 0.72]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 20), lampMat);
      l.rotation.x = Math.PI / 2;
      l.position.set(lx, 1.12, 2.31);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.08), brakeLights);
      t.position.set(lx * 1.24, 1.2, -2.28);
      bodyTilt.add(l, t);
    }
    bodyTilt.add(roofCap, ws, sideGlass, rearGlass, grille, skid, spare, spareHub, board, bumperF, bumperR, lightBarFrame, lightBarLens, plateR);

    for (const [wx, wy, wz] of [[-1.12, 0.56, 1.38], [1.12, 0.56, 1.38], [-1.12, 0.56, -1.36], [1.12, 0.56, -1.36]]) {
      const w = makeAlloyWheel(0.56, 0.4);
      if (wz > 0) {
        const pivot = new THREE.Group();
        pivot.position.set(wx, wy, wz);
        pivot.add(w);
        frontWheelSteer.push(pivot);
        root.add(pivot);
      } else {
        w.position.set(wx, wy, wz);
        root.add(w);
      }
      wheels.push(w);
    }

    root.scale.setScalar(1.18);
    return {
      root,
      bodyTilt,
      wheels,
      frontWheelSteer,
      headlights,
      headlightMats,
      brakeLights,
      wheelRadius: 0.56,
      wheelSpinSign: 1,
      maxSpeed: 102,
      accel: 50,
      turnRate: 1.85,
      boostMult: 1.1,
      rideHeight: 0,
    };
  }

  // Hero Vehicle: Real Ferrari 458 Italia GLB (Draco-compressed, MIT from Three.js)
  // Mount an immediate sculpted placeholder while the local /models/ferrari.glb decodes (<150ms)
  root.add(makeContactShadow(3.0, 5.8));
  const placeholder = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0xc91c1c,
    metalness: 0.85,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x102233, metalness: 0.6, roughness: 0.08, clearcoat: 1.0 });
  const side = new THREE.Shape();
  side.moveTo(-2.26, 0.36);
  side.lineTo(2.24, 0.3);
  side.quadraticCurveTo(2.34, 0.65, 1.98, 0.86);
  side.quadraticCurveTo(1.22, 1.0, 0.56, 1.04);
  side.lineTo(-1.05, 1.06);
  side.quadraticCurveTo(-1.95, 1.1, -2.26, 0.9);
  side.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(side, { depth: 1.76, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.08, bevelSegments: 3 });
  hullGeo.translate(0, 0, -0.88);
  hullGeo.rotateY(Math.PI / 2);
  placeholder.add(new THREE.Mesh(hullGeo, paint));
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.42, 1.75), glass);
  canopy.position.set(0, 1.16, -0.18);
  placeholder.add(canopy);
  bodyTilt.add(placeholder);

  for (const [wx, wy, wz] of [[-0.86, 0.36, 1.16], [0.86, 0.36, 1.16], [-0.84, 0.36, -1.49], [0.84, 0.36, -1.49]]) {
    const w = makeAlloyWheel(0.36, 0.26);
    w.position.set(wx, wy, wz);
    wheels.push(w);
    root.add(w);
  }

  root.scale.setScalar(1.22);
  const rig: VehicleRig = {
    root,
    bodyTilt,
    wheels,
    frontWheelSteer,
    headlights,
    headlightMats,
    brakeLights,
    wheelRadius: 0.36,
    wheelSpinSign: 1,
    maxSpeed: 122,
    accel: 62,
    turnRate: 2.1,
    boostMult: 1.2,
    rideHeight: 0,
    isRealGlb: false,
  };

  // Asynchronously swap in the real Ferrari 458 Italia 3D model!
  attachRealFerrari(rig, placeholder, onModelReady);
  return rig;
}

