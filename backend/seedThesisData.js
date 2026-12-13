require('dotenv').config();
const bcrypt = require('bcryptjs');
const prisma = require('./src/config/db');

async function populateDatabase() {
  await prisma.staffTask.deleteMany();
  await prisma.waitlist.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.booking.deleteMany();
  await prisma.schedule.deleteMany();
  await prisma.facility.deleteMany();
  await prisma.user.deleteMany();

  const passwordHash = await bcrypt.hash('GiuGucPass2026!', 10);

  await prisma.facility.createMany({
    data: [
      { name: 'GIU Padel Court 1', nameAr: 'ملعب بادل ١ - GIU', category: 'Sports', campus: 'GIU', venueState: 'OPEN', rules: 'Non-marking shoes required.', announcement: 'Open for bookings.', studentPrice: 100, staffPrice: 150, guestPrice: 350, peakSurcharge: 50, hoursPlayed: 34.5, maintenanceLimit: 50 },
      { name: 'GIU Multi-Purpose Hall B', nameAr: 'قاعة متعددة الأغراض ب - GIU', category: 'Hall', campus: 'GIU', venueState: 'OPEN', rules: 'Indoor court shoes only.', announcement: 'Open for sports & workshops.', studentPrice: 120, staffPrice: 180, guestPrice: 450, peakSurcharge: 60, hoursPlayed: 18, maintenanceLimit: 50 },
      { name: 'GUC Main Football Pitch A', nameAr: 'ملعب كرة القدم أ - GUC', category: 'Sports', campus: 'GUC', venueState: 'OPEN', rules: 'Turf cleats only.', announcement: 'Floodlights after 17:00.', studentPrice: 200, staffPrice: 300, guestPrice: 800, peakSurcharge: 100, hoursPlayed: 42, maintenanceLimit: 50 },
      { name: 'GUC Tennis & Padel Court 2', nameAr: 'ملعب تنس وبادل ٢ - GUC', category: 'Sports', campus: 'GUC', venueState: 'OPEN', rules: 'Max 4 players.', announcement: 'Standard slots open.', studentPrice: 100, staffPrice: 150, guestPrice: 350, peakSurcharge: 50, hoursPlayed: 27, maintenanceLimit: 50 },
      { name: 'Berlin Campus Sports Hall', nameAr: 'قاعة الرياضة - برلين', category: 'Hall', campus: 'BERLIN', venueState: 'OPEN', rules: 'Clean indoor footwear.', announcement: 'Open for campus athletics.', studentPrice: 80, staffPrice: 120, guestPrice: 500, peakSurcharge: 75, hoursPlayed: 15, maintenanceLimit: 50 },
      { name: 'Berlin Spree Seminar Arena', nameAr: 'قاعة ندوات سبري - برلين', category: 'Laboratory', campus: 'BERLIN', venueState: 'EXAM_HALL', rules: 'ID required at gate.', announcement: 'Configured as exam hall.', studentPrice: 90, staffPrice: 130, guestPrice: 400, peakSurcharge: 50, hoursPlayed: 9, maintenanceLimit: 50 },
    ],
  });

  const egFirst = ['Ahmed', 'Youssef', 'Mohamed', 'Omar', 'Ali', 'Mazen', 'Karim', 'Tarek', 'Hassan', 'Ziad', 'Laila', 'Jana', 'Nour', 'Mariam', 'Salma', 'Farida', 'Habiba', 'Hana', 'Malak', 'Nada'];
  const egLast = ['Sherif', 'Abdelrahman', 'Rawy', 'Ismail', 'Tamer', 'AboBakr', 'Maged', 'Elgizawy', 'Masry', 'Khalil', 'Soliman', 'Mansour', 'Gamal', 'Nabil', 'Fathy', 'Saeed', 'Kamel', 'Fahmy', 'Zaki', 'Ibrahim'];
  const deFirst = ['Lukas', 'Maximilian', 'Felix', 'Jonas', 'Leon', 'Paul', 'Elias', 'Noah', 'Hannah', 'Sophia'];
  const deLast = ['Mueller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann'];
  const faculties = ['Business Informatics', 'Engineering', 'Computer Science', 'Design', 'Biotechnology', 'Architecture'];

  const usersData = Array.from({ length: 100 }, (_, idx) => {
    if (idx < 40) {
      const fn = egFirst[idx % 20], ln = egLast[(idx + (idx < 20 ? 0 : 3)) % 20], role = idx < 30 ? 'STUDENT' : 'STAFF';
      return { fullName: `${fn} ${ln}`, email: `${fn.toLowerCase()}.${ln.toLowerCase()}@${role === 'STUDENT' ? 'student.giu-uni.de' : 'giu-uni.de'}`, passwordHash, role, campus: 'GIU', universityId: role === 'STUDENT' ? (idx === 0 ? '13001195' : `1300${1200 + idx}`) : `GIU-STF-${100 + idx}`, faculty: faculties[idx % 6], phone: `+2010${10450100 + idx}`, nationalId: null, universityCredit: role === 'STUDENT' ? 800 : 1500 };
    }
    if (idx < 75) {
      const g = idx - 40, fn = egFirst[g % 20], ln = egLast[(g + (g < 20 ? 5 : 9)) % 20], role = g < 25 ? 'STUDENT' : 'STAFF';
      return { fullName: `${fn} ${ln}`, email: `${fn.toLowerCase()}.${ln.toLowerCase()}@${role === 'STUDENT' ? 'student.guc.edu.eg' : 'guc.edu.eg'}`, passwordHash, role, campus: 'GUC', universityId: role === 'STUDENT' ? `52-${1010 + g}` : `GUC-STF-${200 + g}`, faculty: faculties[idx % 6], phone: `+2011${20650100 + idx}`, nationalId: null, universityCredit: role === 'STUDENT' ? 750 : 1400 };
    }
    if (idx < 88) {
      const b = idx - 75, fn = deFirst[b % 10], ln = deLast[(b + (b >= 10 ? 3 : 0)) % 10], role = b < 9 ? 'STUDENT' : 'STAFF';
      return { fullName: `${fn} ${ln}`, email: `${fn.toLowerCase()}.${ln.toLowerCase()}@${role === 'STUDENT' ? 'student.giu-berlin.de' : 'giu-berlin.de'}`, passwordHash, role, campus: 'BERLIN', universityId: role === 'STUDENT' ? `BER-1400${10 + b}` : `BER-STF-${300 + b}`, faculty: faculties[idx % 6], phone: `+49151${3085010 + idx}`, nationalId: null, universityCredit: 900 };
    }
    const e = idx - 88, isDe = e >= 9, fn = isDe ? deFirst[(e + 2) % 10] : egFirst[(e + 7) % 20], ln = isDe ? deLast[(e + 5) % 10] : egLast[(e + 12) % 20];
    return { fullName: `${fn} ${ln}`, email: `${fn.toLowerCase()}.${ln.toLowerCase()}@gmail.com`, passwordHash, role: 'EXTERNAL_GUEST', campus: isDe ? 'BERLIN' : (e % 2 === 0 ? 'GIU' : 'GUC'), universityId: null, faculty: null, phone: isDe ? `+49170${4095010 + idx}` : `+2012${50750100 + idx}`, nationalId: isDe ? `C01X00${850 + e}` : `2990${(e % 9) + 1}15010${2410 + e}`, universityCredit: 0 };
  });

  await prisma.user.createMany({ data: usersData });

  const facilities = await prisma.facility.findMany();
  const users = await prisma.user.findMany();
  const slots = [['10:00', '11:30'], ['12:00', '13:30'], ['14:00', '15:30'], ['16:00', '17:30'], ['18:00', '19:30'], ['20:00', '21:30']];
  const createdSchedules = [];

  for (let d = 0; d < 3; d++) {
    const dt = new Date();
    dt.setDate(dt.getDate() + d);
    const dateObj = new Date(dt.toISOString().split('T')[0]);
    for (const fac of facilities) {
      for (const [startTime, endTime] of slots) {
        const sched = await prisma.schedule.create({ data: { facilityId: fac.id, date: dateObj, startTime, endTime, durationHrs: 1.5, isAvailable: true } });
        createdSchedules.push({ sched, fac });
      }
    }
  }

  for (let b = 0; b < 40; b++) {
    const user = users[b * 2], { sched, fac } = createdSchedules[b];
    const amount = (user.role === 'STUDENT' ? Number(fac.studentPrice) : user.role === 'STAFF' ? Number(fac.staffPrice) : Number(fac.guestPrice)) + (parseInt(sched.startTime, 10) >= 17 ? Number(fac.peakSurcharge) : 0);
    await prisma.schedule.update({ where: { id: sched.id }, data: { isAvailable: false } });
    const booking = await prisma.booking.create({ data: { userId: user.id, facilityId: fac.id, scheduleId: sched.id, status: b % 2 === 0 ? 'CONFIRMED' : 'CHECKED_IN', qrCodeHash: `G1D-${b + 1}-9f8a7b${1000 + b}`, checkedInAt: b % 2 !== 0 ? new Date() : null } });
    await prisma.transaction.create({ data: { bookingId: booking.id, amount, maintenanceFundCut: amount * 0.2, netFacilityRevenue: amount * 0.8, paymentMethod: user.role === 'EXTERNAL_GUEST' ? 'PAYMOB_CARD' : 'UNIVERSITY_CREDIT', paymentStatus: 'COMPLETED', transactionRef: `TXN-G1D-${10400 + b}` } });
  }
  console.log('DONE: 100 users, 6 facilities, 108 schedules, 40 bookings, and 40 transactions seeded!');
}

populateDatabase().catch(console.error).finally(() => prisma.$disconnect());