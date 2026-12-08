// The preview inherits this policy. Inline styles support the website template;
// scripts remain restricted to files served by this admin origin.
export const adminSecurityHeaders = {
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self'; connect-src 'self'; frame-src 'self' about:; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'",
};

export function secureAdminResponse(response) {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(adminSecurityHeaders)) secured.headers.set(name, value);
  return secured;
}
