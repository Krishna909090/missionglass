import {
  Background,
  BackgroundVariant,
  getViewportForBounds,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useInternalNode,
  useReactFlow,
  useViewportStore,
  ViewportPortal,
  type Edge,
  type EdgeProps,
  type NodeHandle,
} from '@xyflow/react';
import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { StoredEvent } from '@agentradar/event-protocol/core';
import { messageDirection, type AgentView, type MissionView } from '@agentradar/mission-model';
import type { Alert } from '@agentradar/shared';
import { plural } from '../../format';
import { isSelected, type Selectable } from '../selection';
import { AgentOrb, type OrbNode } from './AgentOrb';
import { Connection, type TalkEdge } from './Connection';
import { Caption, Flights, TRAVEL } from './Flights';
import { advance, land, settle, startFlow, type Mode } from './flow';
import {
  boundsOf,
  BOX,
  boxOffset,
  HEAD,
  LABEL_AT,
  layout,
  MARGIN,
  obstacles,
  ORB,
  pathOf,
  route,
  type Place,
} from './geometry';
import { HoverCard } from './HoverCard';
import { MissionCore } from './MissionCore';
import { monograms } from './monogram';
import { StageRail } from './StageRail';
import { useGlide } from './useGlide';
import { useStill } from './useStill';
import './network.css';

interface Props extends Selectable {
  /** The events up to the current position, and what they add up to. */
  events: StoredEvent[];
  view: MissionView;
  /** All agents of the mission, also those that appear later than the current position. */
  everyone: AgentView[];
  alerts: Alert[];
  goal: string | null;
  mode: Mode;
  /** The current time, which tells arriving events from loaded history. */
  now: number;
  /** Replay speed. Movement keeps up with it. */
  pace: number;
  /** A running mission that has not sent anything for a while. */
  quiet: boolean;
  simulated: boolean;
  onSeek: (position: number) => void;
  /** The picture of each agent that has an identity, by agent id. */
  avatars: ReadonlyMap<string, string>;
  /** Pairs of agents that wrote to each other in any stored mission, or null while not asked for. */
  past: readonly { from: string; to: string; messages: number; handoffs: number }[] | null;
  onTogglePast: () => void;
  onOpenProfile: (agentId: string) => void;
}

const HANDLES: NodeHandle[] = [
  { type: 'target', position: Position.Top, x: BOX.width / 2, y: 0 },
  { type: 'source', position: Position.Bottom, x: BOX.width / 2, y: BOX.height },
];
const nodeTypes = { agent: AgentOrb };
const edgeTypes = { talk: Connection, past: PastLine };
const edgeId = (from: string, to: string) => JSON.stringify([from, to]);
/** Below this width the bar above the network keeps to the essentials. */
const NARROW = 640;
/** Below this zoom there is no room for text beside the lines. */
const FAR = 0.5;

export function Network(props: Props) {
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <ReactFlowProvider>
          <Scene {...props} />
        </ReactFlowProvider>
      </MotionConfig>
    </LazyMotion>
  );
}

