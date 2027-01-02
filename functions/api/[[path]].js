import { app } from '../../server/app.js';

export function onRequest(context) {
    return app(context.request, context.env, context);
}
