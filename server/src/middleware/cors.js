export function createCorsMiddleware(allowedOrigins = []) {
  const allowlist = new Set(allowedOrigins);

  return (req, res, next) => {
    const origin = req.get('origin');
    const allowed = origin && allowlist.has(origin);

    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Vary', 'Origin');
    }

    if (req.method === 'OPTIONS') {
      return res.status(allowed ? 204 : 403).end();
    }
    return next();
  };
}
