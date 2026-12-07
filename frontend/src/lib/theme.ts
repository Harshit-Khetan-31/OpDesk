// Shared by the root layout (server) and ThemeToggle (client). Kept out of the "use client" file because a
// server component importing a constant from a client module gets a client reference, not the string.
export const THEME_KEY = "opdesk-theme";

/** Runs before paint (inlined in the root layout) so a Night shift user never sees a light flash. */
export const themeBootScript = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.classList.add('dark')}catch(e){}`;
