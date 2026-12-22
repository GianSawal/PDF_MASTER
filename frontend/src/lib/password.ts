/** Why this can't be the new password, or null. The service checks the same rules. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.'
  if (password !== password.trim()) return 'Remove the space at the start or end.'
  if (new TextEncoder().encode(password).length > 127) return 'This password is too long. Use up to 127 characters, or fewer with letters such as ñ.'
  return null
}

export const PASSWORD_NOTE = 'Your file and the password go to the service on this computer, not to the internet. Neither is kept: the copy is deleted as soon as the result is ready.'
