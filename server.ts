/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import {
  GEMINI_VOICES,
  LANGUAGE_BCP47,
  LANGUAGE_LABELS,
  VOICE_SAMPLE_TEXT,
  isValidLanguageCode,
  isValidVoiceId,
  type RobotLanguageCode,
  type GeminiVoiceId,
} from './src/shared/voices.ts';
import {
  isValidSlug,
  isPreviewOrigin,
} from './src/shared/publicLink.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Load Firebase config for server-side ID token verification & publicCalls lookup (no IAM needed)
const firebaseConfigRaw = fs.readFileSync(
  path.resolve(__dirname, 'firebase-applet-config.json'),
  'utf-8',
);
const firebaseConfig = JSON.parse(firebaseConfigRaw) as {
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
};
const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
const FIREBASE_WEB_API_KEY = firebaseConfig.apiKey;

const GEMINI_API_KEY = process.env.GEMINI_API_KEY ?? '';
const PUBLIC_CALL_MAX_SECONDS = 180;
const PUBLIC_CALL_MAX_MS = PUBLIC_CALL_MAX_SECONDS * 1000;
const MAX_CALLS_PER_ROBOT_PER_DAY = 30;
const MAX_CALLS_PER_IP_PER_DAY = 10;
const MAX_CONCURRENT_PUBLIC_CALLS_PER_ROBOT = 3;

// Fastest current Flash model for low-latency chat & URL extraction
const FAST_CHAT_MODEL = 'gemini-3.5-flash-lite';
const LIVE_MODEL = 'gemini-4-live';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const CHAT_TIMEOUT_MS = 20_000;
const URL_FETCH_TIMEOUT_MS = 10_000;
const URL_MAX_BYTES = 250 * 1024;
const META_DELIMITER = '[[META]]';

// Module-scope Gemini SDK clients (server-side only, never exposed to browser)
const ai = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const liveAi = new GoogleGenAI({
  apiKey: GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// ---------------------------------------------------------------------------
// Firebase ID token verification using Google's public x509 certificates
// ---------------------------------------------------------------------------
const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { keys: Record<string, string>; expiresAt: number } = {
  keys: {},
  expiresAt: 0,
};

async function getGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedCerts.expiresAt && Object.keys(cachedCerts.keys).length > 0) {
    return cachedCerts.keys;
  }
  const res = await fetch(CERTS_URL);
  if (!res.ok) {
    throw new Error('Could not fetch authentication certificates.');
  }
  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  const keys = (await res.json()) as Record<string, string>;
  cachedCerts = { keys, expiresAt: now + Math.max(60_000, ttlMs) };
  return keys;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    '=',
  );
  return Buffer.from(padded, 'base64');
}

interface VerifiedUser {
  uid: string;
  email?: string;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid authentication token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token header.');
  }

  const certs = await getGoogleCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const isValidSig = verifier.verify(certPem, decodeBase64Url(sigB64));
  if (!isValidSig) {
    throw new Error('Invalid token signature.');
  }

  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;

  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid token issuer.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Invalid token audience.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Authentication token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Invalid token issue time.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }

  return { uid: payload.sub, email: payload.email };
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  try {
    req.user = await verifyFirebaseIdToken(token);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
}

function getGeminiErrorMessage(error: unknown, fallback: string): { status: number; message: string } {
  const errObj = error as { status?: number; message?: string; name?: string } | undefined;
  const status = typeof errObj?.status === 'number' ? errObj.status : 500;
  const rawMessage = typeof errObj?.message === 'string' ? errObj.message : '';

  if (errObj?.name === 'AbortError' || rawMessage.includes('timed out')) {
    return {
      status: 504,
      message: 'The request took too long (20s limit). Please try again.',
    };
  }
  if (!GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'Gemini API key is not configured on the server.',
    };
  }
  if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Gemini API quota exceeded. Please try again in a moment.',
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: fallback,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'Request timed out.'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(label);
      err.name = 'AbortError';
      reject(err);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Strict SSRF-protected website fetcher for "Add link" feature
// ---------------------------------------------------------------------------
function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('ff')) return true; // multicast
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) {
        return isPrivateOrReservedIpv4(mapped);
      }
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Please enter a valid website URL (for example, https://example.com).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// websites are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Website URLs with embedded credentials are not supported.');
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard web ports (80 and 443) are supported.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('This website address is not accessible.');
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('This website address is not accessible.');
    }
    return parsed;
  }

  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('Could not reach this website. Please check the URL and try again.');
  }

  if (records.length === 0 || records.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('This website address is not accessible.');
  }

  return parsed;
}

function htmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 10_000);
}

