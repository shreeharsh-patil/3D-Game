import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import aircraft from './api/aircraft.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(path.join(__dirname, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'))
  : null;

let adminAuth = null;
let adminDb = null;
if (firebaseConfig?.projectId && firebaseConfig?.firestoreDatabaseId) {
  const adminApp =
    getApps().length > 0 ? getApps()[0] : initializeApp({ projectId: firebaseConfig.projectId });
  adminAuth = getAuth(adminApp);
  adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);
}

// Use Map to prevent any Object.prototype key lookup bypass (e.g. 'toString', 'constructor')
const CHALLENGE_SPECS = new Map([
  ['panaji-baga', { title: 'Panaji to Baga Coastal Run', distanceKm: 15.21 }],
  ['old-goa-heritage', { title: 'Old Goa Heritage Sprint', distanceKm: 10.3 }],
  ['atal-mapusa', { title: 'Atal Setu to Mapusa Express', distanceKm: 10.41 }],
  ['margao-palolem', { title: 'Margao to Palolem South Glide', distanceKm: 36.75 }],
  ['ponda-dudhsagar', { title: 'Ponda to Dudhsagar Ghat Climb', distanceKm: 63.66 }],
]);

// Peak theoretical top speed in km/h (maxSpeed * boostMult * 3.6 + small tolerance)
const VEHICLE_MAX_KMH = new Map([
  ['roadster', 328],
  ['suv', 222],
  ['scooter', 140],
]);

function sanitizeDisplayName(raw) {
  const cleaned = (typeof raw === 'string' ? raw : '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim();
  return cleaned.length > 0 ? Array.from(cleaned).slice(0, 40).join('') : 'Goa Driver';
}

// Simple sliding-window rate limiter (20 calls / 60s)
const rateBuckets = new Map();
function allowRate(key, maxCalls = 20) {
  const now = Date.now();
  const recent = (rateBuckets.get(key) || []).filter((t) => now - t < 60000);
  if (recent.length >= maxCalls) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 1000) {
    const oldestKey = rateBuckets.keys().next().value;
    if (oldestKey !== undefined) rateBuckets.delete(oldestKey);
  }
  return true;
}

async function requireVerifiedUser(req, res) {
  if (!adminAuth || !adminDb) {
    res.status(503).json({ error: 'Server leaderboard verification is not configured.' });
    return null;
  }
  const ipKey = `ip:${req.ip || 'unknown'}`;
  if (!allowRate(ipKey, 60)) {
    res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
    return null;
  }
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sign in with Google to record ranked runs.' });
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token, true);
    if (decoded.firebase?.sign_in_provider === 'anonymous') {
      res.status(403).json({ error: 'Sign in with Google to record ranked runs.' });
      return null;
    }
    if (!allowRate(`uid:${decoded.uid}`, 20)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return null;
    }
    return decoded;
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return null;
  }
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use((err, _req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  return next(err);
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', app: 'goa-3d' });
});

// Live ADS-B aircraft around Goa
app.get('/api/aircraft', aircraft);

app.post('/api/challenges/start', async (req, res) => {
  const user = await requireVerifiedUser(req, res);
  if (!user) return;
  const routeId = typeof req.body?.routeId === 'string' ? req.body.routeId : '';
  const vehicle = typeof req.body?.vehicle === 'string' ? req.body.vehicle : '';
  if (!CHALLENGE_SPECS.has(routeId)) {
    return res.status(400).json({ error: 'Unknown Goa challenge routeId.' });
  }
  if (!VEHICLE_MAX_KMH.has(vehicle)) {
    return res.status(400).json({ error: 'Unknown vehicle.' });
  }
  const startedAtMs = Date.now();
  try {
    await adminDb.collection('challengeSessions').doc(user.uid).set({
      ownerId: user.uid,
      routeId,
      vehicle,
      startedAtMs,
    });
    return res.status(200).json({ ok: true, routeId, vehicle, startedAtMs });
  } catch (err) {
    console.error('challenge start error:', err);
    return res.status(500).json({ error: 'Unable to start verified challenge session.' });
  }
});

