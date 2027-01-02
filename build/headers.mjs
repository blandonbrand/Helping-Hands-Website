/**
 * The rules browsers follow when they show this site, written to dist/_headers.
 * Scripts only run if they are one of the exact ones built here, so even if something
 * slipped into a page, it couldn't do anything.
 */
import { createHash } from 'node:crypto';

const inPage = /<script>([\s\S]*?)<\/script>/g;
const hashOf = (code) => `'sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}'`;

/** pages: { 'index.html': '<!doctype html>…' } */
export function headersFor(pages) {
  const scripts = [...new Set(Object.values(pages).flatMap((html) => [...html.matchAll(inPage)].map((m) => hashOf(m[1]))))].sort();
  const policy = [
    "default-src 'none'",
    `script-src ${scripts.join(' ') || "'none'"}`,
    // The design's sizes and colors are written on the elements themselves.
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
  return [
    '/*',
    `  Content-Security-Policy: ${policy}`,
    '  Strict-Transport-Security: max-age=31536000',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: SAMEORIGIN',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '',
  ].join('\n');
}
