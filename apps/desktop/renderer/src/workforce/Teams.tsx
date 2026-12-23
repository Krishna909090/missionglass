import { m } from 'motion/react';
import { useEffect, useState } from 'react';
import {
  AVATAR_COLORS,
  createTeamSchema,
  type CollaborationPair,
  type CreateTeam,
  type Team,
} from '@missionglass/shared';
import { api, paths } from '../api';
import { useData } from '../data';
import { plural } from '../format';
import { DangerButton, Dialog, Empty, ErrorText, useAction } from '../ui';
import { Avatar } from './Avatar';
import { AVATAR_HEX } from './avatars';
import { agentName } from './Directory';
import { Field, ListField, plainProblem } from './fields';

const memberKey = (member: { projectId: string; agentId: string }) =>
  `${member.projectId}\n${member.agentId}`;

/** Teams group agents. A team describes who works together: it does not route or start work. */
export function Teams() {
  const { teams, project } = useData();
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  return (
    <div className="page wide">
      <header className="page-head">
        <div>
          <h1>Teams</h1>
          <p>
            Group the agents that work together. A team can span projects, and a recorded mission
            can be labelled with the team that was responsible for it.
          </p>
        </div>
        <button type="button" className="primary" onClick={() => setEditing('new')}>
          Create team
        </button>
      </header>
      {teams.length === 0 ? (
        <Empty title="No teams yet">
          <p>Create a team and add agents that have an identity.</p>
        </Empty>
      ) : (
        <ul className="team-cards">
          {teams.map((team) => (
            <m.li
              key={team.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
            >
              <TeamCard team={team} onEdit={() => setEditing(team)} />
            </m.li>
          ))}
        </ul>
      )}
      {editing && (
        <TeamDialog
          {...(editing !== 'new' && { existing: editing })}
          defaultProject={project?.id}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function TeamCard({ team, onEdit }: { team: Team; onEdit: () => void }) {
  const { agents, projects, go } = useData();
  const [pairs, setPairs] = useState<(CollaborationPair & { projectId: string })[] | null>(null);
  const [open, setOpen] = useState(false);
  const members = team.members.map(
    (member) => agents.find((a) => memberKey(a) === memberKey(member)) ?? null,
  );
  const projectName = (id: string) => projects?.find((p) => p.id === id)?.name ?? id;
  const projectIds = team.projectIds.join('\n');
  useEffect(() => {
    if (!open) return;
    let current = true;
    void Promise.all(
      projectIds
        .split('\n')
        .filter(Boolean)
        .map(async (projectId) =>
          (await api.get<CollaborationPair[]>(`${paths.project(projectId)}/collaboration`)).map(
            (pair) => ({ ...pair, projectId }),
          ),
        ),
    ).then(
      (all) => current && setPairs(all.flat()),
      () => current && setPairs([]),
    );
    return () => {
      current = false;
    };
  }, [open, projectIds]);
  const inTeam = new Set(team.members.map(memberKey));
  const within = pairs?.filter(
    (pair) =>
      inTeam.has(memberKey({ projectId: pair.projectId, agentId: pair.from })) &&
      inTeam.has(memberKey({ projectId: pair.projectId, agentId: pair.to })),
  );
  const nameIn = (projectId: string, agentId: string) => {
    const agent = agents.find((a) => a.projectId === projectId && a.agentId === agentId);
    return agent ? agentName(agent) : agentId;
  };

  return (
    <article
      className="team-card"
      style={{ '--team': AVATAR_HEX[team.color] } as React.CSSProperties}
    >
      <header>
        <div>
          <h2>
            {team.name}
            {team.isSample && <em className="tag">Sample</em>}
          </h2>
          <p>
            {[team.department, plural(team.members.length, 'agent')].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="small" onClick={onEdit}>
            Edit
          </button>
          <DangerButton
            label="Delete"
            title={`Delete the team ${team.name}?`}
            explanation="The agents keep their identities. Missions lose the label of this team."
            action={() => api.request('DELETE', paths.team(team.id))}
          />
        </div>
      </header>
      {team.description && <p>{team.description}</p>}
      <ul className="members">
        {members.map((agent, i) =>
          agent ? (
            <li key={memberKey(agent)}>
              <button
                type="button"
                onClick={() =>
                  go({ page: 'agent', projectId: agent.projectId, agentId: agent.agentId })
                }
              >
                <Avatar
                  avatar={agent.identity?.avatar}
                  name={agentName(agent)}
                  size={36}
                  state={agent.seen?.missionStatus === 'running' ? agent.seen.state : undefined}
                />
                <span>
                  <strong>{agentName(agent)}</strong>
                  <small>{agent.identity?.role || 'No role'}</small>
                </span>
              </button>
            </li>
          ) : (
            <li key={i} className="missing">
              Unknown agent
            </li>
          ),
        )}
        {members.length === 0 && <li className="missing">No agents yet</li>}
      </ul>
      <dl className="facts">
        <div>
          <dt>Projects</dt>
          <dd>
            {team.projectIds.length ? (
              team.projectIds.map(projectName).join(', ')
            ) : (
              <span className="missing">None</span>
            )}
          </dd>
        </div>
        {team.responsibilities.length > 0 && (
          <div>
            <dt>Responsible for</dt>
            <dd>{team.responsibilities.join(' · ')}</dd>
          </div>
        )}
        {team.missionTypes.length > 0 && (
          <div>
            <dt>Mission types</dt>
            <dd>{team.missionTypes.join(' · ')}</dd>
          </div>
        )}
        <div>
          <dt>Missions</dt>
          <dd>
            {team.missions.length === 0 ? (
              <span className="missing">None assigned. Assign one on its mission page.</span>
            ) : (
              team.missions.map((mission) => (
                <button
                  key={`${mission.projectId}/${mission.missionId}`}
                  type="button"
                  className="link"
                  onClick={() => go({ page: 'mission', ...mission })}
                >
                  {mission.missionId}
                </button>
              ))
            )}
          </dd>
        </div>
      </dl>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>Collaboration inside the team</summary>
        {!within ? (
          <p className="hint">Loading…</p>
        ) : within.length === 0 ? (
          <p className="hint">No message or handoff between its members has been recorded.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>From</th>
                <th>To</th>
                <th className="num">Messages</th>
                <th className="num">Handoffs</th>
                <th className="num">Missions</th>
              </tr>
            </thead>
            <tbody>
              {within
                .sort((a, b) => b.messages + b.handoffs - (a.messages + a.handoffs))
                .map((pair) => (
                  <tr key={`${pair.projectId}/${pair.from}/${pair.to}`}>
                    <td>{nameIn(pair.projectId, pair.from)}</td>
                    <td>{nameIn(pair.projectId, pair.to)}</td>
                    <td className="num">{pair.messages}</td>
                    <td className="num">{pair.handoffs}</td>
                    <td className="num">{pair.missions}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </details>
    </article>
  );
}

type Draft = Required<CreateTeam>;

function TeamDialog({
  existing,
  defaultProject,
  onClose,
}: {
  existing?: Team;
  defaultProject: string | undefined;
  onClose: () => void;
}) {
  const { agents, projects } = useData();
  const { run, busy, error } = useAction();
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<Draft>(() =>
    existing
      ? {
          name: existing.name,
          department: existing.department,
          description: existing.description,
          responsibilities: existing.responsibilities,
          missionTypes: existing.missionTypes,
          color: existing.color,
          projectIds: existing.projectIds,
          members: existing.members,
        }
      : {
          name: '',
          department: '',
          description: '',
          responsibilities: [],
          missionTypes: [],
          color: 'teal',
          projectIds: defaultProject ? [defaultProject] : [],
          members: [],
        },
  );
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const checked = createTeamSchema.safeParse(draft);
  const problems = new Map<string, string>();
  if (!checked.success)
    for (const issue of checked.error.issues)
      if (!problems.has(String(issue.path[0])))
        problems.set(String(issue.path[0]), plainProblem(issue.message));
  const problem = (field: keyof Draft) => (tried ? problems.get(field) : undefined);
  const chosen = new Set(draft.members.map(memberKey));
  const candidates = agents.filter((a) => a.identity && draft.projectIds.includes(a.projectId));
  const toggleProject = (id: string, on: boolean) =>
    setDraft((current) => ({
      ...current,
      projectIds: on ? [...current.projectIds, id] : current.projectIds.filter((p) => p !== id),
      // An agent cannot stay in the team when its project leaves it.
      members: on ? current.members : current.members.filter((member) => member.projectId !== id),
    }));

  return (
    <Dialog title={existing ? `Edit ${existing.name}` : 'Create team'} onClose={onClose} wide>
      <form
        className="team-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (problems.size > 0) return;
          void run(async () => {
            await api.request(
              existing ? 'PATCH' : 'POST',
              existing ? paths.team(existing.id) : '/api/teams',
              draft,
            );
            onClose();
          });
        }}
      >
        <div className="grid">
          <Field label="Name" error={problem('name')}>
            <input
              autoFocus
              maxLength={80}
              value={draft.name}
              placeholder="Software Development"
              onChange={(event) => set('name', event.target.value)}
            />
          </Field>
          <Field label="Department" error={problem('department')}>
            <input
              maxLength={80}
              value={draft.department}
              onChange={(event) => set('department', event.target.value)}
            />
          </Field>
        </div>
        <div className="field">
          Colour
          <div className="swatches" role="group" aria-label="Colour">
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={color}
                title={color}
                aria-pressed={draft.color === color}
                style={{ background: AVATAR_HEX[color] }}
                onClick={() => set('color', color)}
              />
            ))}
          </div>
        </div>
        <Field label="Description" error={problem('description')}>
          <textarea
            rows={2}
            maxLength={1000}
            value={draft.description}
            onChange={(event) => set('description', event.target.value)}
          />
        </Field>
        <div className="grid">
          <ListField
            label="Responsibilities"
            error={problem('responsibilities')}
            values={draft.responsibilities}
            placeholder="Ship changes to the shop"
            onChange={(values) => set('responsibilities', values)}
          />
          <ListField
            label="Mission types it takes"
            error={problem('missionTypes')}
            values={draft.missionTypes}
            placeholder="Feature work"
            hint="A label for people. Missionglass does not route missions."
            onChange={(values) => set('missionTypes', values)}
          />
        </div>
        <fieldset>
          <legend>Projects</legend>
          {projects?.map((p) => (
            <label key={p.id} className="choice">
              <input
                type="checkbox"
                checked={draft.projectIds.includes(p.id)}
                onChange={(event) => toggleProject(p.id, event.target.checked)}
              />
              <span>{p.isDemo ? `${p.name} (simulated)` : p.name}</span>
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Agents</legend>
          {candidates.length === 0 && (
            <p className="hint">
              {draft.projectIds.length
                ? 'These projects have no agent with an identity yet.'
                : 'Choose a project first.'}
            </p>
          )}
          <div className="member-picker">
            {candidates.map((agent) => (
              <label key={memberKey(agent)} className="choice">
                <input
                  type="checkbox"
                  checked={chosen.has(memberKey(agent))}
                  onChange={(event) =>
                    set(
                      'members',
                      event.target.checked
                        ? [...draft.members, { projectId: agent.projectId, agentId: agent.agentId }]
                        : draft.members.filter((member) => memberKey(member) !== memberKey(agent)),
                    )
                  }
                />
                <Avatar avatar={agent.identity?.avatar} name={agentName(agent)} size={28} />
                <span>
                  <b>{agentName(agent)}</b>
                  {agent.identity?.role}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <ErrorText
          text={error ?? (tried && problems.size > 0 ? 'Some fields need attention.' : null)}
        />
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {existing ? 'Save changes' : 'Create team'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
