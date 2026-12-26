// Default display currencies by territory (ISO codes from the system locale data).
export const currencies = {
  AD: 'EUR', AE: 'AED', AF: 'AFN', AG: 'XCD', AI: 'XCD', AL: 'ALL', AM: 'AMD', AO: 'AOA',
  AR: 'ARS', AS: 'USD', AT: 'EUR', AU: 'AUD', AW: 'AWG', AX: 'EUR', AZ: 'AZN',
  BA: 'BAM', BB: 'BBD', BD: 'BDT', BE: 'EUR', BF: 'XOF', BG: 'EUR', BH: 'BHD', BI: 'BIF',
  BJ: 'XOF', BL: 'EUR', BM: 'BMD', BN: 'BND', BO: 'BOB', BQ: 'USD', BR: 'BRL', BS: 'BSD',
  BT: 'BTN', BV: 'NOK', BW: 'BWP', BY: 'BYN', BZ: 'BZD',
  CA: 'CAD', CC: 'AUD', CD: 'CDF', CF: 'XAF', CG: 'XAF', CH: 'CHF', CI: 'XOF', CK: 'NZD',
  CL: 'CLP', CM: 'XAF', CN: 'CNY', CO: 'COP', CR: 'CRC', CU: 'CUP', CV: 'CVE', CW: 'XCG',
  CX: 'AUD', CY: 'EUR', CZ: 'CZK',
  DE: 'EUR', DJ: 'DJF', DK: 'DKK', DM: 'XCD', DO: 'DOP', DZ: 'DZD',
  EC: 'USD', EE: 'EUR', EG: 'EGP', EH: 'MAD', ER: 'ERN', ES: 'EUR', ET: 'ETB',
  FI: 'EUR', FJ: 'FJD', FK: 'FKP', FM: 'USD', FO: 'DKK', FR: 'EUR',
  GA: 'XAF', GB: 'GBP', GD: 'XCD', GE: 'GEL', GF: 'EUR', GG: 'GBP', GH: 'GHS', GI: 'GIP',
  GL: 'DKK', GM: 'GMD', GN: 'GNF', GP: 'EUR', GQ: 'XAF', GR: 'EUR', GS: 'GBP', GT: 'GTQ',
  GU: 'USD', GW: 'XOF', GY: 'GYD',
  HK: 'HKD', HM: 'AUD', HN: 'HNL', HR: 'EUR', HT: 'HTG', HU: 'HUF',
  ID: 'IDR', IE: 'EUR', IL: 'ILS', IM: 'GBP', IN: 'INR', IO: 'USD', IQ: 'IQD', IR: 'IRR',
  IS: 'ISK', IT: 'EUR',
  JE: 'GBP', JM: 'JMD', JO: 'JOD', JP: 'JPY',
  KE: 'KES', KG: 'KGS', KH: 'KHR', KI: 'AUD', KM: 'KMF', KN: 'XCD', KP: 'KPW', KR: 'KRW',
  KW: 'KWD', KY: 'KYD', KZ: 'KZT',
  LA: 'LAK', LB: 'LBP', LC: 'XCD', LI: 'CHF', LK: 'LKR', LR: 'LRD', LS: 'LSL', LT: 'EUR',
  LU: 'EUR', LV: 'EUR', LY: 'LYD',
  MA: 'MAD', MC: 'EUR', MD: 'MDL', ME: 'EUR', MF: 'EUR', MG: 'MGA', MH: 'USD', MK: 'MKD',
  ML: 'XOF', MM: 'MMK', MN: 'MNT', MO: 'MOP', MP: 'USD', MQ: 'EUR', MR: 'MRU', MS: 'XCD',
  MT: 'EUR', MU: 'MUR', MV: 'MVR', MW: 'MWK', MX: 'MXN', MY: 'MYR', MZ: 'MZN',
  NA: 'NAD', NC: 'XPF', NE: 'XOF', NF: 'AUD', NG: 'NGN', NI: 'NIO', NL: 'EUR', NO: 'NOK',
  NP: 'NPR', NR: 'AUD', NU: 'NZD', NZ: 'NZD',
  OM: 'OMR', PA: 'PAB', PE: 'PEN', PF: 'XPF', PG: 'PGK', PH: 'PHP', PK: 'PKR', PL: 'PLN',
  PM: 'EUR', PN: 'NZD', PR: 'USD', PS: 'ILS', PT: 'EUR', PW: 'USD', PY: 'PYG',
  QA: 'QAR', RE: 'EUR', RO: 'RON', RS: 'RSD', RU: 'RUB', RW: 'RWF',
  SA: 'SAR', SB: 'SBD', SC: 'SCR', SD: 'SDG', SE: 'SEK', SG: 'SGD', SH: 'SHP', SI: 'EUR',
  SJ: 'NOK', SK: 'EUR', SL: 'SLE', SM: 'EUR', SN: 'XOF', SO: 'SOS', SR: 'SRD', SS: 'SSP',
  ST: 'STN', SV: 'USD', SX: 'XCG', SY: 'SYP', SZ: 'SZL',
  TC: 'USD', TD: 'XAF', TF: 'EUR', TG: 'XOF', TH: 'THB', TJ: 'TJS', TK: 'NZD', TL: 'USD',
  TM: 'TMT', TN: 'TND', TO: 'TOP', TR: 'TRY', TT: 'TTD', TV: 'AUD', TW: 'TWD', TZ: 'TZS',
  UA: 'UAH', UG: 'UGX', UM: 'USD', US: 'USD', UY: 'UYU', UZ: 'UZS',
  VA: 'EUR', VC: 'XCD', VE: 'VES', VG: 'USD', VI: 'USD', VN: 'VND', VU: 'VUV',
  WF: 'XPF', WS: 'WST', XK: 'EUR', YE: 'YER', YT: 'EUR', ZA: 'ZAR', ZM: 'ZMW', ZW: 'ZWG'
};

