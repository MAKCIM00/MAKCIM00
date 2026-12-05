#!/usr/bin/env node
/**
 * Генерирует SVG-анимацию «змейка собирает квадратики» для профиля GitHub.
 *
 * Механика:
 *  - змейка ползёт «змейкой» по сетке слева-направо, вверх-вниз по столбцам;
 *  - квадратики-еда разбросаны случайно и при каждом запуске лежат в новых местах;
 *  - когда змейка съела все квадратики и уползла за край, анимация начинается заново
 *    (один бесконечный CSS-цикл, еда снова появляется);
 *  - скорость задаётся длительностью полного прохода: --duration=МИЛЛИСЕКУНДЫ.
 *
 * Фон: если передан --input=file.json с днями контрибуций
 * ({ "days": [{ "date": "2026-12-01", "count": 3, "weekday": 1 }, ...] }),
 * сетка раскрашивается как граф контрибуций. Файла нет — фон будет пустой.
 *
 * Зависимостей нет — только Node.js.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- параметры

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const eq = hit.indexOf('=');
  return eq === -1 ? true : hit.slice(eq + 1);
};

const COLS = 53;
const ROWS = 7;
const CELL = 12;
const GAP = 4;
const PITCH = CELL + GAP;
const PAD = 10;

const BOARD_W = COLS * PITCH - GAP;
const BOARD_H = ROWS * PITCH - GAP;
const WIDTH = BOARD_W + PAD * 2;
const HEIGHT = BOARD_H + PAD * 2;

const duration = Number(arg('duration', 18000));
// доля цикла в конце, когда доска уже пустая: короткая пауза перед новым кругом
const holdShare = 0.04;
const foodCount = Number(arg('food', 14));
const bodyCells = Number(arg('body', 5));
const outDir = String(arg('out-dir', 'dist'));
const inputPath = arg('input', null);
const seed = Number(arg('seed', Date.now() % 2147483647));

if (!Number.isFinite(duration) || duration < 2000) {
  throw new Error(`--duration должен быть >= 2000 мс, получено: ${duration}`);
}

// ---------------------------------------------------------------- случайность

const random = (() => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();

// ---------------------------------------------------------------- геометрия

const center = (c, r) => ({ x: PAD + c * PITCH + CELL / 2, y: PAD + r * PITCH + CELL / 2 });
const topLeft = (c, r) => ({ x: PAD + c * PITCH, y: PAD + r * PITCH });

// порядок обхода: столбец вниз, следующий вверх, и так далее
const walk = [];
for (let c = 0; c < COLS; c++) {
  for (let i = 0; i < ROWS; i++) {
    walk.push({ c, r: c % 2 === 0 ? i : ROWS - 1 - i });
  }
}

// ломаная: вход сверху, обход сетки, выход снизу (хвост и голова прячутся за краем)
const stub = Math.max(CELL, bodyCells * PITCH);
const first = center(walk[0].c, walk[0].r);
const last = center(walk[walk.length - 1].c, walk[walk.length - 1].r);
const points = [
  { x: first.x, y: first.y - stub },
  ...walk.map((cell) => center(cell.c, cell.r)),
  { x: last.x, y: last.y + stub },
];

const travel = [0];
for (let i = 1; i < points.length; i++) {
  const dx = points[i].x - points[i - 1].x;
  const dy = points[i].y - points[i - 1].y;
  travel.push(travel[i - 1] + Math.hypot(dx, dy));
}
const total = travel[travel.length - 1];

const pathData = (() => {
  let d = `M${Math.round(points[0].x)} ${Math.round(points[0].y)}`;
  for (let i = 1; i < points.length; i++) {
    d += points[i].x === points[i - 1].x
      ? `V${Math.round(points[i].y)}`
      : `H${Math.round(points[i].x)}`;
  }
  return d;
})();

// ---------------------------------------------------------------- еда

const eatenIndexes = new Set();
while (eatenIndexes.size < Math.min(foodCount, walk.length)) {
  eatenIndexes.add(Math.floor(random() * walk.length));
}
const food = [...eatenIndexes].sort((a, b) => a - b);

// ---------------------------------------------------------------- фон (контрибуции)

let contributionDays = null;
if (inputPath && existsSync(String(inputPath))) {
  try {
    const parsed = JSON.parse(readFileSync(String(inputPath), 'utf8'));
    const days = Array.isArray(parsed) ? parsed : parsed.days;
    if (Array.isArray(days) && days.length) contributionDays = days;
  } catch (error) {
    console.error(`не удалось прочитать ${inputPath}: ${error.message} — фон будет пустым`);
  }
}

const board = new Array(COLS * ROWS).fill(0);
if (contributionDays) {
  const counts = contributionDays.map((day) => Number(day.count) || 0);
  const max = Math.max(1, ...counts);
  contributionDays.slice(0, COLS * ROWS).forEach((day, index) => {
    const week = Math.floor(index / ROWS);
    const weekday = Number.isInteger(day.weekday) ? day.weekday : index % ROWS;
    const slot = week * ROWS + Math.min(ROWS - 1, Math.max(0, weekday));
    const count = Number(day.count) || 0;
    board[slot] = count === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((count / max) * 4)));
  });
}

// ---------------------------------------------------------------- палитры

const PALETTES = {
  light: {
    empty: '#ebedf0',
    levels: ['#9be9a8', '#40c463', '#30a14e', '#216e39'],
    food: '#e8a33d',
    body: '#8250df',
    head: '#6639ba',
  },
  dark: {
    empty: '#161b22',
    levels: ['#033a16', '#196c2e', '#2ea043', '#56d364'],
    food: '#e3b341',
    body: '#a371f7',
    head: '#d2a8ff',
  },
};

// ---------------------------------------------------------------- рендер

const percent = (value) => {
  const clamped = Math.min(100, Math.max(0, value));
  return `${clamped.toFixed(3).replace(/\.?0+$/, '') || '0'}%`;
};

const dashGap = total + 200;

function render(palette) {
  const cells = [];
  for (let week = 0; week < COLS; week++) {
    for (let weekday = 0; weekday < ROWS; weekday++) {
      const level = board[week * ROWS + weekday];
      if (!level) continue;
      const { x, y } = topLeft(week, weekday);
      cells.push(
        `<rect class="l${level}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2"/>`,
      );
    }
  }

  const squares = [];
  const rules = [];
  food.forEach((index, number) => {
    const { c, r } = walk[index];
    const { x, y } = topLeft(c, r);
    const eatenAt = (travel[index + 1] / total) * 100 * (1 - holdShare);
    const gone = Math.min(99.5, eatenAt + 0.7);
    squares.push(`<rect class="f f${number}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2"/>`);
    rules.push(
      `@keyframes f${number}{0%,${percent(eatenAt)}{opacity:1}${percent(gone)},100%{opacity:0}}`,
    );
    rules.push(`.f${number}{animation-name:f${number}}`);
  });

  // Змейка = цепочка сегментов на одной и той же ломаной: каждый сегмент это
  // короткий штрих, сдвинутый по длине пути ровно на один шаг сетки. Так тело
  // «ползёт» за головой без пошаговых keyframes.
  const dashLength = 2;
  const stopAt = `${percent((1 - holdShare) * 100)}{stroke-dashoffset:`;
  const segments = [];
  const segmentRules = [`.s{fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:${dashLength} ${dashGap}}`];
  for (let i = 0; i < bodyCells; i++) {
    const isHead = i === 0;
    const start = dashLength + i * PITCH;
    segments.push(`<path class="s s${i}" d="${pathData}"/>`);
    segmentRules.push(
      `.s${i}{stroke:var(--${isHead ? 'head' : 'body'});stroke-width:${isHead ? 13 : 10};animation:p${i} ${duration}ms linear infinite}`,
    );
    segmentRules.push(
      `@keyframes p${i}{0%{stroke-dashoffset:${start}}${stopAt}${start - total}}100%{stroke-dashoffset:${start - total}}}`,
    );
  }

  const style = [
    `:root{--empty:${palette.empty};--l1:${palette.levels[0]};--l2:${palette.levels[1]};--l3:${palette.levels[2]};--l4:${palette.levels[3]};--food:${palette.food};--body:${palette.body};--head:${palette.head}}`,
    '.l1{fill:var(--l1)}.l2{fill:var(--l2)}.l3{fill:var(--l3)}.l4{fill:var(--l4)}',
    `.f{fill:var(--food);animation:${duration}ms linear infinite both}`,
    ...rules,
    ...segmentRules,
  ].join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="snake collecting squares">`,
    '<title>Змейка собирает квадратики</title>',
    `<style>${style}</style>`,
    `<defs><pattern id="board" x="${PAD}" y="${PAD}" width="${PITCH}" height="${PITCH}" patternUnits="userSpaceOnUse">`,
    `<rect width="${CELL}" height="${CELL}" rx="2" fill="var(--empty)"/></pattern></defs>`,
    `<rect x="${PAD}" y="${PAD}" width="${BOARD_W}" height="${BOARD_H}" fill="url(#board)"/>`,
    ...cells,
    ...squares,
    ...segments,
    '</svg>',
  ].join('');
}

mkdirSync(outDir, { recursive: true });

const files = [
  ['github-contribution-grid-snake.svg', 'light'],
  ['github-contribution-grid-snake-dark.svg', 'dark'],
];

for (const [name, palette] of files) {
  const svg = render(PALETTES[palette]);
  writeFileSync(join(outDir, name), svg, 'utf8');
  console.log(`${join(outDir, name)}  ${(svg.length / 1024).toFixed(1)} KB`);
}

console.log(
  `seed=${seed} duration=${duration}ms food=${food.length} cells=${walk.length} background=${contributionDays ? 'contributions' : 'empty'}`,
);
