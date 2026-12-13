const prisma = require('../config/db');
const {
  EUR_TO_EGP_RATE,
  normalizeCampus,
  currencyForCampus,
  toEGP,
  getCairoNowParts,
} = require('../utils/campusHelpers');

const pad2 = (n) => String(n).padStart(2, '0');
const toIsoDateUTC = (d) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
const toMonthKey = (isoDateStr) => String(isoDateStr || '').slice(0, 7);

const isTopUpTx = (tx) => {
  if (!tx) return false;
  if (String(tx.transactionType || '').toUpperCase() === 'TOPUP') return true;
  if (String(tx.transactionRef || '').toUpperCase().startsWith('TOPUP-')) return true;
  if (String(tx.description || '').toLowerCase().includes('top-up')) return true;
  return false;
};

// Build ordered YYYY-MM list covering [fromStr, toStr]
const listMonthsBetween = (fromStr, toStr) => {
  const [fy, fm] = fromStr.split('-').map(Number);
  const [ty, tm] = toStr.split('-').map(Number);
  const months = [];
  let y = fy;
  let m = fm;
  let safety = 0;
  while ((y < ty || (y === ty && m <= tm)) && safety < 120) {
    months.push(`${y}-${pad2(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    safety += 1;
  }
  return months;
};

// Resolve [fromStr, toStr] either from explicit ?from=&to= or from ?period=&month=&year=
const resolveReportDateRange = (query = {}) => {
  const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
  const rawFrom = String(query.from || '').slice(0, 10);
  const rawTo = String(query.to || '').slice(0, 10);

  if (isoPattern.test(rawFrom) && isoPattern.test(rawTo)) {
    return {
      fromStr: rawFrom <= rawTo ? rawFrom : rawTo,
      toStr: rawFrom <= rawTo ? rawTo : rawFrom,
    };
  }

  const now = new Date();
  const periodNum = Number(query.period || 1);
  let start;
  let end;

  if (periodNum === 1) {
    const year = Number(query.year || now.getFullYear());
    // Support 0-indexed month (JS Date, sent by frontend) or fallback to current month
    const month = query.month !== undefined && query.month !== ''
      ? Number(query.month)
      : now.getMonth();
    start = new Date(Date.UTC(year, month, 1));
    end = new Date(Date.UTC(year, month + 1, 0));
  } else {
    const n = [3, 6, 12].includes(periodNum) ? periodNum : 3;
    start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1));
    end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  }

  return {
    fromStr: toIsoDateUTC(start),
    toStr: toIsoDateUTC(end),
  };
};

// GET /api/admin/reports?campus=GIU&from=2026-09-01&to=2026-11-30
// Also supports ?campus=GIU&period=1&month=11&year=2026
const getAdminReports = async (req, res) => {
  try {
    const rawCampus = String(req.query?.campus || 'GIU').toUpperCase().trim();
    const isAllCampuses = rawCampus === 'ALL';
    const selectedCampus = isAllCampuses ? 'ALL' : normalizeCampus(rawCampus);
    const reportCurrency = isAllCampuses ? 'EGP' : currencyForCampus(selectedCampus);

    const { fromStr, toStr } = resolveReportDateRange(req.query);
    const fromDate = new Date(`${fromStr}T00:00:00.000Z`);
    const toDate = new Date(`${toStr}T23:59:59.999Z`);
    const months = listMonthsBetween(fromStr, toStr);
    const { todayStr } = getCairoNowParts();
    const now = new Date();

    const convertToReportCurrency = (amount, txCurrency) => {
      const amt = Number(amount || 0);
      if (!Number.isFinite(amt) || amt === 0) return 0;
      const src = String(txCurrency || 'EGP').toUpperCase();
      if (reportCurrency === 'EUR') {
        return src === 'EUR' ? amt : Number((amt / EUR_TO_EGP_RATE).toFixed(2));
      }
      // Report is EGP
      return toEGP(amt, src);
    };

    const [
      allBookings,
      allPaidTransactions,
      allUsers,
      allPrograms,
      allEvents,
      allRedemptions,
    ] = await Promise.all([
      prisma.booking.findMany({
        where: {
          status: { notIn: ['PENDING_PAYMENT', 'EXPIRED'] },
          ...(isAllCampuses ? {} : { facility: { campus: selectedCampus } }),
        },
        include: {
          facility: { select: { id: true, name: true, campus: true, category: true, currency: true } },
          schedule: true,
          secondSchedule: true,
          transaction: true,
          user: { select: { id: true, fullName: true, email: true, role: true, campus: true } },
        },
      }),
      prisma.transaction.findMany({
        where: {
          paymentStatus: { in: ['PAID', 'COMPLETED'] },
          createdAt: { gte: fromDate, lte: toDate },
        },
        include: {
          booking: {
            select: {
              id: true,
              status: true,
              facility: { select: { id: true, name: true, campus: true, currency: true } },
            },
          },
          user: { select: { id: true, campus: true, currency: true } },
        },
      }),
      prisma.user.findMany({
        where: {
          role: { in: ['STUDENT', 'STAFF', 'EXTERNAL_GUEST', 'COACH'] },
          ...(isAllCampuses ? {} : { campus: selectedCampus }),
        },
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          campus: true,
          bannedUntil: true,
          cancellationCount: true,
          createdAt: true,
        },
      }),
      prisma.trainingProgram.findMany({
        where: isAllCampuses ? {} : { university: selectedCampus },
        include: {
          enrollments: true,
        },
      }),
      prisma.campusEvent.findMany({
        where: isAllCampuses ? {} : { campus: selectedCampus },
        include: {
          registrations: true,
        },
      }),
      prisma.rewardRedemption.findMany({
        where: {
          redeemedAt: { gte: fromDate, lte: toDate },
          ...(isAllCampuses ? {} : { user: { campus: selectedCampus } }),
        },
        include: {
          rewardItem: true,
          user: { select: { id: true, campus: true } },
        },
      }),
    ]);

    // =========================================================================
    // TAB 1: BOOKINGS
    // =========================================================================
    const bookingsByMonthMap = Object.fromEntries(months.map((m) => [m, 0]));
    const facilityCounts = new Map();
    const hourCounts = new Map();
    const bookerCounts = new Map();
    const activeUserIds = new Set();

    let completedCount = 0;
    let activeCount = 0;
    let cancelledCount = 0;
    const periodBookingList = [];

    for (const b of allBookings) {
      const slotDateIso = b.schedule?.date
        ? (b.schedule.date instanceof Date ? b.schedule.date.toISOString() : String(b.schedule.date)).slice(0, 10)
        : toIsoDateUTC(new Date(b.createdAt));

      if (slotDateIso < fromStr || slotDateIso > toStr) continue;

      const mKey = toMonthKey(slotDateIso);
      if (bookingsByMonthMap[mKey] !== undefined) {
        bookingsByMonthMap[mKey] += 1;
      }

      const isCancelled = ['CANCELLED', 'EXPIRED'].includes(b.status);
      const endTimeStr = String(b.secondSchedule?.endTime || b.schedule?.endTime || '23:59').slice(0, 5);
      const endDateTime = new Date(`${slotDateIso}T${endTimeStr}:00+02:00`);
      const isFinished = !isCancelled && (
        b.status === 'COMPLETED' ||
        b.status === 'CHECKED_IN' ||
        (!Number.isNaN(endDateTime.getTime()) && endDateTime.getTime() <= now.getTime())
      );

      if (isCancelled) cancelledCount += 1;
      else if (isFinished) completedCount += 1;
      else activeCount += 1;

      if (b.userId) {
        activeUserIds.add(Number(b.userId));
        const prevUser = bookerCounts.get(b.userId) || {
          userId: b.userId,
          fullName: b.user?.fullName || 'Member',
          email: b.user?.email || '',
          role: b.user?.role || 'STUDENT',
          bookingsCount: 0,
        };
        prevUser.bookingsCount += 1;
        bookerCounts.set(b.userId, prevUser);
      }

      const facName = b.facility?.name || `Facility #${b.facilityId}`;
      facilityCounts.set(facName, (facilityCounts.get(facName) || 0) + 1);

      const slots = [b.schedule, b.secondSchedule].filter(Boolean);
      for (const s of slots) {
        const hr = parseInt(String(s.startTime || '').split(':')[0], 10);
        if (Number.isInteger(hr) && hr >= 0 && hr <= 23) {
          hourCounts.set(hr, (hourCounts.get(hr) || 0) + 1);
        }
      }

      periodBookingList.push({
        id: b.id,
        facilityId: b.facilityId,
        facilityName: facName,
        category: b.facility?.category || null,
        userId: b.userId,
        userName: b.user?.fullName || 'Member',
        date: slotDateIso,
        startTime: b.schedule?.startTime || '',
        endTime: endTimeStr,
        slotCount: b.slotCount || (b.secondScheduleId ? 2 : 1),
        status: b.status,
        amount: b.transaction ? Number(b.transaction.amount || 0) : 0,
        currency: b.transaction?.currency || currencyForCampus(b.facility?.campus),
        paymentMethod: b.transaction?.paymentMethod || null,
      });
    }

    const totalBookings = completedCount + activeCount + cancelledCount;
    const topFacilities = Array.from(facilityCounts.entries())
      .map(([name, reservations]) => ({ name, reservations }))
      .sort((a, b) => b.reservations - a.reservations)
      .slice(0, 5);

    const peakHours = Array.from(hourCounts.entries())
      .map(([hour, count]) => ({ hour, count }))
      .sort((a, b) => b.count - a.count);

    // =========================================================================
    // TAB 2: REVENUE
    // =========================================================================
    const programCampusMap = new Map(allPrograms.map((p) => [Number(p.id), normalizeCampus(p.university)]));
    const eventCampusMap = new Map(allEvents.map((e) => [Number(e.id), normalizeCampus(e.campus)]));

    // Also load ALL programs/events ids -> campus if filtering single campus so legacy tx refs resolve cleanly
    if (!isAllCampuses) {
      const [otherProgs, otherEvs] = await Promise.all([
        prisma.trainingProgram.findMany({ select: { id: true, university: true } }),
        prisma.campusEvent.findMany({ select: { id: true, campus: true } }),
      ]);
      otherProgs.forEach((p) => programCampusMap.set(Number(p.id), normalizeCampus(p.university)));
      otherEvs.forEach((e) => eventCampusMap.set(Number(e.id), normalizeCampus(e.campus)));
    }

    const revenueByMonthMap = Object.fromEntries(months.map((m) => [m, 0]));
    const revenueByPaymentMethod = {};
    const revenueByFacility = new Map();
    const revenueByActivity = { bookings: 0, programs: 0, events: 0 };

    for (const tx of allPaidTransactions) {
      if (isTopUpTx(tx)) continue;
      const rawAmt = Number(tx.amount || 0);
      if (rawAmt <= 0) continue;

      const refUpper = String(tx.transactionRef || '').toUpperCase();
      const txType = String(tx.transactionType || '').toUpperCase();

      let txCampus = tx.campus ? normalizeCampus(tx.campus) : null;
      let txCurrency = tx.currency || null;
      let activityBucket = 'bookings';
      let facLabel = null;

      if (tx.bookingId != null) {
        if (tx.booking && ['CANCELLED', 'EXPIRED', 'PENDING_PAYMENT'].includes(tx.booking.status)) {
          continue;
        }
        txCampus = tx.booking?.facility?.campus
          ? normalizeCampus(tx.booking.facility.campus)
          : (txCampus || 'GIU');
        txCurrency = txCurrency && txCurrency !== 'EGP' ? txCurrency : currencyForCampus(txCampus);
        facLabel = tx.booking?.facility?.name || 'Facility Booking';
        activityBucket = 'bookings';
      } else if (txType === 'PROGRAM' || tx.programId != null || refUpper.startsWith('PROG-')) {
        let pid = tx.programId ? Number(tx.programId) : null;
        if (!pid) {
          const m = /^PROG-(\d+)-/i.exec(refUpper);
          if (m) pid = Number(m[1]);
        }
        txCampus = (pid && programCampusMap.get(pid)) || txCampus || 'GIU';
        txCurrency = txCurrency && txCurrency !== 'EGP' ? txCurrency : currencyForCampus(txCampus);
        activityBucket = 'programs';
      } else if (txType === 'EVENT' || tx.eventId != null || refUpper.startsWith('EVENT-')) {
        let eid = tx.eventId ? Number(tx.eventId) : null;
        if (!eid) {
          const m = /^EVENT-(\d+)-/i.exec(refUpper);
          if (m) eid = Number(m[1]);
        }
        txCampus = (eid && eventCampusMap.get(eid)) || txCampus || 'GIU';
        txCurrency = txCurrency && txCurrency !== 'EGP' ? txCurrency : currencyForCampus(txCampus);
        activityBucket = 'events';
      } else {
        continue;
      }

      if (!isAllCampuses && txCampus !== selectedCampus) continue;

      const converted = convertToReportCurrency(rawAmt, txCurrency);
      const txMonth = toMonthKey(toIsoDateUTC(new Date(tx.createdAt)));
      if (revenueByMonthMap[txMonth] !== undefined) {
        revenueByMonthMap[txMonth] = Number((revenueByMonthMap[txMonth] + converted).toFixed(2));
      }

      revenueByActivity[activityBucket] = Number((revenueByActivity[activityBucket] + converted).toFixed(2));
      const methodKey = String(tx.paymentMethod || 'UNIVERSITY_CREDIT').toUpperCase();
      revenueByPaymentMethod[methodKey] = Number(((revenueByPaymentMethod[methodKey] || 0) + converted).toFixed(2));
      if (facLabel) {
        revenueByFacility.set(facLabel, Number(((revenueByFacility.get(facLabel) || 0) + converted).toFixed(2)));
      }
    }

    const revenueByMonth = months.map((month) => ({
      month,
      gross: Number((revenueByMonthMap[month] || 0).toFixed(2)),
    }));
    const grossTotal = Number(revenueByMonth.reduce((s, x) => s + x.gross, 0).toFixed(2));
    const maintenanceTotal = Number((grossTotal * 0.2).toFixed(2));
    const netTotal = Number((grossTotal - maintenanceTotal).toFixed(2));

    // =========================================================================
    // TAB 3: USERS
    // =========================================================================
    const byRole = { students: 0, staff: 0, external: 0, coaches: 0 };
    const regsByMonthMap = Object.fromEntries(months.map((m) => [m, 0]));
    let newRegistrations = 0;
    let bannedUsers = 0;

    for (const u of allUsers) {
      if (u.role === 'STUDENT') byRole.students += 1;
      else if (u.role === 'STAFF') byRole.staff += 1;
      else if (u.role === 'EXTERNAL_GUEST') byRole.external += 1;
      else if (u.role === 'COACH') byRole.coaches += 1;

      if ((u.bannedUntil && new Date(u.bannedUntil) > now) || Number(u.cancellationCount || 0) >= 5) {
        bannedUsers += 1;
      }

      const created = new Date(u.createdAt);
      if (created >= fromDate && created <= toDate) {
        newRegistrations += 1;
        const mKey = toMonthKey(toIsoDateUTC(created));
        if (regsByMonthMap[mKey] !== undefined) {
          regsByMonthMap[mKey] += 1;
        }
      }
    }

    // =========================================================================
    // TAB 4: ACTIVITIES (Programs, Events, Tournaments, Offers)
    // =========================================================================
    let programTotalRegistrations = 0;
    let programActiveParticipants = 0;
    let completedPrograms = 0;

    for (const p of allPrograms) {
      const pEnd = String(p.endDate || '').slice(0, 10);
      if (pEnd && pEnd < todayStr && pEnd >= fromStr && pEnd <= toStr) {
        completedPrograms += 1;
      }
      for (const enr of (p.enrollments || [])) {
        const enrDate = new Date(enr.enrolledAt);
        const inPeriod = enrDate >= fromDate && enrDate <= toDate;
        if (inPeriod) {
          programTotalRegistrations += 1;
          if (enr.userId) activeUserIds.add(Number(enr.userId));
        }
        if (enr.status === 'ACTIVE' && (inPeriod || (p.startDate <= toStr && pEnd >= fromStr))) {
          programActiveParticipants += 1;
        }
      }
    }

    let eventTotalRegistrations = 0;
    let eventCapacitySum = 0;
    let eventRegisteredSum = 0;

    let tournamentTotalRegistrations = 0;
    let tournamentActiveCount = 0;
    let tournamentCapacitySum = 0;
    let tournamentRegisteredSum = 0;

    for (const ev of allEvents) {
      const isTourn =
        String(ev.category || '').toUpperCase().includes('TOURNAMENT') ||
        String(ev.categoryLabel || '').toUpperCase().includes('TOURNAMENT');

      const evStart = String(ev.date || '').slice(0, 10);
      const evEnd = String(ev.endDate || ev.date || '').slice(0, 10);
      const overlapsPeriod = evStart <= toStr && evEnd >= fromStr;
      const activeRegs = (ev.registrations || []).filter((r) => r.status === 'REGISTERED');
      const regsInPeriod = activeRegs.filter((r) => {
        const d = new Date(r.createdAt);
        return d >= fromDate && d <= toDate;
      });
      regsInPeriod.forEach((r) => {
        if (r.userId) activeUserIds.add(Number(r.userId));
      });

      if (isTourn) {
        tournamentTotalRegistrations += regsInPeriod.length;
        if (ev.status === 'OPEN' && evEnd >= todayStr) {
          tournamentActiveCount += 1;
        }
        if (overlapsPeriod || regsInPeriod.length > 0) {
          tournamentCapacitySum += Number(ev.capacity || 0);
          tournamentRegisteredSum += activeRegs.length;
        }
      } else {
        eventTotalRegistrations += regsInPeriod.length;
        if (overlapsPeriod || regsInPeriod.length > 0) {
          eventCapacitySum += Number(ev.capacity || 0);
          eventRegisteredSum += activeRegs.length;
        }
      }
    }

    const eventFillRate = eventCapacitySum > 0
      ? Math.min(100, Math.round((eventRegisteredSum / eventCapacitySum) * 100))
      : 0;
    const tournamentFillRate = tournamentCapacitySum > 0
      ? Math.min(100, Math.round((tournamentRegisteredSum / tournamentCapacitySum) * 100))
      : 0;

    const offersClaimed = allRedemptions.length;
    const offersRedeemed = allRedemptions.filter(
      (r) => Boolean(r.isUsed) || (r.rewardItem && r.rewardItem.rewardType !== 'DISCOUNT_CODE')
    ).length;
    const offersPointsSpent = allRedemptions.reduce((sum, r) => sum + Number(r.pointsSpent || 0), 0);

    const topBookers = Array.from(bookerCounts.values())
      .sort((a, b) => b.bookingsCount - a.bookingsCount)
      .slice(0, 5);

    res.status(200).json({
      campus: selectedCampus,
      currency: reportCurrency,
      eurToEgpRate: EUR_TO_EGP_RATE,
      from: fromStr,
      to: toStr,
      bookings: {
        total: totalBookings,
        byMonth: months.map((month) => ({ month, count: bookingsByMonthMap[month] || 0 })),
        status: {
          completed: completedCount,
          active: activeCount,
          cancelled: cancelledCount,
        },
        topFacilities,
        peakHours,
        list: periodBookingList,
      },
      revenue: {
        currency: reportCurrency,
        byMonth: revenueByMonth,
        gross: grossTotal,
        maintenance: maintenanceTotal,
        net: netTotal,
        byPaymentMethod: revenueByPaymentMethod,
        byActivity: revenueByActivity,
        byFacility: Array.from(revenueByFacility.entries())
          .map(([name, revenue]) => ({ name, revenue }))
          .sort((a, b) => b.revenue - a.revenue),
      },
      users: {
        byRole,
        registrations: newRegistrations,
        active: activeUserIds.size,
        banned: bannedUsers,
        cancelledBookings: cancelledCount,
        registrationsByMonth: months.map((month) => ({ month, count: regsByMonthMap[month] || 0 })),
        topBookers,
      },
      activities: {
        programs: {
          totalRegistrations: programTotalRegistrations,
          activeParticipants: programActiveParticipants,
          completed: completedPrograms,
        },
        events: {
          totalRegistrations: eventTotalRegistrations,
          fillRate: eventFillRate,
        },
        tournaments: {
          totalRegistrations: tournamentTotalRegistrations,
          active: tournamentActiveCount,
          fillRate: tournamentFillRate,
        },
        offers: {
          claimed: offersClaimed,
          redeemed: offersRedeemed,
          pointsSpent: offersPointsSpent,
        },
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to generate admin report', error: error.message });
  }
};

module.exports = {
  getAdminReports,
};
