const prisma = require('../config/db');
const {
  currencyForCampus,
  getCairoNowParts,
  getCanonicalSlotsForDate,
  isPrintCategory,
  isFreeFacility,
  validateStrictPhone,
  maskPhone,
  parsePaymentMethod,
  validateAndResolveDiscount,
  markDiscountUsed,
} = require('../utils/campusHelpers');

// Helper: Extract 1 or 2 schedule IDs from single scheduleId, array scheduleId, or scheduleIds
const extractScheduleIds = (body = {}) => {
  const candidates = [];
  const pushVal = (v) => {
    if (Array.isArray(v)) {
      v.forEach(pushVal);
    } else if (v !== undefined && v !== null && v !== '') {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0) candidates.push(n);
    }
  };

  if (body.scheduleIds !== undefined) pushVal(body.scheduleIds);
  if (body.newScheduleIds !== undefined) pushVal(body.newScheduleIds);
  if (body.slotIds !== undefined) pushVal(body.slotIds);
  if (candidates.length === 0) {
    if (body.scheduleId !== undefined) pushVal(body.scheduleId);
    if (body.newScheduleId !== undefined) pushVal(body.newScheduleId);
    if (body.slotId !== undefined) pushVal(body.slotId);
  }

  return [...new Set(candidates)];
};

// Helper: Format a booking record so 2-slot bookings seamlessly report combined startTime..endTime to adapters.js
const formatBookingRecord = (b) => {
  if (!b) return null;
  const first = b.schedule;
  const second = b.secondSchedule;
  const ordered = [first, second].filter(Boolean).sort((a, x) =>
    String(a.startTime || '').localeCompare(String(x.startTime || ''))
  );
  const startSlot = ordered[0] || first;
  const endSlot = ordered[ordered.length - 1] || first;
  const slotCount = ordered.length || Number(b.slotCount || 1);
  const currency = currencyForCampus(b.facility?.campus);

  const mergedSchedule = startSlot
    ? {
      ...startSlot,
      startTime: startSlot.startTime,
      endTime: endSlot?.endTime || startSlot.endTime,
      durationHrs: ordered.reduce((sum, s) => sum + Number(s.durationHrs || 1.0), 0) || 1.0,
    }
    : b.schedule;

  return {
    ...b,
    slotCount,
    currency,
    scheduleIds: ordered.map((s) => s.id),
    schedule: mergedSchedule,
  };
};

// Helper: Check Booking Date/Time in Cairo time — blocks past dates or elapsed slots today
const checkAdvanceBookingWindow = (_role, slotDate, slotStartTime = null) => {
  const cairoNow = getCairoNowParts();
  const todayIso = cairoNow.todayStr;

  const dateIso = (
    slotDate instanceof Date ? slotDate.toISOString() : String(slotDate)
  ).slice(0, 10);

  if (dateIso < todayIso) {
    return {
      allowed: false,
      en: 'Cannot book or reschedule to a past date.',
      ar: 'لا يمكن الحجز في تاريخ سابق.',
    };
  }

  if (dateIso === todayIso && slotStartTime) {
    const [h, m] = String(slotStartTime).trim().split(':').map(Number);
    const slotMinutes = (h || 0) * 60 + (m || 0);
    if (slotMinutes <= cairoNow.minutesNow) {
      return {
        allowed: false,
        en: 'Cannot book or reschedule to a time slot that has already passed today.',
        ar: 'لا يمكن حجز موعد قد مضى وقته اليوم.',
      };
    }
  }

  return { allowed: true };
};

// Helper: Automatically clear expired ban if bannedUntil <= now
const ensureBanStatusCurrent = async (user) => {
  if (!user) return null;
  if (user.bannedUntil && new Date(user.bannedUntil) <= new Date()) {
    return await prisma.user.update({
      where: { id: user.id },
      data: { bannedUntil: null },
    });
  }
  return user;
};

// Helper: Compute 1-slot vs 2-slot & Internal vs External pricing (NEVER blindly multiplies 2-slot when explicit price is set!)
const computeSlotPricing = (facility, user, slotCount = 1) => {
  const currency = currencyForCampus(facility?.campus);
  const count = Math.max(1, Number(slotCount || 1));

  if (isFreeFacility(facility)) {
    return {
      isFree: true,
      slotCount: count,
      currency,
      basePrice: 0,
      isPeakHour: false,
      peakFee: 0,
      penaltyFee: 0,
      subtotal: 0,
      totalAmount: 0,
    };
  }

  const isExternal = String(user?.role || '').toUpperCase() === 'EXTERNAL_GUEST';
  const isStaff = String(user?.role || '').toUpperCase() === 'STAFF';

  // 1-slot price for role
  const oneSlotInternal =
    isStaff && Number(facility.staffPrice ?? 0) > 0
      ? Number(facility.staffPrice)
      : Number(facility.studentPrice ?? facility.staffPrice ?? 0);
  const oneSlotExternal = Number(facility.externalPrice ?? facility.guestPrice ?? 0);
  const oneSlotBase = isExternal ? oneSlotExternal : oneSlotInternal;

  // Explicit 2-slot price configured by Admin
  const twoSlotInternal =
    isStaff && Number(facility.twoSlotStaffPrice ?? 0) > 0
      ? Number(facility.twoSlotStaffPrice)
      : Number(facility.twoSlotStudentPrice || facility.twoSlotStaffPrice || 0);
  const twoSlotExternal = Number(facility.twoSlotExternalPrice || facility.twoSlotGuestPrice || 0);
  const explicitTwoSlot = isExternal ? twoSlotExternal : twoSlotInternal;

  let basePrice;
  if (count >= 2) {
    // Use Admin's explicit 2-slot price; ONLY fall back to 2 * 1-slot price for unedited legacy facilities where 2-slot price <= 0
    basePrice = explicitTwoSlot > 0 ? explicitTwoSlot : Number((oneSlotBase * count).toFixed(2));
  } else {
    basePrice = oneSlotBase;
  }

  const penaltyFee = Number(user?.penaltyFee || 0);
  const subtotal = Number((basePrice + penaltyFee).toFixed(2));

  return {
    isFree: false,
    slotCount: count,
    currency,
    basePrice: Number(basePrice.toFixed(2)),
    isPeakHour: false,
    peakFee: 0,
    penaltyFee,
    subtotal,
    totalAmount: subtotal,
  };
};

