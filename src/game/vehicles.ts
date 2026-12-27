import * as THREE from 'three';
import type { VehicleId } from '../types/goa';

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Object3D[];
  headlights: THREE.SpotLight[];
  brakeLights: THREE.MeshStandardMaterial;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  boostMult: number;
  rideHeight: number;
}

function makeContactShadow(width: number, length: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
  grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, length),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.04;
  return mesh;
}

function makeAlloyWheel(radius: number, width: number): THREE.Group {
  const g = new THREE.Group();
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.92, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.88, roughness: 0.18 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x262c36, metalness: 0.6, roughness: 0.4 });

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 24), tireMat);
  tire.rotation.z = Math.PI / 2;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.66, radius * 0.66, width + 0.015, 20), hubMat);
  barrel.rotation.z = Math.PI / 2;
  g.add(tire, barrel);

  // 5 alloy spokes
  const spokeGeo = new THREE.BoxGeometry(width + 0.03, radius * 1.15, radius * 0.13);
  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(spokeGeo, rimMat);
    spoke.rotation.x = (i * Math.PI) / 5;
    g.add(spoke);
  }
  return g;
}

export function buildVehicle(id: VehicleId): VehicleRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);
  const wheels: THREE.Object3D[] = [];
  const headlights: THREE.SpotLight[] = [];
  const brakeLights = new THREE.MeshStandardMaterial({
    color: 0xff2b2b,
    emissive: 0xff1f1f,
    emissiveIntensity: 0.65,
    roughness: 0.25,
  });

  if (id === 'scooter') {
    root.add(makeContactShadow(1.6, 3.0));
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0x0d9488,
      metalness: 0.35,
      roughness: 0.22,
      clearcoat: 0.9,
      clearcoatRoughness: 0.15,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.8 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x3b2316, roughness: 0.78 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.9, roughness: 0.18 });

    // Sculpted side-profile body
    const profile = new THREE.Shape();
    profile.moveTo(-1.02, 0.42);
    profile.lineTo(0.45, 0.38);
    profile.lineTo(0.68, 1.05);
    profile.quadraticCurveTo(0.92, 1.32, 0.56, 1.38);
    profile.lineTo(0.32, 0.62);
    profile.lineTo(-0.08, 0.62);
    profile.quadraticCurveTo(-0.35, 1.08, -1.06, 0.92);
    profile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(profile, { depth: 0.66, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 3 });
    bodyGeo.translate(0, 0, -0.33);
    bodyGeo.rotateY(Math.PI / 2);
    bodyTilt.add(new THREE.Mesh(bodyGeo, paint));

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.96), leather);
    seat.position.set(0, 1.06, -0.45);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.98, 12), chrome);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(0, 1.44, 0.56);
    const headLamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 0.08, 16),
      new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfff1a8, emissiveIntensity: 1.6 }),
    );
    headLamp.rotation.x = Math.PI / 2;
    headLamp.position.set(0, 1.38, 0.72);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.08), brakeLights);
    tail.position.set(0, 0.9, -1.14);

    // Rider with glossy helmet
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.48, 8, 12), new THREE.MeshStandardMaterial({ color: 0xf4ece1, roughness: 0.85 }));
    torso.position.set(0, 1.54, -0.18);
    torso.rotation.x = 0.14;
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.23, 18, 18),
      new THREE.MeshPhysicalMaterial({ color: 0xea580c, roughness: 0.18, clearcoat: 1.0 }),
    );
    helmet.position.set(0, 2.02, -0.08);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.16), new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.1 }));
    visor.position.set(0, 2.01, 0.1);
    const footDeck = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.08, 0.78), dark);
    footDeck.position.set(0, 0.44, 0.14);
    bodyTilt.add(seat, bar, headLamp, tail, torso, helmet, visor, footDeck);

    const wF = makeAlloyWheel(0.36, 0.18);
    wF.position.set(0, 0.36, 0.86);
    const wR = makeAlloyWheel(0.36, 0.2);
    wR.position.set(0, 0.36, -0.82);
    wheels.push(wF, wR);
    root.add(wF, wR);

    root.scale.setScalar(1.4);
    return {
      root,
      bodyTilt,
      wheels,
      headlights,
      brakeLights,
      maxSpeed: 78,
      accel: 42,
      turnRate: 2.3,
      boostMult: 1.06,
      rideHeight: 0,
    };
  }

  if (id === 'suv') {
    root.add(makeContactShadow(3.1, 5.4));
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0xc29b61,
      metalness: 0.25,
      roughness: 0.36,
      clearcoat: 0.65,
      clearcoatRoughness: 0.25,
    });
    const matte = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.88 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0f2536, metalness: 0.6, roughness: 0.08, transmission: 0.1, transparent: true, opacity: 0.85 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.86, 4.35), paint);
    body.position.set(0, 1.04, 0);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.56, 0.08), matte);
    grille.position.set(0, 1.06, 2.18);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.88, 2.45), matte);
    roof.position.set(0, 1.88, -0.46);
    const ws = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.68, 0.1), glass);
    ws.position.set(0, 1.84, 0.78);
    ws.rotation.x = -0.16;
    const fenderGeo = new THREE.BoxGeometry(0.28, 0.24, 1.24);
    for (const [fx, fz] of [[-1.08, 1.38], [1.08, 1.38], [-1.08, -1.36], [1.08, -1.36]]) {
      const f = new THREE.Mesh(fenderGeo, matte);
      f.position.set(fx, 0.96, fz);
      bodyTilt.add(f);
    }
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.28, 20), matte);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 1.34, -2.28);
    const board = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.22, 2.35, 6, 12),
      new THREE.MeshPhysicalMaterial({ color: 0x0d9488, roughness: 0.2, clearcoat: 0.9 }),
    );
    board.rotation.x = Math.PI / 2;
    board.scale.set(1.35, 1, 0.28);
    board.position.set(0.25, 2.42, -0.22);

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 0.34), matte);
    bumperF.position.set(0, 0.66, 2.18);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 0.3), matte);
    bumperR.position.set(0, 0.66, -2.18);
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xffe49e, emissiveIntensity: 1.8 });
    for (const lx of [-0.66, 0.66]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 16), lampMat);
      l.rotation.x = Math.PI / 2;
      l.position.set(lx, 1.12, 2.2);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.08), brakeLights);
      t.position.set(lx * 1.16, 1.14, -2.18);
      bodyTilt.add(l, t);
    }
    bodyTilt.add(body, grille, roof, ws, spare, board, bumperF, bumperR);

    for (const [wx, wy, wz] of [[-1.12, 0.56, 1.38], [1.12, 0.56, 1.38], [-1.12, 0.56, -1.36], [1.12, 0.56, -1.36]]) {
      const w = makeAlloyWheel(0.56, 0.38);
      w.position.set(wx, wy, wz);
      wheels.push(w);
      root.add(w);
    }

    root.scale.setScalar(1.3);
    return {
      root,
      bodyTilt,
      wheels,
      headlights,
      brakeLights,
      maxSpeed: 102,
      accel: 50,
      turnRate: 1.85,
      boostMult: 1.1,
      rideHeight: 0,
    };
  }

  // Sculpted Coastal Roadster GT (ExtrudeGeometry streamlined silhouette + metallic clearcoat)
  root.add(makeContactShadow(3.0, 5.8));
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0xd94832,
    metalness: 0.62,
    roughness: 0.2,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.55, metalness: 0.4 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.92, roughness: 0.14 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0d2233, metalness: 0.72, roughness: 0.08, clearcoat: 1.0, transparent: true, opacity: 0.86 });

  const side = new THREE.Shape();
  side.moveTo(-2.32, 0.38);
  side.lineTo(2.26, 0.32);
  side.quadraticCurveTo(2.38, 0.65, 2.02, 0.86);
  side.quadraticCurveTo(1.25, 1.02, 0.58, 1.06);
  side.lineTo(-1.05, 1.08);
  side.quadraticCurveTo(-1.95, 1.12, -2.26, 0.94);
  side.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(side, {
    depth: 1.78,
    bevelEnabled: true,
    bevelThickness: 0.18,
    bevelSize: 0.1,
    bevelSegments: 4,
  });
  hullGeo.translate(0, 0, -0.89);
  hullGeo.rotateY(Math.PI / 2);
  bodyTilt.add(new THREE.Mesh(hullGeo, paint));

  // Tapered glass coupe canopy
  const canopy = new THREE.Shape();
  canopy.moveTo(-1.35, 1.02);
  canopy.lineTo(0.88, 1.02);
  canopy.quadraticCurveTo(0.32, 1.56, -0.45, 1.54);
  canopy.quadraticCurveTo(-1.02, 1.5, -1.35, 1.02);
  const canopyGeo = new THREE.ExtrudeGeometry(canopy, {
    depth: 1.38,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.06,
    bevelSegments: 3,
  });
  canopyGeo.translate(0, 0, -0.69);
  canopyGeo.rotateY(Math.PI / 2);
  bodyTilt.add(new THREE.Mesh(canopyGeo, glass));

  // Aero splitter, rear diffuser, wing & dual chrome exhausts
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.08, 0.44), carbon);
  splitter.position.set(0, 0.28, 2.22);
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.2, 0.28), carbon);
  diffuser.position.set(0, 0.36, -2.32);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.06, 0.34), carbon);
  wing.position.set(0, 1.32, -2.08);
  const strutL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.18), carbon);
  strutL.position.set(-0.62, 1.18, -2.08);
  const strutR = strutL.clone();
  strutR.position.x = 0.62;
  const exL = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.22, 12), chrome);
  exL.rotation.x = Math.PI / 2;
  exL.position.set(-0.46, 0.38, -2.42);
  const exR = exL.clone();
  exR.position.x = 0.46;

  // LED headlight blades + full-width rear taillight bar
  const ledMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xfff3c4, emissiveIntensity: 2.0 });
  const hL = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.1), ledMat);
  hL.position.set(-0.68, 0.78, 2.34);
  const hR = hL.clone();
  hR.position.x = 0.68;
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.09, 0.08), brakeLights);
  tailBar.position.set(0, 0.9, -2.38);

  // Side mirrors
  const mirL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.14), paint);
  mirL.position.set(-1.04, 1.14, 0.56);
  const mirR = mirL.clone();
  mirR.position.x = 1.04;

  bodyTilt.add(splitter, diffuser, wing, strutL, strutR, exL, exR, hL, hR, tailBar, mirL, mirR);

  for (const [wx, wy, wz] of [[-1.06, 0.44, 1.44], [1.06, 0.44, 1.44], [-1.06, 0.44, -1.4], [1.06, 0.44, -1.4]]) {
    const w = makeAlloyWheel(0.44, 0.3);
    w.position.set(wx, wy, wz);
    wheels.push(w);
    root.add(w);
  }

  root.scale.setScalar(1.3);
  return {
    root,
    bodyTilt,
    wheels,
    headlights,
    brakeLights,
    maxSpeed: 122,
    accel: 62,
    turnRate: 2.1,
    boostMult: 1.2,
    rideHeight: 0,
  };
}
