import { existsSync, readFileSync } from "node:fs";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(backendDirectory, "..");
const envPath = process.env.JARVIS_USER_DATA_PATH
  ? path.join(process.env.JARVIS_USER_DATA_PATH, ".env")
  : path.join(projectRoot, ".env");

dotenv.config({ path: envPath });

const rendererEnvPath = path.join(projectRoot, "renderer", ".env");
if (existsSync(rendererEnvPath)) {
  const rendererEnv = dotenv.parse(readFileSync(rendererEnvPath));
  const allowedRendererVariables = new Set([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_BUCKET",
    "SUPABASE_BUCKET",
  ]);
  for (const [key, value] of Object.entries(rendererEnv)) {
    if (allowedRendererVariables.has(key) && !process.env[key]) {
      process.env[key] = value;
    }
  }
}
