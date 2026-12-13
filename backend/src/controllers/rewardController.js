const prisma = require('../config/db');
const {
  currencyForCampus,
  extractOfferCodeFromDescription,
  resolveOfferCode,
  parseDiscountPercent,
  isOfferExpired,
  audienceAllowsRole,
  normalizeAppliesTo,
  validateAndResolveDiscount,
} = require('../utils/campusHelpers');

const DEFAULT_REWARD_ITEMS = [
  {
    title: '20% Off Your Next Booking',
    description: '20% off with code WELCOME20',
    code: 'WELCOME20',
    discountPercent: 20,
    oneUsePerUser: true,
    pointsCost: 100,
    rewardType: 'DISCOUNT_CODE',
    rewardValue: '20',
    tierRequired: 'none',
    audience: 'ALL',
    stock: 150,
    isActive: true,
  },
  {
    title: 'Late Cancellation Penalty Waiver',
    description: 'Clears any active late-cancellation penalty fee and immediately lifts any temporary booking pause.',
    pointsCost: 150,
    rewardType: 'PENALTY_WAIVER',
    rewardValue: 'WAIVE-PENALTY',
    tierRequired: 'none',
    audience: 'ALL',
    stock: 100,
    isActive: true,
  },
  {
    title: '100 EGP University Wallet Top-Up',
    description: 'Instant +100 EGP credit added directly to your TripleG1D University Credit balance.',
    pointsCost: 250,
    rewardType: 'WALLET_CREDIT',
    rewardValue: '100',
    tierRequired: 'none',
    audience: 'INTERNAL',
    stock: 80,
    isActive: true,
  },
  {
    title: '250 EGP Athlete Credit Grant',
    description: 'Adds +250 EGP directly to your University Credit balance for courts or training programs.',
    pointsCost: 500,
    rewardType: 'WALLET_CREDIT',
    rewardValue: '250',
    tierRequired: 'none',
    audience: 'INTERNAL',
    stock: 40,
    isActive: true,
  },
];

const ensureDefaultRewardsSeeded = async () => {
  const count = await prisma.rewardItem.count();
  if (count === 0) {
    await prisma.rewardItem.createMany({ data: DEFAULT_REWARD_ITEMS });
  }
};

