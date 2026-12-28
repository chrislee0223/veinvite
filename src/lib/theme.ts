export const THEME_STORAGE_KEY = 'veinvite_theme';
export const THEME_CHOICES = ['auto', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

const LIGHT_QUERY = '(prefers-color-scheme: light)';
const CHANGE_EVENT = 'veinvite-theme-change';

/**
 * Runs in <head> before the first paint, so a light phone never flashes dark.
 * Storage can throw in a hardened WebView: the phone setting is used then.
 */
export const THEME_BOOT_SCRIPT = `(function(){var c;try{c=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}
var l=c==='light'||(c!=='dark'&&window.matchMedia&&matchMedia('${LIGHT_QUERY}').matches);
document.documentElement.setAttribute('data-theme',l?'light':'dark')})()`;

// Holds the choice for this visit when the browser refuses to store it.
let unsavedChoice: ThemeChoice | null = null;

export function readThemeChoice(): ThemeChoice {
  if (unsavedChoice) return unsavedChoice;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'auto';
  } catch {
    return 'auto';
  }
}

export function isLightTheme(): boolean {
  const choice = readThemeChoice();
  if (choice !== 'auto') return choice === 'light';
  return window.matchMedia?.(LIGHT_QUERY).matches ?? false;
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', isLightTheme() ? 'light' : 'dark');
}

export function chooseTheme(choice: ThemeChoice) {
  unsavedChoice = null;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    unsavedChoice = choice;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Tells the listener about a new choice here, in another tab, or on the phone. */
export function subscribeTheme(listener: () => void) {
  const update = () => {
    applyTheme();
    listener();
  };
  const phone = window.matchMedia?.(LIGHT_QUERY);
  phone?.addEventListener?.('change', update);
  window.addEventListener(CHANGE_EVENT, update);
  window.addEventListener('storage', update);
  return () => {
    phone?.removeEventListener?.('change', update);
    window.removeEventListener(CHANGE_EVENT, update);
    window.removeEventListener('storage', update);
  };
}
