/**
 * Build the Content-Security-Policy header value for the app.
 *
 * Anchors to design A15 / D16. The returned string MUST contain, in order:
 *  1. `script-src 'self'`
 *  2. `worker-src 'self' blob:`
 *  3. `frame-src https://embed.diagrams.net`
 *  4. `connect-src 'self'`
 *  5. `https://api.anthropic.com https://api.openai.com`
 *
 * Substring 5 lives inside the connect-src directive (extending substring 4).
 * The connect-src list also includes the wildcards declared in design D16
 * (`*.anthropic.com`, `*.openai.com`); per-user `baseUrl` extension is a
 * runtime concern handled separately (D16 meta http-equiv injection).
 */
export function buildCsp(): string {
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    'frame-src https://embed.diagrams.net',
    "connect-src 'self' https://api.anthropic.com https://api.openai.com *.anthropic.com *.openai.com",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}
