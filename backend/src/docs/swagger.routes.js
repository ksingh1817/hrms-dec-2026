import express from 'express';
import swaggerUiDist from 'swagger-ui-dist';
import { buildOpenApiSpec } from './openapi.js';

const router = express.Router();
const swaggerAssetsPath = swaggerUiDist.getAbsoluteFSPath();

router.get('/openapi.json', (req, res) => {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const host = req.get('host');
  const serverUrl = `${proto}://${host}`;
  res.json(buildOpenApiSpec(serverUrl));
});

router.use(
  '/assets',
  express.static(swaggerAssetsPath, {
    index: false,
    maxAge: '1d',
  })
);

router.get('/swagger-init.js', (_req, res) => {
  res.type('application/javascript').send(`window.addEventListener('DOMContentLoaded', function () {
  window.ui = SwaggerUIBundle({
    url: '/api/docs/openapi.json',
    dom_id: '#swagger-ui',
    deepLinking: true,
    persistAuthorization: true,
    filter: true,
    docExpansion: 'list',
    tryItOutEnabled: true,
  });
});
`);
});

router.get('/', (_req, res) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https: http:;"
  );

  res.type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Meridian HRMS — Swagger API Docs</title>
    <link rel="stylesheet" href="/api/docs/assets/swagger-ui.css" />
    <style>
      body { margin: 0; background: #f8fafc; }
      .swagger-ui .topbar { background: #0f172a; }
      .swagger-ui .topbar .download-url-wrapper input { border-color: #334155; }
    </style>
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="/api/docs/assets/swagger-ui-bundle.js"></script>
    <script src="/api/docs/swagger-init.js"></script>
  </body>
</html>`);
});

export default router;
