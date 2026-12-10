import db from "./firebaseConfig.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";

function formatTimeKey(date) {
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  const suffix = hours >= 12 ? "pm" : "am";
  hours = hours % 12 || 12;
  return `${String(hours).padStart(2, "0")}:${minutes}:${seconds}${suffix}`;
}

export function getTodayDateId(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function normalizeRound(round) {
  if (Array.isArray(round)) {
    return round.map((value, index) => {
      const normalizedValue =
        value && typeof value === "object" ? Object.values(value)[0] : value;
      return { [index]: normalizedValue };
    });
  }

  if (round && typeof round === "object") {
    const values = Object.values(round);
    if (values.length === 1 && Array.isArray(values[0])) {
      return values[0].map((value, index) => ({ [index]: value }));
    }

    return Object.entries(round).map(([index, value]) => ({
      [index]: value,
    }));
  }

  throw new Error("Each SVG round must be an array or object.");
}

export function getRoundValues(round) {
  const values = [];
  const addValue = (item, firstObjectValue = false) => {
    if (Array.isArray(item)) {
      item.forEach((value) => addValue(value, true));
      return;
    }

    if (item && typeof item === "object") {
      const objectValues = Object.values(item);
      (firstObjectValue ? objectValues.slice(0, 1) : objectValues).forEach(
        (value) => addValue(value, true),
      );
      return;
    }

    if (
      (typeof item !== "number" && typeof item !== "string") ||
      (typeof item === "string" && item.trim() === "")
    ) {
      return;
    }

    const number = Number(item);
    if (Number.isFinite(number)) values.push(number);
  };

  addValue(round);
  return values;
}

function timeKeyOrder(timeKey) {
  const match = /^(\d{2}):(\d{2}):(\d{2})(am|pm)$/.exec(timeKey);
  if (!match) return -1;

  const [, hourText, minuteText, secondText, suffix] = match;
  const hour = Number(hourText) % 12 + (suffix === "pm" ? 12 : 0);
  return hour * 3600 + Number(minuteText) * 60 + Number(secondText);
}

function latestRoundKey(data) {
  const keys = Object.keys(data)
    .filter((key) => key !== "updatedAt" && Array.isArray(data[key]))
    .sort((left, right) => timeKeyOrder(left) - timeKeyOrder(right));
  return keys[keys.length - 1];
}

/**
 * Replace the active round when its first three values match; empty arrays
 * mark round completion so the next result starts under a new time key.
 */
export const saveRound = async (dateStr, rounds, options = {}) => {
  if (!dateStr) throw new Error("A Firestore date document ID is required.");
  if (!Array.isArray(rounds)) {
    throw new Error("SVG rounds must be supplied as an array.");
  }

  const docRef = doc(db, "Bacart", dateStr);
  const existingSnapshot = await getDoc(docRef);
  const existingData = existingSnapshot.exists() ? existingSnapshot.data() : {};
  const roundsToSave = rounds.length === 0 ? [[]] : rounds;
  const numericRounds = roundsToSave.map((round) => ({
    isCompletionMarker: Array.isArray(round) && round.length === 0,
    values: getRoundValues(round),
  }));
  const validRounds = numericRounds.filter(
    ({ isCompletionMarker, values }) =>
      isCompletionMarker || values.length > 0,
  );

  if (validRounds.length === 0) {
    console.log("[Firebase] No numeric round values to save.");
    return {
      success: true,
      dateId: dateStr,
      savedCount: 0,
      skipped: true,
      timeKeys: [],
    };
  }

  const workingData = { ...existingData };
  const updates = {};
  const timeKeys = [];
  const baseDate =
    options.baseDate instanceof Date ? new Date(options.baseDate) : new Date();
  let savedCount = 0;

  for (const { isCompletionMarker, values } of validRounds) {
    const previousKey = latestRoundKey(workingData);
    const previousValues = previousKey
      ? getRoundValues(workingData[previousKey])
      : [];

    if (isCompletionMarker) {
      if (previousKey && previousValues.length === 0) continue;

      let markerKey = formatTimeKey(baseDate);
      while (Object.prototype.hasOwnProperty.call(workingData, markerKey)) {
        baseDate.setSeconds(baseDate.getSeconds() + 1);
        markerKey = formatTimeKey(baseDate);
      }
      updates[markerKey] = [];
      workingData[markerKey] = [];
      timeKeys.push(markerKey);
      savedCount += 1;
      continue;
    }

    if (
      previousKey &&
      previousValues.length >= 3 &&
      values.length >= 3 &&
      previousValues
        .slice(0, 3)
        .every((value, index) => value === values[index])
    ) {
      updates[previousKey] = values;
      workingData[previousKey] = values;
      timeKeys.push(previousKey);
      savedCount += 1;
      continue;
    }

    let timeKey = formatTimeKey(baseDate);
    while (Object.prototype.hasOwnProperty.call(workingData, timeKey)) {
      baseDate.setSeconds(baseDate.getSeconds() + 1);
      timeKey = formatTimeKey(baseDate);
    }
    updates[timeKey] = values;
    workingData[timeKey] = values;
    timeKeys.push(timeKey);
    savedCount += 1;
  }

  if (savedCount === 0) {
    return {
      success: true,
      dateId: dateStr,
      savedCount: 0,
      skipped: true,
      timeKeys: [],
    };
  }

  updates.updatedAt = serverTimestamp();
  await setDoc(docRef, updates, { merge: true });
  console.log(
    `[Firebase] Saved ${savedCount} round update(s):`,
    JSON.stringify(updates),
  );

  return {
    success: true,
    dateId: dateStr,
    savedCount,
    timeKeys,
  };
};

export const saveCoordinateHistory = async (dateStr, coordinateHistory) => {
  if (!dateStr) throw new Error("A Firestore date document ID is required.");
  if (
    !coordinateHistory ||
    typeof coordinateHistory.found !== "boolean" ||
    !Number.isInteger(coordinateHistory.count) ||
    coordinateHistory.count < 0 ||
    coordinateHistory.count !== coordinateHistory.results?.length ||
    coordinateHistory.found !== (coordinateHistory.count > 0) ||
    !Array.isArray(coordinateHistory.results)
  ) {
    throw new Error(
      "Coordinate history must contain consistent found, count, and results.",
    );
  }

  const docRef = doc(db, "Bacart", dateStr);
  const snapshot = await getDoc(docRef);
  const existingData = snapshot.exists() ? snapshot.data() : {};
  if (
    JSON.stringify(existingData.coordinateHistory) ===
    JSON.stringify(coordinateHistory)
  ) {
    return { success: true, dateId: dateStr, skipped: true };
  }

  await setDoc(
    docRef,
    {
      coordinateHistory,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  return { success: true, dateId: dateStr, skipped: false };
};

function isGreenTie(result) {
  if (String(result?.result || "").toLowerCase().includes("tie")) return true;

  const color = String(result?.color || "").trim().toLowerCase();
  if (color.includes("green")) return true;

  const hexMatch = color.match(/^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i);
  const rgbMatch = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  let red;
  let green;
  let blue;

  if (hexMatch) {
    const hex = hexMatch[1].length === 3
      ? hexMatch[1].split("").map((digit) => digit + digit).join("")
      : hexMatch[1].slice(0, 6);
    red = parseInt(hex.slice(0, 2), 16);
    green = parseInt(hex.slice(2, 4), 16);
    blue = parseInt(hex.slice(4, 6), 16);
  } else if (rgbMatch) {
    [, red, green, blue] = rgbMatch.map(Number);
  } else {
    return false;
  }

  return green > red && green > blue;
}

export function extractFiveNumberTieWindows(results) {
  if (!Array.isArray(results)) {
    throw new Error("Coordinate results must be supplied as an array.");
  }

  const windows = [];
  for (let tieIndex = 2; tieIndex < results.length - 2; tieIndex += 1) {
    if (!isGreenTie(results[tieIndex])) continue;

    const fiveResults = results.slice(tieIndex - 2, tieIndex + 3);
    const numbers = fiveResults.map((result) => {
      if (
        result?.value === null ||
        result?.value === undefined ||
        String(result.value).trim() === ""
      ) {
        return null;
      }
      const number = Number(result.value);
      return Number.isFinite(number) ? number : null;
    });
    if (numbers.some((number) => number === null)) continue;

    const tieResult = results[tieIndex];
    const coordinate = {
      x: tieResult.x ?? tieIndex,
      y: tieResult.y ?? 0,
    };
    const safePart = (value) =>
      String(value).replace(/[^a-zA-Z0-9_-]/g, "_");

    windows.push({
      id: `tie-${safePart(coordinate.x)}-${safePart(coordinate.y)}`,
      tieIndex,
      tieCoordinate: coordinate,
      results: fiveResults.map((result, index) => {
        const resultName = String(result.result || "").toLowerCase();
        const color =
          result.color ||
          (resultName.includes("banker")
            ? "#ec2024"
            : resultName.includes("player")
              ? "#2475d0"
              : resultName.includes("tie")
                ? "#27a36a"
                : "#8491a5");
        const markers = Array.isArray(result.markers) ? result.markers : [];
        return {
          number: numbers[index],
          color,
          pair: markers.length > 0,
          markers,
        };
      }),
    });
  }

  return windows;
}

export const saveFiveNumberTieWindows = async (dateStr, results) => {
  if (!dateStr) throw new Error("A Firestore date document ID is required.");

  const windows = extractFiveNumberTieWindows(results);
  if (windows.length === 0) {
    return {
      success: true,
      dateId: dateStr,
      savedCount: 0,
      skipped: true,
      windows,
    };
  }

  const windowsCollection = collection(db, "Bacart", dateStr, "tieWindows");
  const snapshot = await getDocs(windowsCollection);
  const existingWindows = new Map(
    snapshot.docs.map((windowDoc) => [windowDoc.id, windowDoc.data()]),
  );
  const changedWindows = windows.filter((window) => {
    const existing = existingWindows.get(window.id);
    return (
      JSON.stringify({
        tieIndex: existing?.tieIndex,
        tieCoordinate: existing?.tieCoordinate,
        results: existing?.results,
      }) !==
      JSON.stringify({
        tieIndex: window.tieIndex,
        tieCoordinate: window.tieCoordinate,
        results: window.results,
      })
    );
  });

  await Promise.all(
    changedWindows.map(({ id, ...window }) =>
      setDoc(
        doc(db, "Bacart", dateStr, "tieWindows", id),
        { ...window, updatedAt: serverTimestamp() },
        { merge: true },
      ),
    ),
  );

  return {
    success: true,
    dateId: dateStr,
    savedCount: changedWindows.length,
    skipped: changedWindows.length === 0,
    windows,
  };
};

export const getFiveNumberTieWindows = async (dateStr) => {
  if (!dateStr) throw new Error("A Firestore date document ID is required.");

  const snapshot = await getDocs(
    collection(db, "Bacart", dateStr, "tieWindows"),
  );
  return snapshot.docs
    .map((windowDoc) => ({ id: windowDoc.id, ...windowDoc.data() }))
    .sort((left, right) => left.tieIndex - right.tieIndex);
};

export const getRounds = async (dateStr) => {
  if (!dateStr) throw new Error("A Firestore date document ID is required.");

  const snapshot = await getDoc(doc(db, "Bacart", dateStr));
  return snapshot.exists() ? snapshot.data() : {};
};

export default {
  getTodayDateId,
  saveRound,
  saveCoordinateHistory,
  saveFiveNumberTieWindows,
  getFiveNumberTieWindows,
  getRounds,
};
