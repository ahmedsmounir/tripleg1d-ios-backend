const prisma = require('../config/db');
const {
  normalizeCampus,
  currencyForCampus,
  getCairoNowParts,
  getCanonicalSlotsForDate,
  isPrintCategory,
  isFreeFacility,
} = require('../utils/campusHelpers');

const svgFacilityBanner = (bg1, bg2, label, subtitle) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="800" height="440" fill="url(#g)"/>
    <circle cx="690" cy="90" r="170" fill="rgba(255,255,255,0.08)"/>
    <circle cx="130" cy="360" r="140" fill="rgba(255,255,255,0.06)"/>
    <text x="48" y="305" fill="rgba(255,255,255,0.8)" font-family="Inter, system-ui, sans-serif" font-size="19" font-weight="600" letter-spacing="2">${subtitle}</text>
    <text x="48" y="355" fill="#ffffff" font-family="Inter, system-ui, sans-serif" font-size="36" font-weight="800">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const VALID_STATES = ['OPEN', 'EXAM_HALL', 'EVENT', 'TOURNAMENT', 'MAINTENANCE'];
const normalizeVenueState = (val) => {
  if (!val) return 'OPEN';
  const v = String(val).toUpperCase().trim();
  if (v === 'CLOSED') return 'MAINTENANCE';
  return VALID_STATES.includes(v) ? v : 'OPEN';
};

const FLOOR_LABEL_TO_VAL = {
  basement: 'BASEMENT',
  'ground floor': 'GROUND',
  ground: 'GROUND',
  '1st floor': '1',
  '2nd floor': '2',
  '3rd floor': '3',
  '4th floor': '4',
  '5th floor': '5',
  '6th floor': '6',
};

const parseBuildingAndFloorFromLocation = (location) => {
  const m = /Building\s+([A-Z0-9]+)\s*[·•,-]\s*(.+)/i.exec(String(location || ''));
  if (!m) return { building: null, floor: null };
  const building = m[1].trim().toUpperCase();
  const rawFloor = m[2].trim().toLowerCase();
  const floor = FLOOR_LABEL_TO_VAL[rawFloor] || m[2].trim();
  return { building, floor };
};

