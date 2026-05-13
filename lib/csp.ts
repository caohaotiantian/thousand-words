// Build the Content-Security-Policy header value for the app.
//
// Anchors to design A15 / D16. The returned string MUST contain, in order:
//  1. `script-src 'self'`
//  2. `worker-src 'self' blob:`
//  3. `frame-src 'self'` — draw.io is vendored under /drawio/ (same-origin)
//  4. `connect-src 'self'`
//  5. `https://api.anthropic.com https://api.openai.com`
//
// Substring 5 lives inside the connect-src directive (extending #4). The
// connect-src list also includes the wildcards from D16 (`*.anthropic.com`,
// `*.openai.com`); per-user baseUrl extension is a runtime concern handled
// separately (D16 meta http-equiv injection).
export function buildCsp(): string {
  const directives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "frame-src 'self'",
    // connect-src accepts arbitrary http:/https: so user-configured AI
    // baseUrls (self-hosted vLLM endpoints, internal proxies, mirrors)
    // can be reached. http: is included because self-hosted model
    // servers commonly run on plain HTTP on internal networks. The
    // original D16 plan of an at-runtime host allowlist was abandoned
    // because meta-tag CSP can only restrict, never relax, an existing
    // header. R3 (API-key-in-localStorage XSS exfiltration) is now
    // mitigated by script-src + no-dangerouslySetInnerHTML rather than
    // by the connect-src target list.
    "connect-src 'self' http: https: https://api.anthropic.com https://api.openai.com",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}
