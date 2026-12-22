export function validateMyDocFolderName(value) {
  const folderName = typeof value === "string" ? value.trim() : "";
  if (
    !folderName ||
    folderName.length > 50 ||
    /[\\/]/.test(folderName) ||
    /[\u0000-\u001f]/.test(folderName)
  ) {
    throw new TypeError("Folder name must be 1–50 characters and cannot contain slashes.");
  }
  return folderName;
}
