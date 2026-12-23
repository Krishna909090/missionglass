import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idSchema } from '@missionglass/event-protocol';
import { buildAgentHistory, byOccurrence } from '@missionglass/mission-model';
import {
  assignMissionSchema,
  createAgentSchema,
  createTeamSchema,
  detailsOf,
  updateAgentSchema,
  updateTeamSchema,
  type AgentListing,
  type AgentProfile,
  type Project,
  type TeamMember,
} from '@missionglass/shared';
import type { Repository } from '@missionglass/storage';
import type { Core } from './core';
import { HttpError, parse } from './http';

/** A profile is worked out from the newest events of an agent. More than this is not read. */
export const HISTORY_EVENTS = 20_000;

const key = (projectId: string, agentId: string) => `${projectId}\n${agentId}`;

/** Identities and what was seen in events, as one list. Either part can be missing. */
export function listAgents(repo: Repository, projectId?: string): AgentListing[] {
  const listings = new Map<string, AgentListing>();
  const entry = (project: string, agent: string) => {
    const id = key(project, agent);
    let listing = listings.get(id);
    if (!listing) {
      listing = { projectId: project, agentId: agent, identity: null, seen: null, teamIds: [] };
      listings.set(id, listing);
    }
    return listing;
  };
  for (const identity of repo.listAgents(projectId))
    entry(identity.projectId, identity.agentId).identity = identity;
  for (const seen of repo.listSeenAgents(projectId))
    entry(seen.projectId, seen.agentId).seen = seen;
  for (const team of repo.listTeams())
    for (const member of team.members)
      listings.get(key(member.projectId, member.agentId))?.teamIds.push(team.id);
  return [...listings.values()];
}

/**
 * Identities and teams. They describe agents and enforce nothing, so every route here only stores
 * and reads what a person wrote, next to what the events say.
 */
