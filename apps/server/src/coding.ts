import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ClaudeCode } from '@missionglass/claude-code';
import type { Project } from '@missionglass/shared';
import type { Core } from './core';

/** A step can hold a whole file. */
const MAX_BYTES = 20 * 1024 * 1024;

/** Takes the steps of Claude Code from its hooks and passes them on as events. */
export function registerClaudeCode(
  app: FastifyInstance,
  core: Core,
  keyProject: (request: FastifyRequest) => Project,
) {
  const claude = new ClaudeCode(
    (projectId, missionId) => core.repo.getMission(projectId, missionId) !== null,
  );
  core.subscribe((message) => {
    if (message.type === 'cleared') claude.forget(message.projectId);
  });
  const settling = setInterval(() => {
    for (const event of claude.settle()) {
      const project = core.repo.getProject(event.projectId);
      if (project) core.ingest(project, [event]);
    }
  }, 1000);
  app.addHook('onClose', () => clearInterval(settling));

  // Claude Code would obey some answers, so this one is always empty.
  const options = {
    bodyLimit: MAX_BYTES,
    // Before the body is read.
    onRequest: async (request: FastifyRequest) => void keyProject(request),
  };
  app.post('/v1/claude-code', options, async (request, reply) => {
    const project = keyProject(request);
    core.repo.recordPing(project.id);
    core.publish({ type: 'projects' });
    const events = claude.read(project.id, request.body, project.settings.capture);
    if (events.length > 0) {
      const { rejected } = core.ingest(project, events);
      if (rejected.length > 0)
        console.error('A step gave events that do not fit:', rejected[0]!.errors.join('; '));
    }
    return reply.code(204).send();
  });
}
