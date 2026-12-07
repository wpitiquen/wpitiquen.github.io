'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const store = require('./store');
const { timingSafeEqualStr } = require('./util');

const scrypt = promisify(crypto.scrypt);
// scrypt N=2^16, r=8, p=2 is one of OWASP's recommended settings; it uses 64 MB per hash so it fits a 256 MB server.
const SCRYPT = { N: 2 ** 16, r: 8, p: 2, maxmem: 160 * 1024 * 1024 };
const KEYLEN = 64;
const MIN_PASSWORD = 12;

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password).normalize('NFKC'), salt, KEYLEN, SCRYPT);
  return { algo: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: salt.toString('base64'), hash: key.toString('base64') };
}

// A dummy record so failed logins for "no account" take the same time as a wrong password.
let dummy;
async function verifyPassword(password, rec) {
  if (!rec) { dummy ||= await hashPassword('x'.repeat(16)); rec = dummy; }
  const key = await scrypt(String(password).normalize('NFKC'), Buffer.from(rec.salt, 'base64'), KEYLEN,
    { N: rec.N, r: rec.r, p: rec.p, maxmem: SCRYPT.maxmem });
  const want = Buffer.from(rec.hash, 'base64');
  return key.length === want.length && crypto.timingSafeEqual(key, want) && rec !== dummy;
}

function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 256) return 'Password is too long.';
  if (/^(.)\1+$/.test(pw)) return 'Password is too simple.';
  return null;
}

// ---------- sessions (server-side, in memory; a restart signs you out) ----------
const SESSION_COOKIE = 'pf_sid';
const IDLE_MS = 2 * 60 * 60 * 1000;       // 2 hours idle
const ABSOLUTE_MS = 12 * 60 * 60 * 1000;  // 12 hours max
const sessions = new Map();
const secureCookies = () => process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : process.env.NODE_ENV === 'production';

function cookieOpts(maxAge) {
  return { httpOnly: true, sameSite: 'strict', secure: secureCookies(), path: '/admin', maxAge };
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createSession(res, authVersion) {
  const sid = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const s = { csrf: crypto.randomBytes(32).toString('base64url'), created: now, seen: now, authVersion };
  sessions.set(sid, s);
  res.cookie(SESSION_COOKIE, sid, cookieOpts(ABSOLUTE_MS));
  return s;
}

function getSession(req) {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  const now = Date.now();
  const auth = store.getAuth();
  if (now - s.seen > IDLE_MS || now - s.created > ABSOLUTE_MS || !auth || auth.version !== s.authVersion) {
    sessions.delete(sid);
    return null;
  }
  s.seen = now;
  s.sid = sid;
  return s;
}

function destroySession(req, res) {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (sid) sessions.delete(sid);
  res.clearCookie(SESSION_COOKIE, { ...cookieOpts(), maxAge: undefined });
}

function destroyAllSessions() { sessions.clear(); }

setInterval(() => {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.seen > IDLE_MS || now - s.created > ABSOLUTE_MS) sessions.delete(k);
}, 10 * 60 * 1000).unref();

// ---------- request guards ----------
// Rejects state-changing requests that come from another site (defence in depth next to SameSite + CSRF token).
function sameOrigin(req) {
  const site = req.get('sec-fetch-site');
  if (site && !['same-origin', 'none'].includes(site)) return false;
  const origin = req.get('origin');
  if (origin) {
    try { return new URL(origin).host === req.get('host'); } catch { return false; }
  }
  return true;
}

function requireAuth(kind) {
  return (req, res, next) => {
    const s = getSession(req);
    if (!s) {
      if (kind === 'api') return res.status(401).json({ error: 'Signed out. Please sign in again.' });
      return res.redirect(303, '/admin/login');
    }
    req.session = s;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const token = req.get('x-csrf-token') || (req.body && req.body._csrf);
      if (!sameOrigin(req) || !token || !timingSafeEqualStr(token, s.csrf)) {
        return res.status(403).json({ error: 'Security check failed. Reload the page.' });
      }
    }
    next();
  };
}

// Login/setup forms happen before a session exists: double-submit cookie token.
const PRE_COOKIE = 'pf_pre';
function issuePreToken(res) {
  const t = crypto.randomBytes(24).toString('base64url');
  res.cookie(PRE_COOKIE, t, cookieOpts(30 * 60 * 1000));
  return t;
}
function checkPreToken(req) {
  const c = parseCookies(req)[PRE_COOKIE];
  const f = req.body && req.body._csrf;
  return sameOrigin(req) && !!c && !!f && timingSafeEqualStr(c, f);
}

module.exports = {
  hashPassword, verifyPassword, passwordProblem, createSession, getSession, destroySession, destroyAllSessions,
  requireAuth, issuePreToken, checkPreToken, sameOrigin, parseCookies, MIN_PASSWORD,
};