// Helper: Validate 1 or 2 selected schedules belong to same facility/date, consecutive if 2, and not in past
const validateSelectedSchedules = (schedules, userRole) => {
  if (!schedules || schedules.length === 0) {
    return { error: 'Selected schedule slot was not found.', status: 404 };
  }
  if (schedules.length > 2) {
    return { error: 'You can book at most 2 consecutive slots at once.', status: 400 };
  }

  const sorted = [...schedules].sort((a, b) =>
    String(a.startTime || '').localeCompare(String(b.startTime || ''))
  );
  const first = sorted[0];
  const facility = first.facility;

  if (!facility) {
    return { error: 'Facility not found for selected schedule.', status: 404 };
  }

  if (facility.venueState !== 'OPEN') {
    return {
      error: `Facility is currently locked for ${facility.venueState}. Bookings are disabled.`,
      errorAr: `المرفق مغلق حالياً بسبب: ${facility.venueState}`,
      status: 400,
    };
  }

  const firstDateIso = (first.date instanceof Date ? first.date.toISOString() : String(first.date)).slice(0, 10);

  for (const s of sorted) {
    if (Number(s.facilityId) !== Number(first.facilityId)) {
      return { error: 'All selected slots must belong to the same facility.', status: 400 };
    }
    const dIso = (s.date instanceof Date ? s.date.toISOString() : String(s.date)).slice(0, 10);
    if (dIso !== firstDateIso) {
      return { error: 'Multi-slot bookings must be on the same date.', status: 400 };
    }
    const windowCheck = checkAdvanceBookingWindow(userRole, s.date, s.startTime);
    if (!windowCheck.allowed) {
      return { error: windowCheck.en, errorAr: windowCheck.ar, status: 400 };
    }
  }

  if (sorted.length === 2) {
    const [s1, s2] = sorted;
    if (String(s1.endTime).slice(0, 5) !== String(s2.startTime).slice(0, 5)) {
      return { error: 'Two-slot bookings must be two consecutive hourly slots.', status: 400 };
    }
  }

  return { sorted, facility };
};

// POST /api/bookings/hold (Step 4A: 5-Minute Temporary Slot Hold supporting 1 OR 2 slots)
const holdSlotForFiveMinutes = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    const { facilityId } = req.body;
    const scheduleIds = extractScheduleIds(req.body);

    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to hold a booking slot.' });
    }

    if (scheduleIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one valid time slot.' });
    }
    if (scheduleIds.length > 2) {
      return res.status(400).json({ message: 'You can hold at most 2 consecutive slots at once.' });
    }

    let user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: 'User account not found.' });
    }

    user = await ensureBanStatusCurrent(user);

    if (user.bannedUntil && new Date(user.bannedUntil) > new Date()) {
      return res.status(403).json({
        message: `Account temporarily suspended from booking until ${new Date(user.bannedUntil).toLocaleString()} (1-day ban after ${user.cancellationCount} cancellations).`,
        messageAr: 'تم إيقاف الحساب مؤقتاً عن الحجز لمدة يوم واحد بعد تجاوز ٥ إلغاءات.',
      });
    }

    const schedules = await prisma.schedule.findMany({
      where: { id: { in: scheduleIds } },
      include: { facility: true },
    });

    if (schedules.length !== scheduleIds.length) {
      return res.status(404).json({
        message: 'One or more selected time slots could not be found.',
        messageAr: 'أحد المواعيد المختارة غير موجود.',
      });
    }

    const check = validateSelectedSchedules(schedules, user.role);
    if (check.error) {
      return res.status(check.status || 400).json({
        message: check.error,
        ...(check.errorAr ? { messageAr: check.errorAr } : {}),
      });
    }

    const { sorted, facility } = check;
    const isOpenVisitPrint = isPrintCategory(facility.category, facility.sportType);
    const orderedIds = sorted.map((s) => s.id);
    const fiveMinLock = new Date(Date.now() + 5 * 60 * 1000);

    let heldBooking;
    try {
      heldBooking = await prisma.$transaction(async (tx) => {
        if (!isOpenVisitPrint) {
          // Re-check availability atomically inside transaction
          const freshSlots = await tx.schedule.findMany({
            where: { id: { in: orderedIds } },
          });
          const unavailable = freshSlots.find((s) => !s.isAvailable);
          if (unavailable) {
            const err = new Error('Selected time slot is unavailable or already held.');
            err.statusCode = 409;
            throw err;
          }

          const activeOccupant = await tx.booking.findFirst({
            where: {
              OR: [
                { scheduleId: { in: orderedIds } },
                { secondScheduleId: { in: orderedIds } },
              ],
              AND: [
                {
                  OR: [
                    { status: { in: ['CONFIRMED', 'CHECKED_IN'] } },
                    { status: 'PENDING_PAYMENT', lockedUntil: { gt: new Date() } },
                  ],
                },
              ],
            },
          });
          if (activeOccupant) {
            const err = new Error('Selected time slot is unavailable or already booked.');
            err.statusCode = 409;
            throw err;
          }

          // Atomically lock ALL selected slots
          await tx.schedule.updateMany({
            where: { id: { in: orderedIds } },
            data: { isAvailable: false },
          });
        } else {
          // Stationery & Printing Space: multiple visitors allowed, just prevent exact duplicate by same user
          const duplicateVisit = await tx.booking.findFirst({
            where: {
              userId,
              facilityId: facility.id,
              status: { in: ['CONFIRMED', 'CHECKED_IN'] },
              OR: [
                { scheduleId: { in: orderedIds } },
                { secondScheduleId: { in: orderedIds } },
              ],
            },
          });
          if (duplicateVisit) {
            const err = new Error('You already have a visit reserved for this time slot.');
            err.statusCode = 409;
            throw err;
          }
        }

        return tx.booking.create({
          data: {
            userId,
            facilityId: parseInt(facilityId || facility.id, 10),
            scheduleId: orderedIds[0],
            secondScheduleId: orderedIds.length > 1 ? orderedIds[1] : null,
            slotCount: orderedIds.length,
            status: 'PENDING_PAYMENT',
            lockedUntil: fiveMinLock,
          },
          include: {
            facility: true,
            schedule: true,
            secondSchedule: true,
          },
        });
      });
    } catch (txErr) {
      return res.status(txErr.statusCode || 400).json({
        message: txErr.message || 'Selected time slot is unavailable or already held.',
        messageAr: 'الموعد المختار غير متاح حالياً.',
      });
    }

    const pricing = computeSlotPricing(facility, user, orderedIds.length);
    const formatted = formatBookingRecord(heldBooking);

    res.status(201).json({
      message: orderedIds.length > 1
        ? '2 consecutive slots held for 5 minutes! Complete payment before lock expires.'
        : 'Slot held for 5 minutes! Complete payment before lock expires.',
      messageAr: 'تم حجز الموعد مؤقتاً لمدة ٥ دقائق لإتمام الدفع.',
      data: formatted,
      booking: formatted,
      scheduleIds: orderedIds,
      slotCount: orderedIds.length,
      currency: pricing.currency,
      pricing,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to hold slot', error: error.message });
  }
};