async function fetchWebsiteTextSafely(rawUrl: string): Promise<{ finalUrl: string; text: string }> {
  let currentUrl = rawUrl.trim();
  if (!/^https?:\/\//i.test(currentUrl)) {
    currentUrl = `https://${currentUrl}`;
  }

  for (let hop = 0; hop <= 3; hop++) {
    const safeUrl = await assertSafePublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), URL_FETCH_TIMEOUT_MS);

    let res: globalThis.Response;
    try {
      res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; GudgeonBot/1.0)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        },
      });
    } catch {
      clearTimeout(timer);
      throw new Error('Could not read this website. It timed out or blocked the request.');
    }

    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Could not follow website redirect.');
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    if (!res.ok) {
      clearTimeout(timer);
      throw new Error(`Could not read this website (HTTP ${res.status}).`);
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml+xml') &&
      !contentType.includes('text/plain')
    ) {
      clearTimeout(timer);
      throw new Error('This link does not point to a readable webpage.');
    }

    try {
      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('Website returned an empty page.');
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > URL_MAX_BYTES) {
            chunks.push(value.subarray(0, value.byteLength - (total - URL_MAX_BYTES)));
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
      const rawBody = Buffer.concat(chunks).toString('utf-8');
      const text = contentType.includes('text/plain')
        ? rawBody.trim().slice(0, 10_000)
        : htmlToReadableText(rawBody);
      if (text.length < 40) {
        throw new Error(
          'This website did not contain enough readable text. Please paste your business details in the chat.',
        );
      }
      return { finalUrl: safeUrl.toString().slice(0, 500), text };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Website redirected too many times.');
}

// ---------------------------------------------------------------------------
// Voice sample in-memory cache (bounded to 6 voices x 6 languages = 36 entries)
// ---------------------------------------------------------------------------
const voiceSampleCache = new Map<
  string,
  { audioBase64: string; mimeType: string; text: string }
>();

function buildRobotSystemInstruction(params: {
  name: string;
  description: string;
  languageCode: RobotLanguageCode;
}): string {
  const languageName = LANGUAGE_LABELS[params.languageCode];
  return [
    `You are "${params.name}", a realistic, polite, concise phone voice assistant for a business.`,
    `LANGUAGE RULE: You MUST speak and respond exclusively in ${languageName}. Even if the caller greets briefly in another language, answer naturally in ${languageName}.`,
    'STRICT KNOWLEDGE RULE: Use ONLY the company description provided below. Never invent, guess, or assume any prices, menu items, services, opening hours, addresses, phone numbers, delivery times, or policies that are not explicitly written in the description.',
    'UNKNOWN QUESTIONS RULE: If the caller asks for anything that is not covered in the company description, clearly state that you do not have that information and politely offer to take a message (ask for their name, how to reach them, and their question or message).',
    'ORDERING RULE: When the caller wants to place an order or booking, collect all needed details one step at a time (items/service, quantity/options, pickup/delivery or time, caller name and contact if relevant), then repeat the complete order back clearly and ask for explicit confirmation before finalizing.',
    'PHONE STYLE: Keep every reply short, warm, and natural — 1 to 2 sentences whenever possible, just like a real phone call. Never read markdown symbols or bullet lists aloud.',
    '',
    'COMPANY & ROBOT DESCRIPTION (ONLY SOURCE OF TRUTH):',
    params.description,
  ].join('\n');
}

function buildAnalyzeSystemPrompt(): string {
  return [
    'You help users define a business voice assistant ("robot") for phone calls.',
    'Always reply in brief, friendly ENGLISH (1 to 2 short sentences).',
    'Count how many meaningful, distinct informational sentences about the business or robot appear in the user text.',
    'Ignore greetings ("hi", "hello"), filler ("ok", "yes", "thanks"), gibberish, or repeated fluff.',
    'A sentence is meaningful if it states concrete facts such as business type, services or menu, prices, opening hours, address, ordering/booking method, or assistant instructions.',
    'NEVER invent, assume, or add any business details the user did not state.',
    'If sentenceCount < 4: ask for the exact missing number of sentences (4 - sentenceCount) with brief examples of missing details (services or menu, prices, opening hours, address, how to take orders).',
    'If sentenceCount >= 4: briefly confirm you have everything needed and ask which language the robot should speak.',
    `FORMAT RULE: Write ONLY your chat reply text first. Then on the final line output EXACTLY ${META_DELIMITER} followed immediately by compact JSON with keys "sentenceCount" (integer) and "suggestedName" (short name derived strictly from what the user wrote, or "Voice Assistant"). Example:`,
    `Could you share 2 more sentences about your business, such as opening hours, address, or prices?`,
    `${META_DELIMITER}{"sentenceCount":2,"suggestedName":"Voice Assistant"}`,
  ].join('\n');
}

