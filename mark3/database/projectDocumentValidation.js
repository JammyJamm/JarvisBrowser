export const MAX_PROJECT_FILE_SIZE = 25 * 1024 * 1024;

const MIME_TYPES = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  rtf: "application/rtf",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip",
  dwg: "application/acad",
  dxf: "application/dxf",
};

const DRAWING_EXTENSIONS = new Set(["dwg", "dxf", "svg"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp"]);
const REPORT_EXTENSIONS = new Set([
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "csv",
  "txt",
  "rtf",
  "odt",
  "ods",
  "odp",
]);

export function getProjectFileExtension(fileName) {
  const name = typeof fileName === "string" ? fileName.trim() : "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function validateProjectFile(file) {
  if (!file || typeof file.name !== "string") {
    throw new TypeError("Choose a valid file to upload.");
  }
  const extension = getProjectFileExtension(file.name);
  if (!Object.hasOwn(MIME_TYPES, extension)) {
    throw new TypeError(`The file type .${extension || "(none)"} is not supported.`);
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new TypeError(`${file.name} is empty or has an invalid size.`);
  }
  if (file.size > MAX_PROJECT_FILE_SIZE) {
    throw new RangeError(`${file.name} exceeds the 25 MB per-file limit.`);
  }
  return {
    extension,
    mimeType: MIME_TYPES[extension],
    folderName: getProjectFolderName(extension),
  };
}

export function getProjectFolderName(extension) {
  const normalized = String(extension || "").toLowerCase();
  if (DRAWING_EXTENSIONS.has(normalized)) return "Drawings";
  if (normalized === "pdf") return "PDFs";
  if (IMAGE_EXTENSIONS.has(normalized)) return "Images";
  if (REPORT_EXTENSIONS.has(normalized)) return "Reports";
  return "Other Files";
}
