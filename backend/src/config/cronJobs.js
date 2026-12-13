const cron = require('node-cron');
const prisma = require('./db');

// Shared helper: release expired or orphaned PENDING_PAYMENT holds and unlock their schedule slots
async function releaseStalePendingHolds({ includeAllUnpaidOrphans = false } = {}) {
  const now = new Date();
  const where = includeAllUnpaidOrphans
    ? {
      status: 'PENDING_PAYMENT',
      transaction: { is: null },
      OR: [
        { lockedUntil: { lte: now } },
        { lockedUntil: null },
      ],
    }
    : {
      status: 'PENDING_PAYMENT',
      OR: [
        { lockedUntil: { lte: now } },
        { lockedUntil: null },
      ],
    };

  const staleBookings = await prisma.booking.findMany({
    where,
    include: { transaction: { select: { id: true } } },
  });

  if (staleBookings.length === 0) return 0;

  let releasedCount = 0;
  for (const booking of staleBookings) {
    if (booking.transaction) continue;
    const slotsToRelease = [booking.scheduleId, booking.secondScheduleId].filter(Boolean);
    try {
      await prisma.$transaction(async (tx) => {
        await tx.staffTask.deleteMany({ where: { bookingId: booking.id } });
        await tx.booking.delete({ where: { id: booking.id } });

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
      });
      releasedCount += 1;
    } catch {
      // Ignore concurrent deletion
    }
  }
  return releasedCount;
}

function initCronJobs() {
  // Startup cleanup: Clear any expired bans & release any stale/orphaned unpaid PENDING_PAYMENT holds
  prisma.user
    .updateMany({
      where: { bannedUntil: { lte: new Date() } },
      data: { bannedUntil: null },
    })
    .catch(() => {});

  releaseStalePendingHolds({ includeAllUnpaidOrphans: true })
    .then((count) => {
      if (count > 0) {
        console.log(`[Startup] Cleaned up ${count} stale/orphaned unpaid PENDING_PAYMENT hold(s) and unlocked their slots.`);
      }
    })
    .catch((err) => {
      console.error('[Startup Cleanup Error]:', err.message);
    });

  // 1. The 60-Second Slot Cleaner (Releases expired 5-minute holds & lifts expired 1-day bans)
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();
      await prisma.user.updateMany({
        where: { bannedUntil: { lte: now } },
        data: { bannedUntil: null },
      });

      const released = await releaseStalePendingHolds();
      if (released > 0) {
        console.log(`[Cron] Released ${released} expired unpaid slot hold(s) back to public pool.`);
      }
    } catch (error) {
      console.error('[Cron Error] Slot cleaner failed:', error.message);
    }
  });

  // 2. Midnight 21-Day Inactivity Re-Engagement Job
  cron.schedule('0 0 * * *', async () => {
    try {
      const twentyOneDaysAgo = new Date();
      twentyOneDaysAgo.setDate(twentyOneDaysAgo.getDate() - 21);

      const inactiveUsers = await prisma.user.findMany({
        where: {
          role: { in: ['STUDENT', 'STAFF'] },
          bookings: {
            every: {
              createdAt: { lt: twentyOneDaysAgo },
            },
          },
        },
        take: 50,
      });

      if (inactiveUsers.length > 0) {
        for (const user of inactiveUsers) {
          await prisma.user.update({
            where: { id: user.id },
            data: { discountCode: 'WELCOME-BACK-20' },
          });
        }
        console.log(`[Cron] Assigned 20% welcome-back discount to ${inactiveUsers.length} inactive users.`);
      }
    } catch (error) {
      console.error('[Cron Error] Inactivity job failed:', error.message);
    }
  });

  console.log('⏰ Automated Background Cron Jobs Initialized.');
}

module.exports = { initCronJobs, releaseStalePendingHolds };
