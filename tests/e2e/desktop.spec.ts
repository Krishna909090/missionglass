import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { expect, test } from './launch';

const run = promisify(execFile);

/** The demo opens in the office. Its mission stands above the activity there. */
const openDemoMission = (page: Page) =>
  page.locator('.office-side .rows').getByRole('button', { name: 'Password reset' }).click();

test('first launch, demo, alert evidence and replay', async ({ desktop }, info) => {
  const { page } = desktop;
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

  await expect(page.getByRole('heading', { name: 'Welcome to Missionglass' })).toBeVisible();
  await shot('1-welcome');
  await page.getByRole('button', { name: 'Explore demo' }).click();
  await expect(page.locator('.demo-banner')).toContainText('Simulated data');
  await openDemoMission(page);
  await expect(page.locator('.agent-node')).toHaveCount(4);
  await expect(page.locator('.workspace > header .badge')).toHaveText('Completed', {
    timeout: 20_000,
  });
  await expect(page.locator('.talk')).toHaveCount(6);
  await shot('2-network');

  await page.getByRole('button', { name: /Sherlock keeps sending Nova/ }).click();
  await expect(page.getByRole('heading', { name: 'Evidence' })).toBeVisible();
  await shot('3-alert');
  await page.locator('.inspector .rows button').first().click();
  await expect(page.locator('.inspector blockquote')).toContainText('no expiry');

  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await page.getByLabel('Search messages').fill('newsletter');
  await expect(page.locator('.messages li')).toHaveCount(1);
  await page.getByLabel('Search messages').fill('');
  await shot('4-conversation');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.getByRole('button', { name: 'Errors' }).click();
  await expect(page.locator('.timeline li')).toHaveCount(1);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await shot('5-timeline');
  await page.getByRole('button', { name: 'Metrics' }).click();
  await expect(page.getByText('Not reported').first()).toBeVisible();
  await shot('6-metrics');

  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await page.getByLabel('Position in the mission').fill('3');
  await expect(page.getByText('Nothing is run again')).toBeVisible();
  await expect(page.locator('.agent-node[data-state="absent"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.locator('.agent-node[data-state="absent"]')).toHaveCount(0);

  await page.getByRole('button', { name: /^Alerts/ }).click();
  await shot('7-alerts');
  await page.getByRole('button', { name: 'Overview' }).click();
  await shot('8-overview');
  expect(problems).toEqual([]);
});

test('the network shows states, messages and stages from recorded events', async ({ desktop }) => {
  const { page } = desktop;
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  /** Animations that would run for ever. Hover effects and transitions end by themselves. */
  const endless = () =>
    page.evaluate<number>(
      'document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations === Infinity).length',
    );
  const position = page.getByLabel('Position in the mission');
  const title = page.locator('.inspector h2').first();
  // The text of a message stands beside its line, or in the corner when the window is small. One
  // that is fading out is still there for a moment, so this one is found by its heading.
  const question = page.locator('.preview, .caption', { hasText: 'Alex to Athena' });

  await page.getByRole('button', { name: 'Explore demo' }).click();
  await openDemoMission(page);
  await expect(page.locator('.core')).toContainText('Add a password reset flow');
  await expect(page.locator('.rail')).toContainText('Simulated data');
  // Something moves while the mission runs, and nothing keeps moving once it has ended.
  await expect.poll(endless).toBeGreaterThan(0);
  await expect(page.locator('.workspace > header .badge')).toHaveText('Completed', {
    timeout: 20_000,
  });
  await expect(page.locator('.core')).toHaveAttribute('data-status', 'completed');
  await expect(page.locator('.core')).toContainText(/Completed in/);
  await expect(page.locator('.rail')).toContainText('4 of 4 finished');
  await expect.poll(endless).toBe(0);

  // A state shows only where the events report it: here the architect waits for its model.
  await position.fill('7');
  await expect(page.locator('.agent-node[data-state="thinking"]')).toContainText('Alex');
  await expect(page.locator('.agent-node[data-state="thinking"]')).toHaveCount(1);
  await expect(page.locator('.talk')).toHaveCount(0);
  await expect(page.locator('.courier')).toHaveCount(0);

  // Replay sends the recorded message along its line, from sender to receiver, with its text.
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.locator('.courier')).not.toHaveCount(0);
  await expect(page.locator('.talk[data-active="message"]')).toHaveCount(1);
  await expect(question).toContainText('How long should a reset link stay valid');
  await page.getByRole('button', { name: 'Pause' }).click();
  // The text goes away again by itself.
  await expect(page.locator('.preview, .caption')).toHaveCount(0);

  // A stage begins with a handoff. Choosing one goes to its start.
  await page.getByRole('button', { name: 'Show all' }).click();
  // A small window shows the newest stages only, so the test uses the last one.
  await page.locator('.rail button[aria-label^="Stage 3,"]').click();
  await expect(page.getByText('Nothing is run again')).toBeVisible();
  await expect(page.locator('.rail button[data-stage="current"]')).toContainText('Sherlock');
  await expect(page.locator('.rail button[data-stage="current"]')).toContainText('Not started');
  await expect(page.locator('.core')).toContainText('Stage 3');
  await page.getByRole('button', { name: 'Show all' }).click();

  // Details: on hover, by selecting an agent or a line, and with the keyboard.
  // On a developer's own screen the real pointer can move across the window, so this may need a retry.
  await expect(async () => {
    await page.mouse.move(2, 2);
    await page.locator('.agent-node', { hasText: 'Sherlock' }).locator('.orb').hover();
    await expect(page.locator('.hover-card')).toContainText('Approve the change or ask for fixes', {
      timeout: 1000,
    });
  }).toPass({ timeout: 10_000 });
  await page.locator('.agent-node', { hasText: 'Nova' }).locator('.orb').click();
  await expect(title).toHaveText('Nova');
  await page.locator('.react-flow__edge').first().focus();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Alex to Athena');
  await page.locator('.react-flow__node').first().focus();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Alex');

  // With less motion asked for, the same replay shows the text and moves nothing.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await position.fill('7');
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(question).toContainText('How long should a reset link stay valid');
  await expect(page.locator('.courier i')).toHaveCount(0);
  expect(await endless()).toBe(0);

  // Played again from here, the new mission opens on the same page.
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.locator('.workspace > header .badge')).toHaveText('Running');
  expect(problems).toEqual([]);
});

