import type { CSSProperties } from 'react';
import {
  TRANSIT_MODE_COLORS,
  TRANSIT_MODE_LABELS,
  type ColorByMode,
  type TransitMode,
} from '../types/transit';

export interface TransitLegendProps {
  totalVehicles: number;
  counts: Record<TransitMode, number>;
  filters: Record<TransitMode, boolean>;
  colorBy: ColorByMode;
  onToggleMode: (mode: TransitMode) => void;
  onSoloMode: (mode: TransitMode) => void;
  onChangeColorBy: (mode: ColorByMode) => void;
}

const MODE_ORDER: TransitMode[] = [
  'train',
  'bus',
  'ferry',
  'ship',
  'plane',
  'road',
  'emergency',
];

export function TransitLegend({
  totalVehicles,
  counts,
  filters,
  colorBy,
  onToggleMode,
  onSoloMode,
  onChangeColorBy,
}: TransitLegendProps) {
  return (
    <section className="ovnl-legend" aria-label="Live vehicle layers">
      <div className="ovnl-total">
        <div className="ovnl-total-num">{totalVehicles.toLocaleString()}</div>
        <div className="ovnl-total-label">
          <span className="ovnl-live-dot" aria-hidden="true" />
          <span>vehicles live right now</span>
        </div>
      </div>

      <div className="ovnl-modes">
        {MODE_ORDER.map((mode) => {
          const enabled = filters[mode];
          const color = TRANSIT_MODE_COLORS[mode];
          const label = TRANSIT_MODE_LABELS[mode];
          const count = counts[mode] ?? 0;

          return (
            <div
              key={mode}
              role="button"
              tabIndex={0}
              aria-pressed={enabled}
              data-mode={mode}
              className={`ovnl-mode-row${enabled ? '' : ' is-off'}`}
              onClick={() => onToggleMode(mode)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onToggleMode(mode);
                }
              }}
            >
              <span
                className={`ovnl-sw${enabled ? ' is-on' : ''}`}
                data-mode={mode}
                style={{ '--c': color } as CSSProperties}
                aria-hidden="true"
              />
              <span className="ovnl-mode-label">{label}</span>
              <span className="ovnl-mode-count">
                {count.toLocaleString()}
              </span>
              <button
                type="button"
                className="ovnl-only"
                aria-label={`Show only ${label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSoloMode(mode);
                }}
              >
                Only
              </button>
            </div>
          );
        })}
      </div>

      <div className="ovnl-legend-foot">
        <span className="ovnl-legend-eyebrow">Colour vehicles by</span>
        <div className="ovnl-seg" role="group" aria-label="Colour vehicles by">
          <button
            type="button"
            className={colorBy === 'type' ? 'is-active' : undefined}
            aria-pressed={colorBy === 'type'}
            onClick={() => onChangeColorBy('type')}
          >
            Type
          </button>
          <button
            type="button"
            className={colorBy === 'delay' ? 'is-active' : undefined}
            aria-pressed={colorBy === 'delay'}
            onClick={() => onChangeColorBy('delay')}
          >
            Delay
          </button>
        </div>

        {colorBy === 'delay' ? (
          <div className="ovnl-delay-key" aria-label="Delay colour key">
            <span>
              <i style={{ background: 'var(--ok)' }} />
              On time
            </span>
            <span>
              <i style={{ background: 'var(--late)' }} />
              1–4m
            </span>
            <span>
              <i style={{ background: 'var(--vlate)' }} />
              5m+
            </span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
