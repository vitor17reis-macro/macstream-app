'use strict';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Sanitiza recursivamente um payload JSON restaurado de backup contra
 * prototype pollution (__proto__, constructor, prototype).
 */
function sanitizeBackupObject(val, depth = 0) {
  if (depth > 24 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeBackupObject(item, depth + 1));
  }
  const out = {};
  for (const key of Object.keys(val)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = sanitizeBackupObject(val[key], depth + 1);
  }
  return out;
}

module.exports = { sanitizeBackupObject };
