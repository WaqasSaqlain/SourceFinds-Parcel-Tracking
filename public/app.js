(function () {
  'use strict';

  const STORAGE_KEY = 'parcel-desk-v1';
  const MAX_BATCH = 20;
  const MAX_SAVED = 60;
  const CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/;
  const CJK_ALL = /[\u3400-\u9fff\uf900-\ufaff]/g;

  const CARRIER_LABELS = {
    asgyl: 'ASGYL',
    'dhl-nl': 'DHL',
  };

  const CARRIER_NAMES = {
    asgyl: 'ASGYL',
    'dhl-nl': 'DHL Benelux',
  };

  const PROGRESS_STEPS = ['Label created', 'On the way', 'Out for delivery', 'Delivered'];
  const PROGRESS_INDEX = {
    pending: 0,
    in_transit: 1,
    out_for_delivery: 2,
    delivered: 3,
  };

  const ICONS = {
    copy: '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><rect x="8" y="8" width="11" height="12" rx="2.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v9a2 2 0 002 2h2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 21s7-5.8 7-11.2A7 7 0 105 9.8C5 15.2 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="9.8" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    truck: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M2.5 6.5h11v10h-11zM13.5 10h4l3 3v3.5h-7z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="7" cy="17.5" r="2" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="17" cy="17.5" r="2" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    external: '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M9 5H5.5A1.5 1.5 0 004 6.5v12A1.5 1.5 0 005.5 20h12a1.5 1.5 0 001.5-1.5V15M14 4h6v6M20 4l-9 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  const state = {
    items: [],
    postcode: '',
    carrier: 'auto',
    asgylSession: '',
    busy: false,
  };

  const els = {
    form: document.getElementById('track-form'),
    numbers: document.getElementById('numbers'),
    carrier: document.getElementById('carrier'),
    postcode: document.getElementById('postcode'),
    formError: document.getElementById('form-error'),
    trackBtn: document.getElementById('track-btn'),
    trackLabel: document.querySelector('#track-btn .btn-label'),
    refreshBtn: document.getElementById('refresh-btn'),
    clearBtn: document.getElementById('clear-btn'),
    listActions: document.getElementById('list-actions'),
    summary: document.getElementById('summary'),
    sumTotal: document.getElementById('sum-total'),
    sumTransit: document.getElementById('sum-transit'),
    sumDelivered: document.getElementById('sum-delivered'),
    sumIssues: document.getElementById('sum-issues'),
    emptyState: document.getElementById('empty-state'),
    parcels: document.getElementById('parcels'),
    toast: document.getElementById('toast'),
  };

  let toastTimer = null;

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value == null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key === 'attrs') {
          for (const [name, val] of Object.entries(value)) {
            if (val != null && val !== false) node.setAttribute(name, val === true ? '' : String(val));
          }
        } else if (key in node) node[key] = value;
        else node.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function icon(name) {
    const span = document.createElement('span');
    span.className = 'icon';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = ICONS[name] || '';
    return span;
  }

  function normalizeNumber(raw) {
    return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  function makeId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && Array.isArray(saved.items)) {
        state.items = saved.items.filter((item) => item && typeof item.number === 'string' && typeof item.id === 'string').slice(0, MAX_SAVED);
        state.postcode = typeof saved.postcode === 'string' ? saved.postcode : '';
        state.carrier = ['auto', 'dhl', 'asgyl'].includes(saved.carrier) ? saved.carrier : 'auto';
        state.asgylSession = typeof saved.asgylSession === 'string' ? saved.asgylSession.slice(0, 800) : '';
      }
    } catch {
      // A broken or blocked storage should not stop the page from working.
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        items: state.items.map(({ fresh, ...item }) => item),
        postcode: state.postcode,
        carrier: state.carrier,
        asgylSession: state.asgylSession,
      }));
    } catch {
      // Private browsing can refuse storage. The list still works for this visit.
    }
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2200);
  }

  function showFormError(message) {
    els.formError.textContent = message;
    els.formError.hidden = !message;
  }

  function parseLocalDate(value) {
    if (!value) return null;
    let text = String(value).trim();
    if (!text) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) text += 'T00:00:00';
    else text = text.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2');
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatWhen(value) {
    const date = parseLocalDate(value);
    if (!date) return String(value || '').trim();
    const hasTime = !/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim());
    try {
      return new Intl.DateTimeFormat('en-GB', hasTime
        ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
        : { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
    } catch {
      return String(value || '').trim();
    }
  }

  function timeAgo(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
    if (seconds < 45) return 'just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours + ' hr ago';
    const days = Math.round(hours / 24);
    if (days < 7) return days + (days === 1 ? ' day ago' : ' days ago');
    return formatWhen(value);
  }

  function guessCarrier(mode, number) {
    if (mode === 'dhl') return 'dhl-nl';
    if (mode === 'asgyl') return 'asgyl';
    if (/^JVGL/.test(number)) return 'dhl-nl';
    if (/^[A-Z]{2}\d{9}DE$/.test(number)) return 'dhl-nl';
    if (/^3S/.test(number)) return 'dhl-nl';
    return 'asgyl';
  }

  function networkErrorResult(number, mode, status, message) {
    const carrier = guessCarrier(mode, number);
    return {
      ok: false,
      number,
      carrier,
      carrierName: CARRIER_NAMES[carrier] || 'carrier',
      status,
      statusLabel: status === 'blocked' ? 'Verification needed' : 'Could not check',
      statusDetail: null,
      message,
      location: null,
      updatedAt: null,
      eta: null,
      events: [],
      trackingUrl: '',
      captcha: null,
      asgylSession: null,
    };
  }

  async function fetchResult(number, mode, postcode, extra = {}) {
    try {
      const url = new URL('/api/track', window.location.origin);
      url.searchParams.set('number', number);
      url.searchParams.set('carrier', mode);
      if (postcode) url.searchParams.set('postcode', postcode);
      if (extra.code) url.searchParams.set('code', extra.code);
      const session = extra.session || state.asgylSession;
      if (session) url.searchParams.set('session', session);
      const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Bad response');
      const data = await response.json();
      if (!data || typeof data !== 'object' || !data.status) throw new Error('Bad response');
      return data;
    } catch {
      return networkErrorResult(number, mode, 'error', 'Could not reach the tracking service. Check your internet connection and press Refresh all.');
    }
  }

  function checkedText(item) {
    if (!item.checkedAt) return '';
    const ago = timeAgo(item.checkedAt);
    return ago ? 'Checked ' + ago : '';
  }

  function makeProgress(status) {
    const current = PROGRESS_INDEX[status];
    if (current === undefined) return null;
    return h('div', { class: 'progress', attrs: { 'aria-label': 'Shipment progress' } },
      PROGRESS_STEPS.map((label, index) => {
        let cls = 'progress-step';
        if (index < current || status === 'delivered') cls += ' done';
        else if (index === current) cls += ' active';
        return h('div', { class: cls, attrs: { 'aria-current': index === current ? 'step' : null } },
          h('span', { class: 'step-dot' }),
          h('span', { class: 'step-label', text: label })
        );
      })
    );
  }

  function makeTimeline(events) {
    if (!events || events.length === 0) return null;
    const details = h('details', { class: 'timeline', open: events.length <= 4 },
      h('summary', null,
        h('span', null, 'Tracking history ', h('span', { class: 'timeline-count', text: events.length + (events.length === 1 ? ' update' : ' updates') }))
      ),
      h('ol', { class: 'timeline-list' },
        events.map((event) => h('li', { class: 'timeline-item' },
          h('span', { class: 'timeline-marker', attrs: { 'aria-hidden': 'true' } }),
          h('div', { class: 'timeline-content' },
            event.date ? h('time', { class: 'timeline-date', text: formatWhen(event.date) }) : null,
            h('span', { class: 'timeline-desc', text: event.description || 'Tracking update' }),
            event.location ? h('span', { class: 'timeline-place', text: event.location }) : null
          )
        ))
      )
    );
    return details;
  }

  function noticeClass(status) {
    if (status === 'needs_postcode') return 'notice is-warn';
    if (status === 'attention') return 'notice is-warn';
    if (status === 'blocked' || status === 'error' || status === 'not_found') return 'notice is-neutral';
    return 'notice';
  }

  function buildCard(item) {
    const res = item.result;
    const number = item.number;
    const statusKey = res ? res.status : 'pending';
    const carrierKey = res && CARRIER_LABELS[res.carrier] ? res.carrier : guessCarrier(item.carrier, number);
    const carrierLabel = CARRIER_LABELS[carrierKey] || 'Parcel';
    const carrierName = (res && res.carrierName) || CARRIER_NAMES[carrierKey] || 'carrier';
    const statusLabel = res ? res.statusLabel : 'Checking…';
    const detail = res
      ? (res.statusDetail || (res.ok ? res.message : null) || (res.ok ? 'No new information from the carrier yet.' : null))
      : 'Asking the carrier for the latest update…';

    const card = h('article', {
      class: 'parcel-card' + (item.fresh ? ' is-fresh' : ''),
      dataset: { status: statusKey, number },
    });

    // Header: carrier, number, remove
    card.append(h('div', { class: 'parcel-top' },
      h('div', { class: 'parcel-id' },
        h('span', { class: 'carrier-tag carrier-' + carrierKey, text: carrierLabel }),
        h('button', {
          class: 'number-btn', type: 'button', title: 'Copy tracking number',
          dataset: { copy: number }, attrs: { 'aria-label': 'Copy tracking number ' + number },
        }, number, icon('copy'))
      ),
      h('button', {
        class: 'remove-btn', type: 'button', title: 'Remove parcel',
        dataset: { remove: item.id }, attrs: { 'aria-label': 'Remove parcel ' + number },
      }, '×')
    ));

    // Status
    const checked = checkedText(item);
    card.append(h('div', { class: 'status-row' },
      h('span', { class: 'status-pill status-' + statusKey }, h('span', { class: 'status-dot' }), statusLabel),
      checked ? h('span', { class: 'checked-at', text: checked }) : null
    ));
    if (detail) card.append(h('p', { class: 'status-detail', text: detail }));

    // Meta: location / last update / ETA
    if (res) {
      const meta = [];
      if (res.location) meta.push(h('span', { class: 'meta-item' }, icon('pin'), res.location));
      if (res.updatedAt) meta.push(h('span', { class: 'meta-item' }, icon('clock'), formatWhen(res.updatedAt)));
      if (res.eta && ['pending', 'in_transit', 'out_for_delivery'].includes(res.status)) {
        meta.push(h('span', { class: 'meta-item eta' }, icon('truck'), 'Expected ', formatWhen(res.eta)));
      }
      if (meta.length) card.append(h('div', { class: 'parcel-meta' }, meta));
    }

    // ASGYL letter check: show the picture from the ASGYL site and let the user type the letters.
    if (res && res.captcha && res.captcha.image) {
      card.append(h('form', { class: 'captcha-box', dataset: { captchaForm: number } },
        h('img', {
          class: 'captcha-image', src: res.captcha.image,
          alt: 'Security code picture from ASGYL', width: 80, height: 26,
        }),
        h('label', { class: 'captcha-field' },
          h('span', { class: 'captcha-hint', text: 'Type the letters in the picture' }),
          h('input', {
            class: 'captcha-input', type: 'text', name: 'code', maxlength: 6, autocomplete: 'off',
            autocapitalize: 'characters', spellcheck: false, required: true,
            attrs: { 'aria-label': 'Letters from the security picture for ' + number },
          })
        ),
        h('button', { class: 'btn btn-primary captcha-btn', type: 'submit' }, 'Check')
      ));
    }

    // Message for issues or an extra note that is not already the main detail line.
    const note = res && res.message && (!res.ok || res.statusDetail);
    if (note) card.append(h('p', { class: noticeClass(res.status), text: res.message }));

    // Progress
    if (res) {
      const progress = makeProgress(res.status);
      if (progress) card.append(progress);
    }

    // History
    if (res) {
      const timeline = makeTimeline(res.events || []);
      if (timeline) card.append(timeline);
    }

    // Footer
    const link = res && res.trackingUrl
      ? h('a', {
          class: 'carrier-link', href: res.trackingUrl, target: '_blank', rel: 'noopener noreferrer',
        }, 'Open ' + carrierName + ' site', icon('external'))
      : h('span', { class: 'checked-at', text: res ? '' : 'Please wait…' });
    card.append(h('div', { class: 'parcel-foot' },
      link,
      h('button', {
        class: 'copy-btn', type: 'button', dataset: { copy: number }, attrs: { 'aria-label': 'Copy number ' + number },
      }, icon('copy'), 'Copy number')
    ));

    return card;
  }

  function updateSummary() {
    const total = state.items.length;
    let transit = 0;
    let delivered = 0;
    let issues = 0;
    for (const item of state.items) {
      const status = item.result && item.result.status;
      if (status === 'in_transit' || status === 'out_for_delivery') transit += 1;
      else if (status === 'delivered') delivered += 1;
      else if (['attention', 'not_found', 'needs_postcode', 'blocked', 'error'].includes(status)) issues += 1;
    }
    els.sumTotal.textContent = String(total);
    els.sumTransit.textContent = String(transit);
    els.sumDelivered.textContent = String(delivered);
    els.sumIssues.textContent = String(issues);
  }

  function render() {
    const hasItems = state.items.length > 0;
    els.emptyState.hidden = hasItems;
    els.summary.hidden = !hasItems;
    els.listActions.hidden = !hasItems;
    updateSummary();

    if (!hasItems) {
      els.parcels.replaceChildren();
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of state.items) {
      fragment.append(buildCard(item));
      item.fresh = false;
    }
    els.parcels.replaceChildren(fragment);
  }

  function setBusy(busy) {
    state.busy = busy;
    els.trackBtn.disabled = busy;
    els.refreshBtn.disabled = busy;
    els.clearBtn.disabled = busy;
    els.trackLabel.textContent = busy ? 'Checking parcels…' : 'Track parcels';
    const refreshLabel = els.refreshBtn.querySelector('span:not(.icon)');
    if (refreshLabel) refreshLabel.textContent = busy ? 'Checking…' : 'Refresh all';
    els.refreshBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  async function trackItems(items) {
    if (state.busy || items.length === 0) return;
    setBusy(true);
    const postcode = els.postcode.value.trim();
    const queue = items.slice();
    const workerCount = Math.min(3, queue.length);

    async function worker() {
      while (queue.length > 0) {
        const item = queue.shift();
        const mode = ['auto', 'dhl', 'asgyl'].includes(item.carrier) ? item.carrier : 'auto';
        const result = await fetchResult(item.number, mode, postcode);
        // The user may have removed this parcel while it was being checked.
        if (!state.items.some((entry) => entry.id === item.id)) continue;
        item.result = result;
        item.checkedAt = new Date().toISOString();
        if (result && result.asgylSession) state.asgylSession = result.asgylSession;
        saveState();
        render();
        translateSaved();
      }
    }

    try {
      await Promise.all(Array.from({ length: workerCount }, worker));
    } finally {
      setBusy(false);
    }
  }

  function splitInput(raw) {
    return String(raw || '')
      .split(/[\n,;]+/)
      .map(normalizeNumber)
      .filter(Boolean);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (state.busy) return;
    showFormError('');

    const allTokens = splitInput(els.numbers.value);
    if (allTokens.length === 0) {
      showFormError('Add at least one tracking number. You can paste several, one per line.');
      els.numbers.focus();
      return;
    }
    const unique = [...new Set(allTokens)];
    if (unique.length > MAX_BATCH) {
      showFormError('Please add up to ' + MAX_BATCH + ' tracking numbers at a time. You can add the rest after this batch.');
      return;
    }
    const tooShort = unique.find((value) => value.length < 4 || value.length > 60);
    if (tooShort) {
      showFormError('"' + tooShort + '" does not look like a tracking number. Check it and try again.');
      return;
    }

    const mode = els.carrier.value;
    const targets = [];
    const freshItems = [];

    for (const number of unique) {
      const existing = state.items.find((item) => item.number === number);
      if (existing) {
        if (mode !== 'auto') existing.carrier = mode;
        targets.push(existing);
      } else {
        const item = {
          id: makeId(), number, carrier: mode,
          result: null, checkedAt: null, fresh: true,
        };
        freshItems.push(item);
        targets.push(item);
      }
    }

    if (state.items.length + freshItems.length > MAX_SAVED) {
      showFormError('The list can hold ' + MAX_SAVED + ' parcels. Remove a few old ones before adding more.');
      return;
    }

    state.items = [...freshItems, ...state.items];
    state.postcode = els.postcode.value.trim();
    state.carrier = mode;
    saveState();
    els.numbers.value = '';
    render();
    await trackItems(targets);
    if (targets.length === 1) showToast('Checked 1 parcel');
    else showToast('Checked ' + targets.length + ' parcels');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the older copy method.
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function handleListClick(event) {
    const copyTarget = event.target.closest('[data-copy]');
    if (copyTarget) {
      copyText(copyTarget.dataset.copy).then((ok) => showToast(ok ? 'Tracking number copied' : 'Could not copy. Select the number by hand.'));
      return;
    }
    const removeTarget = event.target.closest('[data-remove]');
    if (removeTarget) {
      if (state.busy) return;
      const id = removeTarget.dataset.remove;
      state.items = state.items.filter((item) => item.id !== id);
      saveState();
      render();
      showToast('Parcel removed');
    }
  }

  async function handleCaptchaSubmit(event) {
    const formEl = event.target.closest('[data-captcha-form]');
    if (!formEl) return;
    event.preventDefault();
    if (state.busy) return;
    const number = formEl.dataset.captchaForm;
    const item = state.items.find((entry) => entry.number === number);
    const input = formEl.querySelector('.captcha-input');
    const code = input ? input.value.trim().replace(/\s+/g, '') : '';
    if (!item) return;
    if (!code) {
      showToast('Type the letters from the picture first.');
      if (input) input.focus();
      return;
    }
    setBusy(true);
    try {
      const session = (item.result && item.result.asgylSession) || state.asgylSession;
      const result = await fetchResult(number, 'asgyl', els.postcode.value.trim(), { code, session });
      if (!state.items.some((entry) => entry.id === item.id)) return;
      item.result = result;
      item.checkedAt = new Date().toISOString();
      if (result && result.asgylSession) state.asgylSession = result.asgylSession;
      saveState();
      render();
      translateSaved();
      if (result.ok) showToast('ASGYL tracking loaded');
      else if (result.status === 'blocked') showToast('That code did not match. Try the new picture.');
    } finally {
      setBusy(false);
    }
  }

  function handleClear() {
    if (state.busy || state.items.length === 0) return;
    const ok = window.confirm('Remove all parcels from this list? This only clears the list on this device.');
    if (!ok) return;
    state.items = [];
    saveState();
    render();
    showToast('List cleared');
  }

  function collectSavedCjkTexts() {
    const texts = new Set();
    const check = (value) => { if (typeof value === 'string' && CJK_CHAR.test(value)) texts.add(value); };
    for (const item of state.items) {
      const res = item.result;
      if (!res) continue;
      check(res.statusDetail);
      check(res.location);
      check(res.message);
      for (const event of Array.isArray(res.events) ? res.events : []) {
        check(event.description);
        check(event.location);
      }
    }
    return [...texts];
  }

  /** Saved cards from before the translation feature can still hold Chinese text. Translate them now. */
  async function translateSaved() {
    const texts = collectSavedCjkTexts();
    if (texts.length === 0) return;
    const map = new Map();
    for (let start = 0; start < texts.length; start += 60) {
      const chunk = texts.slice(start, start + 60);
      try {
        const response = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ texts: chunk }),
        });
        if (!response.ok) continue;
        const data = await response.json();
        if (data && Array.isArray(data.texts) && data.texts.length === chunk.length) {
          chunk.forEach((text, index) => {
            const out = data.texts[index];
            const sourceCount = (text.match(CJK_ALL) || []).length;
            const outCount = typeof out === 'string' ? (out.match(CJK_ALL) || []).length : sourceCount;
            if (typeof out === 'string' && out && out !== text && outCount < sourceCount) map.set(text, out);
          });
        }
      } catch {
        // Keep the original text and try again on the next visit.
      }
    }
    if (map.size === 0) return;
    let changed = false;
    const swap = (value) => (typeof value === 'string' && map.has(value) ? ((changed = true), map.get(value)) : value);
    for (const item of state.items) {
      const res = item.result;
      if (!res) continue;
      res.statusDetail = swap(res.statusDetail);
      res.location = swap(res.location);
      res.message = swap(res.message);
      for (const event of Array.isArray(res.events) ? res.events : []) {
        event.description = swap(event.description);
        event.location = swap(event.location);
      }
    }
    if (changed) {
      saveState();
      render();
    }
  }

  function init() {
    loadState();
    els.carrier.value = state.carrier;
    els.postcode.value = state.postcode;

    els.form.addEventListener('submit', handleSubmit);
    els.parcels.addEventListener('click', handleListClick);
    els.parcels.addEventListener('submit', handleCaptchaSubmit);
    els.refreshBtn.addEventListener('click', () => {
      if (state.busy) return;
      const run = trackItems(state.items.slice());
      run.then(() => {
        if (state.items.length > 0) showToast('Tracking is up to date');
      });
    });
    els.clearBtn.addEventListener('click', handleClear);

    els.carrier.addEventListener('change', () => {
      state.carrier = els.carrier.value;
      saveState();
    });
    els.postcode.addEventListener('input', () => {
      state.postcode = els.postcode.value.trim();
      saveState();
    });
    els.numbers.addEventListener('input', () => {
      if (!els.formError.hidden) showFormError('');
    });

    render();
    translateSaved();
  }

  init();
})();
