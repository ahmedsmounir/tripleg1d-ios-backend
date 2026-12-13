const prisma = require('../config/db');
const {
  getCairoNowParts,
  isFridayDate,
  getCanonicalSlotsForDate,
  isPrintCategory,
} = require('../utils/campusHelpers');

// 1. Get schedules for a facility & date
//    - Fridays ONLY: 15 hourly slots from 08:00 to 23:00 (08:00-09:00 ... 22:00-23:00)
//    - Saturday through Thursday: 6 hourly slots from 17:00 to 23:00 (17:00-18:00 ... 22:00-23:00)
exports.getFacilitySchedules = async (req, res, next) => {
  try {
    const facilityId = parseInt(req.params.facilityId, 10);
    if (isNaN(facilityId)) {
      return res.status(400).json({ error: 'Invalid facilityId' });
    }

    const { date } = req.query;
    const cairoNow = getCairoNowParts();
    const todayStr = cairoNow.todayStr;

    const cleanDateStr = date ? String(date).split('T')[0] : todayStr;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDateStr)) {
      return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
    }

    const isFriday = isFridayDate(cleanDateStr);
    const canonicalSlots = getCanonicalSlotsForDate(cleanDateStr);
    const validStartTimes = new Set(canonicalSlots.map(([s]) => s));
    const endTimeByStart = Object.fromEntries(canonicalSlots);

    const targetDateObj = new Date(`${cleanDateStr}T00:00:00.000Z`);
    const startOfDay = new Date(targetDateObj);
    startOfDay.setUTCHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDateObj);
    endOfDay.setUTCHours(23, 59, 59, 999);

    const [facility, existingSchedules] = await Promise.all([
      prisma.facility.findUnique({ where: { id: facilityId } }),
      prisma.schedule.findMany({
        where: {
          facilityId,
          date: {
            gte: startOfDay,
            lte: endOfDay,
          },
        },
        include: {
          bookings: {
            select: { id: true, status: true },
          },
          secondaryBookings: {
            select: { id: true, status: true },
          },
        },
        orderBy: { startTime: 'asc' },
      }),
    ]);

    const isOpenVisitPrintSpace = facility ? isPrintCategory(facility.category, facility.sportType) : false;
    const isPastDate = cleanDateStr < todayStr;

    // Clean up unbooked legacy non-canonical slots and normalize existing slots to 1-hour duration & HH:MM padding
    const unbookedLegacyIds = [];
    const normalizedPresentStarts = new Set();
    for (const s of existingSchedules) {
      const rawStart = String(s.startTime || '').trim();
      const paddedStart = /^\d:\d{2}$/.test(rawStart) ? `0${rawStart}` : rawStart;
      const expectedEnd = endTimeByStart[paddedStart];
      const hasAnyBooking =
        (s.bookings && s.bookings.length > 0) ||
        (s.secondaryBookings && s.secondaryBookings.length > 0);

      if (!expectedEnd) {
        if (!hasAnyBooking) {
          unbookedLegacyIds.push(s.id);
        }
      } else {
        normalizedPresentStarts.add(paddedStart);
        if (s.startTime !== paddedStart || s.endTime !== expectedEnd || Number(s.durationHrs) !== 1.0) {
          await prisma.schedule.update({
            where: { id: s.id },
            data: {
              startTime: paddedStart,
              endTime: expectedEnd,
              durationHrs: 1.0,
            },
          }).catch(() => {});
        }
      }
    }

    if (unbookedLegacyIds.length > 0) {
      await prisma.schedule.deleteMany({
        where: { id: { in: unbookedLegacyIds } },
      }).catch(() => {});
    }

    // ALWAYS ensure ALL canonical slots for this weekday exist (15 on Friday 08:00-23:00, 6 on Sat-Thu 17:00-23:00)
    // Never skip generation just because some evening slots already exist for that date!
    if (!isPastDate) {
      const missingSlots = canonicalSlots
        .filter(([startTime]) => !normalizedPresentStarts.has(startTime))
        .map(([startTime, endTime]) => ({
          facilityId,
          date: startOfDay,
          startTime,
          endTime,
          durationHrs: 1.0,
          isAvailable: true,
        }));

      if (missingSlots.length > 0) {
        await prisma.schedule.createMany({
          data: missingSlots,
          skipDuplicates: true,
        }).catch(async () => {
          for (const slotData of missingSlots) {
            await prisma.schedule.create({ data: slotData }).catch(() => {});
          }
        });
      }
    }

    // Re-fetch ONLY the canonical slots for this weekday (15 on Friday, 6 on Sat-Thu)
    let schedules = await prisma.schedule.findMany({
      where: {
        facilityId,
        date: {
          gte: startOfDay,
          lte: endOfDay,
        },
        startTime: {
          in: Array.from(validStartTimes),
        },
      },
      include: {
        bookings: {
          where: { status: { in: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'] } },
          select: { id: true },
        },
        secondaryBookings: {
          where: { status: { in: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'] } },
          select: { id: true },
        },
      },
      orderBy: { startTime: 'asc' },
    });

    const venueLocked = facility && facility.venueState !== 'OPEN';

    schedules = schedules.map((s) => {
      const visitCount = (s.bookings?.length || 0) + (s.secondaryBookings?.length || 0);
      const base = {
        id: s.id,
        facilityId: s.facilityId,
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
        durationHrs: s.durationHrs,
        isAvailable: isOpenVisitPrintSpace ? (!s.blockReason && !venueLocked) : Boolean(s.isAvailable),
        blockReason: s.blockReason,
        visitCount,
      };

      if (isPastDate) {
        return {
          ...base,
          isAvailable: false,
          blockReason: base.blockReason || 'Past date',
        };
      }

      if (venueLocked) {
        return {
          ...base,
          isAvailable: false,
          blockReason: base.blockReason || facility.venueState,
        };
      }

      if (cleanDateStr === todayStr) {
        const [h, m] = String(s.startTime || '00:00').split(':').map(Number);
        const slotStartMinutes = (h || 0) * 60 + (m || 0);
        if (slotStartMinutes <= cairoNow.minutesNow) {
          return {
            ...base,
            isAvailable: false,
            blockReason: base.blockReason || 'Passed',
          };
        }
      }

      return base;
    });

    res.status(200).json({
      facilityId,
      date: cleanDateStr,
      isFriday,
      openingHours: isFriday ? '08:00 - 23:00' : '17:00 - 23:00',
      bookingWindowDays: null,
      unlimitedAdvanceBooking: true,
      totalSlots: schedules.length,
      schedules,
    });
  } catch (error) {
    next(error);
  }
};

// 2. Admin: Add a custom schedule slot
exports.addScheduleSlot = async (req, res, next) => {
  try {
    const { facilityId, date, startTime, endTime, durationHrs } = req.body;
    const cleanDateStr = String(date).split('T')[0];

    const slot = await prisma.schedule.create({
      data: {
        facilityId: Number(facilityId),
        date: new Date(`${cleanDateStr}T00:00:00.000Z`),
        startTime,
        endTime,
        durationHrs: Number(durationHrs || 1.0),
        isAvailable: true,
      },
    });

    res.status(201).json({ message: 'Schedule slot created', slot });
  } catch (error) {
    next(error);
  }
};

// 3. Admin: Block schedules across a date range for a tournament
exports.blockSchedulesForTournament = async (req, res, next) => {
  try {
    const { facilityId, startDate, endDate, blockReason } = req.body;
    const facId = Number(facilityId);

    const start = new Date(`${String(startDate).split('T')[0]}T00:00:00.000Z`);
    const end = new Date(`${String(endDate).split('T')[0]}T23:59:59.999Z`);

    await prisma.facility.update({
      where: { id: facId },
      data: {
        venueState: 'TOURNAMENT',
        announcement: blockReason || 'Blocked for University Tournament',
      },
    });

    const updated = await prisma.schedule.updateMany({
      where: {
        facilityId: facId,
        date: { gte: start, lte: end },
      },
      data: {
        isAvailable: false,
        blockReason: blockReason || 'Tournament Block',
      },
    });

    res.status(200).json({
      message: 'Facility switched to TOURNAMENT mode and schedules locked.',
      slotsBlocked: updated.count,
    });
  } catch (error) {
    next(error);
  }
};

// 4. Join Waitlist for an unavailable slot
exports.joinWaitlist = async (req, res, next) => {
  try {
    const userId = Number(req.body.userId || req.user?.id);
    const scheduleId = Number(req.body.scheduleId);

    const entry = await prisma.waitlist.create({
      data: {
        userId,
        scheduleId,
        notified: false,
      },
    });

    res.status(201).json({
      message: 'Added to waitlist. You will be notified immediately if this slot is cancelled.',
      waitlistEntry: entry,
    });
  } catch (error) {
    next(error);
  }
};
