// backend/auth/credential-manager.js
// Secure credential storage using AES-256-GCM with per-record random IV.

import fs from "fs";
import path from "path";
import crypto from "crypto";

const DEFAULT_FILE = path.join(process.cwd(), "backend", "auth", "credentials.json");
const KEY_SALT = "jarvis-credential-manager-v2";

function resolveSecretKey() {
  const secret = process.env.JARVIS_CREDENTIAL_SECRET;
  if (!secret || secret.length < 16) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "JARVIS_CREDENTIAL_SECRET environment variable (>= 16 chars) is required in production.",
      );
    }
    return crypto.scryptSync("jarvis-local-dev-only-secret", KEY_SALT, 32);
  }
  return crypto.scryptSync(secret, KEY_SALT, 32);
}

export default class CredentialManager {
  constructor(filePath = DEFAULT_FILE) {
    this.filePath = filePath;
  }

  encrypt(text) {
    const key = resolveSecretKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v2:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  decrypt(payload) {
    const raw = String(payload || "");
    if (!raw.startsWith("v2:")) {
      throw new Error("Unsupported legacy credential format; please re-save credential.");
    }
    const parts = raw.split(":");
    if (parts.length !== 4) {
      throw new Error("Malformed encrypted credential payload.");
    }
    const [, ivHex, tagHex, dataHex] = parts;
    const key = resolveSecretKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  }

  loadAll() {
    if (!fs.existsSync(this.filePath)) {
      return {};
    }
    return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
  }

  saveAll(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
  }

  save(site, username, password) {
    const data = this.loadAll();
    data[site] = {
      username,
      password: this.encrypt(password),
      updatedAt: new Date().toISOString(),
    };
    this.saveAll(data);
  }

  get(site) {
    const data = this.loadAll();
    if (!data[site]) {
      return null;
    }
    return {
      username: data[site].username,
      password: this.decrypt(data[site].password),
    };
  }

  remove(site) {
    const data = this.loadAll();
    delete data[site];
    this.saveAll(data);
  }
}
