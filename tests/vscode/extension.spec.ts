import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type Editor } from './launch';

const sidebar = ({ page }: Editor) =>
  page.locator('.activitybar').getByRole('tab', { name: 'Missionglass' });
const view = ({ page }: Editor, name: string) => page.getByRole('tree', { name });
const record = ({ dataFolder }: Editor) =>
  JSON.parse(readFileSync(join(dataFolder, 'vscode-server.json'), 'utf8')) as {
    endpoint: string;
    pid: number;
    token: string;
  };

/** Creates a project in the tab, as a person would, and returns what the setup steps say. */
async function connect({ tab }: Editor) {
  await tab.getByRole('button', { name: 'Connect existing agents' }).click();
  await tab.getByPlaceholder('Checkout agents').fill('Shop');
  await tab.getByRole('radio', { name: 'Metadata and message text' }).check();
  await tab.locator('dialog button.primary').click();
  const steps = (await tab.locator('.code pre').first().textContent()) ?? '';
  const value = (name: string) => new RegExp(`^${name}=(.+)$`, 'm').exec(steps)![1]!;
  const projectId = value('MISSIONGLASS_PROJECT_ID');
  const endpoint = value('MISSIONGLASS_ENDPOINT');
  const key = value('MISSIONGLASS_API_KEY');
  const send = async (...events: Record<string, unknown>[]) => {
    const response = await fetch(`${endpoint}/v1/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: events.map((event) => ({
          schemaVersion: '1.0',
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          projectId,
          missionId: 'checkout',
          ...event,
        })),
      }),
    });
    expect(response.status).toBe(202);
  };
  return { endpoint, send };
}
const message = (text: string) => ({
  eventType: 'agent.message.sent',
  agentId: 'planner',
  receiverAgentId: 'writer',
  payload: { message: text },
});

test('nothing starts before the first use, and the demo says that it is simulated', async ({
  editor,
}, info) => {
  const { page, tab, dataFolder } = editor;
  await expect(page.locator('.statusbar')).toBeVisible();
  await page.waitForTimeout(3000);
  expect(existsSync(dataFolder)).toBe(false);

  await sidebar(editor).click();
  await expect(page.getByRole('button', { name: 'Explore Demo' })).toBeVisible();
  await page.getByRole('button', { name: 'Explore Demo' }).click();
  await expect(tab.locator('.agent-node')).toHaveCount(4);
  await expect(tab.locator('.demo-banner')).toContainText('Simulated data');
  await expect(view(editor, 'Missions')).toContainText('simulated · running');
  await page.screenshot({ path: info.outputPath('demo.png') });
});

test('a real agent shows up live, and an alert opens its evidence', async ({ editor }, info) => {
  const { page, tab } = editor;
  await editor.command('Missionglass: Open');
  const { endpoint, send } = await connect(editor);
  expect(endpoint).toBe(record(editor).endpoint);
  await sidebar(editor).click();

  await send({ eventType: 'mission.started', payload: { goal: 'Sell shoes' } });
  await expect(view(editor, 'Missions')).toContainText('Sell shoes');
  await view(editor, 'Missions').getByText('Sell shoes').click();
  await expect(tab.locator('.workspace h1')).toHaveText('Sell shoes');

  for (let i = 0; i < 4; i++) await send(message('Is the cart ready?'));
  await expect(tab.locator('.agent-node')).toHaveCount(2);
  const alert = view(editor, 'Open Alerts').getByRole('treeitem').first();
  await expect(alert).toBeVisible();
  await expect(page.locator('.statusbar')).toContainText(/Missionglass\s*1/);
  await alert.click();
  await expect(tab.getByRole('heading', { name: 'Evidence' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('evidence.png') });
  // Dealing with it in the tab takes it out of the sidebar as well.
  await tab.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(alert).toHaveCount(0);
});

test('one click sets up the open folder and shows its first mission', async ({ editor }, info) => {
  const { page, tab, work } = editor;
  writeFileSync(join(work, 'package.json'), '{ "name": "shop" }');
  // As if it were installed already, so that the test needs no network.
  for (const part of ['package.json', 'dist'])
    cpSync(resolve('packages/sdk-node', part), join(work, 'node_modules/missionglass', part), {
      recursive: true,
    });
  await sidebar(editor).click();
  await page.getByRole('button', { name: 'Set Up This Folder' }).last().click();
  const dialog = page.locator('.monaco-dialog-box');
  await expect(dialog).toContainText('Add .env to .gitignore');
  await expect(dialog).toContainText('Create and run missionglass-example.mjs');
  await page.screenshot({ path: info.outputPath('confirm.png') });
  expect(readdirSync(work).sort()).toEqual(['node_modules', 'package.json']);
  await dialog.getByRole('button', { name: 'Keep Message Text' }).click();

  await expect(tab.locator('.workspace h1')).toHaveText('Summarise the weekly report');
  await expect(tab.locator('.agent-node')).toHaveCount(2);
  await expect(view(editor, 'Missions')).toContainText('completed · 2 agents');
  await page.screenshot({ path: info.outputPath('set-up.png') });
  await tab
    .getByRole('tab', { name: 'Conversation' })
    .or(tab.getByRole('button', { name: 'Conversation' }))
    .first()
    .click();
  await expect(tab.locator('main')).toContainText('Done, in 6 words.');
  expect(readFileSync(join(work, '.gitignore'), 'utf8')).toBe('.env\n');
  expect(readFileSync(join(work, '.env'), 'utf8')).toContain(record(editor).endpoint);
  await page.getByRole('button', { name: 'Open the Example' }).click();
  await expect(page.locator('.tab', { hasText: 'missionglass-example.mjs' })).toBeVisible();

  // Again, it keeps the project and changes nothing in the folder.
  const before = readFileSync(join(work, '.env'), 'utf8');
  await editor.command('Missionglass: Set Up This Folder');
  await expect(dialog).toContainText('Keep using the project “work”');
  await dialog.getByRole('button', { name: 'Set Up', exact: true }).click();
  await expect(view(editor, 'Missions').getByText('Summarise the weekly report')).toHaveCount(2);
  expect(readFileSync(join(work, '.env'), 'utf8')).toBe(before);
});

test.describe('in a folder that is not trusted', () => {
  test.use({ trusted: false });
  test('the setup runs nothing', async ({ editor }) => {
    const { page, work } = editor;
    writeFileSync(join(work, 'package.json'), '{ "name": "shop" }');
    await editor.command('Missionglass: Set Up This Folder');
    await expect(page.locator('.notification-toast')).toContainText('only does it in a folder you');
    await expect(page.locator('.monaco-dialog-box')).toHaveCount(0);
    expect(readdirSync(work)).toEqual(['package.json']);
  });
});

test('the tab has no network access and never sees the token', async ({ editor }) => {
  const { page, tab, dataFolder } = editor;
  await editor.command('Missionglass: Open');
  await expect(tab.getByRole('heading', { name: 'Welcome to Missionglass' })).toBeVisible();
  const { endpoint, token } = record(editor);
  const frame = page.frames().find((f) => f.name().endsWith('-frame'))!;
  const reach = (url: string) =>
    frame.evaluate(
      (address) =>
        fetch(address).then(
          () => 'reached',
          () => 'blocked',
        ),
      url,
    );
  expect(await reach(`${endpoint}/health`)).toBe('blocked');
  expect(await reach('https://example.com/')).toBe('blocked');
  expect((await fetch(`${endpoint}/health`)).status).toBe(200);
  const seen = await frame.evaluate<string>(
    'window.missionglass.getBackend().then((state) => JSON.stringify(state))',
  );
  expect(seen).toContain('"phase":"ready"');
  expect(seen).not.toContain(token);
  if (process.platform !== 'win32')
    expect(statSync(join(dataFolder, 'vscode-server.json')).mode & 0o777).toBe(0o600);
});

test('it recovers when the server dies, and comes back after a reload', async ({ editor }) => {
  const { page, tab } = editor;
  await editor.command('Missionglass: Open');
  const { send } = await connect(editor);
  await send({ eventType: 'mission.started', payload: { goal: 'Sell shoes' } });
  const { pid } = record(editor);
  process.kill(pid, 'SIGKILL');
  await expect(tab.locator('.health')).toHaveAttribute('data-connection', 'lost');
  await expect(tab.locator('.health')).toHaveAttribute('data-connection', 'live');
  const next = record(editor);
  expect(next.pid).not.toBe(pid);

  // The server outlives the window that started it, so a reload interrupts no agent.
  await editor.command('Developer: Reload Window');
  await page.waitForTimeout(1000);
  await expect(tab.getByRole('button', { name: 'Overview' })).toBeVisible({ timeout: 25_000 });
  await expect(tab.locator('.health')).toHaveAttribute('data-connection', 'live');
  await expect(tab.locator('main')).toContainText('Sell shoes');
  expect(record(editor).pid).toBe(next.pid);
});

test.describe('in a light theme', () => {
  test.use({
    settings: { 'workbench.colorTheme': 'Default Light Modern', 'files.simpleDialog.enable': true },
  });
  test('the tab follows it, and an export asks where to save', async ({ editor }, info) => {
    const { page, tab, dataFolder } = editor;
    await editor.command('Missionglass: Open');
    await expect(tab.locator('html')).toHaveAttribute('data-theme', 'light');
    await connect(editor);
    await tab.getByRole('button', { name: 'Settings' }).click();
    await expect(tab.getByText('This tab has no network access')).toBeVisible();
    await page.screenshot({ path: info.outputPath('light.png') });
    await tab.getByRole('button', { name: 'Export' }).click();
    const path = page.locator('.quick-input-widget input').first();
    await expect(path).toHaveValue(new RegExp(homedir()));
    await path.fill(join(dataFolder, 'shop.ndjson'));
    await page.locator('.quick-input-widget').getByRole('button', { name: 'OK' }).click();
    await expect.poll(() => readdirSync(dataFolder)).toContain('shop.ndjson');
    await expect
      .poll(() => readFileSync(join(dataFolder, 'shop.ndjson'), 'utf8'))
      .toContain('"name":"Shop"');
  });
});
