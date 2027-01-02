import { secureFetch, ResponseTooLarge, validateTargetUrl } from '../lib/secure-fetch.js';

function jsonError(message, status = 400) {
  return Response.json({ error: message }, { status });
}

export default async function onRequest(context) {
  const { request, env } = context;

  const url = new URL(request.url);
  const targetUrl = url.searchParams.get('target');

  const validated = validateTargetUrl(targetUrl, env);
  if (!validated.ok) {
    return jsonError(validated.error, 400);
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
    'Origin': validated.url.origin
  };

  try {
    const upstream = await secureFetch('media', validated.url.href, {
      method: request.method,
      signal: request.signal,
      headers
    }, env);

    const type = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!upstream.ok || !/^(?:(?:audio|video)\/[a-z0-9.+-]+|image\/(?:jpeg|png|webp|avif|gif)|application\/(?:octet-stream|mp4|vnd\.apple\.mpegurl|x-mpegurl))$/.test(type)) {
      await upstream.body?.cancel();
      return jsonError('Media unavailable', upstream.ok ? 415 : 502);
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: {
      'Content-Type': type, 'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment', 'Cross-Origin-Resource-Policy': 'same-origin'
    }});
  } catch (e) {
    if (e instanceof ResponseTooLarge) return jsonError('Media too large', 413);
    console.error('[media] proxy error');
    return jsonError('Proxy request failed', 502);
  }
}
