import assert from "node:assert/strict";
import {
  MAX_PROJECT_FILE_SIZE,
  getProjectFileExtension,
  getProjectFolderName,
  validateProjectFile,
} from "../database/projectDocumentValidation.js";
import { validateMyDocFolderName } from "../database/myDocumentValidation.js";

assert.equal(getProjectFileExtension("Site-Plan.DWG"), "dwg");
assert.equal(getProjectFolderName("pdf"), "PDFs");
assert.equal(getProjectFolderName("png"), "Images");
assert.equal(getProjectFolderName("xlsx"), "Reports");
assert.equal(getProjectFolderName("dxf"), "Drawings");
assert.equal(getProjectFolderName("zip"), "Other Files");

assert.deepEqual(
  validateProjectFile({ name: "floor-plan.pdf", size: 1024 }),
  {
    extension: "pdf",
    mimeType: "application/pdf",
    folderName: "PDFs",
  },
);
assert.equal(
  validateProjectFile({ name: "building.dwg", size: 100 }).mimeType,
  "application/acad",
);
assert.throws(
  () => validateProjectFile({ name: "malware.exe", size: 100 }),
  /not supported/,
);
assert.throws(
  () => validateProjectFile({ name: "empty.pdf", size: 0 }),
  /empty or has an invalid size/,
);
assert.throws(
  () => validateProjectFile({ name: "oversized.pdf", size: MAX_PROJECT_FILE_SIZE + 1 }),
  /25 MB per-file limit/,
);
assert.equal(validateMyDocFolderName("  Site photos  "), "Site photos");
assert.throws(() => validateMyDocFolderName(""), /Folder name must be/);
assert.throws(() => validateMyDocFolderName("unsafe/name"), /cannot contain slashes/);
assert.throws(() => validateMyDocFolderName("x".repeat(51)), /Folder name must be/);

console.log("Project document validation tests passed.");
