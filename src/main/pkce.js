'use strict';
const crypto = require('crypto');

const b64url = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 86-character high-entropy verifier (RFC 7636 allows 43–128). */
const createVerifier = () => b64url(crypto.randomBytes(64));

const pkceChallenge = (verifier) => b64url(crypto.createHash('sha256').update(verifier).digest());

module.exports = { b64url, createVerifier, pkceChallenge };
