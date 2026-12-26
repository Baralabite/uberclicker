import type { Point } from "./pointer-input";

export type Shape = "dot" | "ring" | "spotlight";
export type Style = { shape: Shape; rgb: number[]; radius: number; dim: number };
export type Drawing = { point: Point | null; style: Style };

export function drawPointer(canvas: HTMLCanvasElement, drawing: Drawing | null) {
  const w = Math.round(canvas.clientWidth * devicePixelRatio), h = Math.round(canvas.clientHeight * devicePixelRatio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  if (!drawing?.point || !w || !h) return;
  const { style, point } = drawing;
  const x = point.x * w, y = point.y * h;
  const unit = Math.min(w, h) / 1080;
  const radius = style.radius * 10.8 * unit;
  if (style.shape === "spotlight") {
    const shade = ctx.createRadialGradient(x, y, radius, x, y, radius * 1.25);
    shade.addColorStop(0, "transparent");
    shade.addColorStop(1, `rgba(0, 0, 0, ${style.dim / 100})`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    return;
  }
  const colour = `rgb(${style.rgb.join(",")})`;
  const stroke = style.shape === "ring" ? Math.max(3 * unit, Math.min(9 * unit, radius * .12)) : 0;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = "black";
  ctx.lineWidth = stroke + 6 * unit;
  ctx.stroke();
  ctx.strokeStyle = "white";
  ctx.lineWidth = stroke + 3 * unit;
  ctx.stroke();
  if (stroke) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = stroke;
    ctx.stroke();
  } else {
    ctx.fillStyle = colour;
    ctx.fill();
  }
}
