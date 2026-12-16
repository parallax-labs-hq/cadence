// Spacefast build only: stands in for 'firebase/auth'.
//
// Sign-in uses Google's own "Sign in with Google" button (Google Identity
// Services). The server checks the ID token with Google and starts a session
// cookie; this file only mirrors the Firebase Auth calls the app makes.
import { call } from './api';
import { clearSnapshotCache } from './firestore';
import type { FirebaseApp } from './app';

export interface UserInfo {
  providerId: string;
  email: string | null;
}

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  tenantId: string | null;
  providerData: UserInfo[];
  getIdToken(): Promise<string>;
}

interface WireUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  emailVerified: boolean;
}

interface SessionReply {
  user: WireUser | null;
  clientId: string;
}

export interface Auth {
  currentUser: User | null;
}

const auth: Auth = { currentUser: null };
let observers: Array<(user: User | null) => void> = [];
let clientId = '';
let ready: Promise<void> | null = null;

function toUser(w: WireUser): User {
  return {
    uid: w.uid,
    email: w.email,
    displayName: w.displayName,
    photoURL: w.photoURL,
    emailVerified: w.emailVerified,
    isAnonymous: false,
    tenantId: null,
    providerData: [{ providerId: 'google.com', email: w.email }],
    getIdToken: async () => '',
  };
}

function setUser(user: User | null): void {
  auth.currentUser = user;
  observers.forEach((fn) => fn(user));
}

function loadSession(): Promise<void> {
  if (!ready) {
    ready = call<SessionReply>('auth', 'session')
      .then((res) => {
        clientId = res.clientId;
        auth.currentUser = res.user ? toUser(res.user) : null;
      })
      .catch((err) => {
        console.error('Cadence: could not check the session', err);
        auth.currentUser = null;
      });
  }
  return ready;
}

export function getAuth(_app?: FirebaseApp): Auth {
  void loadSession();
  return auth;
}

export class GoogleAuthProvider {
  providerId = 'google.com';
  setCustomParameters(_params: Record<string, string>): GoogleAuthProvider {
    return this;
  }
  addScope(_scope: string): GoogleAuthProvider {
    return this;
  }
}

export function onAuthStateChanged(_auth: Auth, next: (user: User | null) => void): () => void {
  observers.push(next);
  void loadSession().then(() => {
    if (observers.indexOf(next) >= 0) next(auth.currentUser);
  });
  return () => {
    observers = observers.filter((fn) => fn !== next);
  };
}

// ---------------------------------------------------------------------------
// Google button in a small dialog, standing in for signInWithPopup
// ---------------------------------------------------------------------------

interface GoogleId {
  accounts: {
    id: {
      initialize(options: { client_id: string; callback: (res: { credential: string }) => void; ux_mode?: string }): void;
      renderButton(el: HTMLElement, options: Record<string, unknown>): void;
      cancel(): void;
    };
  };
}

let gisLoading: Promise<GoogleId> | null = null;

function loadGoogleScript(): Promise<GoogleId> {
  const existing = (window as unknown as { google?: GoogleId }).google;
  if (existing?.accounts?.id) return Promise.resolve(existing);
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.onload = () => {
        const g = (window as unknown as { google?: GoogleId }).google;
        if (g?.accounts?.id) resolve(g);
        else reject(new Error('Google sign-in did not load.'));
      };
      script.onerror = () => {
        gisLoading = null;
        reject(new Error('Could not reach Google sign-in. Check the network and try again.'));
      };
      document.head.appendChild(script);
    });
  }
  return gisLoading;
}

function authError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  err.name = 'FirebaseError';
  return err;
}

export async function signInWithPopup(_auth: Auth, _provider: GoogleAuthProvider): Promise<{ user: User }> {
  await loadSession();
  if (!clientId) throw authError('auth/operation-not-allowed', 'Sign-in is not set up on this server yet.');
  const google = await loadGoogleScript();

  return new Promise((resolve, reject) => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Sign in with Google');
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55)';
    const panel = document.createElement('div');
    panel.style.cssText =
      'background:#fff;color:#0f172a;border-radius:12px;padding:24px 28px;min-width:280px;box-shadow:0 20px 50px rgba(0,0,0,.3);font:15px system-ui,sans-serif;text-align:center';
    const title = document.createElement('p');
    title.textContent = 'Sign in to Cadence';
    title.style.cssText = 'margin:0 0 16px;font-weight:600';
    const slot = document.createElement('div');
    slot.style.cssText = 'display:flex;justify-content:center;min-height:44px';
    const status = document.createElement('p');
    status.style.cssText = 'margin:12px 0 0;font-size:13px;color:#b91c1c;min-height:1em';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'margin-top:12px;background:none;border:0;color:#475569;cursor:pointer;font:inherit';
    panel.append(title, slot, status, cancel);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    let finished = false;
    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') giveUp();
    };
    const giveUp = () => {
      if (finished) return;
      finished = true;
      close();
      reject(authError('auth/popup-closed-by-user', 'Sign-in was cancelled.'));
    };
    cancel.addEventListener('click', giveUp);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) giveUp();
    });
    document.addEventListener('keydown', onKey);

    google.accounts.id.initialize({
      client_id: clientId,
      callback: (res) => {
        status.textContent = '';
        call<{ user: WireUser }>('auth', 'google', { credential: res.credential })
          .then((reply) => {
            finished = true;
            close();
            const user = toUser(reply.user);
            setUser(user);
            resolve({ user });
          })
          .catch((err: Error) => {
            status.textContent = err.message;
          });
      },
    });
    google.accounts.id.renderButton(slot, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill' });
  });
}

export async function signOut(_auth: Auth): Promise<void> {
  await call('auth', 'signout', {});
  clearSnapshotCache();
  setUser(null);
}
