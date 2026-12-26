// Reference rates: https://frankfurter.dev/. Checkout remains in AUD.
import { currencies, initCountry, initRetailers, localCountry } from './country.mjs';

export function localCurrency(country, languages) {
  return currencies[localCountry(country, languages)];
}

export async function initPricing(document, navigator, fetchRate = fetch) {
  const select = document.querySelector('#price-currency');
  // The shared blog header also lets visitors choose their country.
  if (!select) return initCountry(document, navigator, fetchRate);
  const showRetailers = initRetailers(document);
  const comparison = document.querySelectorAll('#compare [data-aud]');
  const amount = document.querySelector('#annual-price');
  const codeLabel = document.querySelector('#price-code');
  const note = document.querySelector('#exchange-note');
  const display = document.querySelector('#price-display');
  let revision = 0;
  const names = new Intl.DisplayNames(navigator.languages, { type: 'currency' });
  for (const code of [...new Set(Object.values(currencies))].sort()) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = `${code} — ${names.of(code)}`;
    select.append(option);
  }
  select.value = 'AUD';
  document.querySelector('#currency-picker').hidden = false;

  function render(currency, rate, message) {
    const money = new Intl.NumberFormat(navigator.languages, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      trailingZeroDisplay: currency === 'AUD' ? 'stripIfInteger' : 'auto'
    });
    amount.textContent = money.format(25 * rate);
    codeLabel.textContent = currency;
    note.textContent = message;
    document.querySelector('#compare-code').textContent = currency;
    document.querySelector('#compare-currency').textContent = currency === 'AUD'
      ? 'Prices are in AUD.' : `Prices are estimates in ${currency}. Local retail prices may differ.`;
    for (const price of comparison) {
      // Prefer published prices when displaying a plan in its original currency.
      const value = price.dataset[currency.toLowerCase()] ?? price.dataset.aud * rate;
      price.textContent = money.format(value);
    }
  }

  async function update() {
    const current = ++revision;
    const currency = select.value;
    render('AUD', 1, currency === 'AUD' ? 'Billed in AUD.' : `Loading ${currency} estimate… Showing AUD.`);
    display.setAttribute('aria-busy', String(currency !== 'AUD'));
    if (currency === 'AUD') return;
    try {
      const response = await fetchRate(`https://api.frankfurter.dev/v2/rate/AUD/${currency}`, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('Rate unavailable');
      const data = await response.json();
      if (data.base !== 'AUD' || data.quote !== currency || !Number.isFinite(data.rate) || data.rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) throw new Error('Invalid rate');
      if (current !== revision) return;
      render(currency, data.rate, `Estimate at ${data.date} exchange rate. Billed at AUD $25/year; your bank’s rate may vary.`);
    } catch {
      if (current === revision) render('AUD', 1, `Exchange rate unavailable for ${currency}. Showing AUD; billed at AUD $25/year.`);
    } finally {
      if (current === revision) display.setAttribute('aria-busy', 'false');
    }
  }

  select.addEventListener('change', update);
  return initCountry(document, navigator, fetchRate, (country, initial) => {
    showRetailers(country);
    if (initial && revision > 0) return; // Currency was changed during detection.
    select.value = currencies[country];
    return update();
  });
}

if (typeof document !== 'undefined') void initPricing(document, navigator);
