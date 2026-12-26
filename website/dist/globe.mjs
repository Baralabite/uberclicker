const regions = new Map([
  ['AF', ['Africa', 20, 6]], ['AS', ['Asia', 94, 38]], ['EU', ['Europe', 15, 51]],
  ['NA', ['North America', -102, 44]], ['OC', ['Oceania', 134, -25]], ['SA', ['South America', -58, -13]]
]);

// Decode only a public grid cell or a continent fallback. The sender's
// original coordinates are never part of the feed.
export function areaCenter(code) {
  if (typeof code !== 'string') return;
  if (regions.has(code)) return regions.get(code).slice(1);
  const match = /^([A-Z]{2}):(0|[1-9]\d{0,2}):(0|[1-9]\d{0,2})$/.exec(code);
  if (!match || !regions.has(match[1])) return;
  const row = Number(match[2]), col = Number(match[3]);
  const edge = (Math.abs(row - 71.5) - .5) * 1.25;
  const columns = Math.ceil(288 * Math.cos(edge * Math.PI / 180));
  if (row >= 144 || col >= columns) return;
  return [(col + .5) * 360 / columns - 180, (row + .5) * 1.25 - 90];
}

export function readActivity(data, previous = []) {
  if (data?.ping !== undefined && !regions.has(data.ping)) throw Error('Invalid continent');
  const ping = data?.area ?? data?.ping;
  if (ping !== undefined && (!areaCenter(ping) || ping.slice(0, 2) !== data.ping)) throw Error('Invalid activity region');
  const codes = ping ? [...previous, ping] : data?.active;
  const areas = data?.areas ?? [];
  if (!Array.isArray(codes) || !Array.isArray(areas)) throw Error('Invalid activity feed');
  const all = [...new Set([...codes, ...areas])];
  if (!all.every(areaCenter)) throw Error('Invalid activity area');
  const located = new Set(all.filter(id => id.length > 2).map(id => id.slice(0, 2)));
  // When a region becomes available, drop its old continental placeholder.
  const active = all.filter(id => !located.has(id) || id === ping);
  const names = new Set(active.map(id => regions.get(id.slice(0, 2))[0]));
  const description = active.length
    ? 'Active regions: ' + [...names].join(', ') + '.'
    : 'No recent activity to show yet.';
  return { active, ping, description };
}

const pulseDuration = 2600;

export function initGlobe(root) {
  const canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
  if (!ctx) return;
  const status = root.querySelector('.globe-status');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = false, animation, timer, socket, renderer, fallback;
  let angle = 35, tilt = 15, focus, drag, lastFrame = 0;
  let active = [];
  const pulses = new Map();
  const visible = () => inView && !document.hidden;
  const show = text => { if (text !== status.textContent) status.textContent = text; };

  function draw(now = performance.now()) {
    if (renderer) renderer(angle, tilt, active, pulses, now);
  }
  function update(message, suffix = '') {
    const data = readActivity(message, active);
    root.hidden = message.showGlobe !== true;
    if (root.hidden) {
      active = [];
      pulses.clear();
      focus = undefined;
      return;
    }
    const now = performance.now();
    const single = data.active.length === 1 ? data.active[0] : undefined;
    const target = data.ping || single;
    // Start the ring on receipt. A lone marker stays on the front hemisphere.
    if (target && !drag && (data.ping || active.length !== 1 || active[0] !== single)) {
      const [lon, lat] = areaCenter(target);
      angle = lon;
      tilt = lat;
      focus = { lon, until: now + (data.ping ? pulseDuration : 0) };
    } else if (!target) focus = undefined;
    active = data.active;
    show(data.description + suffix);
    if (data.ping && !reduced.matches) pulses.set(data.ping, now);
    draw(now);
  }
  function tick(now) {
    if (now - lastFrame >= 32) {
      const step = Math.min(60, now - lastFrame) * .0045;
      if (focus && now > focus.until) {
        if (active.length === 1) angle = focus.lon + 12*Math.sin((now - focus.until)/5000);
        else focus = undefined;
      } else if (!focus && !drag) {
        angle += step;
        tilt += Math.max(-step, Math.min(step, 15 - tilt));
      }
      lastFrame = now;
      draw(now);
    }
    animation = requestAnimationFrame(tick);
  }
  function motion() {
    cancelAnimationFrame(animation);
    if (reduced.matches) pulses.clear();
    draw();
    if (!reduced.matches && visible() && renderer) animation = requestAnimationFrame(tick);
  }

  // Check the threshold before revealing the canvas or opening a live connection.
  async function loadSnapshot() {
    const controller = fallback = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch('https://api.clikka.org/v1/activity', {
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal
      });
      if (!response.ok) throw Error('Activity unavailable');
      const data = await response.json();
      if (controller === fallback) {
        update(data, inView ? ' Live updates unavailable.' : '');
      }
    } catch {
      if (controller === fallback) {
        root.hidden = true;
      }
    } finally {
      clearTimeout(timeout);
      if (controller === fallback && visible() && !root.hidden) timer = setTimeout(connect, 10000);
    }
  }
  function connect() {
    if (!visible()) return;
    let ws;
    try { ws = socket = new WebSocket('wss://api.clikka.org/v1/activity/live'); }
    catch { loadSnapshot(); return; }
    timer = setTimeout(() => ws.close(), 8000);
    ws.onmessage = event => {
      if (socket !== ws) return;
      clearTimeout(timer);
      try { update(JSON.parse(event.data)); }
      catch { ws.close(); }
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      clearTimeout(timer);
      socket = undefined;
      loadSnapshot();
    };
  }
  async function visibility() {
    clearTimeout(timer);
    fallback?.abort();
    fallback = undefined;
    socket?.close();
    socket = undefined;
    pulses.clear();
    if (root.hidden && !document.hidden) {
      await loadSnapshot();
    } else if (visible()) {
      if (!renderer) {
        try {
          const { default: rows } = await import('./globe-land.mjs');
          if (!visible() || renderer) return;
          renderer = createRenderer(canvas, ctx, rows);
        } catch { root.hidden = true; return; }
      }
      connect();
    }
    motion();
  }

  reduced.onchange = motion;
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    focus = undefined;
    drag = { x: event.clientX, angle };
  };
  canvas.onpointermove = event => {
    if (!drag) return;
    angle = drag.angle - (event.clientX - drag.x) * 135 / canvas.clientWidth;
    draw();
  };
  canvas.onlostpointercapture = () => { drag = undefined; };
  new ResizeObserver(() => {
    canvas.width = canvas.height = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio));
    draw();
  }).observe(canvas);
  document.addEventListener('visibilitychange', visibility);
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    return visibility();
  }).observe(canvas);
}

