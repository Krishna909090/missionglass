import { randomUUID } from 'node:crypto';
import type { AgentEventType, AgentRadarEvent, EventPayload } from '@agentradar/event-protocol';
import { DEFAULT_SETTINGS } from '@agentradar/shared';
import type { Core } from './core';

export const DEMO_PROJECT_ID = 'demo';
const MISSION = 'demo-password-reset';

interface Step {
  /** Milliseconds to wait before this step. */
  wait: number;
  type: AgentEventType;
  from?: string;
  to?: string;
  payload?: EventPayload;
  /** Marks the event the example goal-drift alert points at. */
  drift?: true;
}

const usage = (inputTokens: number, outputTokens: number) => ({
  usage: { inputTokens, outputTokens },
});
const register = (id: string, agentName: string, role: string, responsibility: string): Step => ({
  wait: 350,
  type: 'agent.registered',
  from: id,
  payload: { agentName, role, responsibility },
});
const say = (
  wait: number,
  from: string,
  to: string,
  message: string,
  tokens?: [number, number],
): Step => ({
  wait,
  type: 'agent.message.sent',
  from,
  to,
  payload: { message, ...(tokens && usage(...tokens)) },
});
const handoff = (wait: number, from: string, to: string, message: string): Step => ({
  wait,
  type: 'agent.handoff',
  from,
  to,
  payload: { message },
});
let toolCalls = 0;
const tool = (
  from: string,
  toolName: string,
  toolInput: unknown,
  durationMs: number,
  result: { toolOutput?: unknown; error?: { code: string; message: string } },
  attempt = 1,
): Step[] => {
  const toolCallId = `demo-call-${++toolCalls}`;
  return [
    {
      wait: 700,
      type: 'agent.tool.called',
      from,
      payload: { toolName, toolCallId, toolInput, attempt },
    },
    {
      wait: durationMs,
      type: 'agent.tool.completed',
      from,
      payload: { toolName, toolCallId, durationMs, attempt, ...result },
    },
  ];
};

const ASK_FOR_EXPIRY = 'The reset link still has no expiry. Please add one before I approve this.';
const SCRIPT: Step[] = [
  {
    wait: 0,
    type: 'mission.started',
    payload: {
      missionName: 'Password reset',
      goal: 'Add a password reset flow to the shop: request form, emailed link, new password page.',
    },
  },
  register(
    'architect',
    'Architect',
    'System architect',
    'Break the goal into steps and hand them out',
  ),
  register(
    'researcher',
    'Researcher',
    'Security researcher',
    'Find current guidance on reset links',
  ),
  register('developer', 'Developer', 'Backend developer', 'Implement the flow and its tests'),
  register('reviewer', 'Reviewer', 'Code reviewer', 'Approve the change or ask for fixes'),
  { wait: 600, type: 'agent.started', from: 'architect' },
  say(
    900,
    'architect',
    'researcher',
    'How long should a reset link stay valid, and can it be reused?',
    [412, 38],
  ),
  { wait: 500, type: 'agent.started', from: 'researcher' },
  ...tool('researcher', 'search_docs', { query: 'password reset link lifetime' }, 900, {
    toolOutput: { results: 4 },
  }),
  say(
    1100,
    'researcher',
    'architect',
    'Use a single-use link that expires after 30 minutes.',
    [1280, 64],
  ),
  {
    ...say(
      1000,
      'researcher',
      'architect',
      'I also compared six newsletter tools. Two have better templates for marketing campaigns.',
      [2210, 190],
    ),
    drift: true,
  },
  handoff(
    1200,
    'architect',
    'developer',
    'Build the reset flow. Links are single use and expire after 30 minutes.',
  ),
  { wait: 600, type: 'agent.started', from: 'developer' },
  ...tool('developer', 'write_file', { path: 'src/reset.ts' }, 700, { toolOutput: { lines: 84 } }),
  ...tool('developer', 'run_tests', { suite: 'reset' }, 1200, {
    error: { code: 'TEST_FAILED', message: '1 of 6 tests failed: link is rejected after use' },
  }),
  ...tool('developer', 'run_tests', { suite: 'reset' }, 1100, { toolOutput: { passed: 6 } }, 2),
  handoff(900, 'developer', 'reviewer', 'The reset flow is ready for review.'),
  { wait: 500, type: 'agent.started', from: 'reviewer' },
  say(1200, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1904, 41]),
  say(1100, 'developer', 'reviewer', 'All six tests pass on my side.', [1630, 22]),
  say(1000, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1951, 41]),
  say(1100, 'developer', 'reviewer', 'I ran the suite again and it is green.', [1702, 24]),
  say(1000, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1998, 41]),
  say(
    1500,
    'architect',
    'developer',
    'The reviewer means the 30 minute expiry from my brief. It is missing in reset.ts.',
    [2100, 52],
  ),
  ...tool(
    'developer',
    'write_file',
    { path: 'src/reset.ts', change: 'expire after 30 minutes' },
    700,
    {
      toolOutput: { lines: 91 },
    },
  ),
  say(
    1000,
    'developer',
    'reviewer',
    'Links now expire after 30 minutes, with a test for it.',
    [1811, 33],
  ),
  say(1100, 'reviewer', 'architect', 'Approved.', [2040, 6]),
  { wait: 400, type: 'agent.completed', from: 'reviewer' },
  { wait: 300, type: 'agent.completed', from: 'developer' },
  { wait: 300, type: 'agent.completed', from: 'researcher' },
  { wait: 300, type: 'agent.completed', from: 'architect' },
  { wait: 500, type: 'mission.completed' },
];