// POST /api/bookings/checkout (Supports 1-slot OR 2-slot, Free Visit, Mobile Wallet, Discount Codes, EUR/EGP)
const createBookingAndCheckout = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    const {
      facilityId,
      bookingId,
      paymentMethod,
      paymentGateway,
      cardLast4,
      discountCode,
      promoCode,
      mobileWalletPhone,
      walletPhone,
      mobileNumber,
      phone,
      details,
    } = req.body || {};

    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to complete checkout.' });
    }

    let user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: 'User account not found.' });
    }

    user = await ensureBanStatusCurrent(user);

    if (user.bannedUntil && new Date(user.bannedUntil) > new Date()) {
      return res.status(403).json({
        message: `Booking blocked until ${new Date(user.bannedUntil).toLocaleString()} due to 1-day cancellation ban.`,
        messageAr: 'الحساب موقوف مؤقتاً لمدة يوم واحد بسبب تجاوز حد الإلغاءات.',
      });
    }

    let heldBooking = null;
    if (bookingId) {
      heldBooking = await prisma.booking.findUnique({
        where: { id: parseInt(bookingId, 10) },
        include: { facility: true, schedule: true, secondSchedule: true, transaction: true },
      });
      if (!heldBooking) {
        return res.status(404).json({ message: 'Held booking not found. Please select your time slot again.' });
      }
      if (heldBooking.userId !== userId && req.user?.role !== 'ADMIN') {
        return res.status(403).json({ message: 'Unauthorized to complete this booking.' });
      }
      if (heldBooking.status === 'CONFIRMED' && heldBooking.transaction) {
        return res.status(409).json({ message: 'This booking has already been confirmed.' });
      }
      if (['CANCELLED', 'EXPIRED'].includes(heldBooking.status)) {
        return res.status(400).json({ message: 'This slot hold has expired. Please select your slot again.' });
      }
    }

    let schedules = [];
    if (heldBooking) {
      schedules = [heldBooking.schedule, heldBooking.secondSchedule].filter(Boolean);
      // Attach facility onto each schedule object for validation
      schedules = schedules.map((s) => ({ ...s, facility: heldBooking.facility }));
    } else {
      const scheduleIds = extractScheduleIds(req.body);
      if (scheduleIds.length === 0) {
        return res.status(400).json({ message: 'Please select 1 or 2 valid time slots.' });
      }
      schedules = await prisma.schedule.findMany({
        where: { id: { in: scheduleIds } },
        include: { facility: true },
      });
      if (schedules.length !== scheduleIds.length) {
        return res.status(404).json({ message: 'One or more selected schedules were not found.' });
      }
    }

    const check = validateSelectedSchedules(schedules, user.role);
    if (check.error) {
      return res.status(check.status || 400).json({
        message: check.error,
        ...(check.errorAr ? { messageAr: check.errorAr } : {}),
      });
    }

    const { sorted, facility } = check;
    const firstSlot = sorted[0];
    const lastSlot = sorted[sorted.length - 1];
    const orderedIds = sorted.map((s) => s.id);
    const slotCount = orderedIds.length;
    const totalDurationHrs = sorted.reduce((sum, s) => sum + Number(s.durationHrs || 1.0), 0);
    const currency = currencyForCampus(facility.campus);
    const isFree = isFreeFacility(facility);
    const isOpenVisitPrint = isPrintCategory(facility.category, facility.sportType);

    // 1. Compute 1-slot or explicit 2-slot price
    const pricing = computeSlotPricing(facility, user, slotCount);

    // 2. Free Facility / Stationery & Printing Space fast-path: bypass payment validation & wallet deduction
    if (isFree) {
      const freeResult = await prisma.$transaction(async (tx) => {
        let bookingRecord;
        if (heldBooking) {
          bookingRecord = await tx.booking.update({
            where: { id: heldBooking.id },
            data: { status: 'CONFIRMED', lockedUntil: null },
            include: { facility: true, schedule: true, secondSchedule: true },
          });
        } else {
          if (!isOpenVisitPrint) {
            const freshSlots = await tx.schedule.findMany({ where: { id: { in: orderedIds } } });
            if (freshSlots.some((s) => !s.isAvailable)) {
              const err = new Error('Selected time slot is already booked or unavailable.');
              err.statusCode = 409;
              throw err;
            }
            await tx.schedule.updateMany({
              where: { id: { in: orderedIds } },
              data: { isAvailable: false },
            });
          }
          bookingRecord = await tx.booking.create({
            data: {
              userId,
              facilityId: parseInt(facilityId || facility.id, 10),
              scheduleId: orderedIds[0],
              secondScheduleId: orderedIds.length > 1 ? orderedIds[1] : null,
              slotCount,
              status: 'CONFIRMED',
            },
            include: { facility: true, schedule: true, secondSchedule: true },
          });
        }

        const updatedUser = await tx.user.update({
          where: { id: userId },
          data: { lastBookingAt: new Date() },
        });

        const transaction = await tx.transaction.create({
          data: {
            userId,
            bookingId: bookingRecord.id,
            campus: facility.campus,
            currency,
            transactionType: 'BOOKING',
            amount: 0,
            discountCode: null,
            discountAmount: 0,
            maintenanceFundCut: 0,
            netFacilityRevenue: 0,
            paymentMethod: 'FREE_VISIT',
            paymentMethodType: 'FREE_VISIT',
            paymentStatus: 'PAID',
            transactionRef: `FREE-${bookingRecord.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            description: `Free Visit Reservation: ${facility.name}`,
          },
        });

        return {
          booking: formatBookingRecord({ ...bookingRecord, transaction }),
          transaction,
          user: {
            id: updatedUser.id,
            universityCredit: Number(updatedUser.universityCredit),
            penaltyFee: Number(updatedUser.penaltyFee),
            discountCode: updatedUser.discountCode,
            currency: currencyForCampus(updatedUser.campus),
          },
          pricingBreakdown: {
            isFree: true,
            slotCount,
            currency,
            basePrice: 0,
            subtotal: 0,
            discountCode: null,
            discountPercent: 0,
            discountAmount: 0,
            totalAmount: 0,
            gatewayUsed: 'FREE_VISIT',
            maintenanceFundCut: 0,
            netFacilityRevenue: 0,
          },
          maintenanceAutoLocked: false,
        };
      });

      return res.status(201).json({
        message: `Visit reservation confirmed for ${facility.name}! No payment required.`,
        messageAr: `تم تأكيد حجز زيارتك المجانية إلى ${facility.name} بنجاح!`,
        user: freeResult.user,
        data: freeResult,
      });
    }

    // 3. Universal Discount Code Validation (Applies across ALL payment methods & enforces appliesTo: BOOKING)
    const submittedCode = discountCode || promoCode || null;
    const discountInfo = await validateAndResolveDiscount(prisma, {
      user,
      rawCode: submittedCode,
      subtotal: pricing.subtotal,
      checkoutType: 'BOOKING',
    });
    if (discountInfo.error) {
      return res.status(discountInfo.status || 400).json({ message: discountInfo.error });
    }

    const totalAmount = discountInfo.finalTotal;

    // 4. Payment Routing: UNIVERSITY_CREDIT, CARD, MOBILE_WALLET, CASH
    const selectedGateway = parsePaymentMethod(paymentMethod || paymentGateway, user.role);
    let txStatus = 'PAID';
    let txDescription = `Facility Booking (${slotCount} ${slotCount > 1 ? 'Slots' : 'Slot'})`;
    let maskedMobilePhone = null;

    if (selectedGateway === 'MOBILE_WALLET') {
      const rawMobile =
        mobileWalletPhone ??
        walletPhone ??
        mobileNumber ??
        phone ??
        details?.phone ??
        details?.mobile ??
        details?.walletPhone ??
        '';
      const phoneCheck = validateStrictPhone(rawMobile, 'Mobile wallet phone number');
      if (phoneCheck.error) {
        return res.status(400).json({ message: phoneCheck.error });
      }
      maskedMobilePhone = maskPhone(phoneCheck.phone);
      txStatus = 'PAID';
      txDescription = `Facility Booking (Mobile Wallet ${maskedMobilePhone})`;
    } else if (selectedGateway === 'CASH') {
      txStatus = 'PENDING';
      txDescription = 'Facility Booking (Cash at Venue)';
    } else if (selectedGateway === 'CARD') {
      txStatus = 'PAID';
      txDescription = cardLast4
        ? `Facility Booking (Visa •••• ${String(cardLast4).slice(-4)})`
        : 'Facility Booking (Visa Card)';
    } else {
      // UNIVERSITY_CREDIT (Wallet): Check balance against discounted totalAmount
      txStatus = 'PAID';
      txDescription = 'Facility Booking (Wallet / University Credit)';
      if (Number(user.universityCredit) < totalAmount) {
        return res.status(400).json({
          message: `Insufficient Wallet Balance. Required: ${totalAmount.toFixed(2)} ${currency}, Available: ${Number(user.universityCredit).toFixed(2)} ${currency}`,
          messageAr: 'رصيد المحفظة غير كافٍ لإتمام الحجز.',
        });
      }
    }

    const maintenanceFundCut = Number((totalAmount * 0.20).toFixed(2));
    const netFacilityRevenue = Number((totalAmount - maintenanceFundCut).toFixed(2));

    // 5. Execute Atomic Checkout Transaction
    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        let bookingRecord;

        if (heldBooking) {
          bookingRecord = await tx.booking.update({
            where: { id: heldBooking.id },
            data: { status: 'CONFIRMED', lockedUntil: null },
            include: { facility: true, schedule: true, secondSchedule: true },
          });
        } else {
          const freshSlots = await tx.schedule.findMany({ where: { id: { in: orderedIds } } });
          if (freshSlots.some((s) => !s.isAvailable)) {
            const err = new Error('Selected time slot is already booked or unavailable.');
            err.statusCode = 409;
            throw err;
          }
          await tx.schedule.updateMany({
            where: { id: { in: orderedIds } },
            data: { isAvailable: false },
          });
          bookingRecord = await tx.booking.create({
            data: {
              userId,
              facilityId: parseInt(facilityId || facility.id, 10),
              scheduleId: orderedIds[0],
              secondScheduleId: orderedIds.length > 1 ? orderedIds[1] : null,
              slotCount,
              status: 'CONFIRMED',
            },
            include: { facility: true, schedule: true, secondSchedule: true },
          });
        }

        // Deduct universityCredit ONLY if UNIVERSITY_CREDIT; clear penaltyFee & user.discountCode if consumed
        const updatedUser = await tx.user.update({
          where: { id: userId },
          data: {
            ...(selectedGateway === 'UNIVERSITY_CREDIT' && totalAmount > 0
              ? { universityCredit: { decrement: totalAmount } }
              : {}),
            penaltyFee: 0,
            ...(discountInfo.applied &&
            user.discountCode &&
            String(user.discountCode).trim().toUpperCase() === discountInfo.code
              ? { discountCode: null }
              : {}),
            lastBookingAt: new Date(),
          },
        });

        // Atomically mark discount code as used (one-time-use enforcement)
        await markDiscountUsed(tx, { userId, discountInfo });

        // Record ONE combined Transaction for 1-slot or 2-slot booking
        const transaction = await tx.transaction.create({
          data: {
            userId,
            bookingId: bookingRecord.id,
            campus: facility.campus,
            currency,
            transactionType: 'BOOKING',
            amount: totalAmount,
            discountCode: discountInfo.applied ? discountInfo.code : null,
            discountAmount: discountInfo.discountAmount || 0,
            maintenanceFundCut,
            netFacilityRevenue,
            paymentMethod: selectedGateway,
            paymentMethodType: selectedGateway,
            mobileWalletPhone: maskedMobilePhone,
            paymentStatus: txStatus,
            transactionRef: `${selectedGateway}-${bookingRecord.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            description: txDescription,
          },
        });

        // Auto-generate Ground Staff PREP and CLEAN_UP Tasks
        await tx.staffTask.createMany({
          data: [
            {
              facilityId: facility.id,
              bookingId: bookingRecord.id,
              taskType: 'PREP',
              description: `Prepare ${facility.name} before ${firstSlot.startTime} slot.`,
            },
            {
              facilityId: facility.id,
              bookingId: bookingRecord.id,
              taskType: 'CLEAN_UP',
              description: `Clean up ${facility.name} immediately after ${lastSlot.endTime} slot finishes.`,
            },
          ],
        });

        // Track Hours Played & Trigger 50-Hour Automated Maintenance Lockout
        const newHoursPlayed = Number(facility.hoursPlayed || 0) + totalDurationHrs;
        const hitMaintenanceLimit = newHoursPlayed >= Number(facility.maintenanceLimit || 50);

        await tx.facility.update({
          where: { id: facility.id },
          data: {
            hoursPlayed: newHoursPlayed,
            ...(hitMaintenanceLimit && {
              venueState: 'MAINTENANCE',
              announcement: 'Court automatically locked after reaching 50 play hours for surface & net inspection.',
              announcementAr: 'تم إغلاق الملعب تلقائياً للصيانة الدورية بعد الوصول إلى ٥٠ ساعة لعب.',
            }),
          },
        });

        if (hitMaintenanceLimit) {
          await tx.staffTask.create({
            data: {
              facilityId: facility.id,
              bookingId: bookingRecord.id,
              taskType: 'MAINTENANCE_INSPECTION',
              description: `URGENT: ${facility.name} reached ${newHoursPlayed} hours played. Court auto-locked for inspection.`,
            },
          });
        }

        const formattedBooking = formatBookingRecord({ ...bookingRecord, transaction });

        return {
          booking: formattedBooking,
          transaction,
          user: {
            id: updatedUser.id,
            universityCredit: Number(updatedUser.universityCredit),
            penaltyFee: Number(updatedUser.penaltyFee),
            discountCode: updatedUser.discountCode,
            currency: currencyForCampus(updatedUser.campus),
          },
          pricingBreakdown: {
            slotCount,
            currency,
            basePrice: pricing.basePrice,
            isPeakHour: false,
            peakFee: 0,
            penaltyFee: pricing.penaltyFee,
            subtotal: pricing.subtotal,
            discountCode: discountInfo.applied ? discountInfo.code : null,
            discountPercent: discountInfo.discountPercent,
            discountAmount: discountInfo.discountAmount,
            totalAmount,
            gatewayUsed: selectedGateway,
            maintenanceFundCut,
            netFacilityRevenue,
          },
          maintenanceAutoLocked: hitMaintenanceLimit,
        };
      });
    } catch (txErr) {
      return res.status(txErr.statusCode || 400).json({
        message: txErr.message || 'Booking checkout failed',
        error: txErr.message,
      });
    }

    res.status(201).json({
      message: 'Booking confirmed, payment processed, and ground staff tasks scheduled!',
      messageAr: 'تم تأكيد الحجز وإتمام الدفع وجدولة مهام فريق العمل بنجاح!',
      user: result.user,
      data: result,
    });
  } catch (error) {
    res.status(400).json({ message: 'Booking checkout failed', error: error.message });
  }
};

