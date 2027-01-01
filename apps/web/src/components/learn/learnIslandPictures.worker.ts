import { type LearnIslandJob, paintLearnIslandPicture } from "./learnIslandPicture";

const answer = (picture?: Blob) => self.postMessage({ picture }, { transfer: [] });

self.addEventListener("message", ({ data }: MessageEvent<LearnIslandJob>) => {
  void paintLearnIslandPicture(data).then(answer, () => answer());
});
