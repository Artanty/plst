# plst web (React)

The plst library front end: a Vite + React + TypeScript single-page app in front of the
`/api/library` endpoints served by `back/`.

- `npm start` — dev server with HMR, proxying `/api` to `PLST_API` (default `http://127.0.0.1:8000`)
- `npm test` — vitest (jsdom)
- `npm run typecheck` — `tsc --noEmit`
- `npm run build` — production build into `dist/` (the SPA fallback ships inside it: `public/.htaccess`
  lands in `dist/`, so deep links like `/library` serve `index.html` on the Timeweb VH slot rather
  than Apache's 404)

The Angular implementation this replaced lives in `web-angular/`.