const europe = new Set('AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA XK'.split(' '));

function retailerRegion(country) {
  if (['AU', 'NZ', 'US'].includes(country)) return 'buy-' + country.toLowerCase();
  return europe.has(country) ? 'buy-eu' : 'buy-world';
}

export function initRetailers(document) {
  const lists = document.querySelectorAll('#buy-results .buy-options');
  const usStore = document.querySelector('#tbeam-us');
  return country => {
    const region = retailerRegion(country);
    for (const list of lists) list.hidden = list.id !== region;
    usStore.hidden = region !== 'buy-us';
  };
}

export function localCountry(country, languages = []) {
  if (Object.hasOwn(currencies, country)) return country;
  for (const language of languages) {
    try {
      const { region } = new Intl.Locale(language);
      if (Object.hasOwn(currencies, region)) return region;
    } catch { /* Ignore malformed browser locales. */ }
  }
  return 'AU';
}

const preference = 'clikka.country';

export async function initCountry(document, navigator, fetchCountry, onChange) {
  const picker = document.querySelector('#country-picker');
  const select = document.querySelector('#country');
  const label = document.querySelector('#country-code');
  const names = new Intl.DisplayNames(navigator.languages, { type: 'region' });
  const collator = new Intl.Collator(navigator.languages);
  const countries = Object.keys(currencies).sort((a, b) => collator.compare(names.of(a), names.of(b)));
  for (const code of countries) {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = `${names.of(code)} (${currencies[code]})`;
    select.append(option);
  }

  let revision = 0;
  async function choose(country) {
    const current = ++revision;
    if (!Object.hasOwn(currencies, country)) {
      try {
        const response = await fetchCountry('/api/country', { signal: AbortSignal.timeout(2000) });
        if (response.ok) country = (await response.json()).country;
      } catch { /* Static previews and offline visits use the browser region. */ }
      if (current !== revision) return;
      country = localCountry(country, navigator.languages);
    }
    select.value = country;
    label.textContent = country;
    picker.title = `Change country · ${names.of(country)}`;
    return onChange?.(country, current === 1);
  }

  select.addEventListener('change', () => {
    const country = select.value;
    try {
      if (country) document.defaultView.localStorage.setItem(preference, country);
      else document.defaultView.localStorage.removeItem(preference);
    } catch { /* The selector still works with storage blocked. */ }
    return choose(country);
  });
  let saved;
  try { saved = document.defaultView.localStorage.getItem(preference); } catch { /* Storage may be blocked. */ }
  picker.hidden = false;
  return choose(saved);
}