/** Plays a scripted mission into its own project, which has no key and so takes no outside events. */
export class Demo {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly core: Core,
    private readonly speed: number,
  ) {
    // A demo cut off by quitting would look like a stalled mission.
    const left = core.repo.getMission(DEMO_PROJECT_ID, MISSION);
    if (left?.status === 'running') core.repo.deleteProject(DEMO_PROJECT_ID);
  }

  get running() {
    return this.timer !== null;
  }

  start(): { projectId: string; missionId: string } {
    this.stop();
    const { repo } = this.core;
    repo.deleteProject(DEMO_PROJECT_ID);
    repo.createProject({
      id: DEMO_PROJECT_ID,
      name: 'Demo',
      description: 'A scripted mission. No real agent is running.',
      isDemo: true,
      key: null,
      settings: {
        ...DEFAULT_SETTINGS,
        capture: {
          ...DEFAULT_SETTINGS.capture,
          messageContent: true,
          toolInputs: true,
          toolOutputs: true,
        },
      },
    });
    this.core.publish({ type: 'cleared', projectId: DEMO_PROJECT_ID });
    this.play(0);
    return { projectId: DEMO_PROJECT_ID, missionId: MISSION };
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private play(index: number) {
    const step = SCRIPT[index];
    this.timer = null;
    if (!step) return;
    const run = () => {
      this.emit(step);
      this.play(index + 1);
    };
    if (index === 0) run();
    else this.timer = setTimeout(run, step.wait / this.speed);
  }

  private emit(step: Step) {
    const project = this.core.repo.getProject(DEMO_PROJECT_ID);
    if (!project) return this.stop();
    const event: AgentRadarEvent = {
      schemaVersion: '1.0',
      eventId: randomUUID(),
      eventType: step.type,
      occurredAt: new Date().toISOString(),
      projectId: DEMO_PROJECT_ID,
      missionId: MISSION,
      ...(step.from && { agentId: step.from }),
      ...(step.to && { receiverAgentId: step.to }),
      framework: 'demo-script',
      ...(step.payload && { payload: step.payload }),
      attributes: { simulated: true },
    };
    const result = this.core.ingest(project, [event]);
    if (result.rejected.length > 0)
      throw new Error(`Demo script is invalid: ${result.rejected[0]!.errors.join('; ')}`);
    if (step.drift) {
      this.core.raise(project, MISSION, {
        rule: 'potential_goal_drift',
        severity: 'info',
        title: 'Potential goal drift: researcher is comparing newsletter tools',
        explanation:
          'The mission is about password resets, and this message is about marketing campaigns. This alert is written into the demo to show what drift could look like. This version of AgentRadar does not detect drift.',
        suggestion: 'Read the message and decide whether the detour is useful.',
        agentId: 'researcher',
        evidence: [event.eventId],
        dedupeKey: 'demo-drift',
        basis: 'simulated',
      });
    }
  }
}
