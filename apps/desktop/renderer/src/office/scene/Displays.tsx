import { useEffect, useMemo } from 'react';
import { CanvasTexture, SRGBColorSpace, type Texture } from 'three';
import type { MissionReport, RoomReport } from '../crew';
import { missionTable, type Floor } from '../floor';
import { LOOK_TONES, type Look, type Mood } from '../look';
import { FONT } from './Building';
import { displayOf, MISSION_DISPLAY } from './Rooms';

const GROUND = '#0a1218';
const INK = '#eef4f7';
const QUIET = '#8ea3b0';
const MOODS: Record<Mood, { word: string; color: string | null }> = {
  off: { word: 'Standing by', color: QUIET },
  active: { word: 'Active', color: null },
  done: { word: 'Completed', color: '#6fdc98' },
  alarm: { word: 'Failure', color: '#ff7a74' },
};

/** Screens with real figures. Everything on them is counted from events. */
export function Displays({
  floor,
  reports,
  mission,
}: {
  floor: Floor;
  reports: readonly RoomReport[];
  mission: MissionReport;
}) {
  const board = floor.rooms.find((room) => room.id === 'mission')!;
  return (
    <>
      {floor.rooms.map((room) => {
        const report = reports.find((r) => r.room === room.id);
        if (!report) return null;
        const { x, y, z, w, h } = displayOf(room);
        return (
          <Panel
            key={room.id}
            at={[x, y, z]}
            size={[w, h]}
            text={JSON.stringify([room.color, report])}
            paint={paintRoom}
          />
        );
      })}
      <Panel
        at={[missionTable(floor).x, MISSION_DISPLAY.y, board.back + MISSION_DISPLAY.z]}
        size={[MISSION_DISPLAY.w, MISSION_DISPLAY.h]}
        text={JSON.stringify([board.color, mission])}
        paint={paintMission}
      />
    </>
  );
}

/** Painted again only when its text is another one. */
function Panel({
  at,
  size,
  text,
  paint,
}: {
  at: [number, number, number];
  size: [number, number];
  text: string;
  paint: (text: string) => Texture;
}) {
  const texture = useMemo(() => paint(text), [text, paint]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh position={at} raycast={() => null}>
      <planeGeometry args={size} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

function canvasOf(width: number, height: number, color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = GROUND;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = color;
  context.globalAlpha = 0.55;
  context.lineWidth = 6;
  context.strokeRect(3, 3, width - 6, height - 6);
  context.globalAlpha = 1;
  const write = (words: string, x: number, y: number, size: number, tone = INK, weight = 600) => {
    context.font = `${weight} ${size}px ${FONT}`;
    context.fillStyle = tone;
    context.fillText(words, x, y, width - x - 24);
  };
  const texture = () => {
    const result = new CanvasTexture(canvas);
    result.colorSpace = SRGBColorSpace;
    result.anisotropy = 8;
    return result;
  };
  return { context, write, texture };
}

function paintRoom(text: string) {
  const [color, { mood, active, agents, calls, failures }] = JSON.parse(text) as [
    string,
    RoomReport,
  ];
  const { context, write, texture } = canvasOf(560, 314, color);
  const { word, color: tone } = MOODS[mood];
  context.fillStyle = tone ?? color;
  context.beginPath();
  context.arc(52, 66, 15, 0, Math.PI * 2);
  context.fill();
  write(agents === 0 ? 'Empty' : word, 84, 84, 52, tone ?? color);
  write(`${active}/${agents}`, 36, 192, 84, INK, 650);
  const figures = context.measureText(`${active}/${agents}`).width;
  write('active', 36 + figures + 18, 192, 40, QUIET, 500);
  write(`${calls} tool calls`, 36, 268, 40, QUIET, 500);
  if (failures > 0) write(`${failures} failed`, 340, 268, 40, '#ff7a74');
  return texture();
}

/** The colours of the states on a dark screen. All others are grey. */
const TONES: Partial<Record<(typeof LOOK_TONES)[Look], string>> = {
  working: '#45d6c0',
  thinking: '#b79bff',
  communicating: '#6fb1ff',
  waiting: '#ffc24d',
  failed: '#ff6a64',
  completed: '#6fdc98',
};

function paintMission(text: string) {
  const [color, { title, status, mood, looks, figures, note }] = JSON.parse(text) as [
    string,
    MissionReport,
  ];
  const { context, write, texture } = canvasOf(1120, 543, color);
  const tone = MOODS[mood].color ?? color;
  context.fillStyle = tone;
  context.fillRect(0, 0, 16, 543);
  write(status, 64, 92, 44, tone, 600);
  context.font = `650 74px ${FONT}`;
  const lines = [''];
  for (const word of title.split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (context.measureText(longer).width <= 980) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  if (lines.length > 2) lines[1] += ' …';
  lines.slice(0, 2).forEach((words, i) => write(words, 64, 192 + i * 84, 74, INK, 650));
  // One field for everyone who takes part, in the colour of what they are doing.
  const width = Math.min(150, (992 + 12) / looks.length - 12);
  looks.forEach((look, i) => {
    context.fillStyle = TONES[LOOK_TONES[look]] ?? '#4d5b66';
    context.fillRect(64 + i * (width + 12), 336, width, 26);
  });
  write(figures, 64, 424, 42, QUIET, 500);
  if (note) write(note, 64, 496, 46, '#ffc24d');
  return texture();
}
