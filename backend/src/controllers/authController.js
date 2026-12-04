import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { timingSafeEqual } from 'node:crypto';
import User from '../models/User.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const publicUser = (user) => ({ id: user._id, name: user.name, email: user.email, role: user.role });
function makeToken(user) { return jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }); }

export const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  if (!name?.trim() || !email?.trim() || !password) return res.status(400).json({ message: 'Name, email and password are required.' });
  if (password.length < 8) return res.status(400).json({ message: 'Password must contain at least 8 characters.' });
  if (await User.exists({ email: email.toLowerCase().trim() })) return res.status(409).json({ message: 'An account with this email already exists.' });
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name: name.trim(), email: email.toLowerCase().trim(), passwordHash, role: 'citizen' });
  res.status(201).json({ token: makeToken(user), user: publicUser(user) });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const user = await User.findOne({ email: email?.toLowerCase().trim() }).select('+passwordHash');
  if (!user || !(await bcrypt.compare(password || '', user.passwordHash))) return res.status(401).json({ message: 'Invalid email or password.' });
  res.json({ token: makeToken(user), user: publicUser(user) });
});
export const me = asyncHandler(async (req, res) => res.json({ user: publicUser(req.user) }));


// One-time owner bootstrap. The setup key must be configured privately in backend/.env.
export const setupAdmin = asyncHandler(async (req, res) => {
  const { name, email, password, setupKey } = req.body;
  const configuredKey = process.env.ADMIN_SETUP_KEY || '';
  if (configuredKey.length < 32) return res.status(404).json({ message: 'Admin setup is not enabled. Configure ADMIN_SETUP_KEY in backend/.env first.' });
  const suppliedKey = String(setupKey || '');
  const suppliedBuffer = Buffer.from(suppliedKey);
  const configuredBuffer = Buffer.from(configuredKey);
  const keyMatches = suppliedBuffer.length === configuredBuffer.length && timingSafeEqual(suppliedBuffer, configuredBuffer);
  if (!keyMatches) return res.status(403).json({ message: 'The admin setup key is incorrect.' });
  if (!name?.trim() || !email?.trim() || !password) return res.status(400).json({ message: 'Name, email and password are required.' });
  if (password.length < 12) return res.status(400).json({ message: 'Admin password must contain at least 12 characters.' });
  const normalizedEmail = email.toLowerCase().trim();
  if (await User.exists({ role: 'admin' })) return res.status(409).json({ message: 'An administrator already exists. Use the normal login page.' });

  // A unique MongoDB marker makes setup single-use even if two requests arrive together.
  const setupCollection = mongoose.connection.collection('systemsettings');
  try {
    await setupCollection.insertOne({ _id: 'citylens-admin-bootstrap', createdAt: new Date() });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Admin setup has already been used. Please sign in instead.' });
    throw error;
  }

  try {
    if (await User.exists({ email: normalizedEmail })) {
      await setupCollection.deleteOne({ _id: 'citylens-admin-bootstrap' });
      return res.status(409).json({ message: 'An account with this email already exists. Use another email.' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash, role: 'admin' });
    res.status(201).json({ token: makeToken(user), user: publicUser(user) });
  } catch (error) {
    await setupCollection.deleteOne({ _id: 'citylens-admin-bootstrap' });
    if (error.code === 11000) return res.status(409).json({ message: 'An account with this email already exists.' });
    throw error;
  }
});