const DEFAULT_FACILITIES = [
  {
    name: 'GIU Padel Court 1',
    nameAr: 'ملعب بادل ١ - الجامعة الألمانية الدولية',
    category: 'sport',
    sportType: 'Padel',
    campus: 'GIU',
    currency: 'EGP',
    isFree: false,
    location: 'GIU Athletics Complex • Court 1',
    capacity: 4,
    description: 'Panoramic championship padel court with shock-absorbing turf, tempered glass walls, and LED floodlights.',
    imageUrl: svgFacilityBanner('#7a1128', '#3c0814', 'GIU PADEL COURT 1', 'GIU CAMPUS • SPORT FACILITIES'),
    venueState: 'OPEN',
    rules: 'Non-marking court shoes required.\nRackets and balls available at the gate.\nCheck in via digital QR pass 15 minutes before start.',
    rulesAr: 'يلزم ارتداء حذاء رياضي مناسب للملعب. المضارب متاحة عند البوابة.',
    announcement: 'Open for students, staff, and external commercial bookings.',
    announcementAr: 'مفتوح للطلاب والموظفين والحجوزات الخارجية.',
    studentPrice: 100.00,
    staffPrice: 100.00,
    guestPrice: 350.00,
    externalPrice: 350.00,
    twoSlotStudentPrice: 180.00,
    twoSlotStaffPrice: 180.00,
    twoSlotGuestPrice: 650.00,
    twoSlotExternalPrice: 650.00,
    peakSurcharge: 0.00,
  },
  {
    name: 'GUC Main Football Pitch',
    nameAr: 'ملعب كرة القدم الرئيسي - الجامعة الألمانية بالقاهرة',
    category: 'sport',
    sportType: 'Football',
    campus: 'GUC',
    currency: 'EGP',
    isFree: false,
    location: 'GUC Main Stadium • Pitch A',
    capacity: 22,
    description: 'Full-size FIFA-grade artificial turf football pitch with evening floodlights, team dugouts, and electronic scoreboard.',
    imageUrl: svgFacilityBanner('#184e3b', '#0c291f', 'GUC FOOTBALL PITCH', 'GUC CAIRO • SPORT FACILITIES'),
    venueState: 'OPEN',
    rules: 'Maximum 22 players per slot.\nTurf or molded cleats only (no metal studs).\nNo glass containers allowed pitch-side.',
    rulesAr: 'الحد الأقصى ٢٢ لاعباً. أحذية العشب الصناعي فقط.',
    announcement: 'Evening floodlights included.',
    announcementAr: 'تشمل الفترة المسائية إضاءة الملعب الكاملة.',
    studentPrice: 200.00,
    staffPrice: 200.00,
    guestPrice: 800.00,
    externalPrice: 800.00,
    twoSlotStudentPrice: 350.00,
    twoSlotStaffPrice: 350.00,
    twoSlotGuestPrice: 1500.00,
    twoSlotExternalPrice: 1500.00,
    peakSurcharge: 0.00,
  },
  {
    name: 'Berlin Campus Innovation Hall',
    nameAr: 'قاعة الابتكار - حرم برلين',
    category: 'events',
    sportType: 'Event Hall',
    campus: 'BERLIN',
    currency: 'EUR',
    isFree: false,
    location: 'GIU Berlin • Building 1, Ground Floor',
    building: '1',
    floor: 'GROUND',
    capacity: 120,
    description: 'Multi-purpose conference, workshop, and collegiate showcase hall equipped with 4K projection and spatial audio.',
    imageUrl: svgFacilityBanner('#2c3e6b', '#141e36', 'INNOVATION HALL', 'GIU BERLIN • EVENT HALLS'),
    venueState: 'OPEN',
    rules: 'No food or drinks near projection equipment.\nReturn wireless microphones to reception after use.',
    rulesAr: 'ممنوع تناول الطعام أو المشروبات بالقرب من أجهزة العرض.',
    announcement: 'Available for external workshops and conferences.',
    announcementAr: 'متاح لورش العمل والمؤتمرات الخارجية.',
    studentPrice: 10.00,
    staffPrice: 10.00,
    guestPrice: 50.00,
    externalPrice: 50.00,
    twoSlotStudentPrice: 18.00,
    twoSlotStaffPrice: 18.00,
    twoSlotGuestPrice: 90.00,
    twoSlotExternalPrice: 90.00,
    peakSurcharge: 0.00,
  },
];

// Helper: Generate initial 7 days of hourly schedule slots (Friday 08:00-23:00; Sat-Thu 17:00-23:00)
const generateInitialSchedulesForFacility = async (facilityId) => {
  const { todayStr } = getCairoNowParts();
  const [y, m, day] = todayStr.split('-').map(Number);
  const baseDate = new Date(Date.UTC(y, m - 1, day));
  const pad = (n) => String(n).padStart(2, '0');

  const records = [];
  for (let d = 0; d < 7; d++) {
    const slotDate = new Date(baseDate);
    slotDate.setUTCDate(baseDate.getUTCDate() + d);
    const isoDate = `${slotDate.getUTCFullYear()}-${pad(slotDate.getUTCMonth() + 1)}-${pad(slotDate.getUTCDate())}`;
    const slotsForDay = getCanonicalSlotsForDate(isoDate);

    for (const [startTime, endTime] of slotsForDay) {
      records.push({
        facilityId: Number(facilityId),
        date: slotDate,
        startTime,
        endTime,
        durationHrs: 1.0,
        isAvailable: true,
      });
    }
  }

  try {
    await prisma.schedule.createMany({
      data: records,
      skipDuplicates: true,
    });
  } catch {
    // Ignore if any slot already exists
  }
};

