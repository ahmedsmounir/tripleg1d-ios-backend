require('dotenv').config();
process.env.JWT_SECRET = process.env.JWT_SECRET || 'fallback-secret';
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');

const {
  requestAuditLogger,
  securityAndRateLimiter,
  globalErrorHandler,
  verifyToken,
} = require('./src/middleware/authMiddleware');
const { initCronJobs } = require('./src/config/cronJobs');

// Controllers (Core Backend Modules)
const publicController = require('./src/controllers/publicController');
const authController = require('./src/controllers/authController');
const scheduleController = require('./src/controllers/scheduleController');
const bookingController = require('./src/controllers/bookingController');
const qrController = require('./src/controllers/qrController');
const programController = require('./src/controllers/programController');
const eventController = require('./src/controllers/eventController');
const rewardController = require('./src/controllers/rewardController');
const reportController = require('./src/controllers/reportController');

const app = express();

// Global Middleware
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(requestAuditLogger);
app.use(securityAndRateLimiter);
app.use((req, _res, next) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      req.user = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET);
    } catch {
      // fall through to body/query userId if token cannot be decoded
    }
  }
  if (!req.user) {
    const uid = req.body?.userId || req.query?.userId;
    if (uid) req.user = { id: Number(uid) };
  }
  next();
});

// Serve the middle apiBridge.js file to the frontend
app.get('/apiBridge.js', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'apiBridge.js'));
});

// Serve frontend folder if it exists
const frontendPath = path.join(__dirname, '..', 'frontend');
if (fs.existsSync(frontendPath)) {
  app.use(express.static(frontendPath));
}

// ============================================================================
// MODULE 1: PUBLIC CONTENT & DYNAMIC VENUE STATES
// ============================================================================
app.get('/api/public/facilities', publicController.getPublicFacilities);
app.get('/api/admin/facilities', publicController.getPublicFacilities);
app.post('/api/public/facilities', publicController.createFacility);
app.post('/api/admin/facilities', publicController.createFacility);
app.patch('/api/public/facilities/:id', publicController.updateFacility);
app.put('/api/public/facilities/:id', publicController.updateFacility);
app.patch('/api/admin/facilities/:id', publicController.updateFacility);
app.put('/api/admin/facilities/:id', publicController.updateFacility);
app.delete('/api/public/facilities/:id', publicController.deleteFacility);
app.delete('/api/admin/facilities/:id', publicController.deleteFacility);
app.patch('/api/public/facilities/:id/state', publicController.updateVenueState);
app.post('/api/public/seed', publicController.seedInitialFacilities);

// ============================================================================
// MODULE 2: AUTHENTICATION, ROLE PROVISIONING & PROFILE SETTINGS
// ============================================================================
app.post('/api/auth/register', authController.register);
app.post('/api/auth/login', authController.login);
app.get('/api/auth/me', authController.me);
app.patch('/api/auth/profile', authController.updateProfile);
app.put('/api/users/profile', authController.updateProfile);
app.patch('/api/users/settings', authController.updateProfile);
app.post('/api/wallet/topup', authController.topUpWallet);
app.post('/api/users/wallet/topup', authController.topUpWallet);
app.get('/api/wallet/transactions', authController.getWalletTransactions);
app.get('/api/users/wallet/transactions', authController.getWalletTransactions);

// ============================================================================
// MODULE 3: AVAILABILITY ENGINE, TOURNAMENT BLOCKS & WAITLIST
// ============================================================================
app.get('/api/schedules/:facilityId', scheduleController.getFacilitySchedules);
app.post('/api/schedules/admin/add', scheduleController.addScheduleSlot);
app.post('/api/schedules/admin/tournament-block', scheduleController.blockSchedulesForTournament);
app.post('/api/schedules/waitlist', scheduleController.joinWaitlist);

// ============================================================================
// MODULE 4: 5-MIN SLOT HOLD, CHECKOUT, RESCHEDULE, PRICING & CANCELLATIONS
// ============================================================================
app.post('/api/bookings/hold', bookingController.holdSlotForFiveMinutes);
app.delete('/api/bookings/hold/:bookingId', bookingController.releaseHeldBooking);
app.post('/api/bookings/hold/:bookingId/release', bookingController.releaseHeldBooking);
app.post('/api/bookings/checkout', bookingController.createBookingAndCheckout);
app.get('/api/bookings/my-bookings', bookingController.getUserBookings);
app.patch('/api/bookings/:bookingId/reschedule', bookingController.rescheduleBooking);
app.put('/api/bookings/:bookingId/reschedule', bookingController.rescheduleBooking);
app.post('/api/bookings/:bookingId/reschedule', bookingController.rescheduleBooking);
app.delete('/api/bookings/:bookingId/cancel', bookingController.cancelBooking);