app.post('/api/challenges/finish', async (req, res) => {
  const user = await requireVerifiedUser(req, res);
  if (!user) return;
  const routeId = typeof req.body?.routeId === 'string' ? req.body.routeId : '';
  const vehicle = typeof req.body?.vehicle === 'string' ? req.body.vehicle : '';
  const spec = CHALLENGE_SPECS.get(routeId);
  const maxKmh = VEHICLE_MAX_KMH.get(vehicle);
  if (!spec || typeof maxKmh !== 'number' || !Number.isFinite(maxKmh) || maxKmh <= 0) {
    return res.status(400).json({ error: 'Invalid challenge route or vehicle.' });
  }

  const minValidMs = Math.ceil((spec.distanceKm / maxKmh) * 3600000);
  if (!Number.isFinite(minValidMs) || minValidMs <= 0) {
    return res.status(400).json({ error: 'Invalid route speed bounds.' });
  }

  try {
    const sessionRef = adminDb.collection('challengeSessions').doc(user.uid);
    const runId = `${user.uid}_${routeId}`;
    const runRef = adminDb.collection('runs').doc(runId);

    const outcome = await adminDb.runTransaction(async (tx) => {
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists) {
        return {
          status: 409,
          body: { error: 'No active ranked session found. Start the challenge while signed in.' },
        };
      }
      const session = sessionSnap.data();
      if (
        session?.ownerId !== user.uid ||
        session?.routeId !== routeId ||
        session?.vehicle !== vehicle ||
        typeof session?.startedAtMs !== 'number' ||
        !Number.isFinite(session.startedAtMs)
      ) {
        tx.delete(sessionRef);
        return {
          status: 409,
          body: { error: 'Active session does not match this route and vehicle.' },
        };
      }

      const nowMs = Date.now();
      const serverElapsedMs = Math.round(nowMs - session.startedAtMs);
      if (
        !Number.isFinite(serverElapsedMs) ||
        serverElapsedMs < minValidMs ||
        serverElapsedMs > 86400000
      ) {
        tx.delete(sessionRef);
        return {
          status: 400,
          body: {
            error: `Elapsed time (${Math.round(serverElapsedMs / 1000)}s) is outside the valid window for ${spec.title}.`,
          },
        };
      }

      const avgSpeedKmh = Number((spec.distanceKm / (serverElapsedMs / 3600000)).toFixed(1));
      if (!Number.isFinite(avgSpeedKmh) || avgSpeedKmh <= 0 || avgSpeedKmh > maxKmh) {
        tx.delete(sessionRef);
        return {
          status: 400,
          body: { error: 'Computed speed exceeded physical vehicle bounds.' },
        };
      }

      const existingSnap = await tx.get(runRef);
      tx.delete(sessionRef);

      if (existingSnap.exists && Number(existingSnap.data()?.timeMs) <= serverElapsedMs) {
        return {
          status: 200,
          body: {
            saved: false,
            personalBest: false,
            timeMs: serverElapsedMs,
            existingBestMs: Number(existingSnap.data().timeMs),
          },
        };
      }

      const playerName = sanitizeDisplayName(user.name);
      const runDoc = {
        ownerId: user.uid,
        playerName,
        routeId,
        routeTitle: spec.title,
        vehicle,
        timeMs: serverElapsedMs,
        distanceKm: spec.distanceKm,
        avgSpeedKmh,
        createdAt: nowMs,
      };
      tx.set(runRef, runDoc);
      return {
        status: 200,
        body: { saved: true, personalBest: true, run: { id: runId, ...runDoc } },
      };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    console.error('challenge finish error:', err);
    return res.status(500).json({ error: 'Unable to record verified challenge run.' });
  }
});

const distDir = path.join(__dirname, 'dist');
app.use(
  '/data',
  express.static(path.join(distDir, 'data'), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.bin')) {
        res.setHeader('Content-Type', 'application/octet-stream');
      }
    },
  }),
);
app.use(
  '/models',
  express.static(path.join(distDir, 'models'), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.glb')) {
        res.setHeader('Content-Type', 'model/gltf-binary');
      }
    },
  }),
);
app.use(
  '/draco',
  express.static(path.join(distDir, 'draco'), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
      }
    },
  }),
);
app.use(
  '/workers',
  express.static(path.join(distDir, 'workers'), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.mjs') || filePath.endsWith('.js')) {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      }
    },
  }),
);
app.use(
  '/textures',
  express.static(path.join(distDir, 'textures'), {
    maxAge: '7d',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.hdr')) {
        res.setHeader('Content-Type', 'application/octet-stream');
      }
    },
  }),
);
app.use('/earth', express.static(path.join(distDir, 'earth'), { maxAge: '1d' }));
app.use(
  express.static(distDir, {
    maxAge: '1h',
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-store');
      }
    },
  }),
);

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  // A missing map file must be a 404, never the page itself
  if (req.path.startsWith('/earth/')) return res.sendStatus(404);
  res.setHeader('Cache-Control', 'no-store');
  return res.sendFile(path.join(distDir, 'index.html'), (err) => {
    if (err) next(err);
  });
});

const portArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1];
const port = Number(process.env.PORT || portArg) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(port, host, () => {
  console.log(`Goa 3D listening on http://localhost:${port}`);
});
