/**
 * Music routes — the app's main data endpoints.
 * Uses the JioSaavn API (saavn.sumit.co) — completely free, no API key needed.
 * Returns direct MP3/MP4 stream URLs in up to 320kbps quality.
 *
 * Endpoints:
 *  GET /api/music/search?q=...             — search songs
 *  GET /api/music/song/:id                 — get song details + stream URL
 *  GET /api/music/trending                 — trending / popular songs
 *  GET /api/music/genre?genre=pop          — genre-based suggestions
 *  GET /api/music/mixes                    — curated mood playlists
 *  GET /api/music/lyrics?id=...            — song lyrics (via LRCLIB)
 */

const router = require('express').Router();
const axios = require('axios');
const rateLimit = require('express-rate-limit');
const { logger } = require('../middleware/logger');

const SAAVN_API = 'https://saavn.sumit.co/api';

// ── Rate limiters ─────────────────────────────────────────────────────────────

const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: 'Search rate limit exceeded. Try again in a minute.' },
});

// ── Simple in-memory cache (5 min TTL) ────────────────────────────────────

const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function getCached(key) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.ts < CACHE_TTL) return entry.data;
  cache.delete(key);
  return null;
}

function setCache(key, data) {
  cache.set(key, { data, ts: Date.now() });
  if (cache.size > 300) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

// ── Helper: normalise a JioSaavn song object ──────────────────────────────

function normaliseSong(song) {
  const primaryArtists = song.artists?.primary?.map(a => a.name).join(', ')
    || song.primaryArtists || '';
  const artwork = song.image?.find(i => i.quality === '500x500')?.url
    || song.image?.find(i => i.quality === '150x150')?.url
    || song.image?.[0]?.url || null;
  // Prefer 320kbps, then 160kbps, then whatever is available
  const downloadUrls = song.downloadUrl || [];
  const streamUrl = downloadUrls.find(d => d.quality === '320kbps')?.url
    || downloadUrls.find(d => d.quality === '160kbps')?.url
    || downloadUrls.find(d => d.quality === '96kbps')?.url
    || downloadUrls[0]?.url || null;

  return {
    id: song.id,
    title: song.name || 'Unknown',
    artist: primaryArtists,
    album: song.album?.name || '',
    artwork,
    duration: song.duration || 0,
    year: song.year || '',
    language: song.language || '',
    playCount: song.playCount || 0,
    hasLyrics: song.hasLyrics || false,
    streamUrl,
    source: 'stream',
  };
}

// ── Helper: search JioSaavn and return normalised items ───────────────────

async function saavnSearch(query, limit = 20) {
  const { data } = await axios.get(`${SAAVN_API}/search/songs`, {
    params: { query, limit },
    timeout: 15000,
  });

  if (!data.success || !data.data?.results) return [];
  return data.data.results.map(normaliseSong);
}

// ── SEARCH ────────────────────────────────────────────────────────────────────

router.get('/search', searchLimiter, async (req, res, next) => {
  try {
    const { q, limit } = req.query;
    if (!q) return res.status(400).json({ error: 'Missing query "q"' });

    const cacheKey = `search:${q}:${limit || 20}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const items = await saavnSearch(q, parseInt(limit) || 20);
    const result = { items };

    setCache(cacheKey, result);
    res.json(result);
  } catch (err) {
    logger.error(`Search error: ${err.message}`);
    next(err);
  }
});

// ── SONG DETAILS (with stream URL) ────────────────────────────────────────

router.get('/song/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const cacheKey = `song:${id}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const { data } = await axios.get(`${SAAVN_API}/songs/${id}`, {
      timeout: 15000,
    });

    if (!data.success || !data.data?.[0]) {
      return res.status(404).json({ error: 'Song not found' });
    }

    const result = normaliseSong(data.data[0]);
    setCache(cacheKey, result);
    res.json(result);
  } catch (err) {
    logger.error(`Song fetch error: ${err.message}`);
    next(err);
  }
});

// ── TRENDING ──────────────────────────────────────────────────────────────────

router.get('/trending', async (req, res, next) => {
  try {
    const cacheKey = 'trending';
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const trendingQueries = [
      'trending songs 2026',
      'top hits latest',
      'new releases 2026',
    ];

    const results = await Promise.allSettled(
      trendingQueries.map(q => saavnSearch(q, 15))
    );

    const seen = new Set();
    const items = [];
    for (const r of results) {
      if (r.status === 'fulfilled') {
        for (const item of r.value) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            items.push(item);
          }
        }
      }
    }

    setCache(cacheKey, items);
    res.json(items);
  } catch (err) {
    logger.error(`Trending error: ${err.message}`);
    next(err);
  }
});

