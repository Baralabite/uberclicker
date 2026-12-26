export type Point = { x: number; y: number };
export type Sample = ({ active: true } & Point) | { active: false };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const start = { x: .5, y: .045 };

// Scale the two sides independently so pressing off-centre still reaches both edges.
export function dragPoint(origin: Point, finger: Point, width: number, height: number): Point {
  const dx = finger.x - origin.x;
  return {
    x: clamp(start.x + .5 * dx / Math.max(1, (dx < 0 ? origin.x : width - origin.x) * .92)),
    y: clamp(start.y + (finger.y - origin.y) / Math.max(1, (height - origin.y) * .94)),
  };
}

export function tiltPoint(origin: Point, tilt: Point, angle: number): Point {
  const dx = tilt.x - origin.x, dy = tilt.y - origin.y;
  const radians = angle * Math.PI / 180;
  return {
    x: clamp(start.x + (dx * Math.cos(radians) + dy * Math.sin(radians)) / 48),
    y: clamp(start.y + (dy * Math.cos(radians) - dx * Math.sin(radians)) / 36),
  };
}

export function mountPointerInput(button: HTMLButtonElement, tilt: () => boolean,
  send: (sample: Sample) => Promise<void>, report: (error: string) => void) {
  let held: number | undefined, origin: Point, baseline: Point | undefined;
  let point = start, last: Point | undefined, sentAt = 0, timer: ReturnType<typeof setInterval>;
  let pending: Sample | undefined, sending = false;

  // A slow native bridge can only leave one replacement sample waiting.
  async function submit(sample: Sample) {
    pending = sample;
    if (sending) return;
    sending = true;
    try {
      while (pending) {
        const next = pending;
        pending = undefined;
        await send(next);
      }
    } catch (error) {
      stop();
      pending = undefined;
      report(String(error));
    } finally { sending = false; }
  }

  function tick() {
    if (last === point && performance.now() - sentAt < 150) return;
    last = point;
    sentAt = performance.now();
    void submit({ active: true, ...point });
  }
  function orient(event: DeviceOrientationEvent) {
    if (held === undefined || event.gamma == null || event.beta == null) return;
    const current = { x: event.gamma, y: event.beta };
    baseline ??= current;
    point = tiltPoint(baseline, current, screen.orientation?.angle ?? Number(Reflect.get(window, "orientation") ?? 0));
  }
  async function startTilt(id: number) {
    const sensor = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?(): Promise<string> };
    try {
      if (!sensor || (sensor.requestPermission && await sensor.requestPermission() !== "granted")) throw Error();
      if (held !== id) return;
      window.addEventListener("deviceorientation", orient);
      setTimeout(() => {
        if (held === id && !baseline) report("No motion data. Drag to point or check motion access.");
      }, 1200);
    } catch { report("Motion unavailable. Drag to point."); }
  }
  function stop() {
    if (held === undefined) return;
    held = undefined;
    clearInterval(timer);
    window.removeEventListener("deviceorientation", orient);
    button.setAttribute("aria-pressed", "false");
    void submit({ active: false });
  }
  button.oncontextmenu = event => event.preventDefault();
  button.onpointerdown = event => {
    if (button.disabled || held !== undefined || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    held = event.pointerId;
    origin = { x: event.clientX, y: event.clientY };
    point = start;
    last = baseline = undefined;
    button.setAttribute("aria-pressed", "true");
    report("");
    tick();
    timer = setInterval(tick, 20);
    if (tilt()) void startTilt(held);
  };
  button.onpointermove = event => {
    if (event.pointerId === held && !baseline)
      point = dragPoint(origin, { x: event.clientX, y: event.clientY }, innerWidth, innerHeight);
  };
  button.onpointerup = button.onpointercancel = button.onlostpointercapture = event => {
    if (held === event.pointerId) stop();
  };
  window.addEventListener("blur", stop);
  window.addEventListener("pagehide", stop);
  window.addEventListener("orientationchange", stop);
  return stop;
}