function Scene(props: Props) {
  const { events, view, everyone, alerts, goal, mode, now, pace, quiet, simulated } = props;
  const { selection, onSelect, nameOf, onSeek, avatars, past, onTogglePast, onOpenProfile } = props;
  const still = useStill();

  // What just happened, worked out while rendering so that no event is ever drawn late or twice.
  const [flow, setFlow] = useState(() => startFlow(events, mode));
  if (flow.events !== events || flow.mode !== mode) setFlow(advance(flow, events, mode, now));
  const onLand = useCallback((id: string) => setFlow((current) => land(current, id)), []);
  const onFinaleShown = useCallback(() => setFlow(settle), []);

  const key = JSON.stringify(everyone.map((a) => a.id));
  // The arrangement suits the shape of the window. Steps keep it calm while the window is resized.
  const shape = useViewportStore((s) =>
    s.height > 0 ? Math.min(2.6, Math.max(0.6, Math.round((s.width / s.height) * 5) / 5)) : 1.6,
  );
  const target = useMemo(() => layout(JSON.parse(key) as string[], shape), [key, shape]);
  const glide = useGlide(target, still);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const placeOf = (id: string): Place => {
    const place = glide.get(id) ?? target.get(id)!;
    return moved[id] ? { ...place, ...moved[id] } : place;
  };
  const marks = useMemo(() => monograms(everyone), [everyone]);
  const order = useMemo(() => new Map(everyone.map((a, i) => [a.id, i])), [everyone]);

  const [hovered, setHovered] = useState<string | null>(null);
  const [spot, setSpot] = useState<number | null>(null);
  const focus = useMemo(
    () => findFocus({ hovered, spot, selection, events, view, alerts }),
    [hovered, spot, selection, events, view, alerts],
  );

  const agents = new Map(view.agents.map((a) => [a.id, a]));
  const running = view.status === 'running';
  const leads = running ? (view.stages.at(-1)?.leads ?? []) : [];
  const nodes: OrbNode[] = everyone.map(({ id, name }) => {
    const agent = agents.get(id);
    const place = placeOf(id);
    const offset = boxOffset(place.label);
    return {
      id,
      type: 'agent',
      position: { x: place.x - offset.x, y: place.y - offset.y },
      ...BOX,
      // Every agent has the same size, so React Flow does not need to measure before it draws lines.
      measured: BOX,
      handles: HANDLES,
      selected: isSelected(selection, 'agent', id),
      ariaLabel: `${name}, ${agent?.state ?? 'not seen yet'}`,
      data: {
        name,
        mark: marks.get(id)!,
        avatar: avatars.get(id) ?? null,
        role: agent?.role ?? null,
        state: agent?.state ?? 'absent',
        tool: agent?.activeTool ?? null,
        label: place.label,
        leads: leads.includes(id),
        dim: focus !== null && !focus.agents.has(id),
        sending: flow.flights.findLast((f) => f.from === id)?.id ?? null,
        receiving: flow.flights.findLast((f) => f.to === id)?.id ?? null,
      },
    };
  });

  const newest = [...view.edges].sort((a, b) => b.lastSeq - a.lastSeq).map((e) => e.id);
  const edges: TalkEdge[] = view.edges
    .filter((e) => order.has(e.from) && order.has(e.to))
    .map((e) => ({
      id: e.id,
      type: 'talk',
      source: e.from,
      target: e.to,
      ariaLabel: `${nameOf(e.from)} to ${nameOf(e.to)}, ${plural(e.messages + e.handoffs, 'message')}`,
      selected: selection?.kind === 'edge' && selection.from === e.from && selection.to === e.to,
      data: {
        count: e.messages + e.handoffs,
        title: `${nameOf(e.from)} to ${nameOf(e.to)}: ${plural(e.messages, 'message')}, ${plural(e.handoffs, 'handoff')}`,
        forward: order.get(e.from)! < order.get(e.to)!,
        fromLabel: target.get(e.from)!.label,
        toLabel: target.get(e.to)!.label,
        age: Math.min(4, newest.indexOf(e.id)),
        active: flow.flights.findLast((f) => f.from === e.from && f.to === e.to)?.kind ?? null,
        dim: focus !== null && !focus.edges.has(e.id),
      },
    }));

  // Collaboration from other missions: one quiet dashed line per pair that has no line here.
  const linked = new Set(view.edges.flatMap((e) => [edgeId(e.from, e.to), edgeId(e.to, e.from)]));
  const pastEdges: PastEdge[] = [];
  for (const pair of past ?? []) {
    const id = edgeId(pair.from, pair.to);
    if (linked.has(id) || !order.has(pair.from) || !order.has(pair.to) || pair.from === pair.to)
      continue;
    linked.add(id).add(edgeId(pair.to, pair.from));
    const back = past!.find((other) => other.from === pair.to && other.to === pair.from);
    const total = pair.messages + pair.handoffs + (back ? back.messages + back.handoffs : 0);
    pastEdges.push({
      id: `past ${id}`,
      type: 'past',
      source: pair.from,
      target: pair.to,
      selectable: false,
      focusable: false,
      data: {
        fromLabel: target.get(pair.from)!.label,
        toLabel: target.get(pair.to)!.label,
        title: `${nameOf(pair.from)} and ${nameOf(pair.to)} exchanged ${plural(total, 'message')} in other missions`,
      },
    });
  }

  const camera = useCamera(target, still);
  const zoom = useViewportStore((s) => Math.round(s.transform[2] * 20) / 20);
  const far = zoom < FAR;
  const lastFlight = flow.flights.at(-1);
  const caption = useMemo(
    () =>
      far && lastFlight
        ? { ...lastFlight, fromName: nameOf(lastFlight.from), toName: nameOf(lastFlight.to) }
        : undefined,
    [far, lastFlight, nameOf],
  );
  const hoveredAgent = hovered === null ? undefined : agents.get(hovered);

  return (
    <div
      className="scene"
      data-lively={running && !quiet}
      data-status={view.status}
      data-detail={far ? 'far' : zoom < 0.72 ? 'middle' : 'near'}
      data-narrow={camera.width < NARROW}
      style={
        {
          '--unzoom': Math.min(3, Math.max(1, 1 / zoom)).toFixed(2),
          '--travel': `${TRAVEL / pace}ms`,
          '--orb': `${ORB}px`,
          '--head': `${HEAD}px`,
          '--foot': `${BOX.height - HEAD}px`,
          '--label-at': `${LABEL_AT}px`,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        // Agents and lines can be reached with Tab. Enter opens them, like a click does.
        const element = event.target as Element;
        const id = element.getAttribute('data-id');
        if (event.key !== 'Enter' || !id) return;
        const edge = edges.find((e) => e.id === id);
        if (element.classList.contains('react-flow__node')) onSelect({ kind: 'agent', id });
        else if (edge) onSelect({ kind: 'edge', from: edge.source, to: edge.target });
      }}
    >
      <StageRail
        view={view}
        marks={marks}
        nameOf={nameOf}
        simulated={simulated}
        room={camera.width}
        narrow={camera.width < NARROW}
        onSpot={setSpot}
        onSeek={onSeek}
      >
        <button
          type="button"
          className="rail-toggle"
          aria-pressed={past !== null}
          title="Show who also worked together in other missions of this project, as dashed lines"
          onClick={onTogglePast}
        >
          Past collaboration
        </button>
        <div className="camera" role="group" aria-label="Camera">
          <button type="button" aria-label="Zoom in" onClick={() => camera.zoom(1.3)}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M8 3.5v9M3.5 8h9" />
            </svg>
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => camera.zoom(1 / 1.3)}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M3.5 8h9" />
            </svg>
          </button>
          <button type="button" aria-label="Show the whole network" onClick={camera.fit}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3" />
            </svg>
          </button>
        </div>
      </StageRail>
      <div className="sky">
        <i className="light" />
        <i className="light" />
        <ReactFlow
          nodes={nodes}
          edges={[...pastEdges, ...edges]}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={(changes) => {
            const next = changes.applyTo(nodes);
            setMoved((before) => {
              const after = { ...before };
              for (const node of next)
                if (node.dragging || before[node.id]) {
                  const offset = boxOffset(node.data.label);
                  after[node.id] = { x: node.position.x + offset.x, y: node.position.y + offset.y };
                }
              return after;
            });
          }}
          onNodeClick={(_event, node) => onSelect({ kind: 'agent', id: node.id })}
          onNodeDoubleClick={(_event, node) => onOpenProfile(node.id)}
          onEdgeClick={(_event, edge) =>
            edge.type === 'talk' && onSelect({ kind: 'edge', from: edge.source, to: edge.target })
          }
          onPaneClick={() => onSelect(null)}
          onNodeMouseEnter={(_event, node) => setHovered(node.id)}
          onNodeMouseLeave={() => setHovered(null)}
          onNodeDragStart={() => setHovered(null)}
          onMoveStart={(event) => event && camera.release()}
          nodesConnectable={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          minZoom={0.15}
          maxZoom={2}
        >
          <Background variant={BackgroundVariant.Lines} gap={48} lineWidth={1} />
          <ViewportPortal>
            <MissionCore
              view={view}
              goal={goal}
              quiet={quiet}
              finale={flow.finale}
              onFinaleShown={onFinaleShown}
            />
            <Flights
              flights={flow.flights
                .filter((f) => f.from !== f.to && order.has(f.from) && order.has(f.to))
                .map((f) => {
                  const [from, to] = [placeOf(f.from), placeOf(f.to)];
                  const forward = order.get(f.from)! < order.get(f.to)!;
                  const curve = route(from, to, forward);
                  // The answering line of a pair runs further out than the first one.
                  const answered = view.edges.some((e) => e.from === f.to && e.to === f.from);
                  const inner = forward && answered && !curve.around;
                  return {
                    ...f,
                    curve,
                    rim: inner ? route(to, from, false) : curve,
                    fromName: nameOf(f.from),
                    toName: nameOf(f.to),
                  };
                })}
              avoid={obstacles(everyone.map((a) => placeOf(a.id)))}
              pace={pace}
              previews={far ? 0 : 2}
              still={still}
              onLand={onLand}
            />
            <AnimatePresence>
              {hoveredAgent && (
                <HoverCard
                  key={hoveredAgent.id}
                  agent={hoveredAgent}
                  place={placeOf(hoveredAgent.id)}
                />
              )}
            </AnimatePresence>
          </ViewportPortal>
        </ReactFlow>
        <Caption latest={caption} />
      </div>
    </div>
  );
}

