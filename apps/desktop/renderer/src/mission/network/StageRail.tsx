import { m } from 'motion/react';
import type { ReactNode } from 'react';
import { onlyAgents, type MissionStage, type MissionView } from '@missionglass/mission-model';
import { formatDuration, plural } from '../../format';

const MOST_STAGES = 5;
const MOST_TURNS = 9;
/** Widths in pixels: what a stage needs to stay readable, and what the rest of the bar takes. */
const STAGE = { least: 148, padding: 24, turn: 33, hidden: 26, withTime: 200 };
const OTHER_WIDTH = { wide: 486, narrow: 122 };

/** Who worked, in which order. A new stage begins each time work is handed over. */
export function StageRail({
  view,
  marks,
  nameOf,
  simulated,
  room,
  narrow,
  onSpot,
  onSeek,
  children,
}: {
  view: MissionView;
  marks: Map<string, string>;
  nameOf: (id: string) => string;
  simulated: boolean;
  /** The width of the network in pixels. Fewer stages are shown when there is little. */
  room: number;
  narrow: boolean;
  /** The stage under the pointer, whose agents light up. */
  onSpot: (stage: number | null) => void;
  onSeek: (position: number) => void;
  children: ReactNode;
}) {
  const { stages, status } = view;
  const agents = onlyAgents(view.agents);
  const other = narrow ? OTHER_WIDTH.narrow : OTHER_WIDTH.wide;
  const fits = Math.max(1, Math.min(MOST_STAGES, Math.floor((room - other) / STAGE.least)));
  const earlier = Math.max(0, stages.length - fits);
  const width = (room - other - (earlier > 0 ? 44 : 0)) / Math.min(fits, stages.length || 1) - 6;
  const turns = Math.max(
    1,
    Math.min(MOST_TURNS, Math.floor((width - STAGE.padding - STAGE.hidden) / STAGE.turn)),
  );
  const finished = agents.filter((a) => a.state === 'completed').length;
  const failed = agents.filter((a) => a.state === 'failed').length;
  return (
    <section className="rail" aria-label="Mission progress">
      <span className="rail-title">Stages</span>
      <ol onPointerLeave={() => onSpot(null)}>
        {earlier > 0 && (
          <li className="earlier" title={`${plural(earlier, 'earlier stage')} not shown`}>
            +{earlier}
          </li>
        )}
        {stages.length === 0 && <li className="earlier">Waiting for the first agent to act</li>}
        {stages.slice(earlier).map((stage, i) => {
          const index = earlier + i;
          return (
            <m.li
              key={index}
              // A stage that is no longer shown leaves at once: the bar must never show a stage
              // that the mission does not have at this position.
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: 'spring', stiffness: 240, damping: 28 }}
            >
              <Stage
                stage={stage}
                number={index + 1}
                current={index === stages.length - 1}
                status={status}
                turnsShown={turns}
                timed={width >= STAGE.withTime}
                marks={marks}
                nameOf={nameOf}
                onSpot={() => onSpot(index)}
                onLeave={() => onSpot(null)}
                onSeek={() => onSeek(stage.position)}
              />
            </m.li>
          );
        })}
      </ol>
      <div className="rail-side">
        {simulated && <span className="tag">Simulated data</span>}
        {agents.length > 0 && (
          <span>
            <b>{finished}</b> of {agents.length} finished
          </span>
        )}
        {failed > 0 && <span className="bad">{failed} failed</span>}
      </div>
      {children}
    </section>
  );
}

function Stage({
  stage,
  number,
  current,
  status,
  turnsShown,
  timed,
  marks,
  nameOf,
  onSpot,
  onLeave,
  onSeek,
}: {
  stage: MissionStage;
  number: number;
  current: boolean;
  status: MissionView['status'];
  turnsShown: number;
  timed: boolean;
  marks: Map<string, string>;
  nameOf: (id: string) => string;
  onSpot: () => void;
  onLeave: () => void;
  onSeek: () => void;
}) {
  const leads = stage.leads.map(nameOf).join(', ');
  const turns = stage.turns.slice(-turnsShown);
  const hidden = stage.turns.length - turns.length;
  const state = !current ? 'done' : status === 'running' ? 'current' : status;
  const took = stage.endedAt
    ? formatDuration(Math.max(0, Date.parse(stage.endedAt) - Date.parse(stage.startedAt)))
    : null;
  return (
    <button
      type="button"
      data-stage={state}
      aria-label={`Stage ${number}, led by ${leads}. ${
        stage.turns.length > 0 ? `In order: ${stage.turns.map(nameOf).join(', ')}. ` : ''
      }Go to its start.`}
      title={`Stage ${number}${took ? `, ${took}` : ''}. A stage begins when work is handed over. Select it to go to its start.`}
      onPointerEnter={onSpot}
      onFocus={onSpot}
      onBlur={onLeave}
      onClick={onSeek}
    >
      <span className="stage-head">
        <b>{number}</b>
        <span className="who">{leads}</span>
        {timed && took && <time>{took}</time>}
      </span>
      <span className="turns">
        {hidden > 0 && <em>+{hidden}</em>}
        {turns.map((id, i) => (
          <i
            key={hidden + i}
            data-lead={stage.leads.includes(id)}
            data-now={state === 'current' && i === turns.length - 1}
          >
            {marks.get(id)}
          </i>
        ))}
        {turns.length === 0 && (
          <em>{current && status === 'running' ? 'Not started' : 'No work reported'}</em>
        )}
      </span>
    </button>
  );
}
