# TOEIC Listening Part 3 & Part 4

The module stores audio in the MongoDB GridFS bucket `toeic_listening_audio`.
Existing Vercel Blob, Cloudinary, and legacy audio storage remain unchanged.

## Seed

Dry-run is the default and reads the Excel workbook plus exact files named
`Day 1.mp3` through `Day 23.mp3`:

```bash
cd backend
npm run seed:toeic-listening -- \
  --input /absolute/path/TOEIC_Listening_Day_1-23.xlsx \
  --audio-dir /absolute/path/day-audio
```

Apply requires an explicit environment and confirmation:

```bash
APP_ENV=production \
ALLOW_PRODUCTION_TOEIC_LISTENING_SEED=true \
npm run seed:toeic-listening -- \
  --input /absolute/path/TOEIC_Listening_Day_1-23.xlsx \
  --audio-dir /absolute/path/day-audio \
  --apply --confirm-toeic-listening
```

The seed hashes every file with SHA-256, stores it once in GridFS, uses
`$setOnInsert` for lessons, verifies references, and removes unreferenced
module files after a successful apply. New files are cleaned up if apply fails.

## Student API

- `GET /api/v1/toeic-listening?part=3|4`
- `GET /api/v1/toeic-listening/:dayNumber`
- `GET /api/v1/toeic-listening/:dayNumber/audio-token`
- `GET /api/v1/toeic-listening/:dayNumber/audio?token=...`
- `POST /api/v1/toeic-listening/:dayNumber/complete`

The audio stream is student-authorized, uses GridFS streaming, supports Range
requests and returns `audio/mpeg`. The short-lived stream token is scoped to a
student and a single day; no GridFS or JWT secret is sent to the frontend.

The JSON manifest example is only a local fixture mapping for the CLI. It is
not a production audio reference and must not be committed with audio files.
