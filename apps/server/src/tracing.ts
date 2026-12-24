import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { decodeTraces, MalformedError, Traces } from '@missionglass/opentelemetry';
import type { Project } from '@missionglass/shared';
import type { Core } from './core';
import { HttpError } from './http';

/** Exporters send up to 512 spans at once, and each can hold a whole conversation. */
const MAX_BYTES = 20 * 1024 * 1024;
const unzip = promisify(gunzip);

/** Takes traces from any OpenTelemetry exporter and passes them on as events. */
export class Tracing {
  private readonly traces = new Traces();

  constructor(private readonly core: Core) {
    core.subscribe((message) => {
      if (message.type === 'cleared') this.forget(message.projectId);
    });
  }

  forget(projectId: string) {
    this.traces.forget(projectId);
  }

  async routes(app: FastifyInstance, keyProject: (request: FastifyRequest) => Project) {
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );

    // The key is checked before the body is read, because the body can be large.
    app.addHook('onRequest', async (request) => void keyProject(request));

    app.post('/v1/traces', { bodyLimit: MAX_BYTES }, async (request, reply) => {
      const project = keyProject(request);
      const type = request.headers['content-type'] ?? '';
      const isJson = /^application\/json\b/.test(type);
      if (!isJson && !/^application\/x-protobuf\b/.test(type))
        throw new HttpError(415, 'Send traces as application/x-protobuf or application/json');

      const body = await uncompressed(request.body as Buffer, request.headers['content-encoding']);
      const { spans, rejected } = decode(body, type);
      this.core.repo.recordPing(project.id);
      this.core.publish({ type: 'projects' });
      this.traces.add(project.id, spans, project.settings.capture.messageContent);

      const answer = exportAnswer(rejected);
      return isJson
        ? reply.send(answer.json)
        : reply.type('application/x-protobuf').send(answer.protobuf);
    });
  }

  /** Stores what the traces so far prove. Call this a few times a second. */
  read(now?: number) {
    for (const { projectId, events } of this.traces.read(now)) {
      const project = this.core.repo.getProject(projectId);
      if (!project) continue;
      const { rejected } = this.core.ingest(project, events);
      if (rejected.length > 0)
        console.error('A trace gave events that do not fit:', rejected[0]!.errors.join('; '));
    }
  }
}

async function uncompressed(body: Buffer, encoding: string | undefined): Promise<Buffer> {
  if (!encoding || encoding === 'identity') return body;
  if (encoding !== 'gzip') throw new HttpError(415, 'Compress traces with gzip or not at all');
  try {
    return await unzip(body, { maxOutputLength: MAX_BYTES });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE')
      throw new HttpError(413, 'The traces are larger than 20 MiB');
    throw new HttpError(400, 'The body is not valid gzip data');
  }
}

function decode(body: Buffer, type: string) {
  try {
    return decodeTraces(body, type);
  } catch (error) {
    if (error instanceof MalformedError) throw new HttpError(400, error.message);
    throw error;
  }
}

/** OTLP answers in the encoding of the request, and says how many spans could not be used. */
function exportAnswer(rejected: number): { json: object; protobuf: Buffer } {
  if (rejected === 0) return { json: {}, protobuf: Buffer.alloc(0) };
  const errorMessage = 'Some spans have no valid id or time';
  const count: number[] = [];
  for (let rest = rejected; ; rest = Math.floor(rest / 128)) {
    count.push((rest % 128) + (rest >= 128 ? 128 : 0));
    if (rest < 128) break;
  }
  const text = Buffer.from(errorMessage);
  // partial_success = 1 { rejected_spans = 1, error_message = 2 }
  const details = Buffer.concat([Buffer.from([0x08, ...count, 0x12, text.length]), text]);
  return {
    json: { partialSuccess: { rejectedSpans: String(rejected), errorMessage } },
    protobuf: Buffer.concat([Buffer.from([0x0a, details.length]), details]),
  };
}