// PATCH / PUT / POST /api/bookings/:bookingId/reschedule (Supports 1 slot OR 2 consecutive slots!)
const rescheduleBooking = async (req, res) => {
  try {
    const reqUserId = req.user?.id ? Number(req.user.id) : (req.body?.userId ? Number(req.body.userId) : null);
    const bookingId = parseInt(req.params.bookingId || req.params.id, 10);

    if (isNaN(bookingId)) {
      return res.status(400).json({ message: 'Invalid booking ID.' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { schedule: true, secondSchedule: true, facility: true, transaction: true, user: true },
    });

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    const effectiveUserId = reqUserId || booking.userId;
    if (booking.userId !== effectiveUserId && req.user?.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Forbidden: You are not authorized to reschedule this booking.' });
    }

    if (['CANCELLED', 'EXPIRED', 'COMPLETED', 'NO_SHOW'].includes(booking.status)) {
      return res.status(400).json({
        message: `Cannot reschedule a booking with status ${booking.status}.`,
      });
    }

    const { date, startTime, endTime, facilityId } = req.body || {};
    const targetScheduleIds = extractScheduleIds(req.body);
    const targetFacilityId = Number(facilityId || booking.facilityId);

    let targetSchedules = [];

    if (targetScheduleIds.length > 0) {
      targetSchedules = await prisma.schedule.findMany({
        where: { id: { in: targetScheduleIds } },
        include: { facility: true },
      });
      if (targetSchedules.length !== targetScheduleIds.length) {
        return res.status(404).json({ message: 'One or more requested schedule slots were not found.' });
      }
    } else if (date && startTime) {
      const cleanDateStr = String(date).split('T')[0];
      const slotDateObj = new Date(`${cleanDateStr}T00:00:00.000Z`);
      const startOfDay = new Date(slotDateObj);
      startOfDay.setUTCHours(0, 0, 0, 0);
      const endOfDay = new Date(slotDateObj);
      endOfDay.setUTCHours(23, 59, 59, 999);

      let found = await prisma.schedule.findFirst({
        where: {
          facilityId: targetFacilityId,
          date: { gte: startOfDay, lte: endOfDay },
          startTime: String(startTime).trim(),
        },
        include: { facility: true },
      });

      if (!found) {
        const canonical = Object.fromEntries(getCanonicalSlotsForDate(cleanDateStr));
        const resolvedEnd = endTime || canonical[String(startTime).trim()] || '18:00';
        found = await prisma.schedule.create({
          data: {
            facilityId: targetFacilityId,
            date: startOfDay,
            startTime: String(startTime).trim(),
            endTime: String(resolvedEnd).trim(),
            durationHrs: 1.0,
            isAvailable: true,
          },
          include: { facility: true },
        });
      }
      targetSchedules = [found];
    }

    if (targetSchedules.length === 0) {
      return res.status(404).json({ message: 'Requested new schedule slot was not found.' });
    }

    const check = validateSelectedSchedules(targetSchedules, booking.user?.role);
    if (check.error) {
      return res.status(check.status || 400).json({
        message: check.error,
        ...(check.errorAr ? { messageAr: check.errorAr } : {}),
      });
    }

    const { sorted, facility: targetFacility } = check;
    const newIds = sorted.map((s) => s.id);
    const oldIds = [booking.scheduleId, booking.secondScheduleId].filter(Boolean);

    if (
      newIds.length === oldIds.length &&
      newIds.every((id) => oldIds.includes(id))
    ) {
      return res.status(400).json({ message: 'Please select a different date or time slot to reschedule.' });
    }

    const isOpenVisitPrint = isPrintCategory(targetFacility.category, targetFacility.sportType);
    const idsToCheck = newIds.filter((id) => !oldIds.includes(id));

    if (!isOpenVisitPrint && idsToCheck.length > 0) {
      const freshSlots = await prisma.schedule.findMany({ where: { id: { in: idsToCheck } } });
      const activeOccupant = await prisma.booking.findFirst({
        where: {
          id: { not: booking.id },
          OR: [
            { scheduleId: { in: idsToCheck } },
            { secondScheduleId: { in: idsToCheck } },
          ],
          AND: [
            {
              OR: [
                { status: { in: ['CONFIRMED', 'CHECKED_IN'] } },
                { status: 'PENDING_PAYMENT', lockedUntil: { gt: new Date() } },
              ],
            },
          ],
        },
      });

      if (freshSlots.some((s) => !s.isAvailable) || activeOccupant) {
        return res.status(409).json({
          message: 'Selected time slot is unavailable or already booked.',
          messageAr: 'الموعد المختار غير متاح حالياً.',
        });
      }
    }

    const oldWasOpenVisit = isPrintCategory(booking.facility?.category, booking.facility?.sportType);

    const updatedBooking = await prisma.$transaction(async (tx) => {
      // 1. Release old Schedule slot(s)
      if (!oldWasOpenVisit && oldIds.length > 0) {
        await tx.schedule.updateMany({
          where: { id: { in: oldIds } },
          data: { isAvailable: true },
        });
      }

      // 2. Lock new Schedule slot(s)
      if (!isOpenVisitPrint && newIds.length > 0) {
        await tx.schedule.updateMany({
          where: { id: { in: newIds } },
          data: { isAvailable: false },
        });
      }

      // 3. Update Booking record, keeping payment/transaction intact
      return tx.booking.update({
        where: { id: booking.id },
        data: {
          scheduleId: newIds[0],
          secondScheduleId: newIds.length > 1 ? newIds[1] : null,
          slotCount: newIds.length,
          facilityId: targetFacility.id,
          status: 'CONFIRMED',
          lockedUntil: null,
          qrCodeHash: null,
        },
        include: {
          facility: true,
          schedule: true,
          secondSchedule: true,
          transaction: true,
        },
      });
    });

    // Notify Waitlisted Users on released old schedule slots
    const releasedIds = oldIds.filter((id) => !newIds.includes(id));
    if (releasedIds.length > 0) {
      await prisma.waitlist.updateMany({
        where: { scheduleId: { in: releasedIds }, notified: false },
        data: { notified: true },
      }).catch(() => {});
    }

    const formatted = formatBookingRecord(updatedBooking);
    const newDateStr = (
      formatted.schedule.date instanceof Date
        ? formatted.schedule.date.toISOString()
        : String(formatted.schedule.date)
    ).slice(0, 10);

    res.status(200).json({
      message: `Booking rescheduled to ${newDateStr} (${formatted.schedule.startTime} – ${formatted.schedule.endTime}). No additional fee or penalty applied.`,
      messageAr: 'تم تغيير موعد الحجز بنجاح دون أي رسوم إضافية.',
      data: formatted,
      booking: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to reschedule booking', error: error.message });
  }
};

// DELETE /api/bookings/:bookingId/cancel (Unlocks 1 or 2 slots, handles Mobile Wallet / Card / Wallet / Cash / Free Visit)
const cancelBooking = async (req, res) => {
  try {
    const reqUserId = req.user?.id ? Number(req.user.id) : null;
    const { bookingId } = req.params;

    const booking = await prisma.booking.findUnique({
      where: { id: parseInt(bookingId, 10) },
      include: { schedule: true, secondSchedule: true, facility: true, transaction: true, user: true },
    });

    if (!booking) {
      return res.status(404).json({ message: 'Booking not found' });
    }

    const userId = reqUserId || booking.userId;
    if (booking.userId !== userId && req.user?.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Booking not found or unauthorized' });
    }

    if (booking.status === 'CANCELLED') {
      return res.status(400).json({ message: 'Booking is already cancelled' });
    }

    const user = booking.user || (await prisma.user.findUnique({ where: { id: booking.userId } }));
    const currency = booking.transaction?.currency || currencyForCampus(booking.facility?.campus);
    const now = new Date();

    // Compute exact scheduled slot start date & time in Cairo timezone (+02:00)
    const firstSlot = booking.schedule;
    const dateIso = (
      firstSlot.date instanceof Date
        ? firstSlot.date.toISOString()
        : String(firstSlot.date)
    ).slice(0, 10);
    const rawStartTime = String(firstSlot.startTime || '00:00').trim();
    const formattedStartTime = rawStartTime.length === 5 ? `${rawStartTime}:00` : rawStartTime;
    const slotStartDateTime = new Date(`${dateIso}T${formattedStartTime}+02:00`);

    const hoursUntilSlot = (slotStartDateTime.getTime() - now.getTime()) / (1000 * 60 * 60);
    const isLateCancel = hoursUntilSlot <= 3;

    const hadTransaction = Boolean(booking.transaction);
    const txPaymentMethod = String(booking.transaction?.paymentMethod || req.body?.paymentMethod || '').toUpperCase().trim();
    const isFreeBooking =
      txPaymentMethod === 'FREE_VISIT' ||
      isFreeFacility(booking.facility) ||
      (hadTransaction && Number(booking.transaction.amount || 0) === 0);
    const isCashBooking = txPaymentMethod.includes('CASH') || (!hadTransaction && txPaymentMethod === 'CASH');
    const isPaidBooking =
      hadTransaction &&
      !isCashBooking &&
      !isFreeBooking &&
      Number(booking.transaction.amount || 0) > 0 &&
      booking.transaction.paymentStatus !== 'CANCELLED';

    const paidAmount = isPaidBooking ? Number(booking.transaction.amount || 0) : 0;

    // Refund calculation (applies to UNIVERSITY_CREDIT, CARD, and MOBILE_WALLET):
    // - Free / Cash / Unpaid -> 0 refunded to wallet
    // - Paid -> 100% if >3 hours before start, 50% if <=3 hours before start
    const deductionAmount = isPaidBooking && isLateCancel ? Number((paidAmount * 0.5).toFixed(2)) : 0;
    const refundAmount = isPaidBooking
      ? (isLateCancel ? Number((paidAmount - deductionAmount).toFixed(2)) : Number(paidAmount.toFixed(2)))
      : 0;

    // Ban Rule: Increment cancellationCount; 1-day ban on every 5th cancellation
    const newCancellationCount = Number(user?.cancellationCount || 0) + 1;
    const triggersOneDayBan = newCancellationCount > 0 && newCancellationCount % 5 === 0;
    const existingActiveBan =
      user?.bannedUntil && new Date(user.bannedUntil) > now ? new Date(user.bannedUntil) : null;
    const banDate = triggersOneDayBan
      ? new Date(Date.now() + 24 * 60 * 60 * 1000)
      : existingActiveBan;

    const slotsToRelease = [booking.scheduleId, booking.secondScheduleId].filter(Boolean);
    const isOpenVisitPrint = isPrintCategory(booking.facility?.category, booking.facility?.sportType);

    const updatedUser = await prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: booking.id },
        data: { status: 'CANCELLED', lockedUntil: null },
      });

      if (!isOpenVisitPrint && slotsToRelease.length > 0) {
        await tx.schedule.updateMany({
          where: { id: { in: slotsToRelease } },
          data: { isAvailable: true },
        });
      }

      if (hadTransaction) {
        if (isCashBooking || isFreeBooking) {
          await tx.transaction.update({
            where: { id: booking.transaction.id },
            data: {
              amount: 0,
              maintenanceFundCut: 0,
              netFacilityRevenue: 0,
              paymentStatus: 'CANCELLED',
            },
          });
        } else if (isLateCancel) {
          const maintCut = Number((deductionAmount * 0.2).toFixed(2));
          const netRev = Number((deductionAmount - maintCut).toFixed(2));
          await tx.transaction.update({
            where: { id: booking.transaction.id },
            data: {
              amount: deductionAmount,
              maintenanceFundCut: maintCut,
              netFacilityRevenue: netRev,
              paymentStatus: 'REFUNDED',
            },
          });
        } else {
          await tx.transaction.update({
            where: { id: booking.transaction.id },
            data: {
              amount: 0,
              maintenanceFundCut: 0,
              netFacilityRevenue: 0,
              paymentStatus: 'REFUNDED',
            },
          });
        }
      }

      const currentCredit = Number(user?.universityCredit || 0);
      const nextCredit = !isCashBooking && isPaidBooking && refundAmount > 0
        ? Number((currentCredit + refundAmount).toFixed(2))
        : currentCredit;

      return await tx.user.update({
        where: { id: booking.userId },
        data: {
          universityCredit: nextCredit,
          cancellationCount: newCancellationCount,
          bannedUntil: banDate,
        },
      });
    });

    // Notify Waitlisted Users across ALL released schedule IDs
    const waitlistUsers = slotsToRelease.length > 0
      ? await prisma.waitlist.findMany({
        where: { scheduleId: { in: slotsToRelease }, notified: false },
        include: { user: true },
      })
      : [];

    if (waitlistUsers.length > 0) {
      await prisma.waitlist.updateMany({
        where: { scheduleId: { in: slotsToRelease } },
        data: { notified: true },
      });
    }

    const banNoticeEn = triggersOneDayBan
      ? ` You have reached ${newCancellationCount} cancellations and received a 1-day (24-hour) booking ban.`
      : ` (Cancellations: ${newCancellationCount}/5 before a 1-day ban).`;

    const banNoticeAr = triggersOneDayBan
      ? ` وصلت إلى ${newCancellationCount} إلغاءات وتم إيقاف الحجز لمدة يوم واحد (٢٤ ساعة).`
      : ` (عدد الإلغاءات: ${newCancellationCount}/5).`;

    let message;
    let messageAr;

    if (isFreeBooking) {
      message = `Free visit reservation cancelled.${banNoticeEn}`;
      messageAr = `تم إلغاء حجز الزيارة المجانية.${banNoticeAr}`;
    } else if (isCashBooking || !isPaidBooking) {
      message = `Booking cancelled. No wallet refund applies for cash bookings (0.00 ${currency} refunded).${banNoticeEn}`;
      messageAr = `تم إلغاء الحجز. لا ينطبق استرداد المحفظة على حجوزات الدفع النقدي.${banNoticeAr}`;
    } else if (isLateCancel) {
      message = `Booking cancelled within 3 hours of start time. A 50% late-cancellation deduction (${deductionAmount.toFixed(2)} ${currency}) was applied and ${refundAmount.toFixed(2)} ${currency} was refunded to your wallet.${banNoticeEn}`;
      messageAr = `تم إلغاء الحجز قبل أقل من ٣ ساعات من الموعد. تم خصم ٥٠٪ (${deductionAmount.toFixed(2)} ${currency}) واسترداد ${refundAmount.toFixed(2)} ${currency} إلى محفظتك.${banNoticeAr}`;
    } else {
      message = `Booking cancelled more than 3 hours in advance. 100% refund (${refundAmount.toFixed(2)} ${currency}) returned to your wallet.${banNoticeEn}`;
      messageAr = `تم إلغاء الحجز قبل أكثر من ٣ ساعات. تم استرداد ١٠٠٪ (${refundAmount.toFixed(2)} ${currency}) إلى محفظتك.${banNoticeAr}`;
    }

    res.status(200).json({
      message,
      messageAr,
      currency,
      isFreeBooking,
      isCashBooking,
      isLateCancel,
      hoursUntilSlot: Number(hoursUntilSlot.toFixed(2)),
      refundAmount,
      deductionAmount,
      cancellationCount: newCancellationCount,
      bannedUntil: banDate,
      user: {
        id: updatedUser.id,
        universityCredit: Number(updatedUser.universityCredit),
        penaltyFee: Number(updatedUser.penaltyFee),
        cancellationCount: updatedUser.cancellationCount,
        bannedUntil: updatedUser.bannedUntil,
        currency: currencyForCampus(updatedUser.campus),
      },
      waitlistAlertsSent: waitlistUsers.map((w) => w.user.email),
    });
  } catch (error) {
    res.status(500).json({ message: 'Cancellation failed', error: error.message });
  }
};

