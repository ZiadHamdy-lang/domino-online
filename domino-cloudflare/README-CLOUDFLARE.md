# دومينو الحارة - Cloudflare deployment

This branch adapts the online backend to Cloudflare Workers + SQLite-backed Durable Objects. The browser game rules remain in `public/core.js`; room state is stored per room in a Durable Object, and realtime updates/signaling use WebSockets.

## Deploy from Cloudflare dashboard

1. In Workers & Pages, connect the GitHub repository `domino-online`.
2. Set the root directory to `domino-cloudflare` if the dashboard asks for one.
3. Build command: `npm install`
4. Deploy command: `npx wrangler deploy`
5. Set the Worker build root directory to `domino-cloudflare` (the folder containing `wrangler.jsonc`).
6. The `wrangler.jsonc` file configures static assets, the `ROOMS` Durable Object binding, and its initial SQLite migration.

## Local development

```bash
npm install
npm run dev
```

## Notes

- The frontend is served from the Worker assets binding.
- `/api/create`, `/api/join`, `/api/action`, `/api/config`, and `/api/events` are handled by the Worker and Durable Objects.
- The online transport changed from Server-Sent Events to WebSockets. The local-vs-bot mode remains browser-local.
- Free-plan limits apply. Durable Objects and Workers have usage quotas; check the current Cloudflare plan limits before public launch.


## تحديث v9
تم دمج تحديثات واجهة v9 مع اتصال WebSocket الخاص بـ Cloudflare Worker. ارفع محتويات هذا المجلد إلى مجلد `domino-cloudflare` في GitHub ثم انتظر النشر التلقائي.


## v10 merge
Uses the v10 game engine and UI while retaining the Cloudflare Worker/WebSocket transport and Durable Objects configuration. Device-based reconnect behavior from v10 is ported into the Durable Object join handler.
