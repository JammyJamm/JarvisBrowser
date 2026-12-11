import db from "./firebaseConfig.js";
import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { DEFAULT_AVAILABLE_FOODS } from "./foodCatalogData.js";

export const FOOD_CATALOG_COLLECTION = "food_available_items";

function normalizeFoodDocument(snapshot) {
  const data = snapshot.data() || {};
  const name = typeof data.name === "string" ? data.name.trim().slice(0, 48) : "";
  const type = ["fruit", "vegetable", "other"].includes(data.type)
    ? data.type
    : "";
  if (!name || !type) return null;
  const defaultItem = DEFAULT_AVAILABLE_FOODS.find(
    (item) => item.id === snapshot.id,
  );
  const unit =
    data.unit === "kg" || data.unit === "count"
      ? data.unit
      : defaultItem?.unit || (type === "fruit" ? "count" : "kg");
  const defaultQuantity =
    Number.isFinite(data.defaultQuantity) && data.defaultQuantity > 0
      ? data.defaultQuantity
      : defaultItem?.defaultQuantity || 1;

  return {
    id: snapshot.id,
    name,
    type,
    emoji: typeof data.emoji === "string" ? data.emoji.slice(0, 8) : "🥬",
    unit,
    defaultQuantity,
  };
}

export async function getAvailableFoodItems() {
  try {
    const snapshot = await getDocs(collection(db, FOOD_CATALOG_COLLECTION));
    const snapshotById = new Map(
      snapshot.docs.map((document) => [document.id, document]),
    );
    const itemsById = new Map(
      snapshot.docs
        .map(normalizeFoodDocument)
        .filter(Boolean)
        .map((item) => [item.id, item]),
    );
    const defaultsToSeed = DEFAULT_AVAILABLE_FOODS.filter((item) => {
      const existing = snapshotById.get(item.id);
      if (!existing) return true;
      const data = existing.data() || {};
      return (
        (data.unit !== "kg" && data.unit !== "count") ||
        !Number.isFinite(data.defaultQuantity) ||
        data.defaultQuantity <= 0
      );
    });

    if (defaultsToSeed.length) {
      const batch = writeBatch(db);
      for (const item of defaultsToSeed) {
        const existing = snapshotById.get(item.id);
        const data = existing?.data() || {};
        const patch = existing
          ? {
              unit:
                data.unit === "kg" || data.unit === "count"
                  ? data.unit
                  : item.unit,
              defaultQuantity:
                Number.isFinite(data.defaultQuantity) &&
                data.defaultQuantity > 0
                  ? data.defaultQuantity
                  : item.defaultQuantity,
              updatedAt: serverTimestamp(),
            }
          : {
              ...item,
              isDemo: true,
              createdAt: serverTimestamp(),
            };
        batch.set(doc(db, FOOD_CATALOG_COLLECTION, item.id), patch, {
          merge: true,
        });
        itemsById.set(item.id, {
          ...item,
          ...itemsById.get(item.id),
          unit: patch.unit || item.unit,
          defaultQuantity: patch.defaultQuantity || item.defaultQuantity,
        });
      }
      await batch.commit();
    }

    const items = [...itemsById.values()].sort(
      (a, b) =>
        a.type.localeCompare(b.type) || a.name.localeCompare(b.name),
    );
    return { success: true, collection: FOOD_CATALOG_COLLECTION, items };
  } catch (error) {
    console.error("[Firebase] getAvailableFoodItems failed:", error);
    return {
      success: false,
      collection: FOOD_CATALOG_COLLECTION,
      error: error instanceof Error ? error.message : String(error),
      items: [],
    };
  }
}