test('the office shows the agents of a mission at work', async ({ desktop }, info) => {
  const { page } = desktop;
  const problems: string[] = [];
  const loaded: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('request', (request) => loaded.push(request.url()));
  const has3D = () => loaded.some((url) => /Scene-[^/]*\.js/.test(url));
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const counts = page.locator('.office-counts');
  const panel = page.locator('.agent-panel');

  // The 3D libraries are large, so the window does not wait for them before there is an office.
  await expect(page.getByRole('heading', { name: 'Welcome to Missionglass' })).toBeVisible();
  expect(has3D()).toBe(false);
  await page.getByRole('button', { name: 'Explore demo' }).click();
  await expect(page.getByRole('heading', { name: 'Agent Alliance' })).toBeVisible();
  await expect(page.locator('nav [aria-current="page"]')).toHaveText('Office');
  await expect(counts).toContainText('4 agents');

  // A computer without a graphics card, as in CI, may get the list at once.
  const picture = page.locator('.office canvas');
  await expect(picture.or(page.locator('.crew-list')).first()).toBeVisible();
  if (await picture.isVisible()) {
    expect(has3D()).toBe(true);
    const names = page.locator('.office-tags');
    for (const name of ['Alex', 'Athena', 'Nova', 'Sherlock', 'You'])
      await expect(names.locator('li', { hasText: name })).toBeVisible();
    // Agents visit each other in this mission, and their names make room for one another.
    const covered = async () => {
      const boxes = await names.locator('li').evaluateAll((tags) =>
        tags.map((tag) => {
          const { left, right, top, bottom } = tag.getBoundingClientRect();
          return { left, right, top, bottom };
        }),
      );
      return boxes.flatMap((a, i) =>
        boxes
          .slice(i + 1)
          .filter(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 6 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 6,
          ),
      ).length;
    };
    for (let i = 0; i < 5; i++) await expect.poll(covered).toBe(0);
    await shot('1-office');
    await names.locator('button', { hasText: 'Athena' }).click();
    await expect(panel.getByRole('heading', { name: 'Athena' })).toBeVisible();
    await shot('2-agent');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);

    // Dragging moves the building, and with it the names. The way back is one button.
    const whole = page.getByRole('button', { name: 'Whole office' });
    const you = names.locator('li', { hasText: 'You' });
    /** Waits until the camera stands still, and says how far it is from there to `from`. */
    const settled = async (from = { x: 0, y: 0 }) => {
      let place = (await you.boundingBox())!;
      const moved = ({ x, y }: { x: number; y: number }) => Math.hypot(place.x - x, place.y - y);
      const step = async () => {
        const before = place;
        await page.waitForTimeout(250);
        place = (await you.boundingBox())!;
        return moved(before);
      };
      await expect.poll(step).toBeLessThan(0.5);
      return { place, distance: moved(from) };
    };
    await whole.click();
    const home = (await settled()).place;
    // A place without a name or a button on it. In a small window there are fewer of them.
    const free = await picture.evaluate((canvas) => {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      for (const down of [0.9, 0.75, 0.6, 0.45, 0.3])
        for (const across of [0.3, 0.15, 0.45, 0.6]) {
          const place = { x: left + width * across, y: top + height * down };
          if (canvas.ownerDocument.elementFromPoint(place.x, place.y) === canvas) return place;
        }
      throw new Error('There is no free place in the picture');
    });
    for (const button of ['left', 'right'] as const) {
      await page.mouse.move(free.x, free.y);
      await page.mouse.down({ button });
      await page.mouse.move(free.x + 120, free.y - 40, { steps: 5 });
      await page.mouse.up({ button });
      // Without a graphics card, the next picture can take a while.
      await expect.poll(async () => (await settled(home)).distance).toBeGreaterThan(40);
      await whole.click();
      // A click on the floor does not stop the camera halfway.
      await page.mouse.click(free.x, free.y);
      await expect.poll(async () => (await settled(home)).distance).toBeLessThan(4);
    }

    await page.getByRole('button', { name: 'From above' }).click();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Whole office' }).click();
    await shot('3-from-above');
  }

  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(picture).toHaveCount(0);
  const rows = page.locator('.crew-list li');
  await expect(rows.filter({ hasText: 'Completed' })).toHaveCount(4, { timeout: 20_000 });
  await expect(counts).toContainText('0 active');
  await page.getByRole('button', { name: 'Needs attention' }).click();
  await expect(rows).toHaveText([/Athena/, /Sherlock/]);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByLabel('Department').selectOption('Development');
  await expect(rows).toHaveText([/Nova/]);
  await page.getByLabel('Department').selectOption('Every department');
  await page.getByLabel('Search agents').fill('reviewer');
  await rows.getByRole('button').click();
  await expect(panel).toContainText('Code Reviewer');
  await expect(panel).toContainText('From Nova');
  await panel.getByRole('button', { name: 'Messages' }).click();
  await expect(panel).toContainText('The reset link still has no expiry');
  await shot('4-list');
  await panel.getByRole('button', { name: 'Close' }).click();

  // Each step in the office leads to the event that it was made from.
  await page
    .locator('.activity')
    .getByRole('button', { name: /run_tests failed/ })
    .click();
  await expect(page.getByRole('button', { name: 'Timeline', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.inspector')).toContainText('1 of 6 tests failed');
  // The way back shows the office as it was left.
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await expect(rows).toHaveText([/Sherlock/]);
  // Played again from here, the office stays open and the agents go back to work.
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(rows.filter({ hasText: 'Completed' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Agent Alliance' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('without a graphics card the office starts as a list', async ({ desktop }) => {
  const { page } = desktop;
  // What Windows says when a program draws instead of a graphics card.
  const canDraw = await page.evaluate<boolean>(`(() => {
    const { prototype } = WebGL2RenderingContext;
    const { getParameter } = prototype;
    prototype.getParameter = function (name) {
      return name === 0x9246
        ? 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)'
        : getParameter.call(this, name);
    };
    return document.createElement('canvas').getContext('webgl2') !== null;
  })()`);
  const picture = page.locator('.office canvas');
  const rows = page.locator('.crew-list li');
  await page.getByRole('button', { name: 'Explore demo' }).click();
  await expect(rows).toHaveCount(4);
  await expect(picture).toHaveCount(0);
  if (!canDraw) {
    await expect(page.getByText('This computer cannot draw the 3D office')).toBeVisible();
    return;
  }
  await expect(page.getByText('Drawing the 3D office is slow on this computer')).toBeVisible();
  // Whoever asks for the picture gets it, also after a visit to another page.
  await page.getByRole('button', { name: 'Show it in 3D' }).click();
  await expect(picture).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await expect(picture).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test('the office follows real events, and says when it is cut off', async ({ desktop }) => {
  const { app, page } = desktop;
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Night shift');
  await page.getByText('Metadata and message text').click();
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  const environment = await page.locator('.code pre').first().innerText();
  const setting = (name: string) => new RegExp(`^${name}=(.+)$`, 'm').exec(environment)![1]!;
  const send = async (eventType: string, agentId?: string, payload = {}, more = {}) => {
    const response = await fetch(`${setting('MISSIONGLASS_ENDPOINT')}/v1/events`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${setting('MISSIONGLASS_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        events: [
          {
            schemaVersion: '1.0',
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            projectId: setting('MISSIONGLASS_PROJECT_ID'),
            missionId: 'night',
            eventType,
            agentId,
            payload,
            ...more,
          },
        ],
      }),
    });
    expect(response.status).toBe(202);
  };

  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await expect(page.getByText('Nobody is here yet')).toBeVisible();
  const yesterday = {
    missionId: 'yesterday',
    occurredAt: new Date(Date.now() - 24 * 3600_000).toISOString(),
  };
  await page.getByRole('button', { name: 'List', exact: true }).click();
  const row = page.locator('.crew-list li', { hasText: 'Guard' });
  await send('mission.started', undefined, { goal: 'Paint the gate' }, yesterday);
  await send('agent.registered', 'painter', { agentName: 'Painter', role: 'Helper' }, yesterday);
  await send('mission.completed', undefined, {}, yesterday);
  const rows = page.locator('.crew-list li');
  await expect(rows).toHaveText([/Painter/]);
  await send('mission.started', undefined, { goal: 'Watch the gate' });
  await send('agent.registered', 'guard', { agentName: 'Guard', role: 'Security Engineer' });
  await expect(row).toContainText('Starting');
  // Whoever takes part in no current mission has gone home, unless someone wants to see everybody.
  await expect(page.locator('.crew-list h2')).toHaveText(/Security/);
  await page.getByLabel('Off duty (1)').check();
  await expect(rows).toHaveText([/Guard/, /Painter/]);
  await page.getByLabel('Off duty (1)').uncheck();
  await expect(rows).toHaveText([/Guard/]);
  await send('agent.tool.called', 'guard', { toolName: 'scan_ports', toolCallId: '1' });
  await expect(row).toContainText('Using a tool');
  await expect(row).toContainText('Running scan_ports');

  const notice = page.getByText('Disconnected from the local server');
  await app.evaluate(({ app: electron }) => {
    const backend = electron.getAppMetrics().find((m) => m.name === 'Missionglass backend');
    if (backend) process.kill(backend.pid, 'SIGKILL');
  });
  await expect(notice).toBeVisible();
  await expect(row).toBeVisible();
  await expect(notice).toHaveCount(0);
  // What happens after the connection is back is seen again.
  await send('agent.tool.completed', 'guard', { toolName: 'scan_ports', toolCallId: '1' });
  await expect(row).toContainText('Working');
  await send('agent.failed', 'guard', { error: { code: 'E', message: 'The gate is open' } });
  await expect(row).toContainText('Failed');
  await expect(page.locator('.office-counts')).toContainText('1 needs attention');
});

test('an agent gets an identity, a profile and a team', async ({ desktop }) => {
  const { page } = desktop;
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  const nav = (name: string) => page.locator('nav').getByRole('button', { name, exact: true });

  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('My agents');
  await page.getByText('Metadata and message text').click();
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  const environment = await page.locator('.code pre').first().innerText();
  const env = {
    ...process.env,
    ...Object.fromEntries(
      environment.split('\n').map((line) => line.split('=') as [string, string]),
    ),
  };

  // An identity can be written before the agent has ever run.
  await nav('Agents').click();
  await expect(page.getByText('No agents yet')).toBeVisible();
  await page.getByRole('button', { name: 'Create agent' }).click();
  const studio = page.locator('dialog');
  await studio.getByRole('button', { name: 'Create agent' }).click();
  await expect(studio.getByText('Some fields need attention.')).toBeVisible();
  await studio.getByLabel('Name', { exact: true }).fill('Nova');
  await expect(studio.getByLabel('Agent ID')).toHaveValue('nova');
  await studio.getByLabel('Agent ID').fill('developer');
  await studio.getByLabel('Role').fill('Backend Developer');
  await studio.getByRole('button', { name: 'Personas' }).click();
  await studio.getByRole('button', { name: 'violet' }).click();
  await studio.getByLabel('Tools it may use').fill('search_docs');
  await studio.getByLabel('Tools it may use').press('Enter');
  await studio.getByLabel('Model').fill('declared-model');
  await studio.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByRole('heading', { name: 'Nova', level: 1 })).toBeVisible();
  await expect(page.locator('.profile-head .avatar img')).toBeVisible();
  await expect(page.locator('.panel', { hasText: 'Activity' })).toContainText('Not seen yet');

  // Then the real agents run. The one with an identity is shown under its name and picture.
  await run(process.execPath, ['examples/node-multi-agent/main.ts', '--fast'], { env });
  const activity = page.locator('.panel', { hasText: 'Activity' });
  await expect(activity).toContainText('Completed');
  const configuration = page.locator('.panel', { hasText: 'Configuration' });
  await expect(configuration).toContainText('declared-model');
  await expect(configuration).toContainText('Developer');
  await expect(configuration.locator('tr', { hasText: 'write_code' })).toContainText(
    'Not on the declared list',
  );
  await expect(page.locator('.panel', { hasText: 'Collaboration' })).toContainText('Reviewer');
  await expect(page.locator('.panel', { hasText: 'Performance' })).toContainText('Not reported');

  await nav('Agents').click();
  await expect(page.locator('.agent-card')).toHaveCount(3);
  await expect(page.locator('.agent-card', { hasText: 'No identity yet' })).toHaveCount(2);
  await page.getByLabel('Search agents').fill('backend');
  await expect(page.locator('.agent-card')).toHaveCount(1);
  await page.getByLabel('Search agents').fill('');
  await page.getByLabel('Group by').selectOption('role');
  await expect(page.locator('.group-title', { hasText: 'Backend Developer' })).toBeVisible();

  await nav('Missions').click();
  await page.getByRole('button', { name: 'Slugify' }).click();
  await expect(page.locator('.agent-node')).toHaveCount(3);
  await expect(page.locator('.agent-node', { hasText: 'Nova' }).locator('img')).toHaveCount(1);
  await expect(page.locator('.agent-node img')).toHaveCount(1);
  await page.locator('.agent-node', { hasText: 'Nova' }).locator('.orb').click();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByRole('heading', { name: 'Nova', level: 1 })).toBeVisible();

  // A team, and a mission labelled with it.
  await nav('Teams').click();
  await page.getByRole('button', { name: 'Create team' }).click();
  const team = page.locator('dialog');
  await team.getByLabel('Name', { exact: true }).fill('Builders');
  await team.locator('.member-picker').getByText('Nova').click();
  await team.getByRole('button', { name: 'Create team' }).click();
  await expect(page.locator('.team-card')).toContainText('Builders');
  await expect(page.locator('.team-card .members')).toContainText('Nova');
  await nav('Missions').click();
  await page.getByRole('button', { name: 'Slugify' }).click();
  await page.getByLabel('Team responsible for this mission').selectOption({ label: 'Builders' });
  await nav('Teams').click();
  await expect(page.locator('.team-card .facts .link')).toHaveCount(1);

  // Deleting the identity leaves the recorded agent, without a name of its own.
  await nav('Agents').click();
  await page.locator('.agent-card', { hasText: 'Nova' }).click();
  await page.getByRole('button', { name: 'Delete identity' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete identity' }).click();
  await expect(page.locator('.agent-card', { hasText: 'No identity yet' })).toHaveCount(3);
  await nav('Teams').click();
  await expect(page.locator('.team-card .members')).toContainText('No agents yet');
  expect(problems).toEqual([]);
});

test('a slow answer does not overwrite newer data', async ({ desktop }) => {
  const { page } = desktop;
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Busy computer');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  const environment = await page.locator('.code pre').first().innerText();
  const env = {
    ...process.env,
    ...Object.fromEntries(
      environment.split('\n').map((line) => line.split('=') as [string, string]),
    ),
  };
  await page.locator('nav').getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.getByText('No agents yet')).toBeVisible();
  // Of the first refresh, one part arrives long after the refreshes that follow it.
  let held = false;
  await page.route('**/api/alerts', async (route) => {
    const response = await route.fetch();
    if (!held) {
      held = true;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    await route.fulfill({ response });
  });
  await run(process.execPath, ['examples/node-multi-agent/main.ts', '--fast'], { env });
  await expect(page.locator('.agent-card .badge[data-state="completed"]')).toHaveCount(3);
  await page.waitForTimeout(5000);
  await expect(page.locator('.agent-card .badge[data-state="completed"]')).toHaveCount(3);
});

test('real agent, live view, restart and deletion', async ({ desktop }, info) => {
  let { page } = desktop;
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('My agents');
  await page.getByText('Metadata and message text').click();
  await shot('1-new-project');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Connect agents' })).toBeVisible();
  const environment = await page.locator('.code pre').first().innerText();
  expect(environment).toContain('MISSIONGLASS_API_KEY=mgk_');
  await expect(page.getByText('npm install missionglass')).toBeVisible();
  await page.getByRole('button', { name: 'Python' }).click();
  await expect(page.getByText('pip install missionglass')).toBeVisible();
  await shot('2-connect');

  const env = {
    ...process.env,
    ...Object.fromEntries(
      environment.split('\n').map((line) => line.split('=') as [string, string]),
    ),
  };
  const check = await run(process.execPath, ['packages/sdk-node/dist/check.js'], { env });
  expect(check.stdout).toContain('Connected to "My agents"');
  await expect(page.locator('.connection')).toContainText('just now');

  // The example is a separate program that uses the built SDK, as a user's agent would.
  const agent = run(process.execPath, ['examples/node-multi-agent/main.ts', '--loop', '--fast'], {
    env,
  });
  await page.getByRole('button', { name: 'Missions' }).click();
  await page.getByRole('button', { name: 'Slugify' }).click();
  await expect(page.locator('.agent-node')).toHaveCount(3);
  await agent;
  await expect(page.locator('.workspace > header .badge')).toHaveText('Failed');
  await expect(
    page
      .locator('.inspector')
      .getByText(/keeps sending/)
      .first(),
  ).toBeVisible();
  await shot('3-real-mission');
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await expect(page.getByText('Write slugify(text).')).toBeVisible();

  // The window starts with the office, and in it are the agents of the newest mission.
  page = await desktop.reopen();
  await expect(page.getByRole('heading', { name: 'Agent Alliance' })).toBeVisible();
  await expect(page.locator('.office-counts')).toContainText('3 agents');
  await page.getByRole('button', { name: 'Connect agents' }).click();
  await expect(page.getByText('cannot be shown again')).toBeVisible();
  await expect(page.locator('.code pre').first()).not.toContainText('mgk_');

  await page.getByRole('button', { name: 'Settings' }).click();
  await shot('4-settings');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Overview' }).click();
  await shot('5-overview-light');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Delete project' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to Missionglass' })).toBeVisible();
});

test('agents of other frameworks connect with OpenTelemetry', async ({ desktop }, info) => {
  const { page } = desktop;
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Travel agents');
  await page.getByText('Metadata and message text').click();
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'Other frameworks (OpenTelemetry)' }).click();
  const framework = page.getByLabel('What your agents are built with');
  await framework.selectOption('Google ADK');
  await expect(page.locator('.code pre').first()).toContainText('CAPTURE_MESSAGE_CONTENT');
  await framework.selectOption('LiveKit Agents');
  await expect(page.getByText('ctx.add_shutdown_callback(send_last_steps)')).toBeVisible();
  await framework.selectOption('Pydantic AI');
  await expect(page.getByText('Agent.instrument_all()')).toBeVisible();
  await page.screenshot({ path: info.outputPath('1-connect.png'), fullPage: true });

  const environment = await page.locator('.code pre').first().innerText();
  const setting = (name: string) => new RegExp(`^${name}=(.+)$`, 'm').exec(environment)![1]!;
  const [header, key] = setting('OTEL_EXPORTER_OTLP_TRACES_HEADERS').split('=');
  const response = await fetch(setting('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'), {
    method: 'POST',
    headers: { [header!]: key!, 'Content-Type': 'application/x-protobuf' },
    body: readFileSync('packages/opentelemetry/test/recordings/pydantic-ai.bin'),
  });
  expect(response.status).toBe(200);
  await expect(page.locator('.connection')).toContainText('just now');

  await page.getByRole('button', { name: 'Missions', exact: true }).click();
  await page.getByRole('button', { name: 'What should I pack for Pune?' }).click();
  await expect(page.locator('.agent-node')).toHaveCount(3);
  await expect(page.locator('.workspace > header .badge')).toHaveText('Completed');
  await page.screenshot({ path: info.outputPath('2-mission.png') });
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await expect(page.getByText('How is Pune today?')).toBeVisible();
  await expect(page.getByText('Sunny, 24 degrees.')).toBeVisible();
});

