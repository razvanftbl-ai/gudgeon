/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';

export const USER_ROLE_VALUES = [
  'founder_owner',
  'ceo',
  'manager',
  'sales_marketing',
  'customer_support',
  'other',
] as const;

export type UserRoleValue = (typeof USER_ROLE_VALUES)[number];

export const BUSINESS_LANGUAGE_VALUES = [
  'de',
  'en',
  'es',
  'it',
  'ru',
  'pt',
] as const;

export type BusinessLanguageValue = (typeof BUSINESS_LANGUAGE_VALUES)[number];

export const NAME_MIN_LENGTH = 1;
export const NAME_MAX_LENGTH = 100;
const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface UserProfile {
  uid: string;
  name?: string;
  role?: UserRoleValue;
  businessLanguage?: BusinessLanguageValue;
  onboardingComplete: boolean;
}

function assertValidUid(uid: string): void {
  if (!uid || uid.length > 128 || !VALID_ID_PATTERN.test(uid)) {
    throw new Error('Invalid user identifier.');
  }
}

function sanitizeName(raw: string): string {
  return raw.trim().slice(0, NAME_MAX_LENGTH);
}

function isValidRole(value: unknown): value is UserRoleValue {
  return (
    typeof value === 'string' &&
    (USER_ROLE_VALUES as readonly string[]).includes(value)
  );
}

function isValidBusinessLanguage(value: unknown): value is BusinessLanguageValue {
  return (
    typeof value === 'string' &&
    (BUSINESS_LANGUAGE_VALUES as readonly string[]).includes(value)
  );
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  assertValidUid(uid);
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) {
      return null;
    }
    const data = snap.data();
    return {
      uid: typeof data.uid === 'string' ? data.uid : uid,
      name: typeof data.name === 'string' ? data.name : undefined,
      role: isValidRole(data.role) ? data.role : undefined,
      businessLanguage: isValidBusinessLanguage(data.businessLanguage)
        ? data.businessLanguage
        : undefined,
      onboardingComplete: data.onboardingComplete === true,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureUserProfileDoc(uid: string): Promise<UserProfile> {
  assertValidUid(uid);
  const existing = await getUserProfile(uid);
  if (existing) {
    return existing;
  }
  const path = `users/${uid}`;
  try {
    await setDoc(doc(db, 'users', uid), {
      uid,
      onboardingComplete: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      onboardingComplete: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveUserName(uid: string, rawName: string): Promise<string> {
  assertValidUid(uid);
  const cleanName = sanitizeName(rawName);
  if (cleanName.length < NAME_MIN_LENGTH) {
    throw new Error('Name cannot be empty.');
  }
  const path = `users/${uid}`;
  try {
    const existing = await getDoc(doc(db, 'users', uid));
    if (existing.exists()) {
      await updateDoc(doc(db, 'users', uid), {
        name: cleanName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid), {
        uid,
        name: cleanName,
        onboardingComplete: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return cleanName;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserRole(
  uid: string,
  role: UserRoleValue,
): Promise<UserRoleValue> {
  assertValidUid(uid);
  if (!isValidRole(role)) {
    throw new Error('Invalid role selection.');
  }
  const path = `users/${uid}`;
  try {
    const existing = await getDoc(doc(db, 'users', uid));
    if (existing.exists()) {
      await updateDoc(doc(db, 'users', uid), {
        role,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid), {
        uid,
        role,
        onboardingComplete: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return role;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function completeUserOnboarding(
  uid: string,
  data: {
    name: string;
    role: UserRoleValue;
    businessLanguage: BusinessLanguageValue;
  },
): Promise<void> {
  assertValidUid(uid);
  const cleanName = sanitizeName(data.name);
  if (cleanName.length < NAME_MIN_LENGTH) {
    throw new Error('Name cannot be empty.');
  }
  if (!isValidRole(data.role)) {
    throw new Error('Invalid role selection.');
  }
  if (!isValidBusinessLanguage(data.businessLanguage)) {
    throw new Error('Invalid business language.');
  }
  const path = `users/${uid}`;
  try {
    const existing = await getDoc(doc(db, 'users', uid));
    if (existing.exists()) {
      await updateDoc(doc(db, 'users', uid), {
        name: cleanName,
        role: data.role,
        businessLanguage: data.businessLanguage,
        onboardingComplete: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid), {
        uid,
        name: cleanName,
        role: data.role,
        businessLanguage: data.businessLanguage,
        onboardingComplete: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserSettings(
  uid: string,
  data: {
    name: string;
    role: UserRoleValue | null;
    businessLanguage: BusinessLanguageValue | null;
  },
): Promise<void> {
  assertValidUid(uid);
  const cleanName = sanitizeName(data.name);
  if (cleanName.length < NAME_MIN_LENGTH) {
    throw new Error('Name cannot be empty.');
  }
  const payload: Record<string, unknown> = {
    name: cleanName,
    updatedAt: serverTimestamp(),
  };
  if (data.role && isValidRole(data.role)) {
    payload.role = data.role;
  }
  if (data.businessLanguage && isValidBusinessLanguage(data.businessLanguage)) {
    payload.businessLanguage = data.businessLanguage;
  }
  const path = `users/${uid}`;
  try {
    const existing = await getDoc(doc(db, 'users', uid));
    if (existing.exists()) {
      await updateDoc(doc(db, 'users', uid), payload);
    } else {
      await setDoc(doc(db, 'users', uid), {
        uid,
        ...payload,
        onboardingComplete: Boolean(payload.role && payload.businessLanguage),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
