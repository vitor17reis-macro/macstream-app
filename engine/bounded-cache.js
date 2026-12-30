'use strict';

/**
 * Helpers LRU/FIFO leves para limitar caches em memória (RAM segura no Intel 2019).
 * Re-inserção num hit move a chave para o fim da ordem de inserção (LRU).
 */
function getBoundedRecord(obj, key) {
  if (!obj || !Object.prototype.hasOwnProperty.call(obj, key)) return undefined;
  const val = obj[key];
  delete obj[key];
  obj[key] = val;
  return val;
}

function setBoundedRecord(obj, key, value, max = 30) {
  if (!obj || max <= 0) return value;
  if (Object.prototype.hasOwnProperty.call(obj, key)) {
    delete obj[key];
  }
  const keys = Object.keys(obj);
  while (keys.length >= max) {
    const oldest = keys.shift();
    delete obj[oldest];
  }
  obj[key] = value;
  return value;
}

function getBoundedMap(map, key) {
  if (!map || !map.has(key)) return undefined;
  const val = map.get(key);
  map.delete(key);
  map.set(key, val);
  return val;
}

function setBoundedMap(map, key, value, max = 16) {
  if (!map || max <= 0) return value;
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  map.set(key, value);
  return value;
}

module.exports = {
  getBoundedRecord,
  setBoundedRecord,
  getBoundedMap,
  setBoundedMap
};