const formatFacilityRecord = (f, isAr = false) => {
  const fallbackImg = svgFacilityBanner(
    '#7a1128',
    '#3c0814',
    String(f.name || 'FACILITY').slice(0, 22).toUpperCase(),
    `${f.campus} • ${String(f.category || 'FACILITY').toUpperCase()}`
  );
  const photo = f.imageUrl || fallbackImg;
  const freeFlag = isFreeFacility(f);
  const currency = currencyForCampus(f.campus);
  const parsedLoc = parseBuildingAndFloorFromLocation(f.location);

  const studentPrice = freeFlag ? 0 : Number(f.studentPrice ?? 0);
  const staffPrice = freeFlag ? 0 : Number(f.staffPrice ?? studentPrice);
  const guestPrice = freeFlag ? 0 : Number(f.guestPrice ?? f.externalPrice ?? 0);
  const externalPrice = freeFlag ? 0 : Number(f.externalPrice ?? f.guestPrice ?? 0);

  const twoSlotStudentPrice = freeFlag ? 0 : Number(f.twoSlotStudentPrice ?? 0);
  const twoSlotStaffPrice = freeFlag ? 0 : Number(f.twoSlotStaffPrice ?? twoSlotStudentPrice);
  const twoSlotGuestPrice = freeFlag ? 0 : Number(f.twoSlotGuestPrice ?? f.twoSlotExternalPrice ?? 0);
  const twoSlotExternalPrice = freeFlag ? 0 : Number(f.twoSlotExternalPrice ?? f.twoSlotGuestPrice ?? 0);

  return {
    id: f.id,
    name: isAr && f.nameAr ? f.nameAr : f.name,
    nameAr: f.nameAr || null,
    category: f.category,
    sportType: f.sportType || f.category || 'General',
    campus: f.campus,
    currency,
    isFree: freeFlag,
    location: f.location || `${f.campus} Campus`,
    building: f.building || parsedLoc.building || null,
    floor: f.floor || parsedLoc.floor || null,
    room: f.room || null,
    capacity: f.capacity ?? 20,
    description: f.description || f.announcement || `${f.name} at ${f.campus} campus.`,
    imageUrl: photo,
    image: photo,
    venueState: f.venueState,
    rules: isAr && f.rulesAr ? f.rulesAr : f.rules,
    rulesAr: f.rulesAr || null,
    announcement: isAr && f.announcementAr ? f.announcementAr : f.announcement,
    announcementAr: f.announcementAr || null,
    studentPrice,
    staffPrice,
    guestPrice,
    externalPrice,
    twoSlotStudentPrice,
    twoSlotStaffPrice,
    twoSlotGuestPrice,
    twoSlotExternalPrice,
    studentPrice2Slots: twoSlotStudentPrice,
    staffPrice2Slots: twoSlotStaffPrice,
    guestPrice2Slots: twoSlotGuestPrice,
    externalPrice2Slots: twoSlotExternalPrice,
    peakSurcharge: freeFlag ? 0 : Number(f.peakSurcharge ?? 0),
    hoursPlayed: f.hoursPlayed ?? 0,
    maintenanceLimit: f.maintenanceLimit ?? 50,
    isActive: f.isActive !== false,
    createdAt: f.createdAt,
  };
};