export function registerWorkforce(api: FastifyInstance, repo: Repository, core: Core) {
  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const projectOf = (request: FastifyRequest): Project => {
    const project = repo.getProject(params(request).id!);
    if (!project) throw new HttpError(404, 'Project not found');
    return project;
  };
  const agentIdOf = (request: FastifyRequest) => parse(idSchema, params(request).agentId);
  const changed = () => core.publish({ type: 'workforce' });

  /** A team works in the projects of its members, so those are always among its projects. */
  const checkTeam = (projectIds: string[] | undefined, members: TeamMember[] | undefined) => {
    for (const projectId of projectIds ?? [])
      if (!repo.getProject(projectId)) throw new HttpError(400, 'projectIds: unknown project');
    for (const member of members ?? [])
      if (!repo.getAgent(member.projectId, member.agentId))
        throw new HttpError(400, 'members: an agent needs an identity before it can join a team');
  };
  const withMemberProjects = (projectIds: string[], members: TeamMember[]) => [
    ...new Set([...projectIds, ...members.map((member) => member.projectId)]),
  ];

  api.get('/agents', async (request) => {
    const { projectId } = parse(z.strictObject({ projectId: idSchema.optional() }), request.query);
    return listAgents(repo, projectId);
  });

  /** Where each agent was seen last. Small, so clients can ask for it while a mission runs. */
  api.get('/agents/seen', async () => repo.listSeenAgents());

  api.post('/projects/:id/agents', async (request, reply) => {
    const project = projectOf(request);
    const { agentId, name, ...details } = parse(createAgentSchema, request.body);
    const identity = repo.createAgent({
      projectId: project.id,
      agentId,
      name,
      details,
      isSample: false,
    });
    if (!identity)
      throw new HttpError(409, 'This project already has an identity for that agent id');
    repo.audit('agent.created', `${project.id}/${agentId}`);
    changed();
    return reply.code(201).send(identity);
  });

  api.get('/projects/:id/agents/:agentId', async (request): Promise<AgentProfile> => {
    const project = projectOf(request);
    const agentId = agentIdOf(request);
    const listing = listAgents(repo, project.id).find((entry) => entry.agentId === agentId);
    if (!listing) throw new HttpError(404, 'Agent not found');
    const events = repo
      .queryEvents({ projectId: project.id, agentId, take: 'latest', limit: HISTORY_EVENTS })
      .sort(byOccurrence);
    return {
      ...listing,
      history: buildAgentHistory(agentId, events),
      historyComplete: events.length < HISTORY_EVENTS,
    };
  });

  api.patch('/projects/:id/agents/:agentId', async (request) => {
    const project = projectOf(request);
    const agentId = agentIdOf(request);
    const current = repo.getAgent(project.id, agentId);
    if (!current) throw new HttpError(404, 'Agent identity not found');
    const { agentId: nextId, name, ...changes } = parse(updateAgentSchema, request.body);
    const updated = repo.updateAgent(project.id, agentId, {
      ...(nextId !== undefined && { agentId: nextId }),
      ...(name !== undefined && { name }),
      details: { ...detailsOf(current), ...changes },
    });
    if (updated === 'taken')
      throw new HttpError(409, 'This project already has an identity for that agent id');
    if (!updated) throw new HttpError(404, 'Agent identity not found');
    const fields = Object.keys({ ...changes, ...(name !== undefined && { name }) });
    const moved = nextId !== undefined && nextId !== agentId ? ` -> ${nextId}` : '';
    repo.audit('agent.updated', `${project.id}/${agentId}${moved}: ${fields.join(', ')}`);
    changed();
    return updated;
  });

  api.delete('/projects/:id/agents/:agentId', async (request, reply) => {
    const project = projectOf(request);
    const agentId = agentIdOf(request);
    if (!repo.deleteAgent(project.id, agentId))
      throw new HttpError(404, 'Agent identity not found');
    repo.audit('agent.deleted', `${project.id}/${agentId}`);
    changed();
    return reply.code(204).send();
  });

  api.get('/projects/:id/collaboration', async (request) =>
    repo.listCollaboration(projectOf(request).id),
  );

  api.patch('/projects/:id/missions/:missionId', async (request) => {
    const project = projectOf(request);
    const missionId = parse(idSchema, params(request).missionId);
    const { teamId } = parse(assignMissionSchema, request.body);
    const team = teamId === null ? null : repo.getTeam(teamId);
    if (teamId !== null && !team) throw new HttpError(400, 'teamId: unknown team');
    if (!repo.assignMission(project.id, missionId, teamId))
      throw new HttpError(404, 'Mission not found');
    if (team && !team.projectIds.includes(project.id))
      repo.updateTeam(team.id, { projectIds: [...team.projectIds, project.id] });
    repo.audit('mission.assigned', `${project.id}/${missionId}: ${team ? team.id : 'no team'}`);
    changed();
    core.publishMission(project.id, missionId);
    return repo.getMission(project.id, missionId);
  });

  api.get('/teams', async () => repo.listTeams());

  api.post('/teams', async (request, reply) => {
    const input = parse(createTeamSchema, request.body);
    checkTeam(input.projectIds, input.members);
    const team = repo.createTeam(
      { ...input, projectIds: withMemberProjects(input.projectIds, input.members) },
      false,
    );
    repo.audit('team.created', team.id);
    changed();
    return reply.code(201).send(team);
  });

  api.patch('/teams/:teamId', async (request) => {
    const current = repo.getTeam(params(request).teamId!);
    if (!current) throw new HttpError(404, 'Team not found');
    const changes = parse(updateTeamSchema, request.body);
    checkTeam(changes.projectIds, changes.members);
    const members = changes.members ?? current.members;
    const projectIds = changes.projectIds ?? current.projectIds;
    const missing = members.find((member) => !projectIds.includes(member.projectId));
    if (changes.projectIds && !changes.members && missing)
      throw new HttpError(400, 'projectIds: remove the members of a project before the project');
    const team = repo.updateTeam(current.id, {
      ...changes,
      projectIds: withMemberProjects(projectIds, members),
    });
    repo.audit('team.updated', `${current.id}: ${Object.keys(changes).join(', ')}`);
    changed();
    return team;
  });

  api.delete('/teams/:teamId', async (request, reply) => {
    const { teamId } = params(request);
    if (!repo.deleteTeam(teamId!)) throw new HttpError(404, 'Team not found');
    repo.audit('team.deleted', teamId!);
    changed();
    return reply.code(204).send();
  });
}
