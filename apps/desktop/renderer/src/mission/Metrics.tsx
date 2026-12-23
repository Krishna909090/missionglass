import { onlyAgents, type MissionView } from '@missionglass/mission-model';
import { formatCount, formatDuration, NOT_REPORTED } from '../format';

const optional = (value: number | null, format: (n: number) => string) =>
  value === null ? <span className="missing">{NOT_REPORTED}</span> : format(value);
const dollars = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;

export function Metrics({ view }: { view: MissionView }) {
  return (
    <div className="metrics">
      <div className="table">
        <table>
          <thead>
            <tr>
              <th>Agent</th>
              <th>Model</th>
              <th className="num">Sent</th>
              <th className="num">Received</th>
              <th className="num">Tool calls</th>
              <th className="num">Failed calls</th>
              <th className="num">Retries</th>
              <th className="num">Time in tools</th>
              <th className="num">Tokens in</th>
              <th className="num">Tokens out</th>
              <th className="num">Cost</th>
            </tr>
          </thead>
          <tbody>
            {onlyAgents(view.agents).map((a) => (
              <tr key={a.id}>
                <td>{a.name}</td>
                <td>{a.model ?? <span className="missing">{NOT_REPORTED}</span>}</td>
                <td className="num">{formatCount(a.sent)}</td>
                <td className="num">{formatCount(a.received)}</td>
                <td className="num">{formatCount(a.toolCalls)}</td>
                <td className="num">{formatCount(a.toolFailures)}</td>
                <td className="num">{formatCount(a.retries)}</td>
                <td className="num">{optional(a.toolDurationMs, formatDuration)}</td>
                <td className="num">{optional(a.inputTokens, formatCount)}</td>
                <td className="num">{optional(a.outputTokens, formatCount)}</td>
                <td className="num">{optional(a.costUsd, dollars)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        These are sums of what the agents reported. Missionglass does not estimate tokens or prices.
        {view.costSources.length > 0 && ` Price source: ${view.costSources.join(', ')}.`}
      </p>
    </div>
  );
}
