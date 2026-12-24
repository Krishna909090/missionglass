import type { MissionView } from '@missionglass/mission-model';
import { formatDuration } from '../../format';
import type { Flow } from './flow';
import { CORE, ringArcs } from './geometry';

const RADIUS = CORE - 5;
const length = 2 * Math.PI * RADIUS;

/**
 * The goal in the middle of its agents. The ring has one arc per stage and stays open until the
 * mission reports that it ended, because nobody can know how much work is left.
 */
export function MissionCore({
  view,
  goal,
  quiet,
  finale,
  onFinaleShown,
}: {
  view: MissionView;
  goal: string | null;
  quiet: boolean;
  finale: Flow['finale'];
  onFinaleShown: () => void;
}) {
  const { stages, status } = view;
  const latest = view.endedAt ?? view.lastEventAt;
  const arcs = ringArcs(
    stages.map((s) => Math.max(0, Date.parse(s.endedAt ?? latest!) - Date.parse(s.startedAt))),
    status !== 'running',
  );
  const took =
    view.startedAt && view.endedAt
      ? formatDuration(Date.parse(view.endedAt) - Date.parse(view.startedAt))
      : null;
  const line =
    status === 'completed'
      ? `Completed${took ? ` in ${took}` : ''}`
      : status === 'failed'
        ? `Failed${took ? ` after ${took}` : ''}`
        : status === 'stopped'
          ? `Stopped${took ? ` after ${took}` : ''}`
          : quiet
            ? 'No recent events'
            : stages.length > 0
              ? `Stage ${stages.length}`
              : 'Starting';
  const size = (goal?.length ?? 0) <= 42 ? 'large' : (goal?.length ?? 0) <= 96 ? 'medium' : 'small';
  return (
    <div className="core" data-status={status} data-quiet={quiet}>
      {finale && (
        <div key={finale.id} className="wave" data-status={finale.status}>
          <i />
          <i />
          <i onAnimationEnd={onFinaleShown} />
        </div>
      )}
      <i className="core-light" />
      <i className="ticks" />
      <svg viewBox={`${-CORE} ${-CORE} ${2 * CORE} ${2 * CORE}`} aria-hidden>
        <circle r={RADIUS} className="track" />
        {arcs.map((arc, i) => {
          const gap = arcs.length > 1 || status === 'running' ? 7 : 0;
          return (
            <circle
              key={i}
              r={RADIUS}
              className="arc"
              data-current={i === arcs.length - 1}
              transform={`rotate(${arc.from * 360 - 90})`}
              strokeDasharray={`${Math.max(1, arc.length * length - gap)} ${length}`}
            />
          );
        })}
      </svg>
      <div className="core-text" data-size={size}>
        <small>Mission goal</small>
        <p title={goal ?? undefined}>{goal ?? 'No goal reported'}</p>
        <span className="core-line">{line}</span>
      </div>
    </div>
  );
}
