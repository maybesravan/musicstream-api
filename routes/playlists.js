/**
 * Playlist routes — CRUD for playlists stored in Firestore.
 */

const router = require('express').Router();
const { authMiddleware } = require('../middleware/auth');
const { getFirestore } = require('../config/firebase');
const { logger } = require('../middleware/logger');

// All playlist routes require authenticated user
router.use(authMiddleware);

/**
 * GET /api/playlists — list user's playlists.
 */
router.get('/', async (req, res, next) => {
  try {
    const db = getFirestore();
    const snap = await db
      .collection('playlists')
      .where('userId', '==', req.user.sub)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();

    const playlists = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    res.json(playlists);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/playlists — create a new playlist.
 * Body: { name, tracks?: [] }
 */
router.post('/', async (req, res, next) => {
  try {
    const { name, tracks = [] } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Playlist name is required' });

    const db = getFirestore();
    const doc = await db.collection('playlists').add({
      userId: req.user.sub,
      name: name.trim().slice(0, 120),
      tracks: tracks.slice(0, 500),     // cap tracks
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    res.status(201).json({ id: doc.id, name, tracks });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/playlists/:id — update playlist name / tracks.
 */
router.put('/:id', async (req, res, next) => {
  try {
    const db = getFirestore();
    const ref = db.collection('playlists').doc(req.params.id);
    const doc = await ref.get();

    if (!doc.exists) return res.status(404).json({ error: 'Playlist not found' });
    if (doc.data().userId !== req.user.sub) return res.status(403).json({ error: 'Forbidden' });

    const updates = {};
    if (req.body.name) updates.name = req.body.name.slice(0, 120);
    if (req.body.tracks) updates.tracks = req.body.tracks.slice(0, 500);
    updates.updatedAt = new Date().toISOString();

    await ref.update(updates);
    res.json({ id: ref.id, ...updates });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/playlists/:id
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const db = getFirestore();
    const ref = db.collection('playlists').doc(req.params.id);
    const doc = await ref.get();

    if (!doc.exists) return res.status(404).json({ error: 'Playlist not found' });
    if (doc.data().userId !== req.user.sub) return res.status(403).json({ error: 'Forbidden' });

    await ref.delete();
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/playlists/:id/tracks — add track to playlist.
 */
router.post('/:id/tracks', async (req, res, next) => {
  try {
    const { track } = req.body;
    if (!track?.id) return res.status(400).json({ error: 'Track data required' });

    const db = getFirestore();
    const ref = db.collection('playlists').doc(req.params.id);
    const doc = await ref.get();

    if (!doc.exists) return res.status(404).json({ error: 'Playlist not found' });
    if (doc.data().userId !== req.user.sub) return res.status(403).json({ error: 'Forbidden' });

    const tracks = doc.data().tracks ?? [];
    if (tracks.some(t => t.id === track.id)) {
      return res.status(409).json({ error: 'Track already in playlist' });
    }
    if (tracks.length >= 500) {
      return res.status(400).json({ error: 'Playlist is full (max 500 tracks)' });
    }

    tracks.push(track);
    await ref.update({ tracks, updatedAt: new Date().toISOString() });
    res.json({ added: true, total: tracks.length });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
