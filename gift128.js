/*
 * GIFT-128 (JavaScript) - khop voi khoi FPGA gift128_iterative / gift128_dec_iterative
 * Dung duoc trong trinh duyet, Node.js, Firebase Cloud Functions.
 *
 * Quy uoc giong FPGA/UART: chuoi hex 32 ky tu = 128 bit, ky tu dau la nibble cao nhat.
 *
 * Dinh dang noi dung QR (1 khoi 16 byte, ma hoa roi moi dua vao QR):
 *   byte 0..7   : qrId  (64 bit ngau nhien, luu trong Firestore -> tra ra nguoi dung)
 *   byte 8..11  : issued (thoi diem cap, giay UNIX; doi khi cap lai QR de vo hieu QR cu)
 *   byte 12..15 : CRC32 cua 12 byte dau (kiem tra giai ma dung khoa)
 */
(function (root) {
  "use strict";

  var SB = [1, 0xa, 4, 0xc, 6, 0xf, 3, 9, 2, 0xd, 0xb, 7, 5, 0, 8, 0xe];
  var ISB = []; SB.forEach(function (v, i) { ISB[v] = i; });

  var P = [];
  for (var i = 0; i < 128; i++)
    P.push(4 * Math.floor(i / 16) + 32 * ((3 * Math.floor((i % 16) / 4) + (i % 4)) % 4) + (i % 4));

  var RC = (function () {
    var c = 0, o = [];
    for (var r = 0; r < 40; r++) {
      c = ((c << 1) & 0x3f) | (((c >> 5) ^ (c >> 4) ^ 1) & 1);
      o.push(c);
    }
    return o;
  })();

  var M16 = 0xffffn;
  function ror16(x, n) { return ((x >> BigInt(n)) | (x << BigInt(16 - n))) & M16; }

  // Lich khoa: tra ve 40 round key (64 bit moi cai) = {k5,k4,k1,k0}
  function roundKeys(key) {
    var w = [];
    for (var i = 0; i < 8; i++) w.push((key >> BigInt(16 * i)) & M16);
    var rks = [];
    for (var r = 0; r < 40; r++) {
      rks.push((w[5] << 48n) | (w[4] << 32n) | (w[1] << 16n) | w[0]);
      w = [w[2], w[3], w[4], w[5], w[6], w[7], ror16(w[0], 12), ror16(w[1], 2)];
    }
    return rks;
  }

  function addKey(s, rk, rc) {
    var U = (rk >> 32n) & 0xffffffffn, V = rk & 0xffffffffn;
    for (var j = 0; j < 32; j++) {
      s ^= ((U >> BigInt(j)) & 1n) << BigInt(4 * j + 2);
      s ^= ((V >> BigInt(j)) & 1n) << BigInt(4 * j + 1);
    }
    s ^= 1n << 127n;
    var pos = [23, 19, 15, 11, 7, 3];
    for (var b = 0; b < 6; b++) s ^= BigInt((rc >> (5 - b)) & 1) << BigInt(pos[b]);
    return s;
  }

  function round(s, rk, rc) {
    var sub = 0n, i;
    for (i = 0; i < 32; i++) sub |= BigInt(SB[Number((s >> BigInt(4 * i)) & 15n)]) << BigInt(4 * i);
    var perm = 0n;
    for (i = 0; i < 128; i++) perm |= ((sub >> BigInt(i)) & 1n) << BigInt(P[i]);
    return addKey(perm, rk, rc);
  }

  function roundInv(s, rk, rc) {
    var a = addKey(s, rk, rc), sub = 0n, i;
    for (i = 0; i < 128; i++) sub |= ((a >> BigInt(P[i])) & 1n) << BigInt(i);
    var out = 0n;
    for (i = 0; i < 32; i++) out |= BigInt(ISB[Number((sub >> BigInt(4 * i)) & 15n)]) << BigInt(4 * i);
    return out;
  }

  function toBig(hex) {
    if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error("Can dung 32 ky tu hex");
    return BigInt("0x" + hex);
  }
  function toHex(x) { return x.toString(16).toUpperCase().padStart(32, "0"); }

  function encryptHex(ptHex, keyHex) {
    var s = toBig(ptHex), rks = roundKeys(toBig(keyHex));
    for (var r = 0; r < 40; r++) s = round(s, rks[r], RC[r]);
    return toHex(s);
  }

  function decryptHex(ctHex, keyHex) {
    var s = toBig(ctHex), rks = roundKeys(toBig(keyHex));
    for (var r = 39; r >= 0; r--) s = roundInv(s, rks[r], RC[r]);
    return toHex(s);
  }

  // ---------------- QR payload ----------------
  function crc32(bytes) {
    var c, crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      c = (crc ^ bytes[i]) & 0xff;
      for (var k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
      crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  function hexToBytes(h) { var b = []; for (var i = 0; i < h.length; i += 2) b.push(parseInt(h.substr(i, 2), 16)); return b; }
  function bytesToHex(b) { return b.map(function (x) { return ("0" + x.toString(16)).slice(-2); }).join("").toUpperCase(); }

  function randomBytes(n) {
    var a = new Uint8Array(n);
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.getRandomValues)
      globalThis.crypto.getRandomValues(a);
    else a.set(require("crypto").randomBytes(n));
    return Array.prototype.slice.call(a);
  }

  // Tao ban ro 16 byte cua QR: qrId + issued + CRC32.
  function makeQrPlainPayload(qrIdHex, issued) {
    var id = qrIdHex ? hexToBytes(qrIdHex) : randomBytes(8);
    if (id.length !== 8) throw new Error("qrId phai la 16 ky tu hex");
    issued = issued >>> 0 || Math.floor(Date.now() / 1000);
    var body = id.concat([(issued >>> 24) & 255, (issued >>> 16) & 255, (issued >>> 8) & 255, issued & 255]);
    var c = crc32(body);
    var plain = body.concat([(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]);
    return { qrId: bytesToHex(id), issued: issued, plainHex: bytesToHex(plain) };
  }

  // Tao noi dung QR ma hoa: tra ve { qrId, issued, cipherHex }.
  function makeQrPayload(keyHex, qrIdHex, issued) {
    var payload = makeQrPlainPayload(qrIdHex, issued);
    return {
      qrId: payload.qrId,
      issued: payload.issued,
      cipherHex: encryptHex(payload.plainHex, keyHex)
    };
  }

  // Giai ma + kiem tra CRC (cung viec ESP32 se lam sau khi FPGA tra plaintext)
  function parsePayload(plainHex) {
    var b = hexToBytes(plainHex);
    var c = crc32(b.slice(0, 12));
    var got = ((b[12] << 24) | (b[13] << 16) | (b[14] << 8) | b[15]) >>> 0;
    if (c !== got) return { ok: false };
    return {
      ok: true,
      qrId: bytesToHex(b.slice(0, 8)),
      issued: ((b[8] << 24) | (b[9] << 16) | (b[10] << 8) | b[11]) >>> 0
    };
  }

  function openQrPayload(cipherHex, keyHex) { return parsePayload(decryptHex(cipherHex, keyHex)); }

  var api = {
    encryptHex: encryptHex, decryptHex: decryptHex,
    makeQrPayload: makeQrPayload, makeQrPlainPayload: makeQrPlainPayload,
    parsePayload: parsePayload, openQrPayload: openQrPayload
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GIFT128 = api;

  // ---------------- Tu kiem tra: node gift128.js ----------------
  if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
    var Z = "00000000000000000000000000000000";
    var V = [
      [Z, Z, "CD0BD738388AD3F668B15A36CEB6FF92"],
      ["FEDCBA9876543210FEDCBA9876543210", "FEDCBA9876543210FEDCBA9876543210", "8422241A6DBF5A9346AF468409EE0152"],
      ["01015A5BC704D21122334400016A8D00", "000102030405060708090A0B0C0D0E0F", "2D02799A0E23E20E19D0FDC266ECEE6C"]
    ];
    var ok = true;
    V.forEach(function (v) {
      var e = encryptHex(v[0], v[1]), d = decryptHex(v[2], v[1]);
      var pass = e === v[2] && d === v[0];
      ok = ok && pass;
      console.log(pass ? "PASS" : "FAIL", e);
    });
    var key = "000102030405060708090A0B0C0D0E0F";
    var q = makeQrPayload(key);
    var back = openQrPayload(q.cipherHex, key);
    var good = back.ok && back.qrId === q.qrId && back.issued === q.issued;
    var bad = openQrPayload(q.cipherHex, "0F0E0D0C0B0A09080706050403020100");
    var t = q.cipherHex.slice(0, 31) + (q.cipherHex[31] === "0" ? "1" : "0");
    var tam = openQrPayload(t, key);
    console.log(good ? "PASS" : "FAIL", "QR roundtrip", q.qrId, q.issued, q.cipherHex);
    console.log(!bad.ok ? "PASS" : "FAIL", "sai khoa bi tu choi");
    console.log(!tam.ok ? "PASS" : "FAIL", "QR bi sua bi tu choi");
    process.exit(ok && good && !bad.ok && !tam.ok ? 0 : 1);
  }
})(typeof self !== "undefined" ? self : this);
