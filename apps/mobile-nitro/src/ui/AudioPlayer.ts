import { AudioPlayer, type AudioPlayerStatus } from "app-heureluikit";

export type { AudioPlayerStatus };

export function createAudioPlayer(): AudioPlayer {
  return new AudioPlayer();
}
