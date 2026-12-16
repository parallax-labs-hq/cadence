// Spacefast build only: stands in for 'firebase/app'. There is no Firebase app;
// the server lives on the same Space as the page.
export interface FirebaseApp {
  name: string;
  options: Record<string, unknown>;
}

export function initializeApp(options: Record<string, unknown> = {}): FirebaseApp {
  return { name: '[spacefast]', options };
}

export function getApp(): FirebaseApp {
  return { name: '[spacefast]', options: {} };
}
