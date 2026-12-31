import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import { learnLessonDot, paintLearnLesson, type LearnIslandPalette } from "./learnMapLessonPaint";
import { mixColor, paperGrain, withAlpha } from "./learnMapTerrain";

/** The land under the path: lightest where the steps are, and one color for their name plates. */
export function learnPathLand({ dark, paper }: LearnIslandPalette) {
  return dark
    ? { middle: mixColor(paper, "#87683B", 0.42), edge: mixColor(paper, "#87683B", 0.14) }
    : {
        middle: mixColor(paper, "#EFD8A7", 0.5),
        edge: mixColor(mixColor(paper, "#EFD8A7", 0.62), "#8A6A3A", 0.14),
      };
}

/** The learner's path: soft paper, one line down the middle and the steps on it. */
export function paintLearnPath(
  ctx: CanvasRenderingContext2D,
  scene: {
    readonly view: { readonly x: number; readonly y: number; readonly zoom: number };
    readonly size: { readonly width: number; readonly height: number };
    readonly ratio: number;
    readonly nodes: ReadonlyArray<SkillTokenNodeData>;
    readonly palette: LearnIslandPalette;
  },
) {
  const { view, size, ratio, palette } = scene;
  const { width, height } = size;
  const land = learnPathLand(palette);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.save();
  // An ellipse as wide as the map, drawn as a circle in a squeezed space.
  ctx.translate(width * 0.34, height * 0.44);
  ctx.scale(1, height / width);
  const reach = Math.hypot(width * 0.66, width * 0.56);
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, reach);
  light.addColorStop(0, land.middle);
  light.addColorStop(1, land.edge);
  ctx.fillStyle = light;
  ctx.fillRect(-width, -width, width * 3, width * 3);
  ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = ctx.createPattern(paperGrain(palette.dark), "repeat")!;
  ctx.fillRect(0, 0, width * ratio, height * ratio);

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const steps = scene.nodes.filter((data) => !data.offRoute);
  const center = ({ entry }: SkillTokenNodeData) => ({
    x: (entry.x + entry.size / 2) * view.zoom + view.x,
    y: (entry.y + entry.size / 2) * view.zoom + view.y,
  });
  ctx.beginPath();
  for (const data of steps) {
    const { x, y } = center(data);
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = withAlpha(palette.ink, 0.27);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (const data of steps) {
    const { x, y } = center(data);
    if (y < -60 || y > height + 60) continue;
    const radius = (data.entry.size / 2) * view.zoom;
    const dot = learnLessonDot(data, palette, land.middle, x, y, radius);
    paintLearnLesson(ctx, { ...dot, bare: true }, palette, 1, true);
  }
}
