import { useInternalNode, type Edge, type EdgeProps } from '@xyflow/react';
import { memo, useId } from 'react';
import { boxOffset, pathOf, pointAt, route, type Place } from './geometry';

/** The count sits near the receiving end. That keeps the two counts of a pair apart. */
const COUNT_AT = 0.78;

export type TalkData = {
  count: number;
  title: string;
  /** Tells the two directions of a pair apart. */
  forward: boolean;
  fromLabel: Place['label'];
  toLabel: Place['label'];
  /** 0 is the line used last. Older ones fade, which leaves a trail of the work. */
  age: number;
  active: 'message' | 'handoff' | null;
  dim: boolean;
};
export type TalkEdge = Edge<TalkData, 'talk'>;

const same = (a: EdgeProps<TalkEdge>, b: EdgeProps<TalkEdge>) =>
  a.selected === b.selected &&
  (Object.keys(a.data!) as (keyof TalkData)[]).every((key) => a.data![key] === b.data![key]);

export const Connection = memo(function Connection({
  source,
  target,
  data,
  selected,
}: EdgeProps<TalkEdge>) {
  const id = useId();
  const from = useInternalNode(source)?.internals.positionAbsolute;
  const to = useInternalNode(target)?.internals.positionAbsolute;
  if (!from || !to || source === target) return null;
  const { count, title, forward, fromLabel, toLabel, age, active, dim } = data!;
  const [a, b] = [boxOffset(fromLabel), boxOffset(toLabel)];
  const curve = route(
    { x: from.x + a.x, y: from.y + a.y },
    { x: to.x + b.x, y: to.y + b.y },
    forward,
  );
  const path = pathOf(curve);
  const countAt = pointAt(curve, COUNT_AT);
  return (
    <g className="talk" data-selected={selected} data-active={active ?? 'no'} data-dim={dim}>
      <defs>
        <linearGradient
          id={`${id}-fade`}
          gradientUnits="userSpaceOnUse"
          x1={curve.start.x}
          y1={curve.start.y}
          x2={curve.end.x}
          y2={curve.end.y}
        >
          <stop offset="0" className="fade-from" />
          <stop offset="1" className="fade-to" />
        </linearGradient>
        <marker
          id={`${id}-tip`}
          viewBox="0 0 8 8"
          refX="5"
          refY="4"
          markerWidth="5.6"
          markerHeight="5.6"
          orient="auto"
        >
          <path d="M1 0.8 L6.6 4 L1 7.2 Z" />
        </marker>
      </defs>
      <path className="hit" d={path} />
      <path className="aura" d={path} />
      <path
        className="wire"
        d={path}
        stroke={`url(#${id}-fade)`}
        style={{ opacity: Math.max(0.5, 1 - age * 0.13) }}
        markerEnd={`url(#${id}-tip)`}
      />
      <path className="current" d={path} />
      <g transform={`translate(${countAt.x} ${countAt.y})`}>
        <g key={count} className="chip">
          <rect x={-15} y={-11} width={30} height={22} rx={11} />
          <text dy="0.35em">{count > 999 ? '999+' : count}</text>
        </g>
        <title>{title}</title>
      </g>
    </g>
  );
}, same);
