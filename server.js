/**
 * MusicStream Backend Server
 * Express API with Firebase, Spotify, and YouTube integrations.
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { logger } = require('./middleware/logger');
const musicRoutes = require('./routes/music');

// These routes are optional — only loaded if their dependencies are configured
let authRoutes, playlistRoutes, recommendationRoutes;
try { authRoutes = require('./routes/auth'); } catch(e) { logger.warn('Auth routes not loaded: ' + e.message); }
try { playlistRoutes = require('./routes/playlists'); } catch(e) { logger.warn('Playlist routes not loaded: ' + e.message); }
try { recommendationRoutes = require('./routes/recommendations'); } catch(e) { logger.warn('Recommendation routes not loaded: ' + e.message); }

const app = express();
const PORT = process.env.PORT || 3001;

// ── Security middleware ────────────────────────────────────────────────────────

app.use(helmet());

// In development, allow all origins so the Expo dev client can connect.
// In production, restrict to your actual domains.
const isProduction = process.env.NODE_ENV === 'production';
app.use(
  cors(
    isProduction
      ? {
          origin: process.env.CORS_ORIGINS?.split(',').map(s => s.trim()) ?? [],
          methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
          allowedHeaders: ['Content-Type', 'Authorization'],
        }
      : {} // Allow all origins in development
  )
);
app.use(express.json({ limit: '1mb' }));

// Global rate limit — 100 requests per 15 minutes per IP
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
}));

// Request logging
app.use((req, _res, next) => {
  logger.info(`${req.method} ${req.path}`);
  next();
});

// ── Routes ─────────────────────────────────────────────────────────────────────

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', version: '1.0.0', timestamp: new Date().toISOString() });
});

// Core route — always available (YouTube search, trending, genres, mixes, charts, lyrics)
app.use('/api/music', musicRoutes);

// Optional routes (Spotify auth, Firestore playlists, recommendations)
if (authRoutes) app.use('/api/auth', authRoutes);
if (playlistRoutes) app.use('/api/playlists', playlistRoutes);
if (recommendationRoutes) app.use('/api/recommendations', recommendationRoutes);

// ── Error handler ──────────────────────────────────────────────────────────────

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  logger.error(err.stack);
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    error: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
});

// 404
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ── Start ──────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  logger.info(`MusicStream API running at http://localhost:${PORT}`);
});

module.exports = app;