// Pure points calculation based on completed sessions + bonus points minus spent redemptions
const computeUserPoints = async (userId) => {
  if (!userId) return { earnedPoints: 0, redeemedPoints: 0, availablePoints: 0, completedSessions: 0, bonusPoints: 0 };

  const [user, bookings, redemptions] = await Promise.all([
    prisma.user.findUnique({ where: { id: Number(userId) } }),
    prisma.booking.findMany({
      where: {
        userId: Number(userId),
        status: { in: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'] },
      },
      include: { schedule: true, secondSchedule: true },
    }),
    prisma.rewardRedemption.findMany({
      where: { userId: Number(userId) },
    }),
  ]);

  const now = Date.now();
  let completedSessions = 0;
  bookings.forEach((b) => {
    if (b.status === 'COMPLETED' || b.status === 'CHECKED_IN') {
      completedSessions += 1;
    } else if (b.schedule) {
      const dateStr = (
        b.schedule.date instanceof Date
          ? b.schedule.date.toISOString()
          : String(b.schedule.date)
      ).slice(0, 10);
      const endTime = b.secondSchedule?.endTime || b.schedule.endTime || '23:59';
      const endsAt = new Date(`${dateStr}T${endTime}:00+02:00`).getTime();
      if (!Number.isNaN(endsAt) && endsAt <= now) completedSessions += 1;
    }
  });

  const sessionPoints = completedSessions * 50;
  const bonus = Number(user?.bonusPoints || 0);
  const earnedPoints = sessionPoints + bonus;
  const redeemedPoints = redemptions.reduce((sum, r) => sum + Number(r.pointsSpent || 0), 0);
  const availablePoints = Math.max(0, earnedPoints - redeemedPoints);

  return {
    earnedPoints,
    redeemedPoints,
    availablePoints,
    completedSessions,
    bonusPoints: bonus,
  };
};

// Format a RewardItem joined with the logged-in user's persistent TiDB claim state
const formatRewardItemForUser = (item, myRedemptions = []) => {
  const myClaim = myRedemptions.find((r) => Number(r.rewardItemId) === Number(item.id)) || null;
  const sharedCode = resolveOfferCode(item);
  const discountPercent =
    item.rewardType === 'DISCOUNT_CODE'
      ? (item.discountPercent || parseDiscountPercent(item.rewardValue, 20))
      : null;

  return {
    ...item,
    code: myClaim?.codeIssued || sharedCode,
    discountPercent,
    appliesTo: normalizeAppliesTo(item.appliesTo || 'ALL'),
    oneUsePerUser: item.oneUsePerUser !== false,
    claimed: Boolean(myClaim),
    isClaimed: Boolean(myClaim),
    used: Boolean(myClaim?.isUsed),
    isUsed: Boolean(myClaim?.isUsed),
    usedAt: myClaim?.usedAt || null,
    claimedAt: myClaim?.redeemedAt || null,
    redemptionId: myClaim?.id || null,
    isExpired: isOfferExpired(item.expiresAt),
  };
};

// GET /api/rewards (and GET /api/offers)
const getRewardsDashboard = async (req, res) => {
  try {
    await ensureDefaultRewardsSeeded();
    const userId = req.user?.id || req.query?.userId;
    let requesterRole = req.user?.role || null;

    if (userId && !requesterRole) {
      const u = await prisma.user.findUnique({ where: { id: Number(userId) }, select: { role: true } });
      requesterRole = u?.role || null;
    }

    const isAdmin = String(requesterRole || '').toUpperCase() === 'ADMIN';

    const [rawItems, pointsSummary, myRedemptions, allRedemptions] = await Promise.all([
      prisma.rewardItem.findMany({
        where: { isActive: true },
        orderBy: [{ createdAt: 'desc' }, { pointsCost: 'asc' }],
      }),
      computeUserPoints(userId),
      userId
        ? prisma.rewardRedemption.findMany({
          where: { userId: Number(userId) },
          include: { rewardItem: true },
          orderBy: { redeemedAt: 'desc' },
        })
        : [],
      prisma.rewardRedemption.findMany({
        include: {
          user: { select: { id: true, fullName: true, email: true, campus: true, role: true } },
          rewardItem: true,
        },
        orderBy: { redeemedAt: 'desc' },
        take: 30,
      }),
    ]);

    // Filter out expired offers automatically for members (and expired DISCOUNT_CODE offers)
    const filteredItems = rawItems.filter((item) => {
      if (isOfferExpired(item.expiresAt)) return false;
      if (!isAdmin && requesterRole && item.rewardType === 'DISCOUNT_CODE' && !audienceAllowsRole(item.audience, requesterRole)) {
        return false;
      }
      return true;
    });

    const items = filteredItems.map((item) => formatRewardItemForUser(item, myRedemptions));
    const offers = items.filter((i) => i.rewardType === 'DISCOUNT_CODE');
    const formattedMyRedemptions = myRedemptions.map((r) => ({
      ...r,
      offerId: String(r.rewardItemId),
      title: r.rewardItem?.title || 'Offer',
      code: r.codeIssued || resolveOfferCode(r.rewardItem),
      discountPercent: r.discountPercent || r.rewardItem?.discountPercent || parseDiscountPercent(r.rewardItem?.rewardValue, 20),
      appliesTo: normalizeAppliesTo(r.appliesTo || r.rewardItem?.appliesTo || 'ALL'),
      expiresAt: r.expiresAt || r.rewardItem?.expiresAt || null,
      used: Boolean(r.isUsed),
      isUsed: Boolean(r.isUsed),
      claimed: true,
      isClaimed: true,
    }));

    res.status(200).json({
      message: 'Rewards catalog and points fetched successfully',
      pointsSummary,
      items,
      offers,
      myRedemptions: formattedMyRedemptions,
      myClaims: formattedMyRedemptions,
      allRedemptions,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load rewards', error: error.message });
  }
};

// GET /api/offers/my (Logged-in user's claimed offers persisted in TiDB Cloud)
const getMyOffers = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.query?.userId);
    if (!userId) {
      return res.status(200).json({ count: 0, data: [], myClaims: [] });
    }

    const redemptions = await prisma.rewardRedemption.findMany({
      where: { userId },
      include: { rewardItem: true },
      orderBy: { redeemedAt: 'desc' },
    });

    const data = redemptions.map((r) => ({
      id: r.id,
      rewardItemId: r.rewardItemId,
      offerId: String(r.rewardItemId),
      title: r.rewardItem?.title || 'Discount Offer',
      description: r.rewardItem?.description || '',
      code: r.codeIssued || resolveOfferCode(r.rewardItem),
      discountPercent: r.discountPercent || r.rewardItem?.discountPercent || parseDiscountPercent(r.rewardItem?.rewardValue, 20),
      appliesTo: normalizeAppliesTo(r.appliesTo || r.rewardItem?.appliesTo || 'ALL'),
      pointsSpent: r.pointsSpent,
      expiresAt: r.expiresAt || r.rewardItem?.expiresAt || null,
      isExpired: isOfferExpired(r.expiresAt || r.rewardItem?.expiresAt),
      claimed: true,
      isClaimed: true,
      used: Boolean(r.isUsed),
      isUsed: Boolean(r.isUsed),
      usedAt: r.usedAt,
      claimedAt: r.redeemedAt,
    }));

    res.status(200).json({
      count: data.length,
      data,
      myClaims: data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load claimed offers', error: error.message });
  }
};

// POST /api/rewards/redeem (and POST /api/offers/claim, POST /api/offers/:id/claim)
// Atomically deducts points, prevents duplicate claiming (HTTP 409), and persists RewardRedemption in TiDB Cloud
const redeemReward = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    const rewardItemId = Number(req.params?.id || req.body?.rewardItemId || req.body?.offerId || req.body?.id || 0);

    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to claim or redeem rewards.' });
    }
    if (!rewardItemId) {
      return res.status(400).json({ message: 'Valid offer / rewardItemId is required.' });
    }

    const [user, item, pointsSummary] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.rewardItem.findUnique({ where: { id: rewardItemId } }),
      computeUserPoints(userId),
    ]);

    if (!user) return res.status(404).json({ message: 'User not found.' });
    if (!item || !item.isActive) return res.status(404).json({ message: 'Reward offer not found.' });
    if (isOfferExpired(item.expiresAt)) {
      return res.status(400).json({ message: 'This offer has expired and can no longer be claimed.' });
    }
    if (!audienceAllowsRole(item.audience, user.role)) {
      return res.status(403).json({ message: 'This offer is not available for your account type.' });
    }
    if (item.stock <= 0) {
      return res.status(400).json({ message: 'This reward is currently out of stock.' });
    }

    // Prevent claiming the same offer twice -> HTTP 409
    const alreadyClaimed = await prisma.rewardRedemption.findFirst({
      where: { userId, rewardItemId: item.id },
    });
    if (alreadyClaimed) {
      return res.status(409).json({
        message: 'You have already claimed this offer.',
        code: alreadyClaimed.codeIssued || resolveOfferCode(item),
        claimed: true,
        isClaimed: true,
        used: Boolean(alreadyClaimed.isUsed),
        isUsed: Boolean(alreadyClaimed.isUsed),
      });
    }

    if (pointsSummary.availablePoints < item.pointsCost) {
      return res.status(400).json({
        message: `Not enough points. You need ${item.pointsCost} pts, but have ${pointsSummary.availablePoints} pts available.`,
      });
    }

    const sharedCode = resolveOfferCode(item);
    const discountPercent =
      item.rewardType === 'DISCOUNT_CODE'
        ? (item.discountPercent || parseDiscountPercent(item.rewardValue, 20))
        : null;

    const codeIssued = item.rewardType === 'DISCOUNT_CODE'
      ? (sharedCode || `TG-${Math.random().toString(36).substring(2, 10).toUpperCase()}`)
      : `${item.rewardType}-${Date.now().toString().slice(-5)}`;

    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        // Double-check inside transaction to avoid race condition
        const raceCheck = await tx.rewardRedemption.findFirst({
          where: { userId, rewardItemId: item.id },
        });
        if (raceCheck) {
          const err = new Error('You have already claimed this offer.');
          err.statusCode = 409;
          throw err;
        }

        await tx.rewardItem.update({
          where: { id: item.id },
          data: { stock: { decrement: 1 } },
        });

        const redemption = await tx.rewardRedemption.create({
          data: {
            userId,
            rewardItemId: item.id,
            pointsSpent: item.pointsCost,
            codeIssued,
            discountPercent: discountPercent || 0,
            appliesTo: normalizeAppliesTo(item.appliesTo || 'ALL'),
            expiresAt: item.expiresAt || null,
            isUsed: item.rewardType !== 'DISCOUNT_CODE',
            usedAt: item.rewardType !== 'DISCOUNT_CODE' ? new Date() : null,
          },
          include: { rewardItem: true },
        });

        const userUpdate = {};
        if (item.rewardType === 'DISCOUNT_CODE') {
          userUpdate.discountCode = codeIssued;
        } else if (item.rewardType === 'WALLET_CREDIT') {
          userUpdate.universityCredit = { increment: Number(item.rewardValue || 100) };
        } else if (item.rewardType === 'PENALTY_WAIVER') {
          userUpdate.penaltyFee = 0;
          userUpdate.bannedUntil = null;
        }

        const updatedUser = Object.keys(userUpdate).length > 0
          ? await tx.user.update({ where: { id: userId }, data: userUpdate })
          : user;

        return { redemption, updatedUser };
      });
    } catch (txErr) {
      return res.status(txErr.statusCode || 400).json({ message: txErr.message });
    }

    const updatedPoints = await computeUserPoints(userId);

    res.status(201).json({
      message: `Claimed "${item.title}"!`,
      code: codeIssued,
      discountPercent,
      appliesTo: normalizeAppliesTo(item.appliesTo || 'ALL'),
      claimed: true,
      isClaimed: true,
      used: Boolean(result.redemption.isUsed),
      isUsed: Boolean(result.redemption.isUsed),
      redemption: result.redemption,
      pointsSummary: updatedPoints,
      user: {
        id: result.updatedUser.id,
        universityCredit: Number(result.updatedUser.universityCredit),
        discountCode: result.updatedUser.discountCode,
        penaltyFee: Number(result.updatedUser.penaltyFee),
        bannedUntil: result.updatedUser.bannedUntil,
        bonusPoints: result.updatedUser.bonusPoints,
        currency: currencyForCampus(result.updatedUser.campus),
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to claim reward', error: error.message });
  }
};

// POST /api/rewards/validate-code (Preview / verify a promo code & compute discounted total before checkout)
const validateDiscountCode = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to validate a discount code.' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: 'User account not found.' });
    }

    const rawCode = req.body?.code || req.body?.discountCode || req.body?.promoCode || '';
    if (!String(rawCode).trim()) {
      return res.status(400).json({ message: 'Please enter a discount code.' });
    }

    const subtotal = Number(req.body?.amount ?? req.body?.subtotal ?? 100);
    const checkoutType = req.body?.checkoutType || req.body?.appliesTo || req.body?.scope || req.body?.context || null;
    const result = await validateAndResolveDiscount(prisma, {
      user,
      rawCode,
      subtotal: Number.isFinite(subtotal) && subtotal >= 0 ? subtotal : 100,
      checkoutType,
    });

    if (result.error) {
      return res.status(result.status || 400).json({
        valid: false,
        message: result.error,
      });
    }

    res.status(200).json({
      valid: true,
      message: `Discount code ${result.code} applied (${result.discountPercent}% off).`,
      code: result.code,
      appliesTo: result.appliesTo || 'ALL',
      offerTitle: result.offerTitle,
      discountPercent: result.discountPercent,
      discountAmount: result.discountAmount,
      discountedTotal: result.finalTotal,
      expiresAt: result.expiresAt,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to validate discount code', error: error.message });
  }
};

