const prisma = require('../config/db');
const {
  currencyForCampus,
  toEGP,
  validateStrictPhone,
  maskPhone,
  parsePaymentMethod,
  validateAndResolveDiscount,
  markDiscountUsed,
} = require('../utils/campusHelpers');

// Helper: Generate crisp SVG Data URL banners for default seeded programs
const svgBanner = (bg1, bg2, label, subtitle) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420" viewBox="0 0 800 420">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="800" height="420" fill="url(#g)"/>
    <circle cx="700" cy="80" r="180" fill="rgba(255,255,255,0.08)"/>
    <circle cx="120" cy="360" r="140" fill="rgba(255,255,255,0.06)"/>
    <text x="48" y="290" fill="rgba(255,255,255,0.75)" font-family="Inter, system-ui, sans-serif" font-size="20" font-weight="600" letter-spacing="2">${subtitle}</text>
    <text x="48" y="340" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-size="38" font-weight="800">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const DEFAULT_PROGRAMS = [
  {
    coachId: null,
    coachName: 'Coach Karim Mansour',
    title: 'GIU Pro Padel Clinic & Matchplay',
    description: 'Master glass rebounds, bandeja technique, and tactical court positioning with GIU varsity padel coaches.',
    image: svgBanner('#7a1128', '#3c0814', 'PADEL PRO CLINIC', 'GIU ATHLETICS • COURT 1'),
    category: 'SPORT',
    categoryLabel: 'Sport facilities',
    sessions: 8,
    capacity: 16,
    startDate: '2026-11-20',
    endDate: '2026-12-18',
    daysPerWeek: 2,
    daysJson: JSON.stringify(['Mon', 'Wed']),
    startTime: '16:00',
    endTime: '17:30',
    university: 'GIU',
    where: 'PADDLE',
    whereLabel: 'Paddle court',
    floor: '',
    room: '',
    cost: 450.00,
    studentPrice: 450.00,
    externalCost: 650.00,
    externalPrice: 650.00,
  },
  {
    coachId: null,
    coachName: 'Coach Tarek El-Sayed',
    title: 'GUC Varsity Football Conditioning Camp',
    description: 'High-intensity tactical drills, sprint mechanics, and 11v11 evening scrimmages under floodlights.',
    image: svgBanner('#1d4d3c', '#0f2920', 'VARSITY FOOTBALL', 'GUC MAIN PITCH • CAIRO'),
    category: 'SPORT',
    categoryLabel: 'Sport facilities',
    sessions: 12,
    capacity: 24,
    startDate: '2026-11-22',
    endDate: '2026-12-29',
    daysPerWeek: 3,
    daysJson: JSON.stringify(['Sun', 'Tue', 'Thu']),
    startTime: '18:00',
    endTime: '20:00',
    university: 'GUC',
    where: 'FOOTBALL',
    whereLabel: 'Football court',
    floor: '',
    room: '',
    cost: 600.00,
    studentPrice: 600.00,
    externalCost: 850.00,
    externalPrice: 850.00,
  },
  {
    coachId: null,
    coachName: 'Coach Nouran Adel',
    title: 'GIU Strength, Core & Mobility Lab',
    description: 'Guided athletic strength training, injury prevention, and core stability circuits for student athletes.',
    image: svgBanner('#6b2d5c', '#35142d', 'STRENGTH & MOBILITY', 'GIU FITNESS STUDIO • B2'),
    category: 'SPORT',
    categoryLabel: 'Sport facilities',
    sessions: 10,
    capacity: 20,
    startDate: '2026-11-23',
    endDate: '2026-12-24',
    daysPerWeek: 2,
    daysJson: JSON.stringify(['Mon', 'Thu']),
    startTime: '14:00',
    endTime: '15:30',
    university: 'GIU',
    where: 'GYM',
    whereLabel: 'Gym court',
    floor: '2',
    room: 'B-204',
    cost: 350.00,
    studentPrice: 350.00,
    externalCost: 500.00,
    externalPrice: 500.00,
  },
  {
    coachId: null,
    coachName: 'Coach Lukas Weber',
    title: 'Berlin Campus Basketball Skills Academy',
    description: 'Shooting mechanics, pick-and-roll reads, and competitive 5v5 half-court sets at GIU Berlin Innovation Hall.',
    image: svgBanner('#8a3b12', '#471d07', 'BASKETBALL ACADEMY', 'GIU BERLIN • SPORTS HALL'),
    category: 'TABLE_TENNIS',
    categoryLabel: 'Table tennis area',
    sessions: 6,
    capacity: 18,
    startDate: '2026-11-25',
    endDate: '2026-12-16',
    daysPerWeek: 2,
    daysJson: JSON.stringify(['Wed', 'Fri']),
    startTime: '17:00',
    endTime: '18:30',
    university: 'BERLIN',
    currency: 'EUR',
    where: 'TABLE_TENNIS',
    whereLabel: 'Table tennis area',
    floor: '',
    room: '',
    cost: 400.00,
    studentPrice: 400.00,
    externalCost: 600.00,
    externalPrice: 600.00,
  },
];

const ensureDefaultProgramsSeeded = async () => {
  const count = await prisma.trainingProgram.count();
  if (count === 0) {
    await prisma.trainingProgram.createMany({ data: DEFAULT_PROGRAMS });
  }
};

// Normalize university / campus value (including ULM Research Center)
const normalizeUniversity = (val) => {
  if (!val) return 'GIU';
  const v = String(val).toUpperCase().trim();
  if (v.includes('ULM')) return 'ULM';
  if (v.includes('BERLIN') || v.includes('GERMANY')) return 'BERLIN';
  if (v.includes('GUC') || v.includes('CAIRO')) return 'GUC';
  if (v.includes('GIU') || v.includes('INTERNATIONAL')) return 'GIU';
  return v;
};

// Convert "HH:MM" time string to minutes since midnight
const toMinutes = (timeStr) => {
  const parts = String(timeStr || '00:00').trim().split(':');
  const h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;
  return h * 60 + m;
};

// Resolve logged-in user ID and role from JWT or query/body userId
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
    select: { id: true, role: true, fullName: true },
  });
  return {
    id: u?.id || uid,
    role: u?.role ? String(u.role).toUpperCase() : (queryRole ? String(queryRole).toUpperCase() : null),
    fullName: u?.fullName || null,
  };
};

