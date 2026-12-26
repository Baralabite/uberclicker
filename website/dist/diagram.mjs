function initPointerDemo(demo) {
  function point(x, y) {
    demo.style.setProperty('--x', `${100 * x}%`);
    demo.style.setProperty('--y', `${100 * y}%`);
  }

  // The two dips in ticket-sales.svg, in the slide's 760 × 320 viewBox.
  const controls = demo.querySelector('.pointer-controls');
  const [tuesday, friday] = controls.querySelectorAll('button');
  tuesday.addEventListener('click', () => point(172 / 760, 222 / 320));
  friday.addEventListener('click', () => point(484 / 760, 199 / 320));
  controls.hidden = false;

  for (const slide of demo.querySelectorAll('.pointer-slide')) {
    function aim(event) {
      const rect = slide.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      point(Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)));
    }
    slide.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      slide.setPointerCapture(event.pointerId);
      aim(event);
    });
    slide.addEventListener('pointermove', event => {
      if (slide.hasPointerCapture(event.pointerId)) aim(event);
    });
  }
}

// A single simulated press advances the deck once, even with two inputs or displays.
function initDemo(panel, reducedMotion) {
  const pointer = panel.querySelector('.pointer-demo');
  if (pointer) return initPointerDemo(pointer);

  const button = panel.querySelector('.cue-next');
  const status = panel.querySelector('[role="status"]');
  const screens = panel.querySelectorAll('.cue-laptop');
  const outage = panel.querySelector('input');
  const paths = panel.querySelectorAll('.cue-path');
  let slide = 1;

  if (outage) {
    const offline = panel.querySelector('.cloud-path span');
    const update = () => { offline.hidden = !outage.checked; };
    outage.addEventListener('change', update);
    update();
    outage.parentElement.hidden = false;
  }

  button.disabled = false;
  button.addEventListener('click', () => {
    slide = slide % 3 + 1;
    panel.dataset.slide = slide;
    status.textContent = `Slide ${slide} of 3`;

    if (reducedMotion.matches) return;
    // The T-Beam forwards the radio signal to USB. Backup paths run in parallel.
    const duration = outage ? 360 : 360 / paths.length;
    paths.forEach((path, index) => {
      if (outage?.checked && path.classList.contains('cloud-path')) return;
      const delay = outage ? 0 : index * duration;
      path.animate({ backgroundPosition: ['100% bottom', '0% bottom'] }, { duration, delay });
    });
    for (const screen of screens) {
      screen.animate({ opacity: [.65, 1] }, { delay: 280, duration: 180, fill: 'backwards' });
    }
  });
}

export function initDiagram(document) {
  const list = document.querySelector('.diagram-tabs');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const reducedMotion = document.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
  const compact = document.defaultView.matchMedia('(max-width: 820px)');
  const orient = () => list.setAttribute('aria-orientation', compact.matches ? 'horizontal' : 'vertical');
  compact.addEventListener('change', orient);
  orient();

  function activate(selected) {
    tabs.forEach((tab, index) => {
      const active = index === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[index].hidden = !active;
    });
  }

  tabs.forEach((tab, index) => {
    initDemo(panels[index], reducedMotion);
    tab.addEventListener('click', () => activate(index));
    tab.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight' || (!compact.matches && event.key === 'ArrowDown')) next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft' || (!compact.matches && event.key === 'ArrowUp')) next = (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      activate(next);
      tabs[next].focus();
    });
  });
  activate(0);
  list.hidden = false;
}

if (typeof document !== 'undefined') initDiagram(document);