type PastEdge = Edge<{ fromLabel: Place['label']; toLabel: Place['label']; title: string }, 'past'>;

/** A pair that worked together in another mission. It never moves, and it is not a message. */
function PastLine({ source, target, data }: EdgeProps<PastEdge>) {
  const from = useInternalNode(source)?.internals.positionAbsolute;
  const to = useInternalNode(target)?.internals.positionAbsolute;
  if (!from || !to) return null;
  const [a, b] = [boxOffset(data!.fromLabel), boxOffset(data!.toLabel)];
  const curve = route({ x: from.x + a.x, y: from.y + a.y }, { x: to.x + b.x, y: to.y + b.y }, true);
  return (
    <g className="past">
      <path d={pathOf(curve)} />
      <title>{data!.title}</title>
    </g>
  );
}

/** Keeps the whole network in view until the user moves it, and moves smoothly when it does. */
function useCamera(places: Map<string, Place>, still: boolean) {
  const { setViewport, zoomTo, getZoom } = useReactFlow();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const framed = useRef<Map<string, Place> | null>(null);
  const released = useRef(false);

  const frame = useCallback(
    (duration: number) => {
      const bounds = boundsOf(places.values());
      const room = {
        x: bounds.x - MARGIN,
        y: bounds.y - MARGIN,
        width: bounds.width + 2 * MARGIN,
        height: bounds.height + 2 * MARGIN,
      };
      const view = getViewportForBounds(room, width, height, 0.15, 1.2, 0);
      void setViewport(view, { duration: still ? 0 : duration });
    },
    [places, width, height, still, setViewport],
  );
  useEffect(() => {
    if (width === 0 || height === 0) return;
    const first = framed.current === null;
    const grown = framed.current !== places;
    if (!grown && released.current) return;
    framed.current = places;
    released.current = false;
    frame(first || !grown ? 0 : 800);
  }, [frame, places, width, height]);

  return {
    width,
    release: () => {
      released.current = true;
    },
    zoom: (factor: number) => {
      released.current = true;
      void zoomTo(getZoom() * factor, { duration: still ? 0 : 260 });
    },
    fit: () => {
      released.current = false;
      frame(500);
    },
  };
}