// Rotate unit-sphere coordinates, tilt the north pole toward the viewer,
// then project the front hemisphere onto the canvas.
function createRenderer(canvas, ctx, rows) {
  const rad = Math.PI / 180, tau = Math.PI * 2;
  function vector(lon, lat) {
    return [Math.cos(lat*rad)*Math.sin(lon*rad), Math.sin(lat*rad), Math.cos(lat*rad)*Math.cos(lon*rad)];
  }
  const land = rows.flatMap(([lat, n, indices]) => indices.map(i => vector((i+.5)*360/n-180, lat)));
  const markers = new Map();
  const grid = [];
  for (let lat = -60; lat <= 60; lat += 30) grid.push(Array.from({ length: 181 }, (_, i) => vector(i*2, lat)));
  for (let lon = 0; lon < 360; lon += 30) grid.push(Array.from({ length: 91 }, (_, i) => vector(lon, i*2-90)));

  function circle(x, y, radius, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, tau);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }
  return (angle, tilt, active, pulses, now) => {
    const size = canvas.clientWidth;
    if (!size) return;
    const r = size*.445, c = Math.cos(angle*rad), s = Math.sin(angle*rad), scale = canvas.width/size;
    const up = Math.sin(tilt*rad), forward = Math.cos(tilt*rad);
    function project([x,y,z]) {
      const v = z*c + x*s;
      return [r*(x*c-z*s), r*(v*up-y*forward), v*forward+y*up];
    }
    ctx.setTransform(scale, 0, 0, scale, canvas.width/2, canvas.height/2);
    ctx.clearRect(-size/2, -size/2, size, size);
    const bg = ctx.createRadialGradient(-r*.32, -r*.4, r*.04, -r*.12, -r*.2, r*1.21);
    bg.addColorStop(0, '#fff');
    bg.addColorStop(.69, '#e8effe');
    bg.addColorStop(1, '#c9d8fa');
    ctx.shadowColor = '#2c50c828';
    ctx.shadowBlur = r*.1*scale;
    ctx.shadowOffsetY = r*.035*scale;
    circle(0, 0, r, bg, '#7495dc55');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;

    ctx.beginPath();
    for (const line of grid) {
      let pen = false;
      for (const v of line) {
        const [x,y,z] = project(v);
        if (z <= 0) { pen = false; continue; }
        if (pen) ctx.lineTo(x,y);
        else ctx.moveTo(x,y);
        pen = true;
      }
    }
    ctx.strokeStyle = '#7495dc40';
    ctx.lineWidth = .7;
    ctx.stroke();
    ctx.beginPath();
    for (const v of land) {
      const [x,y,z] = project(v);
      if (z <= 0) continue;
      const radius = r*.0086*(.24+.76*Math.sqrt(z));
      ctx.moveTo(x+radius, y);
      ctx.arc(x, y, radius, 0, tau);
    }
    ctx.fillStyle = '#7495dc';
    ctx.fill();

    for (const code of active) {
      if (!markers.has(code)) markers.set(code, vector(...areaCenter(code)));
      const [x,y,z] = project(markers.get(code));
      if (z < .06) continue;
      const radius = Math.max(4, r*.026)*Math.min(1, z*4);
      const began = pulses.get(code);
      const t = began == null ? 1 : Math.max(0, now-began)/pulseDuration;
      if (t < 1) {
        ctx.globalAlpha = (1-t)*.9;
        circle(x, y, radius+36*t, '#00826a28', '#00826a', 2);
        if (t > .24) circle(x, y, radius+36*(t-.24), null, '#00826a');
        ctx.globalAlpha = 1;
      }
      circle(x, y, radius, t < 1 ? '#00826a' : '#2c50c8', '#fff', 2);
    }
  };
}

if (typeof document !== 'undefined') initGlobe(document.querySelector('.globe'));