// POST /api/rewards/items (Admin creates a new reward item / offer)
const createRewardItem = async (req, res) => {
  try {
    const {
      title,
      description,
      code,
      promoCode,
      oneUsePerUser = true,
      pointsCost = 100,
      rewardType = 'DISCOUNT_CODE',
      rewardValue,
      discountPercent,
      tierRequired = 'none',
      audience = 'ALL',
      appliesTo = 'ALL',
      expiresAt = null,
      stock = 100000,
    } = req.body;

    if (!title || !description) {
      return res.status(400).json({ message: 'Title and description are required.' });
    }

    const normalizedType = String(rewardType || 'DISCOUNT_CODE').toUpperCase();
    const resolvedValue = rewardValue !== undefined
      ? String(rewardValue).trim()
      : (discountPercent !== undefined ? String(discountPercent).trim() : '20');

    // Extract code from explicit req.body.code OR description ("20% off with code SUMMER20") OR non-numeric rewardValue
    const explicitCode = String(code || promoCode || '').trim().toUpperCase();
    const extractedCode = extractOfferCodeFromDescription(description);
    const valueAsCode = !/^\d+(\.\d+)?%?$/.test(resolvedValue) && /^[A-Z0-9_-]{3,30}$/i.test(resolvedValue)
      ? resolvedValue.toUpperCase()
      : null;

    const resolvedCode = normalizedType === 'DISCOUNT_CODE'
      ? (explicitCode || extractedCode || valueAsCode || `TG${Date.now().toString().slice(-6)}`)
      : (explicitCode || null);

    const resolvedDiscountPercent = normalizedType === 'DISCOUNT_CODE'
      ? parseDiscountPercent(discountPercent ?? resolvedValue, 20)
      : null;

    const item = await prisma.rewardItem.create({
      data: {
        title: String(title).trim(),
        description: String(description).trim(),
        code: resolvedCode,
        discountPercent: resolvedDiscountPercent,
        oneUsePerUser: Boolean(oneUsePerUser),
        pointsCost: Number(pointsCost),
        rewardType: normalizedType,
        rewardValue: resolvedValue,
        tierRequired: String(tierRequired || 'none').toLowerCase(),
        audience: audience ? String(audience).toUpperCase() : 'ALL',
        appliesTo: normalizeAppliesTo(appliesTo),
        expiresAt: expiresAt ? String(expiresAt).trim() : null,
        stock: Number(stock || 100000),
        isActive: true,
      },
    });

    res.status(201).json({
      message: 'Reward item added to catalog.',
      item: {
        ...item,
        code: resolvedCode,
        discountPercent: resolvedDiscountPercent,
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to create reward item', error: error.message });
  }
};

// PATCH /api/rewards/items/:id (Admin updates a reward item)
const updateRewardItem = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      title,
      description,
      code,
      promoCode,
      oneUsePerUser,
      pointsCost,
      rewardType,
      rewardValue,
      discountPercent,
      tierRequired,
      audience,
      appliesTo,
      expiresAt,
      stock,
      isActive,
    } = req.body;

    const data = {};
    if (title !== undefined) data.title = String(title).trim();
    if (description !== undefined) {
      data.description = String(description).trim();
      if (code === undefined && promoCode === undefined) {
        const extracted = extractOfferCodeFromDescription(description);
        if (extracted) data.code = extracted;
      }
    }
    if (code !== undefined || promoCode !== undefined) {
      const nextCode = String(code ?? promoCode ?? '').trim().toUpperCase();
      data.code = nextCode || null;
    }
    if (oneUsePerUser !== undefined) data.oneUsePerUser = Boolean(oneUsePerUser);
    if (pointsCost !== undefined) data.pointsCost = Number(pointsCost);
    if (rewardType !== undefined) data.rewardType = String(rewardType).toUpperCase();
    if (rewardValue !== undefined) data.rewardValue = String(rewardValue);
    else if (discountPercent !== undefined) data.rewardValue = String(discountPercent);
    if (discountPercent !== undefined) {
      data.discountPercent = parseDiscountPercent(discountPercent, 20);
    }
    if (tierRequired !== undefined) data.tierRequired = String(tierRequired).toLowerCase();
    if (audience !== undefined) data.audience = audience ? String(audience).toUpperCase() : 'ALL';
    if (appliesTo !== undefined) data.appliesTo = normalizeAppliesTo(appliesTo);
    if (expiresAt !== undefined) data.expiresAt = expiresAt ? String(expiresAt).trim() : null;
    if (stock !== undefined) data.stock = Number(stock);
    if (isActive !== undefined) data.isActive = Boolean(isActive);

    const item = await prisma.rewardItem.update({
      where: { id },
      data,
    });

    res.status(200).json({ message: 'Reward item updated.', item });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update reward item', error: error.message });
  }
};