// ── GENRE-BASED SUGGESTIONS ──────────────────────────────────────────────────

router.get('/genre', async (req, res, next) => {
  try {
    const genre = req.query.genre || 'pop';
    const cacheKey = `genre:${genre}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const genreQueries = {
      pop: 'best pop songs',
      hiphop: 'best hip hop rap songs',
      rock: 'best rock songs',
      electronic: 'top EDM electronic songs',
      rnb: 'best r&b soul songs',
      jazz: 'best jazz songs',
      classical: 'best classical music',
      latin: 'top latin reggaeton songs',
      bollywood: 'latest bollywood songs',
      kpop: 'top kpop songs',
      indie: 'best indie songs',
      lofi: 'lofi chill beats',
      workout: 'best workout songs',
      chill: 'chill vibes music',
      punjabi: 'latest punjabi songs',
      tamil: 'latest tamil songs',
      telugu: 'latest telugu songs',
      romantic: 'romantic love songs hindi',
    };

    const query = genreQueries[genre.toLowerCase()] || `top ${genre} songs`;
    const items = await saavnSearch(query, 20);

    const result = { genre, items };
    setCache(cacheKey, result);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── CURATED MIXES ─────────────────────────────────────────────────────────────

router.get('/mixes', async (req, res, next) => {
  try {
    const cacheKey = 'mixes';
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const mixDefs = [
      { id: 'hot',       name: '🔥 Hot Right Now',   query: 'trending songs 2026' },
      { id: 'chill',     name: '😌 Chill Vibes',     query: 'chill relaxing songs' },
      { id: 'workout',   name: '💪 Workout Energy',   query: 'workout gym songs' },
      { id: 'romance',   name: '❤️ Love Songs',      query: 'romantic love songs hindi' },
      { id: 'party',     name: '🎉 Party Anthems',   query: 'party dance songs' },
      { id: 'retro',     name: '🕺 Retro Classics',  query: 'retro hindi classic songs' },
      { id: 'bollywood', name: '🎬 Bollywood Hits',  query: 'bollywood hit songs' },
      { id: 'sleep',     name: '🌙 Sleep & Relax',   query: 'sleep calm peaceful music' },
    ];

    const results = await Promise.allSettled(
      mixDefs.map(async (mix) => {
        const tracks = await saavnSearch(mix.query, 15);
        return {
          id: mix.id,
          name: mix.name,
          artwork: tracks[0]?.artwork || null,
          tracks,
        };
      })
    );

    const mixes = results
      .filter(r => r.status === 'fulfilled' && r.value.tracks.length > 0)
      .map(r => r.value);

    setCache(cacheKey, mixes);
    res.json(mixes);
  } catch (err) {
    next(err);
  }
});

// ── LYRICS ────────────────────────────────────────────────────────────────────

router.get('/lyrics', async (req, res, next) => {
  try {
    const { id, title, artist } = req.query;

    // Try LRCLIB for synced lyrics (works for all languages)
    if (title) {
      const cacheKey = `lyrics:lrclib:${title}:${artist || ''}`;
      const cached = getCached(cacheKey);
      if (cached) return res.json(cached);

      try {
        const { data } = await axios.get('https://lrclib.net/api/search', {
          params: { q: `${title} ${artist || ''}`.trim() },
          timeout: 8000,
        });

        if (data?.[0]) {
          const best = data[0];
          const result = {
            syncedLyrics: best.syncedLyrics || null,
            plainLyrics: best.plainLyrics || null,
            source: 'lrclib',
          };
          setCache(cacheKey, result);
          return res.json(result);
        }
      } catch {}
    }

    // Try JioSaavn song lyrics endpoint
    if (id) {
      const cacheKey = `lyrics:saavn:${id}`;
      const cached = getCached(cacheKey);
      if (cached) return res.json(cached);

      try {
        const { data } = await axios.get(`${SAAVN_API}/songs/${id}/lyrics`, {
          timeout: 10000,
        });

        if (data.success && data.data?.lyrics) {
          const result = {
            plainLyrics: data.data.lyrics,
            syncedLyrics: null,
            source: 'saavn',
          };
          setCache(cacheKey, result);
          return res.json(result);
        }
      } catch {}
    }

    res.json({ lyrics: null, syncedLyrics: null, plainLyrics: null });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
