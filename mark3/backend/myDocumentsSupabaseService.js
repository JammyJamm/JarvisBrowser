import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import path from "node:path";
import { validateProjectFile } from "../database/projectDocumentValidation.js";
import { validateMyDocFolderName } from "../database/myDocumentValidation.js";

const ROOT_FOLDER = { id: "root", folderName: "My Doc" };
const FOLDER_TABLE = "my_doc_folders";
const FILE_TABLE = "my_doc_files";
const FILE_COLUMNS =
  "file_id,project_id,file_name,file_type,file_size,storage_path,download_url,uploaded_at,uploaded_by,folder_id,folder_name";

let supabase;
let configuration;

function createServiceError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getSupabase() {
  if (supabase) return { client: supabase, ...configuration };

  const url =
    process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const secretKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  const bucket =
    process.env.SUPABASE_BUCKET || process.env.NEXT_PUBLIC_SUPABASE_BUCKET || "";
  if (!url) {
    throw createServiceError(
      "Set SUPABASE_URL in the root .env or NEXT_PUBLIC_SUPABASE_URL in renderer/.env.",
      503,
    );
  }
  if (!secretKey) {
    throw createServiceError(
      "Set SUPABASE_SECRET_KEY in the root .env. Do not put this server key in renderer/.env.",
      503,
    );
  }
  if (!bucket) {
    throw createServiceError(
      "Set SUPABASE_BUCKET in the root .env or renderer/.env.",
      503,
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw createServiceError("SUPABASE_URL is invalid.", 503);
  }
  const isLocalHost = ["localhost", "127.0.0.1", "::1"].includes(
    parsedUrl.hostname,
  );
  if (
    (parsedUrl.protocol !== "https:" &&
      !(parsedUrl.protocol === "http:" && isLocalHost)) ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    throw createServiceError(
      "SUPABASE_URL must use HTTPS, except for local development URLs.",
      503,
    );
  }
  const projectId =
    process.env.SUPABASE_PROJECT_ID || parsedUrl.hostname.split(".")[0];

  configuration = { bucket, projectId };
  supabase = createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
  return { client: supabase, ...configuration };
}

function validateId(id, label) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
    throw createServiceError(`Invalid ${label}.`);
  }
  return id;
}

function validateFileMetadata(file) {
  try {
    return validateProjectFile(file);
  } catch (error) {
    error.status = error instanceof RangeError ? 413 : 400;
    throw error;
  }
}

function serializeFile(record) {
  return {
    fileId: record.file_id,
    projectId: record.project_id,
    fileName: record.file_name,
    fileType: record.file_type,
    fileSize: Number(record.file_size),
    storagePath: record.storage_path,
    downloadURL: record.download_url || null,
    uploadedAt: record.uploaded_at,
    uploadedBy: record.uploaded_by,
    folderId: record.folder_id,
    folderName: record.folder_name,
  };
}

function validateStoredFile(record) {
  const fileId = validateId(record.file_id, "file");
  const folderId = validateId(record.folder_id, "folder");
  if (record.storage_path !== `my-documents/${folderId}/${fileId}`) {
    throw createServiceError("Document storage metadata is invalid.", 500);
  }
  const validation = validateFileMetadata({
    name: record.file_name,
    size: Number(record.file_size),
  });
  if (record.file_type !== validation.mimeType) {
    throw createServiceError("Document metadata is invalid.", 500);
  }
  return record;
}

function decodeFileName(value) {
  let fileName;
  try {
    fileName = decodeURIComponent(String(value || ""));
  } catch {
    throw createServiceError("The uploaded file name is invalid.");
  }
  if (
    !fileName ||
    fileName.length > 255 ||
    /[\\/\u0000-\u001f]/.test(fileName) ||
    path.basename(fileName) !== fileName
  ) {
    throw createServiceError("The uploaded file name is invalid.");
  }
  return fileName;
}

function throwStorageError(error, bucket) {
  if (/bucket not found|bucket does not exist/i.test(error?.message || "")) {
    throw createServiceError(
      `Supabase Storage bucket "${bucket}" was not found. Create it as a private bucket in Supabase Storage.`,
      503,
    );
  }
  throw error;
}

export async function listMyDocFolders() {
  const { client } = getSupabase();
  const { data, error } = await client
    .from(FOLDER_TABLE)
    .select("id,folder_name")
    .order("folder_name", { ascending: true });
  if (error) throw error;
  return [
    ROOT_FOLDER,
    ...data.map((folder) => ({
      id: folder.id,
      folderName: folder.folder_name,
    })),
  ];
}