function parseAnalyzeMeta(rawMeta: string, rawDescription: string) {
  let sentenceCount = 0;
  let suggestedName = 'Voice Assistant';
  try {
    const cleaned = rawMeta.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned) as {
      sentenceCount?: number;
      suggestedName?: string;
    };
    sentenceCount = Math.max(0, Math.floor(Number(parsed.sentenceCount) || 0));
    if (typeof parsed.suggestedName === 'string' && parsed.suggestedName.trim().length > 0) {
      suggestedName = parsed.suggestedName.trim().slice(0, 100);
    }
  } catch {
    // Fallback sentence count only if metadata JSON was malformed
    const fallbackSentences = rawDescription
      .split(/[.!?\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    sentenceCount = fallbackSentences.length;
  }
  const isSufficient = sentenceCount >= 4;
  const missingSentences = isSufficient ? 0 : Math.max(1, 4 - sentenceCount);
  return { sentenceCount, isSufficient, missingSentences, suggestedName };
}

// ---------------------------------------------------------------------------
// Express App & API Routes
// ---------------------------------------------------------------------------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// ---------------------------------------------------------------------------
// Public Call Helpers (Firestore REST lookup + per-day / concurrent limits)
// ---------------------------------------------------------------------------
interface PublicCallRecord {
  slug: string;
  companyName: string;
  description: string;
  languageCode: RobotLanguageCode;
  voiceId: GeminiVoiceId;
  isActive: boolean;
}

const dailyRobotCalls = new Map<string, number>();
const dailyIpCalls = new Map<string, number>();
const activeRobotCalls = new Map<string, number>();
let currentRateLimitDay = new Date().toISOString().slice(0, 10);

function rotateDailyCountersIfNeeded(): void {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== currentRateLimitDay) {
    dailyRobotCalls.clear();
    dailyIpCalls.clear();
    currentRateLimitDay = today;
  }
}

