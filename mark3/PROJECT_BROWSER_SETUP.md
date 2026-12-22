# Document storage setup

## Project Browser

Project Browser continues to use Firebase Authentication, Firestore, and Storage. Enable Email/Password in Firebase Console, set the `VITE_FIREBASE_*` values in the root `.env`, and deploy its rules:

```text
firebase deploy --only firestore:rules,storage
```

Project documents remain in `projects/{projectId}/documents/{fileId}` with bytes in `projects/{projectId}/{folderName}/{fileId}`. This Supabase migration applies to the Dashboard **My Doc** area only.

## Dashboard My Doc (Supabase)

1. In Supabase, create a **private** Storage bucket whose name matches `SUPABASE_BUCKET`. The development backend can read the URL and bucket from `renderer/.env`; set `SUPABASE_URL` and `SUPABASE_BUCKET` in the root `.env` if you need to override them.
2. In the Supabase SQL Editor, run [`supabase/my-documents.sql`](./supabase/my-documents.sql) to create the My Doc metadata tables. Row Level Security is enabled and client roles have no table access.
3. Add a server-side `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) to the root `.env`. Do not put this key in `renderer/.env`, expose it to Vite, or paste it into chat. It is required for backend Storage and database operations.
4. Start Jarvis with `npm start` or `npm run dev`. The Electron main process starts the local backend and generates its local API token automatically.

In development, the backend can fall back to the public URL and bucket in `renderer/.env`. The installed app does not bundle that file, so put `SUPABASE_URL`, `SUPABASE_BUCKET`, and the server-only key in the Electron user-data `.env`. On Windows, the user-data folder is `%APPDATA%\\Jarvis Browser`.

My Doc stores rows in `my_doc_folders` and `my_doc_files`, with file bytes in the private Supabase bucket at `my-documents/{folderId}/{fileId}`. Uploads are limited to 25 MB and validated by the renderer and backend. The secret key is used only by the local backend; renderer calls go through restricted Electron IPC and token-protected loopback routes. The Firebase service-account file is no longer used by My Doc. Never commit or share the Supabase secret key or `.env`.
