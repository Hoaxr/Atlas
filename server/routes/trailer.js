const express = require('express');
const router = express.Router();

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/**
 * Lightweight wrapper page for embedding YouTube trailers inside the Capacitor
 * mobile app. The app runs from capacitor://localhost (iOS) or http://localhost
 * (Android), which YouTube rejects with error 153 because a valid HTTP(S)
 * Referer header cannot be sent. Serving this wrapper from the Atlas server
 * origin gives the YouTube iframe a proper referrer.
 */
router.get('/embed/:videoId', (req, res) => {
  const { videoId } = req.params;
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    return res.status(400).type('text/plain').send('Invalid video id');
  }

  const forwardedProto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const protocol = forwardedProto || req.protocol || 'http';
  const host = req.get('host');
  const origin = host ? `${protocol}://${host}` : '';
  const embedSrc = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0${origin ? `&origin=${encodeURIComponent(origin)}` : ''}`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // No frame-ancestors restriction: the Capacitor app embeds this page from
  // capacitor://localhost (iOS), and CSP's `*` wildcard only matches network
  // schemes (http/https), which would block framing on iOS. X-Frame-Options is
  // removed below for the same reason.
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; style-src 'unsafe-inline'");
  res.removeHeader('X-Frame-Options');
  res.setHeader('Cache-Control', 'private, max-age=300');

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trailer</title>
<style>
html,body{margin:0;padding:0;height:100%;background:#000;overflow:hidden}
iframe{display:block;width:100%;height:100%;border:0}
</style>
</head>
<body>
<iframe src="${embedSrc}" title="YouTube video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
</body>
</html>`);
});

module.exports = router;
