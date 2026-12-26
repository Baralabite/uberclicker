import { test } from "node:test";
import assert from "node:assert/strict";
import { dragPoint, mountPointerInput, tiltPoint, type Sample } from "../src/pointer-input";

test("pointer starts near top centre, reaches all edges and clamps drags", () => {
  const origin = { x: 135, y: 48 };
  const drag = (x: number, y: number) => dragPoint(origin, { x, y }, 320, 480);
  assert.deepEqual(drag(135, 48), { x: .5, y: .045 });
  assert.deepEqual(drag(4, 15), { x: 0, y: 0 });
  assert.deepEqual(drag(312, 465), { x: 1, y: 1 });
  assert.deepEqual(drag(-10, 500), { x: 0, y: 1 });
});

test("tilt calibrates on each hold and maps landscape movement", () => {
  const origin = { x: 15, y: 50 };
  assert.deepEqual(tiltPoint(origin, origin, 90), { x: .5, y: .045 });
  assert.equal(tiltPoint(origin, { x: 39, y: 50 }, 0).x, 1);
  assert.equal(tiltPoint(origin, { x: 15, y: 74 }, 90).x, 1);
  assert.equal(tiltPoint(origin, { x: 15, y: 74 }, -90).x, 0);
});

test("a held pointer ignores other touches and releases once even with a slow bridge", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events = new EventTarget();
  Object.defineProperty(globalThis, "window", { configurable: true, value: events });
  const samples: Sample[] = [];
  let unblock!: () => void;
  const button = { setPointerCapture() {}, setAttribute() {} } as unknown as HTMLButtonElement;
  const finger = { pointerId: 11, isPrimary: true, button: 0, clientX: 120, clientY: 36, preventDefault() {} } as PointerEvent;
  const stop = mountPointerInput(button, () => false, async sample => {
    samples.push(sample);
    if (sample.active) await new Promise<void>(resolve => { unblock = resolve; });
  }, message => assert.equal(message, ""));
  try {
    button.onpointerdown!(finger);
    button.onpointercancel!({ pointerId: 12 } as PointerEvent);
    assert.deepEqual(samples, [{ active: true, x: .5, y: .045 }]);
    events.dispatchEvent(new Event("blur"));
    button.onlostpointercapture!(finger);
    unblock();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(samples.slice(1), [{ active: false }]);
  } finally {
    stop();
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
