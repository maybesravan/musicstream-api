/**
 * Recommendation routes — combine YouTube trending with
 * Spotify's seed-based recommendation API.
 */

const router = require('express').Router();
const axios = require('axios');
const { authMiddleware } = require('../middleware/auth');
const { logger } = require('../middleware/logger');

const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';
const YT_KEY = process.env.YOUTUBE_API_KEY;

/**
 * GET /api/recommendations?seedTracks=id1,id2&seedArtists=a1&genres=pop,rock
 * Requires Spotify access token in Authorization header.
 */
router.get('/', async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const { seedTracks, seedArtists, genres, limit = 20 } = req.query;

    // If Spotify token present, use Spotify recommendations
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const params = { limit: Math.min(parseInt(limit, 10), 50), market: 'US' };
      if (seedTracks) params.seed_tracks = seedTracks;
      if (seedArtists) params.seed_artists = seedArtists;
      if (genres) params.seed_genres = genres;

      // Need at least one seed
      if (!params.seed_tracks && !params.seed_artists && !params.seed_genres) {
        params.seed_genres = 'pop,hip-hop';
      }

      const { data } = await axios.get('https://api.spotify.com/v1/recommendations', {
        params,
        headers: { Authorization: `Bearer ${token}` },
      });

      const tracks = data.tracks.map(t => ({
        id: `sp_${t.id}`,
        spotifyId: t.id,
        title: t.name,
        artist: t.artists.map(a => a.name).join(', '),
        artwork: t.album?.images?.[0]?.url ?? '',
        duration: Math.floor(t.duration_ms / 1000),
        source: 'spotify',
        uri: t.uri,
        previewUrl: t.preview_url,
      }));

      return res.json(tracks);
    }

    // Fallback: YouTube trending
    const { data } = await axios.get(`${YOUTUBE_API}/videos`, {
      params: {
        key: YT_KEY,
        part: 'snippet',
        chart: 'mostPopular',
        videoCategoryId: '10',
        maxResults: parseInt(limit, 10) || 20,
        regionCode: 'US',
      },
    });

    const items = data.items.map(item => ({
      id: `yt_${item.id}`,
      videoId: item.id,
      title: item.snippet.title,
      artist: item.snippet.channelTitle,
      artwork: item.snippet.thumbnails?.high?.url ?? '',
      source: 'youtube',
    }));

    res.json(items);
  } catch (err) {
    logger.error(`Recommendations error: ${err.message}`);
    next(err);
  }
});

module.exports = router;
