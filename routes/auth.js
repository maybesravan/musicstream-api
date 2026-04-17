/**
 * Auth routes — handles Spotify OAuth callback and custom token generation.
 */

const router = require('express').Router();
const axios = require('axios');
const { generateToken } = require('../middleware/auth');
const { getFirestore } = require('../config/firebase');
const { logger } = require('../middleware/logger');

/**
 * POST /api/auth/spotify
 * Exchange Spotify authorisation code for tokens on the server side.
 * Client sends: { code, codeVerifier, redirectUri }
 * Returns: { accessToken, refreshToken, expiresIn, user, jwt }
 */
router.post('/spotify', async (req, res, next) => {
  try {
    const { code, codeVerifier, redirectUri } = req.body;
    if (!code || !codeVerifier || !redirectUri) {
      return res.status(400).json({ error: 'Missing code, codeVerifier, or redirectUri' });
    }

    // Exchange code for tokens
    const params = new URLSearchParams({
      client_id: process.env.SPOTIFY_CLIENT_ID,
      client_secret: process.env.SPOTIFY_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });

    const tokenRes = await axios.post(
      'https://accounts.spotify.com/api/token',
      params.toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    const tokenData = tokenRes.data;

    // Fetch Spotify user profile
    const profileRes = await axios.get('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = profileRes.data;

    // Upsert user in Firestore
    try {
      const db = getFirestore();
      await db.collection('users').doc(profile.id).set({
        spotifyId: profile.id,
        displayName: profile.display_name,
        email: profile.email,
        avatarUrl: profile.images?.[0]?.url ?? null,
        product: profile.product,
        country: profile.country,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
    } catch (dbErr) {
      logger.warn(`Firestore upsert failed: ${dbErr.message} — continuing without persistence`);
    }

    // Generate app-level JWT
    const jwt = generateToken({
      sub: profile.id,
      email: profile.email,
      name: profile.display_name,
    });

    res.json({
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresIn: tokenData.expires_in,
      user: {
        id: profile.id,
        name: profile.display_name,
        email: profile.email,
        avatarUrl: profile.images?.[0]?.url ?? null,
        product: profile.product,
      },
      jwt,
    });
  } catch (err) {
    logger.error(`Spotify auth error: ${err.response?.data?.error_description ?? err.message}`);
    next(err);
  }
});

/**
 * POST /api/auth/refresh
 * Refresh Spotify tokens.
 * Client sends: { refreshToken }
 */
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ error: 'Missing refreshToken' });

    const params = new URLSearchParams({
      client_id: process.env.SPOTIFY_CLIENT_ID,
      client_secret: process.env.SPOTIFY_CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });

    const { data } = await axios.post(
      'https://accounts.spotify.com/api/token',
      params.toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    res.json({
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresIn: data.expires_in,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