const formatProgram = (p, currentUserId = null, currentUserRole = null) => {
  let days = [];
  try {
    days = JSON.parse(p.daysJson || '[]');
  } catch {
    days = [];
  }
  const activeEnrollments = (p.enrollments || []).filter((e) => e.status === 'ACTIVE');
  const isEnrolled = currentUserId
    ? activeEnrollments.some((e) => Number(e.userId) === Number(currentUserId))
    : false;

  const studentCostVal = Number(p.cost ?? p.studentPrice ?? 0);
  const externalCostVal = p.externalCost != null
    ? Number(p.externalCost)
    : (p.externalPrice != null ? Number(p.externalPrice) : studentCostVal);

  const isExternalGuest = String(currentUserRole || '').toUpperCase() === 'EXTERNAL_GUEST';
  const effectivePrice = isExternalGuest ? externalCostVal : studentCostVal;
  const normalizedUni = normalizeUniversity(p.university);
  const currency = p.currency || currencyForCampus(normalizedUni);

  return {
    id: p.id,
    coachId: p.coachId,
    coachName: p.coachName || p.coach?.fullName || 'Campus Coach',
    title: p.title,
    description: p.description,
    image: p.image || svgBanner('#7a1128', '#3c0814', p.title.slice(0, 20).toUpperCase(), `${p.university} • ${p.categoryLabel}`),
    category: p.category,
    categoryLabel: p.categoryLabel,
    sessions: p.sessions,
    capacity: p.capacity,
    enrolledCount: activeEnrollments.length,
    spotsLeft: Math.max(0, p.capacity - activeEnrollments.length),
    isEnrolled,
    startDate: p.startDate,
    endDate: p.endDate,
    daysPerWeek: p.daysPerWeek,
    days,
    startTime: p.startTime,
    endTime: p.endTime,
    university: normalizedUni,
    campus: normalizedUni,
    currency,
    where: p.where,
    whereLabel: p.whereLabel,
    floor: p.floor || '',
    room: p.room || '',
    // Effective price based on logged-in user's role (EXTERNAL_GUEST sees externalCost; Student/Staff/Coach/Admin sees studentCost)
    cost: effectivePrice,
    price: effectivePrice,
    effectivePrice,
    effectiveCost: effectivePrice,
    // Explicit dual price fields for Coach, Admin, and Student/External views
    studentCost: studentCostVal,
    studentPrice: studentCostVal,
    staffCost: studentCostVal,
    staffPrice: studentCostVal,
    externalCost: externalCostVal,
    externalPrice: externalCostVal,
    createdAt: p.createdAt,
    enrolledStudents: activeEnrollments.map((e) => ({
      id: e.user?.id ?? e.userId,
      enrollmentId: e.id,
      userId: e.userId,
      fullName: e.user?.fullName || 'Student',
      name: e.user?.fullName || 'Student',
      email: e.user?.email || '',
      phone: e.user?.phone || '',
      role: e.user?.role || 'STUDENT',
      universityId: e.user?.universityId || null,
      campus: e.user?.campus || p.university,
      paymentMethod: e.paymentMethod,
      amountPaid: Number(e.amountPaid || 0),
      enrolledAt: e.enrolledAt,
    })),
  };
};