interface FocusInput {
  hovered: string | null;
  spot: number | null;
  selection: Selectable['selection'];
  events: StoredEvent[];
  view: MissionView;
  alerts: Alert[];
}

/** The agents and lines to light up, or null when nothing is singled out. */
function findFocus({ hovered, spot, selection, events, view, alerts }: FocusInput) {
  const agents = new Set<string>();
  const edges = new Set<string>();
  const follow = (list: StoredEvent[]) => {
    for (const event of list) {
      if (event.agentId) agents.add(event.agentId);
      const direction = messageDirection(event);
      if (!direction) continue;
      agents.add(direction.to);
      edges.add(edgeId(direction.from, direction.to));
    }
  };

  if (hovered !== null) {
    agents.add(hovered);
    for (const e of view.edges)
      if (e.from === hovered || e.to === hovered) {
        agents.add(e.from).add(e.to);
        edges.add(e.id);
      }
  } else if (spot !== null && view.stages[spot]) {
    const stage = view.stages[spot];
    const end = view.stages[spot + 1]?.position ?? events.length;
    for (const id of [...stage.leads, ...stage.contributors]) agents.add(id);
    for (const event of events.slice(stage.position - 1, end)) {
      const direction = messageDirection(event);
      if (direction) edges.add(edgeId(direction.from, direction.to));
    }
  } else if (selection?.kind === 'edge') {
    agents.add(selection.from).add(selection.to);
    edges.add(edgeId(selection.from, selection.to));
  } else if (selection?.kind === 'event') {
    follow(events.filter((e) => e.eventId === selection.id));
  } else if (selection?.kind === 'alert') {
    const evidence = new Set(alerts.find((a) => a.id === selection.id)?.evidence);
    follow(events.filter((e) => evidence.has(e.eventId)));
  }
  return agents.size > 0 ? { agents, edges } : null;
}