test('a session of Claude Code shows up live', async ({ desktop }, info) => {
  const { page } = desktop;
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Tea shop');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('button', { name: 'Claude Code' }).click();
  await page.getByRole('button', { name: 'Show files and commands' }).click();
  await expect(page.getByText('This project keeps them.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('1-connect.png'), fullPage: true });

  // The settings that people copy are used here as they are.
  const settings = JSON.parse(await page.locator('.code pre').first().innerText());
  const recorded = readFileSync('packages/claude-code/test/recordings/two-helpers.jsonl', 'utf8');
  for (const step of recorded.trim().split('\n')) {
    const [hook] = settings.hooks[JSON.parse(step).hook_event_name] ?? [];
    if (hook) execFileSync('sh', ['-c', hook.hooks[0].command], { input: step });
  }
  await page.getByRole('button', { name: 'Open missions' }).click();
  await page.getByText('Start two general-purpose subagents').first().click();
  await expect(page.getByRole('group', { name: 'general-purpose 2, completed' })).toBeVisible();
  await page.waitForTimeout(800); // The picture is drawn step by step.
  await page.screenshot({ path: info.outputPath('2-network.png') });
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await expect(page.getByText(/^It checks that total\(\)/).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('3-conversation.png') });
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.screenshot({ path: info.outputPath('4-timeline.png') });
});

test('the window is sandboxed and cannot reach the internet', async ({ desktop }) => {
  const { app, page } = desktop;
  await expect(page.getByRole('heading', { name: 'Welcome to Missionglass' })).toBeVisible();
  expect(
    await page.evaluate(() => [
      typeof globalThis.process,
      typeof (globalThis as { require?: unknown }).require,
    ]),
  ).toEqual(['undefined', 'undefined']);
  // Asked from the main process, so this checks the network filter and not only the page's CSP.
  const blocked = await app.evaluate(async ({ session }) => {
    try {
      await session.defaultSession.fetch('https://example.com/');
      return false;
    } catch (error) {
      return String(error).includes('ERR_BLOCKED_BY_CLIENT');
    }
  });
  expect(blocked).toBe(true);
  await page.evaluate("void (location.href = 'https://example.com/')");
  await page.waitForTimeout(300);
  expect(page.url()).toMatch(/^app:\/\/missionglass\//);
});

test('the app recovers when the backend process dies', async ({ desktop }) => {
  const { app, page } = desktop;
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Survivor');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Nobody is here yet')).toBeVisible();
  await expect(page.getByText('Local server running')).toBeVisible();
  const killed = await app.evaluate(({ app: electron }) => {
    const backend = electron.getAppMetrics().find((m) => m.name === 'Missionglass backend');
    return backend ? process.kill(backend.pid, 'SIGKILL') : false;
  });
  expect(killed).toBe(true);
  await expect(page.getByText('Reconnecting to the local server')).toBeVisible();
  await expect(page.getByText('Local server running')).toBeVisible();
  await page.getByRole('button', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Survivor' })).toBeVisible();
});

test('setup steps wait until the server address is known', async ({ desktop }) => {
  const { page } = desktop;
  await page.route('**/api/status', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Connect existing agents' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Quick copier');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Connect agents' })).toBeVisible();
  // Whatever is on screen first must already be complete, because people copy it.
  expect(await page.locator('.code pre').first().innerText()).toMatch(
    /^MISSIONGLASS_ENDPOINT=http:\/\/127\.0\.0\.1:\d+$/m,
  );
  await expect(page.getByText('This build does not include the SDK')).toHaveCount(0);
});
