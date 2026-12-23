import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useInternalNode,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeHandle,
  type NodeProps,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentView, EdgeView, MissionView } from '@agentradar/mission-model';
import { plural } from '../format';
import { StateBadge } from '../ui';
import { isSelected, type Selectable } from './selection';

const WIDTH = 196;
const HEIGHT = 92;
const HANDLES: NodeHandle[] = [
  { type: 'target', position: Position.Top, x: WIDTH / 2, y: 0 },
  { type: 'source', position: Position.Bottom, x: WIDTH / 2, y: HEIGHT },
];
type AgentNode = Node<{ agent: AgentView | null; name: string }, 'agent'>;
type TalkEdge = Edge<{ edge: EdgeView }, 'talk'>;

/** Agents keep their place on an ellipse in the order they appeared, so the picture stays stable. */
function placeAgents(agents: AgentView[]): Map<string, { x: number; y: number }> {
  const n = agents.length;
  const radiusX = n <= 1 ? 0 : Math.max(250, (n * (WIDTH + 70)) / Math.PI / 1.5);
  const radiusY = n <= 2 ? 0 : Math.max(165, (n * (HEIGHT + 70)) / Math.PI / 1.5);
  return new Map(
    agents.map((agent, i) => {
      const angle = Math.PI + (i / n) * 2 * Math.PI;
      return [agent.id, { x: radiusX * Math.cos(angle), y: radiusY * Math.sin(angle) }];
    }),
  );
}

export function Network({
  view,
  everyone,
  selection,
  onSelect,
}: { view: MissionView; everyone: AgentView[] } & Selectable) {
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const places = useMemo(() => placeAgents(everyone), [everyone]);
  const current = new Map(view.agents.map((a) => [a.id, a]));

  const nodes: AgentNode[] = everyone.map((agent) => ({
    id: agent.id,
    type: 'agent',
    position: moved[agent.id] ?? places.get(agent.id)!,
    width: WIDTH,
    height: HEIGHT,
    // Every card has the same size, so React Flow does not need to measure before it draws lines.
    measured: { width: WIDTH, height: HEIGHT },
    handles: HANDLES,
    selected: isSelected(selection, 'agent', agent.id),
    data: { agent: current.get(agent.id) ?? null, name: agent.name },
    ariaLabel: `${agent.name}, ${current.get(agent.id)?.state ?? 'not seen yet'}`,
  }));
  const edges: TalkEdge[] = view.edges.map((edge) => ({
    id: edge.id,
    type: 'talk',
    source: edge.from,
    target: edge.to,
    selected:
      selection?.kind === 'edge' && selection.from === edge.from && selection.to === edge.to,
    data: { edge },
  }));

  return (
    <ReactFlow
      // A new agent changes the layout, so the camera has to fit again.
      key={everyone.length}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={(changes) => {
        const next = changes.applyTo(nodes);
        setMoved((before) => {
          const after = { ...before };
          for (const node of next)
            if (node.dragging || before[node.id]) after[node.id] = node.position;
          return after;
        });
      }}
      onNodeClick={(_event, node) => onSelect({ kind: 'agent', id: node.id })}
      onEdgeClick={(_event, edge) => onSelect({ kind: 'edge', from: edge.source, to: edge.target })}
      onPaneClick={() => onSelect(null)}
      nodesConnectable={false}
      deleteKeyCode={null}
      minZoom={0.2}
      maxZoom={1.75}
      fitView
      fitViewOptions={{ padding: 0.18, maxZoom: 1.1 }}
    >
      <Background gap={28} size={1} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

function AgentCard({ data, selected }: NodeProps<AgentNode>) {
  const { agent, name } = data;
  return (
    <div className="agent-node" data-selected={selected} data-state={agent?.state ?? 'absent'}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <strong title={name}>{name}</strong>
      <span className="role">{agent?.role ?? (agent ? 'Role not reported' : 'Not seen yet')}</span>
      {agent && (
        <span className="line">
          <StateBadge state={agent.state} />
          <span>{plural(agent.sent, 'sent', 'sent')}</span>
        </span>
      )}
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

type Point = { x: number; y: number };

/** Where a line from the middle of a card towards `to` leaves the card. */
function border(center: Point, to: Point, gap: number): Point {
  const dx = to.x - center.x;
  const dy = to.y - center.y;
  const scale = Math.min(
    (WIDTH / 2 + gap) / Math.max(Math.abs(dx), 0.001),
    (HEIGHT / 2 + gap) / Math.max(Math.abs(dy), 0.001),
  );
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

function Talk({ source, target, data, selected }: EdgeProps<TalkEdge>) {
  const from = useInternalNode(source)?.internals.positionAbsolute;
  const to = useInternalNode(target)?.internals.positionAbsolute;
  const pulse = useRef<SVGCircleElement>(null);
  const seq = data!.edge.lastSeq;
  const seen = useRef(seq);

  let path = '';
  let label: Point = { x: 0, y: 0 };
  if (from && to && source !== target) {
    const a = { x: from.x + WIDTH / 2, y: from.y + HEIGHT / 2 };
    const b = { x: to.x + WIDTH / 2, y: to.y + HEIGHT / 2 };
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Bending to the sender's left keeps the two directions of a pair apart.
    const bend = Math.min(56, length * 0.16);
    const middle = {
      x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend,
      y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend,
    };
    const start = border(a, middle, 2);
    const end = border(b, middle, 7);
    path = `M ${start.x} ${start.y} Q ${middle.x} ${middle.y} ${end.x} ${end.y}`;
    label = {
      x: start.x / 4 + middle.x / 2 + end.x / 4,
      y: start.y / 4 + middle.y / 2 + end.y / 4,
    };
  }

  // One dot travels the line for each newly shown message, and only then.
  useEffect(() => {
    if (seq <= seen.current) {
      seen.current = seq;
      return;
    }
    seen.current = seq;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    pulse.current?.animate(
      [
        { offsetDistance: '0%', opacity: 1 },
        { offsetDistance: '100%', opacity: 1 },
      ],
      { duration: 650, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
    );
  }, [seq]);

  if (!path) return null;
  const { messages, handoffs } = data!.edge;
  return (
    <g className="talk" data-selected={selected}>
      <defs>
        <marker
          id={`arrow-${seq}`}
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0 L8 4 L0 8 Z" />
        </marker>
      </defs>
      <path className="hit" d={path} />
      <path className="wire" d={path} markerEnd={`url(#arrow-${seq})`} />
      <circle ref={pulse} r={5} style={{ offsetPath: `path("${path}")` }} />
      <g transform={`translate(${label.x} ${label.y})`}>
        <rect x={-15} y={-10} width={30} height={20} rx={10} />
        <text dy="0.35em">{messages + handoffs}</text>
        <title>{`${plural(messages, 'message')}, ${plural(handoffs, 'handoff')}`}</title>
      </g>
    </g>
  );
}

const nodeTypes = { agent: AgentCard };
const edgeTypes = { talk: Talk };
