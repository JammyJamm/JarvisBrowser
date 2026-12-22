import assert from "node:assert/strict";
import {
  createMyDocFolder,
  listMyDocFolders,
  uploadMyDocument,
} from "../backend/myDocumentsSupabaseService.js";

await assert.rejects(
  createMyDocFolder("unsafe/name"),
  /cannot contain slashes/,
);
await assert.rejects(
  uploadMyDocument({
    fileName: encodeURIComponent("../private.pdf"),
    fileType: "application/pdf",
    bytes: Buffer.from("file"),
    folderId: "root",
  }),
  /file name is invalid/i,
);
await assert.rejects(
  uploadMyDocument({
    fileName: encodeURIComponent("unsupported.exe"),
    fileType: "application/octet-stream",
    bytes: Buffer.from("file"),
    folderId: "root",
  }),
  /not supported/,
);
await assert.rejects(
  uploadMyDocument({
    fileName: encodeURIComponent("report.pdf"),
    fileType: "image/png",
    bytes: Buffer.from("file"),
    folderId: "root",
  }),
  /does not match its extension/,
);

const envKeys = [
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_BUCKET",
];
const previousEnv = new Map(
  envKeys.map((key) => [key, process.env[key]]),
);
try {
  process.env.SUPABASE_URL = "https://test-project.supabase.co";
  process.env.SUPABASE_BUCKET = "test-bucket";
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  await assert.rejects(
    uploadMyDocument({
      fileName: encodeURIComponent("notes.txt"),
      fileType: "text/plain",
      bytes: Buffer.from("notes"),
      folderId: "root",
    }),
    /Set SUPABASE_SECRET_KEY in the root \.env/,
  );

  process.env.SUPABASE_SECRET_KEY = "test-only-not-a-real-key";
  process.env.SUPABASE_URL = "http://supabase.example";
  await assert.rejects(
    listMyDocFolders(),
    /SUPABASE_URL must use HTTPS/,
  );
} finally {
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

console.log("My Doc Supabase validation tests passed.");
