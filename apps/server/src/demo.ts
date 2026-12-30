import { randomUUID } from 'node:crypto';
import type {
  AgentEventType,
  MissionglassEvent,
  AgentState,
  EventPayload,
} from '@missionglass/event-protocol';
import { createAgentSchema, DEFAULT_SETTINGS, type CreateAgent } from '@missionglass/shared';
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
/** What a real integration reports before it calls its model, or while it waits for an answer. */
const status = (wait: number, from: string, state: AgentState): Step => ({
  wait,
  type: 'agent.status.changed',
  from,
  payload: { status: state },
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
  status(300, 'architect', 'thinking'),
  say(
    800,
    'architect',
    'researcher',
    'How long should a reset link stay valid, and can it be reused?',
    [412, 38],
  ),
  status(100, 'architect', 'waiting'),
  { wait: 400, type: 'agent.started', from: 'researcher' },
  ...tool('researcher', 'search_docs', { query: 'password reset link lifetime' }, 900, {
    toolOutput: { results: 4 },
  }),
  status(300, 'researcher', 'thinking'),
  say(
    800,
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
  status(300, 'architect', 'thinking'),
  handoff(
    900,
    'architect',
    'developer',
    'Build the reset flow. Links are single use and expire after 30 minutes.',
  ),
  { wait: 400, type: 'agent.started', from: 'developer' },
  status(200, 'developer', 'thinking'),
  ...tool('developer', 'write_file', { path: 'src/reset.ts' }, 700, { toolOutput: { lines: 84 } }),
  ...tool('developer', 'run_tests', { suite: 'reset' }, 1200, {
    error: { code: 'TEST_FAILED', message: '1 of 6 tests failed: link is rejected after use' },
  }),
  ...tool('developer', 'run_tests', { suite: 'reset' }, 1100, { toolOutput: { passed: 6 } }, 2),
  handoff(900, 'developer', 'reviewer', 'The reset flow is ready for review.'),
  { wait: 400, type: 'agent.started', from: 'reviewer' },
  status(200, 'reviewer', 'thinking'),
  say(1100, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1904, 41]),
  say(1100, 'developer', 'reviewer', 'All six tests pass on my side.', [1630, 22]),
  say(1000, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1951, 41]),
  say(1100, 'developer', 'reviewer', 'I ran the suite again and it is green.', [1702, 24]),
  say(1000, 'reviewer', 'developer', ASK_FOR_EXPIRY, [1998, 41]),
  status(500, 'architect', 'thinking'),
  say(
    1000,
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
  status(300, 'reviewer', 'thinking'),
  say(800, 'reviewer', 'architect', 'Approved.', [2040, 6]),
  { wait: 400, type: 'agent.completed', from: 'reviewer' },
  { wait: 300, type: 'agent.completed', from: 'developer' },
  { wait: 300, type: 'agent.completed', from: 'researcher' },
  { wait: 300, type: 'agent.completed', from: 'architect' },
  { wait: 500, type: 'mission.completed' },
];

/**
 * Sample identities for the four scripted agents. They show what an identity adds, and every one
 * is marked as a sample.
 */
const SAMPLE_AGENTS: CreateAgent[] = [
  {
    agentId: 'architect',
    name: 'Alex',
    avatar: { kind: 'generated', style: 'visor', color: 'teal', seed: 3 },
    role: 'System Architect',
    department: 'Architecture',
    description: 'Breaks a goal into steps, hands them out and decides when the work is done.',
    personality: ['Structured', 'Decisive'],
    communicationStyle: 'Short briefs with the constraints that matter.',
    responsibilities: ['Plan the work', 'Clarify requirements', 'Accept the result'],
    restrictions: ['Does not write code'],
    missionTypes: ['Feature work'],
    provider: 'Simulated',
    model: 'demo-script',
    framework: 'demo-script',
    allowedTools: [],
  },
  {
    agentId: 'researcher',
    name: 'Athena',
    avatar: { kind: 'generated', style: 'profile', color: 'violet', seed: 4 },
    role: 'Research Agent',
    department: 'Security',
    description: 'Finds current guidance and answers questions from the team.',
    personality: ['Curious', 'Thorough'],
    communicationStyle: 'Answers with the source and the short version first.',
    responsibilities: ['Research security guidance', 'Answer questions from the architect'],
    restrictions: ['Stays on the topic of the mission'],
    missionTypes: ['Feature work', 'Research'],
    provider: 'Simulated',
    model: 'demo-script',
    framework: 'demo-script',
    allowedTools: ['search_docs'],
  },
  {
    agentId: 'developer',
    name: 'Nova',
    avatar: { kind: 'generated', style: 'eclipse', color: 'cyan', seed: 1 },
    role: 'Backend Developer',
    department: 'Development',
    description: 'Implements the flow and its tests.',
    personality: ['Pragmatic', 'Fast'],
    communicationStyle: 'Reports what changed and what the tests say.',
    responsibilities: ['Implement the change', 'Write and run the tests'],
    restrictions: ['Does not approve its own work'],
    missionTypes: ['Feature work'],
    provider: 'Simulated',
    model: 'demo-script',
    framework: 'demo-script',
    allowedTools: ['write_file'],
  },
  {
    agentId: 'reviewer',
    name: 'Sherlock',
    avatar: { kind: 'generated', style: 'halflight', color: 'amber', seed: 2 },
    role: 'Code Reviewer',
    department: 'Testing and QA',
    description: 'Approves a change or asks for fixes.',
    personality: ['Precise', 'Sceptical'],
    communicationStyle: 'Names the missing requirement and what would settle it.',
    responsibilities: ['Review the change against the brief', 'Approve or ask for fixes'],
    restrictions: ['Does not change the code'],
    missionTypes: ['Feature work', 'Review'],
    provider: 'Simulated',
    model: 'demo-script',
    framework: 'demo-script',
    allowedTools: [],
  },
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
    repo.deleteSampleTeams();
    for (const sample of SAMPLE_AGENTS) {
      const { agentId, name, ...details } = createAgentSchema.parse(sample);
      repo.createAgent({ projectId: DEMO_PROJECT_ID, agentId, name, details, isSample: true });
    }
    repo.createTeam(
      {
        name: 'Software Development',
        department: 'Engineering',
        description: 'A sample team: the four agents of the demo mission.',
        responsibilities: ['Plan, build and review changes to the shop'],
        missionTypes: ['Feature work'],
        color: 'teal',
        projectIds: [DEMO_PROJECT_ID],
        members: SAMPLE_AGENTS.map(({ agentId }) => ({ projectId: DEMO_PROJECT_ID, agentId })),
      },
      true,
    );
    this.core.publish({ type: 'cleared', projectId: DEMO_PROJECT_ID });
    this.core.publish({ type: 'workforce' });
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
    const event: MissionglassEvent = {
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
        title: 'Potential goal drift: Athena is comparing newsletter tools',
        explanation:
          'The mission is about password resets, and this message is about marketing campaigns. This alert is written into the demo to show what drift could look like. This version of Missionglass does not detect drift.',
        suggestion: 'Read the message and decide whether the detour is useful.',
        agentId: 'researcher',
        evidence: [event.eventId],
        dedupeKey: 'demo-drift',
        basis: 'simulated',
      });
    }
  }
}
