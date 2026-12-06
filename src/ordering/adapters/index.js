// Picks the adapter. With the VITE_FIREBASE_* variables set the apps share one live database. Without them they
// fall back to the same device demo adapter, so a local checkout works with no setup.

import { createLocalAdapter } from './local.js';
import { createFirestoreAdapter } from './firestore.js';

export function readFirebaseConfig(env = import.meta.env) {
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };
  return Object.values(config).every((v) => typeof v === 'string' && v) ? config : null;
}

/** role: 'customer' (anonymous guests) or 'cashier' (email and password). */
export function createAdapter({ role }) {
  const firebaseConfig = readFirebaseConfig();
  return firebaseConfig ? createFirestoreAdapter({ firebaseConfig, role }) : createLocalAdapter();
}
