import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, test } from './launch';

const run = promisify(execFile);

test('first launch, demo, alert evidence and replay', async ({ desktop }, info) => {
  const { page } = desktop;
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

  await expect(page.getByRole('heading', { name: 'Welcome to AgentRadar' })).toBeVisible();
  await shot('1-welcome');
  await page.getByRole('button', { name: 'Explore demo' }).click();
  await expect(page.getByText('Simulated data')).toBeVisible();
  await expect(page.locator('.agent-node')).toHaveCount(4);
  await expect(page.locator('header .badge')).toHaveText('Completed', { timeout: 20_000 });
  await expect(page.locator('.talk')).toHaveCount(6);
  await shot('2-network');

  await page.getByRole('button', { name: /Reviewer keeps sending Developer/ }).click();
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
  expect(environment).toContain('AGENTRADAR_API_KEY=ark_');
  await expect(page.getByText(/npm install ".*agentradar-sdk-.*\.tgz"/)).toBeVisible();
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
  await expect(page.locator('header .badge')).toHaveText('Failed');
  await expect(
    page
      .locator('.inspector')
      .getByText(/keeps sending/)
      .first(),
  ).toBeVisible();
  await shot('3-real-mission');
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await expect(page.getByText('Write slugify(text).')).toBeVisible();

  page = await desktop.reopen();
  await expect(page.getByRole('heading', { name: 'My agents' })).toBeVisible();
  await page.getByRole('button', { name: 'Connect agents' }).click();
  await expect(page.getByText('cannot be shown again')).toBeVisible();
  await expect(page.locator('.code pre').first()).not.toContainText('ark_');

  await page.getByRole('button', { name: 'Settings' }).click();
  await shot('4-settings');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Overview' }).click();
  await shot('5-overview-light');
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Delete project' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to AgentRadar' })).toBeVisible();
});

test('the window is sandboxed and cannot reach the internet', async ({ desktop }) => {
  const { app, page } = desktop;
  await expect(page.getByRole('heading', { name: 'Welcome to AgentRadar' })).toBeVisible();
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
  expect(page.url()).toMatch(/^app:\/\/agentradar\//);
});

test('the app recovers when the backend process dies', async ({ desktop }) => {
  const { app, page } = desktop;
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Survivor');
  await page.locator('dialog').getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('No missions yet')).toBeVisible();
  await expect(page.getByText('Local server running')).toBeVisible();
  const killed = await app.evaluate(({ app: electron }) => {
    const backend = electron.getAppMetrics().find((m) => m.name === 'AgentRadar backend');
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
    /^AGENTRADAR_ENDPOINT=http:\/\/127\.0\.0\.1:\d+$/m,
  );
  await expect(page.getByText('This build does not include the SDK')).toHaveCount(0);
});