// ============================================================================
// MODULE 5: CRYPTOGRAPHIC QR PASSES, TURNSTILE CHECK-IN, SOS & ANALYTICS
// ============================================================================
app.get('/api/bookings/ticket/:bookingId', qrController.generateBookingQRCode);
app.post('/api/bookings/check-in', qrController.verifyAndCheckIn);
app.post('/api/operations/sos', qrController.triggerEmergencySOS);
app.post('/api/operations/tasks', qrController.createStaffTask);
app.patch('/api/operations/tasks/:taskId/resolve', qrController.resolveStaffTask);
app.get('/api/operations/analytics', qrController.getOperationsAndFinanceDashboard);
app.get('/api/operations/bookings', qrController.getAllBookingsForOperations);
app.get('/api/admin/users', qrController.getAllUsersAdmin);
app.patch('/api/admin/users/:userId', qrController.updateUserAdmin);
app.get('/api/admin/reports', reportController.getAdminReports);
app.get('/api/api/admin/reports', reportController.getAdminReports);
app.get('/api/reports', reportController.getAdminReports);

// ============================================================================
// MODULE 6: TRAINING PROGRAMS, COACH DASHBOARD & STUDENT ENROLLMENTS
// ============================================================================
app.get('/api/programs', programController.getAllPrograms);
app.get('/api/programs/coach', programController.getCoachPrograms);
app.get('/api/programs/enrolled', programController.getMyEnrolledPrograms);
app.get('/api/programs/:programId/students', programController.getProgramStudents);
app.get('/api/programs/:programId', programController.getProgramById);
app.post('/api/programs', programController.createProgram);
app.delete('/api/programs/:programId', programController.deleteProgram);
app.post('/api/programs/:programId/enroll', programController.enrollInProgram);
app.delete('/api/programs/:programId/enroll', programController.unenrollFromProgram);

// ============================================================================
// MODULE 7: CAMPUS EVENTS, TOURNAMENTS & REGISTRATIONS
// ============================================================================
app.get('/api/events', eventController.getAllEvents);
app.get('/api/tournaments', (req, res, next) => {
  req.query.isTournament = 'true';
  return eventController.getAllEvents(req, res, next);
});
app.get('/api/events/:eventId', eventController.getEventById);
app.post('/api/events', eventController.createEvent);
app.post('/api/tournaments', (req, res, next) => {
  req.body = { ...(req.body || {}), category: 'TOURNAMENT', isTournament: true };
  return eventController.createEvent(req, res, next);
});
app.patch('/api/events/:eventId', eventController.updateEvent);
app.put('/api/events/:eventId', eventController.updateEvent);
app.patch('/api/tournaments/:eventId', eventController.updateEvent);
app.put('/api/tournaments/:eventId', eventController.updateEvent);
app.patch('/api/events/:eventId/status', eventController.updateEventStatus);
app.patch('/api/tournaments/:eventId/status', eventController.updateEventStatus);
app.post('/api/events/:eventId/register', eventController.registerForEvent);
app.delete('/api/events/:eventId/register', eventController.unregisterFromEvent);
app.delete('/api/events/:eventId', eventController.deleteEvent);
app.delete('/api/tournaments/:eventId', eventController.deleteEvent);

// ============================================================================
// MODULE 8: REWARDS CATALOG, OFFERS, PROMO CODE ENGINE & ADMIN REWARD GRANTS
// ============================================================================
app.get('/api/rewards', rewardController.getRewardsDashboard);
app.get('/api/offers', rewardController.getRewardsDashboard);
app.get('/api/offers/my', rewardController.getMyOffers);
app.post('/api/rewards/redeem', rewardController.redeemReward);
app.post('/api/offers/claim', rewardController.redeemReward);
app.post('/api/offers/:id/claim', rewardController.redeemReward);
app.post('/api/rewards/validate-code', rewardController.validateDiscountCode);
app.post('/api/offers/validate', rewardController.validateDiscountCode);
app.post('/api/offers/validate-code', rewardController.validateDiscountCode);
app.post('/api/rewards/items', rewardController.createRewardItem);
app.patch('/api/rewards/items/:id', rewardController.updateRewardItem);
app.delete('/api/rewards/items/:id', rewardController.deleteRewardItem);
app.post('/api/rewards/grant', rewardController.grantUserReward);

// Root Backend Status Endpoint (shows when frontend is removed or via /api/status)
app.get(['/', '/api/status'], (req, res) => {
  res.status(200).json({
    system: 'TripleG1D Multi-Campus Facility Booking Engine (REST API)',
    status: 'ONLINE',
    campuses: ['GIU', 'GUC', 'BERLIN', 'ULM'],
    bridgeUrl: 'http://localhost:5000/apiBridge.js',
    endpoints: {
      facilities: 'GET /api/public/facilities',
      login: 'POST /api/auth/login',
      register: 'POST /api/auth/register',
      schedules: 'GET /api/schedules/:facilityId',
      holdSlot: 'POST /api/bookings/hold',
      checkout: 'POST /api/bookings/checkout',
      reschedule: 'PATCH /api/bookings/:bookingId/reschedule',
      programStudents: 'GET /api/programs/:programId/students',
      analytics: 'GET /api/operations/analytics',
      reports: 'GET /api/admin/reports',
      validateCode: 'POST /api/rewards/validate-code',
    },
  });
});

// Global Error Handler
app.use(globalErrorHandler);

// Start Automated Background Cron Jobs & Express Server
initCronJobs();

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 TripleG1D Backend Server running on http://localhost:${PORT}`);
});