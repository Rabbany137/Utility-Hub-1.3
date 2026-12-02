import rawFirebaseConfig from '../firebase-applet-config.json';

export interface ResolvedFirebaseConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const pick = (envKey: string, fallback?: string): string => {
  const val = env[envKey];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : fallback || '';
};

const base = rawFirebaseConfig as ResolvedFirebaseConfig;

export const resolvedFirebaseConfig: ResolvedFirebaseConfig = {
  ...base,
  projectId: pick('VITE_FIREBASE_PROJECT_ID', base.projectId),
  appId: pick('VITE_FIREBASE_APP_ID', base.appId),
  apiKey: pick('VITE_FIREBASE_API_KEY', base.apiKey),
  authDomain: pick('VITE_FIREBASE_AUTH_DOMAIN', base.authDomain),
  firestoreDatabaseId: pick('VITE_FIREBASE_DATABASE_ID', base.firestoreDatabaseId),
  storageBucket: pick('VITE_FIREBASE_STORAGE_BUCKET', base.storageBucket),
  messagingSenderId: pick('VITE_FIREBASE_MESSAGING_SENDER_ID', base.messagingSenderId),
};

export const hasValidFirebaseConfig = Boolean(
  resolvedFirebaseConfig.apiKey &&
    resolvedFirebaseConfig.projectId &&
    resolvedFirebaseConfig.appId &&
    resolvedFirebaseConfig.projectId !== 'remixed-project-id'
);
