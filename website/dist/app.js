const buyCountry = document.querySelector('#buy-country');
function updateBuyLinks() {
  document.querySelectorAll('#buy-results .buy-options').forEach(list => {
    list.hidden = list.id !== buyCountry.value;
  });
}
buyCountry.addEventListener('change', updateBuyLinks);
updateBuyLinks();

const promo = document.querySelector('#promo');
const playLink = document.querySelector('.promo-play');
const video = document.querySelector('#promo video');
playLink.addEventListener('click', event => {
  if (!promo.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  promo.showModal();
  const compact = matchMedia('(max-width: 900px), (prefers-reduced-data: reduce)').matches || navigator.connection?.saveData;
  video.poster = video.dataset.poster;
  video.src = compact ? playLink.href : video.dataset.hdSrc;
  // Leave native controls available if the browser requires another tap.
  video.play().catch(() => {});
});
promo.addEventListener('click', event => {
  if (event.target === promo) promo.close();
});
promo.addEventListener('close', () => {
  video.pause();
  video.removeAttribute('src');
  video.load();
});
