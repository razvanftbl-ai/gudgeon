/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  type RobotLanguageCode,
  type GeminiVoiceId,
  type ChatMessage,
  isValidLanguageCode,
  isValidVoiceId,
  isValidCountryCode,
  getVoiceById,
} from '../shared/voices';
import {
  slugifyCompanyName,
  validateSlug,
  isValidSlug,
  SLUG_MAX_LENGTH,
} from '../shared/publicLink';

export const ROBOT_NAME_MAX_LENGTH = 100;
export const ROBOT_DESCRIPTION_MAX_LENGTH = 4000;
export const VOICE_NAME_MAX_LENGTH = 40;
export const PHONE_NUMBER_MAX_LENGTH = 32;
export const SOURCE_URL_MAX_LENGTH = 500;
export const CONVERSATION_MAX_ITEMS = 100;
const MESSAGE_TEXT_MAX_LENGTH = 4000;
const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface SavedRobot {
  id: string;
  uid: string;
  name: string;
  description: string;
  languageCode: RobotLanguageCode;
  voiceId: GeminiVoiceId;
  voiceName: string;
  phoneCountryCode?: string;
  phoneNumber?: string;
  phoneConnected?: boolean;
  sourceUrl?: string;
  conversation?: ChatMessage[];
  isActive: boolean;
  slug?: string;
  createdAt: string;
  updatedAt?: string;
}

function assertValidId(id: string, label: string): void {
  if (!id || id.length > 128 || !VALID_ID_PATTERN.test(id)) {
    throw new Error(`Invalid ${label}.`);
  }
}

function sanitizeRobotName(raw: string): string {
  const cleaned = raw.trim().slice(0, ROBOT_NAME_MAX_LENGTH);
  return cleaned.length > 0 ? cleaned : 'Voice Assistant';
}

function sanitizeRobotDescription(raw: string): string {
  return raw.trim().slice(0, ROBOT_DESCRIPTION_MAX_LENGTH);
}

function sanitizeConversation(messages: ChatMessage[] | undefined): ChatMessage[] {
  if (!Array.isArray(messages)) {
    return [];
  }
  return messages
    .filter(
      (m) =>
        m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0,
    )
    .slice(-CONVERSATION_MAX_ITEMS)
    .map((m, idx) => ({
      id: typeof m.id === 'string' && m.id.length > 0 ? m.id.slice(0, 80) : `m_${idx}`,
      role: m.role,
      text: m.text.slice(0, MESSAGE_TEXT_MAX_LENGTH),
    }));
}

function generateRobotId(): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `bot_${Date.now()}_${random}`;
}

function timestampToIso(value: unknown): string {
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date().toISOString();
}

export async function isSlugAvailable(
  slug: string,
  ownerUid?: string,
  robotId?: string,
): Promise<boolean> {
  if (!isValidSlug(slug)) {
    return false;
  }
  const snap = await getDoc(doc(db, 'publicCalls', slug));
  if (!snap.exists()) {
    return true;
  }
  const data = snap.data();
  if (ownerUid && robotId && data.ownerUid === ownerUid && data.robotId === robotId) {
    return true;
  }
  return false;
}

export async function findAvailableSlug(companyName: string): Promise<string> {
  const base = slugifyCompanyName(companyName);
  if (await isSlugAvailable(base)) {
    return base;
  }
  for (let i = 2; i <= 25; i++) {
    const suffix = `-${i}`;
    const candidate = `${base.slice(0, SLUG_MAX_LENGTH - suffix.length)}${suffix}`.replace(
      /-+/g,
      '-',
    );
    if (await isSlugAvailable(candidate)) {
      return candidate;
    }
  }
  const randomSuffix = `-${Math.random().toString(36).slice(2, 7)}`;
  return `${base.slice(0, SLUG_MAX_LENGTH - randomSuffix.length)}${randomSuffix}`;
}

