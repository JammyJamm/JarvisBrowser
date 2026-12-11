import db from "./firebaseConfig.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";

export const FINANCE_KADAN_COLLECTION = "finance_kadans";

function validateKadanRecord(record) {
  const username =
    record && typeof record.username === "string" ? record.username.trim() : "";
  const amount = Number(record && record.amount);
  if (!username || username.length > 80) {
    throw new TypeError("Username must contain between 1 and 80 characters.");
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TypeError("Amount must be a positive number.");
  }
  return { username, amount };
}

function validateKadanId(id) {
  if (typeof id !== "string" || !id || id.includes("/")) {
    throw new TypeError("A valid kadan ID is required.");
  }
}

export async function getFinanceKadans() {
  const snapshot = await getDocs(collection(db, FINANCE_KADAN_COLLECTION));
  return snapshot.docs
    .map((document) => {
      const data = document.data() || {};
      const username =
        typeof data.username === "string" ? data.username.trim() : "";
      const amount = Number(data.amount);
      if (!username || !Number.isFinite(amount) || amount <= 0) return null;
      return { id: document.id, username, amount };
    })
    .filter(Boolean);
}

export async function createFinanceKadan(record) {
  const { username, amount } = validateKadanRecord(record);
  const document = await addDoc(collection(db, FINANCE_KADAN_COLLECTION), {
    username,
    amount,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return document.id;
}

export async function updateFinanceKadan(id, record) {
  validateKadanId(id);
  const { username, amount } = validateKadanRecord(record);
  await updateDoc(doc(db, FINANCE_KADAN_COLLECTION, id), {
    username,
    amount,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteFinanceKadan(id) {
  validateKadanId(id);
  await deleteDoc(doc(db, FINANCE_KADAN_COLLECTION, id));
}
