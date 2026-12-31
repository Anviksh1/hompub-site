// Edge entry point: static pages come from Workers Static Assets, /api/* comes here.

import { ApiError, handleApi, type Env } from './api';

const HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = new Headers(HEADERS);
    try {
      const body = await handleApi(request, env, headers);
      return new Response(JSON.stringify(body), { headers });
    } catch (e) {
      if (e instanceof ApiError) {
        return new Response(JSON.stringify({ error: e.code, message: e.message, ...e.extra }), { status: e.status, headers });
      }
      console.error(e);
      return new Response(JSON.stringify({ error: 'server', message: 'The server had a problem. Try again in a minute.' }), { status: 503, headers });
    }
  },
} satisfies ExportedHandler<Env>;
