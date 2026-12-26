function downloadPlatform({ userAgent, maxTouchPoints = 0 }) {
  if (/Android/i.test(userAgent)) return 'android';
  // iPadOS can report the same user agent as desktop Safari.
  const mac = /Macintosh|Mac OS X/i.test(userAgent);
  if (/iPhone|iPad|iPod/i.test(userAgent) || (mac && maxTouchPoints > 1)) return 'ios';
  if (/Mobile|CrOS/i.test(userAgent)) return;
  if (/Windows/i.test(userAgent)) return 'windows';
  if (mac) return 'mac';
  if (/Linux/i.test(userAgent)) return 'linux';
}

const platform = downloadPlatform(navigator);
if (platform) {
  const suggested = document.querySelector(`#downloads [data-platform="${platform}"]`);
  suggested?.classList.add('primary');
  suggested?.setAttribute('aria-description', 'Recommended for your device');
}