// DELETE /api/bookings/hold/:bookingId  OR  POST /api/bookings/hold/:bookingId/release
// Immediately releases an unpaid PENDING_PAYMENT hold and unlocks its schedule slot(s)
// WITHOUT incrementing cancellationCount and WITHOUT triggering any penalty or ban!
const releaseHeldBooking = async (req, res) => {
  try {
    const reqUserId = req.user?.id ? Number(req.user.id) : (req.body?.userId ? Number(req.body.userId) : null);
    const bookingId = parseInt(req.params.bookingId || req.params.id || req.body?.bookingId, 10);

    if (isNaN(bookingId)) {
      return res.status(400).json({ message: 'Invalid hold booking ID.' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { facility: true, transaction: true },
    });

    // Idempotent: if already deleted/released, return 200 cleanly
    if (!booking) {
      return res.status(200).json({
        message: 'Slot hold already released.',
        released: true,
        bookingId,
      });
    }

    const effectiveUserId = reqUserId || booking.userId;
    if (booking.userId !== effectiveUserId && req.user?.role !== 'ADMIN') {
      return res.status(403).json({ message: 'Forbidden: You are not authorized to release this slot hold.' });
    }

    // Never touch an already confirmed/paid booking via hold-release
    if (booking.status !== 'PENDING_PAYMENT' || booking.transaction) {
      return res.status(200).json({
        message: `Booking #${booking.id} is already ${booking.status}; no hold released.`,
        released: false,
        status: booking.status,
      });
    }

    const slotsToRelease = [booking.scheduleId, booking.secondScheduleId].filter(Boolean);
    const isOpenVisitPrint = isPrintCategory(booking.facility?.category, booking.facility?.sportType);

    await prisma.$transaction(async (tx) => {
      await tx.staffTask.deleteMany({ where: { bookingId: booking.id } });
      await tx.booking.delete({ where: { id: booking.id } });

      if (!isOpenVisitPrint && slotsToRelease.length > 0) {
        // Only unlock slots that have no OTHER active booking occupying them
        for (const sid of slotsToRelease) {
          const otherOccupant = await tx.booking.findFirst({
            where: {
              OR: [{ scheduleId: sid }, { secondScheduleId: sid }],
              status: { in: ['CONFIRMED', 'CHECKED_IN'] },
            },
          });
          if (!otherOccupant) {
            await tx.schedule.update({
              where: { id: sid },
              data: { isAvailable: true },
            });
          }
        }
      }
    });

    res.status(200).json({
      message: 'Unpaid slot hold released and time slot(s) unlocked with zero penalty.',
      released: true,
      bookingId,
      unlockedScheduleIds: slotsToRelease,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to release slot hold', error: error.message });
  }
};

// GET /api/bookings/my-bookings
// NEVER returns unpaid PENDING_PAYMENT holds or EXPIRED ghost holds!
const getUserBookings = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.query?.userId);
    if (!userId) {
      return res.status(200).json({ message: 'No user session', count: 0, data: [] });
    }

    const bookings = await prisma.booking.findMany({
      where: {
        userId,
        status: { notIn: ['PENDING_PAYMENT', 'EXPIRED'] },
      },
      include: {
        facility: true,
        schedule: true,
        secondSchedule: true,
        transaction: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const formatted = bookings.map(formatBookingRecord);

    res.status(200).json({
      message: 'User bookings fetched successfully',
      messageAr: 'تم جلب حجوزاتك بنجاح',
      count: formatted.length,
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching bookings', error: error.message });
  }
};

module.exports = {
  holdSlotForFiveMinutes,
  createBookingAndCheckout,
  releaseHeldBooking,
  rescheduleBooking,
  cancelBooking,
  getUserBookings,
  formatBookingRecord,
  computeSlotPricing,
};
