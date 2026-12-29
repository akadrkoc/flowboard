/**
 * Leaves for the login page after the session has ended. This loads the page
 * from scratch on purpose, so that nothing of the old session stays in memory.
 */
export function goToLogin(): void {
  window.location.assign(new URL("/login", window.location.origin));
}
