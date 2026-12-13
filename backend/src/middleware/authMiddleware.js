const jwt = require('jsonwebtoken');

// 1. Live Request Audit Logger (Shows execution speed in ms in terminal)
const requestAuditLogger = (req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const timestamp = new Date().toISOString().split('T')[1].slice(0, 8);
    console.log(`[${timestamp}] ${req.method} ${req.originalUrl} -> Status: ${res.statusCode} (${duration}ms)`);
  });
  next();
};

// 2. Security Headers & In-Memory Rate Limiter (Anti-Brute-Force / DDoS)
const ipRequestCounts = new Map();

const securityAndRateLimiter = (req, res, next) => {
  // OWASP Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');

  const clientIp = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  const windowMs = 60 * 1000; // 1 minute window
  const maxRequests = 120;

  const record = ipRequestCounts.get(clientIp) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 1;
    record.resetTime = now + windowMs;
  } else {
    record.count += 1;
  }
  ipRequestCounts.set(clientIp, record);

  if (record.count > maxRequests) {
    return res.status(429).json({
      message: 'Too many requests from this IP. Rate limit exceeded (120 req/min).',
      messageAr: 'تم تجاوز الحد المسموح به من الطلبات. يرجى المحاولة بعد دقيقة.',
    });
  }
  next();
};

// 3. JWT Authentication Guard
const verifyToken = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Unauthorized: No token provided' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    return res.status(401).json({ message: 'Unauthorized: Invalid or expired token' });
  }
};

// 4. Role-Based Access Control (RBAC) Guard
const requireAdmin = (req, res, next) => {
  if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'STAFF')) {
    return res.status(403).json({
      message: 'Forbidden: Admin or Staff privileges required',
    });
  }
  next();
};

// 5. Centralized Global Error Handler (Catches Prisma & Runtime Errors)
const globalErrorHandler = (err, req, res, next) => {
  console.error('[GLOBAL ERROR HANDLER]:', err.message);

  if (err.code === 'P2002') {
    return res.status(409).json({
      message: 'Database Conflict: A record with this unique value already exists.',
      field: err.meta?.target,
    });
  }

  if (err.code === 'P2025') {
    return res.status(404).json({
      message: 'Database Error: Requested record was not found.',
    });
  }

  res.status(err.status || 500).json({
    message: err.message || 'Internal Server Error',
    status: 'ERROR',
  });
};

module.exports = {
  requestAuditLogger,
  securityAndRateLimiter,
  verifyToken,
  requireAdmin,
  globalErrorHandler,
};