const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const prisma = require('../config/db');
const {
  normalizeCampus,
  currencyForCampus,
  validateStrictPhone,
} = require('../utils/campusHelpers');

// Validation Helpers
const validateFullName = (name) => {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) {
    return 'Full name is required.';
  }
  // Allow letters (English, Arabic, Latin extended) and spaces only — reject any digits or special symbols
  if (!/^[A-Za-z\u00C0-\u024F\u0600-\u06FF\s]+$/.test(trimmed) || !/[A-Za-z\u00C0-\u024F\u0600-\u06FF]/.test(trimmed)) {
    return 'Full name must contain letters only.';
  }
  return null;
};

// Strictly 11 numeric digits starting with 0 (e.g. 01012345678)
const validateAndNormalizePhone = (phoneInput) => validateStrictPhone(phoneInput, 'Phone number');

const validatePasswordStrength = (pwd) => {
  const str = String(pwd ?? '');
  if (str.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(str)) {
    return 'Password must contain at least one uppercase letter (A-Z).';
  }
  if (!/[0-9]/.test(str)) {
    return 'Password must contain at least one number (0-9).';
  }
  if (!/[^A-Za-z0-9\s]/.test(str)) {
    return 'Password must contain at least one symbol (e.g. !@#$%^&*).';
  }
  return null;
};

const serializeUser = (u, enrolledPrograms = 0) => {
  const currency = u.currency || currencyForCampus(u.campus);
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    role: u.role,
    campus: u.campus,
    currency,
    universityId: u.universityId,
    faculty: u.faculty,
    phone: u.phone,
    nationalId: u.nationalId,
    universityCredit: Number(u.universityCredit ?? 0),
    penaltyFee: Number(u.penaltyFee ?? 0),
    cancellationCount: u.cancellationCount || 0,
    bannedUntil: u.bannedUntil,
    discountCode: u.discountCode,
    preferredLang: u.preferredLang,
    bonusPoints: u.bonusPoints || 0,
    enrolledPrograms,
  };
};

// POST /api/auth/register
const register = async (req, res) => {
  try {
    const {
      fullName,
      email,
      password,
      role = 'STUDENT',
      campus = 'GIU',
      universityId,
      faculty,
      phone,
      nationalId,
    } = req.body;

    if (!fullName || !email || !password) {
      return res.status(400).json({ message: 'Full name, email, and password are required.' });
    }

    // 1. Validate Full Name (letters and spaces only)
    const nameError = validateFullName(fullName);
    if (nameError) {
      return res.status(400).json({ message: nameError });
    }

    // 2. Validate Phone Number (strictly 11 digits starting with 0)
    const phoneValidation = validateAndNormalizePhone(phone);
    if (phoneValidation.error) {
      return res.status(400).json({ message: phoneValidation.error });
    }
    const cleanPhone = phoneValidation.phone;

    // 3. Validate Password Strength (min 8 chars, 1 uppercase, 1 number, 1 symbol)
    const passwordError = validatePasswordStrength(password);
    if (passwordError) {
      return res.status(400).json({ message: passwordError });
    }

    const cleanEmail = String(email).trim();
    const existingUser = await prisma.user.findUnique({ where: { email: cleanEmail } });
    if (existingUser) {
      return res.status(400).json({ message: 'An account with this email already exists.' });
    }

    // 4. Unique Phone Number check
    const existingPhoneUser = await prisma.user.findFirst({
      where: { phone: cleanPhone },
    });
    if (existingPhoneUser) {
      return res.status(409).json({
        message: 'This phone number is already registered to another account.',
      });
    }

    if (role === 'EXTERNAL_GUEST' && !nationalId) {
      return res.status(400).json({ message: 'National ID or Passport number is required for External Guests.' });
    }

    if ((role === 'STUDENT' || role === 'STAFF' || role === 'COACH') && !universityId) {
      return res.status(400).json({ message: 'University ID is required for Students, Staff, and Coaches.' });
    }

    const cleanUniId = universityId ? String(universityId).trim() : null;
    if (cleanUniId) {
      const existingUniId = await prisma.user.findFirst({
        where: { universityId: cleanUniId },
      });
      if (existingUniId) {
        return res.status(409).json({
          message: 'This University ID is already registered to another account.',
        });
      }
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const finalCampus = role === 'EXTERNAL_GUEST' ? 'GIU' : normalizeCampus(campus);
    const resolvedCurrency = currencyForCampus(finalCampus);

    // Zero starting wallet balance (0.00) for EVERY newly registered user (signup bonus removed)
    const newUser = await prisma.user.create({
      data: {
        fullName: String(fullName).trim(),
        email: cleanEmail,
        passwordHash,
        role,
        campus: finalCampus,
        currency: resolvedCurrency,
        universityId: cleanUniId,
        faculty: faculty ? String(faculty).trim() : null,
        phone: cleanPhone,
        nationalId: nationalId ? String(nationalId).trim() : null,
        universityCredit: 0.00,
      },
    });

    const token = jwt.sign(
      { id: newUser.id, role: newUser.role, campus: newUser.campus, currency: resolvedCurrency },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.status(201).json({
      message: 'Account created successfully! Please sign in.',
      token,
      user: serializeUser(newUser, 0),
    });
  } catch (error) {
    res.status(500).json({ message: 'Registration failed', error: error.message });
  }
};

// POST /api/auth/login
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    let user = await prisma.user.findUnique({ where: { email: String(email || '').trim() } });
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(String(password || ''), user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const expectedCurrency = currencyForCampus(user.campus);
    const updates = {};
    if (user.bannedUntil && new Date(user.bannedUntil) <= new Date()) {
      updates.bannedUntil = null;
    }
    if (user.currency !== expectedCurrency) {
      updates.currency = expectedCurrency;
    }
    if (Object.keys(updates).length > 0) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: updates,
      });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role, campus: user.campus, currency: expectedCurrency },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    const enrolledPrograms = await prisma.programEnrollment.count({
      where: { userId: user.id, status: 'ACTIVE' },
    }).catch(() => 0);

    res.status(200).json({
      message: 'Login successful',
      token,
      user: serializeUser(user, enrolledPrograms),
    });
  } catch (error) {
    res.status(500).json({ message: 'Login failed', error: error.message });
  }
};

