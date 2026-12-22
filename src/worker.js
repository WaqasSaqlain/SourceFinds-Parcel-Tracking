import { trackOne, translateTextsToDutch } from './track.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function errorPayload(number, carrier, message) {
  return {
    ok: false,
    number,
    carrier,
    carrierName: '',
    status: 'error',
    statusLabel: 'Could not check',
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/translate') {
      if (request.method !== 'POST') return json({ error: 'Use POST for /api/translate.' }, 405);
      const raw = await request.text().catch(() => '');
      if (raw.length > 40000) return json({ error: 'Too many texts.' }, 413);
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        return json({ error: 'Send JSON.' }, 400);
      }
      const texts = Array.isArray(body?.texts) ? body.texts.filter((text) => typeof text === 'string').slice(0, 100) : [];
      if (texts.length === 0) return json({ texts: [] });
      try {
        return json({ texts: await translateTextsToDutch(texts) });
      } catch {
        return json({ texts });
      }
    }

    if (url.pathname === '/api/track') {
      if (request.method !== 'GET') return json({ error: 'Use GET for /api/track.' }, 405);
      const number = url.searchParams.get('number') || '';
      const carrier = url.searchParams.get('carrier') || 'auto';
      const postcode = url.searchParams.get('postcode') || '';
      const code = url.searchParams.get('code') || '';
      const session = url.searchParams.get('session') || '';
      try {
        const result = await trackOne({ number, carrier, postcode, code, session });
        return json(result);
      } catch (error) {
        console.error('Tracking error:', error);
        return json(errorPayload(number, carrier, 'Something went wrong while checking this parcel. Try again in a moment.'));
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },
};
