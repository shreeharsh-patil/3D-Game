import React, { useState } from 'react';
import {
  MapPin,
  Navigation,
  Trophy,
  Bookmark,
  Trash2,
  X,
  Flag,
  CheckCircle2,
  Play,
} from 'lucide-react';
import { ROUTE_CHALLENGES } from '../game/challenges';
import type {
  ActiveRouteInfo,
  GoaPlace,
  LeaderboardRun,
  SavedRouteRecord,
} from '../types/goa';

interface RoutesDrawerProps {
  open: boolean;
  onClose: () => void;
  landmarks: GoaPlace[];
  discoveredIds: string[];
  activeRoute: ActiveRouteInfo | null;
  leaderboard: LeaderboardRun[];
  savedRoutes: SavedRouteRecord[];
  onTeleport: (x: number, z: number, name: string) => void;
  onRouteTo: (name: string, x: number, z: number) => void;
  onStartChallenge: (id: string) => void;
  onSaveCurrentRoute: () => void;
  onLoadSavedRoute: (route: SavedRouteRecord) => void;
  onDeleteSavedRoute: (id: string) => void;
  onDeleteRun: (id: string) => void;
  currentUserId?: string;
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${mins}:${secs.toString().padStart(2, '0')}.${tenths}`;
}

export const RoutesDrawer: React.FC<RoutesDrawerProps> = ({
  open,
  onClose,
  landmarks,
  discoveredIds,
  activeRoute,
  leaderboard,
  savedRoutes,
  onTeleport,
  onRouteTo,
  onStartChallenge,
  onSaveCurrentRoute,
  onLoadSavedRoute,
  onDeleteSavedRoute,
  onDeleteRun,
  currentUserId,
}) => {
  const [tab, setTab] = useState<'places' | 'challenges' | 'leaderboard'>('places');
  const [search, setSearch] = useState('');

  if (!open) return null;

  const discSet = new Set(discoveredIds);
  const filteredPlaces = landmarks.filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <aside className="drawer glass-panel" aria-label="Goa routes and challenges">
      <div className="drawer-header">
        <div className="drawer-tabs">
          <button
            id="drawer-tab-places"
            className={`drawer-tab ${tab === 'places' ? 'active' : ''}`}
            onClick={() => setTab('places')}
          >
            <MapPin size={14} /> Places
          </button>
          <button
            id="drawer-tab-challenges"
            className={`drawer-tab ${tab === 'challenges' ? 'active' : ''}`}
            onClick={() => setTab('challenges')}
          >
            <Flag size={14} /> Challenges
          </button>
          <button
            id="drawer-tab-leaderboard"
            className={`drawer-tab ${tab === 'leaderboard' ? 'active' : ''}`}
            onClick={() => setTab('leaderboard')}
          >
            <Trophy size={14} /> Saved & Ranks
          </button>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close panel">
          <X size={16} />
        </button>
      </div>

      {tab === 'places' && (
        <div className="drawer-body">
          <div className="drawer-stats">
            <span>
              Discovered {discoveredIds.length} / {landmarks.length} iconic spots
            </span>
          </div>
          <input
            type="text"
            className="drawer-search"
            placeholder="Search beaches, forts, towns..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {activeRoute && (
            <button id="save-route-btn" className="save-banner-btn" onClick={onSaveCurrentRoute}>
              <Bookmark size={14} />
              Save "{activeRoute.fromName} → {activeRoute.toName}" ({activeRoute.distanceKm.toFixed(1)} km)
            </button>
          )}
          <div className="place-list">
            {filteredPlaces.map((p) => {
              const found = discSet.has(p.name);
              return (
                <div key={p.name} className="place-row">
                  <div className="place-info">
                    <div className="place-name-line">
                      {found && <CheckCircle2 size={13} className="accent-teal" />}
                      <span className="place-name">{p.name}</span>
                    </div>
                    <span className="place-kind">{p.kind}</span>
                  </div>
                  <div className="place-actions">
                    <button
                      className="mini-btn"
                      onClick={() => {
                        onRouteTo(p.name, p.x, p.z);
                        onClose();
                      }}
                      title="Plot exact road route"
                    >
                      <Navigation size={12} /> Route
                    </button>
                    <button
                      className="mini-btn solid"
                      onClick={() => {
                        onTeleport(p.x, p.z, p.name);
                        onClose();
                      }}
                      title="Jump directly here"
                    >
                      Go
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'challenges' && (
        <div className="drawer-body">
          <p className="drawer-intro">
            Race checkpoint-to-checkpoint on real Goa highways and ghat roads. Finish times sync to the leaderboard when signed in.
          </p>
          <div className="challenge-list">
            {ROUTE_CHALLENGES.map((c) => (
              <div key={c.id} className="challenge-card">
                <div className="challenge-meta">
                  <h3>{c.title}</h3>
                  <p>{c.subtitle}</p>
                  <div className="challenge-tags">
                    <span>{c.checkpointsCount} checkpoints</span>
                    <span>Par {Math.floor(c.parTimeSec / 60)}m {c.parTimeSec % 60}s</span>
                  </div>
                </div>
                <button
                  id={`start-challenge-${c.id}`}
                  className="mini-btn solid start-btn"
                  onClick={() => {
                    onStartChallenge(c.id);
                    onClose();
                  }}
                >
                  <Play size={12} /> Start
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'leaderboard' && (
        <div className="drawer-body">
          <h4 className="section-label">Your Saved Routes</h4>
          {savedRoutes.length === 0 ? (
            <p className="empty-hint">Plot any Goa route and click Save to bookmark it to your account.</p>
          ) : (
            <div className="saved-list">
              {savedRoutes.map((sr) => (
                <div key={sr.id} className="saved-row">
                  <div>
                    <div className="place-name">{sr.title}</div>
                    <div className="place-kind">{sr.distanceKm.toFixed(1)} km</div>
                  </div>
                  <div className="place-actions">
                    <button
                      className="mini-btn solid"
                      onClick={() => {
                        onLoadSavedRoute(sr);
                        onClose();
                      }}
                    >
                      Drive
                    </button>
                    <button
                      className="icon-btn danger"
                      onClick={() => onDeleteSavedRoute(sr.id)}
                      aria-label="Delete saved route"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <h4 className="section-label">Fastest Goa Runs</h4>
          {leaderboard.length === 0 ? (
            <p className="empty-hint">Complete a route challenge to post the first time!</p>
          ) : (
            <div className="saved-list">
              {leaderboard.map((run, idx) => (
                <div key={run.id} className="saved-row">
                  <div>
                    <div className="place-name">
                      <span className="rank-num">#{idx + 1}</span> {run.playerName}
                    </div>
                    <div className="place-kind">
                      {run.routeTitle} · {run.vehicle} · {Math.round(run.avgSpeedKmh)} km/h
                    </div>
                  </div>
                  <div className="place-actions">
                    <span className="time-pill">{formatTime(run.timeMs)}</span>
                    {currentUserId && run.ownerId === currentUserId && (
                      <button
                        className="icon-btn danger"
                        onClick={() => onDeleteRun(run.id)}
                        aria-label="Delete run"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
