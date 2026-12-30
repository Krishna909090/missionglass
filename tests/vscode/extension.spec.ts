import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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
  await expect(tab.locator('.office-counts')).toContainText('4 agents');
  await expect(tab.locator('.demo-banner')).toContainText('Simulated data');
  await expect(view(editor, 'Missions')).toContainText('simulated · running');
  await page.screenshot({ path: info.outputPath('demo.png') });
});

test('the office opens in the tab and shows who is at work', async ({ editor }, info) => {
  const { page, tab } = editor;
  const problems: string[] = [];
  page.on('console', (message) => {
    // Only what the page itself reports. VS Code writes errors of its own.
    if (message.type() === 'error' && /Content Security Policy|webview\//.test(message.text()))
      problems.push(message.text());
  });
  await sidebar(editor).click();
  await page.getByRole('button', { name: 'Explore Demo' }).click();
  await expect(tab.getByRole('heading', { name: 'Agent Alliance' })).toBeVisible();
  await expect(tab.locator('.office-counts')).toContainText('4 agents');
  // The part that draws is a file of its own, which the tab has to be allowed to load.
  const picture = tab.locator('.office canvas');
  await expect(picture.or(tab.locator('.crew-list')).first()).toBeVisible();
  await expect(tab.getByText('stopped drawing')).toHaveCount(0);
  if (await picture.isVisible())
    await expect(tab.locator('.office-tags li', { hasText: 'Nova' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('office.png') });
  await tab.getByRole('button', { name: 'List', exact: true }).click();
  await tab.locator('.crew-list button', { hasText: 'Alex' }).click();
  await expect(tab.locator('.agent-panel')).toContainText('System Architect');
  await page.screenshot({ path: info.outputPath('agent.png') });
  expect(problems).toEqual([]);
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

/** Does what Claude Code does at a step: it runs the commands that its settings have for it. */
function claudeCode({ work }: Editor) {
  const session = randomUUID();
  let prompt = '';
  const step = (name: string, more: Record<string, unknown> = {}) => {
    const { hooks } = JSON.parse(readFileSync(join(work, SETTINGS), 'utf8')) as {
      hooks: Record<string, { hooks: { command: string }[] }[]>;
    };
    const input = JSON.stringify({
      session_id: session,
      prompt_id: prompt,
      cwd: work,
      hook_event_name: name,
      ...more,
    });
    for (const { command } of hooks[name]!.flatMap((group) => group.hooks))
      expect(execFileSync('sh', ['-c', command], { input }).toString()).toBe('');
  };
  return {
    begin(text: string) {
      prompt = randomUUID();
      step('UserPromptSubmit', { prompt: text });
    },
    step,
  };
}
const SETTINGS = '.claude/settings.local.json';
/** The task as the office names it. Choosing it opens everything that was recorded of it. */
const task = ({ tab }: Editor, title: string) =>
  tab.locator('.office-side .rows').getByRole('button', { name: title });

test('one click connects Claude Code, and each task shows up by itself', async ({
  editor,
}, info) => {
  const { page, tab, work } = editor;
  mkdirSync(join(work, '.claude'));
  const own = '{\n  "permissions": {\n    "allow": [\n      "Bash(npm test *)"\n    ]\n  }\n}\n';
  writeFileSync(join(work, SETTINGS), own);
  await sidebar(editor).click();
  await page.getByRole('button', { name: 'Connect Claude Code' }).last().click();
  const dialog = page.locator('.monaco-dialog-box');
  await expect(dialog).toContainText('Add .claude/settings.local.json to .gitignore');
  await page.screenshot({ path: info.outputPath('ask.png') });
  expect(readFileSync(join(work, SETTINGS), 'utf8')).toBe(own);
  await dialog.getByRole('button', { name: 'Show Files and Commands' }).click();
  await expect(tab.locator('aside select')).toContainText('work (Claude Code)');
  await expect.poll(() => readFileSync(join(work, SETTINGS), 'utf8')).toContain('UserPromptSubmit');
  expect(readFileSync(join(work, '.gitignore'), 'utf8')).toBe(`${SETTINGS}\n`);

  const claude = claudeCode(editor);
  const atDesk = tab.locator('.office-tags li, .crew-list li', { hasText: 'Claude Code' });
  claude.begin('Fix the price of the tea');
  await expect(tab.locator('.office-counts')).toContainText('1 agent');
  await expect(atDesk).toBeVisible();
  await page.screenshot({ path: info.outputPath('office.png') });
  await task(editor, 'Fix the price of the tea').click();
  await expect(tab.locator('.workspace h1')).toHaveText('Fix the price of the tea');
  const why = 'I run the tests first, to see what is wrong.';
  const written = 'I run the **tests** first, to see what is `wrong`.';
  claude.step('MessageDisplay', { message_id: 'm1', index: 0, final: true, delta: written });
  claude.step('PreToolUse', {
    tool_name: 'Bash',
    tool_use_id: 't1',
    tool_input: { command: 'npm test', description: 'Look for the mistake' },
  });
  const output = Array.from({ length: 20 }, (_, i) => `tea ${i + 1}`).join('\n');
  claude.step('PostToolUse', {
    tool_name: 'Bash',
    tool_use_id: 't1',
    tool_response: { stdout: output, stderr: '' },
  });
  await expect(tab.locator('.now')).toHaveText(`Claude Code: ${why}`);
  await tab.getByRole('button', { name: 'Conversation' }).click();
  await expect(tab.locator('.messages')).toContainText('Note while working');
  await expect(tab.locator('.messages .written code')).toHaveText('wrong');
  await tab.getByRole('button', { name: 'Timeline' }).click();
  await expect(tab.locator('.timeline li', { hasText: why })).toContainText('wrote a note');
  // The command and what it printed can be read without a click.
  const ran = tab.locator('.timeline li', { hasText: 'called Bash' });
  await expect(ran).toContainText('Look for the mistake');
  await expect(ran.locator('.lines')).toHaveText('npm test');
  const printed = tab.locator('.timeline li', { hasText: 'Bash finished' }).locator('.lines');
  await expect(printed).toHaveText(/^tea 1\s.*… 12 more lines ….*\stea 20$/s);
  await page.screenshot({ path: info.outputPath('live.png') });

  // The office goes on to the next task, unless the person has gone somewhere else.
  await tab.getByRole('button', { name: 'Office', exact: true }).click();
  claude.begin('Now add green tea');
  await expect(task(editor, 'Now add green tea')).toBeVisible();
  await tab.getByRole('button', { name: 'Settings' }).click();
  claude.begin('Write a test for it');
  await expect(view(editor, 'Missions')).toContainText('Write a test for it');
  await expect(tab.getByRole('heading', { name: 'Settings' })).toBeVisible();

  // Closed by the person, the tab does not come back by itself.
  const mine = page.locator('.tab', { hasText: 'Missionglass' });
  await expect(mine).toHaveCount(1);
  await editor.command('View: Close Editor');
  await expect(mine).toHaveCount(0);
  claude.begin('Say thanks');
  await expect(view(editor, 'Missions')).toContainText('Say thanks');
  await page.waitForTimeout(1000);
  await expect(mine).toHaveCount(0);

  // In a new window it opens next to the work, and the cursor stays where it is.
  await editor.command('Developer: Reload Window');
  await page.waitForTimeout(1000);
  await expect(view(editor, 'Missions')).toContainText('Say thanks', { timeout: 25_000 });
  await editor.command('File: New Untitled Text File');
  await page.keyboard.type('tea ');
  claude.begin('Look at the shop');
  await expect(task(editor, 'Look at the shop')).toBeVisible();
  await page.keyboard.type('time');
  await expect(page.locator('.view-lines').first()).toHaveText('tea time');
  await expect(atDesk).toBeVisible();
  await page.screenshot({ path: info.outputPath('beside.png') });

  const item = page.locator('.statusbar').getByRole('button', { name: 'Claude Code' });
  await item.click();
  await dialog.getByRole('button', { name: 'Disconnect' }).click();
  await expect.poll(() => readFileSync(join(work, SETTINGS), 'utf8')).toBe(own);
  await expect(item).toHaveCount(0);
});

test('Claude Code keeps its project, also with a new key or a new connection', async ({
  editor,
}, info) => {
  const { page, tab, work } = editor;
  const dialog = page.locator('.monaco-dialog-box');
  const settings = () => readFileSync(join(work, SETTINGS), 'utf8');
  await editor.command('Missionglass: Connect Claude Code');
  await expect(dialog).toContainText('Create a project');
  await dialog.getByRole('button', { name: 'Show Files and Commands' }).click();

  // Nothing is missing, so nothing asks for an agent to be created.
  const waits = tab.getByRole('heading', { name: 'Claude Code is connected' });
  await expect(waits).toBeVisible();
  await tab.getByRole('button', { name: 'Connect agents' }).click();
  await expect(waits).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Make a new key' })).toHaveCount(0);

  await tab.getByRole('button', { name: 'Python', exact: true }).click();
  const before = settings();
  await tab.getByRole('button', { name: 'Make a new key' }).click();
  await tab.locator('dialog').getByRole('button', { name: 'Make a new key' }).click();
  await expect.poll(settings).not.toBe(before);

  await tab.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(waits).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Create agent' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('waits.png') });
  // Whoever waits on another page is taken to the office when the first task begins.
  claudeCode(editor).begin('Count the tea');
  await expect(task(editor, 'Count the tea')).toBeVisible();

  const item = page.locator('.statusbar').getByRole('button', { name: 'Claude Code' });
  await item.click();
  await dialog.getByRole('button', { name: 'Disconnect' }).click();
  await expect.poll(settings).not.toContain('UserPromptSubmit');
  await editor.command('Missionglass: Connect Claude Code');
  await expect(dialog).toContainText('Go on with the project “work (Claude Code)”');
  await dialog.getByRole('button', { name: 'Show Files and Commands' }).click();
  await expect.poll(settings).toContain('UserPromptSubmit');
  claudeCode(editor).begin('Count it again');
  await expect(task(editor, 'Count it again')).toBeVisible();
  await expect(tab.locator('aside select option')).toHaveCount(1);
});

test('the tab starts with the project of the open folder', async ({ editor }) => {
  const { page, tab } = editor;
  await editor.command('Missionglass: Open');
  await connect(editor);
  await editor.command('Missionglass: Connect Claude Code');
  const dialog = page.locator('.monaco-dialog-box');
  await dialog.getByRole('button', { name: 'Names and Times Only' }).click();
  const chosen = tab.locator('aside select option:checked');
  await expect(chosen).toHaveText('work (Claude Code)');
  await editor.command('View: Close Editor');
  await expect(page.locator('.tab', { hasText: 'Missionglass' })).toHaveCount(0);

  await editor.command('Missionglass: Open');
  await expect(tab.getByRole('heading', { name: 'Claude Code is connected' })).toBeVisible();
  await expect(chosen).toHaveText('work (Claude Code)');
});

test('it notices when Claude Code works in the open folder', async ({ editor }, info) => {
  const { page, work, claudeFolder, dataFolder } = editor;
  await expect(page.locator('.statusbar')).toBeVisible();
  const sessions = join(claudeFolder, 'projects', realpathSync(work).replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, `${randomUUID()}.jsonl`), 'not for others');
  const toast = page.locator('.notification-toast');
  await expect(toast).toContainText('Claude Code is working in “work”.');
  await page.screenshot({ path: info.outputPath('offer.png') });
  // To offer something is no reason to start the server.
  expect(existsSync(dataFolder)).toBe(false);
  // Whoever misses the message still finds the option in the status bar.
  await toast.hover();
  await toast.getByRole('button', { name: /Clear Notification/ }).click();
  await expect(toast).toHaveCount(0);
  const item = page.locator('.statusbar').getByRole('button', { name: 'Claude Code' });
  await expect(item).toContainText('Connect Claude Code');
  await page.screenshot({ path: info.outputPath('later.png') });
  await item.click();
  await page.locator('.monaco-dialog-box').getByRole('button', { name: 'Names and Times' }).click();
  await expect(item).not.toContainText('Connect');
  await expect.poll(() => existsSync(join(work, SETTINGS))).toBe(true);
  const { tab } = editor;
  const claude = claudeCode(editor);
  claude.begin('This is private');
  await task(editor, 'Work in work').click();
  await expect(tab.locator('.workspace h1')).toHaveText('Work in work');

  // Whoever chose that is told why there is so little to read, and can change it on the spot.
  const run = (id: string) =>
    claude.step('PreToolUse', {
      tool_name: 'Bash',
      tool_use_id: id,
      tool_input: { command: `echo ${id}` },
    });
  run('hidden');
  const hint = tab.locator('.names-only');
  await expect(hint).toContainText('You see names and times only.');
  await page.screenshot({ path: info.outputPath('names-only.png') });
  await hint.getByRole('button', { name: 'Show files and commands' }).click();
  await expect(hint).toContainText('New steps show everything.');
  run('shown');
  await tab.getByRole('button', { name: 'Timeline' }).click();
  await expect(tab.locator('.timeline .lines')).toHaveText(['echo shown']);
  claude.begin('Everything is kept now');
  await tab.getByRole('button', { name: 'Office', exact: true }).click();
  await task(editor, 'Everything is kept now').click();
  await expect(tab.locator('.workspace h1')).toHaveText('Everything is kept now');
  await expect(hint).toHaveCount(0);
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
