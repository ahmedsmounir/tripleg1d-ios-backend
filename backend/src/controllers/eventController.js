const prisma = require('../config/db');
const {
  normalizeCampus,
  currencyForCampus,
  toEGP,
  validateStrictPhone,
  maskPhone,
  parsePaymentMethod,
  validateAndResolveDiscount,
  markDiscountUsed,
} = require('../utils/campusHelpers');

const svgEventBanner = (bg1, bg2, label, subtitle) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420" viewBox="0 0 800 420">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="800" height="420" fill="url(#g)"/>
    <circle cx="680" cy="90" r="170" fill="rgba(255,255,255,0.08)"/>
    <circle cx="140" cy="350" r="130" fill="rgba(255,255,255,0.06)"/>
    <text x="48" y="290" fill="rgba(255,255,255,0.8)" font-family="Inter, system-ui, sans-serif" font-size="19" font-weight="600" letter-spacing="2">${subtitle}</text>
    <text x="48" y="340" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-size="36" font-weight="800">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const DEFAULT_EVENTS = [
  {
    title: 'GIU Open Padel Championship 2026',
    description: 'Double-elimination collegiate padel championship across GIU Padel Courts. Open to doubles pairs across all faculties with official referees.',
    category: 'TOURNAMENT',
    categoryLabel: 'Tennis & Padel Tournament',
    campus: 'GIU',
    venue: 'GIU Padel Court 1',
    date: '2026-11-28',
    endDate: '2026-11-28',
    startTime: '14:00',
    endTime: '19:00',
    capacity: 32,
    isFree: false,
    entryFee: 100.00,
    studentPrice: 100.00,
    staffPrice: 100.00,
    externalPrice: 200.00,
    prizePool: '10,000 EGP + Championship Cup',
    image: svgEventBanner('#7a1128', '#3e0713', 'PADEL OPEN 2026', 'GIU CAMPUS • TOURNAMENT'),
    organizer: 'GIU Athletics Council',
    status: 'OPEN',
  },
  {
    title: 'GUC vs GIU Inter-Campus Football Derby',
    description: 'Annual 11v11 floodlit varsity showdown between German University in Cairo and German International University.',
    category: 'MATCHDAY',
    categoryLabel: 'Matchday',
    campus: 'GUC',
    venue: 'GUC Main Football Pitch',
    date: '2026-12-04',
    endDate: '2026-12-04',
    startTime: '17:00',
    endTime: '20:30',
    capacity: 100,
    isFree: true,
    entryFee: 0.00,
    studentPrice: 0.00,
    staffPrice: 0.00,
    externalPrice: 0.00,
    prizePool: 'Chancellor Varsity Shield',
    image: svgEventBanner('#184e3b', '#0c291f', 'INTER-CAMPUS DERBY', 'GUC MAIN PITCH • MATCHDAY'),
    organizer: 'GUC & GIU Sports Union',
    status: 'OPEN',
  },
  {
    title: 'GIU 3x3 Sunset Basketball Showdown',
    description: 'Fast-paced FIBA 3x3 rules streetball tournament with live DJ, 3-point contest, and instant bracket tracking.',
    category: 'TOURNAMENT',
    categoryLabel: 'Basketball Tournament',
    campus: 'GIU',
    venue: 'GIU Main Sports Arena',
    date: '2026-12-11',
    endDate: '2026-12-11',
    startTime: '16:00',
    endTime: '21:00',
    capacity: 48,
    isFree: false,
    entryFee: 75.00,
    studentPrice: 75.00,
    staffPrice: 75.00,
    externalPrice: 150.00,
    prizePool: '6,000 EGP + Gold Medals',
    image: svgEventBanner('#8c3d10', '#451d06', '3X3 BASKETBALL', 'GIU ARENA • SHOWDOWN'),
    organizer: 'GIU Student Athletics',
    status: 'OPEN',
  },
  {
    title: 'Berlin Campus Sports Science & Biomechanics Showcase',
    description: 'Interactive workshop and athlete testing showcase covering wearable telemetry, sprint diagnostics, and recovery protocols.',
    category: 'WORKSHOP',
    categoryLabel: 'Workshop',
    campus: 'BERLIN',
    currency: 'EUR',
    venue: 'Berlin Campus Innovation Hall',
    date: '2026-12-16',
    endDate: '2026-12-16',
    startTime: '15:00',
    endTime: '18:00',
    capacity: 50,
    isFree: true,
    entryFee: 0.00,
    studentPrice: 0.00,
    staffPrice: 0.00,
    externalPrice: 0.00,
    prizePool: 'Pro Athlete Assessment + Certificate',
    image: svgEventBanner('#2c3e6b', '#141e36', 'SPORTS TECH LAB', 'GIU BERLIN • INNOVATION HALL'),
    organizer: 'GIU Berlin Innovation Hub',
    status: 'OPEN',
  },
];

const ensureDefaultEventsSeeded = async () => {
  const count = await prisma.campusEvent.count();
  if (count === 0) {
    await prisma.campusEvent.createMany({ data: DEFAULT_EVENTS });
  }
};

// Resolve logged-in user ID & role
const resolveRequester = async (req) => {
  const uid = Number(req.user?.id || req.query?.userId || req.body?.userId || 0);
  const queryRole = req.user?.role || req.query?.role || req.body?.role || null;
  if (!uid) {
    return { id: null, role: queryRole ? String(queryRole).toUpperCase() : null };
  }
  if (req.user?.role && Number(req.user?.id) === uid) {
    return { id: uid, role: String(req.user.role).toUpperCase() };
  }
  const u = await prisma.user.findUnique({
    where: { id: uid },
    select: { id: true, role: true },
  });
  return {
    id: u?.id || uid,
    role: u?.role ? String(u.role).toUpperCase() : (queryRole ? String(queryRole).toUpperCase() : null),
  };
};

const isEventCompleted = (ev, now = new Date()) => {
  const endDateStr = String(ev.endDate || ev.date || '').slice(0, 10);
  const endTimeStr = String(ev.endTime || '23:59').trim();
  const end = new Date(`${endDateStr}T${endTimeStr}`);
  return !Number.isNaN(end.getTime()) && end < now;
};

const formatEvent = (ev, currentUserId = null, currentUserRole = null, paidRevenueMap = null) => {
  const activeRegs = (ev.registrations || []).filter((r) => r.status === 'REGISTERED');
  const myReg = currentUserId
    ? activeRegs.find((r) => Number(r.userId) === Number(currentUserId))
    : null;

  const isTournament =
    String(ev.category || '').toUpperCase().includes('TOURNAMENT') ||
    String(ev.categoryLabel || '').toUpperCase().includes('TOURNAMENT');

  const studentPriceVal = ev.studentPrice != null
    ? Number(ev.studentPrice)
    : Number(ev.entryFee || 0);
  const staffPriceVal = ev.staffPrice != null
    ? Number(ev.staffPrice)
    : studentPriceVal;
  const externalPriceVal = ev.externalPrice != null
    ? Number(ev.externalPrice)
    : studentPriceVal;

  const isFreeVal = Boolean(ev.isFree) || (studentPriceVal === 0 && externalPriceVal === 0);
  const isExternalRole = String(currentUserRole || '').toUpperCase() === 'EXTERNAL_GUEST';
  const effectiveEntryFee = isFreeVal ? 0 : (isExternalRole ? externalPriceVal : studentPriceVal);
  const currency = ev.currency || currencyForCampus(ev.campus);

  const completed = isEventCompleted(ev) || String(ev.status || '').toUpperCase() === 'COMPLETED';
  const revStats = paidRevenueMap ? paidRevenueMap.get(Number(ev.id)) : null;
  const revenueNative = revStats ? Number(revStats.native.toFixed(2)) : 0;
  const revenueEGP = revStats ? Number(revStats.egp.toFixed(2)) : 0;

  return {
    id: ev.id,
    title: ev.title,
    description: ev.description,
    category: isTournament ? 'TOURNAMENT' : ev.category,
    categoryLabel: ev.categoryLabel,
    kind: isTournament ? 'TOURNAMENT' : 'EVENT',
    type: isTournament ? 'TOURNAMENT' : 'EVENT',
    eventType: isTournament ? 'TOURNAMENT' : 'EVENT',
    isTournament,
    campus: ev.campus,
    currency,
    venue: ev.venue,
    date: ev.date,
    startDate: ev.date,
    endDate: ev.endDate || ev.date,
    startTime: ev.startTime,
    endTime: ev.endTime,
    capacity: ev.capacity,
    registeredCount: activeRegs.length,
    spotsLeft: Math.max(0, ev.capacity - activeRegs.length),
    isFree: isFreeVal,
    entryFee: effectiveEntryFee,
    studentPrice: isFreeVal ? 0 : studentPriceVal,
    staffPrice: isFreeVal ? 0 : staffPriceVal,
    externalPrice: isFreeVal ? 0 : externalPriceVal,
    studentCost: isFreeVal ? 0 : studentPriceVal,
    externalCost: isFreeVal ? 0 : externalPriceVal,
    revenue: revenueNative,
    revenueEGP,
    prizePool: ev.prizePool || '',
    image: ev.image || svgEventBanner('#7a1128', '#3e0713', ev.title.slice(0, 20).toUpperCase(), `${ev.campus} • ${ev.categoryLabel}`),
    organizer: ev.organizer,
    status: ev.status,
    lifecycleStatus: completed ? 'COMPLETED' : 'ACTIVE',
    isCompleted: completed,
    isRegistered: Boolean(myReg),
    teamName: myReg?.teamName || null,
    registrations: activeRegs.map((r) => ({
      id: r.id,
      userId: r.userId,
      teamName: r.teamName,
      status: r.status,
      createdAt: r.createdAt,
      user: r.user || null,
    })),
    createdAt: ev.createdAt,
  };
};

// Helper: Aggregate actual PAID event/tournament revenue from transactions_table (converts EUR -> EGP accurately)
const buildEventRevenueMap = async (events) => {
  const map = new Map();
  if (!events || events.length === 0) return map;

  const eventById = new Map(events.map((e) => [Number(e.id), e]));
  const paidEventTxs = await prisma.transaction.findMany({
    where: {
      paymentStatus: { in: ['PAID', 'COMPLETED'] },
      OR: [
        { transactionType: 'EVENT' },
        { eventId: { not: null } },
        { transactionRef: { startsWith: 'EVENT-' } },
      ],
    },
  });

  for (const tx of paidEventTxs) {
    let eid = tx.eventId ? Number(tx.eventId) : null;
    if (!eid && tx.transactionRef) {
      const m = /^EVENT-(\d+)-/i.exec(tx.transactionRef);
      if (m) eid = Number(m[1]);
    }
    if (!eid || !eventById.has(eid)) continue;
    const ev = eventById.get(eid);
    const txCurrency = tx.currency || ev.currency || currencyForCampus(ev.campus);
    const amt = Number(tx.amount || 0);
    if (amt <= 0) continue;

    const prev = map.get(eid) || { native: 0, egp: 0 };
    prev.native += amt;
    prev.egp += toEGP(amt, txCurrency);
    map.set(eid, prev);
  }

  return map;
};

// GET /api/events (Supports filtering by campus, category, type/kind/isTournament, and status)
const getAllEvents = async (req, res) => {
  try {
    await ensureDefaultEventsSeeded();
    const requester = await resolveRequester(req);
    const { campus, category, type, kind, isTournament, status } = req.query;

    const where = {};
    if (campus && String(campus).toUpperCase() !== 'ALL') {
      where.campus = normalizeCampus(campus);
    }

    const typeFilter = String(type || kind || '').toUpperCase().trim();
    if (isTournament === 'true' || isTournament === true || typeFilter === 'TOURNAMENT') {
      where.category = 'TOURNAMENT';
    } else if (isTournament === 'false' || isTournament === false || typeFilter === 'EVENT') {
      where.category = { not: 'TOURNAMENT' };
    } else if (category && String(category).toUpperCase() !== 'ALL') {
      const catUpper = String(category).toUpperCase().trim();
      if (catUpper === 'EVENT') {
        where.category = { not: 'TOURNAMENT' };
      } else {
        where.category = catUpper;
      }
    }

    const events = await prisma.campusEvent.findMany({
      where,
      include: {
        registrations: {
          include: { user: { select: { id: true, fullName: true, email: true, phone: true, role: true } } },
        },
      },
      orderBy: { date: 'asc' },
    });

    const paidRevenueMap = await buildEventRevenueMap(events);
    let data = events.map((ev) => formatEvent(ev, requester.id, requester.role, paidRevenueMap));

    if (status && String(status).toUpperCase() !== 'ALL') {
      const statusUpper = String(status).toUpperCase().trim();
      if (statusUpper === 'COMPLETED') {
        data = data.filter((ev) => ev.isCompleted);
      } else if (statusUpper === 'ACTIVE' || statusUpper === 'OPEN') {
        data = data.filter((ev) => !ev.isCompleted && ev.status !== 'CLOSED' && ev.status !== 'CANCELLED');
      } else {
        data = data.filter((ev) => String(ev.status).toUpperCase() === statusUpper);
      }
    }

    res.status(200).json({
      message: 'Campus events fetched successfully',
      count: data.length,
      data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch events', error: error.message });
  }
};

// GET /api/events/:eventId
const getEventById = async (req, res) => {
  try {
    await ensureDefaultEventsSeeded();
    const eventId = parseInt(req.params.eventId, 10);
    if (isNaN(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const requester = await resolveRequester(req);
    const ev = await prisma.campusEvent.findUnique({
      where: { id: eventId },
      include: {
        registrations: {
          include: { user: { select: { id: true, fullName: true, email: true, phone: true, role: true } } },
        },
      },
    });

    if (!ev) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    const paidRevenueMap = await buildEventRevenueMap([ev]);
    const formatted = formatEvent(ev, requester.id, requester.role, paidRevenueMap);
    res.status(200).json({
      message: 'Event fetched successfully',
      data: formatted,
      event: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch event', error: error.message });
  }
};

// POST /api/events (Admin creates a new Event or Tournament with dual pricing)
const createEvent = async (req, res) => {
  try {
    const {
      title,
      description,
      category,
      categoryLabel,
      kind,
      type,
      isTournament,
      sport,
      campus = 'GIU',
      venue = 'Panorama',
      date,
      startDate,
      endDate,
      startTime = '14:00',
      endTime = '18:00',
      capacity = 32,
      isFree,
      entryFee,
      studentPrice,
      studentCost,
      staffPrice,
      externalPrice,
      externalCost,
      guestPrice,
      prizePool = '',
      image,
      organizer = 'GIU Athletics Office',
      status = 'OPEN',
    } = req.body;

    const resolvedDate = date || startDate;
    if (!title || !description || !resolvedDate) {
      return res.status(400).json({ message: 'Title, description, and start date are required.' });
    }

    const cleanStartDate = String(resolvedDate).slice(0, 10);
    const cleanEndDate = endDate ? String(endDate).slice(0, 10) : cleanStartDate;
    if (cleanEndDate < cleanStartDate) {
      return res.status(400).json({ message: 'The end date must be on or after the start date.' });
    }

    const tournamentFlag =
      Boolean(isTournament) ||
      String(kind || type || category || '').toUpperCase() === 'TOURNAMENT';

    const resolvedCategory = tournamentFlag
      ? 'TOURNAMENT'
      : String(category || 'SHOWCASE').toUpperCase();

    const resolvedCategoryLabel = categoryLabel
      ? String(categoryLabel).trim()
      : tournamentFlag
        ? (sport ? `${sport} Tournament` : 'Tournament')
        : String(category || 'Event');

    const rawStudent = studentPrice ?? studentCost ?? staffPrice ?? entryFee ?? 0;
    const rawExternal = externalPrice ?? externalCost ?? guestPrice ?? entryFee ?? rawStudent;

    const isFreeBool = isFree !== undefined
      ? Boolean(isFree)
      : (Number(rawStudent) === 0 && Number(rawExternal) === 0);

    const studentPriceNum = isFreeBool ? 0 : Math.max(0, Number(rawStudent || 0));
    const staffPriceNum = isFreeBool ? 0 : Math.max(0, Number(staffPrice ?? studentPriceNum));
    const externalPriceNum = isFreeBool ? 0 : Math.max(0, Number(rawExternal || 0));

    const normalizedCampus = normalizeCampus(campus);
    const resolvedCurrency = currencyForCampus(normalizedCampus);

    const created = await prisma.campusEvent.create({
      data: {
        title: String(title).trim(),
        description: String(description).trim(),
        category: resolvedCategory,
        categoryLabel: resolvedCategoryLabel,
        campus: normalizedCampus,
        currency: resolvedCurrency,
        venue: String(venue || 'Campus Venue').trim(),
        date: cleanStartDate,
        endDate: cleanEndDate,
        startTime: String(startTime),
        endTime: String(endTime),
        capacity: Number(capacity || 32),
        isFree: isFreeBool,
        entryFee: studentPriceNum,
        studentPrice: studentPriceNum,
        staffPrice: staffPriceNum,
        externalPrice: externalPriceNum,
        prizePool: prizePool ? String(prizePool).trim() : null,
        image: image || svgEventBanner('#7a1128', '#3e0713', String(title).slice(0, 20).toUpperCase(), `${normalizedCampus} • ${resolvedCategoryLabel}`),
        organizer: String(organizer || 'GIU Athletics Office').trim(),
        status: String(status || 'OPEN').toUpperCase(),
      },
      include: { registrations: true },
    });

    const formatted = formatEvent(created, req.user?.id, req.user?.role);
    res.status(201).json({
      message: `${tournamentFlag ? 'Tournament' : 'Campus event'} created successfully!`,
      data: formatted,
      event: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to create event', error: error.message });
  }
};

// PATCH / PUT /api/events/:eventId (Admin edits an Event or Tournament)
const updateEvent = async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId, 10);
    if (isNaN(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const existing = await prisma.campusEvent.findUnique({ where: { id: eventId } });
    if (!existing) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    const {
      title,
      description,
      category,
      categoryLabel,
      kind,
      type,
      isTournament,
      campus,
      venue,
      date,
      startDate,
      endDate,
      startTime,
      endTime,
      capacity,
      isFree,
      entryFee,
      studentPrice,
      studentCost,
      staffPrice,
      externalPrice,
      externalCost,
      prizePool,
      image,
      organizer,
      status,
    } = req.body;

    const data = {};
    if (title !== undefined && String(title).trim()) data.title = String(title).trim();
    if (description !== undefined && String(description).trim()) data.description = String(description).trim();

    if (isTournament !== undefined || kind !== undefined || type !== undefined || category !== undefined) {
      const tournamentFlag =
        isTournament === true ||
        String(kind || type || category || '').toUpperCase() === 'TOURNAMENT';
      if (tournamentFlag) {
        data.category = 'TOURNAMENT';
      } else if (category) {
        data.category = String(category).toUpperCase();
      }
    }
    if (categoryLabel !== undefined) data.categoryLabel = String(categoryLabel).trim();
    if (campus !== undefined) {
      const nextCampus = normalizeCampus(campus);
      data.campus = nextCampus;
      data.currency = currencyForCampus(nextCampus);
    }
    if (venue !== undefined) data.venue = String(venue).trim();
    if (date !== undefined || startDate !== undefined) {
      data.date = String(date || startDate).slice(0, 10);
    }
    if (endDate !== undefined) {
      data.endDate = endDate ? String(endDate).slice(0, 10) : data.date || existing.date;
    }
    if (startTime !== undefined) data.startTime = String(startTime);
    if (endTime !== undefined) data.endTime = String(endTime);
    if (capacity !== undefined) data.capacity = Number(capacity);

    if (isFree !== undefined) {
      data.isFree = Boolean(isFree);
      if (data.isFree) {
        data.entryFee = 0;
        data.studentPrice = 0;
        data.staffPrice = 0;
        data.externalPrice = 0;
      }
    }

    if (!data.isFree) {
      const nextStudent = studentPrice ?? studentCost ?? entryFee;
      if (nextStudent !== undefined) {
        const sp = Math.max(0, Number(nextStudent));
        data.studentPrice = sp;
        data.entryFee = sp;
        if (staffPrice === undefined) data.staffPrice = sp;
      }
      if (staffPrice !== undefined) {
        data.staffPrice = Math.max(0, Number(staffPrice));
      }
      const nextExternal = externalPrice ?? externalCost;
      if (nextExternal !== undefined) {
        data.externalPrice = Math.max(0, Number(nextExternal));
      }
    }

    if (prizePool !== undefined) data.prizePool = prizePool ? String(prizePool).trim() : null;
    if (image !== undefined && image) data.image = String(image);
    if (organizer !== undefined) data.organizer = String(organizer).trim();
    if (status !== undefined) data.status = String(status).toUpperCase();

    const updated = await prisma.campusEvent.update({
      where: { id: eventId },
      data,
      include: { registrations: true },
    });

    const formatted = formatEvent(updated, req.user?.id, req.user?.role);
    res.status(200).json({
      message: `"${updated.title}" updated successfully.`,
      data: formatted,
      event: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update event', error: error.message });
  }
};

// PATCH /api/events/:eventId/status (Toggle status OPEN / CLOSED / COMPLETED / CANCELLED)
const updateEventStatus = async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId, 10);
    if (isNaN(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const existing = await prisma.campusEvent.findUnique({ where: { id: eventId } });
    if (!existing) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    const rawNext = req.body?.status;
    const nextStatus = rawNext
      ? String(rawNext).toUpperCase()
      : (existing.status === 'OPEN' ? 'COMPLETED' : 'OPEN');

    const updated = await prisma.campusEvent.update({
      where: { id: eventId },
      data: { status: nextStatus },
      include: { registrations: true },
    });

    const formatted = formatEvent(updated, req.user?.id, req.user?.role);
    res.status(200).json({
      message: `Event status updated to ${nextStatus}.`,
      data: formatted,
      event: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update event status', error: error.message });
  }
};

// POST /api/events/:eventId/register
const registerForEvent = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    const eventId = parseInt(req.params.eventId, 10);
    const { teamName } = req.body || {};

    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to register for this event.' });
    }

    const [user, event] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.campusEvent.findUnique({
        where: { id: eventId },
        include: { registrations: { where: { status: 'REGISTERED' } } },
      }),
    ]);

    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (!event || event.status !== 'OPEN') {
      return res.status(400).json({ message: 'This event is not open for registration.' });
    }

    const existing = await prisma.eventRegistration.findUnique({
      where: { userId_eventId: { userId, eventId } },
    });

    if (existing && existing.status === 'REGISTERED') {
      return res.status(400).json({ message: 'You are already registered for this event.' });
    }

    if (event.registrations.length >= event.capacity) {
      return res.status(400).json({ message: 'This event has reached full capacity.' });
    }

    // Role-based event/tournament fee calculation
    const isGuest = user.role === 'EXTERNAL_GUEST';
    const studentFee = event.studentPrice != null ? Number(event.studentPrice) : Number(event.entryFee || 0);
    const externalFee = event.externalPrice != null ? Number(event.externalPrice) : studentFee;
    const subtotal = event.isFree ? 0 : (isGuest ? externalFee : studentFee);
    const currency = event.currency || currencyForCampus(event.campus);

    // Universal One-Time Promo Code Validation across ALL payment methods (enforces appliesTo: EVENT or TOURNAMENT)
    const isTournamentEvent =
      String(event.category || '').toUpperCase().includes('TOURNAMENT') ||
      String(event.categoryLabel || '').toUpperCase().includes('TOURNAMENT');
    const checkoutType = isTournamentEvent ? 'TOURNAMENT' : 'EVENT';
    const submittedCode = req.body?.discountCode || req.body?.promoCode || null;
    const discountInfo = subtotal > 0
      ? await validateAndResolveDiscount(prisma, { user, rawCode: submittedCode, subtotal, checkoutType })
      : { applied: false, code: null, discountPercent: 0, discountAmount: 0, finalTotal: 0 };

    if (discountInfo.error) {
      return res.status(discountInfo.status || 400).json({ message: discountInfo.error });
    }

    const fee = discountInfo.finalTotal;

    // 4 Payment Methods: WALLET (UNIVERSITY_CREDIT), VISA CARD (CARD), MOBILE_WALLET, or CASH
    const rawMethodInput = req.body?.paymentMethod || req.body?.paymentGateway || teamName || '';
    const paymentMethod = fee === 0
      ? 'FREE_VISIT'
      : parsePaymentMethod(rawMethodInput, user.role);

    let txStatus = 'PAID';
    let maskedMobilePhone = null;

    if (paymentMethod === 'MOBILE_WALLET' && fee > 0) {
      const rawMobile =
        req.body?.mobileWalletPhone ??
        req.body?.walletPhone ??
        req.body?.mobileNumber ??
        req.body?.phone ??
        req.body?.details?.phone ??
        req.body?.details?.mobile ??
        '';
      const phoneCheck = validateStrictPhone(rawMobile, 'Mobile wallet phone number');
      if (phoneCheck.error) {
        return res.status(400).json({ message: phoneCheck.error });
      }
      maskedMobilePhone = maskPhone(phoneCheck.phone);
      txStatus = 'PAID';
    } else if (paymentMethod === 'CASH') {
      txStatus = 'PENDING';
    } else if (paymentMethod === 'UNIVERSITY_CREDIT' && fee > 0) {
      if (Number(user.universityCredit) < fee) {
        return res.status(400).json({
          message: `Insufficient Wallet Balance for entry fee (${fee.toFixed(2)} ${currency}). Available: ${Number(user.universityCredit).toFixed(2)} ${currency}.`,
        });
      }
    }

    const maintenanceFundCut = Number((fee * 0.20).toFixed(2));
    const netFacilityRevenue = Number((fee - maintenanceFundCut).toFixed(2));

    // Ignore payment gateway tokens if passed in the teamName parameter
    const cleanTeamName =
      teamName && !['UNIVERSITY_CREDIT', 'WALLET', 'CARD', 'VISA', 'PAYMOB_CARD', 'PAYMOB', 'STRIPE', 'MOBILE_WALLET', 'MOBILE', 'INSTAPAY', 'CASH', 'FREE_VISIT'].includes(String(teamName).toUpperCase())
        ? String(teamName).trim()
        : null;

    const result = await prisma.$transaction(async (tx) => {
      const clearUserCode =
        discountInfo.applied &&
        user.discountCode &&
        String(user.discountCode).trim().toUpperCase() === discountInfo.code;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          ...(paymentMethod === 'UNIVERSITY_CREDIT' && fee > 0
            ? { universityCredit: { decrement: fee } }
            : {}),
          ...(clearUserCode ? { discountCode: null } : {}),
          bonusPoints: { increment: 25 },
        },
      });

      await markDiscountUsed(tx, { userId, discountInfo });

      if (fee > 0 || discountInfo.applied) {
        await tx.transaction.create({
          data: {
            userId,
            bookingId: null,
            eventId,
            campus: event.campus,
            currency,
            transactionType: 'EVENT',
            amount: fee,
            discountCode: discountInfo.applied ? discountInfo.code : null,
            discountAmount: discountInfo.discountAmount || 0,
            maintenanceFundCut,
            netFacilityRevenue,
            paymentMethod,
            paymentMethodType: paymentMethod,
            mobileWalletPhone: maskedMobilePhone,
            paymentStatus: txStatus,
            transactionRef: `EVENT-${eventId}-${paymentMethod}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            description: maskedMobilePhone
              ? `Event Registration (Mobile Wallet ${maskedMobilePhone}): ${event.title}`
              : `Event Registration (${paymentMethod}): ${event.title}`,
          },
        });
      }

      const registration = existing
        ? await tx.eventRegistration.update({
          where: { id: existing.id },
          data: { status: 'REGISTERED', teamName: cleanTeamName },
        })
        : await tx.eventRegistration.create({
          data: {
            userId,
            eventId,
            teamName: cleanTeamName,
            status: 'REGISTERED',
          },
        });

      return { registration, updatedUser };
    });

    res.status(201).json({
      message: `Registered for ${event.title}! +25 reward points earned.`,
      amountCharged: fee,
      currency,
      discountApplied: discountInfo.applied ? {
        code: discountInfo.code,
        discountPercent: discountInfo.discountPercent,
        discountAmount: discountInfo.discountAmount,
      } : null,
      registration: result.registration,
      user: {
        id: result.updatedUser.id,
        universityCredit: Number(result.updatedUser.universityCredit),
        bonusPoints: result.updatedUser.bonusPoints,
        discountCode: result.updatedUser.discountCode,
        currency: currencyForCampus(result.updatedUser.campus),
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Event registration failed', error: error.message });
  }
};

// DELETE /api/events/:eventId/register
const unregisterFromEvent = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId || req.query?.userId);
    const eventId = parseInt(req.params.eventId, 10);

    const existing = await prisma.eventRegistration.findUnique({
      where: { userId_eventId: { userId, eventId } },
      include: { event: true },
    });

    if (!existing || existing.status !== 'REGISTERED') {
      return res.status(404).json({ message: 'Active event registration not found.' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    const currency = existing.event.currency || currencyForCampus(existing.event.campus);

    // Find actual transaction paid by this user for this event to refund accurately (handles discounts, external prices, Mobile Wallet, Card, Wallet, Cash)
    const eventTx = await prisma.transaction.findFirst({
      where: {
        userId,
        OR: [
          { eventId },
          { transactionRef: { startsWith: `EVENT-${eventId}-` } },
        ],
        paymentStatus: { in: ['PAID', 'COMPLETED', 'PENDING'] },
      },
      orderBy: { createdAt: 'desc' },
    });

    const isCash = eventTx ? String(eventTx.paymentMethod || '').toUpperCase().includes('CASH') : false;
    const isPaidNonCash = eventTx && !isCash && ['PAID', 'COMPLETED'].includes(eventTx.paymentStatus);
    const fallbackFee = existing.event.isFree
      ? 0
      : Number((user?.role === 'EXTERNAL_GUEST' ? existing.event.externalPrice : existing.event.studentPrice) ?? existing.event.entryFee ?? 0);
    const refund = isPaidNonCash ? Number(eventTx.amount || 0) : (!eventTx && !isCash ? fallbackFee : 0);

    const updatedUser = await prisma.$transaction(async (tx) => {
      await tx.eventRegistration.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED' },
      });

      if (eventTx) {
        await tx.transaction.update({
          where: { id: eventTx.id },
          data: {
            amount: 0,
            maintenanceFundCut: 0,
            netFacilityRevenue: 0,
            paymentStatus: isCash ? 'CANCELLED' : 'REFUNDED',
          },
        });
      }

      if (refund > 0) {
        return tx.user.update({
          where: { id: userId },
          data: { universityCredit: { increment: refund } },
        });
      }
      return user;
    });

    res.status(200).json({
      message: refund > 0
        ? `Cancelled registration for ${existing.event.title}. ${refund.toFixed(2)} ${currency} refunded.`
        : `Cancelled registration for ${existing.event.title}.`,
      currency,
      refundAmount: refund,
      user: updatedUser ? {
        universityCredit: Number(updatedUser.universityCredit),
        currency: currencyForCampus(updatedUser.campus),
      } : null,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to cancel registration', error: error.message });
  }
};

// DELETE /api/events/:eventId (Safely deletes dependent EventRegistration records first in a transaction)
const deleteEvent = async (req, res) => {
  try {
    const eventId = parseInt(req.params.eventId, 10);
    if (isNaN(eventId)) {
      return res.status(400).json({ message: 'Invalid event ID.' });
    }

    const existing = await prisma.campusEvent.findUnique({ where: { id: eventId } });
    if (!existing) {
      return res.status(404).json({ message: 'Event not found.' });
    }

    await prisma.$transaction(async (tx) => {
      await tx.eventRegistration.deleteMany({
        where: { eventId },
      });
      await tx.campusEvent.delete({
        where: { id: eventId },
      });
    });

    res.status(200).json({
      message: `"${existing.title}" deleted successfully.`,
      deletedId: eventId,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete event', error: error.message });
  }
};

module.exports = {
  getAllEvents,
  getEventById,
  createEvent,
  updateEvent,
  updateEventStatus,
  registerForEvent,
  unregisterFromEvent,
  deleteEvent,
};