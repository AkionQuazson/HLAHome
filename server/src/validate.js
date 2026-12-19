// Errors thrown with HttpError reach the client as { error: message }, so
// every message here is written for the person using the site.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message) => new HttpError(400, message);

export function username(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(name)) {
    throw badRequest('Username must be 3–32 letters, numbers, dots, dashes or underscores');
  }
  return name;
}

export function password(value, label = 'Password') {
  if (typeof value !== 'string' || value.length < 8) {
    throw badRequest(`${label} must be at least 8 characters`);
  }
  if (value.length > 200) throw badRequest(`${label} is too long`);
  return value;
}

export function displayName(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string') throw badRequest('Display name must be text');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) return fallback;
  if (name.length > 40) throw badRequest('Display name can be at most 40 characters');
  return name;
}

// App names and keys become part of URLs, so keep them plain.
export function slug(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(value)) {
    throw badRequest(`${label} must be 1–64 letters, numbers, dots, dashes or underscores`);
  }
  return value;
}