// GET /api/auth/me -> fresh account data (wallet balance, currency, penalty, ban, discount code, enrolled programs)
const me = async (req, res) => {
  try {
    if (!req.user?.id) return res.status(401).json({ message: 'Unauthorized' });
    let u = await prisma.user.findUnique({ where: { id: Number(req.user.id) } });
    if (!u) return res.status(404).json({ message: 'User not found' });

    const expectedCurrency = currencyForCampus(u.campus);
    const updates = {};
    if (u.bannedUntil && new Date(u.bannedUntil) <= new Date()) {
      updates.bannedUntil = null;
    }
    if (u.currency !== expectedCurrency) {
      updates.currency = expectedCurrency;
    }
    if (Object.keys(updates).length > 0) {
      u = await prisma.user.update({
        where: { id: u.id },
        data: updates,
      });
    }

    const enrolledPrograms = await prisma.programEnrollment.count({
      where: { userId: u.id, status: 'ACTIVE' },
    }).catch(() => 0);

    res.status(200).json({
      user: serializeUser(u, enrolledPrograms),
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load account', error: error.message });
  }
};

// PATCH /api/auth/profile (Update profile details, campus, language, or password)
const updateProfile = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });

    const existing = await prisma.user.findUnique({ where: { id: userId } });
    if (!existing) return res.status(404).json({ message: 'User not found' });

    const {
      fullName,
      email,
      phone,
      faculty,
      campus,
      universityId,
      preferredLang,
      currentPassword,
      newPassword,
      password,
    } = req.body;

    const updateData = {};

    if (fullName !== undefined && String(fullName).trim()) {
      const nameError = validateFullName(fullName);
      if (nameError) {
        return res.status(400).json({ message: nameError });
      }
      updateData.fullName = String(fullName).trim();
    }

    if (email !== undefined && String(email).trim()) {
      const nextEmail = String(email).trim();
      if (!/^\S+@\S+\.\S+$/.test(nextEmail)) {
        return res.status(400).json({ message: 'Please enter a valid email address.' });
      }
      if (nextEmail !== existing.email) {
        const emailConflict = await prisma.user.findFirst({
          where: { email: nextEmail, NOT: { id: userId } },
        });
        if (emailConflict) {
          return res.status(409).json({ message: 'An account with this email already exists.' });
        }
        updateData.email = nextEmail;
      }
    }

    if (phone !== undefined) {
      if (!phone || !String(phone).trim()) {
        return res.status(400).json({ message: 'Phone number cannot be empty.' });
      }
      const phoneValidation = validateAndNormalizePhone(phone);
      if (phoneValidation.error) {
        return res.status(400).json({ message: phoneValidation.error });
      }
      const cleanPhone = phoneValidation.phone;
      if (cleanPhone !== existing.phone) {
        const phoneConflict = await prisma.user.findFirst({
          where: { phone: cleanPhone, NOT: { id: userId } },
        });
        if (phoneConflict) {
          return res.status(409).json({
            message: 'This phone number is already registered to another account.',
          });
        }
      }
      updateData.phone = cleanPhone;
    }

    if (faculty !== undefined) updateData.faculty = faculty ? String(faculty).trim() : null;
    if (campus !== undefined && ['GIU', 'GUC', 'BERLIN', 'ULM'].includes(String(campus).toUpperCase())) {
      const nextCampus = normalizeCampus(campus);
      updateData.campus = nextCampus;
      updateData.currency = currencyForCampus(nextCampus);
    }
    if (universityId !== undefined && universityId !== existing.universityId) {
      const nextUniId = universityId ? String(universityId).trim() : null;
      if (nextUniId) {
        const uniConflict = await prisma.user.findFirst({
          where: { universityId: nextUniId, NOT: { id: userId } },
        });
        if (uniConflict) {
          return res.status(409).json({
            message: 'This University ID is already registered to another account.',
          });
        }
      }
      updateData.universityId = nextUniId;
    }
    if (preferredLang !== undefined) updateData.preferredLang = String(preferredLang);

    const nextPass = newPassword || password;
    if (nextPass) {
      if (currentPassword) {
        const valid = await bcrypt.compare(String(currentPassword), existing.passwordHash);
        if (!valid) {
          return res.status(400).json({ message: 'Current password is incorrect.' });
        }
      }
      const passErr = validatePasswordStrength(nextPass);
      if (passErr) {
        return res.status(400).json({ message: passErr });
      }
      updateData.passwordHash = await bcrypt.hash(String(nextPass), 10);
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: updateData,
    });

    const enrolledPrograms = await prisma.programEnrollment.count({
      where: { userId: updated.id, status: 'ACTIVE' },
    }).catch(() => 0);

    res.status(200).json({
      message: 'Profile and settings updated successfully.',
      user: serializeUser(updated, enrolledPrograms),
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to update profile', error: error.message });
  }
};

