import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { AnimatePresence, m } from 'motion/react';
import { memo } from 'react';
import type { AgentState } from '@agentradar/event-protocol/core';
import { STATE_LABELS } from '../../ui';
import type { Place } from './geometry';

/** Plain values only, so an agent that did not change is not drawn again. */
export type OrbData = {
  name: string;
  mark: string;
  /** The address of the picture of its identity, if it has one. */
  avatar: string | null;
  role: string | null;
  state: AgentState | 'absent';
  tool: string | null;
  label: Place['label'];
  leads: boolean;
  dim: boolean;
  /** The latest message this agent is sending or getting right now. */
  sending: string | null;
  receiving: string | null;
};
export type OrbNode = Node<OrbData, 'agent'>;

const same = (a: NodeProps<OrbNode>, b: NodeProps<OrbNode>) =>
  a.selected === b.selected &&
  (Object.keys(a.data) as (keyof OrbData)[]).every((key) => a.data[key] === b.data[key]);

export const AgentOrb = memo(function AgentOrb({ data, selected }: NodeProps<OrbNode>) {
  const { name, mark, avatar, role, state, tool, label, leads, dim, sending, receiving } = data;
  return (
    <m.div
      className="agent-node"
      data-state={state}
      data-label={label}
      data-leads={leads}
      data-dim={dim}
      data-selected={selected}
      initial={{ opacity: 0, scale: 0.7 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 190, damping: 22 }}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <div className="orb">
        <i className="halo" />
        <i className="motes" />
        <i className="sweep" />
        <i className="ring" />
        <span className="glass" data-pictured={avatar !== null}>
          {avatar ? <img src={avatar} alt="" draggable={false} /> : mark}
        </span>
        {(state === 'completed' || state === 'failed' || state === 'paused') && (
          <i className="seal">
            <svg viewBox="0 0 12 12" aria-hidden>
              <path
                d={
                  state === 'completed'
                    ? 'M2.6 6.4 5 8.7 9.5 3.8'
                    : state === 'failed'
                      ? 'M6 2.6v4.2M6 9.3v.1'
                      : 'M4.3 3.4v5.2M7.7 3.4v5.2'
                }
              />
            </svg>
          </i>
        )}
        {sending && <i key={sending} className="flash" data-kind="send" />}
        {receiving && <i key={`to-${receiving}`} className="flash" data-kind="receive" />}
      </div>
      <div className="plate">
        <strong title={name}>{name}</strong>
        <span className="role">{role ?? (state === 'absent' ? '' : 'Role not reported')}</span>
        <AnimatePresence mode="wait" initial={false}>
          <m.span
            key={state}
            className="line"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
          >
            {state === 'absent' ? 'Not seen yet' : STATE_LABELS[state]}
            {tool && <code>{tool}</code>}
          </m.span>
        </AnimatePresence>
      </div>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </m.div>
  );
}, same);
