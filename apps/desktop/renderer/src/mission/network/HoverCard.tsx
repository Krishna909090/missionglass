import { m } from 'motion/react';
import type { AgentView } from '@agentradar/mission-model';
import { formatCount } from '../../format';
import { Ago, StateBadge } from '../../ui';
import { ORB, type Place } from './geometry';

/** What an agent reported, without opening its panel. Missing values are left out, not guessed. */
export function HoverCard({ agent, place }: { agent: AgentView; place: Place }) {
  const left = place.x > 0;
  const tokens =
    agent.inputTokens === null && agent.outputTokens === null
      ? null
      : formatCount((agent.inputTokens ?? 0) + (agent.outputTokens ?? 0));
  const facts: [string, string | null][] = [
    ['Messages', `${formatCount(agent.sent)} sent, ${formatCount(agent.received)} received`],
    [
      'Tool calls',
      agent.toolCalls === 0
        ? null
        : `${formatCount(agent.toolCalls)}${agent.toolFailures > 0 ? `, ${formatCount(agent.toolFailures)} failed` : ''}`,
    ],
    ['Running', agent.activeTool],
    ['Model', agent.model],
    ['Tokens', tokens],
    ['Last error', agent.lastError],
  ];
  return (
    <m.div
      className="hover-card"
      data-side={left ? 'left' : 'right'}
      style={{ left: place.x + (left ? -1 : 1) * (ORB + 26), top: place.y }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, delay: 0.12 }}
      aria-hidden
    >
      <header>
        <strong>{agent.name}</strong>
        <StateBadge state={agent.state} />
      </header>
      {agent.role && <p>{agent.role}</p>}
      {agent.responsibility && <p>{agent.responsibility}</p>}
      <dl>
        {facts.map(
          ([label, value]) =>
            value !== null && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
        <div>
          <dt>Last event</dt>
          <dd>
            <Ago at={agent.lastSeenAt} />
          </dd>
        </div>
      </dl>
    </m.div>
  );
}