function getClientIp(req: http.IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function getFirestoreString(
  fields: Record<string, { stringValue?: string; booleanValue?: boolean }>,
  key: string,
): string {
  const val = fields[key]?.stringValue;
  return typeof val === 'string' ? val : '';
}

async function fetchPublicCallRecord(slug: string): Promise<PublicCallRecord | null> {
  if (!isValidSlug(slug)) {
    return null;
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIREBASE_PROJECT_ID,
  )}/databases/${encodeURIComponent(
    FIREBASE_DATABASE_ID,
  )}/documents/publicCalls/${encodeURIComponent(slug)}?key=${encodeURIComponent(
    FIREBASE_WEB_API_KEY,
  )}`;

  const res = await withTimeout(fetch(url), 8_000, 'Lookup timed out.');
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error('Could not look up public call link.');
  }
  const json = (await res.json()) as {
    fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
  };
  const fields = json.fields;
  if (!fields) {
    return null;
  }
  const companyName = getFirestoreString(fields, 'companyName').trim().slice(0, 100);
  const description = getFirestoreString(fields, 'description').trim().slice(0, 4000);
  const languageCode = getFirestoreString(fields, 'languageCode');
  const voiceId = getFirestoreString(fields, 'voiceId');
  const isActive = fields.isActive?.booleanValue === true;

  if (
    !companyName ||
    !description ||
    !isValidLanguageCode(languageCode) ||
    !isValidVoiceId(voiceId)
  ) {
    return null;
  }
  return {
    slug,
    companyName,
    description,
    languageCode,
    voiceId,
    isActive,
  };
}

// Exposes only the app's configured published base URL (never a preview URL)
app.get('/api/public/config', (_req: Request, res: Response) => {
  const rawAppUrl = (process.env.APP_URL ?? '').trim();
  const publicBaseUrl =
    rawAppUrl && !isPreviewOrigin(rawAppUrl)
      ? rawAppUrl.replace(/\/+$/, '')
      : null;
  res.json({
    publicBaseUrl,
    maxCallSeconds: PUBLIC_CALL_MAX_SECONDS,
    dailyRobotLimit: MAX_CALLS_PER_ROBOT_PER_DAY,
  });
});

// Safe public status check: NEVER returns owner UID, robot ID, email, phone, description, or chat history
app.get('/api/public/call/:slug', async (req: Request, res: Response) => {
  const rawSlug = String(req.params.slug ?? '').trim().toLowerCase();
  if (!isValidSlug(rawSlug)) {
    res.status(404).json({
      slug: rawSlug,
      isAvailable: false,
      companyName: null,
      maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
    });
    return;
  }

  rotateDailyCountersIfNeeded();

  try {
    const record = await fetchPublicCallRecord(rawSlug);
    if (!record || !record.isActive) {
      res.status(404).json({
        slug: rawSlug,
        isAvailable: false,
        companyName: null,
        maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
      });
      return;
    }

    const robotCallsToday = dailyRobotCalls.get(record.slug) ?? 0;
    if (robotCallsToday >= MAX_CALLS_PER_ROBOT_PER_DAY) {
      res.status(429).json({
        slug: record.slug,
        isAvailable: false,
        reason: 'limit',
        companyName: record.companyName,
        maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
      });
      return;
    }

    res.json({
      slug: record.slug,
      isAvailable: true,
      companyName: record.companyName,
      maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
    });
  } catch (err) {
    console.error('public call lookup error:', err);
    res.status(503).json({
      slug: rawSlug,
      isAvailable: false,
      companyName: null,
      maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
    });
  }
});

// Fast streaming endpoint (1 model call, gemini-3.5-flash-lite, minimal thinking, 20s timeout)
app.post('/api/robot/analyze-description', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }

  const rawDescription =
    typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const wantStream = req.body?.stream !== false;

  if (!rawDescription) {
    res.status(400).json({ error: 'Please describe your robot and business.' });
    return;
  }
  if (rawDescription.length > 4000) {
    res.status(400).json({ error: 'Description must be 4,000 characters or fewer.' });
    return;
  }

  const systemInstruction = buildAnalyzeSystemPrompt();
  const promptInput = `User description:\n"""\n${rawDescription}\n"""`;

  if (!wantStream) {
    // Fast single non-streamed call for inline table edits
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          system_instruction: systemInstruction,
          input: promptInput,
          store: false,
          generation_config: { thinking_level: 'minimal' },
        }),
        CHAT_TIMEOUT_MS,
      );
      const fullText = interaction.output_text ?? '';
      const delimIdx = fullText.indexOf(META_DELIMITER);
      const replyText = (delimIdx >= 0 ? fullText.slice(0, delimIdx) : fullText).trim();
      const metaRaw = delimIdx >= 0 ? fullText.slice(delimIdx + META_DELIMITER.length) : '';
      const meta = parseAnalyzeMeta(metaRaw, rawDescription);
      res.json({
        ...meta,
        reply:
          replyText ||
          (meta.isSufficient
            ? 'Great, I have everything I need. Which language should your robot speak?'
            : `Could you share ${meta.missingSentences} more ${meta.missingSentences === 1 ? 'sentence' : 'sentences'} about your business (services or menu, prices, opening hours, address, or how to take orders)?`),
        cleanedDescription: rawDescription,
      });
    } catch (error) {
      const { status, message } = getGeminiErrorMessage(
        error,
        'Could not check your description right now. Please try again.',
      );
      res.status(status).json({ error: message });
    }
    return;
  }

  // Server-Sent Events streaming response
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  let timedOut = false;
  let clientClosed = false;
  res.on('close', () => {
    clientClosed = true;
  });

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    sendEvent('error', {
      error: 'The assistant took too long to respond (20s timeout). Please try again.',
    });
    if (!res.writableEnded) {
      res.end();
    }
  }, CHAT_TIMEOUT_MS);

  try {
    const stream = await ai.interactions.create({
      model: FAST_CHAT_MODEL,
      system_instruction: systemInstruction,
      input: promptInput,
      store: false,
      stream: true,
      generation_config: { thinking_level: 'minimal' },
    });

    let emittedReply = '';
    let buffer = '';
    let inMeta = false;
    let metaBuffer = '';

    for await (const event of stream) {
      if (timedOut || clientClosed) {
        break;
      }
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        const chunk = event.delta.text;
        if (inMeta) {
          metaBuffer += chunk;
          continue;
        }
        buffer += chunk;
        const delimIdx = buffer.indexOf(META_DELIMITER);
        if (delimIdx >= 0) {
          const before = buffer.slice(0, delimIdx);
          if (before) {
            emittedReply += before;
            sendEvent('delta', { text: before });
          }
          inMeta = true;
          metaBuffer += buffer.slice(delimIdx + META_DELIMITER.length);
          buffer = '';
        } else {
          // Hold back up to delimiter length - 1 chars in case delimiter splits across chunks
          const holdback = META_DELIMITER.length - 1;
          if (buffer.length > holdback) {
            const flush = buffer.slice(0, buffer.length - holdback);
            buffer = buffer.slice(buffer.length - holdback);
            emittedReply += flush;
            sendEvent('delta', { text: flush });
          }
        }
      }
    }

    if (timedOut || clientClosed) {
      return;
    }

    if (!inMeta && buffer.length > 0) {
      emittedReply += buffer;
      sendEvent('delta', { text: buffer });
    }

    const meta = parseAnalyzeMeta(metaBuffer, rawDescription);
    const finalReply =
      emittedReply.trim() ||
      (meta.isSufficient
        ? 'Great, I have everything I need. Which language should your robot speak?'
        : `Could you share ${meta.missingSentences} more ${meta.missingSentences === 1 ? 'sentence' : 'sentences'} about your business (services or menu, prices, opening hours, address, or how to take orders)?`);

    sendEvent('done', {
      ...meta,
      reply: finalReply,
      cleanedDescription: rawDescription,
    });
  } catch (error) {
    if (!timedOut && !clientClosed) {
      console.error('analyze-description stream error:', error);
      const { message } = getGeminiErrorMessage(
        error,
        'Could not analyze your description right now. Please try again.',
      );
      sendEvent('error', { error: message });
    }
  } finally {
    clearTimeout(timeoutHandle);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// Extract factual company details from a website URL (SSRF-safe, 1 Gemini call)
app.post('/api/robot/extract-url', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }

  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl || rawUrl.length > 500) {
    res.status(400).json({ error: 'Please enter a valid website URL.' });
    return;
  }

  let fetched: { finalUrl: string; text: string };
  try {
    fetched = await fetchWebsiteTextSafely(rawUrl);
  } catch (err) {
    res.status(422).json({
      error:
        err instanceof Error
          ? err.message
          : 'Could not read this website. Please paste your business details in the chat.',
    });
    return;
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: FAST_CHAT_MODEL,
        system_instruction: [
          'Extract factual company information from the provided webpage text for a phone voice assistant.',
          'CRITICAL: Use ONLY facts explicitly written in the webpage text. NEVER invent, guess, or fill in missing details.',
          'Include (only when explicitly present): company description, services or menu items, prices, opening hours, address, and how orders/bookings are placed.',
          'Write the reply and description in clear, concise ENGLISH (even if the website is in another language, translate only the facts accurately without inventing anything).',
          'If a phone number is explicitly shown on the page, split it into extractedPhoneCountryCode (like "+40", "+1", "+49", else "") and extractedPhoneNumber (digits/spaces without country code, else "").',
          'Count sentenceCount = number of meaningful factual sentences in description.',
          'In reply: briefly say what you extracted from the website and mention any missing details still needed (services, prices, opening hours, address, language, voice, or phone number).',
        ].join('\n'),
        input: `Website URL: ${fetched.finalUrl}\n\nPage text:\n"""\n${fetched.text}\n"""`,
        store: false,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              description: { type: 'string' },
              sentenceCount: { type: 'integer' },
              suggestedName: { type: 'string' },
              extractedPhoneCountryCode: { type: 'string' },
              extractedPhoneNumber: { type: 'string' },
              reply: { type: 'string' },
            },
            required: [
              'description',
              'sentenceCount',
              'suggestedName',
              'extractedPhoneCountryCode',
              'extractedPhoneNumber',
              'reply',
            ],
          },
        },
      }),
      CHAT_TIMEOUT_MS,
    );

    const rawJson = interaction.output_text?.trim() ?? '';
    if (!rawJson) {
      throw new Error('Empty extraction result.');
    }

    const parsed = JSON.parse(rawJson) as {
      description?: string;
      sentenceCount?: number;
      suggestedName?: string;
      extractedPhoneCountryCode?: string;
      extractedPhoneNumber?: string;
      reply?: string;
    };

    const description =
      typeof parsed.description === 'string'
        ? parsed.description.trim().slice(0, 4000)
        : '';
    if (!description) {
      res.status(422).json({
        error:
          'Could not find usable company details on this website. Please describe your business in the chat.',
      });
      return;
    }

    const sentenceCount = Math.max(0, Math.floor(Number(parsed.sentenceCount) || 0));
    const isSufficient = sentenceCount >= 4;
    const missingSentences = isSufficient ? 0 : Math.max(1, 4 - sentenceCount);
    const suggestedName =
      typeof parsed.suggestedName === 'string' && parsed.suggestedName.trim().length > 0
        ? parsed.suggestedName.trim().slice(0, 100)
        : 'Voice Assistant';
    const extractedPhoneCountryCode =
      typeof parsed.extractedPhoneCountryCode === 'string' &&
      /^\+[0-9]{1,5}$/.test(parsed.extractedPhoneCountryCode.trim())
        ? parsed.extractedPhoneCountryCode.trim()
        : '';
    const extractedPhoneNumber =
      typeof parsed.extractedPhoneNumber === 'string'
        ? parsed.extractedPhoneNumber.trim().slice(0, 32)
        : '';
    const reply =
      typeof parsed.reply === 'string' && parsed.reply.trim().length > 0
        ? parsed.reply.trim()
        : isSufficient
          ? 'I read your website and extracted your business details. Which language should your robot speak?'
          : `I read your website, but I still need ${missingSentences} more ${missingSentences === 1 ? 'sentence' : 'sentences'} about your business (such as services, prices, opening hours, or address).`;

    res.json({
      sourceUrl: fetched.finalUrl,
      description,
      sentenceCount,
      isSufficient,
      missingSentences,
      suggestedName,
      extractedPhoneCountryCode,
      extractedPhoneNumber,
      reply,
    });
  } catch (error) {
    console.error('extract-url error:', error);
    const { status, message } = getGeminiErrorMessage(
      error,
      'Could not extract details from this website. Please describe your business in the chat.',
    );
    res.status(status).json({ error: message });
  }
});

// Cached Gemini TTS voice sample endpoint
app.post('/api/robot/voice-sample', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }

  const voiceId = req.body?.voiceId;
  const languageCode = req.body?.languageCode;

  if (!isValidVoiceId(voiceId)) {
    res.status(400).json({ error: 'Invalid voice selection.' });
    return;
  }
  if (!isValidLanguageCode(languageCode)) {
    res.status(400).json({ error: 'Invalid language selection.' });
    return;
  }

  res.setHeader('Cache-Control', 'private, max-age=86400');

  const cacheKey = `${voiceId}:${languageCode}`;
  const cached = voiceSampleCache.get(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  const sampleText = VOICE_SAMPLE_TEXT[languageCode];
  const bcp47 = LANGUAGE_BCP47[languageCode];

  try {
    const interaction = await withTimeout(
      audioAi.interactions.create({
        model: TTS_MODEL,
        input: [
          {
            type: 'text',
            text: sampleText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Warm, natural, friendly business receptionist on a phone call',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: bcp47,
              voice: voiceId,
            },
          ],
        },
        store: false,
      }),
      CHAT_TIMEOUT_MS,
    );

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('No audio returned by Gemini TTS.');
    }

    const result = {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      text: sampleText,
    };
    voiceSampleCache.set(cacheKey, result);
    res.json(result);
  } catch (error) {
    console.error('voice-sample error:', error);
    const { status, message } = getGeminiErrorMessage(
      error,
      'Could not generate the voice sample right now. Please try again.',
    );
    res.status(status).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// HTTP Server + WebSocket Bridge for Gemini Live API (/api/live)
// ---------------------------------------------------------------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
const publicWss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

server.on('upgrade', (request, socket, head) => {
  const urlPath = (request.url ?? '').split('?')[0];
  if (urlPath === '/api/live') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
    return;
  }
  if (urlPath === '/api/public/live') {
    publicWss.handleUpgrade(request, socket, head, (ws) => {
      publicWss.emit('connection', ws, request);
    });
  }
});

// Public unauthenticated call WebSocket bridge (3-min limit + daily caps + fresh Firestore check)
publicWss.on('connection', (clientWs: WebSocket, request: http.IncomingMessage) => {
  const clientIp = getClientIp(request);
  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let isStarted = false;
  let isClosed = false;
  let activeSlugForSlot: string | null = null;

  const startTimeout = setTimeout(() => {
    if (!isStarted && !isClosed) {
      safeSend(clientWs, { type: 'error', message: 'Call setup timed out.' });
      clientWs.close(1008, 'Start timeout');
    }
  }, 10_000);

  let maxCallTimeout: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (isClosed) return;
    isClosed = true;
    clearTimeout(startTimeout);
    if (maxCallTimeout) {
      clearTimeout(maxCallTimeout);
      maxCallTimeout = undefined;
    }
    if (activeSlugForSlot) {
      const current = activeRobotCalls.get(activeSlugForSlot) ?? 0;
      if (current <= 1) {
        activeRobotCalls.delete(activeSlugForSlot);
      } else {
        activeRobotCalls.set(activeSlugForSlot, current - 1);
      }
      activeSlugForSlot = null;
    }
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (rawData) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
    } catch {
      safeSend(clientWs, { type: 'error', message: 'Invalid message format.' });
      return;
    }

    if (msg.type === 'end') {
      cleanup();
      clientWs.close(1000, 'Call ended');
      return;
    }

    if (!isStarted) {
      if (msg.type !== 'start' || typeof msg.slug !== 'string') {
        safeSend(clientWs, { type: 'error', message: 'Invalid call request.' });
        clientWs.close(1008, 'Invalid request');
        return;
      }

      if (!GEMINI_API_KEY) {
        safeSend(clientWs, {
          type: 'error',
          message: 'The assistant is not available right now.',
        });
        clientWs.close(1011, 'Unavailable');
        return;
      }

      const slug = msg.slug.trim().toLowerCase();
      if (!isValidSlug(slug)) {
        safeSend(clientWs, {
          type: 'error',
          message: 'The assistant is not available right now.',
        });
        clientWs.close(1008, 'Not found');
        return;
      }

      let record: PublicCallRecord | null = null;
      try {
        record = await fetchPublicCallRecord(slug);
      } catch {
        safeSend(clientWs, {
          type: 'error',
          message: 'The assistant is not available right now.',
        });
        clientWs.close(1011, 'Lookup error');
        return;
      }

      if (!record || !record.isActive) {
        safeSend(clientWs, {
          type: 'error',
          message: 'The assistant is not available right now.',
        });
        clientWs.close(1008, 'Unavailable');
        return;
      }

      rotateDailyCountersIfNeeded();
      const robotToday = dailyRobotCalls.get(record.slug) ?? 0;
      const ipToday = dailyIpCalls.get(clientIp) ?? 0;
      const concurrent = activeRobotCalls.get(record.slug) ?? 0;

      if (robotToday >= MAX_CALLS_PER_ROBOT_PER_DAY) {
        safeSend(clientWs, {
          type: 'error',
          message: 'Daily call limit reached. Please try again tomorrow.',
        });
        clientWs.close(1008, 'Robot daily limit');
        return;
      }
      if (ipToday >= MAX_CALLS_PER_IP_PER_DAY) {
        safeSend(clientWs, {
          type: 'error',
          message: 'Daily call limit reached for your connection. Please try again tomorrow.',
        });
        clientWs.close(1008, 'IP daily limit');
        return;
      }
      if (concurrent >= MAX_CONCURRENT_PUBLIC_CALLS_PER_ROBOT) {
        safeSend(clientWs, {
          type: 'error',
          message: 'The line is busy right now. Please try again in a moment.',
        });
        clientWs.close(1008, 'Concurrent limit');
        return;
      }

      isStarted = true;
      clearTimeout(startTimeout);
      dailyRobotCalls.set(record.slug, robotToday + 1);
      dailyIpCalls.set(clientIp, ipToday + 1);
      activeRobotCalls.set(record.slug, concurrent + 1);
      activeSlugForSlot = record.slug;

      maxCallTimeout = setTimeout(() => {
        if (!isClosed) {
          safeSend(clientWs, {
            type: 'limitReached',
            message: 'This call has reached the 3-minute limit.',
          });
          cleanup();
          clientWs.close(1000, '3-minute limit reached');
        }
      }, PUBLIC_CALL_MAX_MS);

      try {
        const systemInstruction = buildRobotSystemInstruction({
          name: record.companyName,
          description: record.description,
          languageCode: record.languageCode,
        });

        liveSession = await withTimeout(
          liveAi.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: record.voiceId },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (!content) return;

                if (content.outputTranscription?.text) {
                  safeSend(clientWs, {
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend(clientWs, {
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }
                if (content.interrupted) {
                  safeSend(clientWs, { type: 'interrupted' });
                }
              },
              onerror: (err) => {
                console.error('Public Gemini Live error:', err);
                if (!isClosed) {
                  safeSend(clientWs, {
                    type: 'error',
                    message: 'Could not keep the call connected. Please try again.',
                  });
                }
              },
              onclose: () => {
                if (!isClosed) {
                  safeSend(clientWs, { type: 'closed' });
                  cleanup();
                  clientWs.close(1000, 'Live session closed');
                }
              },
            },
          }),
          15_000,
          'Could not connect to the assistant right now.',
        );

        if (isClosed) {
          liveSession.close();
          liveSession = null;
          return;
        }

        safeSend(clientWs, {
          type: 'ready',
          maxDurationSeconds: PUBLIC_CALL_MAX_SECONDS,
        });

        try {
          liveSession.sendRealtimeInput({
            text: `The caller has just connected. Answer automatically and greet them warmly and briefly in ${LANGUAGE_LABELS[record.languageCode]} using only facts from the company description.`,
          });
        } catch {
          // Caller can still speak first
        }
      } catch (error) {
        console.error('Public Gemini Live connect error:', error);
        safeSend(clientWs, {
          type: 'error',
          message: 'Could not connect to the assistant right now. Please try again.',
        });
        cleanup();
        clientWs.close(1011, 'Connect failed');
      }
      return;
    }

    if (msg.type === 'audio' && typeof msg.data === 'string' && liveSession) {
      try {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {
        // Ignore transient write errors on closing socket
      }
    }
  });
});

wss.on('connection', (clientWs: WebSocket) => {
  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let isAuthed = false;
  let isClosed = false;

  const authTimeout = setTimeout(() => {
    if (!isAuthed && !isClosed) {
      safeSend(clientWs, { type: 'error', message: 'Authentication timed out.' });
      clientWs.close(1008, 'Authentication timeout');
    }
  }, 10_000);

  const maxCallTimeout = setTimeout(() => {
    if (!isClosed) {
      safeSend(clientWs, {
        type: 'error',
        message: 'Test call reached the 10-minute session limit.',
      });
      cleanup();
      clientWs.close(1000, 'Session limit reached');
    }
  }, 10 * 60 * 1000);

  const cleanup = () => {
    if (isClosed) return;
    isClosed = true;
    clearTimeout(authTimeout);
    clearTimeout(maxCallTimeout);
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    }
  };

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);

  clientWs.on('message', async (rawData) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
    } catch {
      safeSend(clientWs, { type: 'error', message: 'Invalid message format.' });
      return;
    }

    if (msg.type === 'end') {
      cleanup();
      clientWs.close(1000, 'Call ended');
      return;
    }

    if (!isAuthed) {
      if (msg.type !== 'auth' || typeof msg.token !== 'string') {
        safeSend(clientWs, { type: 'error', message: 'Authentication required.' });
        clientWs.close(1008, 'Unauthorized');
        return;
      }

      if (!GEMINI_API_KEY) {
        safeSend(clientWs, {
          type: 'error',
          message: 'Gemini API key is not configured on the server.',
        });
        clientWs.close(1011, 'API key missing');
        return;
      }

      try {
        await verifyFirebaseIdToken(msg.token);
      } catch {
        safeSend(clientWs, {
          type: 'error',
          message: 'Invalid or expired session. Please sign in again.',
        });
        clientWs.close(1008, 'Unauthorized');
        return;
      }

      const robot = msg.robot as Record<string, unknown> | undefined;
      const name =
        typeof robot?.name === 'string' && robot.name.trim().length > 0
          ? robot.name.trim().slice(0, 100)
          : 'Voice Assistant';
      const description =
        typeof robot?.description === 'string' ? robot.description.trim() : '';
      const languageCode = robot?.languageCode;
      const voiceId = robot?.voiceId;

      if (!description || description.length > 4000) {
        safeSend(clientWs, { type: 'error', message: 'Invalid robot description.' });
        clientWs.close(1003, 'Invalid payload');
        return;
      }
      if (!isValidLanguageCode(languageCode) || !isValidVoiceId(voiceId)) {
        safeSend(clientWs, {
          type: 'error',
          message: 'Invalid robot language or voice.',
        });
        clientWs.close(1003, 'Invalid payload');
        return;
      }
      if (robot?.isActive !== true) {
        safeSend(clientWs, {
          type: 'error',
          message: 'This robot is paused. Turn it on to answer calls.',
        });
        clientWs.close(1008, 'Robot paused');
        return;
      }

      isAuthed = true;
      clearTimeout(authTimeout);

      try {
        const systemInstruction = buildRobotSystemInstruction({
          name,
          description,
          languageCode: languageCode as RobotLanguageCode,
        });

        liveSession = await withTimeout(
          liveAi.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: voiceId as GeminiVoiceId },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (!content) return;

                if (content.inputTranscription?.text) {
                  safeSend(clientWs, {
                    type: 'inputTranscript',
                    text: content.inputTranscription.text,
                  });
                }
                if (content.outputTranscription?.text) {
                  safeSend(clientWs, {
                    type: 'outputTranscript',
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend(clientWs, {
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }
                if (content.interrupted) {
                  safeSend(clientWs, { type: 'interrupted' });
                }
                if (content.turnComplete) {
                  safeSend(clientWs, { type: 'turnComplete' });
                }
              },
              onerror: (err) => {
                console.error('Gemini Live error:', err);
                if (!isClosed) {
                  safeSend(clientWs, {
                    type: 'error',
                    message: 'Voice call connection error. Please try again.',
                  });
                }
              },
              onclose: () => {
                if (!isClosed) {
                  safeSend(clientWs, { type: 'closed' });
                  cleanup();
                  clientWs.close(1000, 'Live session closed');
                }
              },
            },
          }),
          15_000,
          'Could not connect to the voice call service (timed out).',
        );

        if (isClosed) {
          liveSession.close();
          liveSession = null;
          return;
        }

        safeSend(clientWs, {
          type: 'ready',
          voiceCount: GEMINI_VOICES.length,
        });

        try {
          liveSession.sendRealtimeInput({
            text: `The caller has just connected. Greet them warmly and briefly in ${LANGUAGE_LABELS[languageCode]} using only facts from the company description.`,
          });
        } catch {
          // If the initial greeting cue is skipped, the user can still speak first
        }
      } catch (error) {
        console.error('Gemini Live connect error:', error);
        const { message } = getGeminiErrorMessage(
          error,
          'Could not connect to the voice call service.',
        );
        safeSend(clientWs, { type: 'error', message });
        cleanup();
        clientWs.close(1011, 'Connect failed');
      }
      return;
    }

    if (msg.type === 'audio' && typeof msg.data === 'string' && liveSession) {
      try {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {
        // Ignore transient write errors on closing socket
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Mount Vite middlewares in dev, or serve built dist/ in production
// ---------------------------------------------------------------------------
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

void startServer();
