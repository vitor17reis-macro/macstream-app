'use strict';

const https = require('https');
const dns = require('dns');

/**
 * Proteção SSRF e resolução DNS segura (com fallback DoH) para pedidos IPTV externos.
 */
function createSsrfGuard({ port, isTestEnv }) {
  function isPrivateOrLoopbackIp(ipStr, allowTestLoopback = false) {
    let ip = String(ipStr || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (!ip) return true;
    if (ip === '0.0.0.0' || ip === '255.255.255.255' || ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:1') return true;
    if (/^(fe80:|fc00:|fd00:|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:)/i.test(ip)) return true;
    if (/^(10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)) return true;
    if (/^127\./.test(ip)) return !allowTestLoopback;
    return false;
  }

  const dohCache = new Map();
  function resolveViaDoh(hostname, opts, cb) {
    const replyIp = (ip) => {
      if (opts && opts.all) return cb(null, [{ address: ip, family: 4 }]);
      return cb(null, ip, 4);
    };
    const hit = dohCache.get(hostname);
    if (hit && hit.exp > Date.now()) return replyIp(hit.ip);
    const req = https.get(`https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`, {
      headers: { Accept: 'application/dns-json' },
      timeout: 2500
    }, (res) => {
      const chunks = [];
      let len = 0;
      res.on('data', d => { len += d.length; if (len <= 65536) chunks.push(d); });
      res.on('end', () => {
        try {
          const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const answers = Array.isArray(data && data.Answer) ? data.Answer : [];
          let blockedPrivate = false;
          for (const a of answers) {
            const ip = a && Number(a.type) === 1 ? String(a.data || '').trim() : '';
            if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) continue;
            if (isPrivateOrLoopbackIp(ip, false)) { blockedPrivate = true; continue; }
            if (dohCache.size > 500) dohCache.clear();
            dohCache.set(hostname, { ip, exp: Date.now() + 300000 });
            return replyIp(ip);
          }
          return cb(new Error(blockedPrivate ? 'DNS Rebinding bloqueado para IP privado/loopback.' : 'Falha na resolução DNS (DoH).'));
        } catch (err) {
          return cb(err);
        }
      });
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} cb(new Error('Timeout DoH DNS.')); });
    req.on('error', (err) => cb(err));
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
    let host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (host.startsWith('::ffff:')) host = host.slice(7);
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
    isSafeIptvUrl
  };
}

module.exports = { createSsrfGuard };
