export function createRouter() {
    const routes = [];

    function add(methods, path, handler) {
        routes.push({ methods: new Set(methods), path, handler });
        return router;
    }

    const router = {
        get: (path, handler) => add(['GET'], path, handler),
        post: (path, handler) => add(['POST'], path, handler),
        route: (methods, path, handler) => add(methods, path, handler),
        match(method, pathname) {
            const onPath = routes.filter(route => route.path === pathname);
            if (onPath.length === 0) return null;
            for (const route of onPath) {
                if (route.methods.has(method)) return { handler: route.handler };
            }
            const allow = [...new Set(onPath.flatMap(route => [...route.methods]))];
            if (allow.includes('GET')) allow.push('HEAD');
            allow.push('OPTIONS');
            return { status: 405, allow: allow.join(', ') };
        }
    };

    return router;
}
