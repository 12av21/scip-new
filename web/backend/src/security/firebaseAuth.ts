import { getApps, initializeApp } from 'firebase-admin/app';
import { DecodedIdToken, getAuth } from 'firebase-admin/auth';

let initialized = false;

function initializeFirebaseAdmin(): boolean {
  if (initialized) return true;
  if (getApps().length > 0) {
    initialized = true;
    return true;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || 'sumicity-f11e0';
  initializeApp({ projectId });
  initialized = true;
  return true;
}

export function isFirebaseAuthConfigured(): boolean {
  return initializeFirebaseAdmin();
}

export async function verifyFirebaseIdToken(token: string): Promise<DecodedIdToken> {
  if (!initializeFirebaseAdmin()) {
    throw new Error('Firebase authentication is not configured.');
  }
  return getAuth().verifyIdToken(token);
}
