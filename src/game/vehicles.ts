import * as THREE from 'three';
import type { VehicleId } from '../types/goa';

export interface VehicleRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Object3D[];
  headlights: THREE.SpotLight[];
  brakeLights: THREE.MeshStandardMaterial;
  maxSpeed: number; // m/s (arcade tuned for grand Goa scale!)
  accel: number;
  turnRate: number;
  boostMult: number;
  rideHeight: number;
}

function makeWheel(radius: number, width: number): THREE.Group {
  const g = new THREE.Group();
  const tire = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, width, 16),
    new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.9 }),
  );
  tire.rotation.z = Math.PI / 2;
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.02, 10),
    new THREE.MeshStandardMaterial({ color: 0xd9e1e8, metalness: 0.75, roughness: 0.25 }),
  );
  rim.rotation.z = Math.PI / 2;
  g.add(tire, rim);
  return g;
}

function addHeadlight(parent: THREE.Group, x: number, y: number, z: number): THREE.SpotLight {
  const spot = new THREE.SpotLight(0xfff4cf, 0, 120, Math.PI / 6, 0.55, 1.1);
  spot.position.set(x, y, z);
  const target = new THREE.Object3D();
  target.position.set(x * 0.6, y - 0.8, z + 26);
  parent.add(target);
  spot.target = target;
  parent.add(spot);
  return spot;
}

