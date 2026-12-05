#!/usr/bin/env node
/**
 * Генерирует SVG-анимацию «змейка собирает квадратики» для профиля GitHub.
 *
 * Как это работает:
 *  - квадратики-еда разбросаны по доске (по одному в своей вертикальной полосе,
 *    чтобы они не сбивались в кучу);
 *  - змейка выезжает слева и едет к ближайшему квадратику, поворачивая на сетке,
 *    съедает его, затем едет к следующему — как в игре, а не построчным сканером;
 *  - съев всё, уползает за правый край;
 *  - за один цикл анимации проигрывается несколько таких «кругов», и в каждом
 *    круге квадратики лежат в новых местах, после чего всё повторяется.
 *
 * Скорость задаётся темпом: --pace=МИЛЛИСЕКУНД_НА_КЛЕТКУ (больше = медленнее).
 *
 * Фон: если передан --input=file.json с днями контрибуций
 * ({ "days": [{ "count": 3, "weekday": 1 }, ...] }), сетка раскрашивается как
 * граф контрибуций. Файла нет — фон остаётся пустым.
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

const pace = Number(arg('pace', 150)); // мс на одну клетку пути
const foodCount = Math.max(1, Number(arg('food', 14)));
const rounds = Math.max(1, Number(arg('rounds', 3))); // кругов за один цикл
const bodyCells = Math.max(2, Number(arg('body', 5)));
const outDir = String(arg('out-dir', 'dist'));
const inputPath = arg('input', null);
const seed = Number(arg('seed', Date.now() % 2147483647));

const gapBetweenRounds = 400; // мс пустой доски между кругами
const tailPause = 500; // мс паузы перед повтором цикла
const EDGE_EPSILON = 0.05; // % — чтобы соседние стопы keyframes не слиплись

if (!Number.isFinite(pace) || pace < 20) {
  throw new Error(`--pace должен быть >= 20 мс, получено: ${pace}`);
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
const key = (c, r) => `${c}:${r}`;

// ---------------------------------------------------------------- еда и маршрут

// по одному квадратику в каждой вертикальной полосе — так они разбросаны по всей доске
function pickFood() {
  const picked = [];
  for (let bucket = 0; bucket < foodCount; bucket += 1) {
    const from = Math.floor((bucket * COLS) / foodCount);
    const to = Math.max(from, Math.floor(((bucket + 1) * COLS) / foodCount) - 1);
    const c = from + Math.floor(random() * (to - from + 1));
    const r = Math.floor(random() * ROWS);
    picked.push({ c, r });
  }
  // если полос больше, чем столбцов, добираем добором
  while (picked.length < foodCount) {
    picked.push({ c: Math.floor(random() * COLS), r: Math.floor(random() * ROWS) });
  }
  return picked;
}

// змейка едет от левого края к ближайшему квадратику, потом к следующему и т.д.
function buildRoute(food) {
  const remaining = [...food];
  const cells = [];
  const firstSeen = new Map();
  const push = (cell) => {
    const id = key(cell.c, cell.r);
    if (!firstSeen.has(id)) firstSeen.set(id, cells.length);
    cells.push(cell);
  };

  let current = { c: -2, r: Math.floor(random() * ROWS) };
  push(current);

  while (remaining.length) {
    let best = 0;
    let bestDistance = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const distance = Math.abs(remaining[i].c - current.c) + Math.abs(remaining[i].r - current.r);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    const target = remaining.splice(best, 1)[0];
    let { c, r } = current;
    while (c !== target.c) {
      c += Math.sign(target.c - c);
      push({ c, r });
    }
    while (r !== target.r) {
      r += Math.sign(target.r - r);
      push({ c, r });
    }
    current = target;
  }

  // уползаем за правый край вместе с хвостом
  let { c, r } = current;
  while (c < COLS + bodyCells + 2) {
    c += 1;
    push({ c, r });
  }

  return { cells, firstSeen };
}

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

// ---------------------------------------------------------------- тайминги

const roundPlan = [];
let clock = 0;
for (let index = 0; index < rounds; index += 1) {
  const food = pickFood();
  const { cells, firstSeen } = buildRoute(food);
  const steps = cells.length - 1;
  const duration = steps * pace;
  roundPlan.push({ food, cells, firstSeen, steps, start: clock, end: clock + duration, duration });
  clock += duration + gapBetweenRounds;
}
const totalMs = clock - gapBetweenRounds + tailPause;

const percent = (value) => {
  const clamped = Math.min(100, Math.max(0, value));
  return `${clamped.toFixed(3).replace(/\.?0+$/, '') || '0'}%`;
};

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

function pathOf(cells) {
  let d = `M${Math.round(center(cells[0].c, cells[0].r).x)} ${Math.round(center(cells[0].c, cells[0].r).y)}`;
  for (let i = 1; i < cells.length; i += 1) {
    const point = center(cells[i].c, cells[i].r);
    const previous = center(cells[i - 1].c, cells[i - 1].r);
    d += point.x === previous.x ? `V${Math.round(point.y)}` : `H${Math.round(point.x)}`;
  }
  return d;
}

function render(palette) {
  const cells = [];
  for (let week = 0; week < COLS; week += 1) {
    for (let weekday = 0; weekday < ROWS; weekday += 1) {
      const level = board[week * ROWS + weekday];
      if (!level) continue;
      const { x, y } = topLeft(week, weekday);
      cells.push(`<rect class="l${level}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2"/>`);
    }
  }

  const rules = [];
  const groups = [];

  // keyframes из стопов [процент, css]: сортируем, убираем слипшиеся проценты
  const keyframesOf = (name, stops) => {
    const sorted = [...stops].sort((a, b) => a[0] - b[0]);
    const used = new Set();
    const body = [];
    for (const [value, css] of sorted) {
      const label = percent(value);
      if (used.has(label)) continue;
      used.add(label);
      body.push(`${label}{${css}}`);
    }
    return `@keyframes ${name}{${body.join('')}}`;
  };

  roundPlan.forEach((round, r) => {
    const length = round.steps * PITCH;
    const dashGap = length + 200;
    const pStart = (round.start / totalMs) * 100;
    const pEnd = (round.end / totalMs) * 100;
    const headDash = 2;

    // до своего круга элемент должен быть строго невидим, а не плавно проявляться
    const hiddenBefore = round.start > 0 ? [[0, 'opacity:0'], [pStart - EDGE_EPSILON, 'opacity:0']] : [];

    rules.push(
      keyframesOf(`vis${r}`, [
        ...hiddenBefore,
        [pStart, 'opacity:1'],
        [pEnd, 'opacity:1'],
        [pEnd + EDGE_EPSILON, 'opacity:0'],
        [100, 'opacity:0'],
      ]),
    );
    rules.push(`.round${r}{animation:vis${r} ${totalMs}ms linear infinite both}`);

    const pieces = [];

    round.food.forEach((cell, k) => {
      const index = round.firstSeen.get(key(cell.c, cell.r)) ?? 0;
      const eatenAt = round.start + index * pace;
      const eatPct = (eatenAt / totalMs) * 100;
      const { x, y } = topLeft(cell.c, cell.r);
      pieces.push(`<rect class="food food${r}_${k}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2"/>`);
      rules.push(
        keyframesOf(`food${r}_${k}`, [
          ...hiddenBefore,
          [pStart, 'opacity:1'],
          [eatPct, 'opacity:1'],
          [eatPct + EDGE_EPSILON, 'opacity:0'],
          [100, 'opacity:0'],
        ]),
      );
      rules.push(`.food${r}_${k}{animation:food${r}_${k} ${totalMs}ms linear infinite both}`);
    });

    for (let i = 0; i < bodyCells; i += 1) {
      const isHead = i === 0;
      const from = i * PITCH;
      const to = i * PITCH + headDash - length;
      pieces.push(`<path class="seg seg${r}_${i}" d="${pathOf(round.cells)}"/>`);
      rules.push(
        keyframesOf(`seg${r}_${i}`, [
          [0, `stroke-dashoffset:${from}`],
          [pStart, `stroke-dashoffset:${from}`],
          [pEnd, `stroke-dashoffset:${to}`],
          [100, `stroke-dashoffset:${to}`],
        ]),
      );
      rules.push(
        `.seg${r}_${i}{stroke:var(--${isHead ? 'head' : 'body'});stroke-width:${isHead ? 13 : 10};` +
          `stroke-dasharray:${isHead ? headDash : 2} ${dashGap};animation:seg${r}_${i} ${totalMs}ms linear infinite}`,
      );
    }

    groups.push(`<g class="round${r}">${pieces.join('')}</g>`);
  });

  const style = [
    `:root{--empty:${palette.empty};--l1:${palette.levels[0]};--l2:${palette.levels[1]};--l3:${palette.levels[2]};--l4:${palette.levels[3]};--food:${palette.food};--body:${palette.body};--head:${palette.head}}`,
    '.l1{fill:var(--l1)}.l2{fill:var(--l2)}.l3{fill:var(--l3)}.l4{fill:var(--l4)}',
    '.food{fill:var(--food)}',
    '.seg{fill:none;stroke-linecap:round;stroke-linejoin:round}',
    ...rules,
  ].join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-label="snake collecting squares">`,
    '<title>Змейка собирает квадратики</title>',
    `<style>${style}</style>`,
    `<defs><pattern id="board" x="${PAD}" y="${PAD}" width="${PITCH}" height="${PITCH}" patternUnits="userSpaceOnUse">`,
    `<rect width="${CELL}" height="${CELL}" rx="2" fill="var(--empty)"/></pattern></defs>`,
    `<rect x="${PAD}" y="${PAD}" width="${BOARD_W}" height="${BOARD_H}" fill="url(#board)"/>`,
    ...cells,
    ...groups,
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
  `seed=${seed} pace=${pace}ms food=${foodCount} rounds=${rounds} total=${(totalMs / 1000).toFixed(1)}s ` +
    `steps=${roundPlan.map((r) => r.steps).join('/')} background=${contributionDays ? 'contributions' : 'empty'}`,
);
