/**
 * Three agents build and check a small function together, and Missionglass watches.
 *
 * No model is called: each agent is ordinary code that makes its own decisions from the messages it
 * gets, so the example is free and gives the same result every time. The generated function is
 * really compiled and really tested.
 *
 *   node main.ts          the mission succeeds after one round of review
 *   node main.ts --loop   the developer ignores the review, which triggers a loop alert
 *   node main.ts --fast   without the pauses that make the live view easier to follow
 */
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { Missionglass } from 'missionglass';

interface Message {
  from: string;
  to: string;
  text: string;
}

const CASES: [string, string][] = [
  ['Hello World', 'hello-world'],
  ['  Trim me  ', 'trim-me'],
  ['A  --  B', 'a-b'],
];
const FIRST_DRAFT = `(text) => text.toLowerCase().replaceAll(' ', '-')`;
const FIXED = `(text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')`;

export async function runMission(
  glass: Missionglass,
  options: { loop?: boolean; pauseMs?: number } = {},
): Promise<{ approved: boolean; missionId: string }> {
  const pause = () => new Promise((resolve) => setTimeout(resolve, options.pauseMs ?? 400));
  const inbox: Message[] = [];
  /** The agents' real channel. Recording the message is one extra line. */
  const send = async (from: string, to: string, text: string, handoff = false) => {
    inbox.push({ from, to, text });
    await (handoff ? glass.handoff : glass.message).call(glass, { from, to, message: text });
    await pause();
  };

  let code = '';
  let reviews = 0;
  let approved: boolean | null = null;

  const agents: Record<string, (message: Message) => Promise<void>> = {
    async architect(message) {
      if (message.from === 'user')
        await send('architect', 'developer', `Write slugify(text). ${message.text}`, true);
      else approved = message.text.startsWith('Approved');
    },
    async developer(message) {
      const isReview = message.from === 'reviewer';
      const next = isReview && !options.loop ? FIXED : FIRST_DRAFT;
      code = await glass.tool(
        {
          agentId: 'developer',
          toolName: 'write_code',
          input: { file: 'slugify.js', revision: reviews },
        },
        () => next,
      );
      await pause();
      await send('developer', 'reviewer', 'slugify is ready for review.', !isReview);
    },
    async reviewer() {
      reviews++;
      const failed = await glass.tool(
        {
          agentId: 'reviewer',
          toolName: 'run_cases',
          input: { cases: CASES.length, review: reviews },
        },
        () => {
          const slugify = vm.runInNewContext(code) as (text: string) => string;
          return CASES.filter(([input, expected]) => slugify(input) !== expected).map(([i]) => i);
        },
      );
      await pause();
      if (failed.length === 0) return send('reviewer', 'architect', 'Approved. Every case passes.');
      if (reviews >= 5)
        return send('reviewer', 'architect', `Rejected after ${reviews} reviews with no change.`);
      return send('reviewer', 'developer', `Please fix these cases: ${JSON.stringify(failed)}`);
    },
  };

  const goal = 'Write a slugify function that handles spaces and punctuation.';
  const missionId = await glass.startMission({ goal, name: 'Slugify' });
  const register = (id: string, name: string, role: string) =>
    glass.registerAgent({ id, name, role, framework: 'plain-node' });
  await register('architect', 'Architect', 'Plans the work and accepts the result');
  await register('developer', 'Developer', 'Writes the code');
  await register('reviewer', 'Reviewer', 'Runs the cases and asks for fixes');

  await agents.architect!({ from: 'user', to: 'architect', text: goal });
  for (let message = inbox.shift(); message; message = inbox.shift())
    await agents[message.to]!(message);

  if (approved) {
    for (const id of Object.keys(agents)) await glass.completeAgent(id);
    await glass.completeMission();
  } else {
    await glass.failMission(new Error('The reviewer rejected the final version'));
  }
  return { approved: approved === true, missionId };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const glass = new Missionglass({
    capture: { messageContent: true, toolInputs: true, toolOutputs: true },
  });
  const { projectName } = await glass.ping();
  console.log(`Sending events to "${projectName}"…`);
  const { approved, missionId } = await runMission(glass, {
    loop: process.argv.includes('--loop'),
    pauseMs: process.argv.includes('--fast') ? 60 : 400,
  });
  await glass.close();
  console.log(`${approved ? 'Approved' : 'Rejected'}. Open ${missionId} in Missionglass.`);
}