// DELETE /api/rewards/items/:id (Admin deletes a reward item)
const deleteRewardItem = async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    await prisma.$transaction(async (tx) => {
      await tx.rewardRedemption.deleteMany({ where: { rewardItemId: id } });
      await tx.rewardItem.delete({ where: { id } });
    });
    res.status(200).json({ message: 'Reward item removed.' });
  } catch (error) {
    res.status(500).json({ message: 'Failed to delete reward item', error: error.message });
  }
};

// POST /api/rewards/grant (Admin grants bonus points, discount code, or credit to a user)
const grantUserReward = async (req, res) => {
  try {
    const { userId, email, bonusPoints = 0, discountCode, addCredit = 0 } = req.body;

    let targetUser = null;
    if (userId) {
      targetUser = await prisma.user.findUnique({ where: { id: Number(userId) } });
    } else if (email) {
      targetUser = await prisma.user.findUnique({ where: { email: String(email).trim() } });
    }

    if (!targetUser) {
      return res.status(404).json({ message: 'Target user not found.' });
    }

    const updateData = {};
    if (Number(bonusPoints) !== 0) {
      updateData.bonusPoints = { increment: Number(bonusPoints) };
    }
    if (discountCode !== undefined && String(discountCode).trim() !== '') {
      updateData.discountCode = String(discountCode).trim().toUpperCase();
    }
    if (Number(addCredit) !== 0) {
      updateData.universityCredit = { increment: Number(addCredit) };
    }

    const updated = await prisma.user.update({
      where: { id: targetUser.id },
      data: updateData,
    });

    res.status(200).json({
      message: `Granted reward to ${updated.fullName}.`,
      user: {
        ...updated,
        currency: updated.currency || currencyForCampus(updated.campus),
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to grant reward', error: error.message });
  }
};

module.exports = {
  getRewardsDashboard,
  getMyOffers,
  redeemReward,
  validateDiscountCode,
  createRewardItem,
  updateRewardItem,
  deleteRewardItem,
  grantUserReward,
};
