'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const EXTENSION_DIR = path.join(__dirname, 'extension');
const SHIM_PATH = path.join(__dirname, 'chrome-preview-shim.js');

function serveHtmlWithShim(filePath) {
  return (req, res, next) => {
    fs.readFile(filePath, 'utf8', (err, html) => {
      if (err) return next(err);
      const injected = html.replace(
        /<head>/i,
        '<head>\n  <script src="/__chrome_shim.js"></script>',
      );
      res.type('html').send(injected);
    });
  };
}

app.get('/__chrome_shim.js', (_req, res) => {
  res.sendFile(SHIM_PATH);
});

app.get('/config.local.js', (_req, res) => {
  const localConfigPath = path.join(EXTENSION_DIR, 'config.local.js');
  if (fs.existsSync(localConfigPath)) {
    return res.sendFile(localConfigPath);
  }
  res.type('application/javascript').send('/* optional local overrides */\n');
});

app.get(['/_favicon', '/_favicon/'], (req, res) => {
  const pageUrl = typeof req.query.pageUrl === 'string' ? req.query.pageUrl : '';
  const rawSize = Number(req.query.size);
  const size = Number.isFinite(rawSize) ? Math.min(128, Math.max(16, Math.round(rawSize))) : 64;
  try {
    const parsed = new URL(pageUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return res.redirect(
        302,
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=${size}`,
      );
    }
  } catch {
    // Fall through to 404 so icon-utils.js uses its graceful fallback
  }
  res.status(404).end();
});

app.get(['/', '/index.html'], serveHtmlWithShim(path.join(EXTENSION_DIR, 'index.html')));
app.get('/popup/popup.html', serveHtmlWithShim(path.join(EXTENSION_DIR, 'popup', 'popup.html')));

app.use(express.static(EXTENSION_DIR));

app.listen(PORT, HOST, () => {
  console.log(`Tab Harbor server listening on http://${HOST}:${PORT}`);
});
