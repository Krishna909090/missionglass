import { useState } from 'react';
import {
  createAgentSchema,
  detailsOf,
  type AgentIdentity,
  type CreateAgent,
} from '@missionglass/shared';
import { api, paths } from '../api';
import { useData } from '../data';
import { Dialog, ErrorText, useAction } from '../ui';
import { Avatar } from './Avatar';
import { AvatarPicker } from './AvatarPicker';
import { suggestAvatar } from './avatars';
import { Field, ListField, plainProblem } from './fields';

const PROVIDERS = ['Anthropic Claude', 'OpenAI', 'Google Gemini', 'Local model', 'Custom'];

type Draft = Required<CreateAgent>;

const blank = (agentId: string): Draft => ({
  agentId,
  name: '',
  avatar: suggestAvatar(agentId || 'agent'),
  role: '',
  department: '',
  description: '',
  personality: [],
  communicationStyle: '',
  responsibilities: [],
  restrictions: [],
  expectedBehaviour: '',
  missionTypes: [],
  provider: '',
  model: '',
  framework: '',
  runtime: '',
  allowedTools: [],
  instructionsRef: '',
});

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * Creates or edits the identity of one agent. Everything here describes the agent: nothing is sent
 * to a runtime and nothing is enforced.
 */
export function AgentStudio({
  projectId,
  existing,
  prefill,
  onClose,
}: {
  projectId: string;
  existing?: AgentIdentity;
  /** What the events already say about an agent that has no identity yet. */
  prefill?: Partial<Draft>;
  onClose: () => void;
}) {
  const { agents, projects, go } = useData();
  const { run, busy, error } = useAction();
  const [draft, setDraft] = useState<Draft>(() => {
    if (existing) return { agentId: existing.agentId, name: existing.name, ...detailsOf(existing) };
    const start = { ...blank(prefill?.agentId ?? ''), ...prefill };
    return { ...start, avatar: prefill?.avatar ?? suggestAvatar(start.agentId || 'agent') };
  });
  /** Until someone types an id, it follows the name. */
  const [idTouched, setIdTouched] = useState(Boolean(existing ?? prefill?.agentId));
  const [tried, setTried] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const checked = createAgentSchema.safeParse(draft);
  const problems = new Map<string, string>();
  if (!checked.success)
    for (const issue of checked.error.issues) {
      const field = String(issue.path[0]);
      if (!problems.has(field)) problems.set(field, plainProblem(issue.message));
    }
  const taken =
    draft.agentId !== existing?.agentId &&
    agents.some((a) => a.projectId === projectId && a.agentId === draft.agentId && a.identity);
  if (taken) problems.set('agentId', 'This project already has an identity for that id');
  const problem = (field: keyof Draft) => (tried ? problems.get(field) : undefined);
  const unidentified = agents.filter((a) => a.projectId === projectId && !a.identity);
  const project = projects?.find((p) => p.id === projectId);

  const save = () => {
    setTried(true);
    if (problems.size > 0) return;
    void run(async () => {
      const saved = await api.request<AgentIdentity>(
        existing ? 'PATCH' : 'POST',
        existing ? paths.agent(projectId, existing.agentId) : paths.agents(projectId),
        draft,
      );
      onClose();
      go({ page: 'agent', projectId, agentId: saved.agentId });
    });
  };

  return (
    <Dialog title={existing ? `Edit ${existing.name}` : 'Create agent'} onClose={onClose} wide>
      <form
        className="studio"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="studio-form">
          <p className="hint">
            An identity describes an agent in {project?.name ?? 'this project'}. Missionglass does
            not configure, start or control the agent. What it really does is read from its events.
          </p>

          <h3>Identity</h3>
          <div className="grid">
            <Field label="Name" error={problem('name')}>
              <input
                autoFocus
                maxLength={80}
                value={draft.name}
                placeholder="Nova"
                onChange={(event) => {
                  const name = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    name,
                    ...(!idTouched && {
                      agentId: slug(name),
                      avatar: suggestAvatar(slug(name) || 'agent'),
                    }),
                  }));
                }}
              />
            </Field>
            <Field
              label="Agent ID"
              error={problem('agentId')}
              hint="The id your agent sends with its events, for example in registerAgent({ id })."
            >
              <input
                maxLength={128}
                value={draft.agentId}
                placeholder="nova"
                list="unidentified-agents"
                spellCheck={false}
                onChange={(event) => {
                  setIdTouched(true);
                  set('agentId', event.target.value.trim());
                }}
              />
              <datalist id="unidentified-agents">
                {unidentified.map((a) => (
                  <option key={a.agentId} value={a.agentId} />
                ))}
              </datalist>
            </Field>
            <Field label="Role" error={problem('role')}>
              <input
                maxLength={120}
                value={draft.role}
                placeholder="Backend Developer"
                onChange={(event) => set('role', event.target.value)}
              />
            </Field>
            <Field label="Department or team" error={problem('department')}>
              <input
                maxLength={80}
                value={draft.department}
                placeholder="Engineering"
                onChange={(event) => set('department', event.target.value)}
              />
            </Field>
          </div>
          <Field label="Description" error={problem('description')}>
            <textarea
              rows={2}
              maxLength={2000}
              value={draft.description}
              onChange={(event) => set('description', event.target.value)}
            />
          </Field>

          <h3>Avatar</h3>
          <AvatarPicker
            value={draft.avatar}
            name={draft.name || draft.agentId}
            onChange={(avatar) => set('avatar', avatar)}
          />

          <h3>Behaviour</h3>
          <p className="hint">
            Written for the people who read this profile. It does not change how the agent behaves.
          </p>
          <div className="grid">
            <ListField
              label="Personality"
              error={problem('personality')}
              values={draft.personality}
              placeholder="Precise"
              hint="Press Enter after each one."
              onChange={(values) => set('personality', values)}
            />
            <Field label="Communication style" error={problem('communicationStyle')}>
              <input
                maxLength={500}
                value={draft.communicationStyle}
                placeholder="Short answers with the source first"
                onChange={(event) => set('communicationStyle', event.target.value)}
              />
            </Field>
            <ListField
              label="Responsibilities"
              error={problem('responsibilities')}
              values={draft.responsibilities}
              placeholder="Review every change before it ships"
              onChange={(values) => set('responsibilities', values)}
            />
            <ListField
              label="Should not do"
              error={problem('restrictions')}
              values={draft.restrictions}
              placeholder="Does not deploy"
              onChange={(values) => set('restrictions', values)}
            />
            <ListField
              label="Mission types"
              error={problem('missionTypes')}
              values={draft.missionTypes}
              placeholder="Code review"
              onChange={(values) => set('missionTypes', values)}
            />
            <Field label="Expected behaviour" error={problem('expectedBehaviour')}>
              <input
                maxLength={1000}
                value={draft.expectedBehaviour}
                placeholder="Asks before changing a public interface"
                onChange={(event) => set('expectedBehaviour', event.target.value)}
              />
            </Field>
          </div>

          <h3>Configuration</h3>
          <p className="hint">
            What you declare here is compared with what the runtime reports. Missionglass does not
            set the model, the tools or the instructions of your agent.
          </p>
          <div className="grid">
            <Field label="AI provider" error={problem('provider')}>
              <input
                maxLength={60}
                value={draft.provider}
                list="providers"
                placeholder="Anthropic Claude"
                onChange={(event) => set('provider', event.target.value)}
              />
              <datalist id="providers">
                {PROVIDERS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Field>
            <Field label="Model" error={problem('model')}>
              <input
                maxLength={120}
                value={draft.model}
                spellCheck={false}
                onChange={(event) => set('model', event.target.value)}
              />
            </Field>
            <Field label="Framework" error={problem('framework')}>
              <input
                maxLength={60}
                value={draft.framework}
                onChange={(event) => set('framework', event.target.value)}
              />
            </Field>
            <Field label="Runtime" error={problem('runtime')}>
              <input
                maxLength={80}
                value={draft.runtime}
                placeholder="Node.js service"
                onChange={(event) => set('runtime', event.target.value)}
              />
            </Field>
            <ListField
              label="Tools it may use"
              error={problem('allowedTools')}
              values={draft.allowedTools}
              placeholder="search_docs"
              hint="The profile shows tools that were used and are not on this list."
              onChange={(values) => set('allowedTools', values)}
            />
            <Field
              label="Instructions reference"
              error={problem('instructionsRef')}
              hint="Where the system prompt lives, such as a file path. Missionglass never reads it."
            >
              <input
                maxLength={300}
                value={draft.instructionsRef}
                placeholder="prompts/reviewer.md"
                spellCheck={false}
                onChange={(event) => set('instructionsRef', event.target.value)}
              />
            </Field>
          </div>
        </div>

        <aside className="studio-preview" aria-label="Preview">
          <Avatar avatar={draft.avatar} name={draft.name || '?'} size={104} state="working" />
          <strong>{draft.name || 'Name'}</strong>
          <span>{draft.role || 'Role'}</span>
          <code>{draft.agentId || 'agent-id'}</code>
          {draft.personality.length > 0 && (
            <ul className="chips quiet">
              {draft.personality.map((trait) => (
                <li key={trait}>{trait}</li>
              ))}
            </ul>
          )}
          <p className="hint">This is how the agent appears in the directory and in the network.</p>
        </aside>

        <footer>
          <ErrorText
            text={error ?? (tried && problems.size > 0 ? 'Some fields need attention.' : null)}
          />
          <div className="actions">
            <button type="button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {existing ? 'Save changes' : 'Create agent'}
            </button>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}
