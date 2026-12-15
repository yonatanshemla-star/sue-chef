/**
 * Resolves the public origin behind reverse proxies (e.g. Railway) so server
 * redirects never leak the internal container host such as localhost:8080.
 */
export function buildPublicUrl(request: Request, pathname: string): URL {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim();
  const host = forwardedHost || request.headers.get('host')?.split(',')[0].trim();

  if (host) {
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim();
    const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    const protocol = forwardedProto || (isLocal ? 'http' : 'https');
    return new URL(pathname, `${protocol}://${host}`);
  }

  return new URL(pathname, request.url);
}
