import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import { learnLessonDot, paintLearnLesson, type LearnIslandPalette } from "./learnMapLessonPaint";

/** A lesson's center and radius, in CSS pixels from the corner of the flight's canvas. */
export interface LearnFlightPlace {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface LearnFlightPlan {
  readonly lessons: ReadonlyArray<{
    readonly data: SkillTokenNodeData;
    readonly from: LearnFlightPlace;
    readonly to: LearnFlightPlace;
  }>;
  readonly palette: LearnIslandPalette;
  /** The color behind the lessons, for the rims of their marks. */
  readonly land: string;
  /** The lesson the eye follows: it stays bright and keeps its name. */
  readonly lead: string | undefined;
  /** Called once: on arrival, or when `stop` ends it early. Not when another flight takes over. */
  readonly onEnd: () => void;
}

const FLIGHT_MS = 540;
/** Around a lesson's radius, for its glow and its marks. */
const SPRITE_ROOM = 2.1;
const NAME_WIDTH = 220;

/** Slow start, soft landing: cubic-bezier(.42, 0, .22, 1). */
function ease(time: number) {
  const along = (t: number, a: number, b: number) =>
    3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  let low = 0,
    high = 1;
  for (let step = 0; step < 14; step += 1) {
    const middle = (low + high) / 2;
    if (along(middle, 0.42, 0.22) < time) low = middle;
    else high = middle;
  }
  return along((low + high) / 2, 0, 1);
}

/** From 1 down to `low` between `down` and `up`, and back to 1. */
function dip(time: number, low: number, down: number, up: number) {
  if (time < down) return 1 - ((1 - low) * time) / down;
  if (time > up) return 1 - ((1 - low) * (1 - time)) / (1 - up);
  return low;
}

/**
 * Carries the lessons of a course between their places on Path and on the Graph. They are painted
 * once and only moved after that, on one canvas over both pages, without React.
 */
export function createLearnPathFlight(canvas: HTMLCanvasElement) {
  const view = canvas.ownerDocument.defaultView ?? window;
  const ctx = canvas.getContext("2d")!;
  let frame = 0;
  let current: {
    readonly plan: LearnFlightPlan;
    readonly places: Map<string, LearnFlightPlace>;
  } | null = null;
  let painted: Array<readonly [number, number, number, number]> = [];

  const wipe = () => {
    for (const box of painted) ctx.clearRect(...box);
    painted = [];
  };
  const end = () => {
    view.cancelAnimationFrame(frame);
    // Gives the full-screen buffer back: a flight is rare and short.
    canvas.width = canvas.height = 0;
    painted = [];
    const ended = current;
    current = null;
    ended?.plan.onEnd();
  };

  const fly = (plan: LearnFlightPlan) => {
    view.cancelAnimationFrame(frame);
    const midway = current?.places;
    const ratio = view.devicePixelRatio || 1;
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (
      canvas.width !== Math.round(width * ratio) ||
      canvas.height !== Math.round(height * ratio)
    ) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      painted = [];
    }
    const isInView = ({ y, radius }: LearnFlightPlace) => y > -radius && y < height + radius;
    const moving = plan.lessons.flatMap(({ data, from: start, to }) => {
      const from = midway?.get(data.id) ?? start;
      if (!isInView(from) && !isInView(to)) return [];
      const radius = Math.max(from.radius, to.radius);
      return [{ data, from, to, radius, side: 2 * Math.ceil(radius * SPRITE_ROOM * ratio) }];
    });
    // One sheet for all lessons: a canvas each makes the first frame late.
    const cell = Math.max(1, ...moving.map(({ side }) => side));
    const columns = Math.ceil(Math.sqrt(moving.length)) || 1;
    const sheet = new OffscreenCanvas(
      cell * columns,
      cell * Math.max(1, Math.ceil(moving.length / columns)),
    );
    const paint = sheet.getContext("2d")!;
    const travellers = moving.map(({ data, from, to, radius, side }, index) => {
      const left = (index % columns) * cell,
        top = Math.floor(index / columns) * cell;
      paint.setTransform(ratio, 0, 0, ratio, left, top);
      const half = side / ratio / 2;
      paintLearnLesson(
        paint,
        learnLessonDot(data, plan.palette, plan.land, half, half, radius),
        plan.palette,
        1,
        true,
      );
      return {
        id: data.id,
        from,
        to,
        radius,
        left,
        top,
        side,
        isLead: data.id === plan.lead,
        low: isInView(from) && isInView(to) ? 0.72 : 0.085,
        title: data.entry.node.title,
      };
    });
    const lead = travellers.find(({ isLead }) => isLead);
    const name = lead && paintName(lead.title, plan.palette, ratio);
    const places = new Map(travellers.map(({ id, from }) => [id, from]));
    current = { plan, places };
    let began: number | undefined;

    const step = (now: number) => {
      // The first frame can come late after the click's own work; the flight starts with it.
      began ??= now;
      const time = Math.min(1, (now - began) / FLIGHT_MS);
      if (time === 1) {
        end();
        return;
      }
      const moved = ease(time);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      wipe();
      for (const { id, from, to, radius, left, top, side, isLead, low } of travellers) {
        const at = {
          x: from.x + (to.x - from.x) * moved,
          y: from.y + (to.y - from.y) * moved,
          radius: from.radius + (to.radius - from.radius) * moved,
        };
        places.set(id, at);
        const size = (side / ratio) * (at.radius / radius);
        if (!isInView(at)) continue;
        ctx.globalAlpha = isLead ? 1 : dip(time, low, low < 0.5 ? 0.16 : 0.35, 0.8);
        const x = at.x - size / 2,
          y = at.y - size / 2;
        ctx.drawImage(sheet, left, top, side, side, x, y, size, size);
        painted.push([x - 1, y - 1, size + 2, size + 2]);
      }
      const at = lead && places.get(lead.id);
      if (at && name) {
        const w = name.width / ratio,
          h = name.height / ratio;
        ctx.globalAlpha = Math.max(0, Math.min(1, time / 0.21, (0.89 - time) / 0.17));
        const x = Math.max(8, Math.min(width - w - 8, at.x - w / 2)),
          y = Math.max(8, Math.min(height - h - 8, at.y + at.radius + 7));
        ctx.drawImage(name, x, y, w, h);
        painted.push([x - 1, y - 1, w + 2, h + 2]);
      }
      ctx.globalAlpha = 1;
      frame = view.requestAnimationFrame(step);
    };
    // Drawn now as well, so no frame shows neither page's lessons.
    step(view.performance.now());
    began = undefined;
  };

  return {
    fly,
    stop: () => {
      if (current) end();
    },
  };
}

function paintName(title: string, palette: LearnIslandPalette, ratio: number) {
  const sprite = new OffscreenCanvas(1, 1);
  const ctx = sprite.getContext("2d")!;
  const font = `600 14px ${palette.font}`;
  ctx.font = font;
  let text = title;
  while (text.length > 1 && ctx.measureText(text).width > NAME_WIDTH)
    text = `${text.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
  sprite.width = Math.ceil((ctx.measureText(text).width + 8) * ratio);
  sprite.height = Math.ceil(22 * ratio);
  ctx.scale(ratio, ratio);
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.paper;
  ctx.fillStyle = palette.ink;
  ctx.strokeText(text, sprite.width / ratio / 2, 11);
  ctx.fillText(text, sprite.width / ratio / 2, 11);
  return sprite;
}