export function buildVehicle(id: VehicleId): VehicleRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);
  const wheels: THREE.Object3D[] = [];
  const headlights: THREE.SpotLight[] = [];
  const brakeLights = new THREE.MeshStandardMaterial({
    color: 0xd92626,
    emissive: 0xff2222,
    emissiveIntensity: 0.35,
    roughness: 0.3,
  });

  if (id === 'scooter') {
    const paint = new THREE.MeshStandardMaterial({ color: 0x14b8a6, metalness: 0.35, roughness: 0.32 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.75 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 1.9), trim);
    deck.position.set(0, 0.45, 0);
    const rear = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.55, 1.1), paint);
    rear.position.set(0, 0.76, -0.45);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.95), new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.85 }));
    seat.position.set(0, 1.08, -0.42);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.1, 0.32), paint);
    apron.position.set(0, 0.95, 0.72);
    apron.rotation.x = -0.22;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 0.14), trim);
    handle.position.set(0, 1.48, 0.62);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe4a1, emissiveIntensity: 1.2 }));
    lamp.position.set(0, 1.38, 0.82);

    // Stylish rider silhouette with Goan coral helmet
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.36), new THREE.MeshStandardMaterial({ color: 0xf4ece1, roughness: 0.8 }));
    torso.position.set(0, 1.5, -0.15);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 14), new THREE.MeshStandardMaterial({ color: 0xea580c, metalness: 0.2, roughness: 0.3 }));
    helmet.position.set(0, 2.02, -0.05);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.08), brakeLights);
    tail.position.set(0, 0.88, -1.01);

    bodyTilt.add(deck, rear, seat, apron, handle, lamp, torso, helmet, tail);

    const wF = makeWheel(0.36, 0.18);
    wF.position.set(0, 0.36, 0.86);
    const wR = makeWheel(0.36, 0.2);
    wR.position.set(0, 0.36, -0.82);
    wheels.push(wF, wR);
    root.add(wF, wR);
    headlights.push(addHeadlight(bodyTilt, 0, 1.35, 0.9));

    root.scale.setScalar(1.35);
    return {
      root,
      bodyTilt,
      wheels,
      headlights,
      brakeLights,
      maxSpeed: 54,
      accel: 34,
      turnRate: 2.35,
      boostMult: 1.55,
      rideHeight: 0.1,
    };
  }

  if (id === 'suv') {
    const paint = new THREE.MeshStandardMaterial({ color: 0xe0b26a, metalness: 0.25, roughness: 0.42 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22272e, roughness: 0.85 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x193142, metalness: 0.65, roughness: 0.15, transparent: true, opacity: 0.8 });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.88, 4.3), paint);
    chassis.position.set(0, 1.02, 0);
    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.28, 0.34), dark);
    bumperF.position.set(0, 0.72, 2.15);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.28, 0.3), dark);
    bumperR.position.set(0, 0.72, -2.15);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.86, 2.35), dark);
    cabin.position.set(0, 1.85, -0.4);
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.64, 0.12), glass);
    windshield.position.set(0, 1.82, 0.78);
    windshield.rotation.x = -0.18;
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.28, 16), dark);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 1.25, -2.28);

    // Surfboard on roof rack!
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.08, 2.95),
      new THREE.MeshStandardMaterial({ color: 0x0ea5a0, roughness: 0.3, metalness: 0.1 }),
    );
    board.position.set(0.28, 2.38, -0.2);

    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe4a1, emissiveIntensity: 1.4 });
    const lL = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 12), lampMat);
    lL.rotation.x = Math.PI / 2;
    lL.position.set(-0.68, 1.12, 2.16);
    const lR = lL.clone();
    lR.position.x = 0.68;

    const tL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.08), brakeLights);
    tL.position.set(-0.78, 1.1, -2.16);
    const tR = tL.clone();
    tR.position.x = 0.78;

    bodyTilt.add(chassis, bumperF, bumperR, cabin, windshield, spare, board, lL, lR, tL, tR);

    const wheelPos: Array<[number, number, number]> = [
      [-1.12, 0.56, 1.38],
      [1.12, 0.56, 1.38],
      [-1.12, 0.56, -1.35],
      [1.12, 0.56, -1.35],
    ];
    for (const [wx, wy, wz] of wheelPos) {
      const w = makeWheel(0.56, 0.38);
      w.position.set(wx, wy, wz);
      wheels.push(w);
      root.add(w);
    }
    headlights.push(addHeadlight(bodyTilt, -0.7, 1.15, 2.2), addHeadlight(bodyTilt, 0.7, 1.15, 2.2));
    root.scale.setScalar(1.25);

    return {
      root,
      bodyTilt,
      wheels,
      headlights,
      brakeLights,
      maxSpeed: 68,
      accel: 38,
      turnRate: 1.85,
      boostMult: 1.65,
      rideHeight: 0.15,
    };
  }

  // Default: Coastal Roadster (sun-coral convertible sports car)
  const paint = new THREE.MeshStandardMaterial({ color: 0xe65a3c, metalness: 0.55, roughness: 0.24 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xf4eee4, roughness: 0.65 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x16384c, metalness: 0.75, roughness: 0.12, transparent: true, opacity: 0.75 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.8 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.62, 4.55), paint);
  body.position.set(0, 0.68, 0);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.26, 1.65), paint);
  hood.position.set(0, 0.98, 1.15);
  hood.rotation.x = 0.09;
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.28, 1.1), paint);
  trunk.position.set(0, 1.0, -1.55);
  const interior = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.24, 1.5), accent);
  interior.position.set(0, 0.92, -0.32);
  const ws = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.52, 0.1), glass);
  ws.position.set(0, 1.24, 0.42);
  ws.rotation.x = -0.68;
  const driverHead = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 }));
  driverHead.position.set(0.38, 1.38, -0.35);

  // Subtle racing stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 4.46), accent);
  stripe.position.set(0, 1.08, 0.0);
  stripe.visible = false;

  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.08, 0.34), dark);
  spoiler.position.set(0, 1.26, -2.02);

  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe4a1, emissiveIntensity: 1.5 });
  const lL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.08), lampMat);
  lL.position.set(-0.68, 0.78, 2.28);
  const lR = lL.clone();
  lR.position.x = 0.68;

  const tL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.08), brakeLights);
  tL.position.set(-0.66, 0.82, -2.28);
  const tR = tL.clone();
  tR.position.x = 0.66;

  bodyTilt.add(body, hood, trunk, interior, ws, driverHead, stripe, spoiler, lL, lR, tL, tR);

  const wheelPos: Array<[number, number, number]> = [
    [-1.08, 0.42, 1.38],
    [1.08, 0.42, 1.38],
    [-1.08, 0.42, -1.36],
    [1.08, 0.42, -1.36],
  ];
  for (const [wx, wy, wz] of wheelPos) {
    const w = makeWheel(0.42, 0.3);
    w.position.set(wx, wy, wz);
    wheels.push(w);
    root.add(w);
  }
  headlights.push(addHeadlight(bodyTilt, -0.68, 0.86, 2.3), addHeadlight(bodyTilt, 0.68, 0.86, 2.3));
  root.scale.setScalar(1.3);

  return {
    root,
    bodyTilt,
    wheels,
    headlights,
    brakeLights,
    maxSpeed: 84,
    accel: 46,
    turnRate: 2.05,
    boostMult: 1.75,
    rideHeight: 0.05,
  };
}