// GET /api/public/facilities?campus=GIU&lang=ar
const getPublicFacilities = async (req, res) => {
  try {
    const totalCount = await prisma.facility.count();
    if (totalCount === 0) {
      await prisma.facility.createMany({ data: DEFAULT_FACILITIES });
    }

    const { campus, category, lang = 'en' } = req.query;
    const isAr = String(lang || 'en').toLowerCase() === 'ar';
    const filter = { isActive: true };

    if (campus && String(campus).toUpperCase() !== 'ALL') {
      filter.campus = normalizeCampus(campus);
    }
    if (category && String(category).toUpperCase() !== 'ALL') {
      filter.category = String(category).trim();
    }

    const facilities = await prisma.facility.findMany({
      where: filter,
      orderBy: [{ campus: 'asc' }, { id: 'asc' }],
    });

    const localizedData = facilities.map((f) => formatFacilityRecord(f, isAr));

    res.status(200).json({
      message: isAr ? 'تم جلب المرافق بنجاح' : 'Multi-campus facilities fetched successfully',
      count: localizedData.length,
      data: localizedData,
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching facilities', error: error.message });
  }
};

// PATCH /api/public/facilities/:id/state (Dynamic Venue States: OPEN, EXAM_HALL, EVENT, TOURNAMENT, MAINTENANCE)
const updateVenueState = async (req, res) => {
  try {
    const { id } = req.params;
    const { venueState, announcement, announcementAr } = req.body;
    const normalizedState = normalizeVenueState(venueState);

    const updated = await prisma.facility.update({
      where: { id: parseInt(id, 10) },
      data: {
        venueState: normalizedState,
        ...(announcement !== undefined && { announcement }),
        ...(announcementAr !== undefined && { announcementAr }),
      },
    });

    res.status(200).json({
      message: `Facility state changed to ${normalizedState}. Bookings automatically adjusted.`,
      messageAr: `تم تغيير حالة المرفق إلى ${normalizedState}`,
      facility: formatFacilityRecord(updated),
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update venue state', error: error.message });
  }
};

// POST /api/public/seed (Seeds English & Arabic Facilities)
const seedInitialFacilities = async (_req, res) => {
  try {
    await prisma.facility.deleteMany();
    const result = await prisma.facility.createMany({
      data: DEFAULT_FACILITIES,
    });

    res.status(201).json({
      message: 'Bilingual (EN/AR) facilities seeded for GIU, GUC, and Berlin!',
      messageAr: 'تمت إضافة المرافق باللغتين العربية والإنجليزية بنجاح!',
      result,
    });
  } catch (error) {
    res.status(500).json({ message: 'Seed error', error: error.message });
  }
};

// POST /api/public/facilities (Admin: Create a new campus facility + auto-generate schedules)
const createFacility = async (req, res) => {
  try {
    const {
      name,
      nameAr,
      category = 'sport',
      sportType,
      campus = 'GIU',
      location,
      building,
      floor,
      room,
      capacity = 20,
      description,
      imageUrl,
      image,
      photo,
      venueState = 'OPEN',
      rules,
      rulesAr,
      announcement,
      announcementAr,
      isFree,
      studentPrice,
      price,
      staffPrice,
      guestPrice,
      externalPrice,
      twoSlotStudentPrice,
      studentPrice2Slots,
      price2,
      twoSlotStaffPrice,
      staffPrice2Slots,
      twoSlotGuestPrice,
      guestPrice2Slots,
      guestPrice2,
      twoSlotExternalPrice,
      externalPrice2Slots,
      peakSurcharge = 0,
      maintenanceLimit = 50,
    } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ message: 'Facility name is required.' });
    }

    const normalizedCampus = normalizeCampus(campus);
    const resolvedCurrency = currencyForCampus(normalizedCampus);
    const normalizedState = normalizeVenueState(venueState);
    const cleanCategory = String(category || 'sport').trim();
    const cleanSportType = sportType ? String(sportType).trim() : cleanCategory;
    const freeFlag = Boolean(isFree) || isPrintCategory(cleanCategory, cleanSportType);

    const parsed1SlotInternal = Number(studentPrice ?? price ?? 0);
    const parsed1SlotStaff = Number(staffPrice ?? studentPrice ?? price ?? parsed1SlotInternal);
    const parsed1SlotExternal = Number(guestPrice ?? externalPrice ?? 0);

    const raw2SlotInternal = twoSlotStudentPrice ?? studentPrice2Slots ?? price2 ?? 0;
    const raw2SlotStaff = twoSlotStaffPrice ?? staffPrice2Slots ?? raw2SlotInternal;
    const raw2SlotExternal = twoSlotGuestPrice ?? twoSlotExternalPrice ?? guestPrice2Slots ?? externalPrice2Slots ?? guestPrice2 ?? 0;

    const resolvedStudentPrice = freeFlag ? 0 : parsed1SlotInternal;
    const resolvedStaffPrice = freeFlag ? 0 : parsed1SlotStaff;
    const resolvedGuestPrice = freeFlag ? 0 : parsed1SlotExternal;
    const resolvedTwoSlotStudent = freeFlag ? 0 : Number(raw2SlotInternal || 0);
    const resolvedTwoSlotStaff = freeFlag ? 0 : Number(raw2SlotStaff || 0);
    const resolvedTwoSlotGuest = freeFlag ? 0 : Number(raw2SlotExternal || 0);

    if (
      !freeFlag &&
      [
        resolvedStudentPrice,
        resolvedStaffPrice,
        resolvedGuestPrice,
        resolvedTwoSlotStudent,
        resolvedTwoSlotStaff,
        resolvedTwoSlotGuest,
      ].some((v) => !Number.isFinite(v) || v < 0)
    ) {
      return res.status(400).json({ message: 'Prices must be valid non-negative numbers.' });
    }

    const parsedLoc = parseBuildingAndFloorFromLocation(location);
    const resolvedBuilding = building !== undefined
      ? (String(building || '').trim() || null)
      : parsedLoc.building;
    const resolvedFloor = floor !== undefined
      ? (String(floor || '').trim() || null)
      : parsedLoc.floor;
    const resolvedRoom = room !== undefined
      ? (String(room || '').trim() || null)
      : null;

    const resolvedImage = imageUrl || image || photo || svgFacilityBanner(
      '#7a1128',
      '#3c0814',
      String(name).trim().slice(0, 22).toUpperCase(),
      `${normalizedCampus} • ${cleanCategory.toUpperCase()}`
    );

    const facility = await prisma.facility.create({
      data: {
        name: String(name).trim(),
        nameAr: nameAr ? String(nameAr).trim() : null,
        category: cleanCategory,
        sportType: cleanSportType,
        campus: normalizedCampus,
        currency: resolvedCurrency,
        isFree: freeFlag,
        location: location ? String(location).trim() : `${normalizedCampus} Campus`,
        building: resolvedBuilding,
        floor: resolvedFloor,
        room: resolvedRoom,
        capacity: Number(capacity || 20),
        description: description ? String(description).trim() : `Campus facility at ${normalizedCampus}.`,
        imageUrl: String(resolvedImage),
        venueState: normalizedState,
        rules: rules ? String(rules).trim() : 'Standard university ground rules apply.',
        rulesAr: rulesAr ? String(rulesAr).trim() : null,
        announcement: announcement
          ? String(announcement).trim()
          : (description ? String(description).trim() : 'Open for campus reservations.'),
        announcementAr: announcementAr ? String(announcementAr).trim() : null,
        studentPrice: resolvedStudentPrice,
        staffPrice: resolvedStaffPrice,
        guestPrice: resolvedGuestPrice,
        externalPrice: resolvedGuestPrice,
        twoSlotStudentPrice: resolvedTwoSlotStudent,
        twoSlotStaffPrice: resolvedTwoSlotStaff,
        twoSlotGuestPrice: resolvedTwoSlotGuest,
        twoSlotExternalPrice: resolvedTwoSlotGuest,
        peakSurcharge: freeFlag ? 0 : Number(peakSurcharge ?? 0),
        maintenanceLimit: Number(maintenanceLimit || 50),
      },
    });

    // Auto-generate initial schedule slots for the new facility (Friday 8am-11pm, Sat-Thu 5pm-11pm)
    await generateInitialSchedulesForFacility(facility.id);

    const formatted = formatFacilityRecord(facility);
    res.status(201).json({
      message: 'Facility created successfully and initial schedule slots generated.',
      facility: formatted,
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to create facility', error: error.message });
  }
};

// PATCH / PUT /api/public/facilities/:id (Admin: Edit any facility attribute including 1-slot & 2-slot pricing)
const updateFacility = async (req, res) => {
  try {
    const facilityId = parseInt(req.params.id, 10);
    if (isNaN(facilityId)) {
      return res.status(400).json({ message: 'Invalid facility ID.' });
    }

    const existing = await prisma.facility.findUnique({ where: { id: facilityId } });
    if (!existing) {
      return res.status(404).json({ message: 'Facility not found.' });
    }

    const {
      name,
      nameAr,
      category,
      sportType,
      campus,
      location,
      building,
      floor,
      room,
      capacity,
      description,
      imageUrl,
      image,
      photo,
      venueState,
      rules,
      rulesAr,
      announcement,
      announcementAr,
      isFree,
      studentPrice,
      price,
      staffPrice,
      guestPrice,
      externalPrice,
      twoSlotStudentPrice,
      studentPrice2Slots,
      price2,
      twoSlotStaffPrice,
      staffPrice2Slots,
      twoSlotGuestPrice,
      guestPrice2Slots,
      guestPrice2,
      twoSlotExternalPrice,
      externalPrice2Slots,
      peakSurcharge,
      maintenanceLimit,
      isActive,
    } = req.body;

    const data = {};
    if (name !== undefined && String(name).trim()) data.name = String(name).trim();
    if (nameAr !== undefined) data.nameAr = nameAr ? String(nameAr).trim() : null;
    if (category !== undefined && String(category).trim()) data.category = String(category).trim();
    if (sportType !== undefined) data.sportType = sportType ? String(sportType).trim() : null;

    if (campus !== undefined) {
      const nextCampus = normalizeCampus(campus);
      data.campus = nextCampus;
      data.currency = currencyForCampus(nextCampus);
    }

    if (location !== undefined) {
      data.location = location ? String(location).trim() : null;
      if (building === undefined && floor === undefined) {
        const parsedLoc = parseBuildingAndFloorFromLocation(location);
        if (parsedLoc.building) data.building = parsedLoc.building;
        if (parsedLoc.floor) data.floor = parsedLoc.floor;
      }
    }
    if (building !== undefined) data.building = building && String(building).trim() ? String(building).trim() : null;
    if (floor !== undefined) data.floor = floor && String(floor).trim() ? String(floor).trim() : null;
    if (room !== undefined) data.room = room && String(room).trim() ? String(room).trim() : null;
    if (capacity !== undefined && capacity !== '') data.capacity = Number(capacity);
    if (description !== undefined) data.description = description ? String(description).trim() : null;

    const nextImage = imageUrl ?? image ?? photo;
    if (nextImage !== undefined) {
      data.imageUrl = nextImage ? String(nextImage) : null;
    }

    if (venueState !== undefined) {
      data.venueState = normalizeVenueState(venueState);
    }
    if (rules !== undefined) data.rules = rules ? String(rules).trim() : null;
    if (rulesAr !== undefined) data.rulesAr = rulesAr ? String(rulesAr).trim() : null;
    if (announcement !== undefined) data.announcement = announcement ? String(announcement).trim() : null;
    if (announcementAr !== undefined) data.announcementAr = announcementAr ? String(announcementAr).trim() : null;

    const effectiveCategory = data.category ?? existing.category;
    const effectiveSportType = data.sportType ?? existing.sportType;
    const nextIsFree =
      isFree !== undefined
        ? Boolean(isFree) || isPrintCategory(effectiveCategory, effectiveSportType)
        : isPrintCategory(effectiveCategory, effectiveSportType)
          ? true
          : (category !== undefined ? false : Boolean(existing.isFree));

    if (isFree !== undefined || category !== undefined) {
      data.isFree = nextIsFree;
    }

    if (nextIsFree) {
      data.studentPrice = 0;
      data.staffPrice = 0;
      data.guestPrice = 0;
      data.externalPrice = 0;
      data.twoSlotStudentPrice = 0;
      data.twoSlotStaffPrice = 0;
      data.twoSlotGuestPrice = 0;
      data.twoSlotExternalPrice = 0;
      data.peakSurcharge = 0;
    } else {
      if (studentPrice !== undefined || price !== undefined) {
        const sp = Number(studentPrice ?? price);
        if (!Number.isFinite(sp) || sp < 0) {
          return res.status(400).json({ message: '1-slot internal price cannot be negative.' });
        }
        data.studentPrice = sp;
        if (staffPrice === undefined) data.staffPrice = sp;
      }
      if (staffPrice !== undefined) {
        const stp = Number(staffPrice);
        if (!Number.isFinite(stp) || stp < 0) {
          return res.status(400).json({ message: '1-slot staff price cannot be negative.' });
        }
        data.staffPrice = stp;
      }
      if (guestPrice !== undefined || externalPrice !== undefined) {
        const gp = Number(guestPrice ?? externalPrice);
        if (!Number.isFinite(gp) || gp < 0) {
          return res.status(400).json({ message: '1-slot external price cannot be negative.' });
        }
        data.guestPrice = gp;
        data.externalPrice = gp;
      }

      // 2-slot Internal pricing
      const rawTwoSlotInternal = twoSlotStudentPrice ?? studentPrice2Slots ?? price2;
      if (rawTwoSlotInternal !== undefined && rawTwoSlotInternal !== '') {
        const sp2 = Number(rawTwoSlotInternal);
        if (!Number.isFinite(sp2) || sp2 < 0) {
          return res.status(400).json({ message: '2-slot internal price cannot be negative.' });
        }
        data.twoSlotStudentPrice = sp2;
        if (twoSlotStaffPrice === undefined && staffPrice2Slots === undefined) {
          data.twoSlotStaffPrice = sp2;
        }
      }
      const rawTwoSlotStaff = twoSlotStaffPrice ?? staffPrice2Slots;
      if (rawTwoSlotStaff !== undefined && rawTwoSlotStaff !== '') {
        const stp2 = Number(rawTwoSlotStaff);
        if (!Number.isFinite(stp2) || stp2 < 0) {
          return res.status(400).json({ message: '2-slot staff price cannot be negative.' });
        }
        data.twoSlotStaffPrice = stp2;
      }

      // 2-slot External pricing
      const rawTwoSlotExternal = twoSlotGuestPrice ?? twoSlotExternalPrice ?? guestPrice2Slots ?? externalPrice2Slots ?? guestPrice2;
      if (rawTwoSlotExternal !== undefined && rawTwoSlotExternal !== '') {
        const gp2 = Number(rawTwoSlotExternal);
        if (!Number.isFinite(gp2) || gp2 < 0) {
          return res.status(400).json({ message: '2-slot external price cannot be negative.' });
        }
        data.twoSlotGuestPrice = gp2;
        data.twoSlotExternalPrice = gp2;
      }

      if (peakSurcharge !== undefined && !isNaN(Number(peakSurcharge))) {
        data.peakSurcharge = Number(peakSurcharge);
      }
    }

    if (maintenanceLimit !== undefined && !isNaN(Number(maintenanceLimit))) {
      data.maintenanceLimit = Number(maintenanceLimit);
    }
    if (isActive !== undefined) {
      data.isActive = Boolean(isActive);
    }

    const updated = await prisma.facility.update({
      where: { id: facilityId },
      data,
    });

    const formatted = formatFacilityRecord(updated);
    res.status(200).json({
      message: `Facility "${updated.name}" updated successfully.`,
      facility: formatted,
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update facility', error: error.message });
  }
};

// DELETE /api/public/facilities/:id (Admin: Safely delete facility + dependent rows in a transaction)
const deleteFacility = async (req, res) => {
  try {
    const facilityId = parseInt(req.params.id, 10);
    if (isNaN(facilityId)) {
      return res.status(400).json({ message: 'Invalid facility ID.' });
    }

    const existing = await prisma.facility.findUnique({ where: { id: facilityId } });
    if (!existing) {
      return res.status(404).json({ message: 'Facility not found.' });
    }

    await prisma.$transaction(async (tx) => {
      const schedules = await tx.schedule.findMany({
        where: { facilityId },
        select: { id: true },
      });
      const scheduleIds = schedules.map((s) => s.id);

      const bookings = await tx.booking.findMany({
        where: { facilityId },
        select: { id: true },
      });
      const bookingIds = bookings.map((b) => b.id);

      if (scheduleIds.length > 0) {
        await tx.waitlist.deleteMany({
          where: { scheduleId: { in: scheduleIds } },
        });
      }

      await tx.staffTask.deleteMany({
        where: {
          OR: [
            { facilityId },
            ...(bookingIds.length > 0 ? [{ bookingId: { in: bookingIds } }] : []),
          ],
        },
      });

      if (bookingIds.length > 0) {
        await tx.transaction.deleteMany({
          where: { bookingId: { in: bookingIds } },
        });
      }

      await tx.booking.deleteMany({
        where: {
          OR: [
            { facilityId },
            ...(scheduleIds.length > 0
              ? [
                { scheduleId: { in: scheduleIds } },
                { secondScheduleId: { in: scheduleIds } },
              ]
              : []),
          ],
        },
      });

      await tx.schedule.deleteMany({
        where: { facilityId },
      });

      await tx.facility.delete({
        where: { id: facilityId },
      });
    });

    res.status(200).json({
      message: `Facility "${existing.name}" and its schedules/bookings were deleted successfully.`,
      deletedId: facilityId,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete facility', error: error.message });
  }
};

module.exports = {
  getPublicFacilities,
  updateVenueState,
  seedInitialFacilities,
  createFacility,
  updateFacility,
  deleteFacility,
  formatFacilityRecord,
};
