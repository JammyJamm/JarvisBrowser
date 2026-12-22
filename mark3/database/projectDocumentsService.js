import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  or,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  deleteObject,
  getBytes,
  ref,
  uploadBytesResumable,
} from "firebase/storage";
import { isProjectFirebaseConfigured, projectAuth, projectDb, projectStorage } from "./projectFirebase.js";
import {
  MAX_PROJECT_FILE_SIZE,
  validateProjectFile,
} from "./projectDocumentValidation.js";

export const PROJECT_DOCUMENTS_COLLECTION = "documents";

function requireFirebase() {
  if (!isProjectFirebaseConfigured || !projectAuth || !projectDb || !projectStorage) {
    throw new Error(
      "Firebase is not configured. Add the VITE_FIREBASE_* values from .env.example and rebuild Jarvis.",
    );
  }
}

function validateProjectId(projectId) {
  if (typeof projectId !== "string" || !projectId.trim() || projectId.includes("/")) {
    throw new TypeError("Select a valid project.");
  }
}

export async function registerProjectUser(email, password) {
  requireFirebase();
  await setPersistence(projectAuth, browserLocalPersistence);
  return createUserWithEmailAndPassword(projectAuth, email.trim(), password);
}

export async function loginProjectUser(email, password) {
  requireFirebase();
  await setPersistence(projectAuth, browserLocalPersistence);
  return signInWithEmailAndPassword(projectAuth, email.trim(), password);
}

export async function logoutProjectUser() {
  requireFirebase();
  return signOut(projectAuth);
}

export async function listUserProjects(userId) {
  requireFirebase();
  if (!userId) throw new TypeError("Sign in to view your projects.");
  const projects = await getDocs(
    query(
      collection(projectDb, "projects"),
      or(
        where("ownerId", "==", userId),
        where("memberUids", "array-contains", userId),
      ),
    ),
  );
  return projects.docs
    .map((project) => ({ id: project.id, ...project.data() }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function createProject(userId, name) {
  requireFirebase();
  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (!userId) throw new TypeError("Sign in before creating a project.");
  if (!trimmedName || trimmedName.length > 100) {
    throw new TypeError("Project name must contain between 1 and 100 characters.");
  }
  const projectRef = doc(collection(projectDb, "projects"));
  await setDoc(projectRef, {
    name: trimmedName,
    ownerId: userId,
    memberUids: [userId],
    createdAt: serverTimestamp(),
  });
  return { id: projectRef.id, name: trimmedName, ownerId: userId, memberUids: [userId] };
}

export async function listProjectDocuments(projectId) {
  requireFirebase();
  validateProjectId(projectId);
  const snapshot = await getDocs(
    collection(projectDb, "projects", projectId, PROJECT_DOCUMENTS_COLLECTION),
  );
  return snapshot.docs.map((document) => ({
    fileId: document.id,
    ...document.data(),
  })).filter((document) => document.deleted !== true);
}

export function uploadProjectDocument(projectId, user, file, onProgress = () => {}) {
  requireFirebase();
  validateProjectId(projectId);
  if (!user?.uid) throw new TypeError("Sign in before uploading project documents.");
  if (typeof onProgress !== "function") {
    throw new TypeError("Upload progress callback must be a function.");
  }
  const details = validateProjectFile(file);
  const fileRef = doc(collection(projectDb, "projects", projectId, PROJECT_DOCUMENTS_COLLECTION));
  const storagePath = `projects/${projectId}/${details.folderName}/${fileRef.id}`;
  const storageRef = ref(projectStorage, storagePath);
  const uploadTask = uploadBytesResumable(storageRef, file, {
    contentType: details.mimeType,
    customMetadata: { fileId: fileRef.id, projectId, uploadedBy: user.uid },
  });

  return new Promise((resolve, reject) => {
    uploadTask.on(
      "state_changed",
      (snapshot) => {
        onProgress({
          percent: snapshot.totalBytes
            ? Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
            : 0,
          bytesTransferred: snapshot.bytesTransferred,
          totalBytes: snapshot.totalBytes,
        });
      },
      reject,
      async () => {
        const metadata = {
          fileId: fileRef.id,
          projectId,
          fileName: file.name,
          fileType: details.mimeType,
          fileSize: file.size,
          storagePath,
          downloadURL: null,
          uploadedAt: serverTimestamp(),
          uploadedBy: user.uid,
          folderName: details.folderName,
        };
        try {
          await setDoc(fileRef, metadata);
          resolve({ ...metadata, uploadedAt: new Date(), fileId: fileRef.id });
        } catch (metadataError) {
          try {
            await deleteObject(storageRef);
          } catch (cleanupError) {
            console.error("Could not remove uploaded file after metadata save failed:", cleanupError);
            reject(new Error(`${metadataError.message} Uploaded file cleanup also failed: ${cleanupError.message}`));
            return;
          }
          reject(metadataError);
        }
      },
    );
  });
}

export async function downloadProjectDocument(projectId, documentRecord) {
  requireFirebase();
  validateProjectId(projectId);
  if (!documentRecord?.storagePath?.startsWith(`projects/${projectId}/`)) {
    throw new TypeError("The document storage path is invalid.");
  }
  return getBytes(ref(projectStorage, documentRecord.storagePath), MAX_PROJECT_FILE_SIZE);
}

export async function renameProjectDocument(projectId, documentRecord, fileName) {
  requireFirebase();
  validateProjectId(projectId);
  if (!documentRecord?.fileId) throw new TypeError("Select a valid document.");
  const nextName = typeof fileName === "string" ? fileName.trim() : "";
  if (!nextName || nextName.length > 180 || /[\\/]/.test(nextName)) {
    throw new TypeError("File name must contain 1–180 characters and no path separators.");
  }
  const originalExtension = documentRecord.fileName.split(".").pop().toLowerCase();
  if (nextName.split(".").pop().toLowerCase() !== originalExtension) {
    throw new TypeError("Keep the original file extension when renaming.");
  }
  await updateDoc(
    doc(projectDb, "projects", projectId, PROJECT_DOCUMENTS_COLLECTION, documentRecord.fileId),
    { fileName: nextName },
  );
  return { ...documentRecord, fileName: nextName };
}

export async function deleteProjectDocument(projectId, documentRecord) {
  requireFirebase();
  validateProjectId(projectId);
  if (!documentRecord?.fileId || !documentRecord?.storagePath) {
    throw new TypeError("Select a valid document.");
  }
  await deleteObject(ref(projectStorage, documentRecord.storagePath));
  await deleteDoc(
    doc(projectDb, "projects", projectId, PROJECT_DOCUMENTS_COLLECTION, documentRecord.fileId),
  );
}

export { isProjectFirebaseConfigured, projectAuth };
