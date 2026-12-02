import { getApps, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  reauthenticateWithCredential,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, initializeFirestore } from 'firebase/firestore';
import { resolvedFirebaseConfig } from './firebaseConfig';

const app = initializeApp(resolvedFirebaseConfig);
const firestoreDatabaseId = resolvedFirebaseConfig.firestoreDatabaseId;

export const db = firestoreDatabaseId
  ? initializeFirestore(
      app,
      { experimentalAutoDetectLongPolling: true },
      firestoreDatabaseId
    )
  : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
export const auth = getAuth(app);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function hasPasswordProvider(targetUser?: User | null): boolean {
  const current = targetUser ?? auth.currentUser;
  if (!current) return false;
  return current.providerData.some((p) => p.providerId === 'password');
}

export async function verifyCurrentUserPassword(password: string): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email) {
    throw new Error('No signed-in email account found.');
  }
  const credential = EmailAuthProvider.credential(current.email, password);
  await reauthenticateWithCredential(current, credential);
}

export async function changeCurrentUserPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email) {
    throw new Error('No signed-in email account found.');
  }
  if (!currentPassword) {
    throw new Error('Current password is required.');
  }
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }
  await verifyCurrentUserPassword(currentPassword);
  await updatePassword(current, newPassword);
}

const USER_PROVISIONER_APP_NAME = 'utilityHubUserProvisioner';

export async function createAuthUserWithoutSessionChange(
  email: string,
  password: string,
  displayName: string
): Promise<{ uid: string; email: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = displayName.trim().slice(0, 100);
  if (!cleanEmail) {
    throw new Error('User email address is required.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  const secondaryApp =
    getApps().find((item) => item.name === USER_PROVISIONER_APP_NAME) ??
    initializeApp(resolvedFirebaseConfig, USER_PROVISIONER_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      cleanEmail,
      password
    );
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    }
    return {
      uid: cred.user.uid,
      email: cred.user.email || cleanEmail,
    };
  } finally {
    await signOut(secondaryAuth).catch(() => {});
  }
}


export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
