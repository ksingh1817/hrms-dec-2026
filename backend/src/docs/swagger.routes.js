import { Router } from 'express';
import { buildOpenApiSpec } from './openapi.js';

const router = Router();

router.get('/openapi.json', (req, res) => {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const host = req.get('host');
  const serverUrl = `${proto}://${host}`;
  res.json(buildOpenApiSpec(serverUrl));
});

router.get('/', (_req, res) => {
  // Relax Helmet CSP strictly for Swagger UI CDN assets & inline boot script
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; img-src 'self' data: https://unpkg.com; connect-src 'self' https: http:;"
  );

  res.type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Meridian HRMS — Swagger API Docs</title>
    <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
    <style>
      body { margin: 0; background: #f8fafc; }
      .swagger-ui .topbar { background: #0f172a; }
      .swagger-ui .topbar .download-url-wrapper input { border-color: #334155; }
    </style>
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      window.ui = SwaggerUIBundle({
        url: '/api/docs/openapi.json',
        dom_id: '#swagger-ui',
        deepLinking: true,
        persistAuthorization: true,
        filter: true,
        docExpansion: 'list',
        tryItOutEnabled: true,
      });
    </script>
  </body>
</html>`);
});

export default router;
