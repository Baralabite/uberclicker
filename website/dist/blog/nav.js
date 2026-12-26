const toggle = document.querySelector('.blog-nav button');
toggle.hidden = false;
toggle.addEventListener('click', () => {
  toggle.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded') !== 'true');
});
