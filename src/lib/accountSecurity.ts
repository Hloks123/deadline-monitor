export function normalizeAccountEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (
    email.length > 320 ||
    /[\u0000-\u0020\u007f]/.test(email) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return null;
  }
  return email;
}
