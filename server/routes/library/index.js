const express = require('express');
const router = express.Router();

const moviesRouter = require('./movies');
const showsEpisodesRouter = require('./showsEpisodes');
const systemRouter = require('./system');
const subtitlesRouter = require('./subtitles');
const musicRouter = require('./music');
const booksRouter = require('./books');

// Movie routes under /movies
router.use('/movies', moviesRouter);

// Subtitles routes under /subtitles
router.use('/subtitles', subtitlesRouter);

// Show + episode routes (both prefixed appropriately in the router)
router.use('/', showsEpisodesRouter);

// System routes: paths, scan, bulk, duplicates, calendar, downloads, stats
router.use('/', systemRouter);

// Music routes under /music
router.use('/music', musicRouter);

// Books routes under /books
router.use('/books', booksRouter);

module.exports = router;