export async function listUserRobots(uid: string): Promise<SavedRobot[]> {
  assertValidId(uid, 'user identifier');
  const path = `users/${uid}/robots`;
  try {
    const q = query(
      collection(db, 'users', uid, 'robots'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const data = docSnap.data();
      const languageCode: RobotLanguageCode = isValidLanguageCode(data.languageCode)
        ? data.languageCode
        : 'en';
      const voiceId: GeminiVoiceId = isValidVoiceId(data.voiceId)
        ? data.voiceId
        : 'Kore';
      const voice = getVoiceById(voiceId);
      const rawConversation = Array.isArray(data.conversation)
        ? (data.conversation as ChatMessage[])
        : undefined;
      return {
        id: typeof data.id === 'string' ? data.id : docSnap.id,
        uid: typeof data.uid === 'string' ? data.uid : uid,
        name: typeof data.name === 'string' ? data.name : 'Voice Assistant',
        description: typeof data.description === 'string' ? data.description : '',
        languageCode,
        voiceId,
        voiceName:
          typeof data.voiceName === 'string' && data.voiceName.length > 0
            ? data.voiceName
            : voice.name,
        phoneCountryCode: isValidCountryCode(data.phoneCountryCode)
          ? data.phoneCountryCode
          : undefined,
        phoneNumber:
          typeof data.phoneNumber === 'string' ? data.phoneNumber : undefined,
        phoneConnected: false,
        sourceUrl:
          typeof data.sourceUrl === 'string' && data.sourceUrl.length > 0
            ? data.sourceUrl
            : undefined,
        conversation: rawConversation ? sanitizeConversation(rawConversation) : undefined,
        isActive: data.isActive === true,
        slug: isValidSlug(data.slug) ? data.slug : undefined,
        createdAt: timestampToIso(data.createdAt),
        updatedAt: data.updatedAt ? timestampToIso(data.updatedAt) : undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createUserRobot(
  uid: string,
  input: {
    name: string;
    description: string;
    languageCode: RobotLanguageCode;
    voiceId: GeminiVoiceId;
    phoneCountryCode?: string;
    phoneNumber?: string;
    sourceUrl?: string;
    conversation?: ChatMessage[];
  },
): Promise<SavedRobot> {
  assertValidId(uid, 'user identifier');
  if (!isValidLanguageCode(input.languageCode)) {
    throw new Error('Invalid language selection.');
  }
  if (!isValidVoiceId(input.voiceId)) {
    throw new Error('Invalid voice selection.');
  }
  const cleanDescription = sanitizeRobotDescription(input.description);
  if (!cleanDescription) {
    throw new Error('Robot description cannot be empty.');
  }
  const cleanName = sanitizeRobotName(input.name);
  const voice = getVoiceById(input.voiceId);
  const voiceName = voice.name.slice(0, VOICE_NAME_MAX_LENGTH);
  const id = generateRobotId();
  const slug = await findAvailableSlug(cleanName);
  const path = `users/${uid}/robots/${id}`;

  const docData: Record<string, unknown> = {
    id,
    uid,
    name: cleanName,
    description: cleanDescription,
    languageCode: input.languageCode,
    voiceId: input.voiceId,
    voiceName,
    phoneConnected: false,
    isActive: false,
    slug,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const cleanCountryCode =
    input.phoneCountryCode && isValidCountryCode(input.phoneCountryCode)
      ? input.phoneCountryCode.trim()
      : undefined;
  const cleanPhoneNumber =
    typeof input.phoneNumber === 'string'
      ? input.phoneNumber.trim().slice(0, PHONE_NUMBER_MAX_LENGTH)
      : undefined;

  if (cleanCountryCode) {
    docData.phoneCountryCode = cleanCountryCode;
  }
  if (cleanPhoneNumber !== undefined && cleanPhoneNumber.length > 0) {
    docData.phoneNumber = cleanPhoneNumber;
  }
  const cleanSourceUrl =
    typeof input.sourceUrl === 'string' && input.sourceUrl.trim().length > 0
      ? input.sourceUrl.trim().slice(0, SOURCE_URL_MAX_LENGTH)
      : undefined;
  if (cleanSourceUrl) {
    docData.sourceUrl = cleanSourceUrl;
  }
  const cleanConversation = sanitizeConversation(input.conversation);
  if (cleanConversation.length > 0) {
    docData.conversation = cleanConversation;
  }

  const publicCallData = {
    slug,
    ownerUid: uid,
    robotId: id,
    companyName: cleanName,
    description: cleanDescription,
    languageCode: input.languageCode,
    voiceId: input.voiceId,
    isActive: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'robots', id), docData);
    batch.set(doc(db, 'publicCalls', slug), publicCallData);
    await batch.commit();

    const nowIso = new Date().toISOString();
    return {
      id,
      uid,
      name: cleanName,
      description: cleanDescription,
      languageCode: input.languageCode,
      voiceId: input.voiceId,
      voiceName,
      phoneCountryCode: cleanCountryCode,
      phoneNumber: cleanPhoneNumber,
      phoneConnected: false,
      sourceUrl: cleanSourceUrl,
      conversation: cleanConversation.length > 0 ? cleanConversation : undefined,
      isActive: false,
      slug,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUserRobot(
  uid: string,
  robotId: string,
  input: {
    name?: string;
    description?: string;
    languageCode?: RobotLanguageCode;
    voiceId?: GeminiVoiceId;
    phoneCountryCode?: string;
    phoneNumber?: string;
    sourceUrl?: string;
    conversation?: ChatMessage[];
    isActive?: boolean;
  },
  existingSlug?: string,
): Promise<void> {
  assertValidId(uid, 'user identifier');
  assertValidId(robotId, 'robot identifier');
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const publicPatch: Record<string, unknown> = {};

  if (input.name !== undefined) {
    const cleanName = sanitizeRobotName(input.name);
    payload.name = cleanName;
    publicPatch.companyName = cleanName;
  }
  if (input.description !== undefined) {
    const clean = sanitizeRobotDescription(input.description);
    if (!clean) {
      throw new Error('Robot description cannot be empty.');
    }
    payload.description = clean;
    publicPatch.description = clean;
  }
  if (input.languageCode !== undefined) {
    if (!isValidLanguageCode(input.languageCode)) {
      throw new Error('Invalid language selection.');
    }
    payload.languageCode = input.languageCode;
    publicPatch.languageCode = input.languageCode;
  }
  if (input.voiceId !== undefined) {
    if (!isValidVoiceId(input.voiceId)) {
      throw new Error('Invalid voice selection.');
    }
    payload.voiceId = input.voiceId;
    payload.voiceName = getVoiceById(input.voiceId).name.slice(
      0,
      VOICE_NAME_MAX_LENGTH,
    );
    publicPatch.voiceId = input.voiceId;
  }
  if (input.phoneCountryCode !== undefined && isValidCountryCode(input.phoneCountryCode)) {
    payload.phoneCountryCode = input.phoneCountryCode.trim();
  }
  if (input.phoneNumber !== undefined) {
    payload.phoneNumber = input.phoneNumber.trim().slice(0, PHONE_NUMBER_MAX_LENGTH);
    payload.phoneConnected = false;
  }
  if (input.sourceUrl !== undefined) {
    payload.sourceUrl = input.sourceUrl.trim().slice(0, SOURCE_URL_MAX_LENGTH);
  }
  if (input.conversation !== undefined) {
    payload.conversation = sanitizeConversation(input.conversation);
  }
  if (typeof input.isActive === 'boolean') {
    payload.isActive = input.isActive;
    publicPatch.isActive = input.isActive;
  }

  const path = `users/${uid}/robots/${robotId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid, 'robots', robotId), payload);
    if (existingSlug && isValidSlug(existingSlug) && Object.keys(publicPatch).length > 0) {
      batch.update(doc(db, 'publicCalls', existingSlug), {
        ...publicPatch,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveRobotSlug(
  uid: string,
  robot: SavedRobot,
  rawNewSlug: string,
): Promise<string> {
  assertValidId(uid, 'user identifier');
  assertValidId(robot.id, 'robot identifier');
  const nextSlug = rawNewSlug.trim().toLowerCase();
  const validationErr = validateSlug(nextSlug);
  if (validationErr) {
    throw new Error(validationErr);
  }

  if (robot.slug === nextSlug) {
    // Ensure publicCalls record exists for legacy or synced robots
    const existingSnap = await getDoc(doc(db, 'publicCalls', nextSlug));
    if (!existingSnap.exists()) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'publicCalls', nextSlug), {
        slug: nextSlug,
        ownerUid: uid,
        robotId: robot.id,
        companyName: sanitizeRobotName(robot.name),
        description: sanitizeRobotDescription(robot.description),
        languageCode: robot.languageCode,
        voiceId: robot.voiceId,
        isActive: robot.isActive === true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', uid, 'robots', robot.id), {
        slug: nextSlug,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }
    return nextSlug;
  }

  const available = await isSlugAvailable(nextSlug, uid, robot.id);
  if (!available) {
    throw new Error('This link name is already taken. Please choose another.');
  }

  const path = `publicCalls/${nextSlug}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'publicCalls', nextSlug), {
      slug: nextSlug,
      ownerUid: uid,
      robotId: robot.id,
      companyName: sanitizeRobotName(robot.name),
      description: sanitizeRobotDescription(robot.description),
      languageCode: robot.languageCode,
      voiceId: robot.voiceId,
      isActive: robot.isActive === true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'robots', robot.id), {
      slug: nextSlug,
      updatedAt: serverTimestamp(),
    });
    if (robot.slug && isValidSlug(robot.slug)) {
      batch.delete(doc(db, 'publicCalls', robot.slug));
    }
    await batch.commit();
    return nextSlug;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteUserRobot(
  uid: string,
  robotId: string,
  existingSlug?: string,
): Promise<void> {
  assertValidId(uid, 'user identifier');
  assertValidId(robotId, 'robot identifier');
  const path = `users/${uid}/robots/${robotId}`;
  try {
    if (existingSlug && isValidSlug(existingSlug)) {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'users', uid, 'robots', robotId));
      batch.delete(doc(db, 'publicCalls', existingSlug));
      await batch.commit();
    } else {
      await deleteDoc(doc(db, 'users', uid, 'robots', robotId));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
