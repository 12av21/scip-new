import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  RecaptchaVerifier,
  signInWithEmailLink,
  signInWithPopup,
  signInWithPhoneNumber,
  sendSignInLinkToEmail,
  type Auth,
  type UserCredential,
  type ConfirmationResult,
} from 'firebase/auth';

const rawAuthDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '').trim();
const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY ?? '').trim(),
  authDomain: rawAuthDomain.includes('.')
    ? rawAuthDomain
    : rawAuthDomain
      ? `${rawAuthDomain}.firebaseapp.com`
      : '',
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '').trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID ?? '').trim(),
};

export const firebaseAuthEnabled =
  Boolean(firebaseConfig.apiKey) &&
  Boolean(firebaseConfig.authDomain) &&
  Boolean(firebaseConfig.projectId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let phoneConfirmation: ConfirmationResult | null = null;
let phoneRecaptcha: RecaptchaVerifier | null = null;

function getFirebaseAuth(): Auth {
  if (!firebaseAuthEnabled) throw new Error('Google and OTP sign-in is not configured.');
  if (!app) app = initializeApp(firebaseConfig);
  if (!auth) auth = getAuth(app);
  return auth;
}

export async function signInWithGoogle(): Promise<UserCredential> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(getFirebaseAuth(), provider);
}

export async function sendEmailOtp(email: string): Promise<void> {
  const continueUrl = `${window.location.origin}/login`;
  await sendSignInLinkToEmail(getFirebaseAuth(), email, {
    url: continueUrl,
    handleCodeInApp: true,
  });
  window.localStorage.setItem('scip-email-sign-in', email);
}

export async function completeEmailOtpIfPresent(): Promise<UserCredential | null> {
  const firebaseAuth = getFirebaseAuth();
  if (!isSignInWithEmailLink(firebaseAuth, window.location.href)) return null;
  let email = window.localStorage.getItem('scip-email-sign-in');
  if (!email) email = window.prompt('Enter the email address used to request the sign-in link.');
  if (!email) throw new Error('The email address is required to complete sign-in.');
  const credential = await signInWithEmailLink(firebaseAuth, email, window.location.href);
  window.localStorage.removeItem('scip-email-sign-in');
  return credential;
}

export async function sendPhoneOtp(phone: string): Promise<void> {
  const firebaseAuth = getFirebaseAuth();
  if (!phoneRecaptcha) {
    phoneRecaptcha = new RecaptchaVerifier(firebaseAuth, 'firebase-recaptcha', {
      size: 'normal',
    });
  }
  phoneConfirmation = await signInWithPhoneNumber(firebaseAuth, phone, phoneRecaptcha);
}

export async function completePhoneOtp(code: string): Promise<UserCredential> {
  if (!phoneConfirmation) throw new Error('Request an SMS code first.');
  return phoneConfirmation.confirm(code);
}
