'use strict';

const https = require('https');
const dns = require('dns');
const { getBoundedMap, setBoundedMap } = require('./bounded-cache');

/**
 * Proteção SSRF e resolução DNS segura (com fallback DoH) para pedidos IPTV externos.
 */
function createSsrfGuard({ port, isTestEnv }) {
  function parseIpv6ToHextets(rawIp) {
    let ip = String(rawIp || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
    if (!ip.includes(':')) return null;
    // Converte sufixo IPv4 em 2 hextets (ex.: ::ffff:127.0.0.1 -> ::ffff:7f00:1)
    const v4Match = ip.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4Match) {
      const octs = [v4Match[2], v4Match[3], v4Match[4], v4Match[5]].map(Number);
      if (octs.some(o => !Number.isInteger(o) || o < 0 || o > 255)) return null;
      const hi = ((octs[0] << 8) | octs[1]).toString(16);
      const lo = ((octs[2] << 8) | octs[3]).toString(16);
      ip = `${v4Match[1]}${hi}:${lo}`;
    }
    const halves = ip.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    if (halves.length === 1 && left.length !== 8) return null;
    if (halves.length === 2 && (left.length + right.length) > 7) return null;
    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    const parts = [...left, ...Array(missing).fill('0'), ...right];
    if (parts.length !== 8) return null;
    const out = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/i.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  }

  function isPrivateOrLoopbackIp(ipStr, allowTestLoopback = false) {
    const ip = String(ipStr || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0].trim();
    if (!ip) return true;
    if (ip.includes(':')) {
      const h = parseIpv6ToHextets(ip);
      if (!h) return true; // IPv6 malformado -> bloquear por defeito
      const isAllZeroPrefix6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
      const isAllZero = isAllZeroPrefix6 && h[6] === 0 && h[7] === 0;
      const isLoopback6 = isAllZeroPrefix6 && h[6] === 0 && h[7] === 1;
      if (isAllZero || isLoopback6) return true;
      // IPv4-mapped (::ffff:0:0/96), IPv4-translated SIIT (::ffff:0:0:0/96) ou IPv4-compatible legado (::/96)
      const isV4Mapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
      const isV4Translated = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
      const isV4Compat = isAllZeroPrefix6 && (h[6] !== 0 || h[7] > 1);
      if (isV4Mapped || isV4Translated || isV4Compat) {
        const dotted = `${(h[6] >> 8) & 255}.${h[6] & 255}.${(h[7] >> 8) & 255}.${h[7] & 255}`;
        return isPrivateOrLoopbackIp(dotted, allowTestLoopback);
      }
      // Link-local fe80::/10, Site-local legado fec0::/10, ULA fc00::/7, Multicast ff00::/8
      if ((h[0] & 0xffc0) === 0xfe80) return true;
      if ((h[0] & 0xffc0) === 0xfec0) return true;
      if ((h[0] & 0xfe00) === 0xfc00) return true;
      if ((h[0] & 0xff00) === 0xff00) return true;
      return false;
    }
    if (ip === '0.0.0.0' || ip === '255.255.255.255') return true;
    if (/^(10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)) return true;
    if (/^127\./.test(ip)) return !allowTestLoopback;
    return false;
  }

  const dohCache = new Map();
  const DOH_CACHE_MAX = 250;
  function resolveViaDoh(hostname, opts, cb) {
    let done = false;
    const finish = (err, address, family) => {
      if (done) return;
      done = true;
      cb(err, address, family);
    };
    const replyIp = (ip) => {
      if (opts && opts.all) return finish(null, [{ address: ip, family: 4 }]);
      return finish(null, ip, 4);
    };
    const hit = getBoundedMap(dohCache, hostname);
    if (hit) {
      if (hit.exp > Date.now()) return replyIp(hit.ip);
      dohCache.delete(hostname);
    }
    const req = https.get(`https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`, {
      headers: { Accept: 'application/dns-json' },
      timeout: 2500
    }, (res) => {
      const chunks = [];
      let len = 0;
      res.on('error', (err) => finish(err));
      res.on('data', d => { len += d.length; if (len <= 65536) chunks.push(d); });
      res.on('end', () => {
        if (done) return;
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const answers = Array.isArray(data && data.Answer) ? data.Answer : [];
          let blockedPrivate = false;
          for (const a of answers) {
            const ip = a && Number(a.type) === 1 ? String(a.data || '').trim() : '';
            if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) continue;
            if (isPrivateOrLoopbackIp(ip, false)) { blockedPrivate = true; continue; }
            setBoundedMap(dohCache, hostname, { ip, exp: Date.now() + 300000 }, DOH_CACHE_MAX);
            return replyIp(ip);
          }
          return finish(new Error(blockedPrivate ? 'DNS Rebinding bloqueado para IP privado/loopback.' : 'Falha na resolução DNS (DoH).'));
        } catch (err) {
          return finish(err);
        }
      });
    });
    req.on('timeout', () => {
      try { req.destroy(); } catch (_) {}
      finish(new Error('Timeout DoH DNS.'));
    });
    req.on('error', (err) => finish(err));
  }

  function createSafeDnsLookup(allowTestLoopback) {
    return (hostname, options, callback) => {
      const cb = typeof options === 'function' ? options : callback;
      const opts = typeof options === 'object' && options !== null ? options : {};
      dns.lookup(hostname, opts, (err, address, family) => {
        const isPriv = !err && (Array.isArray(address)
          ? address.some(a => isPrivateOrLoopbackIp(a && a.address, allowTestLoopback))
          : isPrivateOrLoopbackIp(address, allowTestLoopback));
        const canTryDoh = !allowTestLoopback && !isTestEnv &&
          !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) && !hostname.includes(':') &&
          !/^(localhost|.*\.(local|internal|localhost))$/i.test(hostname);
        if ((err || isPriv) && canTryDoh) {
          return resolveViaDoh(hostname, opts, (dohErr, dohAddr, dohFam) => {
            if (!dohErr && dohAddr) return cb(null, dohAddr, dohFam);
            return cb(err || dohErr || new Error('DNS Rebinding bloqueado para IP privado/loopback.'));
          });
        }
        if (err) return cb(err);
        if (Array.isArray(address)) {
          if (isPriv) {
            return cb(new Error('DNS Rebinding bloqueado para IP privado/loopback.'));
          }
          return cb(null, address);
        }
        if (isPriv) {
          return cb(new Error('DNS Rebinding bloqueado para IP privado/loopback.'));
        }
        return cb(null, address, family);
      });
    };
  }

  function isSafeIptvUrl(rawUrl, isRedirect = false) {
    let parsed = null;
    try { parsed = new URL(rawUrl); } catch (e) { return false; }
    if (!parsed || !/^https?:$/i.test(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (/\.(local|internal|localhost)$/i.test(host)) return false;
    const isLoopback = host === 'localhost' || /^127\./.test(host);
    if (isLoopback) {
      const targetPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
      if (targetPort === Number(port) || isRedirect || !isTestEnv) return false;
      return true;
    }
    if (/^[\da-f:.]+$/i.test(host) && (host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host))) {
      return !isPrivateOrLoopbackIp(host, false);
    }
    return true;
  }

  return {
    isPrivateOrLoopbackIp,
    createSafeDnsLookup,
    isSafeIptvUrl,
    resolveViaDoh,
    dohCache
  };
}

module.exports = { createSsrfGuard };