export async function createMyDocFolder(value) {
  let folderName;
  try {
    folderName = validateMyDocFolderName(value);
  } catch (error) {
    error.status = 400;
    throw error;
  }
  if (folderName.toLocaleLowerCase() === ROOT_FOLDER.folderName.toLocaleLowerCase()) {
    throw createServiceError("A folder with that name already exists.", 409);
  }
  const { client } = getSupabase();
  const { data, error } = await client
    .from(FOLDER_TABLE)
    .insert({ folder_name: folderName })
    .select("id,folder_name")
    .single();
  if (error?.code === "23505") {
    throw createServiceError("A folder with that name already exists.", 409);
  }
  if (error) throw error;
  return { id: data.id, folderName: data.folder_name };
}

export async function listMyDocuments(folderId) {
  const { client } = getSupabase();
  let query = client.from(FILE_TABLE).select(FILE_COLUMNS);
  if (folderId) {
    const validatedFolderId = validateId(folderId, "folder");
    if (validatedFolderId !== ROOT_FOLDER.id) {
      const { data: folder, error: folderError } = await client
        .from(FOLDER_TABLE)
        .select("id")
        .eq("id", validatedFolderId)
        .maybeSingle();
      if (folderError) throw folderError;
      if (!folder) throw createServiceError("Folder not found.", 404);
    }
    query = query.eq("folder_id", validatedFolderId);
  }
  const { data, error } = await query.order("uploaded_at", {
    ascending: false,
  });
  if (error) throw error;
  return data.map(serializeFile);
}

export async function uploadMyDocument({
  fileName: encodedFileName,
  fileType,
  bytes,
  folderId,
}) {
  const fileName = decodeFileName(encodedFileName);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw createServiceError("Choose a non-empty file to upload.");
  }
  const validation = validateFileMetadata({ name: fileName, size: bytes.length });
  if (fileType !== validation.mimeType) {
    throw createServiceError("The file type does not match its extension.");
  }

  const validatedFolderId = validateId(folderId || ROOT_FOLDER.id, "folder");
  const { client, bucket, projectId } = getSupabase();
  let folderName = ROOT_FOLDER.folderName;
  if (validatedFolderId !== ROOT_FOLDER.id) {
    const { data: folder, error } = await client
      .from(FOLDER_TABLE)
      .select("folder_name")
      .eq("id", validatedFolderId)
      .maybeSingle();
    if (error) throw error;
    if (!folder) throw createServiceError("Folder not found.", 404);
    folderName = folder.folder_name;
  }

  const fileId = randomUUID();
  const storagePath = `my-documents/${validatedFolderId}/${fileId}`;
  const storage = client.storage.from(bucket);
  const { error: uploadError } = await storage.upload(storagePath, bytes, {
    contentType: validation.mimeType,
    upsert: false,
  });
  if (uploadError) throwStorageError(uploadError, bucket);

  const metadata = {
    file_id: fileId,
    project_id: projectId,
    file_name: fileName,
    file_type: validation.mimeType,
    file_size: bytes.length,
    storage_path: storagePath,
    download_url: null,
    uploaded_by: "jarvis-desktop",
    folder_id: validatedFolderId,
    folder_name: folderName,
  };
  const { data, error } = await client
    .from(FILE_TABLE)
    .insert(metadata)
    .select(FILE_COLUMNS)
    .single();
  if (error) {
    const { error: cleanupError } = await storage.remove([storagePath]);
    if (cleanupError) {
      error.cleanupError = cleanupError;
    }
    throw error;
  }
  return serializeFile(data);
}

async function getFileRecord(fileId) {
  const validatedFileId = validateId(fileId, "file");
  const { client } = getSupabase();
  const { data, error } = await client
    .from(FILE_TABLE)
    .select(FILE_COLUMNS)
    .eq("file_id", validatedFileId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw createServiceError("Document not found.", 404);
  return validateStoredFile(data);
}

export async function getMyDocumentContent(fileId) {
  const record = await getFileRecord(fileId);
  const { client, bucket } = getSupabase();
  const { data, error } = await client.storage
    .from(bucket)
    .download(record.storage_path);
  if (error) throwStorageError(error, bucket);
  return {
    bytes: Buffer.from(await data.arrayBuffer()),
    fileName: record.file_name,
    fileType: record.file_type,
  };
}

export async function deleteMyDocument(fileId) {
  const record = await getFileRecord(fileId);
  const { client, bucket } = getSupabase();
  const { error: storageError } = await client.storage
    .from(bucket)
    .remove([record.storage_path]);
  if (storageError) throwStorageError(storageError, bucket);
  const { error: metadataError } = await client
    .from(FILE_TABLE)
    .delete()
    .eq("file_id", record.file_id);
  if (metadataError) throw metadataError;
  return { success: true };
}
