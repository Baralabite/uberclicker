const desktopTransmitter = `<label><input type="radio" name="tx" value="cue"><span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M12 17v4m-4 0h8M10 8l-2 2 2 2m4-4 2 2-2 2"/></svg>
        Clikka Desktop</span></label>`;

const transmitterQuestion = companion => `
  <fieldset>
    <legend>Which transmitter are you using?</legend>
    <div>
      <label><input type="radio" name="tx" value="m5" checked><span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="3"/><path d="M7 6h7v9H7zM17 8v1m0 3v1M10 19h4"/></svg>
        ThinkNode M5</span></label>
      <label><input type="radio" name="tx" value="mobile"><span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/></svg>
        Phone or tablet</span></label>
      ${companion ? '' : desktopTransmitter}
    </div>
  </fieldset>`;

const receiverQuestions = `
  <fieldset name="hardware">
    <legend>Are you using a hardware receiver?</legend>
    <div>
      <label><input type="radio" name="rx" value="none" checked><span>No</span></label>
      <label><input type="radio" name="rx" value="m5"><span>ThinkNode M5</span></label>
      <label><input type="radio" name="rx" value="tbeam"><span>T-Beam Supreme</span></label>
    </div>
  </fieldset>
  <fieldset>
    <legend>Is Clikka Desktop receiving the clicks?</legend>
    <div>
      <label><input type="radio" name="desktop" value="no" checked><span>No</span></label>
      <label><input type="radio" name="desktop" value="yes"><span>Yes</span></label>
    </div>
  </fieldset>`;

const receiverNames = { m5: 'M5 receiver', tbeam: 'T-Beam Supreme' };
const oscInput = 'Set <strong>Cue input</strong> to <strong>Clikka remote / Desktop (identified OSC)</strong>. Note the listen port and save.';

function channelStep(tx, receiver) {
  if (receiver) return `<a href="setup.html#usb">Connect the ${receiver} by USB</a> to a Cloud channel in Clikka Desktop (Pro or free trial).`;
  if (tx === 'cue') return 'Open <strong>Cue</strong> in Clikka Desktop on the sending computer. <a href="setup.html#cloud">Pair it with a Cloud channel</a> on the receiving computer (Pro or free trial).';
  const remote = tx === 'm5' ? 'M5' : 'phone or tablet';
  return `<a href="setup.html#lan">Add your ${remote} to a free LAN channel</a> in Clikka Desktop. On separate networks, use <a href="setup.html#cloud">Cloud</a> (Pro or free trial).`;
}

function directCompanion(tx) {
  if (tx === 'mobile') {
    return [
      'In <a href="app-quick-start.html#phone">Clikka on your phone or tablet</a>, choose <strong>LAN → Save</strong>. Allow local network access and keep the app open.',
      'In Companion, set <strong>Cue input</strong> to <strong>Clikka LAN channel (free)</strong> and save.',
      'Reopen the connection, select your phone or tablet from the discovered remotes and save again.'
    ];
  }
  return [
    oscInput,
    'On the M5 transmitter, <a href="setup.html#actions">configure Wi-Fi and add a Bitfocus Companion action</a> to each button. Enter the Companion computer’s local IPv4 address and the matching port. Save the changes.'
  ];
}

export function connection(tx, rx, desktop, companion) {
  if (companion) return { steps: directCompanion(tx) };

  const receiver = tx === 'm5' && receiverNames[rx];
  const device = receiver || 'M5 transmitter';
  if (!desktop && tx !== 'm5') {
    return {
      title: 'Clikka Desktop sends the keystrokes',
      note: 'This remote sends network cues. To turn them into keystrokes, <a href="../index.html#downloads">install Clikka Desktop</a> on the presentation computer and choose <strong>Yes</strong> above. For direct keyboard control, use an M5.',
    };
  }

  const steps = [];
  if (receiver) steps.push(`<a href="lora-bands.html">Match the LoRa band</a> on both devices, then <a href="setup.html#lora">pair the M5 transmitter with the ${receiver}</a>.`);
  let title;
  if (desktop) {
    title = receiver ? 'Receive LoRa clicks over USB' : tx === 'cue' ? 'Connect through Clikka Cloud' : 'Connect over Wi-Fi';
    steps.push(channelStep(tx, receiver));
    steps.push('Under <strong>Cue mappings → Keyboard</strong>, choose <strong>System — focused application</strong>. Set the keys below, select <strong>Enable output</strong> and switch to your presentation.');
  } else {
    const usb = rx === 'tbeam';
    const method = usb ? 'USB' : 'Bluetooth';
    title = usb ? 'Connect the T-Beam over USB' : 'Connect over Bluetooth';
    steps.push(`On the ${device}, <a href="setup.html#actions">set both ${method} keyboard actions</a> to the keys below. You can close Clikka Desktop after setup.`,
      usb ? 'Keep the T-Beam plugged into the presentation computer with a USB data cable.'
          : `<a href="setup.html#bluetooth">Pair the ${device}</a> with the presentation computer. Keep your presentation in focus.`);
  }
  return { title, steps };
}

function initGuide(guide) {
  const companion = guide.dataset.guide === 'companion';
  const form = document.createElement('form');
  form.className = 'setup-picker';
  form.setAttribute('aria-label', 'Your Clikka setup');
  form.innerHTML = transmitterQuestion(companion) + (companion ? '' : receiverQuestions);
  guide.before(form);
  const { tx, rx, desktop, hardware } = form.elements;
  const result = guide.querySelector('.connection');
  const keys = guide.querySelector('.keys');
  const keycaps = [...guide.querySelectorAll('kbd')];
  const directKeys = keycaps.map(key => key.textContent);
  const desktopKeys = keys?.dataset.desktopKeys?.split(',') || directKeys;
  guide.setAttribute('aria-live', 'polite');

  function render() {
    // Only the M5 sends LoRa. Keep its receiver selection when switching remotes.
    if (hardware) hardware.hidden = tx.value !== 'm5';
    const { title, steps, note } = connection(tx.value, rx?.value, desktop?.value === 'yes', companion);
    const flash = tx.value === 'm5' ? '<p class="guide-note">New hardware? <a href="setup.html#flash">Flash Clikka first</a>.</p>' : '';
    result.innerHTML = (title ? `<h2>${title}</h2>` : '') + flash + (note ? `<p>${note}</p>` :
      `<ol>${steps.map(step => `<li>${step}</li>`).join('')}</ol>`);
    if (keys) {
      keys.hidden = !!note;
      const mapping = desktop.value === 'yes' ? desktopKeys : directKeys;
      keycaps.forEach((key, i) => { key.textContent = mapping[i]; });
    }
    if (!companion) guide.parentElement.querySelector('.rehearsal').hidden = !!note;
  }

  // Preserve the setup when returning from a linked article or sharing this page.
  const url = new URL(location.href);
  for (const input of form.querySelectorAll('input')) {
    if (url.searchParams.get(input.name) === input.value) input.checked = true;
  }
  if (companion) {
    url.searchParams.delete('rx');
    url.searchParams.delete('desktop');
  }
  form.addEventListener('change', event => {
    if (event.target.name === 'tx' && tx.value !== 'm5' && !companion) desktop.value = 'yes';
    render();
    url.hash = location.hash;
    for (const [name, value] of new FormData(form)) url.searchParams.set(name, value);
    history.replaceState(null, '', url);
  });
  render();
}

if (typeof document !== 'undefined') initGuide(document.querySelector('[data-guide]'));
