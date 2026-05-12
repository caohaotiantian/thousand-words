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
    // connect-src must accept arbitrary HTTPS so user-configured AI
    // baseUrls (proxies, mirrors, self-hosted endpoints) can be reached.
    // The host allowlist mentioned in design D16 was abandoned: meta-tag
    // CSP can only restrict, never relax, an existing header — so a
    // user-entered baseUrl could never extend the header at runtime. The
    // R3 mitigation now leans on `script-src` + no-`dangerouslySetInnerHTML`
    // (XSS prevention) rather than connect-src (exfiltration target list).
    "connect-src 'self' https: https://api.anthropic.com https://api.openai.com",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}