// GET /api/programs (Public / Student / External Guest view of all training programs)
const getAllPrograms = async (req, res) => {
  try {
    await ensureDefaultProgramsSeeded();

    const requester = await resolveRequester(req);
    const { university, campus, category } = req.query;
    const where = { isActive: true };

    const uniFilter = university || campus;
    if (uniFilter && String(uniFilter).toUpperCase() !== 'ALL') {
      const normUni = normalizeUniversity(uniFilter);
      if (normUni === 'ULM') {
        where.OR = [
          { university: { contains: 'ULM' } },
          { category: { contains: 'ULM' } },
        ];
      } else {
        where.university = normUni;
      }
    }
    if (category && String(category).toUpperCase() !== 'ALL') {
      const catUpper = String(category).toUpperCase().trim();
      if (catUpper.includes('ULM')) {
        where.OR = [
          { university: { contains: 'ULM' } },
          { category: { contains: 'ULM' } },
          { categoryLabel: { contains: 'ULM' } },
        ];
      } else {
        where.category = catUpper;
      }
    }

    const programs = await prisma.trainingProgram.findMany({
      where,
      include: {
        coach: { select: { id: true, fullName: true, email: true } },
        enrollments: {
          include: {
            user: {
              select: { id: true, fullName: true, email: true, phone: true, role: true, universityId: true, campus: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = programs.map((p) => formatProgram(p, requester.id, requester.role));
    res.status(200).json({
      message: 'Training programs fetched successfully',
      count: data.length,
      data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load training programs', error: error.message });
  }
};

// GET /api/programs/:programId (Single program details with role-aware pricing)
const getProgramById = async (req, res) => {
  try {
    await ensureDefaultProgramsSeeded();
    const programId = parseInt(req.params.programId, 10);
    if (isNaN(programId)) {
      return res.status(400).json({ message: 'Invalid program ID.' });
    }

    const requester = await resolveRequester(req);
    const program = await prisma.trainingProgram.findUnique({
      where: { id: programId },
      include: {
        coach: { select: { id: true, fullName: true, email: true } },
        enrollments: {
          include: {
            user: {
              select: { id: true, fullName: true, email: true, phone: true, role: true, universityId: true, campus: true },
            },
          },
        },
      },
    });

    if (!program || !program.isActive) {
      return res.status(404).json({ message: 'Training program not found.' });
    }

    const formatted = formatProgram(program, requester.id, requester.role);
    res.status(200).json({
      message: 'Training program fetched successfully',
      data: formatted,
      program: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load training program', error: error.message });
  }
};

// GET /api/programs/coach (Coach dashboard: programs posted by this coach + seeded campus programs)
const getCoachPrograms = async (req, res) => {
  try {
    await ensureDefaultProgramsSeeded();

    const requester = await resolveRequester(req);
    const userId = Number(requester.id || 0);
    const where = userId
      ? { isActive: true, OR: [{ coachId: userId }, { coachId: null }] }
      : { isActive: true };

    const programs = await prisma.trainingProgram.findMany({
      where,
      include: {
        coach: { select: { id: true, fullName: true, email: true } },
        enrollments: {
          include: {
            user: {
              select: { id: true, fullName: true, email: true, phone: true, role: true, universityId: true, campus: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = programs.map((p) => formatProgram(p, userId, requester.role || 'COACH'));
    res.status(200).json({
      message: 'Coach programs fetched successfully',
      count: data.length,
      data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load coach programs', error: error.message });
  }
};

// GET /api/programs/:programId/students (Enrolled students list for Coach & Admin only)
const getProgramStudents = async (req, res) => {
  try {
    const programId = parseInt(req.params.programId, 10);
    if (isNaN(programId)) {
      return res.status(400).json({ message: 'Invalid program ID.' });
    }

    const requester = await resolveRequester(req);
    if (!requester.id || !requester.role) {
      return res.status(401).json({ message: 'Authentication required to view enrolled students.' });
    }

    // Access Control: Block regular end-users (STUDENT, STAFF, EXTERNAL_GUEST) with 403 Forbidden
    if (['STUDENT', 'STAFF', 'EXTERNAL_GUEST'].includes(requester.role) || !['ADMIN', 'COACH'].includes(requester.role)) {
      return res.status(403).json({
        message: 'Forbidden: Only administrators and the program coach can view the enrolled students list.',
      });
    }

    const program = await prisma.trainingProgram.findUnique({
      where: { id: programId },
      include: {
        coach: { select: { id: true, fullName: true, email: true } },
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                email: true,
                phone: true,
                role: true,
                universityId: true,
                faculty: true,
                campus: true,
              },
            },
          },
          orderBy: { enrolledAt: 'desc' },
        },
      },
    });

    if (!program) {
      return res.status(404).json({ message: 'Training program not found.' });
    }

    // If requester is a COACH, verify they own this program (or it is a shared/seeded campus program with coachId === null)
    if (requester.role === 'COACH' && program.coachId !== null && Number(program.coachId) !== Number(requester.id)) {
      return res.status(403).json({
        message: 'Forbidden: You can only view enrolled students for your own training programs.',
      });
    }

    const students = (program.enrollments || []).map((e) => ({
      id: e.user?.id ?? e.userId,
      enrollmentId: e.id,
      userId: e.userId,
      fullName: e.user?.fullName || 'Student',
      name: e.user?.fullName || 'Student',
      email: e.user?.email || '',
      phone: e.user?.phone || '',
      role: e.user?.role || 'STUDENT',
      universityId: e.user?.universityId || null,
      faculty: e.user?.faculty || null,
      campus: e.user?.campus || program.university,
      enrolledAt: e.enrolledAt,
      amountPaid: Number(e.amountPaid || 0),
      paymentMethod: e.paymentMethod,
      status: e.status,
      user: e.user || null,
      student: e.user || null,
    }));

    const studentCostVal = Number(program.cost ?? program.studentPrice ?? 0);
    const externalCostVal = program.externalCost != null
      ? Number(program.externalCost)
      : (program.externalPrice != null ? Number(program.externalPrice) : studentCostVal);

    res.status(200).json({
      message: 'Enrolled students fetched successfully',
      program: {
        id: program.id,
        title: program.title,
        coachId: program.coachId,
        coachName: program.coachName || program.coach?.fullName || 'Campus Coach',
        university: normalizeUniversity(program.university),
        category: program.category,
        categoryLabel: program.categoryLabel,
        startDate: program.startDate,
        endDate: program.endDate,
        startTime: program.startTime,
        endTime: program.endTime,
        capacity: program.capacity,
        enrolledCount: students.length,
        spotsLeft: Math.max(0, program.capacity - students.length),
        cost: studentCostVal,
        studentPrice: studentCostVal,
        externalCost: externalCostVal,
        externalPrice: externalCostVal,
      },
      enrolledCount: students.length,
      capacity: program.capacity,
      count: students.length,
      students,
      data: students,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load enrolled students', error: error.message });
  }
};

// POST /api/programs (Coach creates a new training program with dual pricing, ULM support, & conflict check)
const createProgram = async (req, res) => {
  try {
    const userId = req.user?.id ? Number(req.user.id) : (req.body.coachId ? Number(req.body.coachId) : null);
    let coachName = req.body.coachName || 'Campus Coach';

    if (userId) {
      const coachUser = await prisma.user.findUnique({ where: { id: userId } });
      if (coachUser?.fullName) coachName = coachUser.fullName;
    }

    const {
      image,
      title,
      description,
      category = 'OTHER',
      categoryLabel,
      sessions = 8,
      capacity = 20,
      startDate,
      endDate,
      daysPerWeek,
      days = [],
      startTime = '16:00',
      endTime = '17:30',
      university = 'GIU',
      where = 'COURT',
      whereLabel,
      floor = '',
      room = '',
      cost,
      studentCost,
      studentPrice,
      price,
      externalCost,
      externalPrice,
      guestPrice,
    } = req.body;

    if (!title || !description || !startDate || !endDate) {
      return res.status(400).json({ message: 'Title, description, start date, and end date are required.' });
    }

    const cleanStartDate = String(startDate).slice(0, 10);
    const cleanEndDate = String(endDate).slice(0, 10);
    if (cleanEndDate < cleanStartDate) {
      return res.status(400).json({ message: 'The end date must be on or after the start date.' });
    }

    const newStartMin = toMinutes(startTime);
    const newEndMin = toMinutes(endTime);
    if (newEndMin <= newStartMin) {
      return res.status(400).json({ message: 'The end time must be after the start time.' });
    }

    const rawStudentPrice = cost ?? studentCost ?? studentPrice ?? price ?? 0;
    const rawExternalPrice = externalCost ?? externalPrice ?? guestPrice ?? rawStudentPrice;
    const studentPriceNum = Number(rawStudentPrice);
    const externalPriceNum = Number(rawExternalPrice);

    if (isNaN(studentPriceNum) || studentPriceNum < 0) {
      return res.status(400).json({ message: 'The student and staff cost cannot be negative.' });
    }
    if (isNaN(externalPriceNum) || externalPriceNum < 0) {
      return res.status(400).json({ message: 'The external user cost cannot be negative.' });
    }

    const daysArray = Array.isArray(days) && days.length > 0 ? days : ['Mon', 'Wed'];

    // Coach Schedule Conflict Prevention:
    // Block if and only if date range, days-of-week, AND time window all overlap with an existing program by the same coach
    if (userId) {
      const existingCoachPrograms = await prisma.trainingProgram.findMany({
        where: { coachId: userId, isActive: true },
      });

      const normDay = (d) => String(d || '').trim().slice(0, 3);

      for (const existing of existingCoachPrograms) {
        const existStart = String(existing.startDate || '').slice(0, 10);
        const existEnd = String(existing.endDate || '').slice(0, 10);

        // 1. Date range overlap: newStartDate <= existingEndDate && newEndDate >= existingStartDate
        const datesOverlap = cleanStartDate <= existEnd && cleanEndDate >= existStart;
        if (!datesOverlap) continue;

        // 2. Days-of-week overlap
        let existingDays = [];
        try {
          existingDays = JSON.parse(existing.daysJson || '[]');
        } catch {
          existingDays = [];
        }
        const existDaySet = new Set(existingDays.map(normDay));
        const sharedDays = daysArray.filter((d) => existDaySet.has(normDay(d)));
        if (sharedDays.length === 0) continue;

        // 3. Time window overlap: newStartTime < existingEndTime && newEndTime > existingStartTime
        const existStartMin = toMinutes(existing.startTime);
        const existEndMin = toMinutes(existing.endTime);
        const timesOverlap = newStartMin < existEndMin && newEndMin > existStartMin;
        if (!timesOverlap) continue;

        return res.status(409).json({
          message: `Schedule conflict: You already have "${existing.title}" scheduled on ${sharedDays.join(', ')} from ${existing.startTime} to ${existing.endTime} (${existStart} to ${existEnd}).`,
          conflict: {
            programId: existing.id,
            title: existing.title,
            sharedDays,
            startTime: existing.startTime,
            endTime: existing.endTime,
            startDate: existStart,
            endDate: existEnd,
          },
        });
      }
    }

    const normalizedUni = normalizeUniversity(university);
    const resolvedCurrency = currencyForCampus(normalizedUni);
    const resolvedCategory = String(category || (normalizedUni === 'ULM' ? 'WORKSHOP' : 'OTHER')).trim();
    const resolvedCategoryLabel = categoryLabel
      ? String(categoryLabel).trim()
      : (resolvedCategory.toUpperCase().includes('ULM') ? 'ULM Research Center' : resolvedCategory);
    const resolvedWhere = String(where || resolvedCategory).trim();
    const resolvedWhereLabel = whereLabel ? String(whereLabel).trim() : resolvedWhere;

    const created = await prisma.trainingProgram.create({
      data: {
        coachId: userId,
        coachName,
        title: String(title).trim(),
        description: String(description).trim(),
        image: image || svgBanner('#7a1128', '#3c0814', String(title).slice(0, 20).toUpperCase(), `${normalizedUni} • ${resolvedCategoryLabel}`),
        category: resolvedCategory,
        categoryLabel: resolvedCategoryLabel,
        sessions: Number(sessions),
        capacity: Number(capacity),
        startDate: cleanStartDate,
        endDate: cleanEndDate,
        daysPerWeek: Number(daysPerWeek || daysArray.length || 1),
        daysJson: JSON.stringify(daysArray),
        startTime: String(startTime),
        endTime: String(endTime),
        university: normalizedUni,
        currency: resolvedCurrency,
        where: resolvedWhere,
        whereLabel: resolvedWhereLabel,
        floor: floor ? String(floor).trim() : '',
        room: room ? String(room).trim() : '',
        cost: studentPriceNum,
        studentPrice: studentPriceNum,
        externalCost: externalPriceNum,
        externalPrice: externalPriceNum,
      },
      include: {
        enrollments: {
          include: {
            user: {
              select: { id: true, fullName: true, email: true, phone: true, role: true, universityId: true, campus: true },
            },
          },
        },
      },
    });

    res.status(201).json({
      message: 'Training program published successfully!',
      data: formatProgram(created, userId, 'COACH'),
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to create program', error: error.message });
  }
};

// DELETE /api/programs/:programId (Coach or Admin deletes a program)
const deleteProgram = async (req, res) => {
  try {
    const programId = parseInt(req.params.programId, 10);
    await prisma.trainingProgram.delete({ where: { id: programId } });
    res.status(200).json({ message: 'Program deleted successfully.' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete program', error: error.message });
  }
};

// POST /api/programs/:programId/enroll (Student/Staff/External User enrolls in a training program)
const enrollInProgram = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    const programId = parseInt(req.params.programId, 10);

    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to enroll in a training program.' });
    }

    const [user, program] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.trainingProgram.findUnique({
        where: { id: programId },
        include: { enrollments: { where: { status: 'ACTIVE' } } },
      }),
    ]);

    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (!program || !program.isActive) return res.status(404).json({ message: 'Training program not found.' });

    const existing = await prisma.programEnrollment.findUnique({
      where: { userId_programId: { userId, programId } },
    });

    if (existing && existing.status === 'ACTIVE') {
      return res.status(400).json({ message: 'You are already enrolled in this program.' });
    }

    if (program.enrollments.length >= program.capacity) {
      return res.status(400).json({ message: 'This program has reached full capacity.' });
    }

    // Charge exact price matching user's role:
    // EXTERNAL_GUEST -> externalCost / externalPrice
    // STUDENT, STAFF, COACH, FACILITY_STAFF, ADMIN -> cost / studentPrice
    const isGuest = user.role === 'EXTERNAL_GUEST';
    const studentCostVal = Number(program.cost ?? program.studentPrice ?? 0);
    const externalCostVal = program.externalCost != null
      ? Number(program.externalCost)
      : (program.externalPrice != null ? Number(program.externalPrice) : studentCostVal);

    const subtotal = isGuest ? externalCostVal : studentCostVal;
    const normalizedUni = normalizeUniversity(program.university);
    const currency = program.currency || currencyForCampus(normalizedUni);

    // Universal One-Time Promo Code Validation across ALL payment methods (enforces appliesTo: PROGRAM)
    const submittedCode = req.body?.discountCode || req.body?.promoCode || null;
    const discountInfo = subtotal > 0
      ? await validateAndResolveDiscount(prisma, { user, rawCode: submittedCode, subtotal, checkoutType: 'PROGRAM' })
      : { applied: false, code: null, discountPercent: 0, discountAmount: 0, finalTotal: 0 };

    if (discountInfo.error) {
      return res.status(discountInfo.status || 400).json({ message: discountInfo.error });
    }

    const chargeAmount = discountInfo.finalTotal;

    // 4 Payment Methods: WALLET (UNIVERSITY_CREDIT), VISA CARD (CARD), MOBILE_WALLET, or CASH
    const paymentMethod = chargeAmount === 0
      ? 'FREE_VISIT'
      : parsePaymentMethod(req.body?.paymentMethod || req.body?.paymentGateway, user.role);

    let txStatus = 'PAID';
    let maskedMobilePhone = null;

    if (paymentMethod === 'MOBILE_WALLET' && chargeAmount > 0) {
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
    } else if (paymentMethod === 'UNIVERSITY_CREDIT' && chargeAmount > 0) {
      if (Number(user.universityCredit) < chargeAmount) {
        return res.status(400).json({
          message: `Insufficient Wallet Balance. Required: ${chargeAmount.toFixed(2)} ${currency}, Available: ${Number(user.universityCredit).toFixed(2)} ${currency}.`,
        });
      }
    }

    const maintenanceFundCut = Number((chargeAmount * 0.20).toFixed(2));
    const netFacilityRevenue = Number((chargeAmount - maintenanceFundCut).toFixed(2));

    const result = await prisma.$transaction(async (tx) => {
      const clearUserCode =
        discountInfo.applied &&
        user.discountCode &&
        String(user.discountCode).trim().toUpperCase() === discountInfo.code;

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          ...(paymentMethod === 'UNIVERSITY_CREDIT' && chargeAmount > 0
            ? { universityCredit: { decrement: chargeAmount } }
            : {}),
          ...(clearUserCode ? { discountCode: null } : {}),
          bonusPoints: { increment: 50 },
        },
      });

      await markDiscountUsed(tx, { userId, discountInfo });

      if (chargeAmount > 0 || discountInfo.applied) {
        await tx.transaction.create({
          data: {
            userId,
            bookingId: null,
            programId,
            campus: normalizedUni,
            currency,
            transactionType: 'PROGRAM',
            amount: chargeAmount,
            discountCode: discountInfo.applied ? discountInfo.code : null,
            discountAmount: discountInfo.discountAmount || 0,
            maintenanceFundCut,
            netFacilityRevenue,
            paymentMethod,
            paymentMethodType: paymentMethod,
            mobileWalletPhone: maskedMobilePhone,
            paymentStatus: txStatus,
            transactionRef: `PROG-${programId}-${paymentMethod}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            description: maskedMobilePhone
              ? `Program Enrollment (Mobile Wallet ${maskedMobilePhone}): ${program.title}`
              : `Program Enrollment (${paymentMethod}): ${program.title}`,
          },
        });
      }

      const enrollment = existing
        ? await tx.programEnrollment.update({
          where: { id: existing.id },
          data: { status: 'ACTIVE', paymentMethod, amountPaid: chargeAmount, enrolledAt: new Date() },
        })
        : await tx.programEnrollment.create({
          data: {
            userId,
            programId,
            status: 'ACTIVE',
            paymentMethod,
            amountPaid: chargeAmount,
          },
        });

      return { enrollment, updatedUser };
    });

    res.status(201).json({
      message: `Enrolled in ${program.title}! +50 reward points earned.`,
      amountCharged: chargeAmount,
      currency,
      discountApplied: discountInfo.applied ? {
        code: discountInfo.code,
        discountPercent: discountInfo.discountPercent,
        discountAmount: discountInfo.discountAmount,
      } : null,
      enrollment: result.enrollment,
      user: {
        id: result.updatedUser.id,
        universityCredit: Number(result.updatedUser.universityCredit),
        bonusPoints: result.updatedUser.bonusPoints,
        discountCode: result.updatedUser.discountCode,
        currency: currencyForCampus(result.updatedUser.campus),
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Enrollment failed', error: error.message });
  }
};

// DELETE /api/programs/:programId/enroll (Student drops / unenrolls from a program)
const unenrollFromProgram = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId || req.query?.userId);
    const programId = parseInt(req.params.programId, 10);

    const existing = await prisma.programEnrollment.findUnique({
      where: { userId_programId: { userId, programId } },
      include: { program: true },
    });

    if (!existing || existing.status !== 'ACTIVE') {
      return res.status(404).json({ message: 'Active enrollment not found.' });
    }

    const currency = existing.program?.currency || currencyForCampus(existing.program?.university);
    const isCash = String(existing.paymentMethod || '').toUpperCase().includes('CASH');
    const refundAmount = !isCash ? Number(existing.amountPaid || 0) : 0;

    const updatedUser = await prisma.$transaction(async (tx) => {
      await tx.programEnrollment.update({
        where: { id: existing.id },
        data: { status: 'CANCELLED' },
      });

      // Mark program transaction(s) for this user/program as REFUNDED/CANCELLED so analytics remain accurate
      await tx.transaction.updateMany({
        where: {
          userId,
          OR: [
            { programId },
            { transactionRef: { startsWith: `PROG-${programId}-` } },
          ],
          paymentStatus: { in: ['PAID', 'COMPLETED', 'PENDING'] },
        },
        data: {
          amount: 0,
          maintenanceFundCut: 0,
          netFacilityRevenue: 0,
          paymentStatus: isCash ? 'CANCELLED' : 'REFUNDED',
        },
      });

      if (refundAmount > 0) {
        return tx.user.update({
          where: { id: userId },
          data: { universityCredit: { increment: refundAmount } },
        });
      }
      return tx.user.findUnique({ where: { id: userId } });
    });

    res.status(200).json({
      message: refundAmount > 0
        ? `Unenrolled from ${existing.program.title}. ${refundAmount.toFixed(2)} ${currency} refunded to your wallet.`
        : `Unenrolled from ${existing.program.title}.`,
      currency,
      refundAmount,
      user: updatedUser ? {
        universityCredit: Number(updatedUser.universityCredit),
        currency: currencyForCampus(updatedUser.campus),
      } : null,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to unenroll', error: error.message });
  }
};

// GET /api/programs/enrolled (User's enrolled programs for myprogams.jsx)
const getMyEnrolledPrograms = async (req, res) => {
  try {
    await ensureDefaultProgramsSeeded();
    const requester = await resolveRequester(req);
    const userId = Number(requester.id || 0);
    if (!userId) {
      return res.status(200).json({ count: 0, data: [] });
    }

    const enrollments = await prisma.programEnrollment.findMany({
      where: { userId, status: 'ACTIVE' },
      include: {
        program: {
          include: {
            coach: { select: { id: true, fullName: true, email: true } },
            enrollments: {
              include: {
                user: {
                  select: { id: true, fullName: true, email: true, phone: true, role: true, universityId: true, campus: true },
                },
              },
            },
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });

    const data = enrollments.map((e) => ({
      ...formatProgram(e.program, userId, requester.role),
      enrollmentId: e.id,
      enrollmentStatus: e.status,
      paymentMethod: e.paymentMethod,
      amountPaid: Number(e.amountPaid),
      enrolledAt: e.enrolledAt,
    }));

    res.status(200).json({
      message: 'Enrolled programs fetched successfully',
      count: data.length,
      data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to fetch enrolled programs', error: error.message });
  }
};

module.exports = {
  getAllPrograms,
  getProgramById,
  getCoachPrograms,
  getProgramStudents,
  createProgram,
  deleteProgram,
  enrollInProgram,
  unenrollFromProgram,
  getMyEnrolledPrograms,
};