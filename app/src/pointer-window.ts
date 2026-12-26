import { listen } from "@tauri-apps/api/event";
import { drawPointer, type Drawing } from "./pointer-drawing";

const canvas = document.querySelector("canvas")!;
let timeout: ReturnType<typeof setTimeout>;
void listen<Drawing>("clikka-pointer", ({ payload }) => {
  drawPointer(canvas, payload);
  clearTimeout(timeout);
  if (payload.point) timeout = setTimeout(() => drawPointer(canvas, null), 650);
});
