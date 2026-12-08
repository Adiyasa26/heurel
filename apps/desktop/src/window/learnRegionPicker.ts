import type * as Electron from "electron";

import type { LearnRect } from "./learnOverlayMachine.ts";

const MIN_SELECTION_PX = 4;

/** Fullscreen transparent picker window options covering one display in DIP coordinates. */
function learnRegionPickerWindowOptions(
  bounds: LearnRect,
): Electron.BrowserWindowConstructorOptions {
  return {
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    focusable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    title: "T3 Learn region picker",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      javascript: true,
    },
  };
}

/** Static, sandboxed crosshair overlay that reports a DIP rectangle via `document.title`. */
function learnRegionPickerHtml(displayOrigin: { readonly x: number; readonly y: number }): string {
  const ox = Math.round(displayOrigin.x);
  const oy = Math.round(displayOrigin.y);
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:rgba(0,0,0,.18);cursor:crosshair;user-select:none}
#box{position:fixed;display:none;box-sizing:border-box;border:2px solid #2563eb;background:rgba(37,99,235,.14);border-radius:4px;pointer-events:none}
</style><div id="box"></div><script>
const box=document.getElementById("box");
let start=null;
function rectOf(a,b){const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),w=Math.abs(b.x-a.x),h=Math.abs(b.y-a.y);return{x,y,width:w,height:h}}
addEventListener("keydown",(e)=>{if(e.key==="Escape")document.title="cancel"});
addEventListener("contextmenu",(e)=>{e.preventDefault();document.title="cancel"});
addEventListener("pointerdown",(e)=>{if(e.button!==0){document.title="cancel";return}start={x:e.clientX,y:e.clientY};box.style.display="block";box.style.left=start.x+"px";box.style.top=start.y+"px";box.style.width="0px";box.style.height="0px"});
addEventListener("pointermove",(e)=>{if(!start)return;const r=rectOf(start,{x:e.clientX,y:e.clientY});box.style.left=r.x+"px";box.style.top=r.y+"px";box.style.width=r.width+"px";box.style.height=r.height+"px"});
addEventListener("pointerup",(e)=>{if(!start)return;const r=rectOf(start,{x:e.clientX,y:e.clientY});start=null;if(r.width<${MIN_SELECTION_PX}||r.height<${MIN_SELECTION_PX}){document.title="cancel";return}document.title="select:"+JSON.stringify({x:Math.round(${ox}+r.x),y:Math.round(${oy}+r.y),width:Math.round(r.width),height:Math.round(r.height)})});
</script>`;
}

/** Parses the region picker's title protocol; returns `undefined` for unrelated titles. */
function parseLearnRegionPickerTitle(title: string): LearnRect | null | undefined {
  if (title === "cancel") return null;
  if (!title.startsWith("select:")) return undefined;
  try {
    const parsed = JSON.parse(title.slice("select:".length)) as Record<string, unknown>;
    if (
      typeof parsed.x === "number" &&
      typeof parsed.y === "number" &&
      typeof parsed.width === "number" &&
      typeof parsed.height === "number" &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y) &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.height) &&
      parsed.width >= MIN_SELECTION_PX &&
      parsed.height >= MIN_SELECTION_PX
    ) {
      return {
        x: Math.round(parsed.x),
        y: Math.round(parsed.y),
        width: Math.round(parsed.width),
        height: Math.round(parsed.height),
      };
    }
  } catch {}
  return null;
}

/** Opens a transparent crosshair picker across displays and resolves to the chosen DIP rect or null. */
export function pickLearnDesktopRegion(options: {
  readonly displays: ReadonlyArray<{ readonly bounds: LearnRect }>;
  readonly createWindow: (
    options: Electron.BrowserWindowConstructorOptions,
  ) => Electron.BrowserWindow | null;
  /** Aborting closes the picker as if the learner cancelled it. */
  readonly signal?: AbortSignal;
}): Promise<LearnRect | null> {
  if (options.displays.length === 0 || options.signal?.aborted === true) {
    return Promise.resolve(null);
  }
  return new Promise<LearnRect | null>((resolve) => {
    const windows: Electron.BrowserWindow[] = [];
    let settled = false;
    const finish = (rect: LearnRect | null) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", cancel);
      for (const win of windows) {
        if (!win.isDestroyed()) win.destroy();
      }
      resolve(rect);
    };
    const cancel = () => finish(null);
    options.signal?.addEventListener("abort", cancel, { once: true });

    for (const display of options.displays) {
      const win = options.createWindow(learnRegionPickerWindowOptions(display.bounds));
      if (win === null) continue;
      win.setContentProtection?.(true);
      win.setAlwaysOnTop?.(true, "screen-saver");
      win.on("page-title-updated", (event, title) => {
        event.preventDefault();
        const parsed = parseLearnRegionPickerTitle(title);
        if (parsed !== undefined) finish(parsed);
      });
      win.on("closed", () => {
        if (windows.every((candidate) => candidate.isDestroyed())) finish(null);
      });
      windows.push(win);
      const html = learnRegionPickerHtml({ x: display.bounds.x, y: display.bounds.y });
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
        () => {
          if (!settled && !win.isDestroyed()) {
            win.show();
            win.focus();
          }
        },
        () => finish(null),
      );
    }

    if (windows.length === 0) finish(null);
  });
}
