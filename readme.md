# Gym Log

A phone web app for logging gym work: strength sets, circuits, cardio machines, golf and walks from a Garmin watch,
daily totals and yearly fitness challenges. Plain JavaScript modules, no framework and no build step.

- Served by GitHub Pages and added to the phone's home screen. It works without a signal.
- Data is kept on the phone and, when signed in (invite only), synced to Supabase.
- `config.js` holds the project address and the publishable key only.

## Test

    npm install
    npm test

## Database changes

Migrations are in `supabase/migrations`. Push them before pushing code that needs them:

    npx supabase db push --remote --dry-run
    npx supabase db push --remote

## Laptop tools

- `node garmin-export.mjs` reads the local watch database and writes one file for Settings > Backup & restore.
  `--since YYYY-MM-DD` sets the start date and `--dry` writes nothing.
- `node db-load.mjs <backup.json>` checks that a backup loads into the local database.
- `node make-icons.mjs` makes the home-screen icons.

## Never commit

This repository is public: no backups, Garmin files (they hold heart-rate data), keys or passwords.
