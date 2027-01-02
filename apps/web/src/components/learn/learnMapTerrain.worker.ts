import {
  paintLearnTerrain,
  prepareLearnTerrain,
  type LearnTerrainPiece,
  type LearnTerrainScene,
  type PreparedTerrain,
} from "./learnMapTerrain";

export type LearnTerrainRequest =
  | { readonly type: "open"; readonly sceneId: number; readonly scene: LearnTerrainScene }
  | { readonly type: "close"; readonly sceneId: number }
  | {
      readonly type: "paint";
      readonly sceneId: number;
      readonly jobId: number;
      readonly piece: LearnTerrainPiece;
    };
export interface LearnTerrainReply {
  readonly jobId: number;
  readonly bitmap: ImageBitmap | null;
}

const scenes = new Map<number, PreparedTerrain>();

self.addEventListener("message", ({ data }: MessageEvent<LearnTerrainRequest>) => {
  if (data.type === "open") {
    scenes.set(data.sceneId, prepareLearnTerrain(data.scene));
    return;
  }
  if (data.type === "close") {
    scenes.delete(data.sceneId);
    return;
  }
  const terrain = scenes.get(data.sceneId);
  let bitmap: ImageBitmap | null = null;
  if (terrain) {
    const canvas = new OffscreenCanvas(data.piece.width, data.piece.height);
    // Keep tile rasterization on CPU so Intel GPU work does not stall page frames.
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
    paintLearnTerrain(ctx, terrain, data.piece);
    bitmap = canvas.transferToImageBitmap();
  }
  const reply: LearnTerrainReply = { jobId: data.jobId, bitmap };
  self.postMessage(reply, { transfer: bitmap ? [bitmap] : [] });
});
