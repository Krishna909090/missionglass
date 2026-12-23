#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { Missionglass } from './index';

const yesNo = (on: boolean) => (on ? 'kept' : 'not kept');
try {
  // Values that are already set win over the file.
  if (existsSync('.env')) process.loadEnvFile('.env');
  const glass = new Missionglass();
  const { projectName, projectId, capture } = await glass.ping();
  console.log(`Connected to "${projectName}" (${projectId}) at ${glass.endpoint}.`);
  console.log(
    `This project's capture settings: messages ${yesNo(capture.messageContent)}, ` +
      `tool inputs ${yesNo(capture.toolInputs)}, tool outputs ${yesNo(capture.toolOutputs)}.`,
  );
  console.log('No event was sent.');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
