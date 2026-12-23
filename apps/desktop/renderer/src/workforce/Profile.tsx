import { useEffect, useState, type ReactNode } from 'react';
import type { AgentListing, AgentProfile, MissionSummary } from '@missionglass/shared';
import { api, paths } from '../api';
import { useData, useProjectAgents } from '../data';
import {
  describeEvent,
  formatClock,
  formatCount,
  formatDuration,
  formatFull,
  median,
  missionTitle,
  NOT_REPORTED,
} from '../format';
import { Ago, CopyButton, DangerButton, Empty, ErrorText, SeverityMark, StateBadge } from '../ui';
import { AgentStudio } from './AgentStudio';
import { Avatar } from './Avatar';
import { agentName } from './Directory';

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Loose on purpose: "Anthropic Claude" and "anthropic" are the same provider. */
const differs = (declared: string, reported: string | null) =>
  Boolean(declared && reported) &&
  !plain(declared).includes(plain(reported!)) &&
  !plain(reported!).includes(plain(declared));

const Missing = ({ text = NOT_REPORTED }: { text?: string }) => (
  <span className="missing">{text}</span>
);

/** Everything about one agent: what a person wrote about it, and what its events say. */
export function Profile({ projectId, agentId }: { projectId: string; agentId: string }) {
  const { missions, alerts, teams, project, go } = useData();
  const others = useProjectAgents(projectId);
  const listing = others.get(agentId);
  const [profile, setProfile] = useState<AgentProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Loads again when the identity changes, and when the agent sends something new.
  const stamp = `${listing?.identity?.updatedAt}/${listing?.seen?.lastEventAt}/${listing?.teamIds.join()}`;
  useEffect(() => {
    let current = true;
    api.get<AgentProfile>(paths.agent(projectId, agentId)).then(
      (next) => current && (setProfile(next), setError(null)),
      (problem: Error) => current && setError(problem.message),
    );
    return () => {
      current = false;
    };
  }, [projectId, agentId, stamp]);

  if (error && !profile)
    return (
      <div className="page">
        <Empty title="This agent is not known">
          <ErrorText text={error} />
          <button type="button" onClick={() => go({ page: 'agents' })}>
            Back to agents
          </button>
        </Empty>
      </div>
    );
  if (!profile)
    return (
      <div className="page" aria-busy>
        <p>Loading the agent…</p>
      </div>
    );

  const { identity, seen, history } = profile;
  const name = agentName(profile);
  const nameOf = (id: string) => {
    const other = others.get(id);
    return other ? agentName(other) : id;
  };
  const missionOf = (id: string): MissionSummary | undefined =>
    missions?.find((mi) => mi.id === id);
  const peer = (id: string) => {
    const other: AgentListing | undefined = others.get(id);
    return (
      <button
        type="button"
        className="link person"
        onClick={() => go({ page: 'agent', projectId, agentId: id })}
      >
        <Avatar avatar={other?.identity?.avatar} name={nameOf(id)} size={22} />
        {nameOf(id)}
      </button>
    );
  };
  const mine = alerts.filter((a) => a.projectId === projectId && a.agentId === agentId);
  const myTeams = teams.filter((t) => profile.teamIds.includes(t.id));
  const records = history?.missions ?? [];
  const ended = records.map((r) => missionOf(r.missionId)?.status).filter(Boolean);
  const declaredTools = identity?.allowedTools ?? [];
  const reported = history?.reported;
  const facts: [string, string, string | null | undefined][] = [
    ['Name', identity?.name ?? '', reported?.name],
    ['Role', identity?.role ?? '', reported?.role],
    ['Provider', identity?.provider ?? '', reported?.provider],
    ['Model', identity?.model ?? '', reported?.model],
    ['Framework', identity?.framework ?? '', reported?.framework],
  ];
  const groups: [string, string, (p: NonNullable<typeof history>['peers'][number]) => number][] = [
    ['Communicates with', 'Messages in either direction', (p) => p.sent + p.received],
    ['Receives work from', 'Handoffs it was given', (p) => p.handoffsReceived],
    ['Delegates to', 'Handoffs it gave', (p) => p.handoffsGiven],
    ['Depends on', 'Agents that answered its messages', (p) => p.answers],
  ];

  return (
    <div className="page wide profile">
      <button type="button" className="link" onClick={() => go({ page: 'agents' })}>
        Agents
      </button>
      <header className="profile-head">
        <Avatar
          avatar={identity?.avatar}
          name={name}
          size={96}
          state={seen?.missionStatus === 'running' ? seen.state : seen ? 'idle' : 'absent'}
        />
        <div>
          <h1>
            {name}
            {identity?.isSample && <em className="tag">Sample</em>}
          </h1>
          <p>{identity?.role || (identity ? 'No role' : 'No identity yet')}</p>
          <p className="id">
            <code>{agentId}</code>
            <CopyButton text={agentId} label="Copy id" />
            <span>{project?.name}</span>
            {myTeams.map((t) => (
              <button
                key={t.id}
                type="button"
                className="tag"
                onClick={() => go({ page: 'teams' })}
              >
                {t.name}
              </button>
            ))}
          </p>
        </div>
        <div className="actions">
          {identity ? (
            <>
              <button type="button" onClick={() => setEditing(true)}>
                Edit identity
              </button>
              <DangerButton
                label="Delete identity"
                title={`Delete the identity of ${identity.name}?`}
                explanation="This removes the name, avatar and description, and takes the agent out of its teams. Recorded events stay."
                action={async () => {
                  await api.request('DELETE', paths.agent(projectId, agentId));
                  go({ page: 'agents' });
                }}
              />
            </>
          ) : (
            <button type="button" className="primary" onClick={() => setEditing(true)}>
              Give it an identity
            </button>
          )}
        </div>
      </header>

      <div className="profile-grid">
        <Panel
          title="Identity"
          note="Written by a person. It describes the agent and enforces nothing."
        >
          {identity ? (
            <>
              {identity.description && <p>{identity.description}</p>}
              <Facts
                items={[
                  ['Department', identity.department],
                  ['Communication', identity.communicationStyle],
                  ['Expected behaviour', identity.expectedBehaviour],
                ]}
              />
              <Chips label="Personality" values={identity.personality} />
              <Chips label="Mission types" values={identity.missionTypes} />
            </>
          ) : (
            <p className="hint">
              This agent sent events but nobody described it yet. Give it a name, an avatar and a
              role, and it appears with them everywhere.
            </p>
          )}
        </Panel>

        <Panel
          title="Responsibilities"
          note="What it is expected to do, and what it should not do."
        >
          {identity && identity.responsibilities.length + identity.restrictions.length > 0 ? (
            <div className="two">
              <List title="Expected to" values={identity.responsibilities} />
              <List title="Should not" values={identity.restrictions} tone="warn" />
            </div>
          ) : (
            <Missing text="Nothing written yet" />
          )}
        </Panel>

        <Panel
          title="Configuration"
          note="Left: what was declared here. Right: what the runtime reported in its events. Missionglass sets neither."
        >
          <table className="compare">
            <thead>
              <tr>
                <th />
                <th>Declared here</th>
                <th>Reported by the runtime</th>
              </tr>
            </thead>
            <tbody>
              {facts.map(([label, declared, said]) => (
                <tr key={label}>
                  <th>{label}</th>
                  <td>{declared || <Missing text="Not declared" />}</td>
                  <td>
                    {said ?? <Missing />}
                    {/* A name and a role are meant to be chosen freely. The rest should match. */}
                    {!['Name', 'Role'].includes(label) && differs(declared, said ?? null) && (
                      <em className="tag warn">Differs</em>
                    )}
                  </td>
                </tr>
              ))}
              <tr>
                <th>Runtime</th>
                <td>{identity?.runtime || <Missing text="Not declared" />}</td>
                <td>
                  <Missing text="Events do not carry this" />
                </td>
              </tr>
              <tr>
                <th>Instructions</th>
                <td>{identity?.instructionsRef || <Missing text="Not declared" />}</td>
                <td>
                  <Missing text="Never read by Missionglass" />
                </td>
              </tr>
            </tbody>
          </table>
          <h3>Tools</h3>
          <Chips label="May use" values={declaredTools} empty="No list declared" />
          {history && history.tools.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Used in events</th>
                  <th className="num">Calls</th>
                  <th className="num">Failed</th>
                  <th className="num">Time</th>
                </tr>
              </thead>
              <tbody>
                {history.tools.map((tool) => (
                  <tr key={tool.name}>
                    <td>
                      <code>{tool.name}</code>
                      {declaredTools.length > 0 && !declaredTools.includes(tool.name) && (
                        <em className="tag warn">Not on the declared list</em>
                      )}
                    </td>
                    <td className="num">{formatCount(tool.calls)}</td>
                    <td className="num">{tool.failures || '–'}</td>
                    <td className="num">
                      {tool.durationMs === null ? <Missing /> : formatDuration(tool.durationMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="hint">No tool call was recorded.</p>
          )}
        </Panel>

        <Panel title="Activity" note="The last things this agent reported.">
          {history && seen ? (
            <>
              <Facts
                items={[
                  ['Status', <StateBadge key="s" state={history.state} />],
                  [
                    'Mission',
                    <button
                      key="m"
                      type="button"
                      className="link"
                      onClick={() =>
                        go({ page: 'mission', projectId, missionId: history.lastMissionId })
                      }
                    >
                      {missionOf(history.lastMissionId)
                        ? missionTitle(missionOf(history.lastMissionId)!)
                        : history.lastMissionId}
                    </button>,
                  ],
                  ['Running tool', history.activeTool && <code key="t">{history.activeTool}</code>],
                  ['Last event', <Ago key="a" at={history.lastSeenAt} />],
                ]}
                showMissing
              />
              <ul className="rows compact">
                {history.recent
                  .slice()
                  .reverse()
                  .map((event) => (
                    <li key={event.eventId}>
                      <time dateTime={event.occurredAt} title={formatFull(event.occurredAt)}>
                        {formatClock(event.occurredAt)}
                      </time>
                      <span className="grow">{describeEvent(event, nameOf)}</span>
                    </li>
                  ))}
              </ul>
            </>
          ) : (
            <Missing text={seen ? 'It was written to, but sent no event itself' : 'Not seen yet'} />
          )}
        </Panel>

        <Panel
          title="Collaboration"
          note="Counted from recorded messages and handoffs, over all stored missions."
        >
          {history && history.peers.length > 0 ? (
            <>
              <div className="relations">
                {groups.map(([title, meaning, count]) => {
                  const members = history.peers.filter((p) => count(p) > 0);
                  return (
                    <div key={title}>
                      <h3 title={meaning}>{title}</h3>
                      {members.length === 0 ? (
                        <Missing text="Nobody so far" />
                      ) : (
                        <ul>
                          {members.map((p) => (
                            <li key={p.agentId}>
                              {peer(p.agentId)} <span className="count-of">{count(p)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="hint">
                "Depends on" counts the times another agent wrote back after this one had written to
                it.
              </p>
            </>
          ) : (
            <Missing text="No message or handoff recorded" />
          )}
        </Panel>

        <Panel
          title="Performance"
          note="Sums of what the agent reported. Nothing is estimated."
          wide
        >
          {history ? (
            <dl className="stats small">
              <Stat label="Missions" value={formatCount(records.length)} />
              <Stat
                label="Of those completed"
                value={formatCount(ended.filter((s) => s === 'completed').length)}
              />
              <Stat
                label="Of those failed"
                value={formatCount(ended.filter((s) => s === 'failed').length)}
              />
              <Stat label="Own failures" value={formatCount(history.totals.failures)} />
              <Stat
                label="Typical time in a mission"
                value={formatDuration(median(records.map((r) => r.spanMs)) ?? 0)}
              />
              <Stat
                label="Tool calls"
                value={`${formatCount(history.totals.toolCalls)}${history.totals.toolFailures ? `, ${formatCount(history.totals.toolFailures)} failed` : ''}`}
              />
              <Stat
                label="Tokens in / out"
                value={
                  history.totals.inputTokens === null && history.totals.outputTokens === null
                    ? null
                    : `${formatCount(history.totals.inputTokens ?? 0)} / ${formatCount(history.totals.outputTokens ?? 0)}`
                }
              />
              <Stat
                label="Cost"
                value={
                  history.totals.costUsd === null
                    ? null
                    : `$${history.totals.costUsd.toFixed(4)} (${history.totals.costSources.join(', ')})`
                }
              />
            </dl>
          ) : (
            <Missing text="No events, so nothing to measure" />
          )}
          {!profile.historyComplete && (
            <p className="notice">
              This agent has more events than a profile reads. The oldest are left out of these
              numbers.
            </p>
          )}
        </Panel>

        <Panel title="History" note="Missions, errors and alerts that involve this agent." wide>
          {records.length > 0 ? (
            <div className="table">
              <table>
                <thead>
                  <tr>
                    <th>Mission</th>
                    <th>Mission ended</th>
                    <th>Its last state</th>
                    <th className="num">Time</th>
                    <th className="num">Sent</th>
                    <th className="num">Received</th>
                    <th className="num">Tool calls</th>
                    <th className="num">Errors</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((r) => {
                    const mission = missionOf(r.missionId);
                    return (
                      <tr key={r.missionId}>
                        <td>
                          <button
                            type="button"
                            className="link"
                            onClick={() =>
                              go({ page: 'mission', projectId, missionId: r.missionId })
                            }
                          >
                            {mission ? missionTitle(mission) : r.missionId}
                          </button>
                        </td>
                        <td>
                          {mission ? (
                            <StateBadge state={mission.status} />
                          ) : (
                            <Missing text="Unknown" />
                          )}
                        </td>
                        <td>
                          <StateBadge state={r.state} />
                        </td>
                        <td className="num">{formatDuration(r.spanMs)}</td>
                        <td className="num">{formatCount(r.sent + r.handoffsGiven)}</td>
                        <td className="num">{formatCount(r.received + r.handoffsReceived)}</td>
                        <td className="num">{formatCount(r.toolCalls)}</td>
                        <td className="num">{r.errors || '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Missing text="No mission recorded" />
          )}
          <div className="two">
            <div>
              <h3>Errors</h3>
              {history && history.errors.length > 0 ? (
                <ul className="rows compact">
                  {history.errors.map((e) => (
                    <li key={e.eventId}>
                      <time dateTime={e.at} title={formatFull(e.at)}>
                        {formatClock(e.at)}
                      </time>
                      <span className="grow error">
                        {e.toolName && <code>{e.toolName}</code>} {e.text}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Missing text="None recorded" />
              )}
            </div>
            <div>
              <h3>Alerts and review notes</h3>
              {mine.length > 0 ? (
                <ul className="rows compact">
                  {mine.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        onClick={() =>
                          go({ page: 'mission', projectId, missionId: a.missionId, alertId: a.id })
                        }
                      >
                        <SeverityMark severity={a.severity} />
                        <span className="grow">
                          {a.title}
                          <small>
                            {a.status}
                            {a.note && `: ${a.note}`}
                          </small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <Missing text="None" />
              )}
            </div>
          </div>
        </Panel>
      </div>

      {editing && (
        <AgentStudio
          projectId={projectId}
          {...(identity
            ? { existing: identity }
            : {
                prefill: {
                  agentId,
                  name: reported?.name && reported.name !== agentId ? reported.name : '',
                  role: reported?.role ?? '',
                  provider: reported?.provider ?? '',
                  model: reported?.model ?? '',
                  framework: reported?.framework ?? '',
                },
              })}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}

function Panel({
  title,
  note,
  wide = false,
  children,
}: {
  title: string;
  note: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="panel" data-wide={wide} aria-label={title}>
      <h2>{title}</h2>
      <p className="hint">{note}</p>
      {children}
    </section>
  );
}

function Facts({
  items,
  showMissing = false,
}: {
  items: [string, ReactNode][];
  showMissing?: boolean;
}) {
  const shown = items.filter(([, value]) => showMissing || Boolean(value));
  if (shown.length === 0) return null;
  return (
    <dl className="facts">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || <Missing />}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chips({ label, values, empty }: { label: string; values: string[]; empty?: string }) {
  if (values.length === 0 && !empty) return null;
  return (
    <div className="chip-line">
      <span>{label}</span>
      {values.length === 0 ? (
        <Missing text={empty!} />
      ) : (
        <ul className="chips quiet">
          {values.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function List({ title, values, tone }: { title: string; values: string[]; tone?: 'warn' }) {
  return (
    <div>
      <h3>{title}</h3>
      {values.length === 0 ? (
        <Missing text="Nothing written" />
      ) : (
        <ul className="bullets" data-tone={tone}>
          {values.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? <Missing />}</dd>
    </div>
  );
}