// POST /api/wallet/topup (Add money to user's Wallet / universityCredit via Visa Card — respects EUR/EGP!)
const topUpWallet = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.body?.userId);
    if (!userId) {
      return res.status(401).json({ message: 'Please sign in to top up your wallet.' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ message: 'User account not found.' });
    }

    const currency = user.currency || currencyForCampus(user.campus);

    const {
      amount,
      cardHolderName,
      holder,
      cardNumber,
      number,
      expiry,
      cvv,
    } = req.body || {};

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 10 || numAmount > 50000) {
      return res.status(400).json({
        message: `Top-up amount must be a positive number between 10 and 50,000 ${currency}.`,
      });
    }

    const cleanHolder = String(cardHolderName || holder || '').trim();
    if (cleanHolder.length < 3) {
      return res.status(400).json({ message: 'Please enter the cardholder name (at least 3 characters).' });
    }

    const cleanCardNumber = String(cardNumber || number || '').replace(/\D/g, '');
    if (cleanCardNumber.length !== 16) {
      return res.status(400).json({ message: 'Visa card number must be 16 digits.' });
    }

    const cleanExpiry = String(expiry || '').trim();
    const expMatch = /^(\d{2})\/(\d{2})$/.exec(cleanExpiry);
    if (!expMatch) {
      return res.status(400).json({ message: 'Please enter a valid expiry date in MM/YY format.' });
    }
    const expMonth = parseInt(expMatch[1], 10);
    const expYear = 2000 + parseInt(expMatch[2], 10);
    const now = new Date();
    const validExp =
      expMonth >= 1 &&
      expMonth <= 12 &&
      (expYear > now.getFullYear() || (expYear === now.getFullYear() && expMonth >= now.getMonth() + 1));
    if (!validExp) {
      return res.status(400).json({ message: 'Your card expiry date must be a valid future MM/YY date.' });
    }

    const cleanCvv = String(cvv || '').replace(/\D/g, '');
    if (cleanCvv.length !== 3) {
      return res.status(400).json({ message: 'CVV must be 3 digits.' });
    }

    const last4 = cleanCardNumber.slice(-4);
    const roundedAmount = Number(numAmount.toFixed(2));

    const { updatedUser, txRecord } = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          universityCredit: { increment: roundedAmount },
        },
      });

      const createdTx = await tx.transaction.create({
        data: {
          userId,
          bookingId: null,
          campus: user.campus,
          currency,
          transactionType: 'TOPUP',
          amount: roundedAmount,
          maintenanceFundCut: 0,
          netFacilityRevenue: 0,
          paymentMethod: 'VISA',
          paymentMethodType: 'VISA',
          paymentStatus: 'PAID',
          transactionRef: `TOPUP-VISA-${last4}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          description: `Visa Top-Up •••• ${last4}`,
        },
      });

      return { updatedUser: updated, txRecord: createdTx };
    });

    res.status(200).json({
      message: `Added ${currency} ${roundedAmount.toFixed(2)} to your wallet via Visa •••• ${last4}.`,
      currency,
      amountAdded: roundedAmount,
      universityCredit: Number(updatedUser.universityCredit),
      user: {
        id: updatedUser.id,
        fullName: updatedUser.fullName,
        email: updatedUser.email,
        role: updatedUser.role,
        campus: updatedUser.campus,
        currency,
        universityCredit: Number(updatedUser.universityCredit),
        penaltyFee: Number(updatedUser.penaltyFee),
        bonusPoints: updatedUser.bonusPoints || 0,
      },
      transaction: {
        id: `topup-${txRecord.id}`,
        rawId: txRecord.id,
        title: `Visa Top-Up •••• ${last4}`,
        description: txRecord.description,
        amount: Number(txRecord.amount),
        price: Number(txRecord.amount),
        currency,
        paymentMethod: `Visa •••• ${last4}`,
        paymentStatus: txRecord.paymentStatus,
        transactionRef: txRecord.transactionRef,
        createdAt: txRecord.createdAt,
        startsAt: txRecord.createdAt,
        isTopUp: true,
      },
    });
  } catch (error) {
    res.status(500).json({ message: 'Wallet top-up failed', error: error.message });
  }
};

// GET /api/wallet/transactions (Fetch ONLY user's wallet top-up history — excludes program/event payments!)
const getWalletTransactions = async (req, res) => {
  try {
    const userId = Number(req.user?.id || req.query?.userId);
    if (!userId) {
      return res.status(200).json({ count: 0, data: [] });
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { campus: true, currency: true } });
    const defaultCurrency = user?.currency || currencyForCampus(user?.campus);

    const txs = await prisma.transaction.findMany({
      where: {
        userId,
        bookingId: null,
        OR: [
          { transactionType: 'TOPUP' },
          { transactionRef: { startsWith: 'TOPUP-' } },
          { description: { contains: 'Top-Up' } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });

    const data = txs.map((t) => ({
      id: `topup-${t.id}`,
      rawId: t.id,
      title: t.description || 'Visa Wallet Top-Up',
      description: t.description || 'Visa Wallet Top-Up',
      amount: Number(t.amount),
      price: Number(t.amount),
      currency: t.currency || defaultCurrency,
      paymentMethod: t.description || 'Visa Card',
      paymentStatus: t.paymentStatus,
      transactionRef: t.transactionRef,
      createdAt: t.createdAt,
      startsAt: t.createdAt,
      isTopUp: true,
    }));

    res.status(200).json({
      message: 'Wallet transactions fetched successfully',
      count: data.length,
      data,
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to load wallet transactions', error: error.message });
  }
};

module.exports = {
  register,
  login,
  me,
  updateProfile,
  topUpWallet,
  getWalletTransactions,
  validateFullName,
  validateAndNormalizePhone,
  validatePasswordStrength,
};
