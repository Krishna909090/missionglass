import { m } from 'motion/react';
import { useState } from 'react';
import type { AgentListing } from '@missionglass/shared';
import { ClaudeCodeWaits } from '../ClaudeCode';
import { useData } from '../data';
import { Ago, Empty, Segments, StateBadge } from '../ui';
import { AgentStudio } from './AgentStudio';
import { Avatar } from './Avatar';

type Group = 'none' | 'department' | 'team' | 'project' | 'role' | 'provider' | 'status';
type Sort = 'name' | 'active' | 'role' | 'status';
type Show = 'all' | 'running' | 'identified' | 'unidentified' | 'unseen';

export const agentName = (a: AgentListing) => a.identity?.name ?? a.seen?.reportedName ?? a.agentId;
const statusOf = (a: AgentListing) =>
  !a.seen ? 'Not seen yet' : a.seen.missionStatus === 'running' ? 'In a running mission' : 'Idle';
const GROUPS: [Group, string][] = [
  ['none', 'No grouping'],
  ['department', 'Department'],
  ['team', 'Team'],
  ['project', 'Project'],
  ['role', 'Role'],
  ['provider', 'Provider'],
  ['status', 'Status'],
];

/** Every agent of the workspace as a card: those with an identity and those only seen in events. */
export function Directory() {
  const { agents, teams, projects, project, claudeCodeHere, missions, go } = useData();
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [show, setShow] = useState<Show>('all');
  const [group, setGroup] = useState<Group>('none');
  const [sort, setSort] = useState<Sort>('name');
  const [studio, setStudio] = useState<{ agentId?: string; name?: string } | null>(null);
  if (!project) return null;

  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name ?? id;
  const teamNames = (a: AgentListing) =>
    a.teamIds.map((id) => teams.find((t) => t.id === id)?.name ?? '').filter(Boolean);
  const query = text.trim().toLowerCase();
  const inScope = agents.filter((a) => scope === 'all' || a.projectId === project.id);
  // Claude Code and its helpers come by themselves, so nobody should think they have to be created.
  const waits = claudeCodeHere && !agents.some((a) => a.projectId === project.id);
  const shown = inScope
    .filter(
      (a) =>
        (show === 'all' ||
          (show === 'running' && a.seen?.missionStatus === 'running') ||
          (show === 'identified' && a.identity) ||
          (show === 'unidentified' && !a.identity) ||
          (show === 'unseen' && !a.seen)) &&
        [
          agentName(a),
          a.agentId,
          a.identity?.role,
          a.identity?.department,
          a.identity?.provider,
          a.identity?.model,
          ...teamNames(a),
        ]
          .join('\n')
          .toLowerCase()
          .includes(query),
    )
    .sort((a, b) => {
      if (sort === 'active')
        return (b.seen?.lastEventAt ?? '').localeCompare(a.seen?.lastEventAt ?? '');
      if (sort === 'role') return (a.identity?.role ?? '~').localeCompare(b.identity?.role ?? '~');
      if (sort === 'status') return statusOf(a).localeCompare(statusOf(b));
      return agentName(a).localeCompare(agentName(b));
    });

  const keysOf = (a: AgentListing): string[] => {
    if (group === 'department') return [a.identity?.department || 'No department'];
    if (group === 'team') return teamNames(a).length ? teamNames(a) : ['No team'];
    if (group === 'project') return [projectName(a.projectId)];
    if (group === 'role') return [a.identity?.role || 'No role'];
    if (group === 'provider') return [a.identity?.provider || 'Provider not declared'];
    if (group === 'status') return [statusOf(a)];
    return [''];
  };
  const groups = new Map<string, AgentListing[]>();
  for (const a of shown)
    for (const key of keysOf(a)) groups.set(key, [...(groups.get(key) ?? []), a]);
  const sections = [...groups].sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="page wide">
      <header className="page-head">
        <div>
          <h1>Agents</h1>
          <p>
            Give each agent an identity, and see what it is doing. An identity describes an agent.
            It does not control it.
          </p>
        </div>
        {!waits && (
          <button type="button" className="primary" onClick={() => setStudio({})}>
            Create agent
          </button>
        )}
      </header>

      <div className="filters">
        <input
          type="search"
          aria-label="Search agents"
          placeholder="Search name, role, team or id"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Segments
          label="Which projects"
          value={scope}
          onChange={setScope}
          options={[
            ['project', project.name],
            ['all', 'All projects'],
          ]}
        />
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as Show)}>
          <option value="all">All agents</option>
          <option value="running">In a running mission</option>
          <option value="identified">With an identity</option>
          <option value="unidentified">Without an identity</option>
          <option value="unseen">Not seen yet</option>
        </select>
        <select
          aria-label="Group by"
          value={group}
          onChange={(e) => setGroup(e.target.value as Group)}
        >
          {GROUPS.map(([id, label]) => (
            <option key={id} value={id}>
              {id === 'none' ? label : `Group by ${label.toLowerCase()}`}
            </option>
          ))}
        </select>
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="name">Sort by name</option>
          <option value="active">Sort by last active</option>
          <option value="role">Sort by role</option>
          <option value="status">Sort by status</option>
        </select>
      </div>

      {waits && scope === 'project' ? (
        <ClaudeCodeWaits />
      ) : shown.length === 0 ? (
        <Empty title={inScope.length ? 'No agent matches' : 'No agents yet'}>
          <p>
            {inScope.length
              ? 'Try another search or filter.'
              : 'Create an identity now, or connect an agent: every agent that sends events appears here.'}
          </p>
        </Empty>
      ) : (
        sections.map(([title, members]) => (
          <section key={title} aria-label={title || 'Agents'}>
            {title && (
              <h2 className="group-title">
                {title} <span>{members.length}</span>
              </h2>
            )}
            <ul className="agent-cards">
              {members.map((a) => {
                const mission =
                  a.projectId === project.id
                    ? missions?.find((mi) => mi.id === a.seen?.missionId)
                    : undefined;
                return (
                  <m.li
                    key={`${a.projectId}/${a.agentId}`}
                    layout="position"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22 }}
                  >
                    <button
                      type="button"
                      className="agent-card"
                      data-identified={a.identity !== null}
                      onClick={() =>
                        go({ page: 'agent', projectId: a.projectId, agentId: a.agentId })
                      }
                    >
                      <Avatar
                        avatar={a.identity?.avatar}
                        name={agentName(a)}
                        size={56}
                        state={
                          a.seen?.missionStatus === 'running'
                            ? a.seen.state
                            : a.seen
                              ? 'idle'
                              : 'absent'
                        }
                      />
                      <span className="who">
                        <strong>{agentName(a)}</strong>
                        <span>
                          {a.identity ? a.identity.role || 'No role' : 'No identity yet'}
                          {a.identity?.isSample && <em className="tag">Sample</em>}
                        </span>
                      </span>
                      <dl>
                        <div>
                          <dt>Model</dt>
                          <dd>
                            {[a.identity?.provider, a.identity?.model]
                              .filter(Boolean)
                              .join(' · ') || <span className="missing">Not declared</span>}
                          </dd>
                        </div>
                        <div>
                          <dt>Status</dt>
                          <dd>
                            {a.seen ? (
                              <StateBadge state={a.seen.state} />
                            ) : (
                              <span className="missing">Not seen yet</span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>Project</dt>
                          <dd>{projectName(a.projectId)}</dd>
                        </div>
                        <div>
                          <dt>Mission</dt>
                          <dd>
                            {a.seen ? (
                              (mission?.name ?? a.seen.missionName ?? a.seen.missionId)
                            ) : (
                              <span className="missing">None</span>
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt>Last active</dt>
                          <dd>
                            {a.seen ? (
                              <Ago at={a.seen.lastEventAt} />
                            ) : (
                              <span className="missing">Never</span>
                            )}
                          </dd>
                        </div>
                      </dl>
                    </button>
                  </m.li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {studio && <AgentStudio projectId={project.id} onClose={() => setStudio(null)} />}
    </div>
  );
}
