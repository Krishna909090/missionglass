import { useEffect, useMemo, useRef, useState } from 'react';
import type { StoredEvent } from '@missionglass/event-protocol/core';
import { isNote, messageDirection, type AgentView } from '@missionglass/mission-model';
import type { Alert } from '@missionglass/shared';
import { describeEvent, eventKind, formatDuration, isError } from '../format';
import { isSelected, type Selectable } from './selection';

const LANE = 26;
const TOP = 16;
const LABELS = 132;
const RIGHT = 18;

interface Props extends Selectable {
  events: StoredEvent[];
  agents: AgentView[];
  alerts: Alert[];
  position: number;
  live: boolean;
  running: boolean;
  playing: boolean;
  speed: number;
  onSpeed: (speed: number) => void;
  onSeek: (position: number) => void;
  onPlay: () => void;
  onLive: () => void;
}

/** One lane per agent over time: a map of the whole mission that doubles as the replay control. */
export function Lanes(props: Props) {
  const { events, agents, alerts, position, live, running, playing, speed } = props;
  const { onSpeed, onSeek, onPlay, onLive, selection, onSelect, nameOf } = props;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const start = Date.parse(events[0]!.occurredAt);
  const span = Math.max(1, Date.parse(events.at(-1)!.occurredAt) - start);
  const room = Math.max(50, width - LABELS - RIGHT);
  const x = (iso: string) => LABELS + ((Date.parse(iso) - start) / span) * room;
  const lanes = useMemo(() => new Map(agents.map((a, i) => [a.id, i])), [agents]);
  const y = (id: string | undefined) => TOP + (lanes.get(id ?? '') ?? 0) * LANE + LANE / 2;
  const evidence = useMemo(() => {
    const active = alerts.filter((a) => a.status !== 'dismissed');
    return new Set(active.flatMap((a) => a.evidence));
  }, [alerts]);
  const calls = useMemo(() => {
    const byId = new Map<string, StoredEvent>();
    for (const e of events)
      if (e.eventType === 'agent.tool.called' && e.payload?.toolCallId)
        byId.set(e.payload.toolCallId, e);
    return byId;
  }, [events]);

  const height = TOP + agents.length * LANE + 6;
  const last = events[position - 1];
  const head = last ? x(last.occurredAt) : LABELS;

  return (
    <section className="lanes" aria-label="Mission timeline and replay">
      <div className="controls">
        <button type="button" onClick={onPlay}>
          {playing ? 'Pause' : 'Replay'}
        </button>
        <select
          aria-label="Replay speed"
          value={speed}
          onChange={(e) => onSpeed(Number(e.target.value))}
        >
          {[0.5, 1, 2, 5].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <input
          type="range"
          aria-label="Position in the mission"
          aria-valuetext={`${position} of ${events.length} events`}
          min={0}
          max={events.length}
          value={position}
          onChange={(event) => onSeek(Number(event.target.value))}
        />
        <output>
          {last ? `+${formatDuration(Date.parse(last.occurredAt) - start)}` : 'Start'}
          <span>
            {position} / {events.length}
          </span>
        </output>
        <button type="button" disabled={live} onClick={onLive}>
          {running ? 'Follow live' : 'Show all'}
        </button>
      </div>
      <div className="chart" ref={box}>
        <svg width={width} height={height}>
          {agents.map((agent, i) => (
            <g key={agent.id}>
              <line
                x1={LABELS}
                x2={width - RIGHT}
                y1={TOP + i * LANE + LANE / 2}
                y2={TOP + i * LANE + LANE / 2}
                className="lane"
              />
              <text x={14} y={TOP + i * LANE + LANE / 2} dy="0.35em">
                {agent.name.length > 16 ? `${agent.name.slice(0, 15)}…` : agent.name}
              </text>
            </g>
          ))}
          {events.map((event, index) => {
            const kind = eventKind(event);
            const at = x(event.occurredAt);
            const direction = messageDirection(event);
            const lane = y(event.agentId);
            const call = calls.get(event.payload?.toolCallId ?? '');
            let mark;
            if (kind === 'mission') {
              mark = <line x1={at} x2={at} y1={TOP} y2={height - 6} className="mission-mark" />;
            } else if (direction) {
              const target = y(direction.to);
              mark = (
                <>
                  <line x1={at} x2={at} y1={lane} y2={target} className="message-line" />
                  <circle cx={at} cy={lane} r={3.5} />
                  <circle cx={at} cy={target} r={3} className="receiver" />
                </>
              );
            } else if (isNote(event)) {
              mark = <circle cx={at} cy={lane} r={3.5} />;
            } else if (event.eventType === 'agent.tool.completed') {
              const from = call ? x(call.occurredAt) : at;
              mark = (
                <rect x={from} y={lane - 4} width={Math.max(4, at - from)} height={8} rx={2} />
              );
            } else if (event.eventType === 'agent.tool.called') {
              mark = <rect x={at} y={lane - 4} width={3} height={8} rx={1} />;
            } else {
              mark = <line x1={at} x2={at} y1={lane - 5} y2={lane + 5} className="state-mark" />;
            }
            const inEvidence = evidence.has(event.eventId);
            return (
              <g
                key={event.eventId}
                className="mark"
                data-kind={kind}
                data-error={isError(event)}
                data-future={index >= position}
                data-selected={isSelected(selection, 'event', event.eventId)}
                onClick={() => onSelect({ kind: 'event', id: event.eventId })}
              >
                <title>{`${describeEvent(event, nameOf)}${inEvidence ? ' (alert evidence)' : ''}`}</title>
                <line x1={at} x2={at} y1={lane - 10} y2={lane + 10} className="hit" />
                {mark}
                {inEvidence && <path d={`M${at - 5} 2 h10 l-5 8 Z`} className="flag" />}
              </g>
            );
          })}
          <line x1={head} x2={head} y1={0} y2={height} className="head" />
        </svg>
      </div>
    </section>
  );
}
