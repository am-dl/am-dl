function allowedOrigin(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (!origin) return '';
    try {
        const parsed = new URL(origin);
        if (parsed.origin === new URL(request.url).origin) return origin;
    } catch {
        return '';
    }
    const configured = String(env?.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
    return configured.includes(origin) ? origin : '';
}

export async function withCors(context, next) {
    const { request, env } = context;
    const origin = allowedOrigin(request, env);

    if (request.method === 'OPTIONS') {
        const headers = new Headers({ 'Vary': 'Origin' });
        if (origin) {
            headers.set('Access-Control-Allow-Origin', origin);
            headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
            headers.set('Access-Control-Allow-Headers', 'Content-Type');
            headers.set('Access-Control-Max-Age', '86400');
        }
        return new Response(null, { status: 204, headers });
    }

    // an <img> or link on another site sends no Origin, only Sec-Fetch-Site
    const foreign = request.headers.has('Origin') || request.headers.get('Sec-Fetch-Site') === 'cross-site';
    const response = foreign && !origin
        ? Response.json({ error: 'Forbidden' }, { status: 403 })
        : await next();
    const result = new Response(response.body, response);
    if (origin) result.headers.set('Access-Control-Allow-Origin', origin);
    result.headers.set('Vary', 'Origin');
    if (!result.headers.has('Cache-Control')) result.headers.set('Cache-Control', 'private, no-store, no-transform');
    result.headers.set('X-Content-Type-Options', 'nosniff');
    return result;
}
